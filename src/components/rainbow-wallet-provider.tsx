"use client";

import "@rainbow-me/rainbowkit/styles.css";
import {
  darkTheme,
  getDefaultConfig,
  lightTheme,
  RainbowKitProvider,
} from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { defineChain, http } from "viem";
import { WagmiProvider } from "wagmi";
import { disconnect, getAccount, watchAccount } from "wagmi/actions";
import { marketplaceQieNetwork } from "@/lib/qie-networks";
import { registerWalletConnection } from "@/lib/wallet";

const projectId = process.env.NEXT_PUBLIC_REOWN_PROJECT_ID?.trim();
const selectedNetwork = marketplaceQieNetwork;
const qie = defineChain({
  id: selectedNetwork.chainId,
  name: selectedNetwork.name,
  nativeCurrency: selectedNetwork.nativeCurrency,
  rpcUrls: { default: { http: [...selectedNetwork.rpcUrls] } },
  blockExplorers: {
    default: {
      name: `${selectedNetwork.name} Explorer`,
      url: selectedNetwork.explorer,
    },
  },
  testnet: selectedNetwork.testnet,
});
const config = projectId
  ? getDefaultConfig({
      appName: "AgentNest",
      projectId,
      chains: [qie],
      transports: { [qie.id]: http(selectedNetwork.rpcUrls[0]) },
      ssr: true,
    })
  : undefined;

export const rainbowWalletEnabled = Boolean(config);

if (config && typeof window !== "undefined") {
  const current = config;
  registerWalletConnection({
    async provider(network) {
      const { connector, address, isConnected, chainId } = getAccount(current);
      if (!isConnected || !connector)
        throw new Error("Connect your wallet before continuing.");
      if (chainId !== network.chainId)
        throw new Error(
          `Switch your wallet to ${network.name} (chain ${network.chainId}).`,
        );

      const selected = await connector.getProvider();
      const active = getAccount(current);
      if (
        !active.isConnected ||
        active.connector?.uid !== connector.uid ||
        active.address !== address ||
        active.chainId !== chainId
      )
        throw new Error(
          "The active wallet changed. Connect again before continuing.",
        );
      if (
        !selected ||
        typeof selected !== "object" ||
        !("request" in selected) ||
        typeof selected.request !== "function"
      )
        throw new Error(
          "The connected wallet could not be reached. Reconnect and try again.",
        );
      return selected as import("ethers").Eip1193Provider;
    },
    watch(address, onChange) {
      let connected = false;
      let stopped = false;
      const check = (account: ReturnType<typeof getAccount>) => {
        if (stopped) return;
        if (account.status === "connected") {
          connected = true;
          if (account.address.toLowerCase() !== address.toLowerCase())
            onChange();
        } else if (connected && account.status === "disconnected") {
          onChange();
        }
      };
      const unwatch = watchAccount(current, { onChange: check });
      queueMicrotask(() => check(getAccount(current)));
      return () => {
        stopped = true;
        unwatch();
      };
    },
  });
}

export async function disconnectRainbowWallet() {
  if (config && getAccount(config).isConnected) await disconnect(config);
}

export function useNeedsWalletReconnect() {
  return useSyncExternalStore(
    (notify) =>
      config ? watchAccount(config, { onChange: notify }) : () => {},
    () => Boolean(config && getAccount(config).status === "disconnected"),
    () => false,
  );
}

const themeOptions = {
  accentColor: "#6932ce",
  borderRadius: "medium",
} as const;
const light = lightTheme(themeOptions);
const dark = darkTheme(themeOptions);

function subscribeTheme(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}

export function RainbowWalletProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  const isDark = useSyncExternalStore(
    subscribeTheme,
    () => document.documentElement.dataset.theme === "dark",
    () => false,
  );
  if (!config) return children;
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider
          theme={isDark ? dark : light}
          modalSize="wide"
          initialChain={qie}
        >
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
