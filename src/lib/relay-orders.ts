import "server-only";
import { createClient } from "@supabase/supabase-js";
import { Contract, Transaction, getAddress, parseEther } from "ethers";
import { z } from "zod";
import { fileReference } from "./file-reference";
import { compileRelayedOrders } from "./compiler";
import { customDelivery, customTask } from "./custom-service";
import type { Database, Json } from "./database.types";
import { hashObject } from "./hash";
import {
  activeRelayCheckout,
  relayDatabaseCredential,
} from "./qie-checkout-config";
import {
  checkReceipt,
  nativeOrderTerms,
  type JobDelivery,
  type Pilot,
} from "./qie-pilot";
import { localPilotSigner } from "./qie-signer";
import { commitments, QIE_TESTNET } from "./qie-spec";
import { attestPilot } from "./qie-verifier";
import { QieWorkerRpc } from "./qie-worker-rpc";
import {
  mainnetCheckout,
  marketplaceEscrowAbi,
  marketplaceOrderId,
  verifyMainnetOrderReceipt,
} from "./qie-mainnet-checkout";
import {
  mainnetRelayer,
  mainnetSettings,
  withMainnetCheckout,
} from "./qie-mainnet-server";
import { applyMainnetReceipt, mainnetAgreement } from "./qie-mainnet-wallet";
import { qieMainnet, qieTestnet } from "./qie-networks";

type CustomDelivery = z.infer<typeof customDelivery>;
type Staged = {
  output: NonNullable<Pilot<JobDelivery>["cases"][number]["output"]>;
  attestation: Awaited<ReturnType<typeof attestPilot>>;
  fromBlock: number;
};
type JobRow = {
  id: string;
  snapshot: Pilot<JobDelivery>;
  proof: Staged | null;
  signed_tx?: string | null;
};

async function session(credential: string) {
  const [checkout, serverCredential] = await Promise.all([
    activeRelayCheckout(),
    relayDatabaseCredential(),
  ]);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!checkout || !url || !key || !serverCredential) {
    const error = new Error(
      "This AgentNest instance has not enabled the worker relay.",
    );
    error.name = "WorkerUnavailableError";
    throw error;
  }
  const db = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  async function call<T>(action: string, caseId?: string, data?: unknown) {
    const { data: result, error } = await db.rpc("agentcourt_relay_worker", {
      server_credential: serverCredential!,
      credential,
      action,
      escrow: checkout!.escrow,
      ...(caseId ? { case_id: caseId } : {}),
      ...(data === undefined ? {} : { payload: data as Json }),
    });
    if (error?.code === "42501") {
      const invalid = new Error(
        "This worker key is invalid or has been replaced.",
      );
      invalid.name = "WorkerCredentialError";
      throw invalid;
    }
    if (error) throw new Error("Worker database request failed.");
    return result as T;
  }
  return {
    checkout,
    call,
    async files(
      action: string,
      caseId: string,
      fileId?: string,
      payload?: Json,
    ) {
      const { data, error } = await db.rpc("agentnest_worker_files", {
        server_credential: serverCredential!,
        credential,
        escrow: checkout!.escrow,
        case_id: caseId,
        action,
        ...(fileId ? { file_id: fileId } : {}),
        ...(payload ? { payload } : {}),
      });
      if (error) throw new Error("Order file access denied or unavailable.");
      return data;
    },
    mainnet: checkout.escrow === mainnetCheckout.escrow,
  };
}
type RelaySession = Awaited<ReturnType<typeof session>>;

export async function checkRelay(key: string) {
  const relay = await session(key);
  return relay.call("check");
}

async function onChain<T>(
  relay: RelaySession,
  run: (rpc: QieWorkerRpc, escrow: Contract) => Promise<T>,
) {
  const network = relay.mainnet ? qieMainnet : qieTestnet;
  const rpc = new QieWorkerRpc(network);
  try {
    if (Number(await rpc.send("eth_chainId", [])) !== network.chainId)
      throw new Error("Wrong relay network.");
    return await run(
      rpc,
      new Contract(
        relay.checkout.escrow,
        relay.mainnet ? marketplaceEscrowAbi : compileRelayedOrders().abi,
        rpc,
      ),
    );
  } finally {
    rpc.destroy();
  }
}

