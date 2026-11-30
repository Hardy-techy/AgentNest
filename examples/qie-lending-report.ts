import { formatUnits } from "ethers";
import { atBlock, qieAddress, readQie } from "./qie-risk-chain";

const comptroller = "0x69a31e3d361c69b37463aa67ef93067dc760fbd4";
const wad = 10n ** 18n;
const usd = (value: bigint) => formatUnits(value, 18);
const roundedRatio = (num: bigint, den: bigint) =>
  Number((num * 10000n) / den) / 10000;
const positive = (x: bigint) => (x > 0n ? x : 0n);
const summaryUsd = (value: string) =>
  Number(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

type Position = {
  collateral: bigint;
  debt: bigint;
  price: bigint;
  symbol: string;
  market: string;
  collateralFactor?: bigint;
};

export function stressQieLend(positions: Position[]) {
  const collateral = positions.reduce((sum, row) => sum + row.collateral, 0n);
  const debt = positions.reduce((sum, row) => sum + row.debt, 0n);
  const top = positions
    .filter((x) => x.collateral > 0n)
    .sort((a, b) =>
      a.collateral < b.collateral ? 1 : a.collateral > b.collateral ? -1 : 0,
    )[0];
  const slope = top ? top.collateral - top.debt : 0n;
  const atBoundary =
    top &&
    debt > 0n &&
    collateral >= debt &&
    slope > 0n &&
    collateral - debt < slope
      ? usd((top.price * (slope - (collateral - debt))) / slope)
      : null;
  const scenarios =
    debt === 0n
      ? []
      : [10, 20, 30].map((drop) => {
          const scale = BigInt(100 - drop);
          const stressedCollateral = (collateral * scale) / 100n;
          const stressedDebt = positions.reduce(
            (sum, row) =>
              sum +
              (row.collateral > 0n ? (row.debt * scale) / 100n : row.debt),
            0n,
          );
          const requiredCollateral = (stressedDebt * 5n + 3n) / 4n;
          const collateralGap = positive(
            requiredCollateral - stressedCollateral,
          );
          const factor = top?.collateralFactor;
          const additionalCollateral =
            factor && factor > 0n
              ? usd((collateralGap * wad + factor - 1n) / factor)
              : null;
          return {
            collateralPriceDropPercent: drop,
            weightedCollateralUsd: usd(stressedCollateral),
            debtUsd: usd(stressedDebt),
            healthFactor:
              stressedDebt === 0n
                ? null
                : roundedRatio(stressedCollateral, stressedDebt),
            liquidatable: stressedDebt > stressedCollateral,
            debtReductionFor1_25BufferUsd: usd(
              positive(stressedDebt - (stressedCollateral * 4n) / 5n),
            ),
            additionalEligibleCollateralFor1_25BufferUsd: additionalCollateral,
          };
        });
  const first = scenarios.find((row) => row.liquidatable);
  const comparison = scenarios.find(
    (row) => row.collateralPriceDropPercent === 20,
  );
  const healthFactor = debt === 0n ? null : roundedRatio(collateral, debt);
  const findings =
    debt === 0n
      ? "This wallet has no active QIELend debt to stress-test."
      : debt > collateral
        ? "Borrowed value exceeds the collateral limit at the protocol’s recorded prices."
        : first
          ? `A ${first.collateralPriceDropPercent}% drop is the first tested scenario that puts this position below its collateral limit.`
          : "The position remains within its collateral limit through the largest tested price drop.";
  const comparisonText =
    comparison?.additionalEligibleCollateralFor1_25BufferUsd != null && top
      ? ` At a 20% modeled collateral price drop, the health factor is ${comparison.healthFactor}. ${
          comparison.debtReductionFor1_25BufferUsd === "0.0"
            ? "The position already meets the 1.25 target."
            : `Repaying ${summaryUsd(comparison.debtReductionFor1_25BufferUsd)} USD of debt or adding ${summaryUsd(comparison.additionalEligibleCollateralFor1_25BufferUsd)} USD of eligible ${top.symbol} collateral restores a modeled 1.25 health factor.`
        }`
      : "";
  return {
    collateralLimitUsd: usd(collateral),
    borrowedUsd: usd(debt),
    healthFactor,
    liquidatable: debt > collateral,
    debtReductionFor1_25BufferUsd: usd(positive(debt - (collateral * 4n) / 5n)),
    currentPosition: {
      weightedCollateralUsd: usd(collateral),
      debtUsd: usd(debt),
      healthFactor,
      liquidatable: debt > collateral,
    },
    analysis: findings + comparisonText,
    scenarios,
    bufferComparison:
      top?.collateralFactor && comparison
        ? {
            targetHealthFactor: 1.25,
            underCollateralPriceDropPercent:
              comparison.collateralPriceDropPercent,
            debtRepaymentUsd: comparison.debtReductionFor1_25BufferUsd,
            additionalEligibleCollateralUsd:
              comparison.additionalEligibleCollateralFor1_25BufferUsd,
            addedAsset: top.symbol,
            addedAssetCollateralFactorPercent: roundedRatio(
              top.collateralFactor * 100n,
              wad,
            ),
            assumption:
              "The comparison uses the stressed price and assumes added collateral in this market is enabled.",
          }
        : null,
    leadingCollateral: top
      ? {
          market: top.market,
          token: top.symbol,
          collateralSharePercent: roundedRatio(
            top.collateral * 100n,
            collateral,
          ),
          liquidationBoundaryPriceUsd: atBoundary,
          assumption:
            "Only this asset’s price moves, including any debt in the same market. The boundary uses the recorded protocol prices and positions.",
        }
      : null,
  };
}

export async function qieLendingReport(
  rawAddress: unknown,
  pin?: { blockNumber: number; blockHash: string },
) {
  const address = qieAddress(rawAddress);
  return readQie(
    false,
    async (rpc, block) => {
      const call = atBlock(rpc, block.number, [
        "function oracle() view returns (address)",
        "function getAllMarkets() view returns (address[])",
        "function getAssetsIn(address) view returns (address[])",
        "function markets(address) view returns (bool,uint256)",
        "function getAccountLiquidity(address) view returns (uint256,uint256,uint256)",
        "function getAccountSnapshot(address) view returns (uint256,uint256,uint256,uint256)",
        "function getUnderlyingPrice(address) view returns (uint256)",
        "function underlying() view returns (address)",
        "function decimals() view returns (uint8)",
        "function symbol() view returns (string)",
      ]);
      const [[oracle], [markets], [entered], [error, liquidity, shortfall]] =
        await Promise.all([
          call(comptroller, "oracle"),
          call(comptroller, "getAllMarkets"),
          call(comptroller, "getAssetsIn", [address]),
          call(comptroller, "getAccountLiquidity", [address]),
        ]);
      if (error !== 0n || markets.length === 0 || markets.length > 32)
        throw new Error("QIELend position data could not be verified.");
      const enteredSet = new Set<string>(entered);
      const rows = await Promise.all(
        Array.from(markets as string[], async (market) => {
          const snapshot = await call(market, "getAccountSnapshot", [address]);
          const [status, supply, borrow, exchange] = Array.from(
            snapshot,
            (value) => BigInt(value),
          );
          if (status !== 0n)
            throw new Error("QIELend returned an invalid account snapshot.");
          if (!supply && !borrow) return null;
          const [[rawPrice], [, rawFactor], [underlying]] = await Promise.all([
            call(oracle, "getUnderlyingPrice", [market]),
            call(comptroller, "markets", [market]),
            call(market, "underlying"),
          ]);
          const price = BigInt(rawPrice),
            factor = BigInt(rawFactor);
          if (price <= 0n)
            throw new Error(
              "An active QIELend position has no usable oracle price.",
            );
          const [[symbol], [decimals]] = await Promise.all([
            call(underlying, "symbol"),
            call(underlying, "decimals"),
          ]);
          if (decimals > 36n)
            throw new Error("Unsupported QIELend asset precision.");
          const collateralEnabled = enteredSet.has(market);
          return {
            market,
            symbol: String(symbol).slice(0, 32),
            underlying,
            collateralEnabled,
            collateralFactor: factor,
            suppliedTokenUnits: formatUnits(
              (supply * exchange) / wad,
              Number(decimals),
            ),
            borrowedTokenUnits: formatUnits(borrow, Number(decimals)),
            collateral: collateralEnabled
              ? (((((factor * exchange) / wad) * price) / wad) * supply) / wad
              : 0n,
            debt: (price * borrow) / wad,
            price: (price * 10n ** BigInt(decimals)) / wad,
          };
        }),
      );
      const positions = rows.filter((row) => row !== null);
      const difference =
        positions.reduce((sum, row) => sum + row.collateral - row.debt, 0n) -
        (BigInt(liquidity) - BigInt(shortfall));
      if (difference > 10n ** 12n || difference < -(10n ** 12n))
        throw new Error(
          "Calculated QIELend liquidity does not reconcile with the Comptroller.",
        );
      return {
        reportType: "qie-lending",
        service: "QIELend Liquidation Stress Test",
        address,
        network: "QIE Mainnet",
        blockNumber: block.number,
        blockHash: block.hash,
        blockTimeUtc: new Date(block.timestamp * 1000).toISOString(),
        comptroller,
        oracle,
        ...stressQieLend(positions),
        protocolLiquidityUsd: usd(liquidity),
        protocolShortfallUsd: usd(shortfall),
        scenarioAssumption:
          "All assets contributing collateral fall together. Debt in those same assets is repriced too. Balances, interest and protocol parameters are held fixed. The 1.25 buffer is a scenario target.",
        positions: positions.map(
          ({ collateral, debt, price, collateralFactor, ...row }) => ({
            ...row,
            collateralFactorPercent: roundedRatio(collateralFactor * 100n, wad),
            weightedCollateralUsd: usd(collateral),
            borrowedUsd: usd(debt),
            oraclePriceUsd: usd(price),
          }),
        ),
      };
    },
    pin,
  );
}
