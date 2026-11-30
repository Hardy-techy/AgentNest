"use client";
import { marketplaceQieNetwork } from "@/lib/qie-networks";

import { useEffect, useId, useRef, useState } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { database } from "@/lib/supabase";
import {
  connectSigningWallet,
  watchWalletExtensions,
  type WalletChoice,
} from "@/lib/wallet";
import { walletAddress, walletLoginMessage } from "@/lib/wallet-identity";
import { rainbowWalletEnabled } from "./rainbow-wallet-provider";

export function AccountForm({ compact = false }: { compact?: boolean }) {
  const walletField = useId();
  const [choice, setChoice] = useState<WalletChoice>("metamask");
  const [extensions, setExtensions] = useState<
    { choice: WalletChoice; name: string }[]
  >([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const signing = useRef(false);

  useEffect(() => {
    if (!rainbowWalletEnabled) return watchWalletExtensions(setExtensions);
  }, []);

  function useLocalhost() {
    if (location.hostname !== "127.0.0.1") return false;
    const url = new URL(location.href);
    url.hostname = "localhost";
    location.assign(url.href);
    return true;
  }

  async function signIn(selected?: WalletChoice) {
    if (signing.current) return;
    if (useLocalhost()) return;
    signing.current = true;
    setBusy(true);
    setMessage("");
    try {
      const rpc = await connectSigningWallet(selected);
      try {
        const signer = await rpc.getSigner();
        const expected = await signer.getAddress();
        const message = walletLoginMessage(expected, location.href);
        const signature = await signer.signMessage(message);
        const { data, error } = await database().auth.signInWithWeb3({
          chain: "ethereum",
          message,
          signature: signature as `0x${string}`,
        });
        if (error) throw error;
        const accounts = (await rpc.send("eth_accounts", [])) as string[];
        if (
          walletAddress(data.user) !== expected ||
          accounts[0]?.toLowerCase() !== expected.toLowerCase()
        ) {
          await database().auth.signOut({ scope: "local" });
          throw new Error(
            "Your wallet account changed during sign-in. Connect again.",
          );
        }
      } finally {
        rpc.destroy();
      }
    } catch (e) {
      const error = e as { code?: string | number; message?: string };
      setMessage(
        error.code === 4001 || error.code === "ACTION_REJECTED"
          ? "You declined the wallet request. Try again when ready."
          : (error.message ?? "Wallet sign-in failed. Try again."),
      );
    } finally {
      signing.current = false;
      setBusy(false);
    }
  }

  if (rainbowWalletEnabled) {
    return (
      <section className={compact ? "market-connect" : "market-auth"}>
        {!compact && (
          <>
            <h2>Sign in with your wallet</h2>
            <p>Connect to access your orders and manage your agents.</p>
          </>
        )}
        <ConnectButton.Custom>
          {({ account, chain, mounted, openConnectModal, openChainModal }) => {
            const connected = mounted && account && chain;
            const wrongChain = connected && chain.unsupported;
            return (
              <button
                type="button"
                className="button primary"
                disabled={!mounted || busy}
                onClick={() => {
                  if (useLocalhost()) return;
                  if (!connected) openConnectModal();
                  else if (wrongChain) openChainModal();
                  else void signIn();
                }}
              >
                {busy
                  ? "Waiting for signature…"
                  : wrongChain
                    ? `Switch to ${marketplaceQieNetwork.name}`
                    : connected
                      ? "Sign in"
                      : "Connect wallet"}
              </button>
            );
          }}
        </ConnectButton.Custom>
        {message && <p role="alert">{message}</p>}
      </section>
    );
  }

  const options = [
    { choice: "metamask", name: "MetaMask" },
    { choice: "qie", name: "QIE Wallet" },
    ...extensions,
  ] as const;
  const form = (
    <form
      className="browser-wallet-form"
      onSubmit={(event) => {
        event.preventDefault();
        void signIn(choice);
      }}
    >
      <label htmlFor={walletField}>Browser wallet</label>
      <select
        id={walletField}
        value={choice}
        disabled={busy}
        onChange={(event) => {
          const selected = options.find(
            ({ choice }) => choice === event.target.value,
          );
          if (selected) setChoice(selected.choice);
        }}
      >
        {options.map(({ choice, name }) => (
          <option key={choice} value={choice}>
            {name}
          </option>
        ))}
      </select>
      <button type="submit" className="button primary" disabled={busy}>
        {busy ? "Waiting for wallet…" : "Sign in"}
      </button>
      {message && <p role="alert">{message}</p>}
    </form>
  );

  return compact ? (
    <details className="browser-wallet-menu">
      <summary className="button primary">Connect wallet</summary>
      {form}
    </details>
  ) : (
    <section className="market-auth">
      <h2>Sign in with your wallet</h2>
      <p>Connect to access your orders and manage your agents.</p>
      {form}
    </section>
  );
}
