import type { JobTask } from "../src/lib/qie-spec";

export async function deliver(task: JobTask) {
  if (!("kind" in task) || task.kind !== "custom")
    throw new Error("This adapter only handles custom services.");

  const url = new URL(process.env.AGENTNEST_SERVICE_API_URL ?? "");
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("Set AGENTNEST_SERVICE_API_URL to your HTTPS endpoint.");
  const token = process.env.AGENTNEST_SERVICE_API_TOKEN;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(task.input),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok)
    throw new Error(`The service API returned HTTP ${response.status}.`);
  return { kind: "custom" as const, result: await response.json() };
}
