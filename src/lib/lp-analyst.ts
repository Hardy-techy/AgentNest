import { Interface, formatUnits, getAddress, parseUnits } from "ethers";
import { z } from "zod";
import { marketNetwork, type PoolNetwork } from "./pool-networks";
import { nodes } from "./public-rpc";
import { previewService, runService } from "./service-worker";
import { tradeDeployment } from "./lp-services";
import { poolHealthTask } from "./service-jobs";
import { contractSecurityTask } from "./defi-jobs";
import { hashObject } from "./hash";
import type { CustomResult } from "./custom-service";

const address = z
  .string()
  .regex(/^0x[0-9a-f]{40}$/i)
  .transform((x) => getAddress(x.toLowerCase()));
const inputs = z
  .strictObject({
    network: z.string().trim().toLowerCase().pipe(marketNetwork),
    poolAddress: address,
    inputTokenAddress: address.optional(),
    inputAmountTokenUnits: z
      .string()
      .regex(/^\d{1,64}(?:\.\d{1,36})?$/)
      .optional(),
  })
  .refine(
    (x) => Boolean(x.inputTokenAddress) === Boolean(x.inputAmountTokenUnits),
    "Provide both the trade token and the amount.",
  );
export type PoolReportInput = z.input<typeof inputs>;
type Input = z.output<typeof inputs>;
type Finding = {
  title: string;
  description: string;
  severity: "info" | "caution" | "unknown";
};
const calls = new Interface([
  "function symbol() view returns (string)",
  "function getPool(address,address,uint24) view returns (address)",
  "function slot0() view returns (uint160 sqrtPriceX96,int24,uint16,uint16,uint16,uint8,bool)",
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function getReserves() view returns (uint112,uint112,uint32)",
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160,uint32,uint256)",
]);
const hex = (n: number) => "0x" + n.toString(16);
const unavailable = (reason: string) => ({
  status: "unavailable" as const,
  reason,
});
function tokenAmount(amount: string) {
  const [whole, fraction] = amount.split(".");
  return (
    whole.replace(/\B(?=(\d{3})+$)/g, ",") +
    (fraction && fraction !== "0" ? "." + fraction : "")
  );
}

function chain(input: Input) {
  async function read(method: string, params: unknown[]) {
    for (const endpoint of nodes[input.network]) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(4000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        const body = await response.json();
        if (response.ok && !body.error && body.result != null)
          return body.result;
      } catch {
        /* Try the next RPC. */
      }
    }
    throw new Error("Pool chain data unavailable.");
  }
  return {
    async callResults(to: string, fn: string, args: unknown[], block: number) {
      const data = calls.encodeFunctionData(fn, args);
      return calls.decodeFunctionResult(
        fn,
        await read("eth_call", [{ to, data }, hex(block)]),
      );
    },
    async block(number: number) {
      return z
        .object({ hash: z.string(), timestamp: z.string() })
        .parse(await read("eth_getBlockByNumber", [hex(number), false]));
    },
  };
}
type Chain = ReturnType<typeof chain>;
type PoolPin = { block: number; blockHash: string };
const reportPin = z.object({
  blockNumber: z.number().int().positive(),
  blockHash: z.string().regex(/^0x[0-9a-f]{64}$/i),
});

export async function reproduceLpResult(
  kind: "trade" | "safety",
  input: unknown,
  result: CustomResult,
) {
  const pin = reportPin.safeParse(result);
  if (!pin.success || Array.isArray(result)) return null;
  const reference = await publicPoolReport(kind, inputs.parse(input), {
    block: pin.data.blockNumber,
    blockHash: pin.data.blockHash,
  });
  const age = Date.now() - Date.parse(reference.blockTimeUtc);
  if (!Number.isFinite(age) || age > 15 * 60_000 || age < -120_000) return null;
  if (kind === "safety") {
    const { pool: indexed, ...onChain } = reference as Extract<
      typeof reference,
      { pool: unknown }
    >;
    const { pool: submittedIndex, ...submitted } = result;
    if (hashObject(onChain) !== hashObject(submitted)) return null;
    return { ...onChain, pool: indexed };
  }
  return hashObject(reference) === hashObject(result) ? reference : null;
}

