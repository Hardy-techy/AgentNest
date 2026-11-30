export const QUOTE_TYPES = {
  Quote: [
    { name: "jobId", type: "bytes32" },
    { name: "specHash", type: "bytes32" },
    { name: "provider", type: "address" },
    { name: "price", type: "uint256" },
    { name: "bond", type: "uint256" },
    { name: "penalty", type: "uint256" },
    { name: "deliveryDeadline", type: "uint64" },
    { name: "verificationDeadline", type: "uint64" },
    { name: "expiresAt", type: "uint64" },
  ],
};
export const VERDICT_TYPES = {
  Verdict: [
    { name: "jobId", type: "bytes32" },
    { name: "specHash", type: "bytes32" },
    { name: "deliveryHash", type: "bytes32" },
    { name: "reportHash", type: "bytes32" },
    { name: "passed", type: "bool" },
    { name: "expiresAt", type: "uint64" },
  ],
};
