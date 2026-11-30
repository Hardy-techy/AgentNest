import { formatUnits, parseUnits } from "ethers";
import { z } from "zod";
import { customDelivery, customTask } from "../src/lib/custom-service";
import { validatorEvidence } from "./qie-validator-source";

export const serviceName = "Delegation Readiness Review";
const statuses = {
  BOND_STATUS_BONDED: "Bonded",
  BOND_STATUS_UNBONDING: "Unbonding",
  BOND_STATUS_UNBONDED: "Unbonded",
} as const;
const percent = (ratio: string) => Number(ratio) * 100;
const share = (amount: bigint, total: bigint) =>
  Number((amount * 1_000_000n + total / 2n) / total) / 10_000;

export function analyzeValidator(
  evidence: Awaited<ReturnType<typeof validatorEvidence>>,
) {
  const { record, consensus, block, set, policy, signing, slashes } = evidence;
  const active = record.status === "BOND_STATUS_BONDED" && !record.jailed;
  const power = set?.find((entry) => entry.address === consensus);
  const totalPower =
    set?.reduce((sum, entry) => sum + BigInt(entry.voting_power), 0n) ?? 0n;
  const votingPower =
    set && totalPower > 0n && Boolean(power) === active
      ? {
          activeValidators: set.length,
          rank: power
            ? 1 +
              set.filter(
                (entry) =>
                  BigInt(entry.voting_power) > BigInt(power.voting_power),
              ).length
            : null,
          sharePercent: power
            ? share(BigInt(power.voting_power), totalPower)
            : 0,
        }
      : null;

  const window = BigInt(policy?.signed_blocks_window ?? 0);
  const missed = signing ? BigInt(signing.missed_blocks_counter) : null;
  const windowCovered =
    active &&
    signing &&
    window > 0n &&
    BigInt(signing.index_offset) >= window &&
    missed !== null &&
    missed <= window;
  const scaledMinimum = policy
    ? window * parseUnits(policy.min_signed_per_window, 18)
    : 0n;
  const scale = 10n ** 18n;
  const maxMissed =
    window > 0n && scaledMinimum % scale === 0n
      ? Number(window - scaledMinimum / scale)
      : null;
  const signingWindow = {
    windowBlocks: policy ? Number(window) : null,
    minimumSigningPercent: policy
      ? percent(policy.min_signed_per_window)
      : null,
    missedBlocks: windowCovered ? Number(missed) : null,
    signedPercent: windowCovered ? share(window - missed, window) : null,
    additionalMissesBeforeBelowMinimum:
      windowCovered && maxMissed !== null
        ? Math.max(0, maxMissed - Number(missed))
        : null,
  };

  const commissionPercent = percent(record.commission.commission_rates.rate);
  const jailEnd = signing?.jailed_until;
  const jailUntilUtc = jailEnd && Date.parse(jailEnd) > 0 ? jailEnd : null;
  const signingFinding =
    signingWindow.missedBlocks === null
      ? "A full active signing window could not be confirmed."
      : `Missed ${signingWindow.missedBlocks.toLocaleString("en-US")} of ${signingWindow.windowBlocks?.toLocaleString("en-US")} blocks in the protocol signing window (${signingWindow.signedPercent}% signed).`;
  const concentrationFinding = votingPower?.rank
    ? `It ranks ${votingPower.rank} of ${votingPower.activeValidators} by voting power, with a ${votingPower.sharePercent}% share.`
    : votingPower
      ? "It has no voting power in the sampled active set."
      : "Voting-power coverage is unavailable for this snapshot.";
  const statusFinding = signing?.tombstoned
    ? "The consensus key is tombstoned."
    : record.jailed
      ? "The validator is currently jailed."
      : active
        ? "The validator is active."
        : "The validator is outside the active set.";
  const slack = signingWindow.additionalMissesBeforeBelowMinimum;
  const signingThreshold = signingWindow.minimumSigningPercent;
  const signedPercent = signingWindow.signedPercent;
  const thresholdFinding =
    signedPercent === null || signingThreshold === null
      ? ""
      : signedPercent < signingThreshold
        ? ` The observed rate is below the protocol's ${signingThreshold}% minimum.`
        : ` The observed rate meets the protocol's ${signingThreshold}% minimum.`;
  const findings = [
    { title: "Validator status", evidence: statusFinding },
    {
      title: "Block signing",
      evidence:
        signingFinding +
        thresholdFinding +
        (slack === null
          ? ""
          : ` The current missed-block count is ${slack.toLocaleString("en-US")} misses away from the maximum allowed in this rolling window.`),
    },
    { title: "Voting power", evidence: concentrationFinding },
    {
      title: "Delegation commission",
      evidence: `The validator charges ${commissionPercent}% of staking rewards as commission. Its registered maximum is ${percent(record.commission.commission_rates.max_rate)}%.`,
    },
  ];
  if (slashes?.slashes.length)
    findings.push({
      title: "Slash records",
      evidence: `The distribution module returned ${slashes.slashes.length} slash records in the checked range.`,
    });

  return {
    service: serviceName,
    network: "QIE Mainnet",
    analysis: [
      statusFinding,
      signingFinding + thresholdFinding,
      concentrationFinding,
      `Commission is ${commissionPercent}%.`,
    ].join(" "),
    validator: {
      name: record.description.moniker,
      operatorAddress: record.operator_address,
      consensusAddress: consensus,
      bondStatus: statuses[record.status],
      jailed: record.jailed,
      tombstoned: signing?.tombstoned ?? null,
      recordedJailEndUtc: jailUntilUtc,
      stakeQie: formatUnits(record.tokens, 18),
      commissionPercent,
    },
    signingWindow,
    votingPower,
    slashHistory: {
      coverage: !slashes
        ? "Unavailable"
        : slashes.pagination.next_key
          ? "Partial"
          : "Queried range",
      fromBlock: evidence.firstSlashBlock,
      throughBlock: block.height,
      distributionSlashRecords: slashes?.slashes.length ?? null,
      largestRecordedSlashPercent: slashes?.slashes.length
        ? Math.max(...slashes.slashes.map((event) => percent(event.fraction)))
        : null,
    },
    findings,
    evidence: {
      observedAtBlock: block.height,
      blockTimeUtc: block.time,
      ...evidence.sources,
    },
  };
}

export async function deliver(raw: unknown) {
  const task = customTask.parse(raw);
  if (task.title !== serviceName)
    throw new Error("This worker is configured for " + serviceName + ".");
  const { validatorAddress } = z
    .strictObject({
      validatorAddress: z.string().trim().min(1).max(90),
    })
    .parse(task.input);
  return customDelivery.parse({
    kind: "custom",
    result: analyzeValidator(await validatorEvidence(validatorAddress)),
  });
}
