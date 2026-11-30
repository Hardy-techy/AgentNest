import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BrowserProvider,
  Contract,
  ContractFactory,
  id,
  parseEther,
  Wallet,
} from "ethers";
import { network } from "hardhat";
import { compileMarketplaceEscrow } from "../src/lib/compiler";
import { VERDICT_TYPES } from "../src/lib/escrow-types";
import {
  mainnetCheckout,
  marketplaceOrderId,
} from "../src/lib/qie-mainnet-checkout";
import {
  applyMainnetReceipt,
  mainnetAgreement,
} from "../src/lib/qie-mainnet-wallet";
import { newPilot } from "../src/lib/qie-pilot";
import {
  customTask,
  defaultMainnetCustomSettlement,
} from "../src/lib/custom-service";
import { lpListingIds, lpVerifiedRelease } from "../src/lib/lp-services";
import { roundLpAmount } from "../src/lib/lp-analyst";
import { attestPilot } from "../src/lib/qie-verifier";
import {
  qieReportRelease,
  qieReportServices,
} from "../src/lib/qie-report-services";

test("marketplace escrow supports verified settlement, buyer approval, and refunds", async () => {
  const connection = await network.create();
  assert.equal(connection.networkConfig.type, "edr-simulated");
  const rpc = new BrowserProvider(connection.provider, undefined, {
    cacheTimeout: -1,
  });
  try {
    const [buyer, provider, submitter] = await Promise.all(
      [0, 1, 2].map((index) => rpc.getSigner(index)),
    );
    const verifier = Wallet.createRandom();
    const artifact = compileMarketplaceEscrow();
    const deployment = await new ContractFactory(
      artifact.abi,
      artifact.bytecode,
      buyer,
    ).deploy(verifier.address);
    await deployment.waitForDeployment();
    const address = await deployment.getAddress();
    const escrow = new Contract(address, artifact.abi, buyer);
    const relay = new Contract(address, artifact.abi, submitter);
    const seller = new Contract(address, artifact.abi, provider);
    const amount = parseEther("0.001");
    const specHash = id("agreed service");
    const deliveryHash = id("delivered result");
    const reportHash = id("verification report");
    const domain = {
      name: "AgentNest Marketplace",
      version: "1",
      chainId: (await rpc.getNetwork()).chainId,
      verifyingContract: address,
    };

    async function fund(label: string, requiresApproval: boolean) {
      const salt = id(label);
      const jobId = await escrow.orderId(buyer.address, salt);
      const otherId = await escrow.orderId(submitter.address, salt);
      assert.notEqual(jobId, otherId);
      await (
        await escrow.fund(
          salt,
          specHash,
          provider.address,
          300,
          requiresApproval ? 1 : 0,
          { value: amount },
        )
      ).wait();
      assert.equal((await escrow.jobs(jobId)).buyer, buyer.address);
      return jobId;
    }

    async function deliver(jobId: string, passed: boolean) {
      const block = await rpc.getBlock("latest");
      assert.ok(block);
      const expiresAt = block.timestamp + 120;
      const signature = await verifier.signTypedData(domain, VERDICT_TYPES, {
        jobId,
        specHash,
        deliveryHash,
        reportHash,
        passed,
        expiresAt,
      });
      await (
        await relay.deliver(
          jobId,
          deliveryHash,
          reportHash,
          passed,
          expiresAt,
          signature,
        )
      ).wait();
    }

    const verified = await fund("verified job", false);
    await deliver(verified, true);
    assert.equal((await escrow.jobs(verified)).state, 2n);
    assert.equal(await escrow.credits(provider.address), amount);

    const custom = await fund("buyer-approved job", true);
    await deliver(custom, true);
    const delivered = await escrow.jobs(custom);
    assert.equal(delivered.state, 4n);
    assert.equal(delivered.deliveryHash, deliveryHash);
    assert.equal(await escrow.credits(provider.address), amount);
    await assert.rejects(relay.accept.staticCall(custom, deliveryHash));
    await assert.rejects(
      escrow.accept.staticCall(custom, id("different result")),
    );
    await (await escrow.accept(custom, deliveryHash)).wait();
    assert.equal(await escrow.credits(provider.address), 2n * amount);
    await assert.rejects(escrow.accept.staticCall(custom, deliveryHash));

    const failed = await fund("failed verification", true);
    await deliver(failed, false);
    assert.equal((await escrow.jobs(failed)).state, 3n);
    assert.equal(await escrow.credits(buyer.address), amount);

    const expired = await fund("expired delivery", false);
    const unapproved = await fund("expired review", true);
    await deliver(unapproved, true);
    const review = await escrow.jobs(unapproved);
    await assert.rejects(relay.recover.staticCall(unapproved));
    await rpc.send("evm_setNextBlockTimestamp", [
      Number(review.reviewDeadline),
    ]);
    await rpc.send("evm_mine", []);
    await assert.rejects(escrow.accept.staticCall(unapproved, deliveryHash));
    await (await relay.recover(unapproved)).wait();
    await (await relay.recover(expired)).wait();
    await assert.rejects(relay.recover.staticCall(unapproved));
    assert.equal(await escrow.credits(buyer.address), 3n * amount);

    const recipientBalance = await rpc.getBalance(submitter.address);
    await (await seller.withdrawTo(submitter.address)).wait();
    assert.equal(
      await rpc.getBalance(submitter.address),
      recipientBalance + 2n * amount,
    );
    await (await escrow.withdraw()).wait();
    assert.equal(await rpc.getBalance(address), 0n);
  } finally {
    rpc.destroy();
    await connection.close();
  }
});