export function roundLpAmount(amount: bigint) {
  if (amount <= 0n) return 0n;
  const scale = 10n ** BigInt(amount.toString().length - 1);
  return (amount >= 5n * scale ? 5n : amount >= 2n * scale ? 2n : 1n) * scale;
}

async function symbolAt(
  rpc: Chain,
  token: string,
  block: number,
  index: number,
) {
  const fallback = "Token " + (index + 1);
  try {
    const [value] = await rpc.callResults(token, "symbol", [], block);
    return (
      String(value)
        .replace(/[\p{Cc}\p{Cf}]/gu, "")
        .trim()
        .slice(0, 22) || fallback
    );
  } catch {
    return fallback;
  }
}
async function historicalBlock(rpc: Chain, current: number, timestamp: number) {
  const target = timestamp - 86_400;
  let low = Math.max(0, current - 12_000),
    high = current;
  while (Number((await rpc.block(low)).timestamp) > target) {
    if (low === 0 || current - low >= 500_000)
      throw new Error("Historical block unavailable.");
    low = Math.max(0, current - (current - low) * 2);
  }
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (Number((await rpc.block(middle)).timestamp) <= target) low = middle;
    else high = middle;
  }
  const historical = await rpc.block(low);
  const elapsedSeconds = timestamp - Number(historical.timestamp);
  if (elapsedSeconds > 86_520)
    throw new Error("No block close to 24 hours earlier.");
  return { number: low, hash: historical.hash, elapsedSeconds };
}

async function preparePool(
  kind: "trade" | "safety",
  raw: unknown,
  pinned?: PoolPin,
) {
  const input = inputs.parse(raw);
  const deployment = tradeDeployment(input.network);
  if (kind === "trade" && !deployment)
    throw new Error(
      "Select a Uniswap V3 pool on Ethereum, Base, Arbitrum, or BNB Chain.",
    );
  const rpc = chain(input);
  const request = {
    kind: "liquidity",
    mode: "health",
    network: input.network,
    pool: input.poolAddress,
    title: "Liquidity pool analysis",
  } as const;
  const delivery = pinned
    ? await runService(poolHealthTask.parse({ ...request, ...pinned }))
    : (await previewService(request)).delivery;
  if (delivery.kind !== "liquidity" || !("mode" in delivery))
    throw new Error("Pool evidence unavailable.");
  const { block, blockHash, state } = delivery;
  const tokenAddresses = [delivery.token0, delivery.token1];
  const decimals = [delivery.decimals0, delivery.decimals1];
  const latest = await rpc.block(block);
  if (latest.hash !== blockHash)
    throw new Error("Pool block changed. Retry the request.");
  if (kind === "safety")
    return { input, rpc, delivery, latest, requested: null };
  if (
    state.protocol !== "v3" ||
    !state.unlocked ||
    BigInt(state.activeLiquidity) === 0n ||
    (
      await rpc.callResults(
        deployment![0],
        "getPool",
        [...tokenAddresses, state.feePips],
        block,
      )
    )[0] !== input.poolAddress
  )
    throw new Error("Select an active Uniswap V3 pool.");
  const side = input.inputTokenAddress
    ? tokenAddresses.indexOf(input.inputTokenAddress)
    : null;
  if (side === -1)
    throw new Error("Enter the address of a token from this pool.");
  let requested = null;
  if (side !== null) {
    let amount: bigint;
    try {
      amount = parseUnits(input.inputAmountTokenUnits!, decimals[side]);
    } catch {
      throw new Error(
        "Enter a trade amount with the precision supported by the selected token.",
      );
    }
    if (amount <= 0n || amount >= 1n << 255n)
      throw new Error("Enter a positive supported trade amount.");
    requested = { side, amount };
  }
  return { input, rpc, delivery, latest, requested };
}

async function quoteAmount(
  rpc: Chain,
  quoter: string,
  tokens: string[],
  side: number,
  amount: bigint,
  fee: number,
  block: number,
) {
  const [output, priceAfter] = await rpc.callResults(
    quoter,
    "quoteExactInputSingle",
    [[tokens[side], tokens[1 - side], amount, fee, 0]],
    block,
  );
  if (
    output <= 0n ||
    priceAfter <= 4295128740n ||
    priceAfter >= 1461446703485210103287273052203988822378723970341n
  )
    throw new Error("This pool cannot fill the quoted trade size.");
  return output as bigint;
}

