import { Signature, getAddress, isAddress, ZeroAddress } from "ethers";
import { z } from "zod";
import { poolNetwork } from "./pool-networks";

export const defiKinds = [
  "polymarket",
  "polymarket-market",
  "polymarket-redeemable",
  "contract-security",
  "aave",
] as const;
export const aaveNetwork = z.enum(["ethereum", "base"]);
const address = z
  .string()
  .trim()
  .refine(isAddress, "Enter a valid EVM address.")
  .transform(getAddress)
  .refine((value) => value !== ZeroAddress, "Use a nonzero address.");
const observedAddress = z.string().refine(isAddress).nullable();
const hash = z.string().regex(/^0x[0-9a-f]{64}$/i);
const sourceBlock = {
  block: z.number().int().positive(),
  blockHash: hash,
};
const title = z.string().trim().min(3).max(100);

export const polymarketRequest = z.strictObject({
  kind: z.literal("polymarket"),
  title,
  address,
});
const slug = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const marketSnapshotRequest = z.strictObject({
  kind: z.literal("polymarket-market"),
  title,
  eventSlug: slug,
  marketSlug: slug.optional(),
  analysis: z.literal("goldsky-market/1").optional(),
});
export const redeemableRequest = polymarketRequest.extend({
  kind: z.literal("polymarket-redeemable"),
  analysis: z.literal("wallet-performance/1").optional(),
});

export function parsePolymarketLink(value: string) {
  const input = value.trim();
  if (slug.safeParse(input).success) return { eventSlug: input };
  try {
    const url = new URL(input);
    const parts = url.pathname.split("/").filter(Boolean);
    if (
      url.protocol === "https:" &&
      ["polymarket.com", "www.polymarket.com"].includes(url.hostname) &&
      !url.port &&
      !url.username &&
      !url.password &&
      parts[0] === "event" &&
      (parts.length === 2 || parts.length === 3)
    ) {
      return {
        eventSlug: slug.parse(parts[1]),
        ...(parts[2] ? { marketSlug: slug.parse(parts[2]) } : {}),
      };
    }
  } catch {
    /* Use one message for invalid links and slugs. */
  }
  throw new Error(
    "Paste a Polymarket event or market link, or enter an event slug.",
  );
}
export const contractSecurityRequest = z.strictObject({
  kind: z.literal("contract-security"),
  title,
  address,
  network: poolNetwork,
});
export const aaveRequest = z.strictObject({
  kind: z.literal("aave"),
  title,
  address,
  network: aaveNetwork,
  collateralAsset: address.optional(),
});

const marketRow = z.strictObject({
  conditionId: hash,
  marketTitle: z.string().max(500),
  marketSlug: z
    .string()
    .regex(/^[a-zA-Z0-9-]*$/)
    .max(500),
  outcome: z.string().max(200),
  positionValueUsd: z.number().nonnegative().nullable(),
  realizedPnlUsd: z.number().nullable(),
});
const positionUnits = z
  .string()
  .regex(/^-?\d{1,78}(?:\.\d{1,6})?$/)
  .nullable();
const goldskyPosition = z.strictObject({
  tokenId: z.string().regex(/^\d{1,78}$/),
  positionSizeShares: positionUnits,
  averageEntryPriceUsdcPerShare: positionUnits,
  realizedPnlUsdc: positionUnits,
  block: z.number().int().positive().nullable(),
});

export const polymarketSnapshot = z.strictObject({
  fetchedAt: z.iso.datetime(),
  open: z.array(marketRow).max(100),
  closed: z.array(marketRow).max(100),
  redeemable: z.array(marketRow).max(100),
  coverageLimited: z.boolean(),
  goldskyPositions: z.array(goldskyPosition).max(100).optional(),
});
const snapshotSignature = z
  .string()
  .regex(/^0x[0-9a-f]{130}$/i)
  .refine((value) => {
    try {
      return Signature.from(value).isValid();
    } catch {
      return false;
    }
  });
