import {
  Contract,
  ContractFactory,
  ZeroAddress,
  getAddress,
  parseUnits,
  parseEther,
  verifyTypedData,
  type AbstractSigner,
  type TransactionResponse,
  type InterfaceAbi,
} from "ethers";
import { QUOTE_TYPES, VERDICT_TYPES } from "./escrow-types";
import { hashObject, hashText } from "./hash";
import {
  pilotDomain,
  commitments,
  type JobTask,
  QIE_TESTNET,
  CHECKOUT_PRICE,
} from "./qie-spec";
import { testEscrowTerms } from "./custom-service";
import { advanceMainnetOrder } from "./qie-mainnet-wallet";
import { isMainnetOrder, mainnetCheckout } from "./qie-mainnet-checkout";
import { qieMainnet } from "./qie-networks";
import type { Delivery, Job, Report } from "./schema";
import type { ServiceDelivery } from "./service-jobs";

export type PilotConfig = {
  contracts: Record<string, { abi: InterfaceAbi; bytecode: string }>;
  verifier: string;
  checkout?: { escrow: string; provider: string };
  openCheckout?: string;
  relayCheckout?: { escrow: string; verifier: string };
  relayEnabled?: boolean;
};
export function nativeOrderTerms(task?: JobTask) {
  const definition =
    task && "kind" in task && task.kind === "custom"
      ? task.definition
      : undefined;
  const priceQie = definition?.priceQie ?? CHECKOUT_PRICE;
  return {
    priceQie,
    amount: parseEther(priceQie),
    duration: (definition?.deliveryMinutes ?? 60) * 60,
  };
}
export function nativeContractName(p: Pick<Pilot, "nativeVersion" | "escrow">) {
  if (isMainnetOrder(p)) return "AgentNestMarketplaceEscrow";
  return p.nativeVersion === 2
    ? "AgentCourtNativeOrders"
    : "AgentCourtCheckout";
}
export type JobDelivery = Delivery | ServiceDelivery;
type Output<D extends JobDelivery> = {
  delivery: D;
  original: D;
  execution: NonNullable<Job["execution"]>;
  altered: boolean;
};
type Attestation = {
  signature: string;
  report: Report;
  verdict: {
    jobId: string;
    specHash: string;
    deliveryHash: string;
    reportHash: string;
    passed: boolean;
    expiresAt: number;
  };
};
type Quote = {
  deliveryDeadline: number;
  verificationDeadline: number;
  expiresAt: number;
  signature: string;
};
type Case<D extends JobDelivery = Delivery> = {
  id: string;
  altered: boolean;
  quote?: Quote;
  output?: Output<D>;
  attestation?: Attestation;
  outcome?: "Payment allocated" | "Refund allocated" | "Deadline recovery";
};
const steps = {
  token: ["buyer", "Deploy TEST token"],
  escrow: ["buyer", "Deploy escrow"],
  transfer: ["buyer", "Fund provider bond balance"],
  approve: ["buyer", "Approve TEST budget"],
  fund: ["buyer", "Fund case"],
  bond: ["provider", "Approve 1 TEST bond"],
  quote: ["provider", "Sign service quote"],
  assign: ["buyer", "Accept provider quote"],
  generate: ["provider", "Run Gemini Flash-Lite"],
  submit: ["provider", "Commit delivery hash"],
  settle: ["buyer", "Verify delivery and settle"],
  done: ["buyer", "Pilot complete"],
  recover: ["buyer", "Recover expired escrow"],
} as const;
export type Step = keyof typeof steps;
export const pilotSteps = steps;
export type Pilot<D extends JobDelivery = Delivery> = {
  checkout?: "native";
  nativeVersion?: 2;
  task?: JobTask;
  buyer: string;
  provider: string;
  verifier: string;
  token?: string;
  escrow?: string;
  step: Step;
  cases: Case<D>[];
  receipts: { label: string; hash: string; block: number; jobId?: string }[];
  pending?: { hash: string; recover: boolean };
};
export async function checkReceipt(
  rpc: NonNullable<AbstractSigner["provider"]>,
  hash: string,
) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const receipt = await rpc.getTransactionReceipt(hash);
    if (receipt) return receipt;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return null;
}
const makeCase = (altered: boolean) => ({
  id: hashText(crypto.randomUUID()),
  altered,
});
export function newPilot(
  buyer: string,
  provider: string,
  verifier: string,
  task?: JobTask,
  checkout?: string,
  nativeVersion?: 2,
): Pilot {
  const addresses = [buyer, provider, verifier].map(getAddress);
  if (addresses.includes(ZeroAddress) || new Set(addresses).size !== 3)
    throw new Error("Use distinct buyer, provider and verifier addresses.");
  return {
    ...(task ? { task } : {}),
    ...(checkout
      ? {
          checkout: "native" as const,
          escrow: getAddress(checkout),
          ...(nativeVersion ? { nativeVersion } : {}),
        }
      : {}),
    buyer: addresses[0],
    provider: addresses[1],
    verifier: addresses[2],
    step: checkout ? "fund" : "token",
    cases: [makeCase(false)],
    receipts: [],
  };
}
const amount = (s: string) => parseUnits(s, 6);
const network = { chainId: QIE_TESTNET };
function quoteValues(
  c: Case<JobDelivery>,
  pilot: Pilot<JobDelivery>,
  deadlines: Omit<Quote, "signature">,
) {
  return {
    jobId: c.id,
    specHash: commitments(pilot.task).specHash,
    provider: pilot.provider,
    price: testEscrowTerms(pilot.task).price,
    bond: amount("1"),
    penalty: amount("0.5"),
    ...deadlines,
  };
}
function advanceCase(p: Pilot<JobDelivery>, c: Case<JobDelivery>) {
  if (p.task || c.altered) p.step = "done";
  else {
    p.cases.push(makeCase(true));
    p.step = "approve";
  }
}

