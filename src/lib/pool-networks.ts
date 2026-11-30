import { z } from "zod";

export const marketNetworks = {
  ethereum: { name: "Ethereum", chainId: 1, explorer: "https://etherscan.io" },
  base: { name: "Base", chainId: 8453, explorer: "https://basescan.org" },
  arbitrum: {
    name: "Arbitrum One",
    chainId: 42161,
    explorer: "https://arbiscan.io",
  },
  bsc: {
    name: "BNB Smart Chain",
    chainId: 56,
    explorer: "https://bscscan.com",
  },
  polygon: {
    name: "Polygon PoS",
    chainId: 137,
    explorer: "https://polygonscan.com",
  },
} as const;

export const marketNetwork = z.enum(
  Object.keys(marketNetworks) as [
    keyof typeof marketNetworks,
    ...Array<keyof typeof marketNetworks>,
  ],
);
export const poolNetwork = z.union([marketNetwork, z.literal("qie-testnet")]);
export type PoolNetwork = z.infer<typeof poolNetwork>;
export const poolNetworks = {
  ...marketNetworks,
  "qie-testnet": {
    name: "QIE Testnet",
    chainId: 1983,
    explorer: "https://testnet.qie.digital",
  },
};

export type MarketPool = {
  network: keyof typeof marketNetworks;
  dex: string;
  pair: string;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  priceUsd: string | null;
  buys24h: number | null;
  sells24h: number | null;
  sourceUrl: string;
};
