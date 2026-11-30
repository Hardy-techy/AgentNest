import { z } from "zod";
import { authorizeExecution } from "@/lib/authorize-execution";
import { saveNativeCheckpoint } from "@/lib/case-checkpoint";
import { errorResponse, privateJson, readJsonBody } from "@/lib/http";
import type { SharedCase } from "@/lib/marketplace";
import { PublicHttpError } from "@/lib/public-http-error";
import type { JobDelivery, Pilot } from "@/lib/qie-pilot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const requestSchema = z
  .object({
    id: z.uuid(),
    revision: z.number().int().nonnegative(),
    lease: z.uuid(),
    snapshot: z.object({}).loose(),
  })
  .strict();

export async function POST(request: Request) {
  try {
    const session = await authorizeExecution(request);
    if (!session)
      throw new PublicHttpError("Sign in before saving the case.", 401);
    const body = requestSchema.parse(await readJsonBody(request));
    const { data, error } = await session.db
      .from("agentcourt_cases")
      .select("*")
      .eq("id", body.id)
      .eq("revision", body.revision)
      .eq("lease_id", body.lease)
      .eq("lease_owner", session.userId)
      .maybeSingle();
    if (error || !data)
      throw new PublicHttpError(
        "This case changed. Reload its latest progress.",
        409,
      );
    const row = data as unknown as SharedCase;
    const wallet =
      row.buyer_id === session.userId
        ? row.snapshot.buyer
        : row.snapshot.provider;
    if (session.wallet.toLowerCase() !== wallet.toLowerCase())
      throw new PublicHttpError(
        "Switch to the wallet assigned to this case.",
        403,
      );
    return privateJson(
      await saveNativeCheckpoint(
        session.db,
        row,
        session.wallet,
        body.snapshot as unknown as Pilot<JobDelivery>,
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
