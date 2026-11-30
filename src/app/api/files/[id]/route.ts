import { authorizeExecution } from "@/lib/authorize-execution";
import { errorResponse, privateJson } from "@/lib/http";
import { PublicHttpError } from "@/lib/public-http-error";
import { fileReference } from "@/lib/file-reference";
import { createHash } from "node:crypto";
import { z } from "zod";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await authorizeExecution(request);
    if (!session) throw new PublicHttpError("Sign in to download.", 401);
    const id = z.uuid().parse((await params).id);
    const { data, error } = await session.db.rpc("agentnest_files", {
      action: "read",
      file_id: id,
    });
    if (error || !data)
      throw new PublicHttpError(
        "This file is unavailable or you do not have access.",
        404,
      );
    const result = z
      .object({ file: fileReference, contentBase64: z.string() })
      .parse(data);
    const bytes = Buffer.from(result.contentBase64, "base64");
    if (createHash("sha256").update(bytes).digest("hex") !== result.file.sha256)
      throw new PublicHttpError("File integrity check failed.", 503);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": result.file.mediaType,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(result.file.name)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await authorizeExecution(request);
    if (!session) throw new PublicHttpError("Sign in required.", 401);
    const id = z.uuid().parse((await params).id);
    const { error } = await session.db.rpc("agentnest_files", {
      action: "remove",
      file_id: id,
    });
    if (error)
      throw new PublicHttpError("The upload could not be removed.", 400);
    return privateJson({ removed: true });
  } catch (error) {
    return errorResponse(error);
  }
}