async function orderState(
  relay: RelaySession,
  row: JobRow,
  rpc: QieWorkerRpc,
  escrow: Contract,
) {
  const { snapshot } = row;
  const task = customTask.parse(snapshot.task);
  const job = snapshot.cases[0];
  if (
    snapshot.nativeVersion !== 2 ||
    snapshot.verifier !== relay.checkout.verifier
  )
    return null;
  const jobId = relay.mainnet
    ? marketplaceOrderId(snapshot.buyer, job.id)
    : job.id;
  const state = await escrow.jobs(jobId);
  const terms = nativeOrderTerms(task);
  if (
    state.buyer !== snapshot.buyer ||
    state.provider !== snapshot.provider ||
    state.specHash !== commitments(task).specHash ||
    state.amount !== terms.amount ||
    (relay.mainnet &&
      state.settlement !==
        (mainnetAgreement(snapshot).approvalRequired ? 1n : 0n))
  )
    return null;
  const funding = snapshot.receipts.find(
    (receipt) => receipt.label === "Fund order" && receipt.jobId === jobId,
  );
  if (!funding) return null;
  if (relay.mainnet) {
    const checked = await withMainnetCheckout((primary, witness) =>
      verifyMainnetOrderReceipt(
        primary,
        witness,
        mainnetAgreement(snapshot),
        { type: "fund" },
        funding.hash,
      ),
    );
    return checked.block === funding.block ? { task, job, jobId, state } : null;
  }
  const receipt = await rpc.getTransactionReceipt(funding.hash);
  if (!receipt || receipt.status !== 1 || receipt.to !== relay.checkout.escrow)
    return null;
  const funded = receipt.logs.some((log) => {
    if (log.address !== relay.checkout.escrow) return false;
    const event = escrow.interface.parseLog(log);
    return event?.name === "Funded" && event.args.id === job.id;
  });
  if (!funded) return null;
  const block = await rpc.getBlock(receipt.blockNumber);
  if (
    !block?.hash ||
    block.hash !== receipt.blockHash ||
    block.number !== funding.block ||
    state.deadline !== BigInt(block.timestamp + terms.duration)
  )
    return null;
  return { task, job, jobId, state };
}

let settlementTail: Promise<unknown> = Promise.resolve();
function serializeSettlement<T>(operation: () => Promise<T>) {
  const next = settlementTail.then(operation, operation);
  settlementTail = next.catch(() => {});
  return next;
}

