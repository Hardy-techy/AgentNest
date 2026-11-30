"use client";

import { useState, type ChangeEvent } from "react";
import { marketplaceQieLabel, marketplaceQieNetwork } from "@/lib/qie-networks";
import {
  ArrowDownToLine,
  Check,
  LoaderCircle,
  ShieldCheck,
} from "lucide-react";
import {
  DEFAULT_RECIPE,
  SAMPLE_CSV,
  type Product,
  type Exclusion,
  type Recipe,
} from "@/lib/schema";
import { CHECKOUT_PRICE } from "@/lib/qie-spec";

type Preview = {
  products: Product[];
  excluded: Exclusion[];
  acceptedCount: number;
  excludedCount: number;
};

export function CreateCase({
  busy,
  onCreate,
  onCancel,
  testnet = false,
  authenticated = false,
  nativeCheckout = false,
  serviceName,
}: {
  testnet?: boolean;
  authenticated?: boolean;
  nativeCheckout?: boolean;
  serviceName?: string;
  busy?: string;
  onCreate: (body: unknown) => Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState("Normalize supplier catalog");
  const [input, setInput] = useState(SAMPLE_CSV);
  const [fileName, setFileName] = useState("supplier-catalog.csv");
  const [recipe, setRecipe] = useState<Recipe>(DEFAULT_RECIPE);
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState<Preview>();
  const [previewing, setPreviewing] = useState(false);

  function invalidate() {
    setApproved(false);
    setPreview(undefined);
    setError(undefined);
  }
  function updateRecipe(key: keyof Recipe, value: string) {
    setRecipe((r) => ({ ...r, [key]: value }));
    invalidate();
  }
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError("Choose a CSV smaller than 2 MB.");
      return;
    }
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setError("Choose a .csv file.");
      return;
    }
    try {
      setInput(await file.text());
      setFileName(file.name);
      invalidate();
    } catch {
      setError("This file could not be read. Try selecting it again.");
    }
  }
  async function previewRules() {
    setPreviewing(true);
    setError(undefined);
    setApproved(false);
    try {
      if (authenticated) {
        const { executionApi } = await import("@/lib/execution-api");
        setPreview(
          await executionApi<Preview>({ input, recipe }, "/api/preview"),
        );
        return;
      }
      const response = await fetch("/api/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input, recipe }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setPreview(data);
    } catch (e) {
      setError((e as Error).message);
      setPreview(undefined);
    } finally {
      setPreviewing(false);
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{serviceName ? "Prepare your catalog job" : "Open a case"}</h1>
          <p>
            {serviceName
              ? `Review the source and acceptance rules for ${serviceName}.`
              : "Make the acceptance rules explicit before the work begins."}
          </p>
        </div>
        <button className="button ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <form
        className="create-layout"
        onSubmit={(e) => {
          e.preventDefault();
          if (preview && approved)
            void onCreate({ title, input, fileName, recipe }).catch((e) =>
              setError((e as Error).message),
            );
        }}
      >
        <section className="form-section">
          <fieldset disabled={previewing || !!busy} className="form-fields">
            <label className="field">
              Case title
              <input
                value={title}
                minLength={3}
                maxLength={100}
                required
                onChange={(e) => {
                  setTitle(e.target.value);
                  setApproved(false);
                }}
              />
            </label>
            <div className="section-heading">
              <h2>Source data</h2>
              <label className="upload-button">
                <ArrowDownToLine size={14} />
                Upload CSV
                <input type="file" accept=".csv,text/csv" onChange={upload} />
              </label>
            </div>
            <p className="muted form-help">
              {testnet
                ? "Upload or paste a catalog with up to 30 rows and 12 KB of mapped data. Running the job sends the mapped fields to Gemini."
                : "Start with the synthetic sample or use a product CSV. Maximum 2 MB / 5,000 rows."}
            </p>
            <label className="field">
              {fileName}
              <textarea
                className="csv-editor"
                spellCheck={false}
                rows={11}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  invalidate();
                }}
                required
              />
            </label>
            <div className="section-heading">
              <h2>Acceptance rules</h2>
              <span className="small-tag">PRODUCT-CSV / 1</span>
            </div>
            <div className="mapping-grid">
              <label className="field">
                Product ID column
                <input
                  value={recipe.idColumn}
                  required
                  onChange={(e) => updateRecipe("idColumn", e.target.value)}
                />
              </label>
              <label className="field">
                Name column
                <input
                  value={recipe.nameColumn}
                  required
                  onChange={(e) => updateRecipe("nameColumn", e.target.value)}
                />
              </label>
              <label className="field">
                Price column
                <input
                  value={recipe.priceColumn}
                  required
                  onChange={(e) => updateRecipe("priceColumn", e.target.value)}
                />
              </label>
              <label className="field">
                Decimal separator
                <select
                  value={recipe.decimal}
                  onChange={(e) => updateRecipe("decimal", e.target.value)}
                >
                  <option value="dot">Dot — 12.50</option>
                  <option value="comma">Comma — 12,50</option>
                </select>
              </label>
            </div>
            <ul className="rule-list">
              <li>
                <Check size={14} />
                Trim surrounding whitespace.
              </li>
              <li>
                <Check size={14} />
                Keep the first valid row for each product ID.
              </li>
              <li>
                <Check size={14} />
                Require a name and a non-negative price with at most two
                decimals.
              </li>
              <li>
                <Check size={14} />
                Account for every source row, including rejected rows.
              </li>
            </ul>
            <button
              type="button"
              className="button secondary preview-button"
              onClick={previewRules}
              disabled={previewing || !!busy}
            >
              {previewing ? (
                <LoaderCircle className="spin" size={15} />
              ) : (
                <ShieldCheck size={15} />
              )}
              {previewing ? "Checking preview…" : "Preview these rules"}
            </button>
          </fieldset>
          {error ? (
            <div className="alert error" role="alert">
              {error}
            </div>
          ) : null}
          {preview ? (
            <section className="preview-results" aria-live="polite">
              <div className="section-heading">
                <h2>Review the expected result</h2>
                <span className="muted">
                  {preview.acceptedCount} accepted · {preview.excludedCount}{" "}
                  excluded
                </span>
              </div>
              <p className="form-help">
                Preview only, before funding. Up to eight rows are shown below.
              </p>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Source row</th>
                      <th>Product ID</th>
                      <th>Name</th>
                      <th className="number">Price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.products.map((p) => (
                      <tr key={p.sourceRow}>
                        <td>{p.sourceRow}</td>
                        <td>{p.id}</td>
                        <td>{p.name}</td>
                        <td className="number mono">{p.price}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {preview.excluded.length ? (
                <ul className="preview-exclusions">
                  {preview.excluded.map((row) => (
                    <li key={row.sourceRow}>
                      Row {row.sourceRow}: {row.reason}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </section>
        <aside className="funding-form">
          <h2>Fund the agreement</h2>
          <div className="amount-large">
            {nativeCheckout ? CHECKOUT_PRICE : "5.00"}
            <span>{nativeCheckout ? marketplaceQieLabel : "TEST"}</span>
          </div>
          <p>
            {nativeCheckout
              ? "Approve the rules, then fund the job with one wallet transaction."
              : serviceName
                ? "Open the case first. You can review and fund the escrow from the case file."
                : testnet
                  ? "Your wallet will fund the QIE testnet escrow after you approve the rules."
                  : "Deposited into the local escrow contract. Unused budget returns to the buyer."}
          </p>
          <dl>
            {!nativeCheckout && (
              <>
                <div>
                  <dt>Provider bond</dt>
                  <dd>1.00 TEST</dd>
                </div>
                <div>
                  <dt>Non-delivery penalty</dt>
                  <dd>0.50 TEST</dd>
                </div>
              </>
            )}
            <div>
              <dt>Quality failure</dt>
              <dd>Full buyer refund</dd>
            </div>
            <div>
              <dt>Provider mode</dt>
              <dd>{testnet ? "Gemini Flash-Lite" : "Gemini or scripted"}</dd>
            </div>
          </dl>
          {!preview ? (
            <p className="preview-reminder">
              Preview your rules before approving the agreement.
            </p>
          ) : null}
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={approved}
              onChange={(e) => setApproved(e.target.checked)}
              required
              disabled={!preview || !!busy || previewing}
            />
            <span>
              I approve this input, mapping and rule set. They become fixed when
              funded.
            </span>
          </label>
          <button
            className="button primary full-width"
            type="submit"
            disabled={!preview || !approved || !!busy || previewing}
          >
            {busy === "create" ? (
              <LoaderCircle size={16} className="spin" />
            ) : (
              <ShieldCheck size={16} />
            )}
            {busy === "create"
              ? "Committing agreement…"
              : serviceName
                ? "Open case"
                : testnet
                  ? "Use this agreement"
                  : "Commit rules & fund case"}
          </button>
          <small>
            {nativeCheckout
              ? `${marketplaceQieNetwork.name} · shared escrow`
              : testnet
                ? "QIE testnet · TEST escrow token"
                : "Local development funds only. No real QUSDC."}
          </small>
          {authenticated && (
            <small>
              The approved CSV and case evidence are shared with your selected
              provider.
            </small>
          )}
        </aside>
      </form>
    </>
  );
}
