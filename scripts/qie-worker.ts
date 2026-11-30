import { createClient } from "@supabase/supabase-js";
import { Wallet } from "ethers";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { writeFile, unlink, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout } from "node:timers/promises";
import type { Database } from "../src/lib/database.types";
import {
  isWorkerCase,
  runProviderCase,
  workerSteps,
  type OperatorRuntime,
} from "../src/lib/qie-provider-worker";
import { localPilotSigner } from "../src/lib/qie-verifier";
import { walletAddress, walletLoginMessage } from "../src/lib/wallet-identity";
import type { SharedCase } from "../src/lib/marketplace";
import { workerHeartbeat } from "../src/lib/qie-worker-status";
import { z } from "zod";
import { deliverySchema } from "../src/lib/schema";
import { serviceDelivery } from "../src/lib/service-jobs";
import { marketplaceQieNetwork } from "../src/lib/qie-networks";
import { mainnetProvider } from "../src/lib/qie-mainnet-server";

const operatorMode = process.argv.includes("--operator");
const operatorKey = operatorMode
  ? process.env.AGENTCOURT_OPERATOR_KEY?.trim()
  : undefined;
if (operatorMode && !operatorKey)
  throw new Error("Set AGENTCOURT_OPERATOR_KEY on the operator machine.");
const app = new URL(
  operatorMode
    ? process.env.AGENTCOURT_URL || "http://localhost:3002"
    : "http://localhost:3002",
);
if (
  app.username ||
  app.password ||
  (app.protocol !== "https:" &&
    (app.protocol !== "http:" || app.hostname !== "localhost"))
)
  throw new Error("Use an HTTPS AgentCourt URL or http://localhost.");
if (operatorKey && !/^0x[0-9a-f]{64}$/i.test(operatorKey))
  throw new Error(
    "AGENTCOURT_OPERATOR_KEY must contain a 0x-prefixed wallet key.",
  );

