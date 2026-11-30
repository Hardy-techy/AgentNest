import { formatUnits } from "ethers";
import type { PoolHealthDelivery } from "./service-jobs";

const ethereumTokenUnits = new Map([
  ["0x2260fac5e5542a773aa44fbcfedf7c193bc2c599", "WBTC"],
  ["0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", "USDC"],
]);

export const poolHealthScope =
  "The score covers the listed pool conditions at this block only.";

export function scorePoolHealth(
  state: PoolHealthDelivery["state"],
): NonNullable<PoolHealthDelivery["healthScore"]> {
  const checks =
    state.protocol === "v2"
      ? [
          {
            id: "reserve-1",
            label: "First token has reserves",
            passed: BigInt(state.reserve0) > 0n,
            pointsPossible: 50,
          },
          {
            id: "reserve-2",
            label: "Second token has reserves",
            passed: BigInt(state.reserve1) > 0n,
            pointsPossible: 50,
          },
        ]
      : [
          {
            id: "balance-1",
            label: "Pool holds the first token",
            passed: BigInt(state.balance0) > 0n,
            pointsPossible: 20,
          },
          {
            id: "balance-2",
            label: "Pool holds the second token",
            passed: BigInt(state.balance1) > 0n,
            pointsPossible: 20,
          },
          {
            id: "price-initialized",
            label: "Pool price is initialized",
            passed: BigInt(state.sqrtPriceX96) > 0n,
            pointsPossible: 20,
          },
          {
            id: "active-liquidity",
            label: "Liquidity is active at the current price",
            passed: BigInt(state.activeLiquidity) > 0n,
            pointsPossible: 20,
          },
          {
            id: "unlocked",
            label: "Pool contract is unlocked",
            passed: state.unlocked,
            pointsPossible: 20,
          },
        ];
  return {
    version: "pool-health/1",
    score: checks.reduce(
      (total, check) => total + (check.passed ? check.pointsPossible : 0),
      0,
    ),
    maxScore: 100,
    checks,
  };
}

export function poolHealthReport(evidence: PoolHealthDelivery) {
  const { state } = evidence;
  const healthScore = evidence.healthScore ?? scorePoolHealth(state);
  const tokenUnit = (address: string) =>
    (evidence.network === "ethereum" &&
      ethereumTokenUnits.get(address.toLowerCase())) ||
    "tokens";
  return {
    report: "Pool health report",
    healthScore,
    healthScorePoints: healthScore.score,
    maxHealthScorePoints: healthScore.maxScore,
    scoreSource: evidence.healthScore
      ? "delivered"
      : "computed-from-delivered-evidence",
    scoreScope: poolHealthScope,
    network: evidence.network,
    block: evidence.block,
    protocol: state.protocol,
    tokenAmounts: [
      {
        address: evidence.token0,
        unit: tokenUnit(evidence.token0),
        amountTokenUnits: formatUnits(
          state.protocol === "v2" ? state.reserve0 : state.balance0,
          evidence.decimals0,
        ),
      },
      {
        address: evidence.token1,
        unit: tokenUnit(evidence.token1),
        amountTokenUnits: formatUnits(
          state.protocol === "v2" ? state.reserve1 : state.balance1,
          evidence.decimals1,
        ),
      },
    ],
    amountType:
      state.protocol === "v2" ? "pool-reserves" : "pool-contract-balances",
    ...(state.protocol === "v3"
      ? { swapFeePercent: state.feePips / 10000 }
      : {}),
    evidence,
  };
}
