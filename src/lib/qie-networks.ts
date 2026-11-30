const nativeDecimals = 18;

export const qieTestnet = {
  chainId: 1983,
  name: "QIE Testnet",
  nativeCurrency: { name: "QIE", symbol: "QIE", decimals: nativeDecimals },
  explorer: "https://testnet.qie.digital",
  rpcUrls: [
    "https://rpc4testnet.qie.digital",
    "https://rpc5testnet.qie.digital",
    "https://rpc2testnet.qie.digital",
  ],
  testnet: true,
} as const;

export const qieMainnet = {
  chainId: 1990,
  name: "QIE Mainnet",
  nativeCurrency: { name: "QIE", symbol: "QIEV3", decimals: nativeDecimals },
  explorer: "https://mainnet.qie.digital",
  rpcUrls: [
    "https://rpc1mainnet.qie.digital",
    "https://rpc5mainnet.qie.digital",
    "https://rpc4mainnet.qie.digital",
  ],
  testnet: false,
} as const;

export type QieNetwork = typeof qieTestnet | typeof qieMainnet;

export const marketplaceQieNetwork: QieNetwork = qieMainnet;
export const marketplaceQieLabel = "QIE";
