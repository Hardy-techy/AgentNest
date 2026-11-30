import { FetchRequest, JsonRpcProvider, Wallet } from "ethers";
import { mainnetCheckout, verifyMainnetCheckout } from "./qie-mainnet-checkout";
import { marketplaceQieNetwork, qieMainnet } from "./qie-networks";
import { PublicHttpError } from "./public-http-error";

export function mainnetSettings() {
  const unavailable = () =>
    new PublicHttpError("Mainnet checkout is not configured yet.", 503);
  const ref = process.env.AGENTNEST_MAINNET_PROJECT_REF;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const checkpointCredential = process.env.AGENTNEST_RELAY_DB_KEY;
  const key = process.env.AGENTNEST_MAINNET_VERIFIER_KEY;
  if (
    marketplaceQieNetwork.testnet ||
    !ref ||
    ref === "rwengaeikgmbwrshbwgu" ||
    url !== `https://${ref}.supabase.co` ||
    !checkpointCredential ||
    !/^[0-9a-f]{64}$/.test(checkpointCredential) ||
    !key ||
    !/^0x[0-9a-fA-F]{64}$/.test(key)
  )
    throw unavailable();
  const verifier = new Wallet(key);
  if (verifier.address !== mainnetCheckout.verifier) throw unavailable();
  return { verifier, checkpointCredential };
}

export function mainnetRelayer() {
  const key = process.env.AGENTNEST_MAINNET_RELAYER_KEY;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return undefined;
  const wallet = new Wallet(key);
  return wallet.address !== mainnetSettings().verifier.address
    ? wallet
    : undefined;
}

export function mainnetProvider() {
  const key = process.env.AGENTNEST_MAINNET_PROVIDER_KEY;
  return key && /^0x[0-9a-fA-F]{64}$/.test(key) ? new Wallet(key) : undefined;
}

export async function withMainnetCheckout<T>(
  run: (rpc: JsonRpcProvider, witness: JsonRpcProvider) => Promise<T>,
) {
  const [rpc, witness] = qieMainnet.rpcUrls.slice(0, 2).map((url) => {
    const request = new FetchRequest(url);
    request.timeout = 10_000;
    return new JsonRpcProvider(request, qieMainnet.chainId, {
      staticNetwork: true,
      cacheTimeout: -1,
      batchMaxCount: 1,
    });
  });
  try {
    await verifyMainnetCheckout(rpc, witness);
    return await run(rpc, witness);
  } finally {
    rpc.destroy();
    witness.destroy();
  }
}
