import {
  Contract,
  ContractFactory,
  HDNodeWallet,
  JsonRpcProvider,
  formatUnits,
  parseUnits,
} from "ethers";
import fs from "node:fs/promises";
import path from "node:path";
import { compileContracts } from "./compiler";
import { hashText } from "./hash";
import type { Job } from "./schema";

// Public Hardhat development mnemonic. Never use these accounts on a public chain.
const LOCAL_MNEMONIC =
  "test test test test test test test test test test test junk";
export { QUOTE_TYPES, VERDICT_TYPES } from './escrow-types';
import { QUOTE_TYPES, VERDICT_TYPES } from './escrow-types';
export const units = (amount: string) => parseUnits(amount, 6);
export function displayAmount(amount: bigint) {
  return Number(formatUnits(amount, 6)).toFixed(2);
}
export function accounts(provider: JsonRpcProvider) {
  return {
    buyer: HDNodeWallet.fromPhrase(
      LOCAL_MNEMONIC,
      undefined,
      "m/44'/60'/0'/0/0",
    ).connect(provider),
    provider: HDNodeWallet.fromPhrase(
      LOCAL_MNEMONIC,
      undefined,
      "m/44'/60'/0'/0/1",
    ).connect(provider),
    verifier: HDNodeWallet.fromPhrase(
      LOCAL_MNEMONIC,
      undefined,
      "m/44'/60'/0'/0/2",
    ).connect(provider),
  };
}
export function localRpc(port = 8545) {
  return new JsonRpcProvider(`http://127.0.0.1:${port}`, undefined, {
    cacheTimeout: -1,
  });
}
export async function assertLocal(rpc: JsonRpcProvider) {
  if ((await rpc.send("eth_chainId", [])) !== "0x7a69")
    throw new Error("Refusing to sign: expected local chain 31337.");
}
export async function deployLocal(rpc: JsonRpcProvider) {
  await assertLocal(rpc);
  const actors = accounts(rpc);
  const compiled = compileContracts();
  const token = await new ContractFactory(
    compiled.LocalDollar.abi,
    compiled.LocalDollar.bytecode,
    actors.buyer,
  ).deploy();
  await token.waitForDeployment();
  const tokenAddress = await token.getAddress();
  const escrow = await new ContractFactory(
    compiled.AgentCourtEscrow.abi,
    compiled.AgentCourtEscrow.bytecode,
    actors.buyer,
  ).deploy(tokenAddress, actors.verifier.address);
  await escrow.waitForDeployment();
  const escrowAddress = await escrow.getAddress();
  const buyerToken = new Contract(
    tokenAddress,
    compiled.LocalDollar.abi,
    actors.buyer,
  );
  await (
    await buyerToken.transfer(actors.provider.address, units("10000"))
  ).wait();
  return { tokenAddress, escrowAddress, deployedAt: new Date().toISOString() };
}

export async function connectChain() {
  const rpc = localRpc();
  try {
    await assertLocal(rpc);
  } catch {
    rpc.destroy();
    throw new Error(
      "Local chain is unavailable or has the wrong chain ID. Start the app with npm run dev.",
    );
  }
  const file = path.join(process.cwd(), "data", "chain.json");
  let deployment: Awaited<ReturnType<typeof deployLocal>> | undefined;
  try {
    deployment = JSON.parse(await fs.readFile(file, "utf8"));
    if (
      !deployment ||
      (await rpc.getCode(deployment.escrowAddress)) === "0x" ||
      (await rpc.getCode(deployment.tokenAddress)) === "0x"
    )
      deployment = undefined;
  } catch {
    /* Deploy only to the explicitly checked loopback development chain. */
  }
  if (!deployment) {
    deployment = await deployLocal(rpc);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(deployment, null, 2));
  }
  const actors = accounts(rpc);
  const compiled = compileContracts();
  const escrow = new Contract(
    deployment.escrowAddress,
    compiled.AgentCourtEscrow.abi,
    actors.buyer,
  );
  const token = new Contract(
    deployment.tokenAddress,
    compiled.LocalDollar.abi,
    actors.buyer,
  );
  const domain = {
    name: "AgentCourt",
    version: "1",
    chainId: 31337,
    verifyingContract: deployment.escrowAddress,
  };
  return { rpc, actors, escrow, token, deployment, domain, compiled };
}
export type Chain = Awaited<ReturnType<typeof connectChain>>;

