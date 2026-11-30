import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import {
  AbiCoder,
  FetchRequest,
  Interface,
  JsonRpcProvider,
  id,
  keccak256,
  parseEther,
} from "npm:ethers@6.17.0";
import { z } from "npm:zod@4.6.7";
import { canonical } from "../_shared/canonical.ts";

const managedEscrow = (
  Deno.env.get("RATINGS_MANAGED_ESCROW") ??
  "0x73ed2236b4379bac7f1c1270d1feD40cf462d02e"
).toLowerCase();
const nativeEscrow = (
  Deno.env.get("RATINGS_NATIVE_ESCROW") ??
  "0x60f5ca4e390de694c8a0e8aba12c3b88f73707ad"
).toLowerCase();
const relayEscrow = (
  Deno.env.get("RATINGS_RELAY_ESCROW") ??
  "0xaa9925f30a41f91484e916f82e839877b56e7e77"
).toLowerCase();
const mainnetEscrow = "0x12d1057a355717bfd86804fe95fd6af6fd060bb6";
const chainId =
  Deno.env.get("AGENTNEST_RATINGS_CHAIN_ID") === "1990" ||
  Deno.env.get("SUPABASE_URL") === "https://sldlbwphhkvtsaemklxo.supabase.co"
    ? 1990
    : 1983;
const managedAbi = new Interface([
  "function jobs(bytes32) view returns (address buyer, bytes32 specHash, uint64 deadline, uint8 state)",
  "function provider() view returns (address)",
]);
const nativeAbi = new Interface([
  "function jobs(bytes32) view returns (address buyer, address provider, bytes32 specHash, uint64 deadline, uint8 state, uint256 amount)",
]);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const payload = z.strictObject({
  caseId: z.uuid(),
  score: z.number().int().min(1).max(10),
});

async function readJob(escrow: string, jobId: string, open: boolean) {
  const abi = open ? nativeAbi : managedAbi;
  const hosts =
    chainId === 1990
      ? ["rpc1mainnet", "rpc5mainnet"]
      : ["rpc5testnet", "rpc2testnet", "rpc4testnet"];
  for (const host of hosts) {
    const request = new FetchRequest(`https://${host}.qie.digital`);
    request.timeout = 3000;
    const rpc = new JsonRpcProvider(request, chainId, {
      staticNetwork: true,
      batchMaxCount: 1,
    });
    try {
      if (Number(await rpc.send("eth_chainId", [])) !== chainId) continue;
      if (
        chainId === 1990 &&
        keccak256(await rpc.getCode(escrow)) !==
          "0xe64727cbc2b63424d6279153f0231c441059e563d6ba83df3dd32dc02e54f635"
      )
        continue;
      const call = (fn: string, args: string[]) =>
        rpc
          .call({ to: escrow, data: abi.encodeFunctionData(fn, args) })
          .then((raw) => abi.decodeFunctionResult(fn, raw));
      const [job, provider] = await Promise.all([
        call("jobs", [jobId]),
        open ? undefined : call("provider", []),
      ]);
      return {
        buyer: job.buyer.toLowerCase(),
        provider: (open ? job.provider : provider![0]).toLowerCase(),
        specHash: job.specHash,
        state: job.state,
        amount: open ? job.amount : parseEther("0.001"),
      };
    } catch {
      // A different official RPC may still be available.
    } finally {
      rpc.destroy();
    }
  }
  throw new Error("QIE RPC unavailable");
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: cors });
  const reply = (value: unknown, status = 200) =>
    Response.json(value, { status, headers: cors });
  if (request.method !== "POST") return reply({ error: "Use POST." }, 405);
  const token = request.headers
    .get("authorization")
    ?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: "Sign in with the buyer wallet." }, 401);
  const parsed = payload.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return reply({ error: "Choose a whole number from 1 to 10." }, 400);

  try {
    const { caseId, score } = parsed.data;
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      {
        auth: { persistSession: false, autoRefreshToken: false },
      },
    );
    const {
      data: { user },
      error: authError,
    } = await admin.auth.getUser(token);
    if (authError || !user)
      return reply({ error: "Your session expired. Sign in again." }, 401);
    const { data: order, error: orderError } = await admin
      .from("agentcourt_cases")
      .select("service_id,snapshot,agentcourt_services(wallet)")
      .eq("id", caseId)
      .eq("buyer_id", user.id)
      .maybeSingle();
    if (orderError) throw orderError;
    if (!order)
      return reply({ error: "Only the buyer can rate this order." }, 403);

    const { snapshot } = order;
    const buyer = snapshot.buyer?.toLowerCase();
    const ownsWallet = user.identities?.some(
      (identity) =>
        identity.provider === "web3" &&
        [identity.identity_data?.sub, identity.id].some(
          (subject) =>
            typeof subject === "string" &&
            subject.toLowerCase() === `web3:ethereum:${buyer}`,
        ),
    );
    if (!ownsWallet)
      return reply({ error: "Sign in with the buyer wallet." }, 403);
    const existing = () =>
      admin
        .from("agentcourt_order_ratings")
        .select("score")
        .eq("case_id", caseId)
        .maybeSingle();
    const saved = await existing();
    if (saved.error) throw saved.error;
    if (saved.data) return reply(saved.data);

    const open = snapshot.nativeVersion === 2;
    const escrow = snapshot.escrow?.toLowerCase();
    const salt = snapshot.cases?.[0]?.id?.toLowerCase();
    const task = snapshot.task;
    if (
      snapshot.checkout !== "native" ||
      (chainId === 1990
        ? !open || escrow !== mainnetEscrow
        : open
          ? escrow !== nativeEscrow && escrow !== relayEscrow
          : escrow !== managedEscrow) ||
      !task ||
      !/^0x[0-9a-f]{64}$/.test(salt ?? "")
    ) {
      return reply(
        { error: "This order has no eligible QIE settlement." },
        409,
      );
    }
    const jobId =
      chainId === 1990
        ? keccak256(
            AbiCoder.defaultAbiCoder().encode(
              ["address", "bytes32"],
              [buyer, salt],
            ),
          )
        : salt;
    const spec = task.kind
      ? id(
          canonical({
            version: `agentcourt/${task.kind}/1`,
            inputHash: id(canonical(task)),
          }),
        )
      : id(canonical({ inputHash: id(task.input), recipe: task.recipe }));
    const job = await readJob(escrow, jobId, open);
    const listing = Array.isArray(order.agentcourt_services)
      ? order.agentcourt_services[0]
      : order.agentcourt_services;
    const amount = parseEther(
      task.kind === "custom" ? task.definition.priceQie : "0.001",
    );
    if (
      job.state !== 2n ||
      job.buyer !== buyer ||
      job.provider !== listing?.wallet?.toLowerCase() ||
      job.specHash !== spec ||
      job.amount !== amount
    ) {
      return reply(
        { error: "Ratings open after QIE confirms payment for this order." },
        409,
      );
    }

    const { error } = await admin.from("agentcourt_order_ratings").insert({
      case_id: caseId,
      service_id: order.service_id,
      escrow,
      job_id: jobId,
      score,
    });
    if (error?.code === "23505") {
      const previous = await existing();
      if (previous.error) throw previous.error;
      return previous.data
        ? reply(previous.data)
        : reply({ error: "This delivery already has a rating." }, 409);
    }
    if (error) throw error;
    return reply({ score }, 201);
  } catch (error) {
    console.error(
      "Rating request failed",
      error instanceof Error ? error.message : "database request",
    );
    return reply(
      { error: "Couldn’t verify or save the rating. Try again shortly." },
      503,
    );
  }
});