async function workerConnection() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (url && key) return { url, key };
  if (!operatorMode)
    throw new Error("Configure Supabase to run the QIE worker.");

  try {
    const response = await fetch(new URL("/api/worker-config", app), {
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error();
    return z
      .object({
        url: z.httpUrl(),
        key: z.string().startsWith("sb_publishable_"),
      })
      .parse(await response.json());
  } catch {
    throw new Error(
      `Couldn’t load worker settings from ${app.origin}. Check that AgentNest is running and AGENTCOURT_URL is correct.`,
    );
  }
}

const connection = await workerConnection();
const db = createClient<Database>(connection.url, connection.key, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const configuredProvider = operatorKey
  ? new Wallet(operatorKey)
  : marketplaceQieNetwork.testnet
    ? await localPilotSigner("provider")
    : mainnetProvider();
if (!configuredProvider)
  throw new Error("Configure the Mainnet provider signing account.");
const provider = configuredProvider;

const modulePath = operatorMode
  ? process.env.AGENTCOURT_DELIVERY_MODULE?.trim()
  : undefined;
const customDelivery: unknown = modulePath
  ? (await import(pathToFileURL(resolve(modulePath)).href)).deliver
  : undefined;
if (modulePath && typeof customDelivery !== "function")
  throw new Error("The delivery module must export a deliver(task) function.");
const serviceId = operatorMode
  ? process.env.AGENTNEST_SERVICE_ID?.trim()
  : undefined;
const pairingKey = operatorMode
  ? process.env.AGENTNEST_WORKER_KEY?.trim()
  : undefined;
if (modulePath || serviceId || pairingKey) {
  if (
    !z.uuid().safeParse(serviceId).success ||
    !/^[a-f0-9]{64}$/.test(pairingKey ?? "") ||
    typeof customDelivery !== "function"
  )
    throw new Error(
      "Set AGENTNEST_SERVICE_ID, AGENTNEST_WORKER_KEY, and AGENTCOURT_DELIVERY_MODULE together.",
    );
}

async function pulseService() {
  if (!serviceId || !pairingKey || typeof customDelivery !== "function") return;
  const args = { service: serviceId, credential: pairingKey };
  const pulse = await db.rpc("agentcourt_runtime", {
    ...args,
    action: "pulse",
  });
  if (pulse.error) throw new Error(pulse.error.message);
}

async function callRuntime<T>(
  body?: unknown,
  endpoint = "/api/qie",
): Promise<T> {
  const {
    data: { session },
  } = await db.auth.getSession();
  if (!session) throw new Error("The operator wallet session expired.");
  const response = await fetch(new URL(endpoint, app), {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.access_token}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(45_000),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error ?? "AgentCourt execution is unavailable.");
  return result;
}

const runtime: OperatorRuntime | undefined = operatorKey
  ? {
      config: () => callRuntime(),
      checkpoint: (row, snapshot) =>
        callRuntime(
          { id: row.id, revision: row.revision, lease: row.lease_id, snapshot },
          "/api/qie/checkpoint",
        ),
      delivery: async (caseId, task) => {
        if (typeof customDelivery !== "function")
          return callRuntime({
            action: "deliver",
            caseId,
            task,
            alterPrice: false,
          });
        const start = performance.now();
        const result = z
          .union([deliverySchema, serviceDelivery])
          .parse(await customDelivery(structuredClone(task)));
        return {
          delivery: result,
          original: result,
          altered: false,
          execution: {
            model: "Operator delivery module",
            durationMs: Math.round(performance.now() - start),
          },
        };
      },
      verify: (caseId, escrow, jobId, delivery, task) =>
        callRuntime({
          action: "verify",
          caseId,
          escrow,
          jobId,
          delivery,
          task,
        }),
    }
  : undefined;
const checkOnly = operatorMode && process.argv.includes("--check");
const stop = new AbortController();
const lock = createServer((socket) => socket.destroy());
if (!checkOnly && !serviceId)
  await new Promise<void>((resolve, reject) => {
    lock.once("error", reject);
    lock.listen(runtime ? 18685 : 18684, "127.0.0.1", resolve);
  });
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => stop.abort());

async function signIn() {
  const {
    data: { session },
  } = await db.auth.getSession();
  if (
    session &&
    session.expires_at &&
    session.expires_at > Date.now() / 1000 + 120
  )
    return session.user;
  if (session?.refresh_token) {
    const renewed = await db.auth.refreshSession({
      refresh_token: session.refresh_token,
    });
    if (
      walletAddress(renewed.data.user) === provider.address &&
      renewed.data.user
    )
      return renewed.data.user;
  }
  const message = walletLoginMessage(
    provider.address,
    new URL("/marketplace", app).href,
  );
  const signature = (await provider.signMessage(message)) as `0x${string}`;
  const { data, error } = await db.auth.signInWithWeb3({
    chain: "ethereum",
    message,
    signature,
  });
  if (error || walletAddress(data.user) !== provider.address || !data.user)
    throw new Error(
      `Provider could not authenticate with Supabase (${error?.code ?? error?.status ?? "wallet identity"}).`,
    );
  return data.user;
}

const retryAt = new Map<string, number>();
let relayEscrow: string | undefined;
let lastPoll = 0;
const heartbeat = async () => {
  if (!runtime) {
    await mkdir(dirname(workerHeartbeat), { recursive: true });
    await writeFile(workerHeartbeat, "", { flag: "w" });
  }
};
const pulse = setInterval(() => {
  if (Date.now() - lastPoll < 180_000) void heartbeat().catch(() => {});
}, 10_000);
try {
  if (runtime) {
    await signIn();
    const config = await runtime.config();
    relayEscrow = config.relayCheckout?.escrow;
    console.log(
      `Operator connected as ${provider.address}. Marketplace verifier ${config.verifier}.`,
    );
    if (checkOnly) stop.abort();
  }
  if (!checkOnly) console.log(`QIE worker starting for ${provider.address}`);
  while (!stop.signal.aborted) {
    try {
      const user = await signIn();
      let queue = db
        .from("agentcourt_cases")
        .select("id,snapshot")
        .eq("provider_id", user.id)
        .or(
          `snapshot->>step.in.(${workerSteps.join(",")}),and(snapshot->>step.in.(fund,assign),snapshot->>pending.not.is.null),and(snapshot->>step.eq.recover,snapshot->>checkout.eq.native)`,
        );
      if (serviceId) queue = queue.eq("service_id", serviceId);
      else
        queue = queue.or(
          "snapshot->task->>kind.is.null,snapshot->task->>kind.neq.custom",
        );
      if (relayEscrow)
        queue = queue.or(
          `snapshot->>escrow.is.null,snapshot->>escrow.neq.${relayEscrow}`,
        );
      const { data, error } = await queue
        .order("updated_at", { ascending: true })
        .limit(50);
      if (error) throw new Error(`Queue read failed (${error.code}).`);
      await pulseService();
      if (!lastPoll)
        console.log("QIE worker online. Waiting for funded cases.");
      lastPoll = Date.now();
      await heartbeat();
      for (const row of data ?? []) {
        if (stop.signal.aborted) break;
        lastPoll = Date.now();
        const snapshot = row.snapshot as unknown as SharedCase["snapshot"];
        if (!isWorkerCase(snapshot) || (retryAt.get(row.id) ?? 0) > Date.now())
          continue;
        try {
          const next = await runProviderCase(
            db,
            row.id,
            provider,
            user.id,
            runtime,
          );
          retryAt.delete(row.id);
          if (next) console.log(`${row.id}: ${snapshot.step} → ${next}`);
        } catch (error) {
          retryAt.set(row.id, Date.now() + 20_000);
          console.error(
            `${row.id}: ${error instanceof Error ? error.message.slice(0, 200) : "Worker action failed"}. Will retry.`,
          );
        }
      }
    } catch (error) {
      console.error(
        error instanceof Error ? error.message : "Worker poll failed.",
      );
    }
    await setTimeout(5_000, undefined, { signal: stop.signal }).catch(() => {});
  }
} finally {
  clearInterval(pulse);
  if (!runtime) await unlink(workerHeartbeat).catch(() => {});
  if (lock.listening) lock.close();
}
