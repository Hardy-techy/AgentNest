import {
  AbiCoder,
  Contract,
  Interface,
  ZeroHash,
  getAddress,
  keccak256,
  type Provider,
} from "ethers";
import { qieMainnet } from "./qie-networks";

export const mainnetCheckout = {
  escrow: "0x12D1057a355717BfD86804fe95fd6af6Fd060bb6",
  verifier: "0x7482206C397d08c108439b9bCCDF567Db3d49D72",
  runtimeHash:
    "0xe64727cbc2b63424d6279153f0231c441059e563d6ba83df3dd32dc02e54f635",
} as const;

export const marketplaceEscrowAbi = [
  "function verifier() view returns (address)",
  "function jobs(bytes32) view returns (address buyer,address provider,bytes32 specHash,uint64 deadline,uint8 state,uint256 amount,uint8 settlement,bytes32 deliveryHash,bytes32 reportHash,uint64 reviewDeadline)",
  "function credits(address) view returns (uint256)",
  "function fund(bytes32 salt,bytes32 specHash,address provider,uint32 duration,uint8 settlement) payable returns (bytes32)",
  "function deliver(bytes32 id,bytes32 deliveryHash,bytes32 reportHash,bool passed,uint64 expiresAt,bytes signature)",
  "function accept(bytes32 id,bytes32 deliveryHash)",
  "function recover(bytes32 id)",
  "function withdraw()",
  "event Funded(bytes32 indexed id,address indexed buyer,address indexed provider,bytes32 specHash,uint256 amount,uint8 settlement)",
  "event AwaitingApproval(bytes32 indexed id,bytes32 deliveryHash,bytes32 reportHash,uint64 reviewDeadline)",
  "event Finalized(bytes32 indexed id,uint8 state,bytes32 deliveryHash,bytes32 reportHash)",
] as const;

export const marketplaceEscrowInterface = new Interface(marketplaceEscrowAbi);

type NetworkReader = Provider & {
  send(method: string, params: unknown[]): Promise<unknown>;
};

export async function verifyMainnetCheckout(
  rpc: NetworkReader,
  witness: NetworkReader,
) {
  if (rpc === witness)
    throw new Error("Choose two QIE Mainnet RPC connections.");
  for (const node of [rpc, witness]) {
    const chain = await node.send("eth_chainId", []);
    if (
      typeof chain !== "string" ||
      BigInt(chain) !== BigInt(qieMainnet.chainId)
    )
      throw new Error("The checkout RPC is on the wrong network.");
    const code = await node.getCode(mainnetCheckout.escrow);
    if (keccak256(code) !== mainnetCheckout.runtimeHash)
      throw new Error(
        "The Mainnet escrow does not match the deployed artifact.",
      );
    const escrow = new Contract(
      mainnetCheckout.escrow,
      marketplaceEscrowAbi,
      node,
    );
    if (getAddress(await escrow.verifier()) !== mainnetCheckout.verifier)
      throw new Error("The Mainnet escrow verifier does not match.");
  }
}

export function marketplaceOrderId(buyer: string, salt: string) {
  return keccak256(
    AbiCoder.defaultAbiCoder().encode(["address", "bytes32"], [buyer, salt]),
  );
}

export function isMainnetOrder(order: {
  escrow?: string;
  nativeVersion?: number;
}) {
  return order.nativeVersion === 2 && order.escrow === mainnetCheckout.escrow;
}

export function marketplaceVerdictDomain(escrow: string) {
  return {
    name: "AgentNest Marketplace",
    version: "1",
    chainId: qieMainnet.chainId,
    verifyingContract: escrow,
  };
}

type MainnetAgreement = {
  buyer: string;
  provider: string;
  salt: string;
  specHash: string;
  amount: bigint;
  duration: number;
  approvalRequired: boolean;
};
type MainnetAction =
  | { type: "fund" }
  | {
      type: "deliver";
      deliveryHash: string;
      reportHash: string;
      passed: boolean;
    }
  | { type: "accept"; deliveryHash: string; reportHash: string }
  | { type: "recover"; deliveryHash?: string; reportHash?: string };

