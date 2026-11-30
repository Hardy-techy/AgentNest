import { database } from "./supabase";
import type { Json } from "./database.types";

export type RuntimeStatus = {
  ready: boolean;
  paired?: boolean;
  online?: boolean;
  relayOnline?: boolean;
  key?: string;
};

export async function serviceRuntime(
  service: string,
  action = "status",
  payload?: Json,
) {
  const { data, error } = await database().rpc("agentcourt_runtime", {
    service,
    action,
    ...(payload === undefined ? {} : { payload }),
  });
  if (error) throw new Error(error.message);
  return data as RuntimeStatus;
}

export async function relayWorkerReady(service: string, definition?: Json) {
  const { data, error } = await database().rpc("agentcourt_relay_ready", {
    service,
    ...(definition === undefined ? {} : { definition }),
  });
  return !error && data === true;
}

export async function requireReadyWorker(
  service: string,
  definition?: Json,
  relayed = false,
) {
  const ready = relayed
    ? await relayWorkerReady(service, definition)
    : (await serviceRuntime(service, "status", definition)).ready;
  if (!ready)
    throw new Error(
      "This service’s worker is unavailable. Try again when it’s ready.",
    );
}
