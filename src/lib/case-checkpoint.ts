import {
  Contract,
  ZeroHash,
  verifyTypedData,
  type JsonRpcProvider,
} from "ethers";
import { z } from "zod";
import { compileCheckout, compileNativeOrders } from "./compiler";
import { VERDICT_TYPES } from "./escrow-types";
import { hashObject } from "./hash";
import type { Database, Json } from "./database.types";
import type { SharedCase } from "./marketplace";
import { PublicHttpError } from "./public-http-error";
import {
  nativeOrderTerms,
  type JobDelivery,
  type Pilot,
  type PilotConfig,
} from "./qie-pilot";
import {
  commitments,
  jobTaskSchema,
  pilotDomain,
  QIE_TESTNET,
} from "./qie-spec";
import { serviceDelivery } from "./service-jobs";
import { deliverySchema } from "./schema";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  applyMainnetReceipt,
  findMainnetReceipt,
  mainnetAgreement,
} from "./qie-mainnet-wallet";
import {
  isMainnetOrder,
  mainnetCheckout,
  marketplaceEscrowAbi,
  marketplaceOrderId,
  marketplaceVerdictDomain,
  verifyMainnetOrderReceipt,
} from "./qie-mainnet-checkout";
import { mainnetSettings, withMainnetCheckout } from "./qie-mainnet-server";

type Snapshot = Pilot<JobDelivery>;
const hash = z.string().regex(/^0x[0-9a-f]{64}$/i);
const outputSchema = z
  .object({
    delivery: z.union([deliverySchema, serviceDelivery]),
    original: z.union([deliverySchema, serviceDelivery]),
    altered: z.literal(false),
    execution: z
      .object({
        model: z.string().max(160),
        durationMs: z.number().finite().nonnegative(),
        inputTokens: z.number().int().nonnegative().optional(),
        totalTokens: z.number().int().nonnegative().optional(),
      })
      .strict(),
  })
  .strict();
const attestationSchema = z
  .object({
    signature: z.string().regex(/^0x[0-9a-f]{130}$/i),
    verdict: z
      .object({
        jobId: hash,
        specHash: hash,
        deliveryHash: hash,
        reportHash: hash,
        passed: z.boolean(),
        expiresAt: z.number().int().nonnegative(),
      })
      .strict(),
    report: z
      .object({
        version: z.string(),
        passed: z.boolean(),
        reportHash: hash,
        verifiedAt: z.string(),
        checks: z.array(
          z
            .object({
              id: z.string(),
              label: z.string(),
              passed: z.boolean(),
              detail: z.string(),
            })
            .strict(),
        ),
      })
      .strict(),
  })
  .strict();

const denied = () =>
  new PublicHttpError(
    "This checkpoint does not match the saved order and its QIE transaction.",
    409,
  );
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function nextNativeCheckpoint(
  current: Snapshot,
  proposed: Snapshot,
  action: (canonical: Snapshot) => void,
) {
  const expected = structuredClone(current);
  action(expected);
  if (hashObject(expected) !== hashObject(proposed)) throw denied();
  return expected;
}

