import { PublicHttpError } from "./public-http-error";
import {
  Interface,
  ZeroAddress,
  formatUnits,
  getAddress,
  id,
  keccak256,
  toBeHex,
  toQuantity,
  verifyMessage,
} from "ethers";
import { z } from "zod";
import {
  aaveTask,
  analyzedMarket,
  contractSecurityTask,
  marketSnapshotTask,
  polymarketSnapshot,
  polymarketTask,
  redeemableTask,
  type DefiDelivery,
  type DefiRequest,
  type DefiTask,
} from "./defi-jobs";
import { hashObject } from "./hash";
import { goldskyWalletSnapshot } from "./goldsky-positions";
import {
  analyzeMarketTrades,
  marketTradeEvidence,
  walletPerformance,
} from "./polymarket-analysis";
import { historicalMarket } from "./polymarket-market-catalog";
import { socialFetchMarketEvent } from "./social-fetch-market";
import { poolNetworks, type PoolNetwork } from "./pool-networks";
import { nodes } from "./public-rpc";
import { pilotVerifier } from "./qie-signer";

const positionsPage = z.object({
  data: z
    .array(
      z.object({
        condition_id: z.string(),
        title: z.string(),
        event_slug: z.string(),
        outcome: z.string(),
        current_value: z.number().nullish(),
        realized_pnl: z.number().nullish(),
        redeemable: z.boolean(),
      }),
    )
    .max(100),
  pagination: z.object({
    next_cursor: z.string().nullish(),
    has_more: z.boolean(),
  }),
});

async function marketPositions(
  address: string,
  status: "OPEN" | "CLOSED" | "REDEEMABLE",
) {
  const url = new URL("https://data-api.polymarket.com/v2/positions");
  url.search = new URLSearchParams({
    user: address,
    status,
    limit: "100",
    ...(status === "CLOSED"
      ? { sort_by: "TIMESTAMP" }
      : { filter_amount: "0", include_archived: "true" }),
  }).toString();
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  }).catch(() => {
    throw new PublicHttpError(
      "Polymarket could not be reached. Try again before opening an order.",
    );
  });
  if (!response.ok)
    throw new PublicHttpError(
      `Polymarket positions are temporarily unavailable (HTTP ${response.status}).`,
    );
  const page = positionsPage.parse(await response.json());
  return {
    limited: page.pagination.has_more || Boolean(page.pagination.next_cursor),
    rows: page.data.map((row) => ({
      redeemable: row.redeemable,
      position: {
        conditionId: row.condition_id,
        marketTitle: row.title.slice(0, 500),
        marketSlug: row.event_slug.slice(0, 500),
        outcome: row.outcome.slice(0, 200),
        positionValueUsd: row.current_value ?? null,
        realizedPnlUsd: row.realized_pnl ?? null,
      },
    })),
  };
}

type NewMarketTask =
  z.infer<typeof marketSnapshotTask> | z.infer<typeof redeemableTask>;
function serviceSnapshotMessage(
  task:
    | Omit<z.infer<typeof marketSnapshotTask>, "snapshotSignature">
    | Omit<z.infer<typeof redeemableTask>, "snapshotSignature">,
) {
  return `AgentCourt ${task.kind} snapshot v1\n${hashObject(task)}`;
}

async function deliverMarketService(
  task: NewMarketTask,
): Promise<DefiDelivery> {
  const { snapshotSignature, ...unsigned } = task;
  if (
    verifyMessage(serviceSnapshotMessage(unsigned), snapshotSignature) !==
    (await pilotVerifier()).address
  )
    throw new PublicHttpError(
      "The Polymarket snapshot signature is invalid. Review the order again.",
    );
  if (task.kind === "polymarket-market") {
    const { kind, eventSlug, marketSlug, snapshot } = task;
    return {
      kind,
      eventSlug,
      ...(marketSlug ? { marketSlug } : {}),
      ...snapshot,
      ...(snapshot.analysisEvidence
        ? {
            marketAnalysis: analyzeMarketTrades(snapshot.analysisEvidence),
          }
        : {}),
    };
  }
  const { positions } = task.snapshot;
  return {
    kind: task.kind,
    address: task.address,
    ...task.snapshot,
    redeemablePositionCount: positions.length,
    markedValueUsd: positions.some((row) => row.positionValueUsd === null)
      ? null
      : positions.reduce((sum, row) => sum + (row.positionValueUsd ?? 0), 0),
    ...(task.snapshot.goldskyPositions
      ? {
          walletPerformance: walletPerformance(task.snapshot.goldskyPositions),
          markedValueUsd: null,
        }
      : {}),
  };
}

