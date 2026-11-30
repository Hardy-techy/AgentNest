import { test } from "node:test";
import assert from "node:assert/strict";
import type { User } from "@supabase/supabase-js";
import { walletAddress, walletLoginMessage } from "../src/lib/wallet-identity";
import { Wallet, verifyMessage } from "ethers";
import {
  connectSigningWallet,
  registerWalletConnection,
  walletProvider,
  watchWalletAccount,
} from "../src/lib/wallet";
const address = "0x869654C75Ec13B1dcF5d944065efEE949122f5cF";

test("a connected wallet supplies the QIE signer without reopening an injected wallet", async (t) => {
  let chain = "0x7c6";
  const methods: string[] = [];
  t.after(
    registerWalletConnection({
      provider: async () => ({
        request: async ({ method }) => {
          methods.push(method);
          if (method === "eth_chainId") return chain;
          if (method === "eth_accounts") return [address];
          throw new Error("Unexpected request: " + method);
        },
      }),
      watch: () => () => {},
    }),
  );
  const rpc = await connectSigningWallet();
  try {
    assert.equal(await (await rpc.getSigner()).getAddress(), address);
    assert.ok(!methods.includes("eth_requestAccounts"));
  } finally {
    rpc.destroy();
  }
  chain = "0x1";
  await assert.rejects(
    connectSigningWallet(),
    /Switch your wallet to QIE Mainnet/,
  );
});
function user(provider: string, subject: string): Pick<User, "identities"> {
  return {
    identities: [
      {
        provider,
        id: subject,
        user_id: "test-user",
        identity_id: "test-identity",
        identity_data: { sub: subject },
      },
    ],
  };
}
test("wallet identity comes from the Auth-issued Ethereum subject", () => {
  assert.equal(
    walletAddress(user("web3", "web3:ethereum:" + address.toLowerCase())),
    address,
  );
  assert.equal(
    walletAddress(user("web3", "web3:solana:" + address)),
    undefined,
  );
  assert.equal(
    walletAddress(user("email", "web3:ethereum:" + address)),
    undefined,
  );
  assert.equal(
    walletAddress({ user_metadata: { wallet: address } } as unknown as User),
    undefined,
  );
  assert.equal(walletAddress(user("web3", "web3:ethereum:invalid")), undefined);
});

test("MetaMask is selected explicitly and adds QIE Mainnet when the chain is missing", async (t) => {
  let chain = "0x1";
  const methods: string[] = [];
  const choices = new Map<string, string>();
  const metamask = {
    isMetaMask: true,
    request: async ({
      method,
      params,
    }: {
      method: string;
      params?: unknown[];
    }) => {
      methods.push(method);
      if (method === "eth_requestAccounts" || method === "eth_accounts")
        return [address];
      if (method === "eth_chainId") return chain;
      if (method === "wallet_switchEthereumChain")
        throw Object.assign(new Error("Unknown chain"), { code: 4902 });
      if (method === "wallet_addEthereumChain") {
        assert.equal((params?.[0] as { chainId: string }).chainId, "0x7c6");
        chain = "0x7c6";
        return null;
      }
      throw new Error(`Unexpected wallet method ${method}`);
    },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      qie: {},
      ethereum: { providers: [metamask] },
      localStorage: {
        getItem: (key: string) => choices.get(key),
        setItem: (key: string, value: string) => choices.set(key, value),
      },
    }),
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const provider = await connectSigningWallet("metamask");
  try {
    assert.equal((await provider.getNetwork()).chainId, 1990n);
    assert.equal(walletProvider(), metamask);
    assert.ok(methods.includes("wallet_addEthereumChain"));
    const other = { request: metamask.request };
    window.dispatchEvent(
      new CustomEvent("eip6963:announceProvider", {
        detail: {
          info: { rdns: "org.example.wallet", name: "Fixture Wallet" },
          provider: other,
        },
      }),
    );
    const discovered = await connectSigningWallet("eip6963:org.example.wallet");
    try {
      assert.equal((await discovered.getNetwork()).chainId, 1990n);
      assert.equal(walletProvider(), other);
    } finally {
      discovered.destroy();
    }
  } finally {
    provider.destroy();
  }
});
test("login messages bind the origin, wallet, chain and a short expiry", async () => {
  const wallet = Wallet.createRandom();
  const time = new Date("2026-11-26T00:00:00Z");
  const first = walletLoginMessage(
    wallet.address,
    "http://localhost:3002/marketplace",
    time,
  );
  const second = walletLoginMessage(
    wallet.address,
    "http://localhost:3002/marketplace",
    time,
  );
  assert.match(first, /URI: http:\/\/localhost:3002\/marketplace/);
  assert.match(first, /Chain ID: 1990/);
  assert.equal(first.split("\n")[1], wallet.address.toLowerCase());
  assert.match(first, /Expiration Time: 2026-11-26T00:05:00.000Z/);
  assert.notEqual(first, second);
  assert.equal(
    verifyMessage(first, await wallet.signMessage(first)),
    wallet.address,
  );
  assert.throws(
    () =>
      walletLoginMessage(wallet.address, "http://127.0.0.1:3002/marketplace"),
    /localhost/,
  );
});
test("wallet account changes invalidate the session and listeners are cleaned up", async () => {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const target = Object.assign(new EventTarget(), {
    qie: {
      request: async () => [address.toLowerCase()],
      on: (event: string, fn: (...args: unknown[]) => void) =>
        listeners.set(event, fn),
      removeListener: (event: string) => listeners.delete(event),
    },
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    value: target,
    configurable: true,
  });
  try {
    let invalidated = 0;
    const stop = watchWalletAccount(address, () => invalidated++);
    await Promise.resolve();
    assert.equal(invalidated, 0);
    listeners.get("accountsChanged")?.([
      "0x0000000000000000000000000000000000000001",
    ]);
    assert.equal(invalidated, 1);
    stop();
    assert.equal(listeners.size, 0);
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