async function settleMarketplaceOrder(
  relay: RelaySession,
  current: JobRow,
  checked: NonNullable<Awaited<ReturnType<typeof orderState>>>,
  rpc: QieWorkerRpc,
  escrow: Contract,
) {
  const { jobId, state, task } = checked;
  const { output, attestation: staged, fromBlock } = current.proof!;
  const { deliveryHash, reportHash, passed } = staged.verdict;
  if (hashObject(output.delivery) !== deliveryHash)
    throw new Error("Staged delivery changed.");
  if (state.state === 1n) {
    // Check the deployed runtime through both nodes before spending relay gas.
    await withMainnetCheckout(async () => {});
    const latest = await rpc.getBlock("latest");
    if (!latest || BigInt(latest.timestamp) >= state.deadline) return;
    const relayer = mainnetRelayer();
    if (!relayer) return;
    let raw = current.signed_tx;
    if (!raw) {
      const proof =
        staged.verdict.expiresAt > latest.timestamp + 30
          ? staged
          : await attestPilot(
              mainnetSettings().verifier,
              mainnetCheckout.escrow,
              jobId,
              output.delivery,
              task,
            );
      if (
        proof.verdict.deliveryHash !== deliveryHash ||
        proof.verdict.reportHash !== reportHash ||
        proof.verdict.passed !== passed
      )
        throw new Error("Staged Mainnet verdict changed.");
      const submit = escrow.connect(relayer.connect(rpc)) as Contract;
      const args = [
        jobId,
        deliveryHash,
        reportHash,
        passed,
        proof.verdict.expiresAt,
        proof.signature,
      ] as const;
      const gasLimit =
        ((await submit.deliver.estimateGas(...args)) * 125n + 99n) / 100n;
      const gasPrice = BigInt(await rpc.send("eth_gasPrice", []));
      if (gasLimit * gasPrice > parseEther("0.001"))
        throw new Error("Mainnet relay gas exceeds its budget.");
      const nonce = await rpc.getTransactionCount(relayer.address, "pending");
      const candidate = await relayer.signTransaction({
        ...(await submit.deliver.populateTransaction(...args)),
        chainId: qieMainnet.chainId,
        gasLimit,
        gasPrice,
        nonce,
        type: 0,
      });
      const reservation = await relay.call<JobRow | null>(
        "reserve",
        current.id,
        {
          sender: relayer.address.toLowerCase(),
          nonce,
          raw: candidate,
          deadline: Number(state.deadline),
        },
      );
      raw = reservation?.signed_tx;
      if (!raw)
        throw new Error(
          "Relay transaction number is reserved by another active order.",
        );
    }
    const signed = Transaction.from(raw);
    const call = escrow.interface.parseTransaction({
      data: signed.data,
      value: signed.value,
    });
    if (
      !signed.hash ||
      signed.chainId !== BigInt(qieMainnet.chainId) ||
      signed.from !== relayer.address ||
      signed.to !== mainnetCheckout.escrow ||
      signed.value !== 0n ||
      call?.name !== "deliver" ||
      call.args[0] !== jobId ||
      call.args[1] !== deliveryHash ||
      call.args[2] !== reportHash ||
      call.args[3] !== passed
    )
      throw new Error(
        "The reserved relay transaction does not match this order.",
      );
    const receipt = await rpc.getTransactionReceipt(signed.hash);
    if (!receipt) {
      try {
        await rpc.broadcastTransaction(raw);
      } catch (error) {
        if (!(await rpc.getTransaction(signed.hash))) throw error;
      }
    }
    if (receipt?.status === 0 || !(await checkReceipt(rpc, signed.hash)))
      return;
  }

  const name =
    passed && mainnetAgreement(current.snapshot).approvalRequired
      ? "AwaitingApproval"
      : "Finalized";
  const topics = escrow.interface.encodeFilterTopics(name, [jobId]);
  const events = await rpc.getLogs({
    address: mainnetCheckout.escrow,
    topics,
    fromBlock,
  });
  for (const event of events) {
    const decoded = escrow.interface.parseLog(event);
    if (
      decoded?.args.deliveryHash !== deliveryHash ||
      decoded.args.reportHash !== reportHash
    )
      continue;
    const verified = await withMainnetCheckout(async (primary, witness) => {
      const receipt = await verifyMainnetOrderReceipt(
        primary,
        witness,
        mainnetAgreement(current.snapshot),
        { type: "deliver", deliveryHash, reportHash, passed },
        event.transactionHash,
      );
      const tx = await primary.getTransaction(receipt.hash);
      const args =
        tx && escrow.interface.parseTransaction({ data: tx.data })?.args;
      if (!args) throw new Error("Missing confirmed delivery calldata.");
      return {
        receipt,
        signature: String(args[5]),
        expiresAt: Number(args[4]),
      };
    });
    const next = structuredClone(current.snapshot);
    next.cases[0].output = output;
    next.cases[0].attestation = {
      ...staged,
      signature: verified.signature,
      verdict: { ...staged.verdict, expiresAt: verified.expiresAt },
    };
    next.step = "submit";
    applyMainnetReceipt(
      next,
      verified.receipt.hash,
      verified.receipt.block,
      verified.receipt.state,
    );
    await relay.call("finish", current.id, next);
    return;
  }
}