export async function verifyNativeCheckpoint(
  current: Snapshot,
  proposed: Snapshot,
  wallet: string,
  rpc: Pick<
    JsonRpcProvider,
    | "provider"
    | "send"
    | "call"
    | "getTransaction"
    | "getTransactionReceipt"
    | "getBlock"
  >,
  {
    checkout,
    openCheckout: open,
    relayCheckout: relay,
  }: Pick<PilotConfig, "checkout" | "openCheckout" | "relayCheckout">,
) {
  if (
    current.checkout !== "native" ||
    !current.escrow ||
    !["fund", "generate", "submit", "recover"].includes(current.step)
  )
    throw denied();

  const step = current.step;
  const isRelay = Boolean(relay && same(relay.escrow, current.escrow));
  const registered =
    current.nativeVersion === 2
      ? isRelay || Boolean(open && same(open, current.escrow))
      : checkout &&
        same(checkout.escrow, current.escrow) &&
        same(checkout.provider, current.provider);
  if (!registered || Number(await rpc.send("eth_chainId", [])) !== QIE_TESTNET)
    throw denied();

  const buyer = same(wallet, current.buyer);
  const provider = same(wallet, current.provider);
  const task = jobTaskSchema.parse(current.task);
  const { amount, duration } = nativeOrderTerms(task);
  const { specHash, inputHash } = commitments(task);
  const escrow = new Contract(
    current.escrow,
    (current.nativeVersion === 2 ? compileNativeOrders() : compileCheckout())
      .abi,
    rpc,
  );
  const job = current.cases[0];
  const expectedMethod =
    step === "fund" ? "fund" : step === "recover" ? "recover" : "deliver";

  if (current.pending || proposed.pending) {
    if (
      step === "generate" ||
      (!current.pending &&
        (step === "fund"
          ? !buyer
          : step === "submit"
            ? !provider || isRelay
            : !buyer && !provider))
    )
      throw denied();
    const pending = z
      .object({ hash, recover: z.boolean() })
      .strict()
      .parse(current.pending ?? proposed.pending);
    if (pending.recover !== (step === "recover")) throw denied();
    const tx = await rpc.getTransaction(pending.hash);
    const call =
      tx &&
      escrow.interface.parseTransaction({ data: tx.data, value: tx.value });
    if (!tx)
      throw new PublicHttpError(
        "The transaction is still reaching QIE Testnet. Check again shortly.",
        503,
      );
    if (
      !tx.to ||
      !same(tx.to, current.escrow) ||
      call?.name !== expectedMethod ||
      call.args[0] !== job.id ||
      (step === "fund" &&
        (!same(tx.from, current.buyer) ||
          call.args[1] !== specHash ||
          tx.value !== amount ||
          (current.nativeVersion === 2 &&
            (!same(call.args[2], current.provider) ||
              call.args[3] !== BigInt(duration))))) ||
      (step === "submit" &&
        (!same(tx.from, current.provider) ||
          !job.attestation ||
          !job.output ||
          call.args[1] !== hashObject(job.output.delivery) ||
          call.args[2] !== job.attestation.verdict.reportHash ||
          call.args[3] !== job.attestation.verdict.passed ||
          call.args[4] !== BigInt(job.attestation.verdict.expiresAt) ||
          call.args[5] !== job.attestation.signature))
    )
      throw denied();

    if (!current.pending)
      return nextNativeCheckpoint(current, proposed, (next) => {
        next.pending = pending;
      });
    const receipt = await rpc.getTransactionReceipt(pending.hash);
    if (
      !receipt ||
      !tx.blockHash ||
      receipt.blockNumber !== tx.blockNumber ||
      receipt.blockHash !== tx.blockHash
    )
      throw denied();
    const block = await rpc.getBlock(receipt.blockNumber);
    if (!block?.hash || block.hash !== receipt.blockHash) throw denied();

    if (receipt.status === 0)
      return nextNativeCheckpoint(current, proposed, (next) => {
        delete next.pending;
      });

    const state = await escrow.jobs(job.id, { blockTag: receipt.blockNumber });
    const verifier = await escrow.verifier({ blockTag: receipt.blockNumber });
    if (
      receipt.status !== 1 ||
      !same(state.buyer, current.buyer) ||
      !same(verifier, current.verifier) ||
      state.specHash !== specHash ||
      (step === "fund" &&
        state.deadline !==
          BigInt(
            block.timestamp + (current.nativeVersion === 2 ? duration : 3600),
          )) ||
      (current.nativeVersion === 2 &&
        (!same(state.provider, current.provider) || state.amount !== amount))
    )
      throw denied();
    const label =
      step === "fund"
        ? "Fund order"
        : step === "recover"
          ? "Refund expired order"
          : "Deliver and settle";
    const event = receipt.logs
      .filter((log) => same(log.address, current.escrow!))
      .map((log) => escrow.interface.parseLog(log))
      .find(
        (log) =>
          log?.name === (step === "fund" ? "Funded" : "Finalized") &&
          log.args[0] === job.id,
      );
    if (
      !event ||
      (step === "recover" &&
        (state.state !== 3n ||
          BigInt(block.timestamp) < state.deadline ||
          event.args[1] !== 3n ||
          event.args[2] !== ZeroHash ||
          event.args[3] !== ZeroHash)) ||
      (step === "submit" &&
        (event.args[1] !== (call.args[3] ? 2n : 3n) ||
          event.args[2] !== call.args[1] ||
          event.args[3] !== call.args[2]))
    )
      throw denied();
    return nextNativeCheckpoint(current, proposed, (next) => {
      delete next.pending;
      next.receipts.push({
        label,
        hash: receipt.hash,
        block: receipt.blockNumber,
        jobId: job.id,
      });
      next.step = step === "fund" ? "generate" : "done";
      if (step !== "fund")
        next.cases[0].outcome =
          step === "recover"
            ? "Deadline recovery"
            : event.args[1] === 2n
              ? "Payment allocated"
              : "Refund allocated";
    });
  }

  const block = await rpc.getBlock("latest");
  if (!block) throw denied();
  const overrides = { blockTag: block.number };
  const [state, verifier] = await Promise.all([
    escrow.jobs(job.id, overrides),
    escrow.verifier(overrides),
  ]);
  if (
    state.state !== 1n ||
    !same(state.buyer, current.buyer) ||
    !same(verifier, current.verifier) ||
    state.specHash !== specHash ||
    (current.nativeVersion === 2 &&
      (!same(state.provider, current.provider) || state.amount !== amount))
  )
    throw denied();
  const expired = BigInt(block.timestamp) >= state.deadline;
  if (
    expired &&
    (buyer || provider) &&
    (step === "generate" || step === "submit")
  )
    return nextNativeCheckpoint(current, proposed, (next) => {
      next.step = "recover";
    });
  if (expired || !provider || isRelay) throw denied();

  if (step === "generate") {
    const output = outputSchema.parse(proposed.cases?.[0]?.output);
    if (hashObject(output.delivery) !== hashObject(output.original))
      throw denied();
    return nextNativeCheckpoint(current, proposed, (next) => {
      next.cases[0].output = output;
      next.step = "submit";
    });
  }
  if (step === "submit" && job.output) {
    const proof = attestationSchema.parse(proposed.cases?.[0]?.attestation);
    const verdict = proof.verdict;
    const { version, passed, checks } = proof.report;
    const reportHash = hashObject({
      version,
      passed,
      checks,
      inputHash,
      specHash,
      deliveryHash: verdict.deliveryHash,
    });
    if (
      verdict.jobId !== job.id ||
      verdict.specHash !== specHash ||
      verdict.deliveryHash !== hashObject(job.output.delivery) ||
      verdict.reportHash !== proof.report.reportHash ||
      verdict.reportHash !== reportHash ||
      verdict.passed !== passed ||
      !same(
        verifyTypedData(
          pilotDomain(current.escrow),
          VERDICT_TYPES,
          verdict,
          proof.signature,
        ),
        current.verifier,
      )
    )
      throw denied();
    return nextNativeCheckpoint(current, proposed, (next) => {
      next.cases[0].attestation = proof;
    });
  }
  throw denied();
}

