import type { CustomResult } from "@/lib/custom-service";
import { fileReference } from "@/lib/file-reference";

type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
const rowLimit = 40;

function fieldLabel(key: string) {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/[_-]+/g, " ");
  return spaced
    .replace(/24h\b/g, "24-hour")
    .replace(/\b(Amount|Change) Token Units\b/gi, "$1")
    .replace(/\b(qie|usd|usdc|id|api)\b/gi, (word) => word.toUpperCase())
    .replace(/^\p{L}/u, (letter) => letter.toUpperCase());
}

function JsonCell({
  value,
  field,
}: {
  value: JsonValue | undefined;
  field: string;
}) {
  if (value == null)
    return <span className="custom-result-empty">Unavailable</span>;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") {
    const file = fileReference.safeParse(value);
    if (file.success) return <span>{file.data.name}</span>;
    if (
      !Array.isArray(value) &&
      value.status === "unavailable" &&
      typeof value.reason === "string"
    )
      return <span className="custom-result-empty">{value.reason}</span>;
    const count = Array.isArray(value)
      ? value.length
      : Object.keys(value).length;
    return (
      <details className="custom-result-details">
        <summary>
          {count}{" "}
          {Array.isArray(value)
            ? count === 1
              ? "item"
              : "items"
            : count === 1
              ? "field"
              : "fields"}
        </summary>
        <pre>{JSON.stringify(value, null, 2)}</pre>
      </details>
    );
  }
  if (!/^-?\d+(\.\d+)?$/.test(String(value))) return value;
  const unit = fieldLabel(field).match(/\b(QIE|USD|USDC|Percent)$/)?.[1];
  return (
    <span className="custom-result-number">
      {value}
      {unit === "Percent"
        ? "%"
        : unit && (
            <>
              {" "}
              <span className="custom-result-unit">{unit}</span>
            </>
          )}
    </span>
  );
}

