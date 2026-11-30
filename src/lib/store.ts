import fs from "node:fs/promises";
import path from "node:path";
import type { Job } from "./schema";

const root = path.join(process.cwd(), "data");
const file = path.join(root, "jobs.json");
const globalStore = globalThis as unknown as {
  agentCourtQueue?: Promise<unknown>;
};

/** Serialize mutations, including EVM nonce use, across Next dev hot reloads. Single-process local store. */
export function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const result = (globalStore.agentCourtQueue ?? Promise.resolve()).then(
    fn,
    fn,
  );
  globalStore.agentCourtQueue = result.catch(() => undefined);
  return result;
}
export async function listJobs(): Promise<Job[]> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
export async function saveJobs(jobs: Job[]) {
  await fs.mkdir(root, { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temp, JSON.stringify(jobs, null, 2));
  await fs.rename(temp, file);
}
