import type { DefiDelivery } from "@/lib/defi-jobs";
import { poolNetworks } from "@/lib/pool-networks";
import { historicalMarket } from "@/lib/polymarket-market-catalog";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  currencyDisplay: "code",
});
const usdText = (value: number | null) =>
  value === null ? "Unavailable" : usd.format(value);
const roundedUsd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const marketDate = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
const utcMarketDate = (value: string) =>
  `${marketDate.format(new Date(value))} UTC`;

export function DefiResult({ delivery }: { delivery: DefiDelivery }) {
  if (delivery.kind === "polymarket-market") {
    const eventUrl = `https://polymarket.com/event/${delivery.eventSlug}`;
    if (delivery.marketAnalysis && delivery.analysisEvidence) {
      const { windowStart, windowEnd, metadataSource } =
        delivery.analysisEvidence;
      const historical =
        metadataSource === "Historical market catalog" &&
        delivery.eventSlug === historicalMarket.eventSlug;
      const overview =
        delivery.analysisEvidence.eventOverview ??
        (historical ? historicalMarket.eventOverview : undefined);
      const overviewVolume = (value: number | null) =>
        historical && value !== null
          ? roundedUsd.format(value)
          : usdText(value);
      return (
        <div className="pool-health-report">
          <p>
            <a href={eventUrl} target="_blank" rel="noreferrer">
              {delivery.eventTitle}
            </a>
          </p>
          {overview && (
            <section aria-label="Event overview">
              <dl className="order-facts">
                <div>
                  <dt>Total event volume</dt>
                  <dd>{overviewVolume(overview.lifetimeVolumeUsd)}</dd>
                </div>
                <div>
                  <dt>Event options</dt>
                  <dd>{overview.optionCount}</dd>
                </div>
                {overview.winningOption && (
                  <div>
                    <dt>Winning option</dt>
                    <dd>{overview.winningOption}</dd>
                  </div>
                )}
              </dl>
              {historical && (
                <p>
                  Polymarket reports these event and option volumes rounded to
                  whole dollars.
                </p>
              )}
              {overview.options.length < overview.optionCount && (
                <p>
                  Showing {overview.options.length} of {overview.optionCount}{" "}
                  options.
                </p>
              )}
              <div className="table-scroll">
                <table className="custom-result-table">
                  <caption>Event options</caption>
                  <thead>
                    <tr>
                      <th scope="col">Option</th>
                      <th scope="col">Result</th>
                      <th scope="col">Option volume</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.options.map((option, index) => (
                      <tr key={`${option.label}-${index}`}>
                        <th scope="row">{option.label}</th>
                        <td>{option.winningOutcome ?? "Unavailable"}</td>
                        <td>{overviewVolume(option.lifetimeVolumeUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <h3>Detailed trade analysis</h3>
          <p>
            Trade window {utcMarketDate(windowStart)} to{" "}
            {utcMarketDate(windowEnd)}
          </p>
          <p>
            Prices reflect observed fills. Volume measures completed trades in
            this sample.
          </p>
          {(delivery.coverageLimited ||
            (overview &&
              overview.optionCount > delivery.marketAnalysis.length)) && (
            <p>
              Trade analysis covers {delivery.marketAnalysis.length}{" "}
              {delivery.marketAnalysis.length === 1 ? "option" : "options"}.
            </p>
          )}
          {delivery.marketAnalysis.map((market) => {
            const catalogDetails =
              metadataSource === "Historical market catalog" &&
              delivery.eventSlug === historicalMarket.eventSlug &&
              market.slug === historicalMarket.market.slug
                ? historicalMarket.market.marketDetails
                : undefined;
            const details = market.marketDetails ?? catalogDetails;
            return (
              <section className="agent-market-result" key={market.slug}>
                <h3>{market.question}</h3>
                {details && (
                  <>
                    {!market.marketDetails && (
                      <p>Market details from the historical catalog.</p>
                    )}
                    <dl className="order-facts">
                      <div>
                        <dt>Market status</dt>
                        <dd>
                          {details.status[0].toUpperCase() +
                            details.status.slice(1)}
                        </dd>
                      </div>
                      <div>
                        <dt>Winning outcome</dt>
                        <dd>{details.winningOutcome ?? "Unavailable"}</dd>
                      </div>
                      <div>
                        <dt>Lifetime volume for this option</dt>
                        <dd>{usdText(details.lifetimeVolumeUsd)}</dd>
                      </div>
                      {(details.closedAt || details.scheduledEndAt) && (
                        <div>
                          <dt>
                            {details.closedAt ? "Closed at" : "Scheduled end"}
                          </dt>
                          <dd>
                            {utcMarketDate(
                              (details.closedAt ?? details.scheduledEndAt)!,
                            )}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </>
                )}
                <p>
                  Resolution source {market.resolutionSource || "unavailable"}
                </p>
                {market.outcomes.map((outcome) => (
                  <section key={outcome.tokenId}>
                    <h4>{outcome.label}</h4>
                    {outcome.fillCount ? (
                      <>
                        <p>
                          {outcome.changeCents === null
                            ? `Observed price ${(outcome.lastPriceUsdc! * 100).toFixed(2)}¢`
                            : `Price moved from ${(outcome.firstPriceUsdc! * 100).toFixed(2)}¢ to ${(outcome.lastPriceUsdc! * 100).toFixed(2)}¢ (${outcome.changeCents > 0 ? "+" : ""}${outcome.changeCents}¢)`}{" "}
                          across {outcome.fillCount} observed fills totaling{" "}
                          {outcome.observedVolumeUsdc.toLocaleString("en-US")}{" "}
                          USDC.
                        </p>
                        {outcome.topThreeFillSharePercent !== null && (
                          <p>
                            The largest {Math.min(3, outcome.fillCount)} fills
                            accounted for{" "}
                            {outcome.topThreeFillSharePercent.toFixed(1)}% of
                            observed volume.
                          </p>
                        )}
                        {outcome.coverageLimited && (
                          <p>
                            Partial sample. Additional trades may fall within
                            this window.
                          </p>
                        )}
                        <details>
                          <summary>Trade evidence</summary>
                          <ul>
                            {outcome.evidence.map((trade, index) => (
                              <li key={`${trade.transaction}-${index}`}>
                                <a
                                  href={`https://polygonscan.com/tx/${trade.transaction}`}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  {new Date(trade.time * 1000).toISOString()}
                                </a>{" "}
                                · {(trade.priceUsdc * 100).toFixed(2)}¢ ·{" "}
                                {trade.amountUsdc} USDC
                              </li>
                            ))}
                          </ul>
                        </details>
                      </>
                    ) : (
                      <p>No usable fills in this window.</p>
                    )}
                  </section>
                ))}
              </section>
            );
          })}
        </div>
      );
    }
    return (
      <div className="pool-health-report">
        <p>
          <a href={eventUrl} target="_blank" rel="noreferrer">
            {delivery.eventTitle}
          </a>{" "}
          ·{" "}
          {new Date(delivery.fetchedAt).toLocaleString("en-US", {
            timeZone: "UTC",
          })}{" "}
          UTC
        </p>
        {delivery.coverageLimited && (
          <p>This snapshot covers the first 50 markets.</p>
        )}
        {delivery.markets.map((market) => (
          <section className="agent-market-result" key={market.marketSlug}>
            <h3>{market.question}</h3>
            <dl className="order-facts">
              <div>
                <dt>Liquidity</dt>
                <dd>{usdText(market.liquidityUsd)}</dd>
              </div>
              <div>
                <dt>24-hour volume</dt>
                <dd>{usdText(market.volume24hUsd)}</dd>
              </div>
              {market.outcomes.map((outcome, index) => (
                <div key={`${outcome.label}-${index}`}>
                  <dt>{outcome.label}</dt>
                  <dd>
                    {outcome.impliedProbabilityPercent === null
                      ? "Unavailable"
                      : `${outcome.impliedProbabilityPercent}%`}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    );
  }
  if (delivery.kind === "polymarket-redeemable") {
    if (delivery.walletPerformance) {
      const report = delivery.walletPerformance;
      return (
        <div className="pool-health-report">
          <p>Snapshot taken {utcMarketDate(delivery.fetchedAt)}</p>
          <p>
            Realized P&amp;L was available for {report.positionsWithPnl} of{" "}
            {report.observedPositions} observed outcome tokens.
          </p>
          {delivery.coverageLimited && (
            <p>
              Partial coverage. The figures apply to the returned positions.
            </p>
          )}
          <dl className="order-facts">
            <div>
              <dt>Net realized P&amp;L</dt>
              <dd>
                {report.netRealizedPnlUsdc === null
                  ? "Unavailable"
                  : `${report.netRealizedPnlUsdc} USDC`}
              </dd>
            </div>
            <div>
              <dt>Net excluding the biggest winner</dt>
              <dd>
                {report.netExcludingBiggestWinnerUsdc === null
                  ? "Unavailable"
                  : `${report.netExcludingBiggestWinnerUsdc} USDC`}
              </dd>
            </div>
            <div>
              <dt>Share of gains from the top three winners</dt>
              <dd>
                {report.topThreeShareOfGainsPercent === null
                  ? "Unavailable"
                  : `${report.topThreeShareOfGainsPercent}%`}
              </dd>
            </div>
          </dl>
          {(
            [
              ["Biggest winners", report.biggestWinners],
              ["Biggest losses", report.biggestLosses],
            ] as const
          ).map(([label, rows]) => (
            <section key={label}>
              <h3>{label}</h3>
              {rows.length ? (
                <div className="table-scroll">
                  <table className="custom-result-table">
                    <caption className="sr-only">{label}</caption>
                    <thead>
                      <tr>
                        <th scope="col">Outcome token ID</th>
                        <th scope="col">Realized P&amp;L (USDC)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.tokenId}>
                          <th scope="row">{row.tokenId}</th>
                          <td>{row.realizedPnlUsdc}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p>None in the observed positions.</p>
              )}
            </section>
          ))}
        </div>
      );
    }
    return (
      <div className="pool-health-report">
        <p>
          Polymarket Data API ·{" "}
          {new Date(delivery.fetchedAt).toLocaleString("en-US", {
            timeZone: "UTC",
          })}{" "}
          UTC
        </p>
        <dl className="order-facts">
          <div>
            <dt>Redeemable positions found</dt>
            <dd>{delivery.redeemablePositionCount}</dd>
          </div>
          <div>
            <dt>Total marked value</dt>
            <dd>{usdText(delivery.markedValueUsd)}</dd>
          </div>
        </dl>
        {delivery.coverageLimited && (
          <p>This snapshot covers the first 100 positions.</p>
        )}
        {delivery.positions.length === 0 ? (
          <p>Polymarket reports no redeemable positions for this wallet.</p>
        ) : (
          <ul>
            {delivery.positions.map((row, index) => (
              <li key={`${row.conditionId}-${row.outcome}-${index}`}>
                {row.marketSlug ? (
                  <a
                    href={`https://polymarket.com/event/${row.marketSlug}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {row.marketTitle || row.marketSlug}
                  </a>
                ) : (
                  row.marketTitle || row.conditionId
                )}{" "}
                · {row.outcome || "Outcome unavailable"} ·{" "}
                {usdText(row.positionValueUsd)}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  if (delivery.kind === "polymarket") {
    const { snapshot } = delivery;
    if (snapshot.goldskyPositions) {
      return (
        <div className="pool-health-report">
          <p>Snapshot taken {utcMarketDate(delivery.fetchedAt)}</p>
          <p>
            Values are based on trades. Current market value and redemption
            eligibility are unavailable.
          </p>
          {snapshot.coverageLimited && (
            <p>This report covers the first 100 outcome tokens.</p>
          )}
          {snapshot.goldskyPositions.length === 0 ? (
            <p>No positions were found for this wallet.</p>
          ) : (
            <div className="table-scroll">
              <table className="custom-result-table">
                <caption className="sr-only">Wallet positions</caption>
                <thead>
                  <tr>
                    <th scope="col">Outcome token ID</th>
                    <th scope="col">Position (shares)</th>
                    <th scope="col">Average entry (USDC/share)</th>
                    <th scope="col">Realized P&amp;L (USDC)</th>
                    <th scope="col">Last Polygon block</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.goldskyPositions.map((row) => (
                    <tr key={row.tokenId}>
                      <th scope="row">{row.tokenId}</th>
                      <td>{row.positionSizeShares ?? "Unavailable"}</td>
                      <td>
                        {row.averageEntryPriceUsdcPerShare ?? "Unavailable"}
                      </td>
                      <td>{row.realizedPnlUsdc ?? "Unavailable"}</td>
                      <td>
                        {row.block?.toLocaleString("en-US") ?? "Unavailable"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      );
    }
    return (
      <div className="pool-health-report">
        <p>
          Polymarket Data API ·{" "}
          {new Date(delivery.fetchedAt).toLocaleString("en-US", {
            timeZone: "UTC",
          })}{" "}
          UTC
        </p>
        <dl className="order-facts">
          <div>
            <dt>Open position value</dt>
            <dd>{usdText(delivery.openPositionValueUsd)}</dd>
          </div>
          <div>
            <dt>Realized P&L on closed positions</dt>
            <dd>{usdText(delivery.realizedPnlUsd)}</dd>
          </div>
          <div>
            <dt>Largest market share of open value</dt>
            <dd>
              {delivery.largestMarketExposurePercent === null
                ? "Unavailable"
                : `${delivery.largestMarketExposurePercent.toFixed(1)}%`}
            </dd>
          </div>
          <div>
            <dt>Redeemable positions</dt>
            <dd>{snapshot.redeemable.length}</dd>
          </div>
        </dl>
        {snapshot.coverageLimited && (
          <p>
            Partial snapshot. Totals cover only the positions listed in this
            report.
          </p>
        )}
        {(
          [
            ["Open positions", snapshot.open],
            ["Closed positions", snapshot.closed],
            ["Redeemable positions", snapshot.redeemable],
          ] as const
        ).map(([label, rows]) => (
          <details key={label}>
            <summary>
              {label} · {rows.length}
            </summary>
            {rows.length ? (
              <ul>
                {rows.map((row, index) => (
                  <li key={`${row.conditionId}-${row.outcome}-${index}`}>
                    {row.marketSlug ? (
                      <a
                        href={`https://polymarket.com/event/${row.marketSlug}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {row.marketTitle || row.marketSlug}
                      </a>
                    ) : (
                      row.marketTitle || row.conditionId
                    )}
                    {row.outcome && ` · ${row.outcome}`} ·{" "}
                    {usdText(
                      label === "Closed positions"
                        ? row.realizedPnlUsd
                        : row.positionValueUsd,
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No positions in this group.</p>
            )}
          </details>
        ))}
      </div>
    );
  }

  const network = poolNetworks[delivery.network];
  const source = (
    <p>
      <a
        href={`${network.explorer}/block/${delivery.block}`}
        target="_blank"
        rel="noreferrer"
      >
        {network.name} block {delivery.block.toLocaleString("en-US")}
      </a>
    </p>
  );

  if (delivery.kind === "contract-security") {
    const controls = [
      ["Proxy implementation", delivery.proxyImplementationAddress],
      ["Proxy beacon", delivery.proxyBeaconAddress],
      ["Proxy admin", delivery.proxyAdminAddress],
      ["Reported contract owner", delivery.reportedOwnerAddress],
      ["Reported master minter", delivery.reportedMinterAddress],
      ["Reported blocklist admin", delivery.reportedBlocklistAdminAddress],
    ];
    return (
      <div className="pool-health-report">
        {source}
        <p>
          Checks ERC-1967 and legacy ZeppelinOS proxy slots and known control
          getters. Custom access controls require a source review.
        </p>
        <dl className="order-facts">
          <div>
            <dt>Proxy pattern</dt>
            <dd>
              {delivery.proxyStandard === "erc-1967"
                ? "ERC-1967"
                : delivery.proxyStandard === "legacy-zeppelinos"
                  ? "ZeppelinOS"
                  : "Unknown"}
            </dd>
          </div>
          {controls.map(([label, address]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {address ? (
                  <a
                    href={`${network.explorer}/address/${address}`}
                    target="_blank"
                    rel="noreferrer"
                    title={address}
                  >
                    <code>
                      {address.slice(0, 10)}…{address.slice(-6)}
                    </code>
                  </a>
                ) : (
                  "Unknown"
                )}
              </dd>
            </div>
          ))}
          <div>
            <dt>Pause status</dt>
            <dd>
              {delivery.pausedAtBlock === null
                ? "Unknown"
                : delivery.pausedAtBlock
                  ? "Paused"
                  : "Reports unpaused"}
            </dd>
          </div>
        </dl>
      </div>
    );
  }

  return (
    <div className="pool-health-report">
      {source}
      <dl className="order-facts">
        <div>
          <dt>Collateral</dt>
          <dd>{usd.format(Number(delivery.collateralValueUsd))}</dd>
        </div>
        <div>
          <dt>Debt</dt>
          <dd>{usd.format(Number(delivery.debtValueUsd))}</dd>
        </div>
        <div>
          <dt>Health factor</dt>
          <dd>
            {delivery.healthFactor === null
              ? "No outstanding debt"
              : Number(delivery.healthFactor).toFixed(3)}
          </dd>
        </div>
        <div>
          <dt>Liquidation threshold</dt>
          <dd>{delivery.liquidationThresholdPercent}%</dd>
        </div>
      </dl>
      {delivery.scenarios.length > 0 && (
        <>
          <h4>Collateral stress scenarios</h4>
          <p>
            {delivery.stressedCollateralAddress ? (
              <>
                Selected collateral{" "}
                <code>{delivery.stressedCollateralAddress}</code>.
              </>
            ) : (
              "All collateral prices fall together."
            )}{" "}
            Debt value and other inputs stay fixed. A health factor below 1
            crosses the liquidation threshold in the model.
          </p>
          <dl className="order-facts">
            {delivery.scenarios.map((row) => (
              <div key={row.collateralPriceDropPercent}>
                <dt>{row.collateralPriceDropPercent}% price drop</dt>
                <dd>
                  {Number(row.healthFactor).toFixed(3)} ·{" "}
                  {row.belowLiquidationThreshold
                    ? "Below threshold"
                    : "At or above threshold"}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  );
}