/** Drive one wallet action. The broadcast hash is journaled before waiting for a receipt. */
export async function advancePilot<D extends JobDelivery>(
  p: Pilot<D>,
  config: PilotConfig,
  signer: AbstractSigner,
  api: PilotApi<D>,
  save: (p: Pilot<D>) => void | Promise<void>,
) {
  const rpc = signer.provider;
  if (isMainnetOrder(p)) {
    if (!rpc || (await rpc.getNetwork()).chainId !== BigInt(qieMainnet.chainId))
      throw new Error("Switch your wallet to QIE Mainnet (chain 1990).");
    if (
      p.escrow !== config.openCheckout ||
      p.verifier !== mainnetCheckout.verifier
    )
      throw new Error(
        "This Mainnet order does not match the configured escrow.",
      );
    if (p.step !== "done") return advanceMainnetOrder(p, signer, api, save);
    return;
  }
  if (!rpc || (await rpc.getNetwork()).chainId !== BigInt(QIE_TESTNET))
    throw new Error("Select QIE Testnet (1983) in your wallet.");
  return advanceTestnetPilot(p, config, signer, api, save);
}

export type PilotApi<D extends JobDelivery> = {
  allowProviderSettlement?: boolean;
  checkRecovery?: boolean;
  deliver: (alter: boolean, task?: JobTask) => Promise<Output<D>>;
  verify: (
    escrow: string,
    id: string,
    delivery: D,
    task?: JobTask,
  ) => Promise<Attestation>;
  deploymentGasLimit?: (
    step: "token" | "escrow",
    from: string,
    token?: string,
  ) => Promise<bigint>;
};

