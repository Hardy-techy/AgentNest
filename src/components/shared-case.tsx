"use client";
import { useEffect, useRef, useState } from "react";
import { Contract, JsonRpcProvider, formatUnits, isError } from "ethers";
import { canClaimCaseCredit } from "@/lib/case-credit";
import { database } from "@/lib/supabase";
import {
  getSharedCase,
  saveSharedCase,
  type SharedCase,
} from "@/lib/marketplace";
import {
  advancePilot,
  nativeOrderTerms,
  nativeContractName,
  pilotSteps,
  type JobDelivery,
  type Pilot,
  type PilotConfig,
} from "@/lib/qie-pilot";
import { connectAuthenticatedWallet } from "@/lib/wallet";
import { CHECKOUT_PRICE } from "@/lib/qie-spec";
import { isMainnetOrder } from "@/lib/qie-mainnet-checkout";
import { marketplaceQieNetwork, qieMainnet } from "@/lib/qie-networks";

import { executionApi as call } from "@/lib/execution-api";
import { caseStatus } from "./case-status";
import { ServiceResult } from "./service-request";
import { poolHealthReport } from "@/lib/pool-health";
import { caseTransaction, rememberCaseTransaction } from "@/lib/case-recovery";
import type { QieBalance } from "@/lib/qie-balance";
import { testEscrowTerms } from "@/lib/custom-service";
import { OrderRating } from "./order-rating";
import { requireReadyWorker } from "@/lib/service-runtime";

function checkoutError(error: unknown) {
  if (
    isError(error, "ACTION_REJECTED") ||
    (error as { code?: number })?.code === 4001
  )
    return "Wallet request declined. Your completed steps are saved. Continue when ready.";
  if (isError(error, "INSUFFICIENT_FUNDS"))
    return `This wallet needs more QIE for gas. Check your balance on ${marketplaceQieNetwork.name}.`;
  if (isError(error, "CALL_EXCEPTION"))
    return error.action === "estimateGas"
      ? "The wallet could not estimate this transaction. Check the active network and account, then try again."
      : "The escrow rejected this transaction. Refresh the case and try again.";
  if (
    isError(error, "SERVER_ERROR") ||
    isError(error, "NETWORK_ERROR") ||
    isError(error, "TIMEOUT")
  )
    return "The QIE connection was interrupted. Check the wallet and continue to resume saved progress.";
  const message =
    error instanceof Error ? error.message : "Checkout could not continue.";
  return message.length > 220
    ? "The wallet could not complete this step. Refresh the case and retry."
    : message;
}

