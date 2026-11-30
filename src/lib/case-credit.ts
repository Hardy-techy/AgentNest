export function canClaimCaseCredit(
  checkout: string | undefined,
  outcome: string | undefined,
  role: "buyer" | "provider",
) {
  // Legacy TEST orders may also return a provider bond or unused buyer budget.
  if (checkout !== "native") return true;
  if (outcome === "Payment allocated") return role === "provider";
  if (outcome === "Refund allocated" || outcome === "Deadline recovery")
    return role === "buyer";
  return false;
}