async function advanceTestnetPilot<D extends JobDelivery>(
  p: Pilot<D>,
  config: PilotConfig,
  signer: AbstractSigner,
  api: PilotApi<D>,
  save: (p: Pilot<D>) => void | Promise<void>,
) {
  const rpc = signer.provider!;
  if (p.step === "done") return;
  const verifier =
    p.escrow && p.escrow === config.relayCheckout?.escrow
      ? config.relayCheckout.verifier
      : config.verifier;
  if (p.verifier !== verifier)
    throw new Error(
      "Restore this pilot’s original local verifier key before continuing.",
    );
  if (p.checkout === "native")
    return advanceCheckout(p, config, signer, api, save);
  const c = p.cases.at(-1)!;
  const step = p.step;
  const token = p.token
    ? new Contract(p.token, config.contracts.LocalDollar.abi, signer)
    : undefined;
  const escrow = p.escrow
    ? new Contract(p.escrow, config.contracts.AgentCourtEscrow.abi, signer)
    : undefined;
  if (!p.pending) {
    const block = await rpc.getBlock("latest");
    if (!block)
      throw new Error("The wallet could not read the latest testnet block.");
    const now = block.timestamp;
    const state = escrow && (await escrow.jobs(c.id));
    const expired =
      state &&
      ((state.state === 1n && now >= state.assignmentDeadline) ||
        (state.state === 2n && now >= state.deliveryDeadline) ||
        (state.state === 3n && now >= state.verificationDeadline));
    if (expired && step !== "recover") {
      p.step = "recover";
      await save(p);
      return;
    }
    const role =
      step === "settle" && api.allowProviderSettlement
        ? "provider"
        : steps[step][0];
    if (getAddress(await signer.getAddress()) !== p[role])
      throw new Error(
        `Select the ${role} account (${p[role]}) in your wallet and retry.`,
      );
    let tx: TransactionResponse;
    if (step === "recover") {
      if (!expired)
        throw new Error("The contract has no expired escrow to recover.");
      tx =
        state.state === 1n
          ? await escrow!.cancel(c.id, network)
          : await escrow!.recover(c.id, network);
    } else if (step === "token" || step === "escrow") {
      const artifact =
        config.contracts[step === "token" ? "LocalDollar" : "AgentCourtEscrow"];
      const factory = new ContractFactory(
        artifact.abi,
        artifact.bytecode,
        signer,
      );
      const gasLimit = await api.deploymentGasLimit?.(step, p.buyer, p.token);
      const overrides = gasLimit ? { ...network, gasLimit } : network;
      const contract =
        step === "token"
          ? await factory.deploy(overrides)
          : await factory.deploy(p.token, p.verifier, overrides);
      tx = contract.deploymentTransaction()!;
    } else if (step === "transfer") {
      const required = amount(p.task ? "1" : "2");
      const available: bigint = await token!.balanceOf(p.provider);
      if (available >= required) {
        p.step = "approve";
        await save(p);
        return;
      }
      tx = await token!.transfer(p.provider, required - available, network);
    } else if (step === "approve" || step === "bond") {
      tx = await token!.approve(
        p.escrow,
        step === "bond" ? amount("1") : testEscrowTerms(p.task).budget,
        network,
      );
    } else if (step === "fund") {
      tx = await escrow!.fund(
        c.id,
        commitments(p.task).specHash,
        testEscrowTerms(p.task).budget,
        now + 86400,
        network,
      );
    } else if (step === "quote") {
      const { deliverySeconds } = testEscrowTerms(p.task);
      const deadlines = {
        deliveryDeadline: now + deliverySeconds,
        verificationDeadline: now + deliverySeconds + 3600,
        expiresAt: now + Math.min(1800, deliverySeconds - 30),
      };
      const value = quoteValues(c, p, deadlines);
      const signature = await signer.signTypedData(
        pilotDomain(p.escrow!),
        QUOTE_TYPES,
        value,
      );
      if (
        verifyTypedData(
          pilotDomain(p.escrow!),
          QUOTE_TYPES,
          value,
          signature,
        ) !== p.provider
      )
        throw new Error("Quote signature does not match the provider.");
      c.quote = { ...deadlines, signature };
      p.step = "assign";
      await save(p);
      return;
    } else if (step === "assign") {
      const q = c.quote!;
      if (q.expiresAt <= now + 15) {
        p.step = "quote";
        await save(p);
        return;
      }
      tx = await escrow!.assign(
        c.id,
        p.provider,
        testEscrowTerms(p.task).price,
        amount("1"),
        amount("0.5"),
        q.deliveryDeadline,
        q.verificationDeadline,
        q.expiresAt,
        q.signature,
        network,
      );
    } else if (step === "generate") {
      c.output = await api.deliver(c.altered, p.task);
      p.step = "submit";
      await save(p);
      return;
    } else if (step === "submit") {
      tx = await escrow!.submit(c.id, hashObject(c.output!.delivery), network);
    } else {
      const proof = await api.verify(
        p.escrow!,
        c.id,
        c.output!.delivery,
        p.task,
      );
      const v = proof.verdict;
      if (
        v.jobId !== c.id ||
        v.specHash !== state.specHash ||
        v.specHash !== commitments(p.task).specHash ||
        v.deliveryHash !== state.deliveryHash ||
        v.deliveryHash !== hashObject(c.output!.delivery) ||
        v.passed !== proof.report.passed ||
        v.reportHash !== proof.report.reportHash ||
        verifyTypedData(
          pilotDomain(p.escrow!),
          VERDICT_TYPES,
          v,
          proof.signature,
        ) !== p.verifier
      )
        throw new Error(
          "The verifier signature or evidence does not match this on-chain delivery.",
        );
      c.attestation = proof;
      await save(p);
      tx = await escrow!.settle(
        c.id,
        v.reportHash,
        v.passed,
        v.expiresAt,
        proof.signature,
        network,
      );
    }
    p.pending = { hash: tx.hash, recover: Boolean(expired) };
    await save(p);
  }
  const pending = p.pending!;
  const receipt = await checkReceipt(rpc, pending.hash);
  if (!receipt)
    throw new Error("Transaction pending. Check confirmation again.");
  if (receipt.status !== 1) {
    delete p.pending;
    await save(p);
    throw new Error(
      "Transaction reverted. Review the wallet and retry this step.",
    );
  }
  if (step === "token" || step === "escrow") {
    if (!receipt.contractAddress)
      throw new Error("Deployment receipt is missing the contract address.");
    p[step] = getAddress(receipt.contractAddress);
  }
  p.receipts.push({
    label: pending.recover ? "Deadline recovery" : steps[step][1],
    hash: pending.hash,
    block: receipt.blockNumber,
    jobId: ["token", "escrow", "transfer"].includes(step) ? undefined : c.id,
  });
  delete p.pending;
  if (pending.recover || step === "settle") {
    const state = await escrow!.jobs(c.id, { blockTag: receipt.blockNumber });
    if (!pending.recover && state.state !== 4n && state.state !== 5n)
      throw new Error("Settlement state is unconfirmed.");
    c.outcome = pending.recover
      ? "Deadline recovery"
      : state.state === 4n
        ? "Payment allocated"
        : "Refund allocated";
    advanceCase(p, c);
  } else {
    const order = Object.keys(steps) as Step[];
    p.step = order[order.indexOf(step) + 1];
  }
  await save(p);
}