export const polymarketTask = polymarketRequest.extend({
  snapshot: polymarketSnapshot,
  snapshotSignature,
});
const redeemableSnapshot = z.strictObject({
  fetchedAt: z.iso.datetime(),
  positions: z.array(marketRow).max(100),
  coverageLimited: z.boolean(),
  goldskyPositions: z.array(goldskyPosition).max(100).optional(),
});
export const redeemableTask = redeemableRequest.extend({
  snapshot: redeemableSnapshot,
  snapshotSignature,
});
const marketMetrics = z.strictObject({
  marketSlug: slug,
  question: z.string().min(1).max(500),
  closed: z.boolean().nullable(),
  liquidityUsd: z.number().nonnegative().nullable(),
  volume24hUsd: z.number().nonnegative().nullable(),
  outcomes: z
    .array(
      z.strictObject({
        label: z.string().min(1).max(200),
        impliedProbabilityPercent: z.number().min(0).max(100).nullable(),
      }),
    )
    .max(30),
});
const marketAnalysisTrade = z.strictObject({
  time: z.number().int().positive(),
  block: z.number().int().positive(),
  transaction: hash,
  priceUsdc: z.number().min(0).max(1),
  amountUsdc: z.number().nonnegative(),
});
export const analyzedMarket = z.strictObject({
  slug,
  question: z.string().min(1).max(500),
  resolutionSource: z.string().max(500).nullable(),
  marketDetails: z
    .strictObject({
      status: z.enum(["open", "closed", "resolved", "inactive", "unavailable"]),
      winningOutcome: z.string().min(1).max(200).nullable(),
      lifetimeVolumeUsd: z.number().nonnegative().nullable(),
      scheduledEndAt: z.iso.datetime().nullable(),
      closedAt: z.iso.datetime().nullable(),
    })
    .optional(),
  outcomes: z
    .array(
      z.strictObject({
        tokenId: z.string().regex(/^\d{1,78}$/),
        label: z.string().min(1).max(200),
      }),
    )
    .min(2)
    .max(2),
});
const marketAnalysisEvidence = z.strictObject({
  windowStart: z.iso.datetime(),
  windowEnd: z.iso.datetime(),
  metadataSource: z.enum([
    "Polymarket Gamma",
    "Historical market catalog",
    "Social Fetch",
  ]),
  eventOverview: z
    .strictObject({
      lifetimeVolumeUsd: z.number().nonnegative().nullable(),
      winningOption: z.string().min(1).max(500).nullable(),
      optionCount: z.number().int().nonnegative(),
      options: z
        .array(
          z.strictObject({
            label: z.string().min(1).max(500),
            winningOutcome: z.string().min(1).max(200).nullable(),
            lifetimeVolumeUsd: z.number().nonnegative().nullable(),
          }),
        )
        .max(1000),
    })
    .optional(),
  markets: z
    .array(
      analyzedMarket.extend({
        outcomes: z
          .array(
            analyzedMarket.shape.outcomes.element.extend({
              trades: z.array(marketAnalysisTrade).max(150),
              coverageLimited: z.boolean(),
            }),
          )
          .min(2)
          .max(2),
      }),
    )
    .min(1)
    .max(4),
});
const marketSnapshot = z.strictObject({
  fetchedAt: z.iso.datetime(),
  eventTitle: z.string().min(1).max(500),
  markets: z.array(marketMetrics).max(50),
  coverageLimited: z.boolean(),
  analysisEvidence: marketAnalysisEvidence.optional(),
});
export const marketSnapshotTask = marketSnapshotRequest.extend({
  snapshot: marketSnapshot,
  snapshotSignature,
});
export const contractSecurityTask = contractSecurityRequest.extend(sourceBlock);
export const aaveTask = aaveRequest.extend(sourceBlock);