const gammaEvent = z.object({
  slug: z.string(),
  title: z.string(),
  negRisk: z.boolean().optional(),
  volume: z.union([z.string(), z.number()]).nullish(),
  markets: z.array(
    z.object({
      slug: z.string(),
      question: z.string(),
      groupItemTitle: z.string().nullish(),
      closed: z.boolean().nullish(),
      active: z.boolean().nullish(),
      closedTime: z.string().nullish(),
      umaResolutionStatus: z.string().nullish(),
      volume: z.union([z.string(), z.number()]).nullish(),
      volumeNum: z.number().nonnegative().nullish(),
      liquidityNum: z.number().nonnegative().nullish(),
      liquidity: z.union([z.string(), z.number()]).nullish(),
      volume24hr: z.number().nonnegative().nullish(),
      outcomes: z.unknown(),
      outcomePrices: z.unknown(),
      clobTokenIds: z.unknown().optional(),
      resolutionSource: z.string().nullish(),
      endDate: z.string().nullish(),
    }),
  ),
});

function gammaArray(value: unknown): unknown[] {
  try {
    const decoded = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(decoded) ? decoded : [];
  } catch {
    return [];
  }
}

function nonnegativeNumber(value: unknown) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim()))
    return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function marketTimestamp(value: string | null | undefined) {
  const timestamp = Date.parse(value ?? "");
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

type EventMarket =
  | z.infer<typeof gammaEvent>["markets"][number]
  | Awaited<ReturnType<typeof socialFetchMarketEvent>>["markets"][number];

function reportedMarketDetails(
  market: EventMarket,
): NonNullable<z.infer<typeof analyzedMarket>["marketDetails"]> {
  const labels = gammaArray(market.outcomes);
  const reportedWinner =
    "winningOutcome" in market ? market.winningOutcome : null;
  const resolved = market.umaResolutionStatus?.toLowerCase() === "resolved";
  const prices = gammaArray(market.outcomePrices).map(nonnegativeNumber);
  const finalOutcome =
    resolved && prices.length === 2 && prices.includes(1) && prices.includes(0)
      ? labels[prices.indexOf(1)]
      : null;
  const winner =
    market.closed && reportedWinner && labels.includes(reportedWinner)
      ? reportedWinner
      : finalOutcome;
  const volume =
    "volumeNum" in market ? (market.volumeNum ?? market.volume) : market.volume;
  return {
    status:
      resolved || typeof winner === "string"
        ? "resolved"
        : market.closed
          ? "closed"
          : market.active === true
            ? "open"
            : market.active === false
              ? "inactive"
              : "unavailable",
    winningOutcome: typeof winner === "string" ? winner.slice(0, 200) : null,
    lifetimeVolumeUsd: nonnegativeNumber(volume),
    scheduledEndAt: marketTimestamp(
      "scheduledEndDate" in market ? market.scheduledEndDate : market.endDate,
    ),
    closedAt: marketTimestamp(market.closedTime),
  };
}

async function lookupMarketEvent(
  task: Extract<DefiRequest, { kind: "polymarket-market" }>,
) {
  const response = await fetch(
    `https://gamma-api.polymarket.com/events/slug/${task.eventSlug}`,
    {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    },
  ).catch(() => {
    throw new PublicHttpError(
      "Polymarket market data could not be reached. Try again before opening an order.",
    );
  });
  if (response.status === 404)
    throw new PublicHttpError(
      "Polymarket could not find that event. Check the link.",
    );
  if (!response.ok)
    throw new PublicHttpError(
      `Polymarket market data is temporarily unavailable (HTTP ${response.status}).`,
    );
  const result = gammaEvent.safeParse(await response.json());
  if (!result.success || result.data.slug !== task.eventSlug)
    throw new PublicHttpError(
      "Polymarket returned an unreadable event. Try another link.",
    );
  return result.data;
}

async function previewMarket(
  task: Extract<DefiRequest, { kind: "polymarket-market" }>,
) {
  if (task.analysis) return previewMarketAnalysis(task);
  const event = await lookupMarketEvent(task);
  const selected = task.marketSlug
    ? event.markets.filter((market) => market.slug === task.marketSlug)
    : event.markets;
  if (!selected.length)
    throw new PublicHttpError(
      "The requested market was not found in this event.",
    );
  const markets = selected.slice(0, 50).map((market) => {
    const labels = gammaArray(market.outcomes);
    const prices = gammaArray(market.outcomePrices);
    return {
      marketSlug: market.slug,
      question: market.question.slice(0, 500),
      closed: market.closed ?? null,
      liquidityUsd: market.liquidityNum ?? nonnegativeNumber(market.liquidity),
      volume24hUsd: market.volume24hr ?? null,
      outcomes: labels.slice(0, 30).flatMap((label, index) => {
        if (typeof label !== "string" || !label.trim()) return [];
        const price = nonnegativeNumber(prices[index]);
        return [
          {
            label: label.slice(0, 200),
            impliedProbabilityPercent:
              price === null || price > 1
                ? null
                : Number((price * 100).toFixed(6)),
          },
        ];
      }),
    };
  });
  const unsigned = {
    ...task,
    snapshot: {
      eventTitle: event.title.slice(0, 500),
      fetchedAt: new Date().toISOString(),
      markets,
      coverageLimited: selected.length > 50,
    },
  };
  const taskWithEvidence = marketSnapshotTask.parse({
    ...unsigned,
    snapshotSignature: await (
      await pilotVerifier()
    ).signMessage(serviceSnapshotMessage(unsigned)),
  });
  return {
    task: taskWithEvidence,
    delivery: await deliverMarketService(taskWithEvidence),
  };
}

async function lookupAnalysisEvent(
  task: Extract<DefiRequest, { kind: "polymarket-market" }>,
) {
  const metadataKey = process.env.SOCIAL_FETCH_API_KEY?.trim();
  if (metadataKey) {
    try {
      return {
        event: await socialFetchMarketEvent(task.eventSlug, metadataKey),
        source: "Social Fetch" as const,
      };
    } catch {
      // The official API can still serve the event if the backup feed fails.
    }
  }
  return {
    event: await lookupMarketEvent(task),
    source: "Polymarket Gamma" as const,
  };
}

async function previewMarketAnalysis(
  task: Extract<DefiRequest, { kind: "polymarket-market" }>,
) {
  const key = process.env.GOLDSKY_FEEDS_API_KEY?.trim();
  if (!key)
    throw new PublicHttpError(
      "Market Analysis is unavailable until its data feed is connected.",
    );
  const historical =
    task.eventSlug === historicalMarket.eventSlug &&
    (!task.marketSlug || task.marketSlug === historicalMarket.market.slug);
  const metadata = historical ? undefined : await lookupAnalysisEvent(task);
  const event = metadata?.event;
  const selected =
    event?.markets.filter(
      (market) => !task.marketSlug || market.slug === task.marketSlug,
    ) ?? [];
  const markets = historical
    ? [analyzedMarket.parse(historicalMarket.market)]
    : selected
        .flatMap((market) => {
          const ids = gammaArray(market.clobTokenIds);
          const labels = gammaArray(market.outcomes);
          const parsed = analyzedMarket.safeParse({
            slug: market.slug,
            question: market.question,
            resolutionSource: market.resolutionSource?.slice(0, 500) ?? null,
            marketDetails: reportedMarketDetails(market),
            outcomes: ids.map((tokenId, index) => ({
              tokenId,
              label: labels[index],
            })),
          });
          return parsed.success && new Set(ids).size === 2 ? [parsed.data] : [];
        })
        .slice(0, 4);
  if (markets.length === 0)
    throw new PublicHttpError(
      "The link did not resolve to a supported market with verified outcome tokens.",
    );
  const fetchedAt = new Date().toISOString();
  const endTimes = selected.map((market) => Date.parse(market.endDate ?? ""));
  const historicalEnd = historical
    ? Date.parse(historicalMarket.endDate)
    : selected.length &&
        selected.every((market) => market.closed) &&
        endTimes.every(Number.isFinite)
      ? Math.max(...endTimes)
      : Date.parse(fetchedAt);
  const end = Math.min(historicalEnd, Date.parse(fetchedAt));
  const windowEnd = new Date(end).toISOString();
  const windowStart = new Date(end - 86_400_000).toISOString();
  const evidence = await Promise.all(
    markets.map((market) =>
      marketTradeEvidence(market, key, windowStart, windowEnd),
    ),
  );
  if (
    evidence.every((market) =>
      market.outcomes.every((outcome) => !outcome.trades.length),
    )
  )
    throw new PublicHttpError(
      "No usable trades were found in the report window. No order was opened.",
    );
  const options =
    event?.markets.slice(0, 1000).map((market) => {
      const details = reportedMarketDetails(market);
      return {
        label: (
          market.groupItemTitle?.trim() ||
          market.question.trim() ||
          market.slug
        ).slice(0, 500),
        winningOutcome: details.winningOutcome,
        lifetimeVolumeUsd: details.lifetimeVolumeUsd,
      };
    }) ?? [];
  const winningOptions = options.filter(
    (option) => option.winningOutcome?.toLowerCase() === "yes",
  );
  const eventOverview = historical
    ? historicalMarket.eventOverview
    : {
        lifetimeVolumeUsd: nonnegativeNumber(event?.volume),
        optionCount: event?.markets.length ?? 0,
        options,
        winningOption:
          event?.negRisk &&
          options.length === event.markets.length &&
          winningOptions.length === 1 &&
          options.every((option) =>
            /^(yes|no)$/i.test(option.winningOutcome ?? ""),
          )
            ? winningOptions[0].label
            : null,
      };
  const unsigned = {
    ...task,
    snapshot: {
      fetchedAt,
      eventTitle: event?.title.slice(0, 500) ?? historicalMarket.eventTitle,
      markets: [],
      coverageLimited: historical
        ? !task.marketSlug
        : markets.length < selected.length,
      analysisEvidence: {
        windowStart,
        windowEnd,
        eventOverview,
        metadataSource:
          metadata?.source ?? ("Historical market catalog" as const),
        markets: evidence,
      },
    },
  };
  const approved = marketSnapshotTask.parse({
    ...unsigned,
    snapshotSignature: await (
      await pilotVerifier()
    ).signMessage(serviceSnapshotMessage(unsigned)),
  });
  return { task: approved, delivery: await deliverMarketService(approved) };
}

async function previewRedeemable(
  task: Extract<DefiRequest, { kind: "polymarket-redeemable" }>,
) {
  const key = process.env.GOLDSKY_FEEDS_API_KEY?.trim();
  if (task.analysis && !key)
    throw new PublicHttpError(
      "Wallet Performance Breakdown is unavailable until its data feed is connected.",
    );
  const snapshot =
    task.analysis && key
      ? await goldskyWalletSnapshot(task.address, key)
      : undefined;
  const result = snapshot
    ? undefined
    : await marketPositions(task.address, "REDEEMABLE");
  const unsigned = {
    ...task,
    snapshot: {
      fetchedAt: snapshot?.fetchedAt ?? new Date().toISOString(),
      positions:
        result?.rows
          .filter((row) => row.redeemable)
          .map((row) => row.position) ?? [],
      coverageLimited: snapshot?.coverageLimited ?? result!.limited,
      ...(snapshot ? { goldskyPositions: snapshot.goldskyPositions } : {}),
    },
  };
  const taskWithEvidence = redeemableTask.parse({
    ...unsigned,
    snapshotSignature: await (
      await pilotVerifier()
    ).signMessage(serviceSnapshotMessage(unsigned)),
  });
  return {
    task: taskWithEvidence,
    delivery: await deliverMarketService(taskWithEvidence),
  };
}

function snapshotMessage(
  address: string,
  snapshot: z.infer<typeof polymarketSnapshot>,
) {
  return `AgentCourt Polymarket snapshot v1\n${hashObject({ address, snapshot })}`;
}

async function marketDelivery(
  task: z.infer<typeof polymarketTask>,
): Promise<DefiDelivery> {
  const { address, snapshot, snapshotSignature } = task;
  if (
    verifyMessage(snapshotMessage(address, snapshot), snapshotSignature) !==
    (await pilotVerifier()).address
  )
    throw new PublicHttpError(
      "The Polymarket snapshot signature is invalid. Review the order again.",
    );
  if (snapshot.goldskyPositions) {
    return {
      kind: task.kind,
      address,
      fetchedAt: snapshot.fetchedAt,
      snapshot,
      openPositionValueUsd: null,
      realizedPnlUsd: null,
      largestMarketExposurePercent: null,
    };
  }
  const byMarket = new Map<string, number>();
  for (const row of snapshot.open) {
    if (row.positionValueUsd !== null)
      byMarket.set(
        row.conditionId,
        (byMarket.get(row.conditionId) ?? 0) + row.positionValueUsd,
      );
  }
  const openPositionValueUsd = snapshot.open.some(
    (row) => row.positionValueUsd === null,
  )
    ? null
    : [...byMarket.values()].reduce((sum, value) => sum + value, 0);
  const realizedPnlUsd = snapshot.closed.some(
    (row) => row.realizedPnlUsd === null,
  )
    ? null
    : snapshot.closed.reduce((sum, row) => sum + (row.realizedPnlUsd ?? 0), 0);
  return {
    kind: task.kind,
    address,
    fetchedAt: snapshot.fetchedAt,
    snapshot,
    openPositionValueUsd,
    realizedPnlUsd,
    largestMarketExposurePercent:
      openPositionValueUsd && openPositionValueUsd > 0
        ? Math.min(
            100,
            (Math.max(...byMarket.values()) / openPositionValueUsd) * 100,
          )
        : null,
  };
}

type Rpc = (method: string, params: unknown[]) => Promise<unknown>;
type Block = { block: number; blockHash: string };
class UnsupportedInput extends Error {}

async function atBlock<T>(
  network: PoolNetwork,
  pinned: Block | undefined,
  read: (rpc: Rpc, tag: string, block: Block) => Promise<T>,
) {
  let failure: unknown;
  for (const url of nodes[network]) {
    try {
      const rpc: Rpc = async (method, params) => {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(6500),
        });
        if (!response.ok)
          throw new PublicHttpError(
            `${poolNetworks[network].name} RPC is unavailable.`,
          );
        const payload = await response.json();
        if (
          method === "eth_call" &&
          (payload.error?.code === 3 ||
            /execution reverted/i.test(payload.error?.message ?? ""))
        )
          return "0x";
        if (payload.error || payload.result == null)
          throw new PublicHttpError(
            `${poolNetworks[network].name} RPC could not read the requested evidence.`,
          );
        return payload.result;
      };
      const blockSchema = z.object({
        number: z.string().regex(/^0x[0-9a-f]+$/i),
        hash: z.string().regex(/^0x[0-9a-f]{64}$/i),
      });
      const [chain, header] = await Promise.all([
        rpc("eth_chainId", []),
        rpc("eth_getBlockByNumber", [
          pinned ? toQuantity(pinned.block) : "latest",
          false,
        ]),
      ]);
      if (Number(chain) !== poolNetworks[network].chainId)
        throw new PublicHttpError("The RPC returned the wrong network.");
      const parsed = blockSchema.parse(header);
      const block = Number(parsed.number);
      const blockHash = parsed.hash.toLowerCase();
      if (
        !Number.isSafeInteger(block) ||
        block < 1 ||
        (pinned &&
          (pinned.block !== block ||
            pinned.blockHash.toLowerCase() !== blockHash))
      )
        throw new PublicHttpError(
          "The approved block is no longer available as a canonical block.",
        );
      const result = await read(rpc, parsed.number, { block, blockHash });
      const recheck = blockSchema.parse(
        await rpc("eth_getBlockByNumber", [parsed.number, false]),
      );
      if (recheck.hash.toLowerCase() !== blockHash)
        throw new PublicHttpError("The source block changed during the read.");
      return result;
    } catch (error) {
      if (error instanceof UnsupportedInput) throw error;
      failure = error;
    }
  }
  throw failure ?? new Error("The source network is unavailable.");
}

