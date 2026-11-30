import { formatUnits, Interface, type JsonRpcProvider } from "ethers";
import { z } from "zod";
import { networkName, qieAddress, readQie } from "./qie-risk-chain";

const integer = z.string().regex(/^\d{1,78}$/);
const account = z.object({ hash: z.string() });
const token = z.object({
  address: z.string(),
  symbol: z.string().nullish(),
  type: z.string(),
  decimals: z.string().nullish(),
});
const transaction = z.object({
  hash: z.string(),
  from: account,
  to: account.nullish(),
  status: z.string().nullish(),
  value: integer,
  fee: z.object({ type: z.string(), value: integer.nullish() }).nullish(),
  timestamp: z.string().nullish(),
  block_number: z.number().nullish(),
});
const transfer = z.object({
  transaction_hash: z.string(),
  from: account,
  to: account,
  token,
  total: z.object({ value: integer.nullish() }),
  timestamp: z.string().nullish(),
  block_number: z.number().nullish(),
});
export const qieWrappedTokenAddress =
  "0x0087904d95bee9e5f24dc8852804b547981a9139";
const roundedUsd = (value: number) => value.toFixed(2);
const escrow = "0x12D1057a355717BfD86804fe95fd6af6Fd060bb6";
const withdrawal = new Interface([
  "event Withdrawn(address indexed account,address indexed recipient,uint256 amount)",
]);
const internal = z.object({
  transaction_hash: z.string(),
  from: account,
  to: account.nullish(),
  success: z.boolean().optional(),
  value: integer,
  timestamp: z.string().nullish(),
  block_number: z.number().nullish(),
});

async function escrowReceipts(
  rpc: JsonRpcProvider,
  address: string,
  since: number,
  height: number,
) {
  const event = withdrawal.getEvent("Withdrawn")!;
  const indexed = z
    .object({
      items: z.array(
        z.object({
          transaction_hash: z.string(),
          block_number: z.number(),
          topics: z.array(z.string().nullable()),
        }),
      ),
      next_page_params: z.unknown().nullish(),
    })
    .parse(
      await publicJson(
        "https://mainnet.qie.digital/api/v2/addresses/" +
          escrow +
          "/logs?topic=" +
          event.topicHash,
      ),
    );
  const topic = withdrawal.encodeFilterTopics(event, [null, address])[2];
  const hashes = new Set(
    indexed.items
      .filter((row) => row.block_number <= height && row.topics[2] === topic)
      .map((row) => row.transaction_hash),
  );
  const rows = await Promise.all(
    [...hashes].slice(0, 20).map(async (hash) => {
      const receipt = await rpc.getTransactionReceipt(hash);
      if (!receipt || receipt.status !== 1 || receipt.blockNumber > height)
        throw new Error("Escrow receipt is unavailable.");
      const block = await rpc.getBlock(receipt.blockNumber);
      if (!block || block.hash !== receipt.blockHash)
        throw new Error("Escrow receipt block could not be verified.");
      const movements = receipt.logs.flatMap((log) => {
        if (
          log.address !== escrow ||
          log.topics[0] !== event.topicHash ||
          log.topics[2] !== topic
        )
          return [];
        const result = withdrawal.decodeEventLog(event, log.data, log.topics);
        return [
          {
            hash,
            amount: result.amount as bigint,
            timestamp: new Date(block.timestamp * 1000).toISOString(),
          },
        ];
      });
      return block.timestamp * 1000 >= since ? movements : [];
    }),
  );
  return {
    rows: rows.flat(),
    capped: Boolean(indexed.next_page_params) || hashes.size > 20,
  };
}

export async function publicJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok)
    throw new Error(
      "The QIE data source returned HTTP " + response.status + ".",
    );
  return response.json();
}

async function resolveWallet(raw: unknown, testnet: boolean) {
  if (typeof raw === "string" && /^[a-z\d-]{1,63}\.qie$/i.test(raw.trim())) {
    if (testnet) throw new Error("Use an address on QIE Testnet.");
    const lookup = z.object({
      status: z.literal("SUCCESS"),
      data: z.object({ owner: z.string() }),
    });
    const result = lookup.parse(
      await publicJson(
        "https://sdk-live.qie.digital/api/v1/domains/public/lookup/" +
          raw.trim().toLowerCase(),
      ),
    );
    return qieAddress(result.data.owner);
  }
  return qieAddress(raw);
}

async function history<
  T extends { timestamp?: string | null; block_number?: number | null },
