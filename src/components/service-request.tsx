"use client";
import { marketplaceQieLabel } from "@/lib/qie-networks";

import { useState, type ReactNode } from "react";
import { executionApi } from "@/lib/execution-api";
import { poolHealthReport } from "@/lib/pool-health";
import {
  serviceDeliverables,
  serviceRequest,
  poolHealthRequest,
  type ServiceDelivery,
  type TypedTask,
} from "@/lib/service-jobs";
import type { Service } from "@/lib/marketplace";
import { poolNetworks, type PoolNetwork } from "@/lib/pool-networks";
import { AccountForm } from "./account-form";
import { CHECKOUT_PRICE } from "@/lib/qie-spec";
import { PoolLookup } from "./pool-lookup";
import { aaveNetwork, defiKinds, parsePolymarketLink } from "@/lib/defi-jobs";
import { historicalMarketLink } from "@/lib/polymarket-market-catalog";
import { DefiResult } from "./defi-result";
import { CustomResultTable } from "./custom-result-table";
import { FileDownloads } from "./file-downloads";
import { OrderReviewDialog } from "./order-review-dialog";

export function ServiceRequest({
  service,
  nativeCheckout = false,
  signedIn,
  summary,
  onBack,
  onCreate,
}: {
  service: Service;
  nativeCheckout?: boolean;
  signedIn: boolean;
  summary: ReactNode;
  onBack: () => void;
  onCreate: (task: TypedTask) => Promise<void>;
}) {
  const [review, setReview] = useState<TypedTask>();
  const [report, setReport] =
    useState<Extract<ServiceDelivery, { mode: "health" }>>();
  const [pair, setPair] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [eventLink, setEventLink] = useState("");
  const liquidity = service.kind === "liquidity";
  const defi = defiKinds.find((kind) => kind === service.kind);
  const marketLink = defi === "polymarket-market";
  const usesNetwork = defi === "aave" || defi === "contract-security";

  async function previewService<T>(task: unknown): Promise<T> {
    const body = { action: "preview-service", task };
    if (signedIn) return executionApi(body);
    const response = await fetch("/api/qie", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }

  async function reviewPool(pool: string, network: PoolNetwork, name?: string) {
    const task = poolHealthRequest.parse({
      kind: "liquidity",
      mode: "health",
      scoreVersion: "pool-health/1",
      title: service.name,
      pool,
      network,
    });
    const preview = await previewService<{
      task: TypedTask;
      delivery: Extract<ServiceDelivery, { mode: "health" }>;
    }>(task);
    setPair(name);
    setReport(preview.delivery);
    setReview(preview.task);
  }

  async function submit(action: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="market-detail">
      <button className="button ghost" disabled={busy} onClick={onBack}>
        ← Browse services
      </button>
      <h1>{service.name}</h1>
      {summary}
      <p>{serviceDeliverables[service.kind]}</p>
      {liquidity ? (
        <PoolLookup
          onSelect={reviewPool}
          onEdit={() => {
            setReview(undefined);
            setReport(undefined);
            setError("");
          }}
        />
      ) : defi ? (
        <form
          className="demo-inputs"
          onChange={() => {
            setReview(undefined);
            setError("");
          }}
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            setReview(undefined);
            void submit(async () => {
              const collateralAsset = String(
                data.get("collateralAsset") ?? "",
              ).trim();
              const task = {
                kind: defi,
                title: service.name,
                ...(marketLink
                  ? {
                      ...parsePolymarketLink(
                        String(data.get("marketLink") ?? ""),
                      ),
                      analysis: "goldsky-market/1",
                    }
                  : { address: String(data.get("address") ?? "").trim() }),
                ...(defi === "polymarket-redeemable"
                  ? { analysis: "wallet-performance/1" }
                  : {}),
                ...(usesNetwork ? { network: data.get("network") } : {}),
                ...(defi === "aave" && collateralAsset
                  ? { collateralAsset }
                  : {}),
              };
              const preview = await previewService<{ task: TypedTask }>(task);
              setReview(preview.task);
            });
          }}
        >
          <fieldset className="service-request-fields" disabled={busy}>
            {marketLink ? (
              <>
                <label className="field">
                  Polymarket event or market link
                  <input
                    name="marketLink"
                    required
                    placeholder="https://polymarket.com/event/…"
                    value={eventLink}
                    onChange={(event) => setEventLink(event.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <button
                  className="button secondary"
                  type="button"
                  onClick={() => {
                    setEventLink(historicalMarketLink);
                    setReview(undefined);
                    setError("");
                  }}
                >
                  Use historical market example
                </button>
              </>
            ) : (
              <label className="field">
                {defi === "contract-security"
                  ? "Contract address"
                  : defi === "aave"
                    ? "Aave wallet address"
                    : "Polymarket wallet address"}
                <input
                  name="address"
                  required
                  pattern="\s*0x[0-9a-fA-F]{40}\s*"
                  title="Enter 0x followed by 40 hexadecimal characters."
                  placeholder="0x…"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            )}
            {usesNetwork && (
              <label className="field">
                Network
                <select name="network" defaultValue="ethereum">
                  {(defi === "aave"
                    ? aaveNetwork.options
                    : (Object.keys(poolNetworks) as PoolNetwork[])
                  ).map((network) => (
                    <option value={network} key={network}>
                      {poolNetworks[network].name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {defi === "aave" && (
              <label className="field">
                Collateral token address (optional)
                <input
                  name="collateralAsset"
                  pattern="\s*0x[0-9a-fA-F]{40}\s*"
                  title="Enter 0x followed by 40 hexadecimal characters."
                  placeholder="Stress all collateral"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            )}
            <button className="button secondary" type="submit">
              {busy && !review ? "Checking source…" : "Review order"}
            </button>
          </fieldset>
        </form>
      ) : (
        <form
          className="demo-inputs"
          onChange={() => {
            setReview(undefined);
            setError("");
          }}
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            void submit(async () => {
              const task = serviceRequest.parse({
                title: data.get("title"),
                kind: "treasury",
                expected: data.get("expected"),
                actual: data.get("actual"),
              });
              const preview = await executionApi<{ task: TypedTask }>({
                action: "preview-service",
                task,
              });
              setReview(preview.task);
            });
          }}
        >
          <fieldset disabled={busy} className="service-request-fields">
            <label className="field">
              Case name
              <input
                name="title"
                defaultValue={service.name}
                required
                minLength={3}
                maxLength={100}
              />
            </label>
            <p>
              Use CSV with the columns <code>id,amount</code> and up to 200
              payouts per ledger. For an empty ledger, enter the header only.
            </p>
            <label className="field">
              Expected payouts CSV
              <textarea
                name="expected"
                rows={5}
                maxLength={22000}
                placeholder={"id,amount\nINV-001,120.50"}
                required
              />
            </label>
            <label className="field">
              Recorded payouts CSV
              <textarea
                name="actual"
                rows={5}
                maxLength={22000}
                placeholder={"id,amount\nINV-001,120.50"}
                required
              />
            </label>
            {signedIn && (
              <button className="button secondary" type="submit">
                {busy && !review ? "Checking inputs…" : "Review job"}
              </button>
            )}
          </fieldset>
        </form>
      )}
      {!signedIn && !liquidity && !defi && <AccountForm />}
      {review && (
        <OrderReviewDialog
          serviceName={service.name}
          busy={busy}
          error={error}
          onClose={() => {
            setReview(undefined);
            setError("");
          }}
          actions={
            signedIn ? (
              <button
                type="button"
                className="button primary"
                disabled={busy}
                onClick={() => void submit(() => onCreate(review))}
              >
                {busy && <span className="order-spinner" aria-hidden="true" />}
                {busy
                  ? "Opening order…"
                  : nativeCheckout
                    ? "Continue to payment"
                    : "Open order"}
              </button>
            ) : (
              <AccountForm />
            )
          }
        >
          {report && (
            <p>
              {pair && `${pair} · `}
              {poolNetworks[report.network].name} ·{" "}
              {report.state.protocol.toUpperCase()} pool · Block{" "}
              {report.block.toLocaleString("en-US")}
            </p>
          )}
          {"address" in review && (
            <p className="order-source">
              <code>{review.address}</code> ·{" "}
              {review.kind === "polymarket" ||
              review.kind === "polymarket-redeemable"
                ? `Snapshot ${new Date(review.snapshot.fetchedAt).toLocaleString("en-US", { timeZone: "UTC" })} UTC`
                : `${poolNetworks[review.network].name} block ${review.block.toLocaleString("en-US")}`}
            </p>
          )}
          {review.kind === "polymarket-market" && (
            <p>
              {review.snapshot.eventTitle} ·{" "}
              {review.snapshot.analysisEvidence?.markets.length ??
                review.snapshot.markets.length}{" "}
              {(review.snapshot.analysisEvidence?.markets.length ??
                review.snapshot.markets.length) === 1
                ? "market"
                : "markets"}
            </p>
          )}
          {review.kind === "polymarket-market" &&
            review.snapshot.analysisEvidence && (
              <p>
                Trade window from {review.snapshot.analysisEvidence.windowStart}{" "}
                to {review.snapshot.analysisEvidence.windowEnd}.
              </p>
            )}
          {review.kind === "polymarket-redeemable" &&
            review.snapshot.goldskyPositions && (
              <p>
                The snapshot covers {review.snapshot.goldskyPositions.length}{" "}
                outcome tokens. The report explains realized P&amp;L within this
                snapshot.
              </p>
            )}
          {review.kind === "polymarket" && review.snapshot.goldskyPositions && (
            <p>
              This snapshot covers trade-based position sizes, entry prices, and
              realized profit and loss. Current market value and redemption
              eligibility are unavailable.
            </p>
          )}
          <dl className="order-facts">
            <div>
              <dt>Price</dt>
              <dd>
                {nativeCheckout
                  ? `${CHECKOUT_PRICE} ${marketplaceQieLabel} + wallet gas`
                  : "2 TEST service fee · 5 TEST escrow deposit"}
              </dd>
            </div>
            <div>
              <dt>Delivery</dt>
              <dd>
                {defi
                  ? "Verified report"
                  : liquidity
                    ? "Verified pool health report"
                    : "Verified reconciliation report"}{" "}
                within 1 hour {nativeCheckout ? "of payment" : "of assignment"}.
              </dd>
            </div>
            {nativeCheckout && (
              <div>
                <dt>Refund</dt>
                <dd>
                  Claim your deposit if verification fails or the order expires.
                </dd>
              </div>
            )}
          </dl>
          <p>
            {nativeCheckout
              ? "Approve one payment in your wallet on the next screen. Your deposit is held until verification."
              : "You’ll fund escrow after you open the order."}
          </p>
        </OrderReviewDialog>
      )}
      {!review && error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
    </section>
  );
}

export function ServiceResult({ delivery }: { delivery: ServiceDelivery }) {
  if (delivery.kind === "custom")
    return (
      <>
        <CustomResultTable result={delivery.result} />
        {delivery.files?.length ? (
          <FileDownloads files={delivery.files} />
        ) : null}
      </>
    );
  if (
    delivery.kind === "polymarket" ||
    delivery.kind === "polymarket-market" ||
    delivery.kind === "polymarket-redeemable" ||
    delivery.kind === "contract-security" ||
    delivery.kind === "aave"
  )
    return <DefiResult delivery={delivery} />;
  if (delivery.kind === "liquidity") {
    const network = poolNetworks[delivery.network ?? "qie-testnet"];
    if ("mode" in delivery) {
      const report = poolHealthReport(delivery);
      const { healthScore } = report;
      const passed = healthScore.checks.filter((check) => check.passed).length;
      return (
        <div className="pool-health-report">
          <div className="pool-health-heading">
            <h3>Pool health score</h3>
            <strong>
              {healthScore.score} <span>/ {healthScore.maxScore} points</span>
            </strong>
          </div>
          <p>
            {passed} of {healthScore.checks.length} checks passed.{" "}
            {report.scoreScope}
          </p>
          <p>
            <a
              href={`${network.explorer}/block/${delivery.block}`}
              target="_blank"
              rel="noreferrer"
            >
              {network.name} block {delivery.block.toLocaleString("en-US")}
            </a>{" "}
            · {report.protocol.toUpperCase()} pool
            {report.swapFeePercent !== undefined &&
              ` · ${report.swapFeePercent}% swap fee`}
          </p>
          {!delivery.healthScore && (
            <p>Score calculated from the evidence saved with this order.</p>
          )}
          <h4>What we checked</h4>
          <dl className="order-facts pool-health-checks">
            {healthScore.checks.map((check) => (
              <div key={check.id}>
                <dt>{check.label}</dt>
                <dd>
                  {check.passed ? "Pass" : "Fail"} ·{" "}
                  {check.passed ? check.pointsPossible : 0}/
                  {check.pointsPossible} pts
                </dd>
              </div>
            ))}
          </dl>
          <h4>
            {report.protocol === "v2"
              ? "Pool reserves"
              : "Tokens held by the pool"}
          </h4>
          <dl className="order-facts pool-token-amounts">
            {report.tokenAmounts.map(
              ({ address, amountTokenUnits, unit }, index) => {
                const [whole, fraction] = amountTokenUnits.split(".");
                return (
                  <div key={address}>
                    <dt>
                      <a
                        href={`${network.explorer}/address/${address}`}
                        target="_blank"
                        rel="noreferrer"
                        title={address}
                      >
                        Token {index + 1} · {address.slice(0, 6)}…
                        {address.slice(-4)}
                      </a>
                    </dt>
                    <dd>
                      {BigInt(whole).toLocaleString("en-US")}
                      {fraction && fraction !== "0" && `.${fraction}`} {unit}
                    </dd>
                  </div>
                );
              },
            )}
          </dl>
        </div>
      );
    }
    return (
      <p>
        <a
          href={`${network.explorer}/block/${delivery.block}`}
          target="_blank"
          rel="noreferrer"
        >
          {network.name} block {delivery.block}
        </a>{" "}
        · Estimated impact {(delivery.impactBps / 100).toFixed(2)}% ·{" "}
        {delivery.withinLimit ? "Within limit" : "Above limit"}
      </p>
    );
  }
  const exceptions = delivery.payouts.filter(
    (row) => row.status !== "matched",
  ).length;
  return (
    <p>
      {delivery.payouts.length - exceptions} matched · {exceptions} flagged ·
      Net difference{" "}
      {((delivery.actualCents - delivery.expectedCents) / 100).toFixed(2)} USD
    </p>
  );
}
