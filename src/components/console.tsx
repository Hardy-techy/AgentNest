"use client";

import { CreateCase } from "./create-case";
import { BrandLogo } from "./brand-logo";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  BookOpen,
  Check,
  Circle,
  CircleAlert,
  Copy,
  FileText,
  FlaskConical,
  FolderOpen,
  LoaderCircle,
  Plus,
  ShieldCheck,
  Terminal,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import { PROVIDERS, type Job } from "@/lib/schema";

type ChainInfo = {
  chainId: number;
  token: string;
  escrow: string;
  buyer: string;
  provider: string;
  verifier: string;
  buyerCredit: string;
  providerCredit: string;
};
type Screen = "cases" | "create" | "guide" | "accounts";
type Tab = "evidence" | "agreement" | "activity";
const PHASE_LABEL: Record<Job["phase"], string> = {
  FUNDED: "Awaiting provider",
  ASSIGNED: "Assigned",
  SUBMITTED: "Under review",
  PASSED: "Payment allocated",
  FAILED: "Refund allocated",
  DELIVERY_TIMEOUT: "Delivery timeout",
  VERIFIER_TIMEOUT: "Verifier timeout",
  CANCELLED: "Cancelled",
};
const shortHash = (hash: string) => `${hash.slice(0, 10)}…${hash.slice(-6)}`;
const localTime = (value: string) =>
  new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(
    url,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Request failed. Try again.");
  return data as T;
}

