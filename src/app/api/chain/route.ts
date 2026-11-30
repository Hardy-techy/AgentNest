import { NextResponse } from "next/server";
import { z } from "zod";
import { chainSnapshot, connectChain } from "@/lib/chain";
import { exclusive } from "@/lib/store";
import { withdrawCredits } from "@/lib/service";
import { errorResponse, jsonBody, localOnly } from "@/lib/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    localOnly(request);
    const snapshot = await exclusive(async () => {
      const chain = await connectChain();
      try {
        return await chainSnapshot(chain);
      } finally {
        chain.rpc.destroy();
      }
    });
    return NextResponse.json(snapshot);
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const { role } = z
      .object({ role: z.enum(["buyer", "provider"]) })
      .strict()
      .parse(await jsonBody(request));
    return NextResponse.json(await withdrawCredits(role));
  } catch (error) {
    return errorResponse(error);
  }
}
