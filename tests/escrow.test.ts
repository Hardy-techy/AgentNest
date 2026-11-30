import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { Contract, Wallet, ZeroHash } from "ethers";
import {
  accounts,
  deployLocal,
  localRpc,
  QUOTE_TYPES,
  units,
  VERDICT_TYPES,
} from "../src/lib/chain";
import { compileContracts } from "../src/lib/compiler";
import { hashText } from "../src/lib/hash";

let chainProcess: ChildProcess;
const rpc = localRpc(18545);
let sequence = 0;

before(
  async () => {
    chainProcess = spawn(
      process.execPath,
      [
        "node_modules/hardhat/dist/src/cli.js",
        "node",
        "--hostname",
        "127.0.0.1",
        "--port",
        "18545",
      ],
      { stdio: "ignore", windowsHide: true },
    );
    for (let attempt = 0; attempt < 120; attempt++) {
      try {
        if ((await rpc.send("eth_chainId", [])) === "0x7a69") return;
      } catch {
        /* Wait for this test's isolated chain. */
      }
      if (chainProcess.exitCode !== null)
        throw new Error("Contract test chain failed to start on port 18545.");
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error("Contract test chain did not become ready.");
  },
  { timeout: 30_000 },
);
after(() => {
  rpc.destroy();
  chainProcess?.kill();
});

async function fixture() {
  const addresses = await deployLocal(rpc);
  const actors = accounts(rpc);
  const compiled = compileContracts();
  const escrow = new Contract(
    addresses.escrowAddress,
    compiled.AgentCourtEscrow.abi,
    actors.buyer,
  );
  const providerEscrow = new Contract(
    addresses.escrowAddress,
    compiled.AgentCourtEscrow.abi,
    actors.provider,
  );
  const token = new Contract(
    addresses.tokenAddress,
    compiled.LocalDollar.abi,
    actors.buyer,
  );
  const providerToken = new Contract(
    addresses.tokenAddress,
    compiled.LocalDollar.abi,
    actors.provider,
  );
  const domain = {
    name: "AgentCourt",
    version: "1",
    chainId: 31337,
    verifyingContract: addresses.escrowAddress,
  };
  const id = hashText(`test-job-${sequence++}`);
  const specHash = hashText("fixed specification");
  const now = (await rpc.getBlock("latest"))!.timestamp;
  await (await token.approve(addresses.escrowAddress, units("5"))).wait();
  await (await escrow.fund(id, specHash, units("5"), now + 1000)).wait();
  const quote = {
    jobId: id,
    specHash,
    provider: actors.provider.address,
    price: units("2.4"),
    bond: units("1"),
    penalty: units(".5"),
    deliveryDeadline: now + 100,
    verificationDeadline: now + 200,
    expiresAt: now + 50,
  };
  async function assign(overrides = {}) {
    const q = { ...quote, ...overrides };
    await (await providerToken.approve(addresses.escrowAddress, q.bond)).wait();
    const signature = await actors.provider.signTypedData(
      domain,
      QUOTE_TYPES,
      q,
    );
    return escrow.assign(
      id,
      q.provider,
      q.price,
      q.bond,
      q.penalty,
      q.deliveryDeadline,
      q.verificationDeadline,
      q.expiresAt,
      signature,
    );
  }
  async function submit() {
    return providerEscrow.submit(id, hashText("output"));
  }
  async function verdict(
    passed = true,
    overrides = {},
    signer = actors.verifier,
    signingDomain = domain,
  ) {
    const v = {
      jobId: id,
      specHash,
      deliveryHash: hashText("output"),
      reportHash: hashText("report"),
      passed,
      expiresAt: now + 190,
      ...overrides,
    };
    const signature = await signer.signTypedData(
      signingDomain,
      VERDICT_TYPES,
      v,
    );
    return escrow.settle(id, v.reportHash, v.passed, v.expiresAt, signature);
  }
  async function conservation(expectedLocked = 0n) {
    const balance = await token.balanceOf(addresses.escrowAddress);
    assert.equal(
      balance,
      (await escrow.credits(actors.buyer.address)) +
        (await escrow.credits(actors.provider.address)) +
        expectedLocked,
    );
  }
  return {
    ...addresses,
    actors,
    escrow,
    providerEscrow,
    token,
    id,
    quote,
    now,
    assign,
    submit,
    verdict,
    conservation,
    domain,
  };
}

test(
  "contract lifecycle and adversarial boundaries",
  { timeout: 120_000 },
  async (t) => {
    await t.test(
      "signed assignment locks bond, success allocates exact amounts, withdrawals cannot repeat",
      async () => {
        const f = await fixture();
        await (await f.assign()).wait();
        await f.conservation(units("3.4"));
        await (await f.submit()).wait();
        await (await f.verdict()).wait();
        assert.equal(
          await f.escrow.credits(f.actors.buyer.address),
          units("2.6"),
        );
        assert.equal(
          await f.escrow.credits(f.actors.provider.address),
          units("3.4"),
        );
        await f.conservation();
        await assert.rejects(f.verdict());
        await (await f.escrow.withdraw()).wait();
        await assert.rejects(f.escrow.withdraw());
        await (await f.providerEscrow.withdraw()).wait();
        await f.conservation();
      },
    );
    await t.test(
      "quality failure refunds buyer without slashing provider bond",
      async () => {
        const f = await fixture();
        await (await f.assign()).wait();
        await (await f.submit()).wait();
        await (await f.verdict(false)).wait();
        assert.equal(
          await f.escrow.credits(f.actors.buyer.address),
          units("5"),
        );
        assert.equal(
          await f.escrow.credits(f.actors.provider.address),
          units("1"),
        );
        await f.conservation();
      },
    );
    await t.test(
      "wrong signer, changed delivery, spec, chain and contract are rejected",
      async () => {
        const f = await fixture();
        await (await f.assign()).wait();
        await (await f.submit()).wait();
        await assert.rejects(f.verdict(true, {}, f.actors.provider));
        await assert.rejects(
          f.verdict(true, { deliveryHash: hashText("changed") }),
        );
        await assert.rejects(f.verdict(true, { specHash: ZeroHash }));
        await assert.rejects(
          f.verdict(true, {}, f.actors.verifier, {
            ...f.domain,
            chainId: 1990,
          }),
        );
        await assert.rejects(
          f.verdict(true, {}, f.actors.verifier, {
            ...f.domain,
            verifyingContract: Wallet.createRandom().address,
          }),
        );
        await (await f.verdict()).wait();
        await f.conservation();
      },
    );
    await t.test(
      "excessive price, invalid deadlines, expired quotes, and unsigned changes are rejected",
      async () => {
        const f = await fixture();
        await assert.rejects(f.assign({ price: units("6") }));
        await assert.rejects(f.assign({ penalty: units("2") }));
        await assert.rejects(f.assign({ verificationDeadline: f.now + 10 }));
        await assert.rejects(f.assign({ expiresAt: f.now - 1 }));
        await assert.rejects(f.assign({ provider: f.actors.verifier.address }));
        await assert.rejects(f.escrow.submit(f.id, hashText("output")));
        await f.conservation(units("5"));
      },
    );
    await t.test(
      "delivery deadline is exclusive and timeout returns penalty only once",
      async () => {
        const f = await fixture();
        await (await f.assign()).wait();
        await assert.rejects(f.escrow.recover(f.id));
        await rpc.send("evm_setNextBlockTimestamp", [f.quote.deliveryDeadline]);
        await rpc.send("evm_mine", []);
        await assert.rejects(f.submit());
        await (await f.escrow.recover(f.id)).wait();
        assert.equal(
          await f.escrow.credits(f.actors.buyer.address),
          units("5.5"),
        );
        assert.equal(
          await f.escrow.credits(f.actors.provider.address),
          units(".5"),
        );
        await assert.rejects(f.escrow.recover(f.id));
        await f.conservation();
      },
    );
    await t.test(
      "verifier outage returns payment and bond; late verdict cannot settle",
      async () => {
        const f = await fixture();
        await (await f.assign()).wait();
        await (await f.submit()).wait();
        await rpc.send("evm_setNextBlockTimestamp", [
          f.quote.verificationDeadline,
        ]);
        await rpc.send("evm_mine", []);
        await assert.rejects(f.verdict());
        await (await f.escrow.recover(f.id)).wait();
        assert.equal(
          await f.escrow.credits(f.actors.buyer.address),
          units("5"),
        );
        assert.equal(
          await f.escrow.credits(f.actors.provider.address),
          units("1"),
        );
        await f.conservation();
      },
    );
    await t.test(
      "buyer cancellation works before assignment, never after assignment",
      async () => {
        const f = await fixture();
        await assert.rejects(f.providerEscrow.cancel(f.id));
        await (await f.escrow.cancel(f.id)).wait();
        assert.equal(
          await f.escrow.credits(f.actors.buyer.address),
          units("5"),
        );
        await f.conservation();
        const assigned = await fixture();
        await (await assigned.assign()).wait();
        await assert.rejects(assigned.escrow.cancel(assigned.id));
      },
    );
  },
);