const byteString = z.string().regex(/^0x(?:[0-9a-f]{2})*$/i);
const abi = new Interface([
  "function owner() view returns (address)",
  "function paused() view returns (bool)",
  "function masterMinter() view returns (address)",
  "function blacklister() view returns (address)",
  "function implementation() view returns (address)",
  "function getUserAccountData(address) view returns (uint256, uint256, uint256, uint256, uint256, uint256)",
  "function ADDRESSES_PROVIDER() view returns (address)",
  "function getUserEMode(address) view returns (uint256)",
  "function getPoolDataProvider() view returns (address)",
  "function getPriceOracle() view returns (address)",
  "function getUserReserveData(address,address) view returns (uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint40,bool)",
  "function getReserveConfigurationData(address) view returns (uint256,uint256,uint256,uint256,uint256,bool,bool,bool,bool,bool)",
  "function getAssetPrice(address) view returns (uint256)",
]);

async function readContract(
  rpc: Rpc,
  tag: string,
  to: string,
  method: string,
  args: string[] = [],
) {
  const data = await rpc("eth_call", [
    { to, data: abi.encodeFunctionData(method, args) },
    tag,
  ]);
  try {
    return abi.decodeFunctionResult(method, byteString.parse(data));
  } catch {
    return null;
  }
}

