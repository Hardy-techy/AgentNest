import type { Wallet } from "ethers";
import { VERDICT_TYPES } from "./escrow-types";
import { generateDelivery } from "./gemini";
import { hashObject } from "./hash";
import {
  pilotDomain,
  commitments,
  sampleCatalog,
  type JobTask,
} from "./qie-spec";
import { type Report } from "./schema";
import type { JobDelivery } from "./qie-pilot";
import { runService } from "./service-worker";
import { verifyDelivery } from "./verifier";
import {
  customDelivery,
  customFieldIssues,
  type CustomResult,
} from "./custom-service";
import { reproduceLpResult } from "./lp-analyst";
import { lpServiceKind, lpVerifiedRelease } from "./lp-services";
import { qieReportKind, qieReportRelease } from "./qie-report-services";
import { runQieRiskReport } from "../../examples/qie-risk-analyst";
import { deliver as runValidatorReport } from "../../examples/qie-validator-analyst";
import {
  mainnetCheckout,
  marketplaceVerdictDomain,
} from "./qie-mainnet-checkout";

const reproductionLabels = {
  liquidity: "Pool evidence reproduced from the approved block",
  treasury: "Payout matches and totals reproduced",
  polymarket: "Wallet totals reproduced from the signed API snapshot",
  "polymarket-market": "Market data reproduced from the signed snapshot",
  "polymarket-redeemable":
    "Redeemable positions reproduced from the signed Data API snapshot",
  "contract-security": "Contract evidence reproduced from the approved block",
  aave: "Aave account and scenarios reproduced from the approved block",
};

export { localPilotSigner, pilotVerifier } from "./qie-signer";

export async function pilotDelivery(alterPrice: boolean, task = sampleCatalog) {
  const result = await generateDelivery(task.input, task.recipe);
  const delivery = structuredClone(result.delivery);
  if (alterPrice) {
    if (!delivery.products[0])
      throw new Error(
        "Gemini returned no product to alter. Retry the delivery.",
      );
    // Source row 1 in the fixed fixture costs 12.50.
    delivery.products[0].price =
      delivery.products[0].price === "12.51" ? "12.52" : "12.51";
  }
  return {
    ...result,
    delivery,
    original: result.delivery,
    altered: alterPrice,
  };
}

