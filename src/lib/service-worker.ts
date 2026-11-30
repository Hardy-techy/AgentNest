import { PublicHttpError } from "./public-http-error";
import { Interface, getAddress, parseUnits, ZeroAddress } from "ethers";
import { priceInCents, readCsv, validateColumns } from "./csv";
import { poolNetworks, type PoolNetwork } from "./pool-networks";
import { scorePoolHealth } from "./pool-health";
import {
  liquidityTask,
  poolHealthTask,
  type serviceRequest,
  type TypedTask,
  type ServiceDelivery,
} from "./service-jobs";
import type { z } from "zod";
import { previewDefi, runDefi } from "./defi-worker";
import { nodes } from "./public-rpc";

const pair = new Interface([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112,uint112,uint32)",
  "function decimals() view returns (uint8)",
  "function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)",
  "function liquidity() view returns (uint128)",
  "function fee() view returns (uint24)",
  "function balanceOf(address) view returns (uint256)",
]);

function reconcile(
  task: Extract<TypedTask, { kind: "treasury" }>,
): ServiceDelivery {
  function ledger(input: string) {
    const totals = new Map<string, { cents: number; rows: number }>();
    if (input.trim() === "id,amount") return totals;
    const { headers, rows } = readCsv(input);
    validateColumns(headers, ["id", "amount"]);
    if (rows.length > 200 || headers.length !== 2)
      throw new PublicHttpError(
        "Use up to 200 payouts per CSV with only id and amount columns.",
      );
    for (const [index, row] of rows.entries()) {
      const id = row.id.trim();
      const cents = priceInCents(row.amount, "dot");
      if (!id || id.length > 80 || cents === null || cents > 100000000000n)
        throw new PublicHttpError(
          `Row ${index + 2} needs a payout ID and USD amount up to 1,000,000,000.00.`,
        );
      const prior = totals.get(id) ?? { cents: 0, rows: 0 };
      totals.set(id, {
        cents: prior.cents + Number(cents),
        rows: prior.rows + 1,
      });
    }
    return totals;
  }
  const expected = ledger(task.expected);
  const actual = ledger(task.actual);
  let expectedCents = 0;
  let actualCents = 0;
  const payouts = [...new Set([...expected.keys(), ...actual.keys()])]
    .sort()
    .map((id) => {
      const left = expected.get(id) ?? { cents: 0, rows: 0 };
      const right = actual.get(id) ?? { cents: 0, rows: 0 };
      expectedCents += left.cents;
      actualCents += right.cents;
      const status =
        left.rows > 1 || right.rows > 1
          ? "duplicate"
          : !right.rows
            ? "missing"
            : !left.rows
              ? "unexpected"
              : left.cents !== right.cents
                ? "amount-mismatch"
                : "matched";
      return {
        id,
        expectedCents: left.cents,
        actualCents: right.cents,
        expectedRows: left.rows,
        actualRows: right.rows,
        status,
      } as const;
    });
  return { kind: "treasury", expectedCents, actualCents, payouts };
}

