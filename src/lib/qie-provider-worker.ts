import type { SupabaseClient } from "@supabase/supabase-js";
import {
  Contract,
  ContractFactory,
  getAddress,
  parseUnits,
  parseEther,
} from "ethers";
import { z } from "zod";
import { compileContracts } from "@/lib/compiler";
import type { Database } from "@/lib/database.types";
import type { SharedCase } from "@/lib/marketplace";
import {
  advancePilot,
  nativeOrderTerms,
  nativeContractName,
  type JobDelivery,
  type Pilot,
  type PilotConfig,
} from "@/lib/qie-pilot";
import { attestPilot, pilotDelivery, pilotVerifier } from "@/lib/qie-verifier";
import { CHECKOUT_PRICE, commitments, jobTaskSchema } from "@/lib/qie-spec";
import { runService } from "@/lib/service-worker";
import { serviceDelivery } from "@/lib/service-jobs";
import { deliverySchema } from "@/lib/schema";
import { QieWorkerRpc } from "./qie-worker-rpc";
import { qieConfig } from "./qie-checkout-config";
import type { Wallet } from "ethers";
import { testEscrowTerms } from "./custom-service";
import { saveNativeCheckpoint } from "./case-checkpoint";
import { isMainnetOrder } from "./qie-mainnet-checkout";
import { mainnetSettings } from "./qie-mainnet-server";
import { marketplaceQieNetwork } from "./qie-networks";

export const workerSteps = ["bond", "quote", "generate", "submit", "settle"];

type WorkerApi = Parameters<typeof advancePilot<JobDelivery>>[3];
export type OperatorRuntime = {
  checkpoint: (
    row: SharedCase,
    snapshot: Pilot<JobDelivery>,
  ) => Promise<SharedCase>;
  config: () => Promise<PilotConfig>;
  delivery: (
    caseId: string,
    task: z.infer<typeof jobTaskSchema>,
  ) => ReturnType<WorkerApi["deliver"]>;
  verify: (
    caseId: string,
    escrow: string,
    jobId: string,
    delivery: JobDelivery,
    task: z.infer<typeof jobTaskSchema>,
  ) => ReturnType<WorkerApi["verify"]>;
};

export function isWorkerCase(snapshot: Pilot<JobDelivery>) {
  if (snapshot.checkout === "native")
    return (
      ["generate", "submit", "recover"].includes(snapshot.step) ||
      (snapshot.step === "fund" && Boolean(snapshot.pending))
    );
  return (
    workerSteps.includes(snapshot.step) ||
    (Boolean(snapshot.pending) && ["fund", "assign"].includes(snapshot.step))
  );
}

