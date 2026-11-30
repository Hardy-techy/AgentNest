import { stat } from "node:fs/promises";
import path from "node:path";

export const workerHeartbeat = path.join(
  process.cwd(),
  "data",
  "qie-mainnet",
  "provider-heartbeat",
);
export async function workerOnline() {
  try {
    return Date.now() - (await stat(workerHeartbeat)).mtimeMs < 35_000;
  } catch {
    return false;
  }
}
