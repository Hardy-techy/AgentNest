import { BrowserProvider, type Eip1193Provider } from "ethers";
import { marketplaceQieNetwork, type QieNetwork } from "./qie-networks";
import { database } from "./supabase";
import { walletAddress } from "./wallet-identity";
type Injected = Eip1193Provider & {
  on?: (event: string, callback: (...args: unknown[]) => void) => void;
  removeListener?: (
    event: string,
    callback: (...args: unknown[]) => void,
  ) => void;
  isMetaMask?: boolean;
  providers?: Injected[];
};
type ExtensionChoice = "metamask" | "qie";
type DiscoveredChoice = `eip6963:${string}`;
export type WalletChoice = ExtensionChoice | DiscoveredChoice;
const preferenceKey = "agentcourt.wallet";
const announced: Partial<Record<ExtensionChoice, Injected>> = {};
const extensions = new Map<
  DiscoveredChoice,
  { name: string; provider: Injected }
>();
const extensionListeners = new Set<() => void>();
let walletConnection:
  | {
      provider: (network: QieNetwork) => Promise<Eip1193Provider>;
      watch: (address: string, onChange: () => void) => () => void;
    }
  | undefined;

export function registerWalletConnection(
  connection: NonNullable<typeof walletConnection>,
) {
  const previous = walletConnection;
  walletConnection = connection;
  return () => {
    if (walletConnection === connection) walletConnection = previous;
  };
}

let listening = false;
export function discoverWallet() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("eip6963:announceProvider", (event: Event) => {
    const detail = (event as CustomEvent).detail;
    const { rdns, name } = detail?.info ?? {};
    const provider = detail?.provider;
    if (
      typeof rdns !== "string" ||
      !/^[a-z0-9.-]{1,120}$/i.test(rdns) ||
      typeof name !== "string" ||
      !name.trim() ||
      typeof provider?.request !== "function"
    )
      return;
    if (rdns === "me.qiewallet") announced.qie ??= provider;
    else if (rdns === "io.metamask") announced.metamask ??= provider;
    else if (!extensions.has(`eip6963:${rdns}`))
      extensions.set(`eip6963:${rdns}`, {
        name: name.trim().slice(0, 60),
        provider,
      });
    for (const listener of extensionListeners) listener();
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}
export function watchWalletExtensions(
  onChange: (items: { choice: DiscoveredChoice; name: string }[]) => void,
) {
  const refresh = () =>
    onChange(
      Array.from(extensions, ([choice, { name }]) => ({ choice, name })),
    );
  extensionListeners.add(refresh);
  discoverWallet();
  refresh();
  return () => {
    extensionListeners.delete(refresh);
  };
}
export function walletProvider(choice?: WalletChoice) {
  discoverWallet();
  const win = window as unknown as { qie?: Injected; ethereum?: Injected };
  const preferred = choice ?? window.localStorage?.getItem(preferenceKey);
  const qie = announced.qie ?? win.qie;
  const metamask =
    announced.metamask ??
    win.ethereum?.providers?.find((p) => p.isMetaMask) ??
    (win.ethereum?.isMetaMask ? win.ethereum : undefined);
  const wallet =
    preferred === "metamask"
      ? metamask
      : preferred === "qie"
        ? qie
        : preferred?.startsWith("eip6963:")
          ? extensions.get(preferred as DiscoveredChoice)?.provider
          : preferred
            ? undefined
            : (qie ?? metamask ?? win.ethereum);
  if (!wallet)
    throw new Error(
      preferred === "metamask"
        ? "Install or unlock the MetaMask extension, then refresh this tab."
        : preferred === "qie"
          ? "Install or unlock QIE Wallet, or select MetaMask."
          : "Unlock your browser wallet or select a different wallet.",
    );
  return wallet;
}
export async function connectSigningWallet(
  choice?: WalletChoice,
  network = marketplaceQieNetwork,
) {
  const switchRequired = `Switch your wallet to ${network.name} (chain ${network.chainId}).`;
  if (!choice && walletConnection) {
    const wallet = await walletConnection.provider(network);
    const rpc = new BrowserProvider(wallet);
    try {
      if ((await rpc.getNetwork()).chainId !== BigInt(network.chainId))
        throw new Error(switchRequired);
      const accounts: unknown = await rpc.send("eth_accounts", []);
      if (!Array.isArray(accounts) || typeof accounts[0] !== "string")
        throw new Error("Unlock and reconnect your wallet before continuing.");
      return rpc;
    } catch (error) {
      rpc.destroy();
      throw error;
    }
  }
  const wallet = walletProvider(choice);
  await wallet.request({ method: "eth_requestAccounts" });
  const chainId = `0x${network.chainId.toString(16)}`;
  const switchChain = () =>
    wallet.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId }],
    });
  if (
    Number(await wallet.request({ method: "eth_chainId" })) !== network.chainId
  ) {
    try {
      await switchChain();
    } catch (error) {
      const problem = error as {
        code?: number | string;
        data?: { originalError?: { code?: number } };
      };
      if (
        Number(problem.code) !== 4902 &&
        problem.data?.originalError?.code !== 4902
      )
        throw error;
      await wallet.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId,
            chainName: network.name,
            nativeCurrency: network.nativeCurrency,
            rpcUrls: [...network.rpcUrls],
            blockExplorerUrls: [network.explorer],
          },
        ],
      });
      if (
        Number(await wallet.request({ method: "eth_chainId" })) !==
        network.chainId
      )
        await switchChain();
    }
  }
  const rpc = new BrowserProvider(wallet);
  if ((await rpc.getNetwork()).chainId !== BigInt(network.chainId)) {
    rpc.destroy();
    throw new Error(switchRequired);
  }
  if (choice) window.localStorage?.setItem(preferenceKey, choice);
  return rpc;
}

export async function connectAuthenticatedWallet(
  network = marketplaceQieNetwork,
) {
  const rpc = await connectSigningWallet(undefined, network);
  try {
    const {
      data: { user },
      error,
    } = await database().auth.getUser();
    const address = walletAddress(user);
    if (error || !address)
      throw new Error("Sign in with your wallet before continuing.");
    if ((await (await rpc.getSigner()).getAddress()) !== address)
      throw new Error(
        "Your wallet account changed. Sign in with the active account before continuing.",
      );
    return rpc;
  } catch (error) {
    rpc.destroy();
    throw error;
  }
}

export function watchWalletAccount(address: string, onChange: () => void) {
  if (walletConnection) return walletConnection.watch(address, onChange);
  let provider: Injected | undefined;
  let stopped = false;
  const check = (accounts: unknown) => {
    if (
      !stopped &&
      (!Array.isArray(accounts) ||
        typeof accounts[0] !== "string" ||
        accounts[0].toLowerCase() !== address.toLowerCase())
    )
      onChange();
  };
  const changed = (...args: unknown[]) => check(args[0]);
  const disconnected = () => {
    if (!stopped) onChange();
  };
  const watch = (wallet: Injected) => {
    if (stopped) return;
    provider = wallet;
    wallet.on?.("accountsChanged", changed);
    wallet.on?.("disconnect", disconnected);
    wallet
      .request({ method: "eth_accounts" })
      .then(check)
      .catch(() => {});
  };
  try {
    watch(walletProvider());
  } catch {
    if (window.localStorage?.getItem(preferenceKey))
      queueMicrotask(disconnected);
  }
  return () => {
    stopped = true;
    provider?.removeListener?.("accountsChanged", changed);
    provider?.removeListener?.("disconnect", disconnected);
  };
}
