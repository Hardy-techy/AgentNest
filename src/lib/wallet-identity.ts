import { getAddress } from "ethers";
import type { User } from "@supabase/supabase-js";
import { marketplaceQieNetwork } from "./qie-networks";

export function walletLoginMessage(
  address: string,
  url: string,
  now = new Date(),
  chainId = marketplaceQieNetwork.chainId,
) {
  const page = new URL(url);
  if (page.protocol !== "https:" && page.hostname !== "localhost")
    throw new Error("Open the local application at localhost to sign in.");
  return [
    page.host + " wants you to sign in with your Ethereum account:",
    getAddress(address).toLowerCase(),
    "",
    "Sign in to AgentCourt to access your services and private cases.",
    "",
    "URI: " + page.href,
    "Version: 1",
    "Chain ID: " + chainId,
    "Nonce: " + crypto.randomUUID().replaceAll("-", ""),
    "Issued At: " + now.toISOString(),
    "Expiration Time: " + new Date(now.getTime() + 300000).toISOString(),
  ].join("\n");
}

/** Auth identity records are trusted. Editable user metadata is excluded. */
export function walletAddress(
  user?: Pick<User, "identities"> | null,
): string | undefined {
  for (const identity of user?.identities ?? []) {
    if (identity.provider !== "web3") continue;
    for (const subject of [identity.identity_data?.sub, identity.id]) {
      if (typeof subject !== "string") continue;
      const match = /^web3:ethereum:(0x[0-9a-fA-F]{40})$/.exec(subject);
      if (match) {
        try {
          return getAddress(match[1]);
        } catch {
          /* Invalid address. */
        }
      }
    }
  }
}