>(
  endpoint: string,
  schema: z.ZodType<T>,
  since: number,
  until: number,
  height: number,
) {
  const pageSchema = z.object({
    items: z.array(schema),
    next_page_params: z
      .record(z.string(), z.union([z.string(), z.number(), z.null()]))
      .nullish(),
  });
  let url = endpoint;
  const rows: T[] = [];
  for (let i = 0; i < 5; i++) {
    const page = pageSchema.parse(await publicJson(url));
    rows.push(
      ...page.items.filter(
        (row) =>
          row.block_number != null &&
          row.block_number <= height &&
          row.timestamp &&
          Date.parse(row.timestamp) >= since &&
          Date.parse(row.timestamp) <= until,
      ),
    );
    if (
      !page.next_page_params ||
      page.items.some(
        (row) => row.timestamp && Date.parse(row.timestamp) < since,
      )
    )
      return { rows, capped: false };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(page.next_page_params))
      if (value != null) query.set(key, String(value));
    url = endpoint + "?" + query;
  }
  return { rows, capped: true };
}

export async function qieWalletReport(raw: unknown, testnet = false) {
  const address = await resolveWallet(raw, testnet);
  const wallet = address.toLowerCase();
  const base =
    (testnet ? "https://testnet.qie.digital" : "https://mainnet.qie.digital") +
    "/api/v2/addresses/" +
    address;
  const balancesSchema = z.array(z.object({ token, value: integer }));
  const pricesSchema = z.object({
    tokens: z.array(
      z.object({
        address: z.string(),
        priceUsd: z.number().positive().nullish(),
        status: z.string().optional(),
        excluded: z.boolean().optional(),
      }),
    ),
  });
  return readQie(testnet, async (rpc, block) => {
    const end = block.timestamp * 1000;
    const start = end - 30 * 86_400_000;
    const [
      native,
      balances,
      transactions,
      transfers,
      market,
      traces,
      withdrawals,
    ] = await Promise.all([
      rpc.getBalance(address, block.number),
      publicJson(base + "/token-balances").then((value) =>
        balancesSchema.parse(value),
      ),
      history(base + "/transactions", transaction, start, end, block.number),
      history(base + "/token-transfers", transfer, start, end, block.number),
      testnet
        ? null
        : publicJson("https://api.dex.qie.digital/tokens")
            .then((value) => pricesSchema.parse(value))
            .catch(() => null),
      history(
        base + "/internal-transactions",
        internal,
        start,
        end,
        block.number,
      ).catch(() => null),
      testnet
        ? null
        : escrowReceipts(rpc, address, start, block.number).catch(() => null),
    ]);
    const warnings: string[] = [];
    const prices = new Map(
      market?.tokens
        .filter((x) => x.status === "verified" && !x.excluded && x.priceUsd)
        .map((x) => [x.address.toLowerCase(), x.priceUsd!]),
    );
    const fungible = balances.filter(
      (row) => row.token.type === "ERC-20" && BigInt(row.value) > 0n,
    );
    const assets = [
      {
        token: "QIE",
        tokenAddress: null,
        amountTokenUnits: formatUnits(native, 18),
        price: prices.get(qieWrappedTokenAddress),
      },
      ...fungible.flatMap((row) => {
        const decimals = Number(row.token.decimals ?? NaN);
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36)
          return [];
        return [
          {
            token: row.token.symbol?.slice(0, 32) || "Unknown token",
            tokenAddress: qieAddress(row.token.address),
            amountTokenUnits: formatUnits(row.value, decimals),
            price: prices.get(row.token.address.toLowerCase()),
          },
        ];
      }),
    ].map(({ price, ...asset }) => {
      const value =
        price === undefined ? null : Number(asset.amountTokenUnits) * price;
      return {
        ...asset,
        estimatedValueUsd:
          value !== null && Number.isFinite(value) ? value : null,
      };
    });
    const ranked = assets
      .filter((x) => x.estimatedValueUsd !== null && x.estimatedValueUsd > 0)
      .sort((a, b) => b.estimatedValueUsd! - a.estimatedValueUsd!);
    const pricedTotal = ranked.reduce(
      (sum, row) => sum + row.estimatedValueUsd!,
      0,
    );
    const leading = ranked[0];
    const concentration = leading
      ? Math.round((leading.estimatedValueUsd! / pricedTotal) * 1000) / 10
      : null;
    const unpriced = assets.filter(
      (x) => x.estimatedValueUsd === null && Number(x.amountTokenUnits) > 0,
    ).length;
    const qieExposure = ranked
      .filter(
        (row) =>
          row.tokenAddress === null ||
          row.tokenAddress.toLowerCase() === qieWrappedTokenAddress,
      )
      .reduce((sum, row) => sum + row.estimatedValueUsd!, 0);
    const qieAndWrappedQieSharePercent =
      pricedTotal > 0
        ? Math.round((qieExposure / pricedTotal) * 1000) / 10
        : null;
    let fees = 0n,
      incoming = 0n,
      outgoing = 0n;
    type Movement = {
      incoming: bigint;
      outgoing: bigint;
      types: Set<string>;
      timeUtc: string | null;
    };
    const byTransaction = new Map<string, Movement>();
    function record(
      hash: string,
      to: boolean,
      amount: bigint,
      type: string,
      timeUtc: string | null,
    ) {
      const group = byTransaction.get(hash) ?? {
        incoming: 0n,
        outgoing: 0n,
        types: new Set<string>(),
        timeUtc,
      };
      if (to) {
        incoming += amount;
        group.incoming += amount;
      } else {
        outgoing += amount;
        group.outgoing += amount;
      }
      group.types.add(type);
      byTransaction.set(hash, group);
    }
    for (const tx of transactions.rows) {
      const from = tx.from.hash.toLowerCase() === wallet,
        to = tx.to?.hash.toLowerCase() === wallet;
      if (from && tx.fee?.type === "actual" && tx.fee.value)
        fees += BigInt(tx.fee.value);
      if (
        !["ok", "success"].includes(tx.status ?? "") ||
        from === to ||
        BigInt(tx.value) === 0n
      )
        continue;
      record(
        tx.hash,
        to,
        BigInt(tx.value),
        "Top-level value transfer",
        tx.timestamp ?? null,
      );
    }
    const duplicateEscrowReceipts = [...(withdrawals?.rows ?? [])];
    for (const trace of traces?.rows ?? []) {
      const from = trace.from.hash.toLowerCase() === wallet;
      const to = trace.to?.hash.toLowerCase() === wallet;
      if (trace.success !== true || from === to || BigInt(trace.value) === 0n)
        continue;
      const matched =
        to && trace.from.hash.toLowerCase() === escrow.toLowerCase()
          ? duplicateEscrowReceipts.findIndex(
              (row) =>
                row.hash === trace.transaction_hash &&
                row.amount === BigInt(trace.value),
            )
          : -1;
      if (matched >= 0) {
        duplicateEscrowReceipts.splice(matched, 1);
        continue;
      }
      record(
        trace.transaction_hash,
        to,
        BigInt(trace.value),
        "Indexed internal transfer",
        trace.timestamp ?? null,
      );
    }
    for (const row of withdrawals?.rows ?? [])
      record(
        row.hash,
        true,
        row.amount,
        "AgentNest escrow withdrawal",
        row.timestamp,
      );
    const groups = [...byTransaction].sort(([hashA, a], [hashB, b]) => {
      const left = a.incoming + a.outgoing,
        right = b.incoming + b.outgoing;
      return left === right
        ? hashA.localeCompare(hashB)
        : left > right
          ? -1
          : 1;
    });
    const movements = groups.map(([transactionHash, row]) => ({
      type: [...row.types].join(" + "),
      incomingQie: formatUnits(row.incoming, 18),
      outgoingQie: formatUnits(row.outgoing, 18),
      transactionHash,
      timeUtc: row.timeUtc,
    }));
    const biggestInflows = groups
      .filter(([, row]) => row.incoming > 0n)
      .sort(([, a], [, b]) =>
        a.incoming === b.incoming ? 0 : a.incoming > b.incoming ? -1 : 1,
      )
      .slice(0, 2);
    const inflowShare =
      incoming > 0n
        ? Number(
            (biggestInflows.reduce(
              (total, [, row]) => total + row.incoming,
              0n,
            ) *
              1000n) /
              incoming,
          ) / 10
        : null;
    const largestInflows = biggestInflows.map(([transactionHash, row]) => ({
      type: [...row.types].join(" + "),
      amountQie: formatUnits(row.incoming, 18),
      transactionHash,
      timeUtc: row.timeUtc,
    }));
    if (
      transactions.capped ||
      transfers.capped ||
      traces?.capped ||
      withdrawals?.capped
    )
      warnings.push("The explorer history reached the five-page cap.");
    if (unpriced)
      warnings.push(
        `${unpriced} held assets were excluded from the USD subtotal because usable prices were unavailable.`,
      );
    warnings.push(
      "Observed flows use indexed transactions and successful traces plus verified AgentNest withdrawal events. Other unindexed transfers and rewards may be missing.",
    );
    if (!traces)
      warnings.push("The explorer’s internal transfer feed was unavailable.");
    else if (!traces.rows.length)
      warnings.push(
        "The explorer returned no internal transfer records for this window.",
      );
    if (!testnet && !withdrawals)
      warnings.push("AgentNest escrow withdrawal coverage was unavailable.");
    const net = incoming - outgoing;
    const analysis = [
      leading
        ? `QIE and WQIE together account for ${qieAndWrappedQieSharePercent}% of priced holdings. ${leading.token} is the largest priced holding at ${concentration}%.`
        : "No current holdings could be valued from the available verified price feed.",
      groups.length === 0
        ? "No QIE transfers were observed in this window."
        : `Observed transfers netted ${formatUnits(net, 18)} QIE, with ${formatUnits(fees, 18)} QIE in recorded outgoing fees.`,
      ...(inflowShare === null
        ? []
        : [
            `The largest ${biggestInflows.length === 1 ? "receipt accounts for" : "two receipts account for"} ${inflowShare}% of observed QIE inflow: ${largestInflows.map((row) => `${row.amountQie} QIE from ${row.type}`).join(" and ")}.`,
          ]),
    ].join(" ");
    const fungibleTransfers = transfers.rows.filter(
      (row) => row.token.type === "ERC-20",
    );
    const tokenChanges = new Map<
      string,
      { token: string; amount: bigint; decimals: number }
    >();
    for (const row of fungibleTransfers) {
      const from = row.from.hash.toLowerCase() === wallet,
        to = row.to.hash.toLowerCase() === wallet;
      if (from === to || !row.total.value || row.token.decimals == null)
        continue;
      const decimals = Number(row.token.decimals);
      if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36)
        continue;
      const tokenAddress = qieAddress(row.token.address);
      const entry = tokenChanges.get(tokenAddress) ?? {
        token: row.token.symbol?.slice(0, 32) || "Unknown token",
        amount: 0n,
        decimals,
      };
      if (entry.decimals !== decimals) continue;
      entry.amount += BigInt(row.total.value) * (to ? 1n : -1n);
      tokenChanges.set(tokenAddress, entry);
    }
    return {
      reportType: "qie-wallet",
      service: "Wallet Exposure & Activity Review",
      address,
      network: networkName(testnet),
      blockNumber: block.number,
      blockHash: block.hash,
      fromUtc: new Date(start).toISOString(),
      toUtc: new Date(end).toISOString(),
      analysis,
      exposure: {
        pricedHoldingsUsd: leading ? roundedUsd(pricedTotal) : null,
        qieAndWrappedQieValueUsd: leading ? roundedUsd(qieExposure) : null,
        qieAndWrappedQieSharePercent,
        largestPricedHoldingToken: leading?.token ?? null,
        largestPricedHoldingSharePercent: concentration,
        unpricedAssetCount: unpriced,
      },
      holdings: [...ranked, ...assets.filter((x) => !ranked.includes(x))]
        .slice(0, 30)
        .map((asset) => ({
          ...asset,
          shareOfPricedHoldingsPercent:
            asset.estimatedValueUsd !== null && pricedTotal > 0
              ? Math.round((asset.estimatedValueUsd / pricedTotal) * 1000) / 10
              : null,
        })),
      activity30d: {
        incomingQie: formatUnits(incoming, 18),
        outgoingQie: formatUnits(outgoing, 18),
        netTransfersQie: formatUnits(net, 18),
        recordedGasFeesQie: formatUnits(fees, 18),
        netObservedChangeAfterGasQie: formatUnits(net - fees, 18),
        largestInflowsSharePercent: inflowShare,
        topLevelTransactions: transactions.rows.length,
        observedTransferTransactions: groups.length,
      },
      largestInflows,
      largestNativeTransfers: movements.slice(0, 5),
      observedTokenNetTransfers: Array.from(
        tokenChanges,
        ([tokenAddress, entry]) => ({
          token: entry.token,
          tokenAddress,
          netTokenUnits: formatUnits(entry.amount, entry.decimals),
        }),
      ).slice(0, 30),
      coverage: {
        historyCapped: Boolean(
          transactions.capped ||
          transfers.capped ||
          traces?.capped ||
          withdrawals?.capped,
        ),
        observedTokenTransfers: fungibleTransfers.length,
        holdingsLimit: 30,
        prices:
          "Indicative verified QIEDEX spot prices. Explorer token balances and prices are current snapshots.",
      },
      warnings,
    };
  });
}
