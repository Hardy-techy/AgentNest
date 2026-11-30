import { authorizeExecution } from "@/lib/authorize-execution";
import { privateJson, errorResponse } from "@/lib/http";
import { PublicHttpError } from "@/lib/public-http-error";
import { inspectSpreadsheet } from "@/lib/spreadsheet-upload";
import { MAX_UPLOAD_BYTES } from "@/lib/file-reference";
import { relayDatabaseCredential } from "@/lib/qie-checkout-config";
import { z } from "zod";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const session = await authorizeExecution(request);
    if (!session) throw new PublicHttpError("Sign in before uploading.", 401);
    const serviceId = z
      .uuid()
      .parse(new URL(request.url).searchParams.get("serviceId"));
    const name = decodeURIComponent(request.headers.get("x-file-name") ?? "");
    const reader = request.body?.getReader();
    if (!reader) throw new PublicHttpError("Choose a file.", 400);
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_UPLOAD_BYTES) {
        await reader.cancel();
        throw new PublicHttpError("Maximum upload size is 1 MB.", 413);
      }
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks);
    let file;
    try {
      file = await inspectSpreadsheet(name, bytes);
    } catch (error) {
      throw new PublicHttpError(
        error instanceof Error
          ? error.message.slice(0, 220)
          : "The spreadsheet could not be read.",
        400,
      );
    }
    const credential = await relayDatabaseCredential();
    if (!credential)
      throw new PublicHttpError("File uploads are not configured.", 503);
    const { data, error } = await session.db.rpc("agentnest_files", {
      action: "upload",
      server_credential: credential,
      payload: {
        serviceId,
        name: file.name,
        mediaType: file.mediaType,
        contentBase64: bytes.toString("base64"),
        csvBase64: file.csv.toString("base64"),
        rows: file.rows,
        columns: file.columns,
      },
    });
    if (error)
      throw new PublicHttpError(
        "Upload unavailable. Check the service accepts files, or remove an unused upload if your allowance is full.",
        400,
      );
    return privateJson({ file: data, headers: file.headers });
  } catch (error) {
    return errorResponse(error);
  }
}
