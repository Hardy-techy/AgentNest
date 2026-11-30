import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { customDelivery, customTask } from "../src/lib/custom-service";

const key = process.env.AGENTNEST_WORKER_KEY?.trim();
if (!key || !/^[0-9a-f]{64}$/.test(key))
  throw new Error("Set AGENTNEST_WORKER_KEY to the key from Connect runtime.");
const app = new URL(process.env.AGENTCOURT_URL ?? "http://localhost:3002");
if (
  app.username ||
  app.password ||
  (app.protocol !== "https:" &&
    !(app.protocol === "http:" && app.hostname === "localhost"))
)
  throw new Error("Use an HTTPS AgentNest URL or http://localhost.");
const modulePath = process.env.AGENTCOURT_DELIVERY_MODULE?.trim();
if (!modulePath)
  throw new Error("Set AGENTCOURT_DELIVERY_MODULE to your handler file.");
const { deliver } = await import(pathToFileURL(resolve(modulePath)).href);
if (typeof deliver !== "function")
  throw new Error("The handler must export a deliver(task) function.");

const operation = z.object({ id: z.uuid(), task: customTask });
const pollResult = z.strictObject({ job: operation.optional() });
const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => stop.abort());

async function request(body: unknown, path = "/api/runtime-worker") {
  const response = await fetch(new URL(path, app), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.any([stop.signal, AbortSignal.timeout(45_000)]),
  });
  const result = await response.json();
  if (response.status === 401) {
    process.exitCode = 1;
    stop.abort();
    throw new Error("The worker key is invalid or has been replaced.");
  }
  if (!response.ok)
    throw new Error(result.error ?? "AgentNest is unavailable.");
  return result;
}

const retryAt = new Map<string, number>();
const completed = new Map<
  string,
  { delivery: z.infer<typeof customDelivery>; until: number }
>();
let connected = false;
const checkOnly = process.argv.includes("--check");
if (checkOnly) {
  await request({ action: "check" });
  console.log("Worker key and AgentNest connection are valid.");
  stop.abort();
}
while (!stop.signal.aborted) {
  try {
    const { job } = pollResult.parse(await request({ action: "poll" }));
    if (!connected) {
      connected = true;
      console.log("Worker connected. Waiting for funded orders.");
    }

    for (const [id, at] of retryAt) if (at <= Date.now()) retryAt.delete(id);
    for (const [id, result] of completed)
      if (result.until <= Date.now()) completed.delete(id);

    if (job && !retryAt.has(job.id)) {
      try {
        let result = completed.get(job.id);
        if (!result) {
          result = {
            delivery: customDelivery.parse(
              await deliver(structuredClone(job.task), {
                readFile: (file: { fileId: string }) =>
                  request(
                    { action: "read", caseId: job.id, fileId: file.fileId },
                    "/api/runtime-worker/files",
                  ),
                writeFile: (file: {
                  name: string;
                  content: string;
                  mediaType: string;
                }) =>
                  request(
                    { action: "write", caseId: job.id, ...file },
                    "/api/runtime-worker/files",
                  ),
              }),
            ),
            until: Date.now() + 60_000,
          };
          completed.set(job.id, result);
        }
        await request({
          action: "submit",
          caseId: job.id,
          delivery: result.delivery,
        });
        completed.delete(job.id);
      } catch {
        retryAt.set(job.id, Date.now() + 20_000);
        console.error(
          `Could not submit order ${job.id}. The worker will retry.`,
        );
      }
    }
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Worker connection failed.",
    );
    if (stop.signal.aborted) break;
  }
  await delay(5_000, undefined, { signal: stop.signal }).catch(() => {});
}
