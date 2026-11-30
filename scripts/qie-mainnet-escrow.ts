import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  Contract,
  ContractFactory,
  FetchRequest,
  JsonRpcProvider,
  Transaction,
  Wallet,
  formatEther,
  getCreateAddress,
  id,
  keccak256,
  parseEther,
  parseUnits,
  type TransactionRequest,
} from "ethers";
import { setTimeout } from "node:timers/promises";
import { compileMarketplaceEscrow } from "../src/lib/compiler";
import { VERDICT_TYPES } from "../src/lib/escrow-types";

const chainId = 1990n;
const deployerAddress = "0x1265a1C1Cddd33fA2d4a15Bbd4e641daE8f9426f";
const reviewedArtifact =
  "0x40a84b4b49e6e6ef90d70b65c932b46aaea186b7abe48031e131c8caa9d1249f";
const directory = path.join(process.cwd(), "data", "qie-mainnet");
const mode = process.argv[2];
assert.ok(mode === "deploy" || mode === "smoke");

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const keys = JSON.parse(Buffer.concat(chunks).toString("utf8"));
const deployer = new Wallet(keys.deployer);
const verifier = new Wallet(keys.verifier);
const provider = new Wallet(keys.provider);
assert.equal(deployer.address, deployerAddress);
assert.equal(
  new Set([deployer.address, verifier.address, provider.address]).size,
  3,
);

const nodes = [1, 5].map((number) => {
  const request = new FetchRequest(`https://rpc${number}mainnet.qie.digital/`);
  request.timeout = 12_000;
  return new JsonRpcProvider(request, Number(chainId), {
    staticNetwork: true,
    batchMaxCount: 1,
    cacheTimeout: -1,
  });
});
const [rpc, witness] = nodes;
const artifact = compileMarketplaceEscrow();
assert.equal(keccak256(artifact.bytecode), reviewedArtifact);

