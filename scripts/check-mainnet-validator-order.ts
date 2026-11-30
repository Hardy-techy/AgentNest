import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import {
  Contract,
  JsonRpcProvider,
  Wallet,
  formatEther,
  parseEther,
} from "ethers";
import { customDelivery, customTask } from "../src/lib/custom-service";
import { qieReportRelease } from "../src/lib/qie-report-services";
import type { Database, Json } from "../src/lib/database.types";
import { listingService, type SharedCase } from "../src/lib/marketplace";
import { advancePilot, newPilot, type PilotConfig } from "../src/lib/qie-pilot";
import {
  marketplaceEscrowAbi,
  marketplaceOrderId,
} from "../src/lib/qie-mainnet-checkout";
import { walletAddress, walletLoginMessage } from "../src/lib/wallet-identity";

assert.ok(
  process.argv.includes("--fund-one-order"),
  "Explicit order funding flag required.",
);
const origin = "http://localhost:3003";
const serviceId = "0a3aeec9-a5fb-4a7c-a486-7bd5c2fb3d42";
const validatorAddress = "qievaloper1pjgznulqvjdqwm3w2dql26d2zzuusgl6wn230y";
const buyerAddress = "0x1265a1C1Cddd33fA2d4a15Bbd4e641daE8f9426f";
const project = JSON.parse(await readFile("data/qie-mainnet/app.json", "utf8"));
const db = createClient<Database>(
  `https://${project.ref}.supabase.co`,
  project.publishableKey,
  {
    auth: { persistSession: false, autoRefreshToken: false },
  },
);
const rpc = new JsonRpcProvider("https://rpc1mainnet.qie.digital", 1990, {
  cacheTimeout: -1,
});
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
const keyBytes = Buffer.concat(chunks);
for (const chunk of chunks) chunk.fill(0);
const signer = new Wallet(keyBytes.toString("utf8").trim(), rpc);
keyBytes.fill(0);

