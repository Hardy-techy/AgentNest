import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { Wallet, id } from "ethers";
import { walletAddress, walletLoginMessage } from "../src/lib/wallet-identity";
import { lpListingIds } from "../src/lib/lp-services";

const connect = process.argv.includes("--connect");
const activate = process.argv.includes("--activate");
const preview = "http://localhost:3003";
const workerEnv = "data/qie-mainnet/lp-worker";

const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
const wallet = new Wallet(Buffer.concat(chunks).toString("utf8").trim());
if (wallet.address !== "0x1265a1C1Cddd33fA2d4a15Bbd4e641daE8f9426f")
  throw new Error("Use the authorized Mainnet deployment wallet.");
const project = JSON.parse(await readFile("data/qie-mainnet/app.json", "utf8"));
if (project.ref !== "sldlbwphhkvtsaemklxo")
  throw new Error("Unexpected Mainnet project.");
const db = createClient(
  `https://${project.ref}.supabase.co`,
  project.publishableKey,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
try {
  const message = walletLoginMessage(
    wallet.address,
    preview + "/marketplace",
    new Date(),
    1990,
  );
  const login = await db.auth.signInWithWeb3({
    chain: "ethereum",
    message,
    signature: (await wallet.signMessage(message)) as `0x${string}`,
  });
  if (
    login.error ||
    !login.data.user ||
    walletAddress(login.data.user) !== wallet.address
  )
    throw new Error(
      login.error?.message ?? "Mainnet wallet authentication failed.",
    );
  const owner = login.data.user.id;
  const name = "Liquidity Pool (LP) Analyst Agent";
  const existing = await db
    .from("agentcourt_agents")
    .select("id,name")
    .eq("owner_id", owner)
    .eq("name", name);
  if (existing.error || (existing.data?.length ?? 0) > 1)
    throw new Error("Could not uniquely identify the agent.");
  let agent = existing.data?.[0];
  if (
    (connect || activate) &&
    agent?.id !== "21febe71-c63a-4340-99a1-0edde92075a2"
  )
    throw new Error(
      "The existing Mainnet LP Analyst agent could not be verified.",
    );
  if (!agent) {
    const created = await db
      .from("agentcourt_agents")
      .insert({
        owner_id: owner,
        name,
        description:
          "Analyzes liquidity pool risks and swap execution, with clear findings about liquidity changes, token controls, and trade price impact.",
      })
      .select("id,name")
      .single();
    if (created.error) throw new Error(created.error.message);
    agent = created.data;
  }
  console.log(`Agent created or verified: ${agent.name} (${agent.id})`);
  const common = [
    {
      name: "network",
      type: "string",
      required: true,
      description: "Detected from the pool address or link.",
    },
    {
      name: "poolAddress",
      type: "string",
      required: true,
      description: "Liquidity pool contract address.",
    },
  ];
  const services = [
    {
      name: "Pool Trade Impact Analysis",
      id: lpListingIds.trade,
      priceQie: "0.25",
      description:
        "Analyzes Uniswap V3 swap quotes and price impact on Ethereum, Base, Arbitrum, and BNB Chain. Includes pool fees, rounded trade sizes, and a 24-hour execution trend when available.",
      inputFields: [
        ...common,
        {
          name: "inputTokenAddress",
          type: "string",
          required: false,
          description:
            "Optional for a custom quote. Choose from the pool’s tokens and enter an amount.",
        },
        {
          name: "inputAmountTokenUnits",
          type: "string",
          required: false,
          description:
            "Optional for a custom quote. Enter an amount in the selected token.",
        },
      ],
    },
    {
      name: "Liquidity Pool Safety",
      id: lpListingIds.safety,
      priceQie: "0.1",
      description:
        "Reviews V2- and V3-compatible pool liquidity, 24-hour token balance changes and observable token controls. Includes V2 LP token burn-address share where available and explains ownership and lock coverage.",
      inputFields: common,
    },
  ];
  if (activate) {
    const session = login.data.session;
    if (!session) throw new Error("Mainnet verification session unavailable.");
    const pool = {
      network: "ethereum",
      poolAddress: "0x99ac8cA7087fA4A2A1FB6357269965A2014ABc35",
    };
    await Promise.all(
      services.map(async (service) => {
        const { data, error } = await db.rpc("agentcourt_runtime", {
          service: service.id,
          action: "status",
        });
        if (error || data?.relayOnline !== true)
          throw new Error(
            `No recent Mainnet worker heartbeat for ${service.name}.`,
          );
        const definition = {
          priceQie: service.priceQie,
          deliveryMinutes: 10,
          inputFields: service.inputFields,
          outputFields: [],
        };
        const trade = service.id === lpListingIds.trade;
        const input = trade
          ? {
              ...pool,
              inputTokenAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
              inputAmountTokenUnits: "50000",
            }
          : pool;
        async function prepare(orderInput: typeof input) {
          return fetch(preview + "/api/qie", {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(30_000),
            headers: {
              Authorization: "Bearer " + session.access_token,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              action: "prepare",
              task: {
                kind: "custom",
                serviceId: service.id,
                title: service.name,
                definition,
                input: orderInput,
              },
            }),
          });
        }
        const valid = await prepare(input);
        const invalid = await prepare({
          ...input,
          ...(trade ? { network: "polygon" } : { poolAddress: "invalid" }),
        });
        if (
          !valid.ok ||
          (await valid.json()).ready !== true ||
          invalid.status !== 400
        )
          throw new Error(
            `Mainnet checkout preflight failed for ${service.name} (${valid.status} and ${invalid.status}).`,
          );
        console.log(
          `Checkout accepts the example and rejects unsupported inputs for ${service.name}.`,
        );
      }),
    );
  }
  for (const service of services) {
    const found = await db
      .from("agentcourt_services")
      .select("id,name,active,custom_definition")
      .eq("owner_id", owner)
      .eq("agent_id", agent.id)
      .eq("name", service.name);
    if (found.error || (found.data?.length ?? 0) > 1)
      throw new Error("Could not uniquely identify a service.");
    const listing = found.data?.[0];
    if (listing) {
      if (
        listing.id !== service.id ||
        listing.custom_definition?.priceQie !== service.priceQie
      )
        throw new Error(
          "An existing listing differs from the proposed draft. Review it before changing it.",
        );
    }
    if ((connect || activate) && !listing)
      throw new Error("Expected Mainnet listing missing.");
    if (connect) {
      const target = workerEnv + "-" + service.id + ".dpapi";
      const saved = await readFile(target, "utf8").catch((error) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (!saved) {
        const { data, error } = await db.rpc("agentcourt_runtime", {
          service: service.id,
          action: "rotate",
        });
        if (
          error ||
          typeof data?.key !== "string" ||
          !/^[a-f0-9]{64}$/.test(data.key)
        )
          throw new Error("Could not provision the worker credential.");
        const protect = spawnSync(
          "pwsh",
          [
            "-NoProfile",
            "-Command",
            [
              '$ErrorActionPreference = "Stop"',
              "$bytes = [Text.Encoding]::ASCII.GetBytes([Console]::In.ReadToEnd())",
              'try { [IO.File]::WriteAllText("' +
                target +
                '", [Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser))) } finally { [Array]::Clear($bytes) }',
            ].join("; "),
          ],
          { input: data.key, windowsHide: true, timeout: 15_000 },
        );
        if (protect.status !== 0)
          throw new Error("Could not store the worker credential securely.");
      }
      console.log(`Worker credential ready for ${service.name}.`);
      continue;
    }
    if (activate) {
      const { data, error } = await db.rpc("agentcourt_runtime", {
        service: service.id,
        action: "status",
      });
      if (error || data?.relayOnline !== true)
        throw new Error(
          `${service.name} has no recent Mainnet worker heartbeat.`,
        );
    } else if (listing) {
      console.log(
        `Listing verified: ${service.name} · ${service.priceQie} QIE`,
      );
      continue;
    }
    const serviceId = listing?.id ?? service.id;
    const definition = {
      priceQie: service.priceQie,
      deliveryMinutes: 10,
      inputFields: service.inputFields,
      outputFields: [],
    };
    const payload = {
      kind: "custom",
      agentId: agent.id,
      serviceId,
      name: service.name,
      description: service.description,
      wallet: wallet.address,
      active: activate,
      definition,
    };
    const text = [
      "AgentCourt custom service v1",
      owner,
      wallet.address,
      agent.id,
      serviceId,
      service.name,
      service.description,
      activate ? "Active" : "Paused",
      id(JSON.stringify(definition)),
    ].join("\n");
    const result = await db.functions.invoke("publish-service", {
      body: { ...payload, signature: await wallet.signMessage(text) },
    });
    if (result.error || result.data?.error || !result.data?.service?.id)
      throw new Error(
        result.data?.error ?? result.error?.message ?? "Service update failed.",
      );
    console.log(
      `${activate ? "Activated" : "Draft created"}: ${service.name} · ${service.priceQie} QIE (${result.data.service.id})`,
    );
  }
  if (activate) {
    const publicDb = createClient(
      `https://${project.ref}.supabase.co`,
      project.publishableKey,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    for (const service of services) {
      const listing = await publicDb
        .from("agentcourt_services")
        .select("active,custom_definition")
        .eq("id", service.id)
        .single();
      const ready = await publicDb.rpc("agentcourt_relay_ready", {
        service: service.id,
        definition: listing.data?.custom_definition,
      });
      if (
        listing.error ||
        listing.data?.active !== true ||
        listing.data.custom_definition?.priceQie !== service.priceQie ||
        ready.error ||
        ready.data !== true
      )
        throw new Error(
          `Public checkout readiness could not be verified for ${service.name}.`,
        );
      console.log(
        `Public listing and delivery readiness verified for ${service.name}.`,
      );
    }
  }
} finally {
  await db.auth.signOut({ scope: "local" });
}