async function advanceCheckout<D extends JobDelivery>(
  p: Pilot<D>,
  config: PilotConfig,
  signer: AbstractSigner,
  api: Parameters<typeof advancePilot<D>>[3],
  save: (p: Pilot<D>) => void | Promise<void>,
) {
  if (
    !p.escrow ||
    (p.nativeVersion === 2
      ? p.escrow !== config.openCheckout &&
        p.escrow !== config.relayCheckout?.escrow
      : p.escrow !== config.checkout?.escrow ||
        p.provider !== config.checkout?.provider) ||
    !p.task
  )
    throw new Error(
      "This order needs its original AgentCourt checkout configuration.",
    );
  const rpc = signer.provider!;
  const escrow = new Contract(
    p.escrow,
    config.contracts[nativeContractName(p)].abi,
    signer,
  );
  const c = p.cases[0];
  const step = p.step;
  const specHash = commitments(p.task).specHash;
  const terms = nativeOrderTerms(p.task);
  if (api.checkRecovery && !p.pending && step !== "recover") {
    if (step === "fund" || getAddress(await signer.getAddress()) !== p.buyer)
      throw new Error("Only the buyer can check recovery for a funded order.");
    const [state, latest] = await Promise.all([
      escrow.jobs(c.id),
      rpc.getBlock("latest"),
    ]);
    if (
      state.state !== 1n ||
      !latest ||
      BigInt(latest.timestamp) < state.deadline
    )
      throw new Error("This order is not eligible for deadline recovery.");
    p.step = "recover";
    await save(p);
    return;
  }
  if (!p.pending) {
    const role =
      step === "fund" || (step === "recover" && !api.allowProviderSettlement)
        ? "buyer"
        : "provider";
    if ((await signer.getAddress()) !== p[role])
      throw new Error(`This step needs the ${role} account.`);
    let tx: TransactionResponse;
    if (step === "fund") {
      const overrides = {
        ...network,
        value:
          p.nativeVersion === 2 ? terms.amount : parseEther(CHECKOUT_PRICE),
      };
      tx =
        p.nativeVersion === 2
          ? await escrow.fund(
              c.id,
              specHash,
              p.provider,
              terms.duration,
              overrides,
            )
          : await escrow.fund(c.id, specHash, overrides);
    } else if (step === "recover") {
      tx = await escrow.recover(c.id, network);
    } else {
      const state = await escrow.jobs(c.id);
      if (
        state.state !== 1n ||
        state.buyer !== p.buyer ||
        state.specHash !== specHash ||
        (p.nativeVersion === 2 &&
          (state.provider !== p.provider || state.amount !== terms.amount))
      )
        throw new Error("Waiting for the approved order on QIE Testnet.");
      const latest = await rpc.getBlock("latest");
      if (latest && BigInt(latest.timestamp) >= state.deadline) {
        p.step = "recover";
        await save(p);
        return;
      }
      if (step === "generate") {
        c.output = await api.deliver(false, p.task);
        p.step = "submit";
        await save(p);
        return;
      }
      if (step !== "submit" || !c.output)
        throw new Error("The order has no delivery to verify.");
      const deliveryHash = hashObject(c.output.delivery);
      const proof = await api.verify(p.escrow, c.id, c.output.delivery, p.task);
      const v = proof.verdict;
      if (
        v.jobId !== c.id ||
        v.specHash !== specHash ||
        v.deliveryHash !== deliveryHash ||
        v.reportHash !== proof.report.reportHash ||
        v.passed !== proof.report.passed ||
        verifyTypedData(
          pilotDomain(p.escrow),
          VERDICT_TYPES,
          v,
          proof.signature,
        ) !== p.verifier
      )
        throw new Error("The delivery proof does not match this order.");
      c.attestation = proof;
      await save(p);
      tx = await escrow.deliver(
        c.id,
        deliveryHash,
        v.reportHash,
        v.passed,
        v.expiresAt,
        proof.signature,
        network,
      );
    }
    p.pending = { hash: tx.hash, recover: step === "recover" };
    await save(p);
  }
  const receipt = await checkReceipt(rpc, p.pending.hash);
  if (!receipt)
    throw new Error(
      "The transaction is waiting for confirmation. Check again shortly.",
    );
  if (receipt.status !== 1) {
    delete p.pending;
    await save(p);
    throw new Error("The testnet transaction reverted. Review and try again.");
  }
  const state = await escrow.jobs(c.id, { blockTag: receipt.blockNumber });
  if (
    state.buyer !== p.buyer ||
    state.specHash !== specHash ||
    (p.nativeVersion === 2 &&
      (state.provider !== p.provider || state.amount !== terms.amount)) ||
    (step === "fund" ? state.state !== 1n : ![2n, 3n].includes(state.state))
  )
    throw new Error(
      "The transaction did not confirm the expected order state.",
    );
  if (step === "fund" && p.nativeVersion === 2) {
    const block = await rpc.getBlock(receipt.blockNumber);
    if (!block || state.deadline !== BigInt(block.timestamp + terms.duration))
      throw new Error(
        "The confirmed order deadline differs from the approved terms.",
      );
  }
  p.receipts.push({
    label:
      step === "fund"
        ? "Fund order"
        : step === "recover"
          ? "Refund expired order"
          : "Deliver and settle",
    hash: receipt.hash,
    block: receipt.blockNumber,
    jobId: c.id,
  });
  delete p.pending;
  if (step === "fund") p.step = "generate";
  else {
    c.outcome =
      step === "recover"
        ? "Deadline recovery"
        : state.state === 2n
          ? "Payment allocated"
          : "Refund allocated";
    p.step = "done";
  }
  await save(p);
}
