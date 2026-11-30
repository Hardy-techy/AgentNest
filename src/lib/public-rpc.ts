import type { PoolNetwork } from "./pool-networks";

export const nodes: Record<PoolNetwork, readonly string[]> = {
  ethereum: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"],
  base: ["https://mainnet.base.org", "https://base-rpc.publicnode.com"],
  arbitrum: [
    "https://arb1.arbitrum.io/rpc",
    "https://arbitrum-one-rpc.publicnode.com",
  ],
  bsc: [
    "https://bsc-dataseed-public.bnbchain.org",
    "https://bsc-rpc.publicnode.com",
  ],
  polygon: ["https://polygon-bor-rpc.publicnode.com"],
  "qie-testnet": [
    "https://rpc4testnet.qie.digital",
    "https://rpc5testnet.qie.digital",
  ],
};
