import assert from "node:assert/strict";
import { test } from "node:test";
import { Interface } from "ethers";
import { verifyNativeCheckpoint } from "../src/lib/case-checkpoint";
import {
  migrateCaseBackups,
  caseTransaction,
  rememberCaseTransaction,
} from "../src/lib/case-recovery";
import { compileNativeOrders } from "../src/lib/compiler";
import { newPilot, nativeOrderTerms } from "../src/lib/qie-pilot";
import { commitments, QIE_TESTNET, sampleCatalog } from "../src/lib/qie-spec";

const buyer = "0x1000000000000000000000000000000000000001";
const provider = "0x2000000000000000000000000000000000000002";
const verifier = "0x3000000000000000000000000000000000000003";
const escrow = "0x4000000000000000000000000000000000000004";
const hash = "0x" + "ab".repeat(32);

test("a confirmed funding checkpoint is built from the assigned escrow and receipt", async () => {
  const snapshot = newPilot(
    buyer,
    provider,
    verifier,
    sampleCatalog,
    escrow,
    2,
  );
  const funded = structuredClone(snapshot);
  const pending = structuredClone(snapshot);
  const id = snapshot.cases[0].id;
  const { amount, duration } = nativeOrderTerms(sampleCatalog);
  const { specHash } = commitments(sampleCatalog);
  const iface = new Interface(compileNativeOrders().abi);
  const blockHash = "0x" + "cd".repeat(32);
  pending.pending = { hash, recover: false };
  funded.step = "generate";
  funded.receipts.push({ label: "Fund order", hash, block: 9, jobId: id });
  const fakeRpc = {
    send: async () => QIE_TESTNET,
    getTransaction: async () => ({
      to: escrow,
      from: buyer,
      value: amount,
      blockNumber: 9,
      blockHash,
      data: iface.encodeFunctionData("fund", [
        id,
        specHash,
        provider,
        duration,
      ]),
    }),
    getTransactionReceipt: async () => ({
      hash,
      status: 1,
      blockNumber: 9,
      blockHash,
      logs: [
        {
          address: escrow,
          ...iface.encodeEventLog(iface.getEvent("Funded")!, [
            id,
            buyer,
            provider,
            specHash,
            amount,
          ]),
        },
      ],
    }),
    getBlock: async () => ({ hash: blockHash, timestamp: 10_000 - duration }),
    call: async ({ data }: { data?: unknown }) =>
      data === iface.encodeFunctionData("verifier")
        ? iface.encodeFunctionResult("verifier", [verifier])
        : iface.encodeFunctionResult("jobs", [
            buyer,
            provider,
            specHash,
            10_000,
            1,
            amount,
          ]),
  } as unknown as Parameters<typeof verifyNativeCheckpoint>[3];
  assert.deepEqual(
    await verifyNativeCheckpoint(snapshot, pending, buyer, fakeRpc, {
      openCheckout: escrow,
    }),
    pending,
  );
  assert.deepEqual(
    await verifyNativeCheckpoint(pending, funded, provider, fakeRpc, {
      openCheckout: escrow,
    }),
    funded,
  );
  const wrongBlock = structuredClone(funded);
  wrongBlock.receipts[0].block += 1;
  await assert.rejects(
    verifyNativeCheckpoint(pending, wrongBlock, buyer, fakeRpc, {
      openCheckout: escrow,
    }),
    /does not match/,
  );
  await assert.rejects(
    verifyNativeCheckpoint(
      pending,
      funded,
      buyer,
      {
        ...fakeRpc,
        getBlock: async () =>
          ({ hash, timestamp: 10_000 - duration }) as Awaited<
            ReturnType<typeof fakeRpc.getBlock>
          >,
      },
      { openCheckout: escrow },
    ),
    /does not match/,
  );
});

test("browser recovery migrates old backups to public hashes and removes private payloads", () => {
  const values: Record<string, string> = {
    "agentcourt.shared.backup.funded": JSON.stringify({
      base: { task: "synthetic private input" },
      proposed: {
        pending: { hash },
        cases: [{ output: "synthetic private output" }],
      },
    }),
    "agentcourt.shared.backup.failed": "{invalid-json",
    "agentcourt.shared.backup.unfunded": JSON.stringify({
      proposed: { task: "synthetic private input" },
    }),
  };
  const storage = Object.defineProperties(values, {
    getItem: { value: (key: string) => values[key] ?? null },
    setItem: {
      value: (key: string, value: string) => {
        values[key] = value;
      },
    },
    removeItem: {
      value: (key: string) => {
        delete values[key];
      },
    },
  }) as unknown as Storage;
  migrateCaseBackups(storage);
  assert.deepEqual(Object.values(values), [hash]);
  assert.equal(caseTransaction(storage, "funded"), hash);
  rememberCaseTransaction(storage, "funded");
  assert.deepEqual(Object.values(values), []);
});