test("Mainnet case progress places a custom result in buyer review before payout", () => {
  const task = customTask.parse({
    kind: "custom",
    serviceId: "10000000-0000-4000-8000-000000000001",
    title: "Synthetic order",
    definition: {
      priceQie: "0.0001",
      deliveryMinutes: 5,
      inputFields: [],
      outputFields: [],
    },
    input: {},
  });
  const buyer = "0x" + "1".repeat(40);
  const provider = "0x" + "2".repeat(40);
  const order = newPilot(
    buyer,
    provider,
    mainnetCheckout.verifier,
    task,
    mainnetCheckout.escrow,
    2,
  );
  const agreement = mainnetAgreement(order);
  assert.equal(agreement.approvalRequired, true);
  assert.equal(agreement.amount, parseEther("0.0001"));
  applyMainnetReceipt(order, id("fund"), 100, 1);
  assert.equal(order.step, "generate");
  assert.equal(
    order.receipts[0].jobId,
    marketplaceOrderId(buyer, order.cases[0].id),
  );
  assert.notEqual(order.receipts[0].jobId, order.cases[0].id);
  order.step = "submit";
  applyMainnetReceipt(order, id("deliver"), 102, 4);
  assert.equal(order.step, "settle");
  assert.equal(order.cases[0].outcome, undefined);
  applyMainnetReceipt(order, id("accept"), 103, 2);
  assert.equal(order.step, "done");
  assert.equal(order.cases[0].outcome, "Payment allocated");
});

test("versioned LP orders settle automatically and invalid LP evidence cannot release payment", async () => {
  const base = {
    kind: "custom",
    serviceId: lpListingIds.trade,
    title: "Pool Trade Impact Analysis",
    definition: {
      priceQie: "0.25",
      deliveryMinutes: 10,
      inputFields: [],
      outputFields: [],
    },
    input: {},
  };
  const legacy = customTask.parse(base);
  const task = customTask.parse({ ...base, settlement: lpVerifiedRelease });
  const order = newPilot(
    "0x" + "1".repeat(40),
    "0x" + "2".repeat(40),
    mainnetCheckout.verifier,
    task,
    mainnetCheckout.escrow,
    2,
  );
  assert.equal(
    mainnetAgreement({ ...order, task: legacy }).approvalRequired,
    true,
  );
  assert.equal(mainnetAgreement(order).approvalRequired, false);
  assert.notEqual(
    mainnetAgreement(order).specHash,
    mainnetAgreement({ ...order, task: legacy }).specHash,
  );
  assert.equal(
    customTask.safeParse({
      ...task,
      serviceId: "10000000-0000-4000-8000-000000000001",
    }).success,
    false,
  );
  const proof = await attestPilot(
    new Wallet(Wallet.createRandom().privateKey),
    mainnetCheckout.escrow,
    id("LP order"),
    { kind: "custom", result: { analysis: "Looks valid" } },
    task,
  );
  assert.equal(proof.verdict.passed, false);
  assert.equal(
    proof.report.checks.find((check) => check.id === "lp-reproduction")?.passed,
    false,
  );
  applyMainnetReceipt(order, id("fund LP"), 100, 1);
  order.step = "submit";
  applyMainnetReceipt(order, id("settle LP"), 102, 2);
  assert.equal(order.step, "done");
  assert.equal(order.cases[0].outcome, "Payment allocated");
  assert.deepEqual(
    [641515262n, 6415152627n, 64151526275n, 46n, 1n, 0n].map(roundLpAmount),
    [500000000n, 5000000000n, 50000000000n, 20n, 1n, 0n],
  );
});

