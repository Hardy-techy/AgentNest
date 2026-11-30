import { readFile } from "node:fs/promises";
import {
  FetchRequest,
  JsonRpcProvider,
  Transaction,
  id,
  parseEther,
} from "ethers";
import { qieMainnet } from "../src/lib/qie-networks";
import { verifyMainnetOrderReceipt } from "../src/lib/qie-mainnet-checkout";

const directory = "data/qie-mainnet";
const readWallet = async (role: string) =>
  (
    JSON.parse(await readFile(`${directory}/${role}.json`, "utf8")) as {
      address: string;
    }
  ).address;
const [buyer, provider] = await Promise.all([
  readWallet("deployer"),
  readWallet("provider"),
]);
const [rpc, witness] = qieMainnet.rpcUrls.slice(0, 2).map((url) => {
  const request = new FetchRequest(url);
  request.timeout = 10_000;
  return new JsonRpcProvider(request, qieMainnet.chainId, {
    staticNetwork: true,
    cacheTimeout: -1,
    batchMaxCount: 1,
  });
});

const specHash = id("AgentNest Mainnet smoke terms");
const deliveryHash = id("AgentNest Mainnet smoke delivery");
const reportHash = id("AgentNest Mainnet smoke report");

async function receiptHash(label: string) {
  const signedTransaction = await readFile(
    `${directory}/${label}.signed`,
    "utf8",
  );
  const hash = Transaction.from(signedTransaction.trim()).hash;
  if (!hash) throw new Error(`Missing transaction hash for ${label}.`);
  return hash;
}

try {
  for (const [label, approvalRequired, passed] of [
    ["verified", false, true],
    ["buyer-approved", true, true],
    ["failed-verification", false, false],
  ] as const) {
    const agreement = {
      buyer,
      provider,
      salt: id(`AgentNest Mainnet smoke ${label}`),
      specHash,
      amount: parseEther("0.0001"),
      duration: 1800,
      approvalRequired,
    };
    const funding = await verifyMainnetOrderReceipt(
      rpc,
      witness,
      agreement,
      { type: "fund" },
      await receiptHash(`${label}-fund`),
    );
    const delivery = await verifyMainnetOrderReceipt(
      rpc,
      witness,
      agreement,
      { type: "deliver", deliveryHash, reportHash, passed },
      await receiptHash(`${label}-deliver`),
    );
    console.log(
      `${label}: funding block ${funding.block}, delivery state ${delivery.state}`,
    );
    if (approvalRequired) {
      const approval = await verifyMainnetOrderReceipt(
        rpc,
        witness,
        agreement,
        { type: "accept", deliveryHash, reportHash },
        await receiptHash(`${label}-accept`),
      );
      console.log(
        `${label}: approval block ${approval.block}, settlement state ${approval.state}`,
      );
    }
  }
} finally {
  rpc.destroy();
  witness.destroy();
}