async function verifyMarketplaceCheckpoint(
  current: Snapshot,
  proposed: Snapshot,
  wallet: string,
) {
  if (!isMainnetOrder(current) || current.verifier !== mainnetCheckout.verifier)
    throw denied();
  const buyer = same(wallet, current.buyer);
  const provider = same(wallet, current.provider);
  if (!buyer && !provider) throw denied();
  const step = current.step;
  const agreement = mainnetAgreement(current);
  const c = current.cases[0];
  const jobId = marketplaceOrderId(current.buyer, c.id);
  const pending = proposed.pending ?? current.pending;
  return withMainnetCheckout(async (rpc, witness) => {
    const escrow = new Contract(
      mainnetCheckout.escrow,
      marketplaceEscrowAbi,
      rpc,
    );
    if (pending) {
      if (
        (!current.pending &&
          (step === "submit"
            ? !provider || agreement.approvalRequired
            : !buyer)) ||
        !["fund", "submit", "settle", "recover"].includes(step) ||
        pending.recover !== (step === "recover") ||
        !hash.safeParse(pending.hash).success
      )
        throw denied();
      if (current.pending?.hash !== pending.hash) {
        const tx = await rpc.getTransaction(pending.hash);
        const method =
          step === "submit" ? "deliver" : step === "settle" ? "accept" : step;
        const decoded =
          tx &&
          escrow.interface.parseTransaction({ data: tx.data, value: tx.value });
        if (
          !tx ||
          tx.to !== mainnetCheckout.escrow ||
          (step === "recover"
            ? !same(wallet, tx.from) && !tx.blockHash
            : !same(
                step === "submit" ? current.provider : current.buyer,
                tx.from,
              )) ||
          decoded?.name !== method ||
          decoded.args[0] !== (step === "fund" ? c.id : jobId) ||
          (current.pending && !tx.blockHash)
        )
          throw denied();
        return nextNativeCheckpoint(current, proposed, (next) => {
          next.pending = { hash: pending.hash, recover: step === "recover" };
        });
      }
      const receipt = await rpc.getTransactionReceipt(pending.hash);
      if (receipt?.status === 0) {
        const observed = await witness.getTransactionReceipt(pending.hash);
        if (observed?.status !== 0 || observed.blockHash !== receipt.blockHash)
          throw denied();
        return nextNativeCheckpoint(current, proposed, (next) => {
          delete next.pending;
        });
      }
      const v = c.attestation?.verdict;
      const reviewed = current.receipts.some(
        (entry) => entry.label === "Deliver for buyer approval",
      );
      if ((step === "submit" || step === "settle") && !v) throw denied();
      const action =
        step === "fund"
          ? { type: "fund" as const }
          : step === "recover"
            ? {
                type: "recover" as const,
                deliveryHash: reviewed ? v?.deliveryHash : undefined,
                reportHash: reviewed ? v?.reportHash : undefined,
              }
            : step === "settle"
              ? {
                  type: "accept" as const,
                  deliveryHash: v!.deliveryHash,
                  reportHash: v!.reportHash,
                }
              : {
                  type: "deliver" as const,
                  deliveryHash: v!.deliveryHash,
                  reportHash: v!.reportHash,
                  passed: v!.passed,
                };
      const verified = await verifyMainnetOrderReceipt(
        rpc,
        witness,
        agreement,
        action,
        pending.hash,
      );
      return nextNativeCheckpoint(current, proposed, (next) => {
        applyMainnetReceipt(
          next,
          verified.hash,
          verified.block,
          verified.state,
        );
      });
    }
    const block = await rpc.getBlock("latest");
    if (!block) throw denied();
    const chain = await escrow.jobs(jobId, { blockTag: block.number });
    if (
      !same(chain.buyer, current.buyer) ||
      !same(chain.provider, current.provider) ||
      chain.specHash !== agreement.specHash ||
      chain.amount !== agreement.amount ||
      chain.settlement !== (agreement.approvalRequired ? 1n : 0n)
    )
      throw denied();
    const deadline = chain.state === 4n ? chain.reviewDeadline : chain.deadline;
    const expired = BigInt(block.timestamp) >= deadline;
    if (
      buyer &&
      proposed.step === "recover" &&
      ["generate", "submit", "settle"].includes(step)
    ) {
      const recovered =
        chain.state === 3n &&
        (await findMainnetReceipt(rpc, current, "recover"));
      if (recovered || (expired && [1n, 4n].includes(chain.state)))
        return nextNativeCheckpoint(current, proposed, (next) => {
          next.step = "recover";
        });
      throw denied();
    }
    if (
      !provider ||
      expired ||
      chain.state !== 1n ||
      agreement.approvalRequired ||
      !current.task
    )
      throw denied();
    if (step === "generate") {
      const output = outputSchema.parse(proposed.cases?.[0]?.output);
      if (hashObject(output.delivery) !== hashObject(output.original))
        throw denied();
      return nextNativeCheckpoint(current, proposed, (next) => {
        next.cases[0].output = output;
        next.step = "submit";
      });
    }
    if (step !== "submit" || !c.output) throw denied();
    const proof = attestationSchema.parse(proposed.cases?.[0]?.attestation);
    const { verdict, report } = proof;
    const { specHash, inputHash } = commitments(current.task);
    const reportHash = hashObject({
      version: report.version,
      passed: report.passed,
      checks: report.checks,
      inputHash,
      specHash,
      deliveryHash: verdict.deliveryHash,
    });
    if (
      verdict.jobId !== jobId ||
      verdict.specHash !== specHash ||
      verdict.deliveryHash !== hashObject(c.output.delivery) ||
      verdict.reportHash !== reportHash ||
      verdict.reportHash !== report.reportHash ||
      verdict.passed !== report.passed ||
      verifyTypedData(
        marketplaceVerdictDomain(mainnetCheckout.escrow),
        VERDICT_TYPES,
        verdict,
        proof.signature,
      ) !== mainnetCheckout.verifier
    )
      throw denied();
    return nextNativeCheckpoint(current, proposed, (next) => {
      next.cases[0].attestation = proof;
    });
  });
}

export async function saveNativeCheckpoint(
  db: SupabaseClient<Database>,
  row: SharedCase,
  wallet: string,
  proposed: Snapshot,
) {
  if (!isMainnetOrder(row.snapshot)) throw denied();
  const credential = mainnetSettings().checkpointCredential;
  if (!credential || !row.lease_id)
    throw new PublicHttpError(
      "Verified case saving is temporarily unavailable.",
      503,
    );
  const next = await verifyMarketplaceCheckpoint(
    row.snapshot,
    proposed,
    wallet,
  );
  const { data, error } = await db.rpc("agentcourt_commit_checkpoint", {
    case_id: row.id,
    expected_revision: row.revision,
    lease: row.lease_id,
    checkpoint: next as unknown as Json,
    server_credential: credential,
  });
  if (error || !data?.[0]) throw denied();
  return data[0] as unknown as SharedCase;
}