function slotAddress(raw: unknown) {
  const data = z
    .string()
    .regex(/^0x[0-9a-f]{64}$/i)
    .parse(raw);
  if (!/^0x0{24}/i.test(data)) return null;
  const value = getAddress(`0x${data.slice(-40)}`);
  return value === ZeroAddress ? null : value;
}

async function inspectContract(
  task: Extract<DefiRequest, { kind: "contract-security" }>,
  pinned?: Block,
) {
  return atBlock(task.network, pinned, async (rpc, tag, block) => {
    const { address, network } = task;
    const code = byteString.parse(await rpc("eth_getCode", [address, tag]));
    if (code === "0x")
      throw new UnsupportedInput(
        "No deployed contract was found at this address on the selected network.",
      );
    async function readSlot(field: string) {
      return slotAddress(
        await rpc("eth_getStorageAt", [
          address,
          toBeHex(BigInt(id(`eip1967.proxy.${field}`)) - 1n, 32),
          tag,
        ]),
      );
    }
    const [implementation, beacon, admin, owner, pause, minter, blocklister] =
      await Promise.all([
        readSlot("implementation"),
        readSlot("beacon"),
        readSlot("admin"),
        readContract(rpc, tag, address, "owner"),
        readContract(rpc, tag, address, "paused"),
        readContract(rpc, tag, address, "masterMinter"),
        readContract(rpc, tag, address, "blacklister"),
      ]);
    const beaconImpl = beacon
      ? await readContract(rpc, tag, beacon, "implementation")
      : null;
    const legacyImplementation =
      implementation || beacon
        ? null
        : slotAddress(
            await rpc("eth_getStorageAt", [
              address,
              id("org.zeppelinos.proxy.implementation"),
              tag,
            ]),
          );
    const legacyAdmin = legacyImplementation
      ? slotAddress(
          await rpc("eth_getStorageAt", [
            address,
            id("org.zeppelinos.proxy.admin"),
            tag,
          ]),
        )
      : null;
    const delivery: DefiDelivery = {
      kind: task.kind,
      address,
      network,
      ...block,
      contractCodeHash: keccak256(code),
      proxyStandard:
        implementation || beacon
          ? "erc-1967"
          : legacyImplementation
            ? "legacy-zeppelinos"
            : null,
      proxyImplementationAddress:
        implementation ?? beaconImpl?.[0] ?? legacyImplementation,
      proxyBeaconAddress: beacon,
      proxyAdminAddress: legacyAdmin ?? admin,
      reportedOwnerAddress: owner?.[0] ?? null,
      pausedAtBlock: pause?.[0] ?? null,
      reportedMinterAddress: minter?.[0] ?? null,
      reportedBlocklistAdminAddress: blocklister?.[0] ?? null,
    };
    return {
      task: contractSecurityTask.parse({ ...task, ...block }),
      delivery,
    };
  });
}

