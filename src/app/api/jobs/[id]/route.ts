import { NextResponse } from "next/server";
import { actOnJob } from "@/lib/service";
import { listJobs } from "@/lib/store";
import { errorResponse, jsonBody, localOnly } from "@/lib/http";
import { toCsv } from "@/lib/csv";
import { PublicHttpError } from "@/lib/public-http-error";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  try {
    const { id } = await params;
    return NextResponse.json({
      job: await actOnJob(id, await jsonBody(request)),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
export async function GET(request: Request, { params }: Context) {
  try {
    localOnly(request);
    const { id } = await params;
    const job = (await listJobs()).find((j) => j.id === id);
    if (!job) throw new PublicHttpError("Case not found.", 404);
    const format = new URL(request.url).searchParams.get("format");
    if (format === "output" || format === "excluded") {
      if (!job.delivery)
        throw new PublicHttpError("No delivery is available yet.");
      const csv =
        format === "output"
          ? toCsv(
              ["source_row", "product_id", "name", "price"],
              job.delivery.products.map((p) => [
                String(p.sourceRow),
                p.id,
                p.name,
                p.price,
              ]),
            )
          : toCsv(
              ["source_row", "reason"],
              job.delivery.excluded.map((r) => [String(r.sourceRow), r.reason]),
            );
      return new Response(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="agentcourt-${format}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }
    if (format === "evidence")
      return new Response(
        JSON.stringify(
          {
            ...job,
            input: undefined,
            mode: "local-development",
            chainId: 31337,
            providerMode: job.execution
              ? "gemini"
              : job.delivery
                ? "scripted"
                : undefined,
            trust: "Named development verifier; not decentralized arbitration",
          },
          null,
          2,
        ),
        {
          headers: {
            "Content-Type": "application/json",
            "Content-Disposition": "attachment; filename=agentcourt-case.json",
            "Cache-Control": "no-store",
          },
        },
      );
    return NextResponse.json({ job });
  } catch (error) {
    return errorResponse(error);
  }
}
