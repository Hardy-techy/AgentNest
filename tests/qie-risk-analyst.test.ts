import assert from "node:assert/strict";
import { test } from "node:test";
import { parseUnits } from "ethers";
import { stressQieLend } from "../examples/qie-lending-report";
import { qieAddress } from "../examples/qie-risk-chain";

const usd = (value: string) => parseUnits(value, 18);
const row = (
  symbol: string,
  collateral: string,
  debt: string,
  price = "1",
) => ({
  symbol,
  market: symbol,
  collateral: usd(collateral),
  debt: usd(debt),
  price: usd(price),
});

test("QIELend reports skip stress scenarios for a wallet with no debt", () => {
  const report = stressQieLend([row("WQIE", "100", "0")]);
  assert.equal(report.healthFactor, null);
  assert.deepEqual(report.scenarios, []);
  assert.equal(report.liquidatable, false);
  assert.equal(report.leadingCollateral?.liquidationBoundaryPriceUsd, null);
});

test("QIELend collateral stress checks exact liquidation and the 1.25 buffer", () => {
  const report = stressQieLend([
    { ...row("WQIE", "100", "0", "0.2"), collateralFactor: usd("0.7") },
    row("QUSDC", "0", "80"),
  ]);
  assert.equal(report.healthFactor, 1.25);
  assert.equal(report.leadingCollateral?.liquidationBoundaryPriceUsd, "0.16");
  assert.deepEqual(
    report.scenarios.map((x) => x.liquidatable),
    [false, false, true],
  );
  assert.deepEqual(
    report.scenarios.map((x) => x.debtReductionFor1_25BufferUsd),
    ["8.0", "16.0", "24.0"],
  );
  assert.match(report.analysis, /30% drop/);
  assert.equal(
    report.scenarios[1].additionalEligibleCollateralFor1_25BufferUsd,
    "28.571428571428571429",
  );
  assert.equal(report.bufferComparison?.addedAssetCollateralFactorPercent, 70);
  assert.equal(report.currentPosition.weightedCollateralUsd, "100.0");
  assert.equal(report.bufferComparison?.underCollateralPriceDropPercent, 20);
  assert.equal(report.bufferComparison?.debtRepaymentUsd, "16.0");
  assert.equal(
    report.bufferComparison?.additionalEligibleCollateralUsd,
    "28.571428571428571429",
  );
  assert.match(
    report.analysis,
    /Repaying 16\.00 USD of debt or adding 28\.57 USD/,
  );
});

test("A stressed asset changes both its collateral and its debt value", () => {
  const report = stressQieLend([row("WQIE", "100", "80", "0.2")]);
  assert.deepEqual(
    report.scenarios.map((x) => x.healthFactor),
    [1.25, 1.25, 1.25],
  );
  assert.equal(report.leadingCollateral?.liquidationBoundaryPriceUsd, null);
  assert.equal(stressQieLend([row("QUSDC", "0", "50")]).liquidatable, true);
});

test("QIE inputs reject non-addresses before touching an RPC", () => {
  assert.equal(
    qieAddress("0x869654c75ec13b1dcf5d944065efee949122f5cf"),
    "0x869654C75Ec13B1dcF5d944065efEE949122f5cF",
  );
  assert.throws(() => qieAddress("0x123"), /valid QIE address/);
});
