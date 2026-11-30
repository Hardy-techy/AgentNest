import { isAddress } from "ethers";
import { z } from "zod";
import { qieConfig } from "@/lib/qie-checkout-config";
import { errorResponse, privateJson, readJsonBody } from "@/lib/http";
import { authorizeExecution as authorize } from "@/lib/authorize-execution";
import { attestPilot, pilotDelivery } from "@/lib/qie-verifier";
import { deliverySchema } from "@/lib/schema";

import { jobTaskSchema } from "@/lib/qie-spec";
import { serviceRequest, serviceDelivery } from "@/lib/service-jobs";
import { previewService, runService } from "@/lib/service-worker";
import { checkGeminiJob } from "@/lib/gemini";
import { readCsv, validateColumns } from "@/lib/csv";
import { customFieldIssues } from "@/lib/custom-service";
import { requireFundedExecution } from "@/lib/funded-execution";
import { PublicHttpError } from "@/lib/public-http-error";
import { mainnetSettings } from "@/lib/qie-mainnet-server";
import { validateLpOrder } from "@/lib/lp-analyst";
import { lpListingIds } from "@/lib/lp-services";
import { qieReportKind, qieReportRelease } from "@/lib/qie-report-services";
import { operatorAddress } from "../../../../examples/qie-validator-source";
import { validateOrderFiles } from "@/lib/order-files";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    await authorize(request);
    return privateJson(await qieConfig());
  } catch (error) {
    return errorResponse(error);
  }
}

const command = z.discriminatedUnion("action", [
  z
    .object({ action: z.literal("preview-service"), task: serviceRequest })
    .strict(),
  z.object({ action: z.literal("prepare"), task: jobTaskSchema }).strict(),
  z
    .object({
      action: z.literal("deliver"),
      caseId: z.uuid().optional(),
      task: jobTaskSchema.optional(),
      alterPrice: z.boolean(),
    })
    .strict(),
  z
    .object({
      action: z.literal("verify"),
      caseId: z.uuid().optional(),
      escrow: z.string().refine(isAddress),
      jobId: z.string().regex(/^0x[0-9a-f]{64}$/i),
      delivery: z.union([deliverySchema, serviceDelivery]),
      task: jobTaskSchema.optional(),
    })
    .strict(),
]);
export async function POST(request: Request) {
  try {
    const session = await authorize(request);
    const body = command.parse(await readJsonBody(request));
    const settlesOrder = body.action === "deliver" || body.action === "verify";
    if (settlesOrder && !session)
      throw new PublicHttpError("Sign in with your wallet.", 401);
    const funded =
      settlesOrder && session
        ? await requireFundedExecution(session, body)
        : undefined;
    if (body.action === "preview-service")
      return privateJson(await previewService(body.task));
    if (body.task && "kind" in body.task) {
      if (body.task.kind === "custom" && body.action === "prepare") {
        const issues = customFieldIssues(
          body.task.definition.inputFields,
          body.task.input,
        );
        if (issues.length) throw new Error(issues.join(" "));
        if (body.task.definition.inputFields.some((f) => f.type === "file")) {
          if (!session)
            throw new PublicHttpError(
              "Sign in before using uploaded files.",
              401,
            );
          await validateOrderFiles(session.db, body.task, session.userId);
        }
        const id = body.task.serviceId;
        if (body.task.settlement === qieReportRelease) {
          const { input, title } = body.task;
          const kind = qieReportKind(id, title);
          if (kind === "validator") {
            try {
              operatorAddress(
                typeof input.validatorAddress === "string"
                  ? input.validatorAddress
                  : "",
              );
            } catch {
              throw new PublicHttpError(
                "Enter a valid QIE validator operator address starting with qievaloper1.",
                400,
              );
            }
          } else {
            const address =
              typeof input.address === "string" ? input.address.trim() : "";
            if (
              !/^0x[0-9a-f]{40}$/i.test(address) &&
              !(kind === "wallet" && /^[a-z\d-]{1,63}\.qie$/i.test(address))
            )
              throw new PublicHttpError(
                "Enter a valid QIE Mainnet address.",
                400,
              );
          }
        }
        if (id === lpListingIds.trade || id === lpListingIds.safety) {
          try {
            await validateLpOrder(
              id === lpListingIds.trade ? "trade" : "safety",
              body.task.input,
            );
          } catch (error) {
            const message =
              error instanceof Error &&
              /^(Select|Enter|Trade Impact Analysis|This pool|Pool block)/.test(
                error.message,
              )
                ? error.message
                : "The pool or trade inputs could not be verified. Check the inputs and try again.";
            throw new PublicHttpError(message, 400);
          }
        }
        return privateJson({ ready: true });
      }
      if (body.task.kind === "custom" && body.action === "deliver")
        throw new Error(
          "The operator’s delivery module runs this custom service.",
        );
      if (body.task.kind !== "custom" && body.action === "prepare") {
        await runService(body.task);
        return privateJson({ ready: true });
      }
      if (body.task.kind !== "custom" && body.action === "deliver") {
        if (body.alterPrice)
          throw new Error(
            "Fault injection is available for the catalog replay only.",
          );
        const start = performance.now();
        const delivery = await runService(body.task);
        return privateJson({
          delivery,
          original: delivery,
          altered: false,
          execution: {
            model: "Deterministic service worker",
            durationMs: Math.round(performance.now() - start),
          },
        });
      }
    } else if (body.task) {
      const { input, recipe } = body.task;
      validateColumns(readCsv(input).headers, [
        recipe.idColumn,
        recipe.nameColumn,
        recipe.priceColumn,
      ]);
      if (body.action !== "verify") checkGeminiJob(input, recipe);
    }
    if (body.action === "prepare") return privateJson({ ready: true });
    if (body.action === "deliver" && (!body.task || !("kind" in body.task)))
      return privateJson(await pilotDelivery(body.alterPrice, body.task));
    if (body.action !== "verify")
      throw new Error("Unsupported service request.");
    const signer = mainnetSettings().verifier;
    if (
      funded &&
      signer.address.toLowerCase() !== funded.verifier.toLowerCase()
    )
      throw new PublicHttpError("The order verifier is unavailable.", 503);
    return privateJson(
      await attestPilot(
        signer,
        body.escrow,
        body.jobId,
        body.delivery,
        body.task,
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
