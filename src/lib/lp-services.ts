export const lpListingIds = {
  trade: "7a2acc46-6b9d-4761-828c-e018fb0df3db",
  safety: "e6dac0b6-fd84-450e-87e5-0f94cd448db6",
} as const;

export const lpVerifiedRelease = "lp-verified-v1";

export function lpServiceKind(id: string) {
  if (id === lpListingIds.trade) return "trade";
  if (id === lpListingIds.safety) return "safety";
  return null;
}

export const uniswapV3Deployments = {
  ethereum: [
    "0x1F98431c8aD98523631AE4a59f267346ea31F984",
    "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
  ],
  base: [
    "0x33128a8fC17869897dcE68Ed026d694621f6FDfD",
    "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
  ],
  arbitrum: [
    "0x1F98431c8aD98523631AE4a59f267346ea31F984",
    "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
  ],
  bsc: [
    "0xdB1d10011AD0Ff90774D0C6Bb92e5C5c8b4461F7",
    "0x78D78E420Da98ad378D7799bE8f4AF69033EB077",
  ],
} as const;

export function tradeDeployment(network: string) {
  return Object.hasOwn(uniswapV3Deployments, network)
    ? uniswapV3Deployments[network as keyof typeof uniswapV3Deployments]
    : undefined;
}

export type LpPoolChoice = {
  network: "ethereum" | "base" | "arbitrum" | "bsc" | "polygon";
  address: string;
  protocol: string;
  tokens: { address: string; symbol: string }[];
};
