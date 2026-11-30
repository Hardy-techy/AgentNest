import {
  Contract,
  verifyTypedData,
  type AbstractSigner,
  type TransactionResponse,
} from "ethers";
import { VERDICT_TYPES } from "./escrow-types";
import { hashObject } from "./hash";
import {
  mainnetCheckout,
  marketplaceEscrowAbi,
  marketplaceEscrowInterface,
  marketplaceOrderId,
  marketplaceVerdictDomain,
} from "./qie-mainnet-checkout";
import { qieMainnet } from "./qie-networks";
import {
  checkReceipt,
  nativeOrderTerms,
  type JobDelivery,
  type Pilot,
  type PilotApi,
} from "./qie-pilot";
import { commitments, type JobTask } from "./qie-spec";
import { hasAutomaticMainnetSettlement } from "./custom-service";

export function mainnetAgreement(
  p: Pick<Pilot<JobDelivery>, "buyer" | "provider" | "task" | "cases">,
) {
  if (!p.task) throw new Error("The order is missing its agreed task.");
  const { duration, amount } = nativeOrderTerms(p.task);
  return {
    buyer: p.buyer,
    provider: p.provider,
    salt: p.cases[0].id,
    specHash: commitments(p.task).specHash,
    amount,
    duration,
    approvalRequired: needsBuyerApproval(p.task),
  };
}

export function needsBuyerApproval(task: JobTask | undefined) {
  return Boolean(
    task &&
    "kind" in task &&
    task.kind === "custom" &&
    !hasAutomaticMainnetSettlement(task),
  );
}

export function applyMainnetReceipt(
  order: Pilot<JobDelivery>,
  hash: string,
  block: number,
  state: number,
) {
  const step = order.step;
  const label =
    step === "fund"
      ? "Fund order"
      : step === "recover"
        ? "Refund expired order"
        : step === "settle"
          ? "Approve and settle"
          : state === 4
            ? "Deliver for buyer approval"
            : "Deliver and settle";
  order.receipts.push({
    label,
    hash,
    block,
    jobId: marketplaceOrderId(order.buyer, order.cases[0].id),
  });
  delete order.pending;
  order.step = step === "fund" ? "generate" : state === 4 ? "settle" : "done";
  if (order.step === "done") {
    order.cases[0].outcome =
      step === "recover"
        ? "Deadline recovery"
        : state === 2
          ? "Payment allocated"
          : "Refund allocated";
  }
}

export async function findMainnetReceipt(
  rpc: NonNullable<AbstractSigner["provider"]>,
  order: Pilot<JobDelivery>,
  action: string,
) {
  const jobId = marketplaceOrderId(order.buyer, order.cases[0].id);
  const last = await rpc.getBlockNumber();
  const name = action === "fund" ? "Funded" : "Finalized";
  const topics = marketplaceEscrowInterface.encodeFilterTopics(name, [jobId]);
  const logs = await rpc.getLogs({
    address: mainnetCheckout.escrow,
    topics,
    fromBlock: Math.max(order.receipts[0]?.block ?? 0, last - 4096, 0),
    toBlock: last,
  });
  for (const event of logs.toReversed()) {
    const tx = await rpc.getTransaction(event.transactionHash);
    if (!tx?.blockHash) continue;
    const call = marketplaceEscrowInterface.parseTransaction({
      data: tx.data,
      value: tx.value,
    });
    if (call?.name === action) return tx.hash;
  }
}