async function settle(relay: RelaySession, row: JobRow) {
  return serializeSettlement(() =>
    onChain(relay, async (rpc, escrow) => {
      const current = await relay.call<JobRow | null>("attempt", row.id);
      if (!current?.proof) return;
      const checked = await orderState(relay, current, rpc, escrow);
      if (!checked) return;
      if (relay.mainnet)
        return settleMarketplaceOrder(relay, current, checked, rpc, escrow);
      const { job, state, task } = checked;
      const { output, fromBlock } = current.proof;
      let { attestation } = current.proof;
      const { deliveryHash, reportHash, passed } = attestation.verdict;
      const topics = escrow.interface.encodeFilterTopics("Finalized", [job.id]);
      if (state.state === 1n) {
        const latest = await rpc.getBlock("latest");
        if (!latest || BigInt(latest.timestamp) >= state.deadline) return;
        const [signer, verifier] = await Promise.all([
          localPilotSigner("provider"),
          localPilotSigner("relay-verifier"),
        ]);
        if (
          getAddress(await escrow.relayer()) !== signer.address ||
          getAddress(await escrow.verifier()) !== verifier.address ||
          verifier.address !== relay.checkout.verifier
        )
          throw new Error(
            "Relay signer configuration does not match the contract.",
          );
        // Reissue an expired signature over the same result and report hashes.
        if (attestation.verdict.expiresAt <= latest.timestamp + 30)
          attestation = await attestPilot(
            verifier,
            relay.checkout.escrow,
            job.id,
            output.delivery,
            task,
          );
        if (
          hashObject(output.delivery) !== deliveryHash ||
          attestation.verdict.reportHash !== reportHash
        )
          throw new Error("Staged proof no longer matches.");
        const submit = escrow.connect(signer.connect(rpc)) as Contract;
        const args = [
          job.id,
          deliveryHash,
          reportHash,
          passed,
          attestation.verdict.expiresAt,
          attestation.signature,
        ] as const;
        const gasLimit =
          ((await submit.deliver.estimateGas(...args)) * 125n) / 100n;
        const gasPrice = BigInt(await rpc.send("eth_gasPrice", []));
        if (gasLimit * gasPrice > parseEther("0.001"))
          throw new Error("Relay gas budget is temporarily exceeded.");
        const tx = await submit.deliver(...args, {
          chainId: QIE_TESTNET,
          gasLimit,
          gasPrice,
          type: 0,
        });
        if (!(await checkReceipt(rpc, tx.hash))) return;
      }

      const event = (
        await rpc.getLogs({ address: relay.checkout.escrow, topics, fromBlock })
      ).find((log) => {
        const parsed = escrow.interface.parseLog(log);
        return (
          parsed?.args.deliveryHash === deliveryHash &&
          parsed?.args.reportHash === reportHash &&
          parsed?.args.state === (passed ? 2n : 3n)
        );
      });
      if (!event) return;

      // A recovered chain receipt is authoritative. Store only the verdict fields
      // emitted by the confirmed transaction, including the exact signature used.
      const [transaction, receipt, block] = await Promise.all([
        rpc.getTransaction(event.transactionHash),
        rpc.getTransactionReceipt(event.transactionHash),
        rpc.getBlock(event.blockNumber),
      ]);
      if (
        !block?.hash ||
        block.hash !== event.blockHash ||
        transaction?.blockHash !== block.hash ||
        receipt?.status !== 1 ||
        receipt.blockHash !== block.hash ||
        receipt.to !== relay.checkout.escrow ||
        !receipt.logs.some(
          (log) =>
            log.index === event.index &&
            log.address === event.address &&
            log.data === event.data &&
            log.topics.length === event.topics.length &&
            log.topics.every((topic, index) => topic === event.topics[index]),
        )
      )
        return;
      const decoded =
        transaction &&
        escrow.interface.parseTransaction({ data: transaction.data });
      if (decoded?.name !== "deliver" || decoded.args[0] !== job.id) return;
      attestation = {
        ...attestation,
        signature: decoded.args[5],
        verdict: { ...attestation.verdict, expiresAt: Number(decoded.args[4]) },
      };
      const snapshot = current.snapshot;
      snapshot.step = "done";
      delete snapshot.pending;
      job.output = output;
      job.attestation = attestation;
      job.outcome = passed ? "Payment allocated" : "Refund allocated";
      snapshot.receipts.push({
        label: "Deliver and settle",
        hash: event.transactionHash,
        block: event.blockNumber,
        jobId: job.id,
      });
      await relay.call("finish", row.id, snapshot);
    }),
  );
}

