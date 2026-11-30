import assert from "node:assert/strict";
import { test } from "node:test";
import { network } from "hardhat";
import {
  BrowserProvider,
  Contract,
  ContractFactory,
  Wallet,
  hexlify,
  id,
  parseEther,
  toUtf8Bytes,
} from "ethers";
import { compileRelayedOrders } from "../src/lib/compiler";
import { VERDICT_TYPES } from "../src/lib/escrow-types";

test("the relayer finalizes verified orders, and only the recipient can withdraw", async () => {
  const connection = await network.create();
  try {
    assert.equal(connection.networkConfig.type, "edr-simulated");
    const rpc = new BrowserProvider(connection.provider);
    const [buyer, provider, relayer, outsider] = await Promise.all(
      [0, 1, 2, 3].map((index) => rpc.getSigner(index)),
    );
    const verifier = Wallet.createRandom();
    const artifact = compileRelayedOrders();
    const deployment = await new ContractFactory(
      artifact.abi,
      artifact.bytecode,
      buyer,
    ).deploy(verifier.address, relayer.address);
    await deployment.waitForDeployment();
    const address = await deployment.getAddress();
    const domain = {
      name: "AgentCourt",
      version: "1",
      chainId: (await rpc.getNetwork()).chainId,
      verifyingContract: address,
    };
    const amount = parseEther("0.001");
    const as = (signer: typeof buyer) =>
      new Contract(address, artifact.abi, signer);
    const escrow = as(buyer);

    for (const passed of [true, false]) {
      const jobId = id(passed ? "relay-payment" : "relay-refund");
      const privateInput =
        "Synthetic private input for the escrow privacy test.";
      const privateOutput =
        "Synthetic private report for the escrow privacy test.";
      const specHash = id(privateInput);
      const funding = await escrow.fund(
        jobId,
        specHash,
        provider.address,
        300,
        {
          value: amount,
        },
      );
      const fundingReceipt = await funding.wait();
      const inputBytes = hexlify(toUtf8Bytes(privateInput)).slice(2);
      const outputBytes = hexlify(toUtf8Bytes(privateOutput)).slice(2);
      assert.ok(!funding.data.includes(inputBytes));
      assert.ok(
        fundingReceipt.logs.every(
          (log: { data: string }) => !log.data.includes(inputBytes),
        ),
      );
      const block = await rpc.getBlock("latest");
      assert.ok(block);
      const expiresAt = block.timestamp + 240;
      const deliveryHash = id(privateOutput);
      const reportHash = id("verification report");
      const signature = await verifier.signTypedData(domain, VERDICT_TYPES, {
        jobId,
        specHash,
        deliveryHash,
        reportHash,
        passed,
        expiresAt,
      });
      const args = [
        jobId,
        deliveryHash,
        reportHash,
        passed,
        expiresAt,
        signature,
      ] as const;

      await assert.rejects(as(provider).deliver.staticCall(...args));
      await assert.rejects(as(outsider).deliver.staticCall(...args));
      const settlement = await as(relayer).deliver(...args);
      const settlementReceipt = await settlement.wait();
      assert.ok(!settlement.data.includes(outputBytes));
      assert.ok(
        settlementReceipt.logs.every(
          (log: { data: string }) => !log.data.includes(outputBytes),
        ),
      );
      await assert.rejects(as(relayer).deliver.staticCall(...args));
      await assert.rejects(as(relayer).withdraw.staticCall());
      const recipient = passed ? provider : buyer;
      assert.equal(await escrow.credits(recipient.address), amount);
      await (await as(recipient).withdraw()).wait();
      assert.equal(await escrow.credits(recipient.address), 0n);
      await assert.rejects(as(recipient).withdraw.staticCall());
    }

    const expiredJob = id("relay-expired");
    await (
      await escrow.fund(
        expiredJob,
        id("agreed service terms"),
        provider.address,
        300,
        {
          value: amount,
        },
      )
    ).wait();
    const funded = await escrow.jobs(expiredJob);
    await assert.rejects(escrow.recover.staticCall(expiredJob));
    await rpc.send("evm_setNextBlockTimestamp", [Number(funded.deadline)]);
    await rpc.send("evm_mine", []);
    await (await escrow.recover(expiredJob)).wait();
    assert.equal((await escrow.jobs(expiredJob)).state, 3n);
    assert.equal(await escrow.credits(buyer.address), amount);
    assert.equal(await escrow.credits(provider.address), 0n);
    await assert.rejects(escrow.recover.staticCall(expiredJob));
    await (await escrow.withdraw()).wait();
    assert.equal(await escrow.credits(buyer.address), 0n);
    rpc.destroy();
  } finally {
    await connection.close();
  }
});