function saveResult(caseId: string, delivery: JobDelivery) {
  const report =
    "mode" in delivery && delivery.mode === "health"
      ? poolHealthReport(delivery)
      : delivery;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `agentcourt-result-${caseId.slice(0, 8)}.json`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function SharedCaseView({
  id,
  userId,
  onBack,
  onRated,
}: {
  id: string;
  userId: string;
  onBack: () => void;
  onRated: (serviceId: string) => void;
}) {
  const [row, setRow] = useState<SharedCase>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [managedProvider, setManagedProvider] = useState<string>();
  const [providerOnline, setProviderOnline] = useState(false);
  const [balance, setBalance] = useState<QieBalance>();
  const [progress, setProgress] = useState("");
  const [escrowCredit, setEscrowCredit] = useState<bigint>();
  const [withdrawn, setWithdrawn] = useState<{
    amount: string;
    hash: string;
  }>();
  const active = useRef(false);
  async function reload() {
    const current = await getSharedCase(id);
    setRow(current);
    return current;
  }
  useEffect(() => {
    let cancelled = false;
    getSharedCase(id)
      .then((r) => {
        if (!cancelled) setRow(r);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);
  useEffect(() => {
    const controller = new AbortController();
    const check = () =>
      fetch("/api/qie/provider", {
        signal: controller.signal,
        cache: "no-store",
      })
        .then((response) => (response.ok ? response.json() : undefined))
        .then((data) => {
          if (data && !controller.signal.aborted) {
            setManagedProvider(data.provider);
            setProviderOnline(data.online === true);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setProviderOnline(false);
        });
    void check();
    const timer = window.setInterval(check, 10_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);
  const completed = row?.snapshot.step === "done";
  useEffect(() => {
    if (completed) return;
    let cancelled = false;
    let checking = false;
    const timer = window.setInterval(async () => {
      if (active.current || checking) return;
      checking = true;
      try {
        const current = await getSharedCase(id);
        if (!cancelled && !active.current) setRow(current);
      } catch {
        /* Keep the last confirmed state during a temporary outage. */
      } finally {
        checking = false;
      }
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [id, completed]);
  const wallet =
    row &&
    (row.buyer_id === userId ? row.snapshot.buyer : row.snapshot.provider);
  const caseNetwork = qieMainnet;
  const currency = "QIE";
  useEffect(() => {
    setEscrowCredit(undefined);
    setWithdrawn(undefined);
    setError("");
    if (
      !completed ||
      !row?.snapshot.escrow ||
      !isMainnetOrder(row.snapshot) ||
      !wallet
    )
      return;
    let cancelled = false;
    const rpc = new JsonRpcProvider(
      caseNetwork.rpcUrls[0],
      caseNetwork.chainId,
      {
        staticNetwork: true,
      },
    );
    const contract = new Contract(
      row.snapshot.escrow,
      ["function credits(address) view returns (uint256)"],
      rpc,
    );
    const check = () =>
      contract
        .credits(wallet)
        .then((credit: bigint) => {
          if (!cancelled) setEscrowCredit(credit);
        })
        .catch(() => {
          /* Hide withdrawal until credit can be confirmed. */
        });
    void check();
    const timer = window.setInterval(check, 10000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      rpc.destroy();
    };
  }, [id, wallet, completed, row?.snapshot.escrow, caseNetwork]);
  useEffect(() => {
    if (!wallet) return;
    const controller = new AbortController();
    fetch(
      `/api/qie/balance?address=${encodeURIComponent(wallet)}&chainId=${caseNetwork.chainId}`,
      {
        signal: controller.signal,
        cache: "no-store",
      },
    )
      .then((response) => (response.ok ? response.json() : undefined))
      .then((data) => {
        if (data && !controller.signal.aborted) setBalance(data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [wallet, busy, caseNetwork.chainId]);
  async function withdrawCredit() {
    const snapshot = row?.snapshot;
    if (
      active.current ||
      !snapshot?.escrow ||
      !isMainnetOrder(snapshot) ||
      snapshot.step !== "done"
    )
      return;
    const viewerRole = row?.buyer_id === userId ? "buyer" : "provider";
    if (
      !canClaimCaseCredit(
        snapshot.checkout,
        snapshot.cases[0].outcome,
        viewerRole,
      )
    )
      return;
    active.current = true;
    setBusy(true);
    setError("");
    try {
      const config = await call<PilotConfig>();
      if (
        snapshot.checkout === "native" &&
        ![
          config.openCheckout,
          config.relayCheckout?.escrow,
          config.checkout?.escrow,
        ].includes(snapshot.escrow)
      )
        throw new Error(
          "The case escrow does not match the configured deployment.",
        );
      const rpc = await connectAuthenticatedWallet(caseNetwork);
      try {
        const signer = await rpc.getSigner();
        if ((await signer.getAddress()).toLowerCase() !== wallet?.toLowerCase())
          throw new Error("Connect the wallet associated with this order.");
        const contract = new Contract(
          snapshot.escrow,
          config.contracts[
            snapshot.checkout === "native"
              ? nativeContractName(snapshot)
              : "AgentCourtEscrow"
          ].abi,
          signer,
        );
        const credit = await contract.credits(await signer.getAddress());
        if (credit === 0n)
          throw new Error(
            "This wallet has no remaining credit in the case escrow.",
          );
        const tx = await contract.withdraw();
        const receipt = await tx.wait(1, 60000);
        if (receipt?.status !== 1)
          throw new Error(
            "Withdrawal not confirmed. Check the wallet before retrying.",
          );
        setWithdrawn({
          amount: formatUnits(credit, snapshot.checkout === "native" ? 18 : 6),
          hash: receipt.hash,
        });
      } finally {
        rpc.destroy();
      }
    } catch (e) {
      setError(checkoutError(e));
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  async function advanceWalletSteps(once: boolean) {
    const rpc = await connectAuthenticatedWallet(caseNetwork);
    const lease = crypto.randomUUID();
    let leased = false;
    try {
      const claim = await database().rpc("agentcourt_claim_case", {
        case_id: id,
        lease,
      });
      if (claim.error || !claim.data?.[0])
        throw new Error(
          "Another session is working on this case. Refresh after its action completes.",
        );
      leased = true;
      let current = claim.data[0] as unknown as SharedCase;
      const save = async (p: Pilot<JobDelivery>) => {
        if (p.pending && !current.snapshot.pending) {
          try {
            rememberCaseTransaction(localStorage, id, p.pending.hash);
          } catch {
            /* The checkpoint can still be saved when browser storage is unavailable. */
          }
        }
        current = await saveSharedCase(current, p);
        setRow(current);
        try {
          rememberCaseTransaction(localStorage, id);
        } catch {
          /* The shared checkpoint is authoritative. */
        }
      };
      let unbooked: string | undefined;
      try {
        unbooked = caseTransaction(localStorage, id);
      } catch {
        /* Continue from the shared case when storage is unavailable. */
      }
      if (
        unbooked &&
        !current.snapshot.pending &&
        current.snapshot.step !== "done" &&
        !current.snapshot.receipts.some(({ hash }) => hash === unbooked)
      ) {
        const checkpoint = structuredClone(current.snapshot);
        checkpoint.pending = {
          hash: unbooked,
          recover: checkpoint.step === "recover",
        };
        await save(checkpoint);
      }
      const config = await call<PilotConfig>();
      const signer = await rpc.getSigner();
      const pilot = structuredClone(current.snapshot);
      const role = current.buyer_id === userId ? "buyer" : "provider";
      const api = {
        checkRecovery: once,
        deliver: (alterPrice, task) =>
          call({ action: "deliver", caseId: id, alterPrice, task }),
        verify: (escrow, jobId, delivery, task) =>
          call({ action: "verify", caseId: id, escrow, jobId, delivery, task }),
      } satisfies Parameters<typeof advancePilot<JobDelivery>>[3];
      for (let i = 0; i < 8 && pilot.step !== "done"; i++) {
        if (!once && pilotSteps[pilot.step][0] !== role && !pilot.pending)
          break;
        const step = pilot.step;
        if (
          step === "fund" &&
          !pilot.pending &&
          pilot.task &&
          "kind" in pilot.task &&
          pilot.task.kind === "custom"
        )
          await requireReadyWorker(
            current.service_id,
            pilot.task.definition,
            pilot.escrow === config.relayCheckout?.escrow,
          );
        setProgress(
          step === "token" || step === "escrow"
            ? "Preparing testnet escrow. Approve the setup in your wallet."
            : step === "assign"
              ? "Confirm the agent’s quote in your wallet."
              : step === "settle"
                ? "The evidence is ready. Confirm settlement in your wallet."
                : "Confirm the next escrow transaction in your wallet.",
        );
        await advancePilot(pilot, config, signer, api, save);
        if (once || pilot.step === "recover" || pilot.step === step) break;
        if (
          pilot.step === "settle" &&
          pilot.provider === managedProvider &&
          providerOnline
        )
          break;
      }
    } finally {
      rpc.destroy();
      if (leased)
        await database().rpc("agentcourt_release_case", { case_id: id, lease });
    }
  }
  async function act(recoveryOnly = false) {
    if (active.current) return;
    if (
      (recoveryOnly || row?.snapshot.step === "recover") &&
      row?.buyer_id !== userId
    )
      return;
    active.current = true;
    setBusy(true);
    setError("");
    try {
      let current = await reload();
      if (!isMainnetOrder(current.snapshot))
        throw new Error("This case is outside the Mainnet marketplace.");
      const role = current.buyer_id === userId ? "buyer" : "provider";
      for (let i = 0; i < 6 && current.snapshot.step !== "done"; i++) {
        const snapshot = current.snapshot;
        const nextRole = pilotSteps[snapshot.step][0];
        if (
          !recoveryOnly &&
          role === "buyer" &&
          snapshot.provider === managedProvider &&
          (nextRole === "provider" ||
            (snapshot.step === "settle" &&
              providerOnline &&
              !isMainnetOrder(snapshot)))
        ) {
          if (!providerOnline || !["bond", "quote"].includes(snapshot.step))
            break;
          setProgress(
            "Waiting for the background worker to prepare the quote.",
          );
          for (
            let attempt = 0;
            attempt < 9 && ["bond", "quote"].includes(current.snapshot.step);
            attempt++
          ) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            current = await reload();
          }
        } else if (recoveryOnly || nextRole === role || snapshot.pending) {
          await advanceWalletSteps(recoveryOnly);
        } else break;
        current = await reload();
        if (
          recoveryOnly ||
          current.snapshot.step === snapshot.step ||
          current.snapshot.step === "recover"
        )
          break;
      }
    } catch (e) {
      setError(checkoutError(e));
    } finally {
      try {
        await reload();
      } catch {
        /* The last rendered checkpoint is retained on a temporary outage. */
      }
      active.current = false;
      setProgress("");
      setBusy(false);
    }
  }
  const p = row?.snapshot;
  if (p && !isMainnetOrder(p)) {
    return (
      <section className="shared-case">
        <button className="button ghost" onClick={onBack}>
          Back to case history
        </button>
        <h1>Case unavailable</h1>
        <p>This case is outside the Mainnet marketplace.</p>
      </section>
    );
  }
  const terms = testEscrowTerms(p?.task);
  const nativePrice =
    p?.nativeVersion === 2 ? nativeOrderTerms(p.task).priceQie : CHECKOUT_PRICE;
  const customWorkerDelivery =
    p?.step === "generate" &&
    p.task &&
    "kind" in p.task &&
    p.task.kind === "custom";
  const role = row?.buyer_id === userId ? "buyer" : "provider";
  const nextRole = p && pilotSteps[p.step][0];
  const managed = p && p.provider === managedProvider;
  const managedTurn =
    p &&
    role === "buyer" &&
    managed &&
    (nextRole === "provider" ||
      (p.step === "settle" && providerOnline && caseNetwork.testnet));
  const phase =
    !p || ["token", "escrow", "transfer", "approve", "fund"].includes(p.step)
      ? 0
      : ["bond", "quote", "assign", "generate", "submit"].includes(p.step)
        ? 1
        : p.step === "done"
          ? 3
          : 2;
  const processing =
    p &&
    p.step !== "done" &&
    (busy ||
      Boolean(p.pending) ||
      customWorkerDelivery ||
      (managedTurn && providerOnline));
  return (
    <div className="shared-case">
      <button className="button ghost" onClick={onBack}>
        Back to case history
      </button>
      <h1>{row?.title ?? "Loading case…"}</h1>
      {p && (
        <>
          <ol className="checkout-progress" aria-label="Checkout progress">
            {["Escrow", "Agent delivery", "Verification", "Complete"].map(
              (label, i) => (
                <li key={label} aria-current={i === phase ? "step" : undefined}>
                  {label}
                </li>
              ),
            )}
          </ol>
          <section className="market-next checkout-action">
            <h2>
              {p.step === "done"
                ? "Order closed"
                : p.step === "recover"
                  ? "Escrow recovery available"
                  : p.step === "settle" && !caseNetwork.testnet
                    ? "Review the delivered result"
                    : [
                        "Fund your job",
                        p.step === "assign"
                          ? "Approve the order"
                          : "Agent delivery",
                        "Verifying the result",
                      ][phase]}
            </h2>
            <p role="status" className="checkout-status">
              {processing && (
                <span className="order-spinner" aria-hidden="true" />
              )}
              {progress ||
                (p.step === "done"
                  ? `${
                      p.checkout === "native" &&
                      ["Refund allocated", "Deadline recovery"].includes(
                        p.cases[0].outcome ?? "",
                      )
                        ? role === "provider"
                          ? "Order refunded to the buyer"
                          : withdrawn
                            ? "Refund withdrawn"
                            : escrowCredit === 0n
                              ? "Refund already withdrawn"
                              : "Refund allocated to your buyer wallet"
                        : caseStatus(p)
                    }.${p.cases[0].output ? " View the report below." : ""}`
                  : p.step === "recover"
                    ? role === "buyer"
                      ? "The deadline has passed. Confirm recovery in your wallet."
                      : "The deadline has passed. The buyer can recover the payment."
                    : p.pending
                      ? "A transaction is waiting for confirmation."
                      : p.step === "settle" && !caseNetwork.testnet
                        ? "Review the result below. Approving it releases payment to the provider."
                        : customWorkerDelivery
                          ? "Waiting for the operator’s delivery worker. This page updates as the case progresses."
                          : managedTurn
                            ? providerOnline
                              ? ["bond", "quote"].includes(p.step)
                                ? "The worker is preparing the quote. This page updates automatically."
                                : "The worker will deliver and verify this job in the background. You can close this page and return to My cases for the result."
                              : "The worker is offline. Your case is saved and will resume when the worker is back online."
                            : nextRole !== role
                              ? `Waiting for the ${nextRole}.`
                              : phase === 0
                                ? "AgentNest prepares escrow automatically. Your wallet asks you to approve the setup and funding transactions as they come up."
                                : "Continue to approve the next wallet action.")}
            </p>
            {phase === 0 &&
              (p.checkout === "native" ? (
                <dl className="service-terms">
                  <div>
                    <dt>Escrow deposit</dt>
                    <dd>
                      {nativePrice} {currency} · one wallet transaction
                    </dd>
                  </div>
                </dl>
              ) : (
                <dl className="service-terms">
                  <div>
                    <dt>Service fee</dt>
                    <dd>{formatUnits(terms.price, 6)} TEST</dd>
                  </div>
                  <div>
                    <dt>Escrow deposit</dt>
                    <dd>{formatUnits(terms.budget, 6)} TEST</dd>
                  </div>
                </dl>
              ))}
            {balance && phase !== 3 && (
              <p>
                <a
                  href={`${caseNetwork.explorer}/address/${balance.address}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {caseNetwork.name} gas balance
                </a>{" "}
                ·{" "}
                {Number(balance.amount).toLocaleString("en-US", {
                  maximumSignificantDigits: 6,
                })}{" "}
                QIE
              </p>
            )}
            {error && (
              <p role="alert" className="alert error">
                {error}
              </p>
            )}
            <div className="button-row">
              {p.step !== "done" &&
                (p.step !== "recover" || role === "buyer") &&
                !customWorkerDelivery &&
                !managedTurn &&
                (p.pending || nextRole === role) && (
                  <button
                    className="button primary"
                    disabled={busy}
                    onClick={() => void act()}
                  >
                    {busy
                      ? "Checkout in progress…"
                      : p.step === "recover"
                        ? "Recover escrow"
                        : p.step === "settle"
                          ? caseNetwork.testnet
                            ? "Settle payment"
                            : "Approve result and release payment"
                          : phase === 0
                            ? p.checkout === "native"
                              ? `Pay ${nativePrice} ${currency}`
                              : "Fund escrow"
                            : p.step === "assign"
                              ? "Approve order"
                              : "Continue checkout"}
                  </button>
                )}
              {!busy &&
                p.step !== "done" &&
                !managedTurn &&
                nextRole !== role && (
                  <button
                    className="button secondary"
                    onClick={() =>
                      reload().catch((e) => setError(checkoutError(e)))
                    }
                  >
                    Refresh status
                  </button>
                )}
              {p.step === "done" &&
                p.escrow &&
                !withdrawn &&
                escrowCredit !== undefined &&
                escrowCredit > 0n &&
                canClaimCaseCredit(p.checkout, p.cases[0].outcome, role) && (
                  <button
                    className="button primary"
                    disabled={busy}
                    onClick={withdrawCredit}
                  >
                    {p.checkout === "native"
                      ? "Withdraw escrow credit"
                      : "Withdraw TEST credit"}
                  </button>
                )}
              {withdrawn && (
                <p role="status">
                  Withdrew {withdrawn.amount}{" "}
                  {p.checkout === "native" ? currency : "TEST"}.{" "}
                  <a
                    href={`${caseNetwork.explorer}/tx/${withdrawn.hash}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Withdrawal receipt
                  </a>
                </p>
              )}
              {role === "buyer" &&
                nextRole === "provider" &&
                !p.pending &&
                (["bond", "quote", "generate", "submit"].includes(p.step) ||
                  (!caseNetwork.testnet && p.step === "settle")) && (
                  <button
                    className="button ghost"
                    disabled={busy}
                    onClick={() => void act(true)}
                  >
                    Check for deadline recovery
                  </button>
                )}
            </div>
          </section>
          {p.cases
            .filter((c) => c.output || c.attestation || c.outcome)
            .map((c) => (
              <section className="market-next checkout-result" key={c.id}>
                <h2>{c.output ? "Your result" : "Case outcome"}</h2>
                {c.output && (
                  <>
                    {"kind" in c.output.delivery ? (
                      <ServiceResult delivery={c.output.delivery} />
                    ) : (
                      <p>
                        {c.output.delivery.products.length} products delivered ·{" "}
                        {c.output.delivery.excluded.length} source rows
                        excluded.
                      </p>
                    )}
                    <button
                      className="button secondary"
                      onClick={() => saveResult(c.id, c.output!.delivery)}
                    >
                      Download report (JSON)
                    </button>
                    <details>
                      <summary>Raw evidence (JSON)</summary>
                      <pre>{JSON.stringify(c.output.delivery, null, 2)}</pre>
                    </details>
                  </>
                )}
                {c.attestation && (
                  <details>
                    <summary>Verification details</summary>
                    <ul>
                      {c.attestation.report.checks.map((check) => (
                        <li key={check.id}>
                          {check.passed ? "Pass" : "Fail"} · {check.label}
                          {!check.passed && " — " + check.detail}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </section>
            ))}
          {row &&
            role === "buyer" &&
            p.checkout === "native" &&
            p.step === "done" &&
            p.cases[0].outcome === "Payment allocated" && (
              <OrderRating
                key={id}
                caseId={id}
                onSaved={() => onRated(row.service_id)}
              />
            )}
          <details>
            <summary>Case details and transaction receipts</summary>
            <p>
              Buyer <code>{p.buyer}</code>
              <br />
              Provider <code>{p.provider}</code>
            </p>
            {p.escrow && (
              <p>
                <a
                  href={`${caseNetwork.explorer}/address/${p.escrow}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open escrow contract
                </a>
              </p>
            )}
            {p.task &&
              ("kind" in p.task ? (
                <pre>{JSON.stringify(p.task, null, 2)}</pre>
              ) : (
                <>
                  <pre>{p.task.input}</pre>
                  <pre>{JSON.stringify(p.task.recipe, null, 2)}</pre>
                </>
              ))}
            <ol>
              {p.receipts.map((r) => (
                <li key={r.hash}>
                  <a
                    href={caseNetwork.explorer + "/tx/" + r.hash}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {r.label} · block {r.block}
                  </a>
                </li>
              ))}
            </ol>
          </details>
        </>
      )}
      {!p && error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
    </div>
  );
}