type PoolRequest = z.infer<typeof serviceRequest> & { kind: "liquidity" };
type PinnedBlock = { block: number; blockHash: string };
async function poolEvidence(
  task: PoolRequest,
  pinned?: PinnedBlock,
  request = fetch,
) {
  let failure: unknown;
  const network = task.network ?? "qie-testnet";
  for (const node of nodes[network]) {
    try {
      async function rpc(method: string, params: unknown[]) {
        const response = await request(node, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
        });
        if (!response.ok)
          throw new PublicHttpError("The pool RPC is unavailable.");
        const data = await response.json();
        if (data.error || data.result == null)
          throw new PublicHttpError(
            "The pool or requested block could not be read.",
          );
        return data.result;
      }
      const tag = pinned ? `0x${pinned.block.toString(16)}` : "latest";
      const [chain, snapshot] = await Promise.all([
        rpc("eth_chainId", []),
        rpc("eth_getBlockByNumber", [tag, false]),
      ]);
      if (Number(chain) !== poolNetworks[network].chainId)
        throw new PublicHttpError("The RPC returned the wrong network.");
      const approved = {
        ...task,
        block: Number(snapshot.number),
        blockHash: snapshot.hash,
      };
      if (
        pinned &&
        (approved.block !== pinned.block ||
          approved.blockHash !== pinned.blockHash)
      )
        throw new PublicHttpError(
          "The approved block is no longer canonical. Retry or use the case’s deadline recovery.",
        );
      const blockTag = `0x${approved.block.toString(16)}`;
      if (
        !Number.isSafeInteger(approved.block) ||
        approved.block <= 0 ||
        !/^0x[0-9a-f]{64}$/i.test(approved.blockHash)
      )
        throw new PublicHttpError("The RPC did not return a valid block.");
      async function call(to: string, method: string, args: string[] = []) {
        const result = await rpc("eth_call", [
          { to, data: pair.encodeFunctionData(method, args), gas: "0x493e0" },
          blockTag,
        ]);
        try {
          return pair.decodeFunctionResult(method, result);
        } catch {
          throw new PublicHttpError(
            `That address did not return supported pool or token data on ${poolNetworks[network].name}.`,
          );
        }
      }
      async function confirmBlock() {
        const confirmed = await rpc("eth_getBlockByNumber", [blockTag, false]);
        if (confirmed.hash !== approved.blockHash)
          throw new PublicHttpError(
            "The pool block changed during the read. Try again.",
          );
      }
      if ("mode" in task) {
        const [tokens, reserves] = await Promise.all([
          Promise.all([
            call(task.pool, "token0"),
            call(task.pool, "token1"),
          ]).catch(() => null),
          call(task.pool, "getReserves").catch(() => null),
        ]);
        if (!tokens)
          throw new PublicHttpError(
            `Could not read the tokens for this pool on ${poolNetworks[network].name}. Check the network and pool address.`,
          );
        const [[raw0], [raw1]] = tokens;
        const token0 = getAddress(raw0);
        const token1 = getAddress(raw1);
        if (token0 === token1 || [token0, token1].includes(ZeroAddress))
          throw new PublicHttpError(
            "The pool address must reference two distinct tokens.",
          );
        const [[decimals0], [decimals1]] = await Promise.all([
          call(token0, "decimals"),
          call(token1, "decimals"),
        ]);
        if (decimals0 > 36n || decimals1 > 36n)
          throw new PublicHttpError(
            "A token in this pool uses unsupported precision.",
          );
        let state: Extract<ServiceDelivery, { mode: "health" }>["state"];
        if (reserves) {
          state = {
            protocol: "v2",
            reserve0: reserves[0].toString(),
            reserve1: reserves[1].toString(),
          };
        } else {
          const data = await Promise.all([
            call(task.pool, "slot0"),
            call(task.pool, "liquidity"),
            call(task.pool, "fee"),
            call(token0, "balanceOf", [task.pool]),
            call(token1, "balanceOf", [task.pool]),
          ]).catch(() => null);
          if (!data)
            throw new PublicHttpError(
              `Could not read V2 reserves or V3 pool state on ${poolNetworks[network].name}. Try again or confirm this is a supported pool.`,
            );
          const [
            [sqrtPrice, tick, , , , , unlocked],
            [activeLiquidity],
            [fee],
            [balance0],
            [balance1],
          ] = data;
          state = {
            protocol: "v3",
            balance0: balance0.toString(),
            balance1: balance1.toString(),
            sqrtPriceX96: sqrtPrice.toString(),
            activeLiquidity: activeLiquidity.toString(),
            tick: Number(tick),
            feePips: Number(fee),
            unlocked,
          };
        }
        await confirmBlock();
        const delivery: ServiceDelivery = {
          kind: "liquidity",
          mode: "health",
          network,
          block: approved.block,
          blockHash: approved.blockHash,
          token0,
          token1,
          decimals0: Number(decimals0),
          decimals1: Number(decimals1),
          ...(task.scoreVersion ? { healthScore: scorePoolHealth(state) } : {}),
          state,
        };
        return { task: poolHealthTask.parse(approved), delivery };
      }
      const [[raw0], [raw1], [reserve0, reserve1]] = await Promise.all([
        call(task.pool, "token0"),
        call(task.pool, "token1"),
        call(task.pool, "getReserves"),
      ]);
      const token0 = getAddress(raw0);
      const token1 = getAddress(raw1);
      if (
        token0 === token1 ||
        [token0, token1].includes(ZeroAddress) ||
        reserve0 === 0n ||
        reserve1 === 0n
      )
        throw new PublicHttpError(
          "The pool must have distinct tokens and positive reserves on both sides.",
        );
      const [decimals] = await call(
        task.side === "token0" ? token0 : token1,
        "decimals",
      );
      const inputDecimals = Number(decimals);
      if (inputDecimals > 36)
        throw new PublicHttpError(
          "This input token uses unsupported precision.",
        );
      let inputUnits: bigint;
      try {
        inputUnits = parseUnits(task.amount, inputDecimals);
      } catch {
        throw new PublicHttpError(
          `Enter a trade amount with at most ${inputDecimals} decimal places.`,
        );
      }
      if (inputUnits === 0n)
        throw new PublicHttpError("The trade amount is below one base unit.");
      const reserveIn: bigint = task.side === "token0" ? reserve0 : reserve1;
      const denominator = reserveIn + inputUnits;
      const impactBps = Number(
        (inputUnits * 10000n + denominator - 1n) / denominator,
      );
      await confirmBlock();
      const delivery: ServiceDelivery = {
        kind: "liquidity",
        ...(task.network ? { network } : {}),
        block: approved.block,
        blockHash: approved.blockHash,
        token0,
        token1,
        reserve0: reserve0.toString(),
        reserve1: reserve1.toString(),
        inputDecimals,
        inputUnits: inputUnits.toString(),
        impactBps,
        withinLimit: impactBps <= task.maxImpactBps,
      };
      return { task: liquidityTask.parse(approved), delivery };
    } catch (error) {
      failure = error;
    }
  }
  throw failure instanceof Error
    ? failure
    : new Error("The pool snapshot is unavailable.");
}

export async function previewService(task: z.infer<typeof serviceRequest>) {
  if (task.kind === "liquidity") return poolEvidence(task);
  if (task.kind === "treasury") return { task, delivery: reconcile(task) };
  return previewDefi(task);
}

export async function runService(task: TypedTask) {
  if (task.kind === "liquidity")
    return (await poolEvidence(task, task)).delivery;
  if (task.kind === "treasury") return reconcile(task);
  return runDefi(task);
}