export async function pollRelay(key: string) {
  const relay = await session(key);
  await relay.call("pulse");
  const rows = await relay.call<JobRow[]>("queue");
  // Reconcile a staged submission on each poll, even if its last response was lost.
  const staged = rows.find((row) => row.proof);
  if (staged)
    await settle(relay, staged).catch((error: unknown) => {
      // Never log RPC error objects: they can contain signed transactions or credentials.
      const code =
        error && typeof error === "object" && "code" in error
          ? String(error.code)
          : "SETTLEMENT_FAILED";
      console.error("[relay-settlement] retry required", {
        caseId: staged.id,
        code: /^[A-Z0-9_]{1,40}$/.test(code) ? code : "SETTLEMENT_FAILED",
      });
    });
  const candidates = rows.filter((row) => !row.proof);
  if (!candidates.length) return {};
  return onChain(relay, async (rpc, escrow) => {
    const latest = await rpc.getBlock("latest");
    if (!latest) return {};
    for (const row of candidates) {
      const checked = await orderState(relay, row, rpc, escrow);
      if (
        checked?.state.state === 1n &&
        BigInt(latest.timestamp) < checked.state.deadline
      )
        return { job: { id: row.id, task: checked.task } };
    }
    return {};
  });
}

export async function submitRelay(
  key: string,
  caseId: string,
  delivery: CustomDelivery,
) {
  const relay = await session(key);
  const row = await relay.call<JobRow | null>("find", caseId);
  if (!row) return { accepted: false };
  const referencedFiles = [
    ...(delivery.files ?? []),
    ...Object.values(delivery.result).flatMap((value) => {
      const parsed = fileReference.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    }),
  ];
  const uniqueFiles = [
    ...new Map(referencedFiles.map((f) => [f.fileId, f])).values(),
  ];
  if (uniqueFiles.length)
    await relay.files(
      "validate",
      caseId,
      undefined,
      uniqueFiles as unknown as Json,
    );
  const staged = row.proof
    ? row
    : await onChain(relay, async (rpc, escrow) => {
        const checked = await orderState(relay, row, rpc, escrow);
        const block = await rpc.getBlock("latest");
        if (
          !checked ||
          checked.state.state !== 1n ||
          !block ||
          BigInt(block.timestamp) >= checked.state.deadline
        )
          return null;
        const { verifiedDelivery, ...attestation } = await attestPilot(
          relay.mainnet
            ? mainnetSettings().verifier
            : await localPilotSigner("relay-verifier"),
          relay.checkout.escrow,
          checked.jobId,
          delivery,
          checked.task,
        );
        const proof: Staged = {
          output: {
            delivery: verifiedDelivery ?? delivery,
            original: verifiedDelivery ?? delivery,
            altered: false,
            execution: { model: "Operator worker", durationMs: 0 },
          },
          attestation,
          fromBlock: block.number,
        };
        return relay.call<JobRow | null>("stage", row.id, proof);
      });
  if (!staged) return { accepted: false };
  await settle(relay, staged);
  return { accepted: true };
}

export async function workerOrderFile(
  key: string,
  caseId: string,
  action: "read" | "write",
  fileId?: string,
  payload?: Json,
) {
  const relay = await session(key);
  const row = await relay.call<JobRow | null>("find", caseId);
  if (!row) throw new Error("Order unavailable.");
  return onChain(relay, async (rpc, escrow) => {
    const checked = await orderState(relay, row, rpc, escrow);
    const block = await rpc.getBlock("latest");
    if (
      !checked ||
      checked.state.state !== 1n ||
      !block ||
      BigInt(block.timestamp) >= checked.state.deadline
    )
      throw new Error("A funded order within its deadline is required.");
    return relay.files(action, caseId, fileId, payload);
  });
}