function ResultTable({ result }: { result: CustomResult }) {
  const records = Array.isArray(result)
    ? result.filter(
        (value): value is Record<string, JsonValue> =>
          value !== null && typeof value === "object" && !Array.isArray(value),
      )
    : [];
  const columns =
    Array.isArray(result) && records.length === result.length
      ? [...new Set(records.flatMap((record) => Object.keys(record)))]
      : [];
  const tabular = columns.length > 0 && columns.length <= 8;
  const entries = tabular ? [] : Object.entries(result);
  const count = tabular ? records.length : entries.length;
  if (!count) return <p>This report contains no entries.</p>;

  return (
    <>
      <div
        className="custom-result-scroll"
        tabIndex={0}
        role="region"
        aria-label="Delivered result table"
      >
        <table className="custom-result-table">
          <thead>
            <tr>
              {(tabular
                ? columns.map(fieldLabel)
                : [Array.isArray(result) ? "Item" : "Field", "Value"]
              ).map((label, index) => (
                <th key={index} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tabular
              ? records.slice(0, rowLimit).map((record, index) => (
                  <tr key={index}>
                    {columns.map((field) => (
                      <td key={field}>
                        <JsonCell
                          field={field}
                          value={
                            Object.hasOwn(record, field)
                              ? record[field]
                              : undefined
                          }
                        />
                      </td>
                    ))}
                  </tr>
                ))
              : entries.slice(0, rowLimit).map(([field, value], index) => (
                  <tr key={field}>
                    <th scope="row">
                      {Array.isArray(result) ? index + 1 : fieldLabel(field)}
                    </th>
                    <td>
                      <JsonCell field={field} value={value} />
                    </td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
      {count > rowLimit && (
        <p>
          Showing the first {rowLimit} of {count} rows. Download the JSON for
          the full result.
        </p>
      )}
    </>
  );
}

export function CustomResultTable({ result }: { result: CustomResult }) {
  const qieReport = Array.isArray(result)
    ? null
    : result.service === "Wallet Exposure & Activity Review"
      ? "qie-wallet"
      : result.service === "Contract Control & Safety Review"
        ? "qie-contract"
        : result.service === "QIELend Liquidation Stress Test"
          ? "qie-lending"
          : null;
  if (
    !Array.isArray(result) &&
    qieReport &&
    typeof result.analysis === "string"
  ) {
    const select = (keys: string[]) =>
      Object.fromEntries(
        keys
          .filter((key) => Object.hasOwn(result, key))
          .map((key) => [key, result[key]]),
      );
    const sections =
      qieReport === "qie-wallet"
        ? ([
            [
              "Priced holdings",
              Array.isArray(result.exposure)
                ? select([
                    "pricedHoldingsUsd",
                    "largestPricedHoldingSharePercent",
                    "qieAndWrappedQieSharePercent",
                    "unpricedAssetCount",
                  ])
                : result.exposure,
            ],
            [
              "Wallet holdings",
              result.holdings ??
                (Array.isArray(result.exposure) ? result.exposure : null),
            ],
            [
              "30-day QIE activity",
              result.activity30d ?? result.nativeActivity,
            ],
            ["Largest QIE receipts", result.largestInflows],
            ["Other token holdings", result.otherTokenHoldings],
            ["Largest observed QIE transfers", result.largestNativeTransfers],
            ["Observed token net transfers", result.observedTokenNetTransfers],
          ] as const)
        : qieReport === "qie-contract"
          ? ([
              ["Contract controls", result.controls],
              ["Upgrade control", result.upgradeControl],
              ["Contract checks", result.contractChecks],
              ["Proxy and upgrade evidence", result.proxy],
              ["Who holds the controls", result.authority],
            ] as const)
          : ([
              [
                "Current position",
                result.currentPosition ??
                  select([
                    "healthFactor",
                    "liquidatable",
                    "borrowedUsd",
                    "collateralLimitUsd",
                    "debtReductionFor1_25BufferUsd",
                  ]),
              ],
              ["Price drop scenarios", result.scenarios],
              [
                "Collateral used in the buffer comparison",
                result.bufferComparison,
              ],
              ["Largest collateral contributor", result.leadingCollateral],
              [
                "Market positions",
                Array.isArray(result.positions)
                  ? result.positions.map((position) =>
                      position &&
                      typeof position === "object" &&
                      !Array.isArray(position)
                        ? Object.fromEntries(
                            Object.entries(position).filter(
                              ([key]) =>
                                key !== "underlying" && key !== "market",
                            ),
                          )
                        : position,
                    )
                  : result.positions,
              ],
            ] as const);
    return (
      <div className="lp-report">
        <h3>Analysis</h3>
        <p>{result.analysis}</p>
        {Array.isArray(result.findings) && result.findings.length > 0 && (
          <ResultTable result={result.findings} />
        )}
        {sections.map(([label, value]) =>
          value &&
          typeof value === "object" &&
          (!Array.isArray(value) || value.length > 0) ? (
            <section key={label}>
              <h4>{label}</h4>
              <ResultTable result={value} />
            </section>
          ) : null,
        )}
        {typeof result.scenarioAssumption === "string" && (
          <p>{result.scenarioAssumption}</p>
        )}
        {Array.isArray(result.warnings) && (
          <ul>
            {result.warnings.map((warning, index) =>
              typeof warning === "string" ? (
                <li key={index}>{warning}</li>
              ) : null,
            )}
          </ul>
        )}
        {Object.hasOwn(result, "blockNumber") && (
          <details>
            <summary>Source and coverage</summary>
            <ResultTable
              result={select([
                "network",
                "address",
                "blockNumber",
                "blockHash",
                "blockTimeUtc",
                "fromUtc",
                "toUtc",
                "coverage",
                "explorerSourceStatus",
                "bytecodeHash",
                "paused",
                "comptroller",
                "oracle",
                "protocolLiquidityUsd",
                "protocolShortfallUsd",
              ])}
            />
          </details>
        )}
      </div>
    );
  }
  if (
    Array.isArray(result) ||
    (result.reportType !== "lp-trade-impact" &&
      result.reportType !== "lp-safety") ||
    typeof result.analysis !== "string"
  ) {
    if (!Array.isArray(result) && typeof result.analysis === "string") {
      const summary = Object.fromEntries(
        Object.entries(result).filter(
          ([key, value]) =>
            key !== "analysis" &&
            key !== "service" &&
            !/sha256/i.test(key) &&
            (value === null || typeof value !== "object"),
        ),
      );
      const detail = Object.fromEntries(
        Object.entries(result).filter(
          ([key]) =>
            key !== "analysis" &&
            key !== "service" &&
            !Object.hasOwn(summary, key),
        ),
      );
      const sections = Object.entries(detail).filter(
        ([key, value]) =>
          key !== "mapping" &&
          key !== "findings" &&
          !fileReference.safeParse(value).success &&
          value !== null &&
          typeof value === "object",
      );
      return (
        <div className="custom-report">
          <h3>Analysis</h3>
          <p>{result.analysis}</p>
          <ResultTable result={summary} />
          {Array.isArray(result.findings) && result.findings.length > 0 && (
            <section>
              <h4>Findings</h4>
              <ResultTable result={result.findings} />
            </section>
          )}
          {sections.map(([key, value]) => (
            <section key={key}>
              <h4>{fieldLabel(key)}</h4>
              {Array.isArray(value) &&
              value.every((v) => typeof v === "string") ? (
                <ul>
                  {value.map((v, i) => (
                    <li key={i}>{String(v)}</li>
                  ))}
                </ul>
              ) : (
                <ResultTable result={value as CustomResult} />
              )}
            </section>
          ))}
          {Object.keys(detail).length > 0 && (
            <details>
              <summary>Report details</summary>
              <ResultTable result={detail} />
            </details>
          )}
        </div>
      );
    }
    return <ResultTable result={result} />;
  }

  const trade = result.reportType === "lp-trade-impact";
  const metricRows = trade ? result.tradeScenarios : result.poolBalances;
  const sections = trade
    ? ([
        ["Requested swap estimate", result.requestedTrade],
        ["Trade sizes and estimated output", metricRows],
        [
          "Largest tested trades below 1% impact",
          Array.isArray(result.largestTestedTradesBelowOnePercentImpact)
            ? result.largestTestedTradesBelowOnePercentImpact.filter(Boolean)
            : null,
        ],
        ["24-hour execution trend", result.executionTrend24h],
      ] as const)
    : ([
        ["Liquidity and volume", result.pool],
        ["Pool token balances", metricRows],
        ["24-hour token balance changes", result.poolBalanceChange24h],
        ["Token controls", result.tokenRisks],
      ] as const);

  return (
    <div className="lp-report">
      <h3>
        {typeof result.assessment === "string"
          ? result.assessment
          : "Trade analysis"}
      </h3>
      <p>{result.analysis}</p>
      {Array.isArray(result.findings) && (
        <ul>
          {result.findings.map((finding, index) => {
            if (
              !finding ||
              typeof finding !== "object" ||
              Array.isArray(finding) ||
              typeof finding.title !== "string" ||
              typeof finding.description !== "string" ||
              finding.description === result.analysis
            )
              return null;
            return (
              <li key={index}>
                <strong>{finding.title}</strong> {finding.description}
              </li>
            );
          })}
        </ul>
      )}
      {sections.map(([label, value]) => {
        if (
          !value ||
          typeof value !== "object" ||
          (Array.isArray(value) && !value.length)
        )
          return null;
        if (
          !Array.isArray(value) &&
          value.status === "unavailable" &&
          typeof value.reason === "string"
        )
          return (
            <section key={label}>
              <h4>{label}</h4>
              <p>{value.reason}</p>
            </section>
          );
        const view =
          !Array.isArray(value) && Array.isArray(value.balances)
            ? value.balances
            : value;
        return (
          <section key={label}>
            <h4>{label}</h4>
            <ResultTable result={view} />
          </section>
        );
      })}
      <details>
        <summary>Pool and report details</summary>
        <ResultTable
          result={Object.fromEntries(
            [
              "pair",
              "network",
              "poolAddress",
              "protocol",
              "poolFeePercent",
              "blockNumber",
              "blockTimeUtc",
              "blockHash",
              "coverage",
              "liquidityOwnership",
              "liquidityLocks",
            ]
              .filter((field) => Object.hasOwn(result, field))
              .map((field) => [field, result[field]]),
          )}
        />
      </details>
    </div>
  );
}