const aavePools = {
  ethereum: "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2",
  base: "0xA238Dd80C259a72e81d7e4664a9801593F98d1c5",
};
const wad = 10n ** 18n;
async function stressAave(
  task: Extract<DefiRequest, { kind: "aave" }>,
  pinned?: Block,
) {
  return atBlock(task.network, pinned, async (rpc, tag, block) => {
    const { address, network, collateralAsset } = task;
    const poolAddress = aavePools[network];
    async function read(to: string, method: string, ...args: string[]) {
      const result = await readContract(rpc, tag, to, method, args);
      if (!result)
        throw new PublicHttpError(
          "The Aave market or collateral data could not be read at this block.",
        );
      return result;
    }
    const [collateral, debt, , threshold, , health] = (await read(
      poolAddress,
      "getUserAccountData",
      address,
    )) as unknown as [bigint, bigint, bigint, bigint, bigint, bigint];
    let affectedHealth = health;
    if (collateralAsset && debt > 0n) {
      const [[provider], [emode]] = await Promise.all([
        read(poolAddress, "ADDRESSES_PROVIDER"),
        read(poolAddress, "getUserEMode", address),
      ]);
      if (emode !== 0n)
        throw new UnsupportedInput(
          "This wallet uses Aave eMode. Clear the collateral token to stress all collateral together.",
        );
      const [[dataProvider], [oracle]] = await Promise.all([
        read(provider, "getPoolDataProvider"),
        read(provider, "getPriceOracle"),
      ]);
      const [reserve, config, [price]] = await Promise.all([
        read(dataProvider, "getUserReserveData", collateralAsset, address),
        read(dataProvider, "getReserveConfigurationData", collateralAsset),
        read(oracle, "getAssetPrice", collateralAsset),
      ]);
      const balance: bigint = reserve[0];
      const decimals: bigint = config[0];
      const assetThreshold: bigint = config[2];
      if (
        !reserve[8] ||
        balance === 0n ||
        price === 0n ||
        decimals > 36n ||
        assetThreshold === 0n
      )
        throw new UnsupportedInput(
          "This token is not active collateral for this wallet on the selected market.",
        );
      const weight =
        (balance * BigInt(price) * assetThreshold * wad) /
        (10n ** decimals * 10_000n * debt);
      affectedHealth = weight > health ? health : weight;
    }
    const scenarios =
      debt === 0n
        ? []
        : [5, 10, 20].map((collateralPriceDropPercent) => {
            const stressed =
              health -
              (affectedHealth * BigInt(collateralPriceDropPercent)) / 100n;
            return {
              collateralPriceDropPercent,
              healthFactor: formatUnits(stressed, 18),
              belowLiquidationThreshold: stressed < wad,
            };
          });
    const delivery: DefiDelivery = {
      kind: task.kind,
      address,
      network,
      ...block,
      poolAddress,
      stressedCollateralAddress: collateralAsset ?? null,
      collateralValueUsd: formatUnits(collateral, 8),
      debtValueUsd: formatUnits(debt, 8),
      liquidationThresholdPercent: Number(threshold) / 100,
      healthFactor: debt === 0n ? null : formatUnits(health, 18),
      scenarios,
    };
    return { task: aaveTask.parse({ ...task, ...block }), delivery };
  });
}

