import { database } from "./supabase";
export async function executionApi<T>(
  body?: unknown,
  endpoint = "/api/qie",
): Promise<T> {
  const {
    data: { session },
  } = await database().auth.getSession();
  if (!session)
    throw new Error("Sign in before opening or running a shared case.");
  const response = await fetch(endpoint, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + session.access_token,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.error ?? "Execution service unavailable.");
  return data as T;
}
