"use client";

import { useState } from "react";
import {
  marketNetworks,
  poolNetworks,
  type MarketPool,
  type PoolNetwork,
} from "@/lib/pool-networks";

const examplePool = "0x99ac8cA7087fA4A2A1FB6357269965A2014ABc35";
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  currencyDisplay: "code",
  maximumFractionDigits: 2,
});
const count = new Intl.NumberFormat("en-US");

export function PoolLookup({
  onSelect,
  onEdit,
}: {
  onSelect?: (
    address: string,
    network: PoolNetwork,
    pair?: string,
  ) => Promise<void>;
  onEdit?: () => void;
} = {}) {
  const [network, setNetwork] = useState<PoolNetwork | "">("");
  const [address, setAddress] = useState("");
  const [pool, setPool] = useState<MarketPool>();
  const [matches, setMatches] = useState<MarketPool[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function lookup(
    chain: PoolNetwork | "",
    raw: string,
    choice?: MarketPool,
  ) {
    const poolAddress = raw.trim();
    setBusy(true);
    setPool(undefined);
    setMatches([]);
    setError("");
    onEdit?.();
    try {
      if (choice) {
        setPool(choice);
        await onSelect?.(poolAddress, choice.network, choice.pair);
        return;
      }
      if (chain && onSelect) {
        await onSelect(poolAddress, chain);
        return;
      }
      const query = new URLSearchParams({ address: poolAddress });
      if (chain) query.set("network", chain);
      const response = await fetch(`/api/pools?${query}`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const found: MarketPool[] = chain ? [result] : result.matches;
      if (found.length > 1) setMatches(found);
      else {
        setPool(found[0]);
        await onSelect?.(poolAddress, found[0].network, found[0].pair);
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Pool lookup failed. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {!onSelect && <h2>Look up a pool</h2>}
      <p>
        {onSelect
          ? "Paste a pool address to find its network and review your report before connecting your wallet."
          : "Paste a pool address to see indexed liquidity, volume and trading activity. This lookup is free and needs no wallet."}
      </p>
      <form
        className="demo-inputs"
        onChange={() => {
          setPool(undefined);
          setMatches([]);
          setError("");
          onEdit?.();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void lookup(network, address);
        }}
      >
        <fieldset className="service-request-fields" disabled={busy}>
          <label className="field">
            Pool address
            <input
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="0x…"
              pattern="0[xX][0-9a-fA-F]{40}"
              required
              maxLength={42}
              spellCheck={false}
            />
          </label>
          <details>
            <summary>Choose network manually</summary>
            <label className="field">
              Pool network
              <select
                value={network}
                onChange={(event) =>
                  setNetwork(event.target.value as typeof network)
                }
              >
                <option value="">Detect automatically</option>
                {Object.entries(onSelect ? poolNetworks : marketNetworks).map(
                  ([id, entry]) => (
                    <option key={id} value={id}>
                      {entry.name}
                    </option>
                  ),
                )}
              </select>
            </label>
          </details>
          <div className="button-row">
            <button className="button primary">
              {busy
                ? "Checking pool…"
                : onSelect
                  ? "Review pool report"
                  : "Look up pool"}
            </button>
            <button
              className="button secondary"
              type="button"
              onClick={() => {
                setNetwork("");
                setAddress(examplePool);
                void lookup("", examplePool);
              }}
            >
              Try Ethereum WBTC/USDC
            </button>
          </div>
        </fieldset>
      </form>
      {error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
      <div aria-live="polite">
        {matches.length > 0 && (
          <section className="market-next">
            <h2>Choose the pool network</h2>
            <div className="button-row">
              {matches.map((match) => (
                <button
                  key={match.network}
                  type="button"
                  className="button secondary"
                  onClick={() => void lookup(match.network, address, match)}
                >
                  {marketNetworks[match.network].name} · {match.pair}
                </button>
              ))}
            </div>
          </section>
        )}
        {pool && !onSelect && (
          <section className="market-next">
            <h2>{pool.pair}</h2>
            <p>
              {marketNetworks[pool.network].name} · {pool.dex}
            </p>
            <dl className="service-terms">
              <div>
                <dt>Indexed liquidity</dt>
                <dd>
                  {pool.liquidityUsd === null
                    ? "Unavailable"
                    : usd.format(pool.liquidityUsd)}
                </dd>
              </div>
              <div>
                <dt>24-hour volume</dt>
                <dd>
                  {pool.volume24hUsd === null
                    ? "Unavailable"
                    : usd.format(pool.volume24hUsd)}
                </dd>
              </div>
              <div>
                <dt>Base token price</dt>
                <dd>
                  {pool.priceUsd === null
                    ? "Unavailable"
                    : `${pool.priceUsd} USD`}
                </dd>
              </div>
              <div>
                <dt>24-hour buys / sells</dt>
                <dd>
                  {pool.buys24h === null || pool.sells24h === null
                    ? "Unavailable"
                    : `${count.format(pool.buys24h)} / ${count.format(pool.sells24h)}`}
                </dd>
              </div>
            </dl>
            <a href={pool.sourceUrl} target="_blank" rel="noreferrer">
              Open source on DEX Screener
            </a>
          </section>
        )}
      </div>
    </>
  );
}