test("verified QIE listings opt in on new orders and preserve existing buyer approval", () => {
  for (const { id: serviceId, title } of Object.values(qieReportServices)) {
    const base = {
      kind: "custom",
      serviceId,
      title,
      definition: {
        priceQie: "0.20",
        deliveryMinutes: 10,
        inputFields: [],
        outputFields: [],
      },
      input: {},
    };
    const prior = customTask.parse(base);
    const task = customTask.parse({ ...base, settlement: qieReportRelease });
    const order = newPilot(
      "0x" + "1".repeat(40),
      "0x" + "2".repeat(40),
      mainnetCheckout.verifier,
      task,
      mainnetCheckout.escrow,
      2,
    );
    assert.equal(mainnetAgreement(order).approvalRequired, false);
    assert.equal(
      mainnetAgreement({ ...order, task: prior }).approvalRequired,
      true,
    );
    assert.notEqual(
      mainnetAgreement(order).specHash,
      mainnetAgreement({ ...order, task: prior }).specHash,
    );
    applyMainnetReceipt(order, id("fund"), 100, 1);
    order.step = "submit";
    applyMainnetReceipt(order, id("deliver"), 102, 2);
    assert.equal(order.step, "done");
    assert.equal(
      customTask.safeParse({ ...task, title: "Unrelated service" }).success,
      false,
    );
    assert.equal(
      customTask.safeParse({
        ...task,
        serviceId: "10000000-0000-4000-8000-000000000001",
      }).success,
      false,
    );
  }
});

test("new custom listings settle automatically only when their agreed output checks pass", async () => {
  const serviceId = "10000000-0000-4000-8000-000000000001";
  const field = {
    name: "address",
    type: "string",
    required: true,
    description: "",
  };
  const settlement = defaultMainnetCustomSettlement(serviceId);
  const task = customTask.parse({
    kind: "custom",
    serviceId,
    title: "New custom service",
    definition: {
      priceQie: "0.20",
      deliveryMinutes: 10,
      inputFields: [field],
      outputFields: [{ ...field, matchesInput: "address" }],
    },
    input: { address: "approved address" },
    settlement,
  });
  const order = newPilot(
    "0x" + "1".repeat(40),
    "0x" + "2".repeat(40),
    mainnetCheckout.verifier,
    task,
    mainnetCheckout.escrow,
    2,
  );
  assert.equal(mainnetAgreement(order).approvalRequired, false);
  assert.equal(
    mainnetAgreement({
      ...order,
      task: customTask.parse({ ...task, settlement: undefined }),
    }).approvalRequired,
    true,
  );
  assert.equal(
    customTask.safeParse({ ...task, serviceId: lpListingIds.trade }).success,
    false,
  );
  assert.equal(
    customTask.safeParse({ ...task, serviceId: qieReportServices.wallet.id })
      .success,
    false,
  );

  const signer = new Wallet(Wallet.createRandom().privateKey);
  for (const [address, passed] of [
    ["approved address", true],
    ["other address", false],
  ] as const) {
    const proof = await attestPilot(
      signer,
      mainnetCheckout.escrow,
      id("new custom order"),
      {
        kind: "custom",
        result: { address },
      },
      task,
    );
    assert.equal(proof.verdict.passed, passed);
  }
});
