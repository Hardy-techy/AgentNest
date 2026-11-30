import assert from "node:assert/strict";
import { test } from "node:test";
import { executionSnapshot } from "../src/lib/funded-execution";
import { executeRecipe } from "../src/lib/executor";
import { sampleCatalog } from "../src/lib/qie-spec";
import { PublicHttpError } from "../src/lib/public-http-error";

const provider = "0x1000000000000000000000000000000000000001";
const buyer = "0x2000000000000000000000000000000000000002";
const escrow = "0x3000000000000000000000000000000000000003";
const verifier = "0x4000000000000000000000000000000000000004";
const jobId = "0x" + "ab".repeat(32);
const task = sampleCatalog;
const delivery = executeRecipe(task.input, task.recipe);
const snapshot = {
  checkout: "native",
  nativeVersion: 2,
  escrow,
  provider,
  buyer,
  verifier,
  task,
  step: "generate",
  cases: [{ id: jobId }],
};
const denied = (error: unknown) =>
  error instanceof PublicHttpError && error.status === 403;

test("delivery requires the assigned wallet and the saved order terms", () => {
  const request = { action: "deliver", task, alterPrice: false } as const;
  assert.equal(
    executionSnapshot(snapshot, request, provider).task.title,
    task.title,
  );
  assert.throws(() => executionSnapshot(snapshot, request, buyer), denied);
  assert.throws(
    () =>
      executionSnapshot(snapshot, { ...request, alterPrice: true }, provider),
    denied,
  );
  assert.throws(
    () =>
      executionSnapshot(
        snapshot,
        { ...request, task: { ...task, input: "different input" } },
        provider,
      ),
    denied,
  );
});

test("verification uses the saved job, escrow, and delivery at the submit step", () => {
  const request = { action: "verify", task, jobId, escrow, delivery } as const;
  const submitted = {
    ...snapshot,
    step: "submit",
    cases: [{ id: jobId, output: { delivery } }],
  };
  assert.equal(executionSnapshot(submitted, request, provider).escrow, escrow);
  assert.throws(() => executionSnapshot(snapshot, request, provider), denied);
  assert.throws(
    () => executionSnapshot(submitted, { ...request, escrow: buyer }, provider),
    denied,
  );
  assert.throws(
    () =>
      executionSnapshot(
        submitted,
        { ...request, delivery: { ...delivery, products: [] } },
        provider,
      ),
    denied,
  );
});