/** Reconstruct a case transition from a successful receipt seen by both RPCs. */
export async function verifyMainnetOrderReceipt(
  rpc: NetworkReader,
  witness: NetworkReader,
  agreement: MainnetAgreement,
  action: MainnetAction,
  hash: string,
) {
  await verifyMainnetCheckout(rpc, witness);
  const invalid = () =>
    new Error("The transaction does not match this Mainnet order.");
  const {
    buyer,
    provider,
    salt,
    specHash,
    amount,
    duration,
    approvalRequired,
  } = agreement;
  const settlement = approvalRequired ? 1n : 0n;
  const jobId = marketplaceOrderId(buyer, salt);
  const [tx, receipt, observed] = await Promise.all([
    rpc.getTransaction(hash),
    rpc.getTransactionReceipt(hash),
    witness.getTransactionReceipt(hash),
  ]);
  if (
    !tx ||
    !receipt ||
    !observed ||
    receipt.status !== 1 ||
    observed.status !== 1 ||
    tx.chainId !== BigInt(qieMainnet.chainId) ||
    tx.to !== mainnetCheckout.escrow ||
    receipt.hash !== tx.hash ||
    tx.hash !== observed.hash ||
    tx.blockHash !== receipt.blockHash ||
    receipt.blockHash !== observed.blockHash
  )
    throw invalid();
  const [block, witnessBlock] = await Promise.all([
    rpc.getBlock(receipt.blockNumber),
    witness.getBlock(receipt.blockNumber),
  ]);
  if (
    !block ||
    block.hash !== receipt.blockHash ||
    witnessBlock?.hash !== block.hash
  )
    throw invalid();

  const call = marketplaceEscrowInterface.parseTransaction({
    data: tx.data,
    value: tx.value,
  });
  if (
    !call ||
    call.name !== action.type ||
    call.args[0] !== (action.type === "fund" ? salt : jobId)
  )
    throw invalid();
  if (action.type === "fund") {
    if (
      tx.from !== buyer ||
      tx.value !== amount ||
      call.args[1] !== specHash ||
      call.args[2] !== provider ||
      call.args[3] !== BigInt(duration) ||
      call.args[4] !== settlement
    )
      throw invalid();
  } else if (tx.value !== 0n) {
    throw invalid();
  } else if (action.type === "deliver") {
    if (
      call.args[1] !== action.deliveryHash ||
      call.args[2] !== action.reportHash ||
      call.args[3] !== action.passed
    )
      throw invalid();
  } else if (action.type === "accept") {
    if (
      !approvalRequired ||
      tx.from !== buyer ||
      call.args[1] !== action.deliveryHash
    )
      throw invalid();
  }

  const awaitingBuyer =
    action.type === "deliver" && action.passed && approvalRequired;
  const eventName =
    action.type === "fund"
      ? "Funded"
      : awaitingBuyer
        ? "AwaitingApproval"
        : "Finalized";
  const event = receipt.logs.find(
    (log) =>
      log.address === mainnetCheckout.escrow &&
      log.topics[0] ===
        marketplaceEscrowInterface.getEvent(eventName)!.topicHash &&
      log.topics[1] === jobId,
  );
  if (
    !event ||
    !observed.logs.some(
      (log) =>
        log.address === event.address &&
        log.index === event.index &&
        log.data === event.data &&
        log.topics.length === event.topics.length &&
        log.topics.every((topic, index) => topic === event.topics[index]),
    )
  )
    throw invalid();
  const evidence = marketplaceEscrowInterface.decodeEventLog(
    eventName,
    event.data,
    event.topics,
  );
  const expectedState =
    action.type === "fund"
      ? 1n
      : awaitingBuyer
        ? 4n
        : action.type === "accept" ||
            (action.type === "deliver" && action.passed)
          ? 2n
          : 3n;
  const escrow = new Contract(
    mainnetCheckout.escrow,
    marketplaceEscrowAbi,
    rpc,
  );
  const order = await escrow.jobs(jobId, { blockTag: block.number });
  if (
    order.buyer !== buyer ||
    order.provider !== provider ||
    order.specHash !== specHash ||
    order.amount !== amount ||
    order.settlement !== settlement ||
    (action.type !== "fund" && !awaitingBuyer && order.state !== expectedState)
  )
    throw invalid();

  if (action.type === "fund") {
    if (
      evidence.buyer !== buyer ||
      evidence.provider !== provider ||
      evidence.specHash !== specHash ||
      evidence.amount !== amount ||
      evidence.settlement !== settlement ||
      order.deadline !== BigInt(block.timestamp + duration)
    )
      throw invalid();
  } else {
    const deliveryHash = action.deliveryHash ?? ZeroHash;
    const reportHash = action.reportHash ?? ZeroHash;
    if (
      evidence.deliveryHash !== deliveryHash ||
      evidence.reportHash !== reportHash ||
      order.deliveryHash !== deliveryHash ||
      order.reportHash !== reportHash ||
      (awaitingBuyer
        ? evidence.reviewDeadline !== order.reviewDeadline
        : evidence.state !== expectedState)
    )
      throw invalid();
    if (
      action.type === "recover" &&
      BigInt(block.timestamp) <
        (deliveryHash === ZeroHash ? order.deadline : order.reviewDeadline)
    )
      throw invalid();
  }
  return {
    jobId,
    chainId: qieMainnet.chainId,
    step: action.type,
    state: Number(expectedState),
    hash: receipt.hash,
    block: receipt.blockNumber,
    deadline: Number(order.deadline),
    reviewDeadline: Number(order.reviewDeadline),
  };
}
