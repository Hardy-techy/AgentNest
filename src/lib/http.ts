import { ZodError } from "zod";
import { PublicHttpError } from "./public-http-error";

export function localOnly(request: Request) {
  if (process.env.NODE_ENV === "production")
    throw new PublicHttpError("This development route is unavailable.", 404);
  const url = new URL(request.url);
  if (!["localhost", "127.0.0.1"].includes(url.hostname))
    throw new PublicHttpError(
      "This development API is available on loopback only.",
      403,
    );
  // Next may normalize the internal URL to localhost while the browser uses 127.0.0.1.
  // Validate the actual Host authority, allowing only the two loopback spellings.
  const host = new URL(`http://${request.headers.get("host") ?? url.host}`);
  if (!["localhost", "127.0.0.1"].includes(host.hostname))
    throw new PublicHttpError(
      "This development API requires a loopback Host header.",
      403,
    );
  const origin = request.headers.get("origin");
  if (origin) {
    const source = new URL(origin);
    if (
      !["localhost", "127.0.0.1"].includes(source.hostname) ||
      source.port !== host.port
    )
      throw new PublicHttpError("Cross-origin requests are not allowed.", 403);
  }
  if (request.headers.get("sec-fetch-site") === "cross-site")
    throw new PublicHttpError("Cross-site requests are not allowed.", 403);
}
export async function jsonBody(request: Request) {
  localOnly(request);
  return readJsonBody(request);
}
export async function readJsonBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new PublicHttpError("A JSON request body is required.");
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 2_200_000) {
      await reader.cancel();
      throw new PublicHttpError(
        "Request is too large. Use a CSV under 2 MB.",
        413,
      );
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new PublicHttpError("Send a valid JSON request.");
  }
}
export function errorResponse(error: unknown) {
  const known = error instanceof PublicHttpError;
  const invalid = error instanceof ZodError;
  return privateJson(
    {
      error: known
        ? error.message
        : invalid
          ? "Check the request fields and try again."
          : "The operation could not be completed. Try again.",
    },
    known ? error.status : invalid ? 400 : 500,
  );
}

export function privateJson(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