export async function validateLpOrder(
  kind: "trade" | "safety",
  input: unknown,
) {
  const {
    input: approved,
    rpc,
    delivery,
    requested,
  } = await preparePool(kind, input);
  const { state, block, token0, token1 } = delivery;
  if (kind === "trade" && state.protocol === "v3") {
    const balances = [state.balance0, state.balance1];
    const directions = balances.map((balance, side) => ({
      side,
      amount: roundLpAmount(BigInt(balance) / 10_000n) || 1n,
    }));
    await Promise.all(
      [...directions, ...(requested ? [requested] : [])].map((x) =>
        quoteAmount(
          rpc,
          tradeDeployment(approved.network)![1],
          [token0, token1],
          x.side,
          x.amount,
          state.feePips,
          block,
        ),
      ),
    );
  }
}

export async function inspectLpPool(
  kind: "trade" | "safety",
  network: PoolNetwork,
  poolAddress: string,
) {
  const { input, rpc, delivery } = await preparePool(kind, {
    network,
    poolAddress,
  });
  return {
    network: input.network,
    address: input.poolAddress,
    protocol:
      kind === "trade" ? "Uniswap V3" : delivery.state.protocol.toUpperCase(),
    tokens: await Promise.all(
      [delivery.token0, delivery.token1].map(async (address, index) => ({
        address,
        symbol: await symbolAt(rpc, address, delivery.block, index),
      })),
    ),
  };
}
const marketSchema = z.object({
  pairs: z
    .array(
      z.object({
        chainId: z.string(),
        pairAddress: z.string(),
        pairCreatedAt: z.number().optional(),
        liquidity: z
          .object({ usd: z.number().nonnegative().optional() })
          .nullish(),
        volume: z
          .object({ h24: z.number().nonnegative().optional() })
          .optional(),
      }),
    )
    .nullable(),
});
async function marketData(input: Input) {
  try {
    const response = await fetch(
      "https://api.dexscreener.com/latest/dex/pairs/" +
        input.network +
        "/" +
        input.poolAddress,
      { signal: AbortSignal.timeout(5000), redirect: "error" },
    );
    if (!response.ok) return null;
    return (
      marketSchema
        .parse(await response.json())
        .pairs?.find(
          (p) =>
            p.chainId === input.network &&
            p.pairAddress.toLowerCase() === input.poolAddress.toLowerCase(),
        ) ?? null
    );
  } catch {
    return null;
  }
}