async function readSigned(file: string) {
  try {
    return (await readFile(file, "utf8")).trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function send(
  label: string,
  signer: Wallet,
  request: TransactionRequest,
) {
  const file = path.join(directory, `${label}.signed`);
  let raw = await readSigned(file);
  if (!raw) {
    const [estimate, nonce, gasPriceHex, balance] = await Promise.all([
      rpc.estimateGas({ ...request, from: signer.address }),
      rpc.getTransactionCount(signer.address, "pending"),
      rpc.send("eth_gasPrice", []),
      rpc.getBalance(signer.address),
    ]);
    const gasLimit = (estimate * 125n + 99n) / 100n;
    const gasPrice = BigInt(gasPriceHex);
    assert.ok(
      gasPrice && gasPrice <= parseUnits("3", "gwei"),
      "Gas price above smoke-test budget",
    );
    const maxCost = gasLimit * gasPrice + BigInt(request.value ?? 0);
    assert.ok(
      maxCost <= parseEther("0.01") && balance >= maxCost,
      "Insufficient balance or smoke-test budget exceeded",
    );
    raw = await signer.signTransaction({
      ...request,
      chainId,
      gasLimit,
      gasPrice,
      nonce,
      type: 0,
    });
    await writeFile(file, raw, { flag: "wx", mode: 0o600 });
  }

  const tx = Transaction.from(raw);
  assert.equal(tx.chainId, chainId);
  assert.equal(tx.from, signer.address);
  assert.equal(tx.to, request.to ?? null);
  assert.equal(tx.data, request.data ?? "0x");
  assert.equal(tx.value, BigInt(request.value ?? 0));
  const hash = tx.hash!;
  if (!(await rpc.getTransactionReceipt(hash))) {
    try {
      assert.equal(await rpc.send("eth_sendRawTransaction", [raw]), hash);
    } catch {
      if (!(await rpc.getTransaction(hash)))
        throw new Error(`Broadcast unconfirmed for ${label}: ${hash}`);
    }
  }

  for (let attempt = 0; attempt < 35; attempt++) {
    const receipt = await rpc.getTransactionReceipt(hash);
    if (receipt?.status === 0) throw new Error(`${label} reverted: ${hash}`);
    if (receipt?.status === 1) {
      const [confirmed, block] = await Promise.all([
        witness.getTransactionReceipt(hash),
        witness.getBlock(receipt.blockNumber),
      ]);
      if (
        confirmed?.status === 1 &&
        block?.hash === receipt.blockHash &&
        confirmed.blockHash === receipt.blockHash
      ) {
        console.log(
          `${label} ${hash} · gas fee ${formatEther(receipt.fee)} QIE`,
        );
        return receipt;
      }
    }
    await setTimeout(2000);
  }
  throw new Error(`Waiting for both nodes to confirm ${label}: ${hash}`);
}

try {
  for (const node of nodes) {
    assert.equal(BigInt(await node.send("eth_chainId", [])), chainId);
  }
  const factory = new ContractFactory(artifact.abi, artifact.bytecode);
  const deployment = await send(
    "escrow-deployment",
    deployer,
    await factory.getDeployTransaction(verifier.address),
  );
  const address = deployment.contractAddress!;
  const signed = Transaction.from(
    (await readSigned(path.join(directory, "escrow-deployment.signed")))!,
  );
  assert.equal(
    address,
    getCreateAddress({ from: deployer.address, nonce: signed.nonce }),
  );
  const [primaryCode, witnessCode] = await Promise.all(
    nodes.map((node) => node.getCode(address)),
  );
  assert.ok(primaryCode !== "0x");
  assert.equal(primaryCode, witnessCode);
  const escrow = new Contract(address, artifact.abi, rpc);
  assert.equal(await escrow.verifier(), verifier.address);
  console.log(
    `Escrow ${address}; verifier ${verifier.address}; runtime hash ${keccak256(primaryCode)}`,
  );

  if (mode === "smoke") {
    const amount = parseEther("0.0001");
    const domain = {
      name: "AgentNest Marketplace",
      version: "1",
      chainId,
      verifyingContract: address,
    };
    const specHash = id("AgentNest Mainnet smoke terms");
    const deliveryHash = id("AgentNest Mainnet smoke delivery");
    const reportHash = id("AgentNest Mainnet smoke report");
    for (const [label, settlement, passed] of [
      ["verified", 0, true],
      ["buyer-approved", 1, true],
      ["failed-verification", 0, false],
    ] as const) {
      const salt = id(`AgentNest Mainnet smoke ${label}`);
      const jobId: string = await escrow.orderId(deployer.address, salt);
      await send(
        `${label}-fund`,
        deployer,
        await escrow.fund.populateTransaction(
          salt,
          specHash,
          provider.address,
          1800,
          settlement,
          { value: amount },
        ),
      );
      const deliveryFile = path.join(directory, `${label}-deliver.signed`);
      const existing = await readSigned(deliveryFile);
      let data: string;
      if (existing) {
        data = Transaction.from(existing).data;
      } else {
        const block = await rpc.getBlock("latest");
        assert.ok(block);
        const expiresAt = block.timestamp + 600;
        const signature = await verifier.signTypedData(domain, VERDICT_TYPES, {
          jobId,
          specHash,
          deliveryHash,
          reportHash,
          passed,
          expiresAt,
        });
        data = escrow.interface.encodeFunctionData("deliver", [
          jobId,
          deliveryHash,
          reportHash,
          passed,
          expiresAt,
          signature,
        ]);
      }
      const delivered = await send(`${label}-deliver`, deployer, {
        to: address,
        data,
      });
      const state: { state: bigint } = await escrow.jobs(jobId, {
        blockTag: delivered.blockNumber,
      });
      assert.equal(state.state, settlement === 1 ? 4n : passed ? 2n : 3n);
      if (settlement === 1) {
        await send(
          `${label}-accept`,
          deployer,
          await escrow.accept.populateTransaction(jobId, deliveryHash),
        );
        assert.equal((await escrow.jobs(jobId)).state, 2n);
      }
    }
    await send("provider-gas", deployer, {
      to: provider.address,
      value: parseEther("0.001"),
    });
    await send(
      "provider-withdrawal",
      provider,
      await escrow.withdrawTo.populateTransaction(deployer.address),
    );
    await send(
      "buyer-refund-withdrawal",
      deployer,
      await escrow.withdraw.populateTransaction(),
    );
    assert.equal(await escrow.credits(provider.address), 0n);
    assert.equal(await escrow.credits(deployer.address), 0n);
    assert.equal(await rpc.getBalance(address), 0n);
    console.log(
      "Smoke passed: automatic and buyer-approved payouts, failed-delivery refund, and both withdrawals.",
    );
  }
  console.log(
    `Deployer balance ${formatEther(await rpc.getBalance(deployer.address))} QIE`,
  );
} finally {
  for (const node of nodes) node.destroy();
}
