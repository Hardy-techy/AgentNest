import { createClient } from "@supabase/supabase-js";
import { localOnly } from "./http";
import { PublicHttpError } from "./public-http-error";
import { walletAddress } from "./wallet-identity";
import type { Database } from "./database.types";
export async function authorizeExecution(request: Request) {
  if (!request.headers.has("authorization")) {
    if (process.env.NODE_ENV === "production")
      throw new PublicHttpError(
        "Sign in with your wallet to use this service.",
        401,
      );
    localOnly(request);
    return;
  }
  const token = /^Bearer (\S+)$/i.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key || !token)
    throw new PublicHttpError("Sign in to use the execution service.", 401);
  const db = createClient<Database>(url, key, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await db.auth.getUser(token);
  const wallet = walletAddress(data.user);
  if (error || !data.user || !wallet)
    throw new PublicHttpError("Your session expired. Sign in again.", 401);
  return { db, userId: data.user.id, wallet };
}
