import type { PilotConfig } from "./qie-pilot";
import { mainnetCheckout, marketplaceEscrowAbi } from "./qie-mainnet-checkout";
import {
  mainnetRelayer,
  mainnetSettings,
  withMainnetCheckout,
} from "./qie-mainnet-server";

export async function relayDatabaseCredential() {
  return mainnetSettings().checkpointCredential;
}

export async function activeRelayCheckout() {
  return mainnetRelayer()
    ? { escrow: mainnetCheckout.escrow, verifier: mainnetCheckout.verifier }
    : undefined;
}

export async function qieConfig(): Promise<PilotConfig> {
  mainnetSettings();
  await withMainnetCheckout(async () => {});
  const relayCheckout = await activeRelayCheckout();
  return {
    verifier: mainnetCheckout.verifier,
    openCheckout: mainnetCheckout.escrow,
    relayCheckout,
    relayEnabled: Boolean(relayCheckout),
    contracts: {
      AgentNestMarketplaceEscrow: {
        abi: marketplaceEscrowAbi,
        bytecode: "0x",
      },
    },
  };
}
