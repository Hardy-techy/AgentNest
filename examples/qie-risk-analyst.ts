import { z } from "zod";
import { parseUnits } from "ethers";
import { customDelivery, customTask } from "../src/lib/custom-service";
import { qieWalletReport, qieWrappedTokenAddress } from "./qie-wallet-report";
import { qieContractReport } from "./qie-contract-report";
import { qieLendingReport } from "./qie-lending-report";

function qieAmount(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return whole + "." + fraction.padEnd(2, "0");
}

function usdAmount(value: string | null) {
  if (value === null) return null;
  const scale = 10n ** 16n;
  const cents = (parseUnits(value, 18) + scale / 2n) / scale;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
}

async function walletResult(address: string) {
  const {
    service,
    network,
    analysis,
    activity30d,
    largestInflows,
    exposure,
    holdings,
  } = await qieWalletReport(address);
  const otherTokenHoldings = holdings
    .filter(
      (holding) =>
        holding.tokenAddress &&
        holding.tokenAddress.toLowerCase() !== qieWrappedTokenAddress,
    )
    .slice(0, 3)
    .map(
      ({
        token,
        amountTokenUnits,
        estimatedValueUsd,
        shareOfPricedHoldingsPercent,
      }) => ({
        token,
        amountTokenUnits,
        estimatedValueUsd: estimatedValueUsd?.toFixed(2) ?? null,
        shareOfPricedHoldingsPercent,
      }),
    );
  const leadingOther = otherTokenHoldings[0];
  const inflows = largestInflows.map(({ type, amountQie }) => ({
    type:
      type === "AgentNest escrow withdrawal"
        ? "Escrow withdrawal"
        : type === "Top-level value transfer"
          ? "Direct transfer"
          : type,
    amountQie: qieAmount(amountQie),
  }));
  const summary =
    inflows.length && exposure.qieAndWrappedQieSharePercent !== null
      ? `${inflows.length === 1 ? "One receipt accounts" : "Two receipts account"} for ${activity30d.largestInflowsSharePercent}% of observed QIE inflow: ${inflows.map((row) => `${row.amountQie} QIE from ${row.type.toLowerCase()}`).join(" and ")}. QIE and WQIE together represent ${exposure.qieAndWrappedQieSharePercent}% of priced holdings.`
      : analysis;
  return {
    service,
    network,
    analysis:
      summary +
      (leadingOther?.shareOfPricedHoldingsPercent != null &&
      (summary !== analysis ||
        leadingOther.token !== exposure.largestPricedHoldingToken)
        ? ` The largest priced holding outside QIE and WQIE is ${leadingOther.token} at ${leadingOther.shareOfPricedHoldingsPercent}% of priced holdings.`
        : "") +
      (exposure.unpricedAssetCount
        ? ` Held tokens without a usable USD price: ${exposure.unpricedAssetCount}.`
        : ""),
    activity30d: {
      incomingQie: qieAmount(activity30d.incomingQie),
      outgoingQie: qieAmount(activity30d.outgoingQie),
      recordedGasFeesQie: qieAmount(activity30d.recordedGasFeesQie),
      netObservedChangeAfterGasQie: qieAmount(
        activity30d.netObservedChangeAfterGasQie,
      ),
    },
    largestInflows: inflows,
    exposure: {
      pricedHoldingsUsd: exposure.pricedHoldingsUsd,
      qieAndWrappedQieValueUsd: exposure.qieAndWrappedQieValueUsd,
      qieAndWrappedQieSharePercent: exposure.qieAndWrappedQieSharePercent,
      unpricedAssetCount: exposure.unpricedAssetCount,
    },
    otherTokenHoldings,
  };
}

async function contractResult(address: string) {
  const {
    service,
    network,
    analysis,
    upgradeControl,
    findings,
    explorerSourceStatus,
    proxy,
    paused,
    blockNumber,
    tokenSupplyControl,
  } = await qieContractReport(address);
  return {
    service,
    network,
    analysis,
    upgradeControl: {
      proxyStandard: upgradeControl?.proxyStandard ?? null,
      adminType: upgradeControl?.adminType ?? "Unverified",
      adminAddress: upgradeControl?.adminAddress ?? null,
      requiredSignatures: upgradeControl?.requiredSignatures ?? null,
      signerCount: upgradeControl?.signerCount ?? null,
      mandatoryDelayStatus:
        upgradeControl?.mandatoryDelayStatus ?? "Unverified",
      mandatoryDelaySeconds: upgradeControl?.mandatoryDelaySeconds ?? null,
    },
    contractChecks: {
      sourceVerification: explorerSourceStatus,
      implementationAddress: proxy.implementation,
      pauseStatus:
        paused === null ? "Unverified" : paused ? "Paused" : "Not paused",
      checkedAtBlock: blockNumber,
      ...(tokenSupplyControl ? { tokenSupplyControl } : {}),
    },
    findings: [
      ...findings
        .filter(
          (row) =>
            !upgradeControl?.adminAddress ||
            row.title !== "Administrator" ||
            !row.finding.includes(upgradeControl.adminAddress),
        )
        .map(({ title, finding, evidence }) => ({
          title,
          evidence: finding + " " + evidence,
        })),
      ...(upgradeControl
        ? [
            {
              title: "Upgrade delay could not be confirmed",
              evidence:
                "The checks did not establish a mandatory timelock on the observed admin path.",
            },
          ]
        : []),
    ],
  };
}

async function lendingResult(address: string) {
  const {
    service,
    network,
    analysis,
    currentPosition,
    scenarios,
    bufferComparison,
  } = await qieLendingReport(address);
  return {
    service,
    network,
    analysis,
    currentPosition: {
      weightedCollateralUsd: usdAmount(currentPosition.weightedCollateralUsd),
      debtUsd: usdAmount(currentPosition.debtUsd),
      healthFactor: currentPosition.healthFactor,
    },
    scenarios: scenarios.map(
      ({ collateralPriceDropPercent, healthFactor, liquidatable }) => ({
        collateralPriceDropPercent,
        healthFactor,
        liquidatable,
      }),
    ),
    bufferComparison: bufferComparison
      ? {
          underCollateralPriceDropPercent:
            bufferComparison.underCollateralPriceDropPercent,
          targetHealthFactor: bufferComparison.targetHealthFactor,
          debtRepaymentUsd: usdAmount(bufferComparison.debtRepaymentUsd),
          additionalEligibleCollateralUsd: usdAmount(
            bufferComparison.additionalEligibleCollateralUsd,
          ),
          addedAssetCollateralFactorPercent:
            bufferComparison.addedAssetCollateralFactorPercent,
        }
      : null,
  };
}

const services = {
  wallet: {
    title: "Wallet Exposure & Activity Review",
    report: walletResult,
  },
  contract: {
    title: "Contract Control & Safety Review",
    report: contractResult,
  },
  lending: {
    title: "QIELend Liquidation Stress Test",
    report: lendingResult,
  },
} as const;

const riskService = z.enum(["wallet", "contract", "lending"]);

export function deliver(raw: unknown) {
  return runQieRiskReport(
    raw,
    riskService.parse(process.env.AGENTNEST_QIE_RISK_SERVICE),
  );
}

export async function runQieRiskReport(
  raw: unknown,
  type: z.infer<typeof riskService>,
) {
  const task = customTask.parse(raw);
  const service = services[type];
  if (task.title !== service.title)
    throw new Error("This worker is configured for " + service.title + ".");
  const { address } = z
    .strictObject({ address: z.string().trim().min(1).max(70) })
    .parse(task.input);
  return customDelivery.parse({
    kind: "custom",
    result: await service.report(address),
  });
}