export const defiRequest = z.union([
  polymarketRequest,
  marketSnapshotRequest,
  redeemableRequest,
  contractSecurityRequest,
  aaveRequest,
]);
export const defiTask = z.union([
  polymarketTask,
  marketSnapshotTask,
  redeemableTask,
  contractSecurityTask,
  aaveTask,
]);
export type DefiRequest = z.infer<typeof defiRequest>;
export type DefiTask = z.infer<typeof defiTask>;

const walletPerformance = z.strictObject({
  observedPositions: z.number().int().nonnegative(),
  positionsWithPnl: z.number().int().nonnegative(),
  netRealizedPnlUsdc: positionUnits,
  netExcludingBiggestWinnerUsdc: positionUnits,
  topThreeShareOfGainsPercent: z.number().min(0).max(100).nullable(),
  biggestWinners: z.array(goldskyPosition).max(3),
  biggestLosses: z.array(goldskyPosition).max(3),
});
const outcomeAnalysis = z.strictObject({
  tokenId: z.string(),
  label: z.string(),
  fillCount: z.number().int().nonnegative(),
  firstPriceUsdc: z.number().nullable(),
  lastPriceUsdc: z.number().nullable(),
  changeCents: z.number().nullable(),
  observedVolumeUsdc: z.number().nonnegative(),
  topThreeFillSharePercent: z.number().min(0).max(100).nullable(),
  firstTradeAt: z.number().int().positive().nullable(),
  lastTradeAt: z.number().int().positive().nullable(),
  coverageLimited: z.boolean(),
  evidence: z.array(marketAnalysisTrade).max(5),
});
export const defiDelivery = z.union([
  marketSnapshotRequest
    .omit({ title: true })
    .extend(marketSnapshot.shape)
    .extend({
      marketAnalysis: z
        .array(
          analyzedMarket.omit({ outcomes: true }).extend({
            outcomes: z.array(outcomeAnalysis).length(2),
          }),
        )
        .max(4)
        .optional(),
    }),
  redeemableRequest
    .omit({ title: true })
    .extend(redeemableSnapshot.shape)
    .extend({
      redeemablePositionCount: z.number().int().nonnegative(),
      markedValueUsd: z.number().nonnegative().nullable(),
      walletPerformance: walletPerformance.optional(),
    }),
  z.strictObject({
    kind: z.literal("polymarket"),
    address,
    fetchedAt: z.iso.datetime(),
    openPositionValueUsd: z.number().nonnegative().nullable(),
    realizedPnlUsd: z.number().nullable(),
    largestMarketExposurePercent: z.number().min(0).max(100).nullable(),
    snapshot: polymarketSnapshot,
  }),
  z.strictObject({
    kind: z.literal("contract-security"),
    address,
    network: poolNetwork,
    ...sourceBlock,
    contractCodeHash: hash,
    proxyStandard: z.enum(["erc-1967", "legacy-zeppelinos"]).nullable(),
    proxyImplementationAddress: observedAddress,
    proxyBeaconAddress: observedAddress,
    proxyAdminAddress: observedAddress,
    reportedOwnerAddress: observedAddress,
    pausedAtBlock: z.boolean().nullable(),
    reportedMinterAddress: observedAddress,
    reportedBlocklistAdminAddress: observedAddress,
  }),
  z.strictObject({
    kind: z.literal("aave"),
    address,
    network: aaveNetwork,
    ...sourceBlock,
    poolAddress: address,
    stressedCollateralAddress: observedAddress,
    collateralValueUsd: z.string(),
    debtValueUsd: z.string(),
    liquidationThresholdPercent: z.number(),
    healthFactor: z.string().nullable(),
    scenarios: z
      .array(
        z.strictObject({
          collateralPriceDropPercent: z.number(),
          healthFactor: z.string(),
          belowLiquidationThreshold: z.boolean(),
        }),
      )
      .max(3),
  }),
]);
export type DefiDelivery = z.infer<typeof defiDelivery>;