export async function fundOnChain(chain: Chain, job: Job) {
  const block = await chain.rpc.getBlock("latest");
  await (
    await chain.token.approve(chain.deployment.escrowAddress, units(job.budget))
  ).wait();
  const tx = await chain.escrow.fund(
    hashText(job.id),
    job.specHash,
    units(job.budget),
    block!.timestamp + 86400,
  );
  await tx.wait();
  return tx.hash as string;
}
export async function assignOnChain(chain: Chain, job: Job, price: string) {
  const block = await chain.rpc.getBlock("latest");
  const deliveryDeadline = block!.timestamp + 1800;
  const verificationDeadline = deliveryDeadline + 1800;
  const expiresAt = block!.timestamp + 300;
  const quote = {
    jobId: hashText(job.id),
    specHash: job.specHash,
    provider: chain.actors.provider.address,
    price: units(price),
    bond: units(job.bond),
    penalty: units(job.penalty),
    deliveryDeadline,
    verificationDeadline,
    expiresAt,
  };
  const signature = await chain.actors.provider.signTypedData(
    chain.domain,
    QUOTE_TYPES,
    quote,
  );
  const providerToken = new Contract(
    chain.deployment.tokenAddress,
    chain.compiled.LocalDollar.abi,
    chain.actors.provider,
  );
  await (
    await providerToken.approve(chain.deployment.escrowAddress, units(job.bond))
  ).wait();
  const tx = await chain.escrow.assign(
    quote.jobId,
    quote.provider,
    quote.price,
    quote.bond,
    quote.penalty,
    deliveryDeadline,
    verificationDeadline,
    expiresAt,
    signature,
  );
  await tx.wait();
  return { txHash: tx.hash as string, deliveryDeadline, verificationDeadline };
}
export async function submitOnChain(
  chain: Chain,
  job: Job,
  deliveryHash: string,
) {
  const providerEscrow = new Contract(
    chain.deployment.escrowAddress,
    chain.compiled.AgentCourtEscrow.abi,
    chain.actors.provider,
  );
  const tx = await providerEscrow.submit(hashText(job.id), deliveryHash);
  await tx.wait();
  return tx.hash as string;
}
export async function settleOnChain(chain: Chain, job: Job) {
  if (!job.report || !job.deliveryHash)
    throw new Error("Verify the delivery first.");
  const block = await chain.rpc.getBlock("latest");
  const verdict = {
    jobId: hashText(job.id),
    specHash: job.specHash,
    deliveryHash: job.deliveryHash,
    reportHash: job.report.reportHash,
    passed: job.report.passed,
    expiresAt: block!.timestamp + 300,
  };
  const signature = await chain.actors.verifier.signTypedData(
    chain.domain,
    VERDICT_TYPES,
    verdict,
  );
  const tx = await chain.escrow.settle(
    verdict.jobId,
    verdict.reportHash,
    verdict.passed,
    verdict.expiresAt,
    signature,
  );
  await tx.wait();
  return tx.hash as string;
}

export async function chainSnapshot(chain: Chain) {
  const buyerCredit: bigint = await chain.escrow.credits(
    chain.actors.buyer.address,
  );
  const providerCredit: bigint = await chain.escrow.credits(
    chain.actors.provider.address,
  );
  return {
    chainId: 31337,
    token: "TEST",
    escrow: chain.deployment.escrowAddress,
    buyer: chain.actors.buyer.address,
    provider: chain.actors.provider.address,
    buyerCredit: displayAmount(buyerCredit),
    providerCredit: displayAmount(providerCredit),
    verifier: chain.actors.verifier.address,
  };
}