export async function advanceMainnetOrder<D extends JobDelivery>(
  p: Pilot<D>,
  signer: AbstractSigner,
  api: PilotApi<D>,
  save: (p: Pilot<D>) => void | Promise<void>,
) {
  const rpc = signer.provider!;
  const escrow = new Contract(
    mainnetCheckout.escrow,
    marketplaceEscrowAbi,
    signer,
  );
  const agreement = mainnetAgreement(p);
  const c = p.cases[0];
  const jobId = marketplaceOrderId(p.buyer, c.id);
  const step = p.step;
  const wallet = await signer.getAddress();
  const options = { chainId: qieMainnet.chainId };
  if (api.checkRecovery && !p.pending && step !== "recover") {
    if (wallet !== p.buyer || !["generate", "submit", "settle"].includes(step))
      throw new Error("Switch to the buyer wallet to check the deadline.");
    const [job, block] = await Promise.all([
      escrow.jobs(jobId),
      rpc.getBlock("latest"),
    ]);
    const recovered =
      job.state === 3n && (await findMainnetReceipt(rpc, p, "recover"));
    const deadline = job.state === 4n ? job.reviewDeadline : job.deadline;
    if (
      !recovered &&
      (!block ||
        ![1n, 4n].includes(job.state) ||
        BigInt(block.timestamp) < deadline)
    )
      throw new Error("This order is still within its deadline.");
    p.step = "recover";
    await save(p);
    return;
  }
  if (!p.pending) {
    const role =
      step === "generate" || step === "submit" ? p.provider : p.buyer;
    if (wallet !== role)
      throw new Error("Switch to the wallet assigned to this step.");
    let tx: TransactionResponse;
    switch (step) {
      case "fund":
        tx = await escrow.fund(
          c.id,
          agreement.specHash,
          p.provider,
          agreement.duration,
          agreement.approvalRequired ? 1 : 0,
          { ...options, value: agreement.amount },
        );
        break;
      case "generate":
        c.output = await api.deliver(false, p.task);
        p.step = "submit";
        await save(p);
        return;
      case "submit": {
        if (!c.output || agreement.approvalRequired)
          throw new Error("The delivery worker handles this order.");
        const proof = await api.verify(
          mainnetCheckout.escrow,
          jobId,
          c.output.delivery,
          p.task,
        );
        const v = proof.verdict;
        if (
          v.jobId !== jobId ||
          v.specHash !== agreement.specHash ||
          v.deliveryHash !== hashObject(c.output.delivery) ||
          v.reportHash !== proof.report.reportHash ||
          v.passed !== proof.report.passed ||
          verifyTypedData(
            marketplaceVerdictDomain(mainnetCheckout.escrow),
            VERDICT_TYPES,
            v,
            proof.signature,
          ) !== p.verifier
        )
          throw new Error(
            "The delivery proof does not match this Mainnet order.",
          );
        c.attestation = proof;
        await save(p);
        tx = await escrow.deliver(
          jobId,
          v.deliveryHash,
          v.reportHash,
          v.passed,
          v.expiresAt,
          proof.signature,
          options,
        );
        break;
      }
      case "settle":
        if (!c.output || !c.attestation || !agreement.approvalRequired)
          throw new Error("The agent has no result ready for approval.");
        tx = await escrow.accept(
          jobId,
          c.attestation.verdict.deliveryHash,
          options,
        );
        break;
      case "recover":
        if ((await escrow.jobs(jobId)).state === 3n) {
          const hash = await findMainnetReceipt(rpc, p, "recover");
          if (!hash)
            throw new Error(
              "The refund is confirmed but its receipt is still syncing.",
            );
          p.pending = { hash, recover: true };
          await save(p);
          return;
        }
        tx = await escrow.recover(jobId, options);
        break;
      default:
        throw new Error("This action is unavailable for the Mainnet order.");
    }
    p.pending = { hash: tx.hash, recover: step === "recover" };
    await save(p);
  }
  const receipt = await checkReceipt(rpc, p.pending.hash);
  if (!receipt) {
    const action =
      step === "settle" ? "accept" : step === "submit" ? "deliver" : step;
    const hash = await findMainnetReceipt(rpc, p, action);
    if (hash && hash !== p.pending.hash) {
      p.pending = { hash, recover: step === "recover" };
      await save(p);
      return;
    }
    throw new Error(
      "Still waiting for Mainnet confirmation. Check again shortly.",
    );
  }
  if (receipt.status !== 1) {
    delete p.pending;
    await save(p);
    throw new Error(
      "The Mainnet transaction reverted. Review before trying again.",
    );
  }
  const state =
    step === "fund"
      ? 1
      : Number(
          (await escrow.jobs(jobId, { blockTag: receipt.blockNumber })).state,
        );
  applyMainnetReceipt(p, receipt.hash, receipt.blockNumber, state);
  await save(p);
}
