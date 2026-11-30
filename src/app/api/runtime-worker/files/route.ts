import { z } from "zod";
import { readJsonBody, privateJson, errorResponse } from "@/lib/http";
import { workerOrderFile } from "@/lib/relay-orders";
import { PublicHttpError } from "@/lib/public-http-error";
import { parse } from "csv-parse/sync";
export const runtime = "nodejs";
export const maxDuration = 30;
const command = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("read"),
    caseId: z.uuid(),
    fileId: z.uuid(),
  }),
  z.strictObject({
    action: z.literal("write"),
    caseId: z.uuid(),
    name: z.string().regex(/^[a-zA-Z0-9_-]{1,100}\.(csv|json)$/),
    mediaType: z.enum(["text/csv", "application/json"]),
    content: z.string().min(1).max(1000000),
  }),
]);
export async function POST(request: Request) {
  try {
    const key = /^Bearer ([a-f0-9]{64})$/.exec(
      request.headers.get("authorization") ?? "",
    )?.[1];
    if (!key) throw new PublicHttpError("A worker key is required.", 401);
    const body = command.parse(await readJsonBody(request));
    if (body.action === "read")
      return privateJson(
        await workerOrderFile(key, body.caseId, "read", body.fileId),
      );
    const bytes = Buffer.from(body.content, "utf8");
    if (bytes.length > 1000000)
      throw new PublicHttpError("Output files must be at most 1 MB.", 413);
    if (body.mediaType === "application/json") JSON.parse(body.content);
    else {
      const rows: string[][] = parse(body.content, { max_record_size: 65536 });
      for (const row of rows)
        for (const value of row)
          if (/^[\s\u0000-\u001f]*[=+@-]/u.test(value))
            throw new PublicHttpError(
              "Output contains unsafe spreadsheet values.",
              400,
            );
    }
    return privateJson(
      await workerOrderFile(key, body.caseId, "write", undefined, {
        name: body.name,
        mediaType: body.mediaType,
        contentBase64: bytes.toString("base64"),
      }),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