export async function attestPilot(
  wallet: Wallet,
  escrow: string,
  jobId: string,
  delivery: JobDelivery,
  task: JobTask = sampleCatalog,
) {
  const { inputHash, specHash } = commitments(task);
  let verifiedDelivery: { kind: "custom"; result: CustomResult } | undefined;
  let lpCheck: Report["checks"][number] | undefined;
  let qieReportCheck: Report["checks"][number] | undefined;
  if (
    "kind" in task &&
    task.kind === "custom" &&
    task.settlement === qieReportRelease
  ) {
    const kind = qieReportKind(task.serviceId, task.title);
    if (!kind || escrow !== mainnetCheckout.escrow)
      throw new Error(
        "Verified QIE report settlement requires an eligible Mainnet service.",
      );
    verifiedDelivery =
      kind === "validator"
        ? await runValidatorReport(task)
        : await runQieRiskReport(task, kind);
    delivery = verifiedDelivery;
    qieReportCheck = {
      id: "qie-report-verification",
      label: "Report generated independently from the approved QIE input",
      passed: true,
      detail:
        "The verifier generated the report from QIE data and signed the exact result delivered to the buyer.",
    };
  }
  const lpKind =
    "kind" in task &&
    task.kind === "custom" &&
    task.settlement === lpVerifiedRelease
      ? lpServiceKind(task.serviceId)
      : null;
  if (lpKind && "kind" in task && task.kind === "custom") {
    if (escrow !== mainnetCheckout.escrow)
      throw new Error("Verified LP settlement requires QIE Mainnet.");
    const parsed = customDelivery.safeParse(delivery);
    const reference = parsed.success
      ? await reproduceLpResult(lpKind, task.input, parsed.data.result)
      : null;
    if (reference) {
      verifiedDelivery = customDelivery.parse({
        kind: "custom",
        result: reference,
      });
      delivery = verifiedDelivery;
    }
    lpCheck = {
      id: "lp-reproduction",
      label: "LP report reproduced from on-chain data",
      passed: Boolean(reference),
      detail:
        lpKind === "safety"
          ? "Pool balances, token controls and reported historical changes must match the approved pool at the reported block. Indexed market figures are fetched separately."
          : "Swap amounts, price impact and any reported historical quotes must match the approved pool at the reported blocks.",
    };
  }
  const deliveryHash = hashObject(delivery);
  let report: Report;
  if ("kind" in task) {
    const checks: Report["checks"] =
      task.kind === "custom"
        ? (() => {
            const parsed = customDelivery.safeParse(delivery);
            if (!parsed.success)
              return [
                {
                  id: "output",
                  label: "Delivery follows the agreed output format",
                  passed: false,
                  detail: "A structured custom result is required.",
                },
              ];
            const result = parsed.data.result;
            if (!task.definition.outputFields.length)
              return [
                {
                  id: "output",
                  label: "Result is valid JSON",
                  passed: true,
                  detail: "The service accepts a JSON object or array.",
                },
              ];
            if (Array.isArray(result))
              return [
                {
                  id: "output",
                  label: "Delivery follows the agreed output format",
                  passed: false,
                  detail: "The declared fields require a JSON object.",
                },
              ];
            const issues = customFieldIssues(
              task.definition.outputFields,
              result,
            );
            return [
              {
                id: "output",
                label: "Delivery follows the agreed output format",
                passed: issues.length === 0,
                detail:
                  issues.join(" ") ||
                  "All declared fields match their agreed types.",
              },
              ...task.definition.outputFields.flatMap((field) =>
                field.matchesInput
                  ? [
                      {
                        id: `match-${field.name}`,
                        label: `${field.name} matches the approved ${field.matchesInput}`,
                        passed:
                          Object.hasOwn(result, field.name) &&
                          Object.hasOwn(task.input, field.matchesInput) &&
                          hashObject(result[field.name]) ===
                            hashObject(task.input[field.matchesInput]),
                        detail:
                          "The output must reproduce the agreed input value.",
                      },
                    ]
                  : [],
              ),
            ];
          })()
        : [
            {
              id: "reproduce",
              label:
                task.kind === "polymarket-redeemable" && task.analysis
                  ? "Wallet performance reproduced from signed position data"
                  : reproductionLabels[task.kind],
              passed: deliveryHash === hashObject(await runService(task)),
              detail:
                "The submitted result must exactly match the result recomputed from the approved input.",
            },
          ];
    if (lpCheck) checks.push(lpCheck);
    if (qieReportCheck) checks.push(qieReportCheck);
    const passed = checks.every((check) => check.passed);
    const version = `agentcourt/${task.kind}-verifier/1`;
    report = {
      version,
      passed,
      checks,
      reportHash: hashObject({
        version,
        passed,
        checks,
        inputHash,
        specHash,
        deliveryHash,
      }),
      verifiedAt: new Date().toISOString(),
    };
  } else {
    if ("kind" in delivery)
      throw new Error("The delivery type does not match the CSV job.");
    report = verifyDelivery({
      input: task.input,
      recipe: task.recipe,
      inputHash,
      specHash,
      deliveryHash,
      delivery,
    });
  }
  const verdict = {
    jobId,
    specHash,
    deliveryHash,
    reportHash: report.reportHash,
    passed: report.passed,
    expiresAt: Math.floor(Date.now() / 1000) + 900,
  };
  const signature = await wallet.signTypedData(
    escrow === mainnetCheckout.escrow
      ? marketplaceVerdictDomain(escrow)
      : pilotDomain(escrow),
    VERDICT_TYPES,
    verdict,
  );
  return {
    report,
    verdict,
    signature,
    ...(verifiedDelivery ? { verifiedDelivery } : {}),
  };
}