async function polymarketWalletSnapshot(address: string) {
  const key = process.env.GOLDSKY_FEEDS_API_KEY?.trim();
  if (key) return goldskyWalletSnapshot(address, key);
  const [open, closed] = await Promise.all([
    marketPositions(address, "OPEN"),
    marketPositions(address, "CLOSED"),
  ]);
  return polymarketSnapshot.parse({
    fetchedAt: new Date().toISOString(),
    open: open.rows.filter((row) => !row.redeemable).map((row) => row.position),
    closed: closed.rows.map((row) => row.position),
    redeemable: open.rows
      .filter((row) => row.redeemable)
      .map((row) => row.position),
    coverageLimited: open.limited || closed.limited,
  });
}

export async function previewDefi(task: DefiRequest) {
  if (task.kind === "polymarket-market") return previewMarket(task);
  if (task.kind === "polymarket-redeemable") return previewRedeemable(task);
  if (task.kind === "contract-security") return inspectContract(task);
  if (task.kind === "aave") return stressAave(task);
  const snapshot = await polymarketWalletSnapshot(task.address);
  const snapshotSignature = await (
    await pilotVerifier()
  ).signMessage(snapshotMessage(task.address, snapshot));
  const approved = polymarketTask.parse({
    ...task,
    snapshot,
    snapshotSignature,
  });
  return { task: approved, delivery: await marketDelivery(approved) };
}

export async function runDefi(task: DefiTask) {
  if (
    task.kind === "polymarket-market" ||
    task.kind === "polymarket-redeemable"
  )
    return deliverMarketService(task);
  if (task.kind === "contract-security")
    return (await inspectContract(task, task)).delivery;
  if (task.kind === "aave") return (await stressAave(task, task)).delivery;
  return marketDelivery(task);
}