try {
  assert.equal(signer.address, buyerAddress);
  assert.equal((await rpc.getNetwork()).chainId, 1990n);
  const balance = await rpc.getBalance(buyerAddress);
  console.log("Buyer balance", formatEther(balance), "QIE");
  assert.ok(
    balance > parseEther("0.15"),
    "Buyer balance must cover 0.15 QIE plus gas.",
  );
  const message = walletLoginMessage(
    buyerAddress,
    origin + "/marketplace",
    new Date(),
    1990,
  );
  const login = await db.auth.signInWithWeb3({
    chain: "ethereum",
    message,
    signature: (await signer.signMessage(message)) as `0x${string}`,
  });
  assert.ifError(login.error);
  const { user, session } = login.data;
  assert.ok(user && session && walletAddress(user) === buyerAddress);
  async function call<T>(path = "", body?: unknown): Promise<T> {
    const response = await fetch(origin + "/api/qie" + path, {
      headers: {
        Authorization: `Bearer ${session!.access_token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(35_000),
    });
    const result = await response.json();
    assert.ok(response.ok, result.error ?? `HTTP ${response.status}`);
    return result;
  }
  const listing = await db
    .from("agentcourt_services")
    .select("*")
    .eq("id", serviceId)
    .eq("active", true)
    .single();
  assert.ifError(listing.error);
  assert.ok(listing.data);
  const service = listingService(listing.data);
  assert.equal(service.name, "Delegation Readiness Review");
  assert.equal(service.kind, "custom");
  const task = customTask.parse({
    kind: "custom",
    settlement: qieReportRelease,
    serviceId,
    title: service.name,
    definition: service.definition,
    input: { validatorAddress },
  });
  assert.equal(parseEther(task.definition.priceQie!), parseEther("0.15"));
  const config = await call<PilotConfig>();
  assert.ok(config.relayEnabled && config.relayCheckout);
  const readiness = await db.rpc("agentcourt_relay_ready", {
    service: serviceId,
    definition: task.definition,
  });
  assert.ifError(readiness.error);
  assert.equal(readiness.data, true);
  await call("", { action: "prepare", task });
  const pilot = newPilot(
    buyerAddress,
    service.wallet,
    config.relayCheckout.verifier,
    task,
    config.relayCheckout.escrow,
    2,
  );
  const escrow = new Contract(
    config.relayCheckout.escrow,
    marketplaceEscrowAbi,
    rpc,
  );
  assert.equal(await escrow.verifier(), pilot.verifier);
  const creditBefore = (await escrow.credits(pilot.provider)) as bigint;
  const created = await db
    .from("agentcourt_cases")
    .insert({
      buyer_id: user.id,
      provider_id: service.owner_id,
      service_id: serviceId,
      title: service.name,
      snapshot: pilot as unknown as Json,
    })
    .select("id")
    .single();
  assert.ifError(created.error);
  assert.ok(created.data);
  const caseId = created.data.id;
  console.log("Case", caseId);

  async function advance(snapshot: SharedCase["snapshot"]) {
    const lease = crypto.randomUUID();
    const claim = await db.rpc("agentcourt_claim_case", {
      case_id: caseId,
      lease,
    });
    assert.ifError(claim.error);
    assert.ok(claim.data?.[0]);
    let revision = claim.data[0].revision;
    try {
      await advancePilot(
        snapshot,
        config,
        signer,
        {
          deliver: async () => {
            throw new Error("The provider must deliver.");
          },
          verify: async () => {
            throw new Error("The worker verifies delivery.");
          },
        },
        async (checkpoint) => {
          if (checkpoint.pending)
            console.log("Broadcast", checkpoint.pending.hash);
          const saved = await call<SharedCase>("/checkpoint", {
            id: caseId,
            revision,
            lease,
            snapshot: checkpoint,
          });
          revision = saved.revision;
        },
      );
    } finally {
      await db.rpc("agentcourt_release_case", { case_id: caseId, lease });
    }
  }
  await advance(pilot);
  let snapshot: SharedCase["snapshot"] = pilot;
  const until = Date.now() + 100_000;
  while (Date.now() < until) {
    const row = await db
      .from("agentcourt_cases")
      .select("snapshot")
      .eq("id", caseId)
      .single();
    assert.ifError(row.error);
    assert.ok(row.data);
    snapshot = row.data.snapshot as unknown as SharedCase["snapshot"];
    if (snapshot.step === "done") break;
    assert.notEqual(
      snapshot.step,
      "settle",
      "The order unexpectedly requires buyer approval.",
    );
    await delay(2500);
  }
  assert.equal(
    snapshot.step,
    "done",
    "Paid order is waiting for automatic settlement.",
  );
  const delivery = customDelivery.parse(snapshot.cases[0].output?.delivery);
  assert.ok(!Array.isArray(delivery.result));
  assert.equal(delivery.result.service, service.name);
  assert.equal(delivery.result.network, "QIE Mainnet");
  const validator = delivery.result.validator;
  assert.ok(
    validator && typeof validator === "object" && !Array.isArray(validator),
  );
  assert.equal(validator.operatorAddress, validatorAddress);
  console.log(
    "Delivered",
    JSON.stringify({
      analysis: delivery.result.analysis,
      evidence: delivery.result.evidence,
    }),
  );
  const job = await escrow.jobs(
    marketplaceOrderId(buyerAddress, pilot.cases[0].id),
  );
  assert.equal(job.state, 2n);
  assert.ok(
    (await escrow.credits(pilot.provider)) >= creditBefore + parseEther("0.15"),
  );
  for (const receipt of snapshot.receipts) {
    assert.equal((await rpc.getTransactionReceipt(receipt.hash))?.status, 1);
    console.log(receipt.label, receipt.hash);
  }
  console.log(
    "PASS: Worker delivery, automatic settlement, and provider escrow credit.",
  );
} finally {
  rpc.destroy();
}
