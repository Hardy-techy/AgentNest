export function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  // Return only the publishable key. Reject other key types if misconfigured.
  if (!url || !key?.startsWith("sb_publishable_")) {
    return Response.json(
      { error: "Worker setup is unavailable on this AgentNest instance." },
      { status: 503 },
    );
  }

  return Response.json({ url, key });
}
