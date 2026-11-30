"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Star } from "lucide-react";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { database } from "@/lib/supabase";

const scores = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export function OrderRating({
  caseId,
  onSaved,
}: {
  caseId: string;
  onSaved: () => void;
}) {
  const [choice, setChoice] = useState<number>();
  const [saved, setSaved] = useState<number | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const { data, error } = await database()
          .from("agentcourt_order_ratings")
          .select("score")
          .eq("case_id", caseId)
          .abortSignal(controller.signal)
          .maybeSingle();
        if (error) throw error;
        if (!controller.signal.aborted) setSaved(data?.score ?? null);
      } catch {
        if (!controller.signal.aborted) {
          setSaved(null);
          setError(
            "Couldn’t load your rating. You can retry by submitting a score.",
          );
        }
      }
    })();
    return () => controller.abort();
  }, [caseId]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!choice || busy || saved !== null) return;
    setBusy(true);
    setError("");
    try {
      const { data, error } = await database().functions.invoke<{
        score: number;
      }>("rate-order", {
        body: { caseId, score: choice },
      });
      if (error) throw error;
      if (!data || !scores.includes(data.score)) throw new Error();
      setSaved(data.score);
      onSaved();
    } catch (error) {
      const details =
        error instanceof FunctionsHttpError
          ? await error.context.json().catch(() => null)
          : null;
      setError(details?.error ?? "Couldn’t save your rating. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="order-rating" aria-labelledby="order-rating-heading">
      <h2 id="order-rating-heading">
        <Star size={20} aria-hidden="true" />
        Rate this service
      </h2>
      {typeof saved === "number" ? (
        <p className="rating-saved" role="status">
          <CheckCircle2 size={18} aria-hidden="true" />
          Your rating of <strong>{saved}/10</strong> was saved.
        </p>
      ) : saved === undefined ? (
        <p role="status">Loading your rating…</p>
      ) : (
        <form onSubmit={submit}>
          <fieldset disabled={busy}>
            <legend>How satisfied were you with this order?</legend>
            <div className="rating-scale">
              {scores.map((score) => (
                <label key={score}>
                  <input
                    className="sr-only"
                    type="radio"
                    name="order-score"
                    value={score}
                    checked={choice === score}
                    onChange={() => setChoice(score)}
                    aria-label={`${score} out of 10${score === 1 ? ", very dissatisfied" : score === 10 ? ", very satisfied" : ""}`}
                  />
                  <span aria-hidden="true">{score}</span>
                </label>
              ))}
            </div>
            <div className="rating-endpoints" aria-hidden="true">
              <span>Very dissatisfied</span>
              <span>Very satisfied</span>
            </div>
          </fieldset>
          <button className="button primary" disabled={!choice || busy}>
            {busy ? "Saving…" : "Submit rating"}
          </button>
          {error && (
            <p role="alert" className="alert error">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
