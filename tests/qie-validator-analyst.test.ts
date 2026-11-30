import assert from "node:assert/strict";
import test from "node:test";
import { analyzeValidator } from "../examples/qie-validator-analyst";
import { operatorAddress } from "../examples/qie-validator-source";

const address = "qievaloper1pjgznulqvjdqwm3w2dql26d2zzuusgl6wn230y";
const consensus = "qievalcons1zzd66rr9yg8xckcuu2f2ypaxceh8tw23p6jssv";
const evidence: Parameters<typeof analyzeValidator>[0] = {
  record: {
    operator_address: address,
    consensus_pubkey: {
      "@type": "/cosmos.crypto.ed25519.PubKey",
      key: "g+r8++1nU03lVqTNi0p2dUOTdWk23YjjR6ht0j4k0zc=",
    },
    description: { moniker: "Test validator" },
    status: "BOND_STATUS_BONDED",
    jailed: false,
    tokens: "10000000000000000000",
    commission: { commission_rates: { rate: "0.10", max_rate: "0.20" } },
  },
  consensus,
  block: {
    chain_id: "qie_1990-1",
    height: "12274317",
    time: "2026-11-30T05:11:10Z",
  },
  set: [
    { address: consensus, voting_power: "10" },
    { address: "peer", voting_power: "30" },
  ],
  policy: { signed_blocks_window: "10000", min_signed_per_window: "0.90" },
  signing: {
    address: consensus,
    missed_blocks_counter: "97",
    index_offset: "10000",
    jailed_until: "1970-01-01T00:00:00Z",
    tombstoned: false,
  },
  slashes: null,
  firstSlashBlock: "12174318",
  sources: { staking: "", signing: "", slashHistory: "", votingPower: "" },
};

test("validator address validates the prefix and checksum", () => {
  assert.equal(operatorAddress(address.toUpperCase()), address);
  assert.throws(() => operatorAddress(consensus), /qievaloper1/);
  assert.throws(
    () => operatorAddress(address.slice(0, -1) + "q"),
    /qievaloper1/,
  );
});

test("active validator signing and voting power use their respective denominators", () => {
  const result = analyzeValidator(evidence);
  assert.equal(result.signingWindow.signedPercent, 99.03);
  assert.equal(result.signingWindow.additionalMissesBeforeBelowMinimum, 903);
  assert.deepEqual(result.votingPower, {
    activeValidators: 2,
    rank: 2,
    sharePercent: 25,
  });
  assert.equal(result.slashHistory.distributionSlashRecords, null);
});

test("an incomplete or inactive signing window never displays a full-window rate", () => {
  const signing = { ...evidence.signing!, index_offset: "99" };
  assert.equal(
    analyzeValidator({ ...evidence, signing }).signingWindow.signedPercent,
    null,
  );
  const record = {
    ...evidence.record,
    status: "BOND_STATUS_UNBONDING" as const,
    jailed: true,
  };
  const result = analyzeValidator({
    ...evidence,
    record,
    set: evidence.set!.slice(1),
  });
  assert.equal(result.signingWindow.signedPercent, null);
  assert.equal(result.votingPower?.sharePercent, 0);
  assert.match(result.analysis, /currently jailed/);
});