function Hash({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timeout.current), []);
  return (
    <button
      className="hash"
      title={value}
      aria-label={`Copy ${label}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          timeout.current = setTimeout(() => setCopied(false), 1800);
        } catch {
          setCopied(false);
        }
      }}
    >
      <code>{shortHash(value)}</code>
      {copied ? <Check size={12} /> : <Copy size={12} />}
      <span className="sr-only" aria-live="polite">
        {copied ? "Copied" : ""}
      </span>
    </button>
  );
}

function Status({ job }: { job: Job }) {
  const tone =
    job.phase === "PASSED"
      ? "positive"
      : ["FAILED", "DELIVERY_TIMEOUT", "VERIFIER_TIMEOUT"].includes(job.phase)
        ? "negative"
        : "pending";
  return (
    <span className={`status ${tone}`}>
      <span />
      {PHASE_LABEL[job.phase]}
    </span>
  );
}

export function Console() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selected, setSelected] = useState<string>();
  const [screen, setScreen] = useState<Screen>("cases");
  const [tab, setTab] = useState<Tab>("evidence");
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [chain, setChain] = useState<ChainInfo>();
  const [chainError, setChainError] = useState<string>();
  const job = jobs.find((j) => j.id === selected);

  useEffect(() => {
    let cancelled = false;
    api<{ jobs: Job[] }>("/api/jobs")
      .then((data) => {
        if (!cancelled) {
          setJobs(data.jobs);
          setSelected(data.jobs[0]?.id);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    api<ChainInfo>("/api/chain")
      .then((data) => {
        if (!cancelled) setChain(data);
      })
      .catch((e) => {
        if (!cancelled) setChainError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function refreshChain() {
    try {
      setChain(await api<ChainInfo>("/api/chain"));
      setChainError(undefined);
    } catch (e) {
      setChainError((e as Error).message);
    }
  }
  function openCase(id: string) {
    setSelected(id);
    setScreen("cases");
    setTab("evidence");
    setError(undefined);
    setNotice(undefined);
  }
  async function action(name: string, body: unknown) {
    if (!job || busy) return;
    setBusy(name);
    setError(undefined);
    setNotice(undefined);
    try {
      const { job: updated } = await api<{ job: Job }>(
        `/api/jobs/${job.id}`,
        body,
      );
      setJobs((previous) =>
        previous.map((j) => (j.id === updated.id ? updated : j)),
      );
      await refreshChain();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <div className="shell">
      <a href="#main" className="skip-link">
        Skip to workspace
      </a>
      <header className="app-header">
        <button
          className="brand"
          onClick={() => setScreen("cases")}
          aria-label="AgentNest cases"
        >
          <BrandLogo />
        </button>
        <nav aria-label="Workspace">
          <button
            className={
              screen === "cases" || screen === "create"
                ? "nav-item active"
                : "nav-item"
            }
            onClick={() => setScreen("cases")}
          >
            <FolderOpen size={17} />
            Cases
          </button>
          <button
            className={screen === "guide" ? "nav-item active" : "nav-item"}
            onClick={() => setScreen("guide")}
          >
            <BookOpen size={17} />
            How it works
          </button>
          <button
            className={screen === "accounts" ? "nav-item active" : "nav-item"}
            onClick={() => setScreen("accounts")}
          >
            <Wallet size={17} />
            Local accounts
          </button>
        </nav>
        <div className="network">
          <span className={chain ? "network-dot" : "network-dot offline"} />
          {chain
            ? "Local chain"
            : chainError
              ? "Chain unavailable"
              : "Starting local chain"}
          <code>31337</code>
        </div>
      </header>
      <div
        className={
          screen === "cases" && jobs.length
            ? "workspace has-docket"
            : "workspace"
        }
      >
        {screen === "cases" && jobs.length > 0 ? (
          <aside className="docket" aria-label="Case history">
            <div className="recent-heading">
              Cases
              <button
                onClick={() => {
                  setScreen("create");
                  setError(undefined);
                }}
                aria-label="Create a new case"
              >
                <Plus size={15} />
              </button>
            </div>
            <div className="recent-cases">
              {jobs.length ? (
                jobs.map((item) => (
                  <button
                    className={`recent-case ${selected === item.id && screen === "cases" ? "selected" : ""}`}
                    key={item.id}
                    aria-current={selected === item.id ? "true" : undefined}
                    onClick={() => openCase(item.id)}
                  >
                    <FileText size={14} />
                    <span>
                      {item.title}
                      <small>{PHASE_LABEL[item.phase]}</small>
                    </span>
                    <span
                      className={`case-dot ${item.phase === "PASSED" ? "green" : item.phase === "FAILED" ? "red" : ""}`}
                    />
                  </button>
                ))
              ) : (
                <p className="sidebar-empty">Your first case starts here.</p>
              )}
            </div>
          </aside>
        ) : null}
        <main id="main" className="main" tabIndex={-1}>
          {screen === "cases" && jobs.length > 0 ? (
            <label className="mobile-case-picker">
              Case history
              <select
                value={selected ?? ""}
                onChange={(e) => openCase(e.target.value)}
              >
                {jobs.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title} · {item.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {error ? (
            <div className="alert error" role="alert">
              <CircleAlert size={17} />
              <span>{error}</span>
              <button
                aria-label="Dismiss error"
                onClick={() => setError(undefined)}
              >
                <X size={15} />
              </button>
            </div>
          ) : null}
          {notice ? (
            <div className="alert success" role="status">
              <Check size={17} />
              <span>{notice}</span>
            </div>
          ) : null}
          {chainError ? (
            <div className="alert error" role="alert">
              <CircleAlert size={17} />
              <span>{chainError}</span>
              <button onClick={refreshChain}>Retry connection</button>
            </div>
          ) : null}

          {screen === "guide" ? (
            <Guide />
          ) : screen === "accounts" ? (
            <Accounts
              chain={chain}
              busy={busy}
              withdraw={async (role) => {
                setBusy(`withdraw-${role}`);
                setError(undefined);
                setNotice(undefined);
                try {
                  const result = await api<{ amount: string; txHash: string }>(
                    "/api/chain",
                    { role },
                  );
                  setNotice(
                    `${result.amount} TEST withdrawn to the local ${role} wallet. Transaction: ${result.txHash}`,
                  );
                  await refreshChain();
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(undefined);
                }
              }}
            />
          ) : screen === "create" ? (
            <CreateCase
              busy={busy}
              onCancel={() => setScreen("cases")}
              onCreate={async (body) => {
                setBusy("create");
                setError(undefined);
                setNotice(undefined);
                try {
                  const result = await api<{ job: Job }>("/api/jobs", body);
                  setJobs((previous) => [result.job, ...previous]);
                  openCase(result.job.id);
                  await refreshChain();
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(undefined);
                }
              }}
            />
          ) : loading ? (
            <div className="loading-state">
              <LoaderCircle className="spin" size={20} />
              Loading local cases…
            </div>
          ) : !job ? (
            <EmptyWorkspace
              create={() => setScreen("create")}
              guide={() => setScreen("guide")}
            />
          ) : (
            <>
              <div className="page-heading dossier-heading">
                <div>
                  <h1>{job.title}</h1>
                  <div className="case-meta">
                    <code>{job.id.slice(0, 8).toUpperCase()}</code>
                    <span>
                      <FileText size={13} aria-hidden="true" /> {job.fileName}
                    </span>
                  </div>
                </div>
                <button
                  className="button secondary"
                  onClick={() => {
                    setScreen("create");
                    setError(undefined);
                  }}
                >
                  <Plus size={15} />
                  New case
                </button>
              </div>
              <div className="case-summary">
                <section
                  className="case-decision"
                  aria-label="Case status and actions"
                >
                  {!job.allocation ? <Status job={job} /> : null}
                  <NextAction job={job} busy={busy} action={action} />
                  {!job.allocation ? (
                    <div className="recovery-controls">
                      {job.phase === "FUNDED" ? (
                        <button
                          className="text-link"
                          disabled={!!busy}
                          onClick={() => action("cancel", { action: "cancel" })}
                        >
                          Cancel unassigned case & refund
                        </button>
                      ) : (
                        <>
                          <span>
                            Recovery requires the on-chain deadline to have
                            passed.
                          </span>
                          <button
                            className="text-link"
                            disabled={!!busy}
                            onClick={() =>
                              action("recover", { action: "recover" })
                            }
                          >
                            Check timeout recovery
                          </button>
                        </>
                      )}
                    </div>
                  ) : null}
                  {job.allocation && job.report && job.delivery ? (
                    <dl className="case-facts">
                      <div>
                        <dt>Checks passed</dt>
                        <dd>
                          {
                            job.report.checks.filter((check) => check.passed)
                              .length
                          }{" "}
                          of {job.report.checks.length}
                        </dd>
                      </div>
                      <div>
                        <dt>Delivered rows</dt>
                        <dd>{job.delivery.products.length}</dd>
                      </div>
                      <div>
                        <dt>Excluded rows</dt>
                        <dd>{job.delivery.excluded.length}</dd>
                      </div>
                    </dl>
                  ) : null}
                  <Lifecycle job={job} />
                </section>
                <Settlement job={job} accounts={() => setScreen("accounts")} />
              </div>
              <div className="case-layout">
                <section className="case-content">
                  <div
                    className="tabs"
                    role="tablist"
                    aria-label="Case sections"
                  >
                    {(
                      [
                        ["evidence", "Evidence"],
                        ["agreement", "Agreement"],
                        ["activity", "Activity"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        role="tab"
                        aria-selected={tab === value}
                        aria-controls={`panel-${value}`}
                        id={`tab-${value}`}
                        key={value}
                        className={tab === value ? "tab active" : "tab"}
                        onClick={() => setTab(value)}
                      >
                        {label}
                        {value === "evidence" && job.report ? (
                          <span>
                            {job.report.checks.filter((c) => c.passed).length}/
                            {job.report.checks.length}
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                  <div
                    role="tabpanel"
                    id={`panel-${tab}`}
                    aria-labelledby={`tab-${tab}`}
                  >
                    {tab === "agreement" ? (
                      <Agreement job={job} />
                    ) : tab === "activity" ? (
                      <Activity job={job} />
                    ) : (
                      <Evidence job={job} />
                    )}
                  </div>
                </section>
                <aside className="case-aside">
                  <div className="commitments">
                    <h3>Evidence hashes</h3>
                    <label>
                      Input file
                      <Hash value={job.inputHash} label="input hash" />
                    </label>
                    <label>
                      Agreement
                      <Hash value={job.specHash} label="agreement hash" />
                    </label>
                    {job.deliveryHash ? (
                      <label>
                        Delivery
                        <Hash value={job.deliveryHash} label="delivery hash" />
                      </label>
                    ) : null}
                    {job.report ? (
                      <label>
                        Report
                        <Hash
                          value={job.report.reportHash}
                          label="report hash"
                        />
                      </label>
                    ) : null}
                    <a
                      className="text-link"
                      href={`/api/jobs/${job.id}?format=evidence`}
                    >
                      <ArrowDownToLine size={14} />
                      Export case file
                    </a>
                  </div>
                </aside>
              </div>
            </>
          )}
          <footer className="page-footer">
            <span>Local development · TEST tokens</span>
          </footer>
        </main>
      </div>
    </div>
  );
}

function EmptyWorkspace({
  create,
  guide,
}: {
  create: () => void;
  guide: () => void;
}) {
  return (
    <div className="empty-workspace">
      <div className="empty-intro">
        <h1>Cases</h1>
        <p>
          Create a case to set acceptance rules, verify a provider’s delivery,
          and settle payment.
        </p>
        <div className="button-row">
          <button className="button primary" onClick={create}>
            <Plus size={16} />
            Create your first case
          </button>
          <button className="button ghost" onClick={guide}>
            Walk through the flow
            <ArrowRight size={15} />
          </button>
        </div>
      </div>
      <div className="example-case">
        <div className="example-case-head">
          <span>Sample workflow</span>
        </div>
        <div className="example-task">
          <h2>Normalize a supplier catalog</h2>
          <p>
            A messy CSV goes in. A checked, traceable product list comes out.
          </p>
        </div>
        <ol className="example-flow">
          <li>
            <span>1</span>
            <div>
              <strong>Agree</strong>
              <p>Commit the input and acceptance rules.</p>
            </div>
          </li>
          <li>
            <span>2</span>
            <div>
              <strong>Deliver</strong>
              <p>A provider locks a bond and does the work.</p>
            </div>
          </li>
          <li>
            <span>3</span>
            <div>
              <strong>Verify</strong>
              <p>A separate checker reproduces the result.</p>
            </div>
          </li>
          <li>
            <span>4</span>
            <div>
              <strong>Settle</strong>
              <p>The contract allocates payment or refund.</p>
            </div>
          </li>
        </ol>
      </div>
      <div className="empty-note">
        <Terminal size={16} />
        <span>
          Your local chain runs real Solidity contracts with valueless TEST
          tokens. No wallet extension or API key is needed for this walkthrough.
        </span>
      </div>
    </div>
  );
}

function Lifecycle({ job }: { job: Job }) {
  const steps = ["Funded", "Assigned", "Delivered", "Verified", "Settled"];
  const completed = [
    true,
    !!job.provider,
    !!job.deliveryHash && job.phase !== "ASSIGNED",
    !!job.report,
    !!job.allocation,
  ];
  return (
    <ol className="lifecycle" aria-label="Job progress">
      {steps.map((label, i) => (
        <li className={completed[i] ? "done" : ""} key={label}>
          <span className="step-icon">
            {completed[i] ? <Check size={13} /> : <Circle size={9} />}
          </span>
          {label}
          {i < steps.length - 1 ? <span className="step-line" /> : null}
        </li>
      ))}
    </ol>
  );
}

function NextAction({
  job,
  busy,
  action,
}: {
  job: Job;
  busy?: string;
  action: (name: string, body: unknown) => Promise<void>;
}) {
  if (job.phase === "FUNDED")
    return (
      <section className="provider-section">
        <div className="section-heading">
          <div>
            <h2>Choose a provider</h2>
            <p>
              Compare local test quotes. Each provider signs its terms and locks
              a bond.
            </p>
          </div>
        </div>
        <div className="provider-list">
          {PROVIDERS.map((provider) => (
            <div
              className={`provider-row ${provider.id === "faulty" ? "faulty" : ""}`}
              key={provider.id}
            >
              <span className={`provider-avatar ${provider.id}`}>
                {provider.id === "faulty" ? (
                  <FlaskConical size={17} />
                ) : (
                  provider.name.slice(0, 1)
                )}
              </span>
              <div className="provider-description">
                <strong>
                  {provider.name}
                  {provider.id === "faulty" ? <span>Test fixture</span> : null}
                </strong>
                <p>{provider.description}</p>
              </div>
              <div className="provider-price">
                {provider.price}
                <small>TEST</small>
              </div>
              <button
                className="button secondary compact"
                disabled={!!busy}
                onClick={() =>
                  action(`assign-${provider.id}`, {
                    action: "assign",
                    provider: provider.id,
                  })
                }
              >
                {busy === `assign-${provider.id}` ? (
                  <LoaderCircle className="spin" size={14} />
                ) : (
                  "Assign"
                )}
                <span className="sr-only"> {provider.name}</span>
                <ArrowRight size={13} />
              </button>
            </div>
          ))}
        </div>
      </section>
    );
  if (job.allocation)
    return (
      <div
        className={`verdict-banner ${job.phase === "PASSED" ? "pass" : "fail"}`}
      >
        {job.phase === "PASSED" ? (
          <ShieldCheck size={23} />
        ) : (
          <XCircle size={23} />
        )}
        <div>
          <h2>
            {job.phase === "PASSED"
              ? "Payment allocated"
              : job.phase === "FAILED"
                ? "Buyer refund allocated"
                : job.phase === "CANCELLED"
                  ? "Case cancelled"
                  : "Deadline recovery completed."}
          </h2>
          <p>{job.allocation.reason}</p>
        </div>
      </div>
    );
  const next =
    job.phase === "ASSIGNED"
      ? {
          action: "execute",
          title: "Ready for delivery",
          copy:
            job.provider === "gemini"
              ? "Send the mapped CSV values to Google Gemini. The verifier will check the returned delivery."
              : "Run the selected scripted worker against the committed rules.",
          button:
            job.provider === "gemini"
              ? "Run Gemini Flash-Lite"
              : "Run scripted worker",
          icon: <Terminal size={16} />,
        }
      : job.report
        ? {
            action: "settle",
            title: job.report.passed
              ? "The delivery passed verification"
              : "The delivery failed verification",
            copy: "The named verifier signs the evidence. The contract applies the agreed allocation.",
            button: job.report.passed
              ? "Settle provider payment"
              : "Settle buyer refund",
            icon: <Wallet size={16} />,
          }
        : {
            action: "verify",
            title: "Delivery is ready for independent review",
            copy: "Recompute the result from the original input and compare every committed check.",
            button: "Verify delivery",
            icon: <ShieldCheck size={16} />,
          };
  return (
    <div className="action-panel">
      <div>
        <h2>{next.title}</h2>
        <p>{next.copy}</p>
      </div>
      <button
        className="button primary"
        disabled={!!busy}
        onClick={() => action(next.action, { action: next.action })}
      >
        {busy ? <LoaderCircle className="spin" size={16} /> : next.icon}
        {busy ? "Processing…" : next.button}
      </button>
    </div>
  );
}

function Evidence({ job }: { job: Job }) {
  return (
    <div className="evidence-content">
      {job.execution ? (
        <p className="form-help">
          {job.execution.model} · {(job.execution.durationMs / 1000).toFixed(1)}{" "}
          s
          {job.execution.totalTokens === undefined
            ? ""
            : ` · ${job.execution.totalTokens} total tokens`}
        </p>
      ) : null}
      {job.report ? (
        <section className="verification">
          <div className="section-heading">
            <h2>Verification report</h2>
            <span className="report-version">{job.report.version}</span>
          </div>
          <div className="checks">
            {job.report.checks.map((check) => (
              <div
                className={`check-row ${check.passed ? "pass" : "fail"}`}
                key={check.id}
              >
                <strong>{check.label}</strong>
                <p>{check.detail}</p>
                <span>{check.passed ? "Pass" : "Fail"}</span>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <div className="evidence-placeholder">
          <ShieldCheck size={23} />
          <div>
            <h3>
              {job.delivery
                ? "The provider has delivered. Now check the evidence."
                : "Verification starts with a delivery."}
            </h3>
            <p>
              The verifier independently reproduces the expected result. A
              provider cannot approve its own work.
            </p>
          </div>
        </div>
      )}
      {job.delivery ? (
        <>
          <div className="section-heading">
            <div>
              <h2>Delivered products</h2>
              <p>
                {job.delivery.products.length} accepted rows · source row
                numbers exclude the header
              </p>
            </div>
            <a className="text-link" href={`/api/jobs/${job.id}?format=output`}>
              <ArrowDownToLine size={14} />
              CSV
            </a>
          </div>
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
                {job.delivery.products.map((product) => (
                  <tr key={product.sourceRow}>
                    <td className="muted mono">{product.sourceRow}</td>
                    <td>
                      <code>{product.id}</code>
                    </td>
                    <td>{product.name}</td>
                    <td className="number mono">{product.price}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details className="exclusions">
            <summary>
              {job.delivery.excluded.length} excluded rows
              <span>Rejections & duplicates</span>
            </summary>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Source row</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {job.delivery.excluded.map((row) => (
                    <tr key={row.sourceRow}>
                      <td className="mono">{row.sourceRow}</td>
                      <td>{row.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <a
              className="text-link"
              href={`/api/jobs/${job.id}?format=excluded`}
            >
              Download exclusion report
              <ArrowDownToLine size={13} />
            </a>
          </details>
        </>
      ) : (
        <section className="source-preview">
          <div className="section-heading">
            <h2>Committed source</h2>
            <span className="muted">{job.fileName}</span>
          </div>
          <pre>
            {job.input.slice(0, 4000)}
            {job.input.length > 4000 ? "\n… Preview truncated" : ""}
          </pre>
        </section>
      )}
    </div>
  );
}

function Settlement({ job, accounts }: { job: Job; accounts: () => void }) {
  return (
    <section className="settlement">
      <div className="section-heading">
        <h2>Settlement</h2>
        <Wallet size={16} />
      </div>
      <dl>
        <div>
          <dt>Buyer deposit</dt>
          <dd>{job.budget} TEST</dd>
        </div>
        {job.price ? (
          <div>
            <dt>Provider quote</dt>
            <dd>{job.price} TEST</dd>
          </div>
        ) : null}
        <div>
          <dt>Provider bond</dt>
          <dd>{job.bond} TEST</dd>
        </div>
        <div>
          <dt>Platform fee</dt>
          <dd>0.00 TEST</dd>
        </div>
      </dl>
      {job.allocation ? (
        <div className="allocation">
          <h3>Withdrawal allocation</h3>
          <div>
            <span>Buyer</span>
            <strong>{job.allocation.buyer} TEST</strong>
          </div>
          <div>
            <span>Provider</span>
            <strong>{job.allocation.provider} TEST</strong>
          </div>
          <button className="text-link" onClick={accounts}>
            View local accounts
            <ArrowRight size={14} />
          </button>
        </div>
      ) : (
        <div className="settlement-note">
          <ShieldCheck size={16} />
          <span>
            Funds stay in the contract until a verdict or an eligible timeout.
          </span>
        </div>
      )}
      <small>TEST has no real value.</small>
    </section>
  );
}

function Agreement({ job }: { job: Job }) {
  return (
    <div className="agreement">
      <h2>Acceptance specification</h2>
      <p>
        Committed before assignment. A different interpretation requires a new
        case.
      </p>
      <dl>
        {Object.entries({
          "Rule version": job.recipe.version,
          "Product ID source": job.recipe.idColumn,
          "Name source": job.recipe.nameColumn,
          "Price source": job.recipe.priceColumn,
          "Decimal separator": job.recipe.decimal,
          "Duplicate policy": "First valid row wins",
          Whitespace: "Trim",
          Verification: "Named development signer",
        }).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {job.deliveryDeadline ? (
        <p className="muted">
          Delivery deadline:{" "}
          {new Date(job.deliveryDeadline * 1000).toLocaleString()}. Verification
          deadline:{" "}
          {new Date(job.verificationDeadline! * 1000).toLocaleString()}. The
          chain timestamp governs recovery.
        </p>
      ) : null}
      <p className="trust-note">
        The checks establish compliance with these rules. They do not prove that
        source prices or product descriptions are factually true.
      </p>
    </div>
  );
}

function Activity({ job }: { job: Job }) {
  return (
    <ol className="activity">
      {job.events.map((event, index) => (
        <li key={`${event.at}-${index}`}>
          <span className="activity-node">
            <Check size={12} />
          </span>
          <div>
            <div className="activity-title">
              <strong>{event.title}</strong>
              <time dateTime={event.at}>{localTime(event.at)}</time>
            </div>
            <p>{event.detail}</p>
            {event.txHash ? (
              <Hash value={event.txHash} label="transaction hash" />
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Accounts({
  chain,
  busy,
  withdraw,
}: {
  chain?: ChainInfo;
  busy?: string;
  withdraw: (role: "buyer" | "provider") => Promise<void>;
}) {
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Local accounts</h1>
          <p>
            Inspect the development signers and withdraw allocated test credits.
          </p>
        </div>
      </div>
      {chain ? (
        <>
          <div className="accounts-list">
            {(["buyer", "provider"] as const).map((role) => (
              <section className="account-row" key={role}>
                <div className="account-icon">
                  <Wallet size={22} />
                </div>
                <div>
                  <h2>
                    {role === "buyer" ? "Buyer wallet" : "Provider wallet"}
                  </h2>
                  <Hash value={chain[role]} label={`${role} address`} />
                  <p>
                    {role === "provider"
                      ? "Shared by all local provider options, including Gemini."
                      : "Funds cases and receives refunds and unused budget."}
                  </p>
                </div>
                <div className="account-credit">
                  <strong>
                    {chain[`${role}Credit`]}
                    <span> TEST</span>
                  </strong>
                  <small>Withdrawable across all local cases</small>
                  <button
                    className="button secondary"
                    disabled={!!busy || Number(chain[`${role}Credit`]) === 0}
                    onClick={() => withdraw(role)}
                  >
                    {busy === `withdraw-${role}` ? (
                      <LoaderCircle className="spin" size={14} />
                    ) : (
                      <ArrowDownToLine size={14} />
                    )}
                    Withdraw {role} credits
                  </button>
                </div>
              </section>
            ))}
          </div>
          <section className="address-list">
            <h2>Contracts and verifier</h2>
            <div>
              <span>Escrow contract</span>
              <Hash value={chain.escrow} label="escrow address" />
            </div>
            <div>
              <span>Named verifier</span>
              <Hash value={chain.verifier} label="verifier address" />
            </div>
            <div>
              <span>Network</span>
              <code>Local EVM · 31337 · TEST</code>
            </div>
          </section>
        </>
      ) : (
        <div className="loading-state">
          <LoaderCircle className="spin" size={18} />
          Connecting to the local chain…
        </div>
      )}
      <p className="trust-note">
        These are public development accounts managed by the local server. They
        are not your personal wallets and must never hold real assets. This
        build refuses to sign on a chain other than 31337.
      </p>
    </>
  );
}

function Guide() {
  const sections = [
    {
      title: "The buyer sets the definition of done.",
      description:
        "Upload a CSV, review its column mapping, and agree to precise rules. The input and specification are hashed before funding, so neither party can quietly change the task.",
    },
    {
      title: "A provider commits to doing the work.",
      description:
        "Choose a quote. The provider signs the job, price, deadlines and bond terms. The contract locks the provider's bond and returns the buyer's unused budget as withdrawable credit.",
    },
    {
      title: "Delivery is a claim. Verification is a separate step.",
      description:
        "The provider submits products and a row-accounting report. A separate reference implementation rereads the original CSV and reconstructs the expected result. It checks commitments, exact prices, coverage and exclusions.",
    },
    {
      title: "The contract applies the verdict.",
      description:
        "A named verifier signs the report and delivery hashes. On PASS the provider earns its quote plus its returned bond. On FAIL the buyer gets the payment back and the provider gets only its own bond. No quality-based slashing.",
    },
    {
      title: "Deadlines provide a way out.",
      description:
        "The Solidity contract supports non-delivery and verifier-outage recovery. A delivery timeout refunds the buyer plus the agreed bond penalty. A verifier timeout refunds payment and returns the provider bond. Block timestamps govern eligibility.",
    },
  ];
  return (
    <div className="guide">
      <div className="page-heading">
        <div>
          <h1>How AgentNest works</h1>
          <p>
            A task agreement, a delivery, an independent check, and a payment
            rule.
          </p>
        </div>
      </div>
      <div className="guide-equation">
        <span>Agreed rules</span>
        <ArrowRight size={16} />
        <span>Agent work</span>
        <ArrowRight size={16} />
        <span>Evidence</span>
        <ArrowRight size={16} />
        <span>Settlement</span>
      </div>
      {sections.map((section, index) => (
        <section className="guide-section" key={section.title}>
          <span>{index + 1}</span>
          <div>
            <h2>{section.title}</h2>
            <p>{section.description}</p>
          </div>
        </section>
      ))}
      <div className="build-boundary">
        <h2>What this local build proves</h2>
        <p>
          The CSV transformation, independent verification, signed quotes,
          signed verdicts, EVM escrow, payouts and refunds run locally. TEST
          tokens are valueless. Gemini Flash-Lite can produce the delivery
          through Google's API. The scripted providers run locally.
        </p>
        <h2>What comes next</h2>
        <p>
          The repository includes a separate eve mapping assistant scaffold.
          The marketplace uses wallet signatures and records receipts on QIE
          Mainnet.
        </p>
      </div>
    </div>
  );
}
