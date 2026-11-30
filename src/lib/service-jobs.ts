import { getAddress, isAddress, ZeroAddress } from "ethers";
import { z } from "zod";
import { poolNetwork } from "./pool-networks";
import { defiKinds, defiRequest, defiTask, defiDelivery } from "./defi-jobs";
import { customDelivery } from "./custom-service";

export const serviceKinds = [
  "catalog",
  "liquidity",
  "treasury",
  ...defiKinds,
] as const;
export type ServiceKind = (typeof serviceKinds)[number] | "custom";
export const serviceNames: Record<ServiceKind, string> = {
  custom: "Custom service",
  catalog: "Catalog CSV Verification",
  liquidity: "Liquidity Pool Safety Score",
  treasury: "Treasury Reconciliation",
  polymarket: "Polymarket Wallet Profile",
  "polymarket-market": "Polymarket Market Analysis",
  "polymarket-redeemable": "Wallet Performance Breakdown",
  "contract-security": "Contract Security Check",
  aave: "Aave Liquidation Stress Test",
};
export const serviceRequirements = {
  custom: "The operator defines the required inputs for each service.",
  catalog: "A product CSV and mappings for ID, name and price.",
  liquidity:
    "Paste an EVM pool address. If the address matches several networks, choose the pool you mean.",
  treasury:
    "Two payout ledgers in USD, with a payout ID and amount on each row.",
  polymarket: "A public Polymarket wallet address.",
  "polymarket-market": "A Polymarket event or market link.",
  "polymarket-redeemable": "A public Polymarket wallet address.",
  "contract-security": "An EVM contract address and its network.",
  aave: "A wallet on Aave V3 Ethereum or Base. Add a collateral token address to stress one asset.",
};
export const serviceDeliverables = {
  custom: "A structured result using the service’s agreed output fields.",
  catalog:
    "Normalized products, excluded rows and price-preservation evidence.",
  liquidity:
    "A pool health score with individual checks and token amounts at a specific block.",
  treasury:
    "Matched, missing, unexpected, duplicate and incorrect-amount payouts, with a totals comparison.",
  polymarket:
    "Open positions, realized P&L on closed positions, redeemable positions and largest-market exposure.",
  "polymarket-market":
    "See which outcome prices moved, how much trading supported the move, and which fills accounted for the most volume. Try the supported historical market if your link cannot be verified.",
  "polymarket-redeemable":
    "See which outcome tokens drove realized gains and losses, how concentrated the gains were, and how the result changes without the largest winner.",
  "contract-security":
    "A block-pinned report on proxy controls, the reported owner and pause status, with unknowns marked explicitly.",
  aave: "Collateral, debt and the health factor after 5%, 10% and 20% collateral price drops.",
};

const address = z
  .string()
  .trim()
  .refine(isAddress, "Enter a valid EVM address.")
  .transform(getAddress)
  .refine((value) => value !== ZeroAddress);
const hash = z.string().regex(/^0x[0-9a-f]{64}$/i);
const title = z.string().trim().min(3).max(100);
export const liquidityRequest = z
  .object({
    kind: z.literal("liquidity"),
    title,
    pool: address,
    network: poolNetwork.optional(),
    side: z.enum(["token0", "token1"]),
    amount: z
      .string()
      .regex(/^\d{1,24}(\.\d{1,36})?$/)
      .refine((value) => /[1-9]/.test(value), "Enter a positive trade amount."),
    maxImpactBps: z.number().int().min(1).max(10000),
  })
  .strict();
export const liquidityTask = liquidityRequest.extend({
  block: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  blockHash: hash,
});
export const poolHealthRequest = z
  .object({
    kind: z.literal("liquidity"),
    mode: z.literal("health"),
    scoreVersion: z.literal("pool-health/1").optional(),
    title,
    pool: address,
    network: poolNetwork,
  })
  .strict();
export const poolHealthTask = poolHealthRequest.extend({
  block: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  blockHash: hash,
});
export const treasuryTask = z
  .object({
    kind: z.literal("treasury"),
    title,
    expected: z.string().min(1).max(22000),
    actual: z.string().min(1).max(22000),
  })
  .strict();
export const serviceRequest = z.union([
  poolHealthRequest,
  liquidityRequest,
  treasuryTask,
  defiRequest,
]);
export const typedTask = z.union([
  poolHealthTask,
  liquidityTask,
  treasuryTask,
  defiTask,
]);
export type TypedTask = z.infer<typeof typedTask>;

const digits = z.string().regex(/^\d{1,90}$/);
const poolHealthScore = z.strictObject({
  version: z.literal("pool-health/1"),
  score: z.number().int().min(0).max(100),
  maxScore: z.literal(100),
  checks: z.array(
    z.strictObject({
      id: z.string(),
      label: z.string(),
      passed: z.boolean(),
      pointsPossible: z.number().int().positive(),
    }),
  ),
});
export const serviceDelivery = z.union([
  customDelivery,
  defiDelivery,
  z
    .object({
      kind: z.literal("liquidity"),
      mode: z.literal("health"),
      network: poolNetwork,
      block: z.number().int().positive(),
      blockHash: hash,
      token0: z.string().refine(isAddress),
      token1: z.string().refine(isAddress),
      decimals0: z.number().int().min(0).max(36),
      decimals1: z.number().int().min(0).max(36),
      healthScore: poolHealthScore.optional(),
      state: z.discriminatedUnion("protocol", [
        z
          .object({
            protocol: z.literal("v2"),
            reserve0: digits,
            reserve1: digits,
          })
          .strict(),
        z
          .object({
            protocol: z.literal("v3"),
            balance0: digits,
            balance1: digits,
            sqrtPriceX96: digits,
            activeLiquidity: digits,
            tick: z.number().int(),
            feePips: z.number().int().min(0).max(1000000),
            unlocked: z.boolean(),
          })
          .strict(),
      ]),
    })
    .strict(),
  z
    .object({
      kind: z.literal("liquidity"),
      network: poolNetwork.optional(),
      block: z.number().int().positive(),
      blockHash: hash,
      token0: z.string().refine(isAddress),
      token1: z.string().refine(isAddress),
      reserve0: digits,
      reserve1: digits,
      inputDecimals: z.number().int().min(0).max(36),
      inputUnits: digits,
      impactBps: z.number().int().min(0).max(10000),
      withinLimit: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("treasury"),
      expectedCents: z.number().int(),
      actualCents: z.number().int(),
      payouts: z
        .array(
          z
            .object({
              id: z.string().max(80),
              expectedCents: z.number().int(),
              actualCents: z.number().int(),
              expectedRows: z.number().int(),
              actualRows: z.number().int(),
              status: z.enum([
                "matched",
                "missing",
                "unexpected",
                "duplicate",
                "amount-mismatch",
              ]),
            })
            .strict(),
        )
        .max(400),
    })
    .strict(),
]);
export type ServiceDelivery = z.infer<typeof serviceDelivery>;
export type PoolHealthDelivery = Extract<ServiceDelivery, { mode: "health" }>;
