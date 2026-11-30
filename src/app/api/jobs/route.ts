import { NextResponse } from "next/server";
import { createJob } from "@/lib/service";
import { listJobs } from "@/lib/store";
import { errorResponse, jsonBody, localOnly } from "@/lib/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    localOnly(request);
    return NextResponse.json({ jobs: await listJobs() });
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    return NextResponse.json(
      { job: await createJob(await jsonBody(request)) },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
