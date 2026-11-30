import { createHash } from "node:crypto";
import { bech32 } from "@scure/base";
import { z } from "zod";

const api = "https://api.qie.digital/cosmos/";
const chainId = "qie_1990-1";
const uint = z.string().regex(/^\d+$/);
const fraction = z.string().regex(/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/);
const key = z.object({
  "@type": z.literal("/cosmos.crypto.ed25519.PubKey"),
  key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
});
const page = z.object({ next_key: z.string().nullable() });
const validator = z.object({
  operator_address: z.string(),
  consensus_pubkey: key,
  description: z.object({ moniker: z.string() }),
  status: z.enum([
    "BOND_STATUS_BONDED",
    "BOND_STATUS_UNBONDING",
    "BOND_STATUS_UNBONDED",
  ]),
  jailed: z.boolean(),
  tokens: uint,
  commission: z.object({
    commission_rates: z.object({ rate: fraction, max_rate: fraction }),
  }),
});
const params = z.object({
  signed_blocks_window: uint,
  min_signed_per_window: fraction,
});
const signing = z.object({
  address: z.string(),
  missed_blocks_counter: uint,
  index_offset: uint,
  jailed_until: z.string(),
  tombstoned: z.boolean(),
});
const latestBlock = z.object({
  block: z.object({
    header: z.object({
      chain_id: z.literal(chainId),
      height: uint,
      time: z.iso.datetime(),
    }),
  }),
});
const validatorSet = z.object({
  block_height: uint,
  validators: z.array(
    z.object({
      address: z.string(),
      voting_power: uint,
    }),
  ),
  pagination: page,
});
const slashHistory = z.object({
  slashes: z.array(
    z.object({
      validator_period: uint,
      fraction,
    }),
  ),
  pagination: page,
});

export function operatorAddress(value: string) {
  const address = value.trim();
  try {
    const decoded = bech32.decodeToBytes(address);
    if (decoded.prefix === "qievaloper" && decoded.bytes.length === 20)
      return address.toLowerCase();
  } catch {
    // Invalid checksum or Bech32 encoding.
  }
  throw new Error(
    "Enter a QIE validator operator address starting with qievaloper1.",
  );
}

function consensusAddress(publicKey: string) {
  const digest = createHash("sha256")
    .update(Buffer.from(publicKey, "base64"))
    .digest();
  return bech32.encode("qievalcons", bech32.toWords(digest.subarray(0, 20)));
}

async function read<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  let response: Response | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      response = await fetch(new URL(path, api), {
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
        cache: "no-store",
      });
      if (response.status !== 429 && response.status < 500) break;
    } catch (error) {
      if (attempt === 1) throw error;
    }
  }
  if (response?.status === 404)
    throw new Error("The requested QIE chain record could not be found.");
  if (!response?.ok)
    throw new Error("The QIE Cosmos API is temporarily unavailable.");
  return schema.parse(await response.json());
}

export async function validatorEvidence(input: string) {
  const address = operatorAddress(input);
  const [anchor, { validator: record }] = await Promise.all([
    read("base/tendermint/v1beta1/blocks/latest", latestBlock),
    read("staking/v1beta1/validators/" + address, z.object({ validator })),
  ]);
  if (record.operator_address !== address)
    throw new Error("QIE returned a different validator address.");
  const block = anchor.block.header;
  const consensus = consensusAddress(record.consensus_pubkey.key);
  const firstSlashBlock = (
    BigInt(block.height) > 100_000n ? BigInt(block.height) - 99_999n : 1n
  ).toString();
  const slashPath = `distribution/v1beta1/validators/${address}/slashes?starting_height=${firstSlashBlock}&ending_height=${block.height}&pagination.limit=100`;

  const [set, policy, info, slashes] = await Promise.all([
    read(
      `base/tendermint/v1beta1/validatorsets/${block.height}?pagination.limit=500`,
      validatorSet,
    ).catch(() => null),
    read("slashing/v1beta1/params", z.object({ params })).catch(() => null),
    read(
      "slashing/v1beta1/signing_infos/" + consensus,
      z.object({ val_signing_info: signing }),
    ).catch(() => null),
    read(slashPath, slashHistory).catch(() => null),
  ]);

  return {
    record,
    consensus,
    block,
    set:
      set?.block_height === block.height && !set.pagination.next_key
        ? set.validators
        : null,
    policy: policy?.params ?? null,
    signing:
      info?.val_signing_info.address === consensus
        ? info.val_signing_info
        : null,
    slashes,
    firstSlashBlock,
    sources: {
      staking: api + "staking/v1beta1/validators/" + address,
      signing: api + "slashing/v1beta1/signing_infos/" + consensus,
      slashHistory: api + slashPath,
      votingPower:
        api +
        `base/tendermint/v1beta1/validatorsets/${block.height}?pagination.limit=500`,
    },
  };
}
