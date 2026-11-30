import type { JobDelivery, Pilot } from "@/lib/qie-pilot";

const stages = {
  token: "Set up escrow",
  escrow: "Set up escrow",
  transfer: "Set up escrow",
  approve: "Fund the case",
  fund: "Fund the case",
  bond: "Confirm the quote",
  quote: "Confirm the quote",
  assign: "Confirm the quote",
  generate: "Prepare the delivery",
  submit: "Prepare the delivery",
  settle: "Review and settle",
  recover: "Recover the escrow",
  done: "Closed",
};

export function caseStatus(
  pilot: Pilot<JobDelivery>,
  role?: "buyer" | "provider",
) {
  const outcome = pilot.cases.at(-1)?.outcome;
  if (outcome === "Payment allocated") return "Verified and paid";
  if (outcome === "Refund allocated" || outcome === "Deadline recovery")
    return role === "provider" ? "Refunded to buyer" : "Refund allocated";
  return outcome ?? stages[pilot.step];
}
