import { z } from "zod";
import { privateJson, readJsonBody } from "@/lib/http";
import { customDelivery } from "@/lib/custom-service";
import { checkRelay, pollRelay, submitRelay } from "@/lib/relay-orders";

export const runtime = "nodejs";

const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("poll") }),
  z.strictObject({ action: z.literal("check") }),
  z.strictObject({
    action: z.literal("submit"),
    caseId: z.uuid(),
    delivery: customDelivery,
  }),
]);

export async function POST(request: Request) {
  const key = /^Bearer ([0-9a-f]{64})$/.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  if (!key) return privateJson({ error: "A worker key is required." }, 401);
  const body = command.safeParse(await readJsonBody(request).catch(() => null));
  if (!body.success)
    return privateJson({ error: "Invalid worker request." }, 400);

  try {
    const input = body.data;
    const result =
      input.action === "check"
        ? await checkRelay(key)
        : input.action === "poll"
          ? await pollRelay(key)
          : await submitRelay(key, input.caseId, input.delivery);
    return privateJson(result);
  } catch (error) {
    if (error instanceof Error && error.name === "WorkerCredentialError")
      return privateJson({ error: error.message }, 401);
    if (error instanceof Error && error.name === "WorkerUnavailableError")
      return privateJson({ error: error.message }, 503);
    return privateJson(
      { error: "The worker request could not be completed. It will retry." },
      503,
    );
  }
}