export async function runProviderCase(
  db: SupabaseClient<Database>,
  id: string,
  provider: Wallet,
  providerUserId: string,
  runtime?: OperatorRuntime,
) {
  const lease = crypto.randomUUID();
  let leased = false;
  const rpc = new QieWorkerRpc(marketplaceQieNetwork);
  try {
    const acquired = await db.rpc("agentcourt_claim_case", {
      case_id: id,
      lease,
    });
    if (acquired.error || !acquired.data?.[0]) return;
    leased = true;
    let row = acquired.data[0] as unknown as SharedCase;
    const p = structuredClone(row.snapshot);
    if (
      row.provider_id !== providerUserId ||
      p.provider !== provider.address ||
      !isWorkerCase(p) ||
      !p.escrow
    )
      return;
    const task = jobTaskSchema.parse(p.task);
    const mainnet = isMainnetOrder(p);
    if (mainnet === marketplaceQieNetwork.testnet) return;
    const terms = testEscrowTerms(task);
    const save = async (next: Pilot<JobDelivery>) => {
      if (row.snapshot.checkout === "native") {
        row = runtime
          ? await runtime.checkpoint(row, next)
          : await saveNativeCheckpoint(db, row, provider.address, next);
        return;
      }
      const saved = await db
        .from("agentcourt_cases")
        .update({ snapshot: next, revision: row.revision + 1 })
        .eq("id", id)
        .eq("revision", row.revision)
        .eq("lease_id", lease)
        .select("*")
        .single();
      if (saved.error)
        throw new Error(
          "Case progress could not be saved. The worker will retry.",
        );
      row = saved.data as unknown as SharedCase;
    };
    const buyer = getAddress(p.buyer);
    const remote = await runtime?.config();
    const contracts = compileContracts();
    const verifier = remote
      ? undefined
      : mainnet
        ? mainnetSettings().verifier
        : await pilotVerifier();
    const verifierAddress = remote?.verifier ?? verifier?.address;
    if (
      p.verifier !== verifierAddress ||
      Number(await rpc.send("eth_chainId", [])) !==
        marketplaceQieNetwork.chainId
    )
      throw new Error(
        "The case verifier or network does not match this provider.",
      );
    const api = {
      allowProviderSettlement: true,
      deliver: async () => {
        if (runtime) return runtime.delivery(id, task);
        if ("kind" in task && task.kind === "custom")
          throw new Error(
            "Run the operator worker with a delivery module for custom services.",
          );
        if (!("kind" in task)) return pilotDelivery(false, task);
        const start = performance.now();
        const delivery = await runService(task);
        return {
          delivery,
          original: delivery,
          altered: false,
          execution: {
            model: "Deterministic service worker",
            durationMs: Math.round(performance.now() - start),
          },
        };
      },
      verify: (address, jobId, delivery) =>
        runtime
          ? runtime.verify(id, address, jobId, delivery, task)
          : attestPilot(verifier!, address, jobId, delivery, task),
    } satisfies Parameters<typeof advancePilot<JobDelivery>>[3];
    if (p.checkout === "native") {
      const config = remote ?? (await qieConfig());
      if (
        p.nativeVersion === 2
          ? p.escrow !== config.openCheckout
          : p.escrow !== config.checkout?.escrow ||
            config.checkout?.provider !== provider.address
      )
        return;
      if (mainnet) {
        if ("kind" in task && task.kind === "custom") return;
        const signer = provider.connect(rpc);
        for (let i = 0; i < 4 && isWorkerCase(p) && p.step !== "recover"; i++)
          await advancePilot(p, config, signer, api, save);
        return p.step;
      }
      const escrow = new Contract(
        p.escrow,
        config.contracts[nativeContractName(p)].abi,
        rpc,
      );
      if (p.pending) {
        const nativeTerms = nativeOrderTerms(task);
        const tx = await rpc.getTransaction(p.pending.hash);
        const args =
          tx &&
          escrow.interface.parseTransaction({ data: tx.data, value: tx.value });
        const funding = p.step === "fund";
        const expected = funding
          ? "fund"
          : p.step === "recover"
            ? "recover"
            : "deliver";
        if (
          !tx ||
          tx.to !== p.escrow ||
          (tx.from !== (funding ? buyer : provider.address) &&
            !(p.step === "recover" && tx.from === buyer)) ||
          args?.name !== expected ||
          args.args[0] !== p.cases[0].id ||
          (funding &&
            (args.args[1] !== commitments(task).specHash ||
              tx.value !==
                (p.nativeVersion === 2
                  ? nativeTerms.amount
                  : parseEther(CHECKOUT_PRICE)) ||
              (p.nativeVersion === 2 &&
                (args.args[2] !== provider.address ||
                  args.args[3] !== BigInt(nativeTerms.duration)))))
        )
          throw new Error("Waiting for the approved checkout transaction.");
      }
      if (p.step === "submit")
        z.union([deliverySchema, serviceDelivery]).parse(
          p.cases[0].output?.delivery,
        );
      for (let i = 0; i < 4 && isWorkerCase(p); i++)
        await advancePilot(p, config, provider.connect(rpc), api, save);
      return p.step;
    }
    if (!p.token) return;

    // Only interact with exact app deployments by the buyer recorded on-chain.
    async function confirmDeployment(
      name: "LocalDollar" | "AgentCourtEscrow",
      address: string,
      args: string[],
    ) {
      const label =
        name === "LocalDollar" ? "Deploy TEST token" : "Deploy escrow";
      const hash = p.receipts.find((r) => r.label === label)?.hash;
      if (!hash || !/^0x[0-9a-f]{64}$/i.test(hash))
        throw new Error(`Missing deployment receipt for ${name}.`);
      const artifact = contracts[name];
      const [tx, receipt, expected] = await Promise.all([
        rpc.getTransaction(hash),
        rpc.getTransactionReceipt(hash),
        new ContractFactory(
          artifact.abi,
          artifact.bytecode,
        ).getDeployTransaction(...args),
      ]);
      if (
        !tx ||
        tx.from !== buyer ||
        tx.to ||
        tx.data.toLowerCase() !== expected.data.toLowerCase() ||
        receipt?.status !== 1 ||
        receipt.contractAddress !== getAddress(address)
      )
        throw new Error(`Unrecognized testnet deployment for ${name}.`);
    }
    await Promise.all([
      confirmDeployment("LocalDollar", p.token, []),
      confirmDeployment("AgentCourtEscrow", p.escrow, [p.token, p.verifier]),
    ]);
    const escrow = new Contract(p.escrow, contracts.AgentCourtEscrow.abi, rpc);
    const c = p.cases[0];
    const state = await escrow.jobs(c.id);
    const buyerPending = p.step === "fund" || p.step === "assign";
    if (
      !buyerPending &&
      (state.buyer !== buyer ||
        state.specHash !== commitments(task).specHash ||
        state.budget !== terms.budget)
    )
      throw new Error(
        "Fund the approved testnet escrow before requesting the provider.",
      );
    const accepting = p.step === "bond" || p.step === "quote";
    if (
      !buyerPending &&
      !p.pending &&
      (accepting
        ? state.state !== 1n
        : !(
            [2n, 3n].includes(state.state) &&
            state.provider === provider.address &&
            state.price === terms.price
          ))
    )
      throw new Error("The on-chain case is not ready for this provider step.");
    if (p.pending) {
      const tx = await rpc.getTransaction(p.pending.hash);
      const method =
        p.step === "bond"
          ? "approve"
          : p.step === "submit"
            ? "submit"
            : p.step === "settle"
              ? "settle"
              : p.step;
      const iface =
        p.step === "bond"
          ? new Contract(p.token, contracts.LocalDollar.abi).interface
          : escrow.interface;
      const args =
        tx && iface.parseTransaction({ data: tx.data, value: tx.value });
      if (
        !tx ||
        tx.from !== (buyerPending ? buyer : provider.address) ||
        tx.to !== (p.step === "bond" ? p.token : p.escrow) ||
        args?.name !== method ||
        args.args[0] !== (p.step === "bond" ? p.escrow : c.id) ||
        (p.step === "fund" &&
          (args.args[1] !== commitments(task).specHash ||
            args.args[2] !== terms.budget)) ||
        (p.step === "assign" &&
          (args.args[1] !== provider.address ||
            args.args[2] !== terms.price ||
            args.args[3] !== parseUnits("1", 6) ||
            args.args[4] !== parseUnits("0.5", 6)))
      )
        throw new Error(
          "The pending transaction does not belong to the testnet provider.",
        );
    }
    if (p.step === "submit" || p.step === "settle")
      z.union([deliverySchema, serviceDelivery]).parse(c.output?.delivery);

    for (let i = 0; i < 4 && isWorkerCase(p); i++) {
      await advancePilot(
        p,
        { contracts, verifier: p.verifier },
        provider.connect(rpc),
        api,
        save,
      );
    }
    return p.step;
  } finally {
    rpc.destroy();
    if (leased) await db.rpc("agentcourt_release_case", { case_id: id, lease });
  }
}
