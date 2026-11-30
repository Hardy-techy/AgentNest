import assert from "node:assert/strict";
import { test } from "node:test";
import { canClaimCaseCredit } from "../src/lib/case-credit";

test("native refunds belong only to the buyer, successful payments only to provider", () => {
  for (const outcome of ["Refund allocated", "Deadline recovery"]) {
    assert.equal(canClaimCaseCredit("native", outcome, "buyer"), true);
    assert.equal(canClaimCaseCredit("native", outcome, "provider"), false);
  }
  assert.equal(
    canClaimCaseCredit("native", "Payment allocated", "provider"),
    true,
  );
  assert.equal(
    canClaimCaseCredit("native", "Payment allocated", "buyer"),
    false,
  );
  for (const role of ["buyer", "provider"] as const) {
    assert.equal(canClaimCaseCredit("native", undefined, role), false);
    assert.equal(canClaimCaseCredit("native", "unexpected", role), false);
  }
});