export async function publicPoolReport(
  kind: "trade" | "safety",
  raw: PoolReportInput,
  pinned?: PoolPin,
) {
  const { input, rpc, delivery, latest, requested } = await preparePool(
    kind,
    raw,
    pinned,
  );
  const { block, blockHash, state } = delivery;
  const tokens = await Promise.all(
    [
      [delivery.token0, delivery.decimals0] as const,
      [delivery.token1, delivery.decimals1] as const,
    ].map(async ([token, decimals], index) => ({
      address: token,
      decimals,
      symbol: await symbolAt(rpc, token, block, index),
    })),
  );
  const balances =
    state.protocol === "v3"
      ? [state.balance0, state.balance1]
      : [state.reserve0, state.reserve1];
  const source = {
    network: input.network,
    poolAddress: input.poolAddress,
    blockNumber: block,
    blockHash,
    blockTimeUtc: new Date(Number(latest.timestamp) * 1000).toISOString(),
    pair: tokens.map((t) => t.symbol).join(" / "),
    protocol: state.protocol,
    poolFeePercent: state.protocol === "v3" ? state.feePips / 10_000 : null,
  };
  const findings: Finding[] = [];
  if (kind === "safety") {
    const [market, tokenRisks, poolBalanceChange24h, liquidityOwnership] =
      await Promise.all([
        marketData(input),
        Promise.all(
          tokens.map(async (token) => {
            try {
              const risk = await runService(
                contractSecurityTask.parse({
                  kind: "contract-security",
                  network: input.network,
                  address: token.address,
                  title: "Token controls",
                  block,
                  blockHash,
                }),
              );
              if (risk.kind !== "contract-security") throw new Error();
              return {
                token: token.symbol,
                address: token.address,
                blockNumber: risk.block,
                status: "observed",
                mintAuthority: risk.reportedMinterAddress,
                paused: risk.pausedAtBlock,
                blocklistAuthority: risk.reportedBlocklistAdminAddress,
                upgradeableProxy: risk.proxyStandard,
                transferRestrictions: risk.reportedBlocklistAdminAddress
                  ? "Blocklist authority observed"
                  : "unverified",
              };
            } catch {
              return {
                token: token.symbol,
                address: token.address,
                ...unavailable("Token control reads could not be verified."),
              };
            }
          }),
        ),
        (async () => {
          try {
            const previous = await historicalBlock(
              rpc,
              block,
              Number(latest.timestamp),
            );
            const old =
              state.protocol === "v2"
                ? await rpc.callResults(
                    input.poolAddress,
                    "getReserves",
                    [],
                    previous.number,
                  )
                : await Promise.all(
                    tokens.map((t) =>
                      rpc
                        .callResults(
                          t.address,
                          "balanceOf",
                          [input.poolAddress],
                          previous.number,
                        )
                        .then((result) => result[0]),
                    ),
                  );
            if ((await rpc.block(previous.number)).hash !== previous.hash)
              throw new Error("Historical block changed.");
            return {
              status: "available" as const,
              previousBlockNumber: previous.number,
              previousBlockHash: previous.hash,
              elapsedSeconds: previous.elapsedSeconds,
              balances: tokens.map((t, i) => ({
                token: t.symbol,
                previousAmountTokenUnits: formatUnits(old[i], t.decimals),
                currentAmountTokenUnits: formatUnits(balances[i], t.decimals),
                changeTokenUnits: formatUnits(
                  BigInt(balances[i]) - BigInt(old[i]),
                  t.decimals,
                ),
              })),
            };
          } catch {
            return unavailable(
              "Comparable historical token balances could not be verified.",
            );
          }
        })(),
        (async () => {
          if (state.protocol !== "v2")
            return unavailable(
              "Concentrated liquidity position ownership could not be verified.",
            );
          try {
            const [[supply], [zero], [dead]] = await Promise.all([
              rpc.callResults(input.poolAddress, "totalSupply", [], block),
              rpc.callResults(
                input.poolAddress,
                "balanceOf",
                ["0x0000000000000000000000000000000000000000"],
                block,
              ),
              rpc.callResults(
                input.poolAddress,
                "balanceOf",
                ["0x000000000000000000000000000000000000dEaD"],
                block,
              ),
            ]);
            if (supply <= 0n || zero + dead > supply)
              throw new Error("LP supply unavailable.");
            const burnAddressSharePercent =
              Number(((zero + dead) * 1_000_000n) / supply) / 10_000;
            return {
              status: "observed" as const,
              burnAddressSharePercent,
              coverage:
                "Share of LP tokens at the zero and standard dead addresses. Remaining holders and timed locks are unverified.",
            };
          } catch {
            return unavailable(
              "LP token supply and balances at burn addresses could not be verified.",
            );
          }
        })(),
      ]);
    for (const risk of tokenRisks) {
      if (risk.status !== "observed") continue;
      if (risk.mintAuthority)
        findings.push({
          title: "Minting authority observed",
          description: risk.token + " reports a designated minter.",
          severity: "caution",
        });
      if (risk.paused === true)
        findings.push({
          title: "Token reports a pause",
          description: risk.token + " returned a paused status.",
          severity: "caution",
        });
      if (risk.blocklistAuthority)
        findings.push({
          title: "Blocklist authority observed",
          description:
            risk.token + " reports a designated blocklist administrator.",
          severity: "caution",
        });
      if (risk.upgradeableProxy)
        findings.push({
          title: "Proxy detected",
          description:
            risk.token +
            " exposes a recognized proxy pattern. Check who can change its implementation.",
          severity: "caution",
        });
    }
    if (balances.some((x) => BigInt(x) === 0n))
      findings.push({
        title: "Empty token balance",
        description:
          "At least one pool token has a zero balance at the sampled block.",
        severity: "caution",
      });
    if (
      state.protocol === "v3" &&
      (!state.unlocked || BigInt(state.activeLiquidity) === 0n)
    )
      findings.push({
        title: "Pool operation limited",
        description: !state.unlocked
          ? "The pool reported a locked state."
          : "The pool has no in-range liquidity at its current price.",
        severity: "caution",
      });
    const ownershipFinding =
      liquidityOwnership.status === "observed"
        ? `${liquidityOwnership.burnAddressSharePercent}% of LP tokens sit at the zero and standard dead addresses. Other owners and timed locks remain unverified.`
        : "Liquidity ownership and lock coverage remain unverified.";
    findings.push({
      title: "Liquidity ownership coverage",
      description: ownershipFinding,
      severity: "unknown",
    });
    const assessment = findings.some((x) => x.severity === "caution")
      ? "Pool risks need attention"
      : "Partial pool coverage";
    if ((await rpc.block(block)).hash !== blockHash)
      throw new Error("Pool block changed during analysis.");
    const analysis = [
      ...findings
        .filter((f) => f.severity === "caution")
        .map((f) => f.description),
      ownershipFinding,
    ].join(" ");
    return {
      reportType: "lp-safety",
      service: "Liquidity Pool Safety",
      ...source,
      assessment,
      analysis,
      pool: {
        ageDays: market?.pairCreatedAt
          ? Math.max(
              0,
              Math.floor(
                (Number(latest.timestamp) * 1000 - market.pairCreatedAt) /
                  86_400_000,
              ),
            )
          : null,
        liquidityUsd: market?.liquidity?.usd ?? null,
        volume24hUsd: market?.volume?.h24 ?? null,
        marketDataStatus: market ? "available" : "unavailable",
        liquidityChange24h: unavailable(
          "No comparable historical USD liquidity snapshot was verified.",
        ),
      },
      poolBalances: tokens.map((t, i) => ({
        token: t.symbol,
        tokenAddress: t.address,
        amountTokenUnits: formatUnits(balances[i], t.decimals),
      })),
      poolBalanceChange24h,
      liquidityOwnership,
      liquidityLocks: unavailable("Locker coverage could not be verified."),
      tokenRisks,
      findings,
    };
  }
  const deployment = tradeDeployment(input.network);
  if (state.protocol !== "v3" || !deployment)
    throw new Error("Select an active Uniswap V3 pool.");
  const fee = state.feePips;
  async function quote(side: number, amount: bigint, at: number, sqrt: bigint) {
    const from = tokens[side],
      to = tokens[1 - side];
    const result = await quoteAmount(
      rpc,
      deployment![1],
      tokens.map((t) => t.address),
      side,
      amount,
      fee,
      at,
    );
    const ratio = sqrt * sqrt,
      q192 = 1n << 192n;
    const [numerator, denominator] = side === 0 ? [ratio, q192] : [q192, ratio];
    const ideal = amount * BigInt(1_000_000 - fee) * numerator;
    if (!result || !ideal)
      throw new Error("The pool could not quote this trade.");
    const delta = ideal - result * denominator * 1_000_000n;
    return {
      inputToken: from.symbol,
      inputTokenAddress: from.address,
      inputAmountTokenUnits: formatUnits(amount, from.decimals).replace(
        /\.0$/,
        "",
      ),
      outputToken: to.symbol,
      estimatedOutputTokenUnits: formatUnits(result, to.decimals),
      priceImpactPercent:
        Number(((delta < 0n ? 0n : delta) * 1_000_000n) / ideal) / 10_000,
    };
  }

  const sqrt = BigInt(state.sqrtPriceX96);
  const requests = tokens.flatMap((_, side) =>
    [10_000n, 1000n, 100n].map((div) => ({
      side,
      amount: roundLpAmount(BigInt(balances[side]) / div),
    })),
  );
  const scenarios = (
    await Promise.all(
      requests
        .filter((x) => x.amount > 0n)
        .map((x) => quote(x.side, x.amount, block, sqrt).catch(() => null)),
    )
  ).filter((x) => x !== null);
  if (
    tokens.some(
      (t) =>
        !scenarios.some((scenario) => scenario.inputTokenAddress === t.address),
    )
  )
    throw new Error("Trade scenarios could not be quoted in both directions.");
  const requestedTrade = requested
    ? await quote(requested.side, requested.amount, block, sqrt)
    : null;
  const focus = requestedTrade ?? scenarios.at(-1);
  if (!focus) throw new Error("No trade scenarios could be quoted.");
  const largestTestedTradesBelowOnePercentImpact = tokens.map(
    (t) =>
      [...scenarios, ...(requestedTrade ? [requestedTrade] : [])]
        .filter(
          (x) => x.inputTokenAddress === t.address && x.priceImpactPercent < 1,
        )
        .sort((a, b) => {
          const left = parseUnits(a.inputAmountTokenUnits, t.decimals);
          const right = parseUnits(b.inputAmountTokenUnits, t.decimals);
          return left > right ? -1 : left < right ? 1 : 0;
        })[0] ?? null,
  );
  let executionTrend24h:
    | ReturnType<typeof unavailable>
    | {
        status: "available";
        previousBlockNumber: number;
        previousBlockHash: string;
        elapsedSeconds: number;
        previousPriceImpactPercent: number;
        currentPriceImpactPercent: number;
        inputToken: string;
        inputAmountTokenUnits: string;
        finding: string;
      } = unavailable(
    "A comparable historical pool quote could not be verified.",
  );
  try {
    const historical = await historicalBlock(
      rpc,
      block,
      Number(latest.timestamp),
    );
    const low = historical.number;
    const side = tokens.findIndex((t) => t.address === focus.inputTokenAddress);
    const [historicalSqrt] = await rpc.callResults(
      input.poolAddress,
      "slot0",
      [],
      low,
    );
    const previous = await quote(
      side,
      parseUnits(focus.inputAmountTokenUnits, tokens[side].decimals),
      low,
      historicalSqrt,
    );
    if ((await rpc.block(low)).hash !== historical.hash)
      throw new Error("Historical block changed.");
    executionTrend24h = {
      status: "available",
      previousBlockNumber: low,
      previousBlockHash: historical.hash,
      elapsedSeconds: historical.elapsedSeconds,
      previousPriceImpactPercent: previous.priceImpactPercent,
      currentPriceImpactPercent: focus.priceImpactPercent,
      inputToken: focus.inputToken,
      inputAmountTokenUnits: focus.inputAmountTokenUnits,
      finding:
        "Price impact moved from " +
        previous.priceImpactPercent +
        "% to " +
        focus.priceImpactPercent +
        "% for the same trade.",
    };
  } catch {
    /* Historical data is optional and has explicit coverage. */
  }
  if ((await rpc.block(block)).hash !== blockHash)
    throw new Error("Pool block changed during quoting.");
  const largest = largestTestedTradesBelowOnePercentImpact.find(
    (x) => x?.inputTokenAddress === focus.inputTokenAddress,
  );
  const analysis =
    "A " +
    tokenAmount(focus.inputAmountTokenUnits) +
    " " +
    focus.inputToken +
    " swap is estimated to return " +
    tokenAmount(focus.estimatedOutputTokenUnits) +
    " " +
    focus.outputToken +
    " including the pool fee, with " +
    focus.priceImpactPercent +
    "% price impact excluding that fee. " +
    (largest
      ? tokenAmount(largest.inputAmountTokenUnits) +
        " " +
        largest.inputToken +
        " was the largest tested size below 1% impact in this direction."
      : "Every tested size in this direction reached at least 1% impact.");
  findings.push({
    title: "Trade at the analyzed size",
    description: analysis,
    severity: focus.priceImpactPercent >= 1 ? "caution" : "info",
  });
  if (executionTrend24h.status === "available")
    findings.push({
      title: "24-hour execution trend",
      description: executionTrend24h.finding,
      severity:
        executionTrend24h.currentPriceImpactPercent >
        executionTrend24h.previousPriceImpactPercent
          ? "caution"
          : "info",
    });
  return {
    reportType: "lp-trade-impact",
    service: "Pool Trade Impact Analysis",
    ...source,
    analysis,
    findings,
    requestedTrade,
    tradeScenarios: scenarios,
    largestTestedTradesBelowOnePercentImpact,
    executionTrend24h,
    priceImpactExcludesPoolFee: true,
    outputIncludesPoolFee: true,
    coverage: {
      successfulScenarios: scenarios.length,
      plannedScenarios: requests.length,
      networkGasIncluded: false,
    },
  };
}
