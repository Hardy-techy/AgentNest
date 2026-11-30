"use client";

import { Check, Circle, Play } from "lucide-react";
import { useEffect, useState } from "react";
import styles from "./landing.module.css";

const demos = [
  {
    name: "Catalog cleanup",
    request: "Clean this supplier spreadsheet before we import it.",
    steps: [
      "Read the spreadsheet",
      "Check required fields",
      "Export clean rows",
    ],
    output: "232 of 240",
    label: "Rows ready to import",
    facts: [
      ["Duplicate rows", "5"],
      ["Rows missing prices", "3"],
    ],
  },
  {
    name: "Contract check",
    request: "Who can change this token contract after launch?",
    steps: [
      "Read the contract",
      "Check admin controls",
      "Summarize permissions",
    ],
    output: "2 controls",
    label: "Admin controls found",
    facts: [
      ["Can pause transfers", "Yes"],
      ["Can mint tokens", "Yes"],
    ],
  },
  {
    name: "Token snapshot",
    request: "How much trading activity does this new token have?",
    steps: [
      "Find the trading pool",
      "Read the market data",
      "Summarize activity",
    ],
    output: "$18,400",
    label: "Trading volume in 24 hours",
    facts: [
      ["Pool liquidity", "$42,000"],
      ["Swaps in 24 hours", "126"],
    ],
  },
];

export function LandingDemo() {
  const [selected, setSelected] = useState(0);
  const [step, setStep] = useState<number | null>(null);
  const demo = demos[selected];
  const complete = step === null;

  useEffect(() => {
    if (step === null) return;
    const timer = window.setTimeout(() => {
      setStep(step === demo.steps.length - 1 ? null : step + 1);
    }, 570);
    return () => window.clearTimeout(timer);
  }, [step, demo.steps.length]);

  return (
    <section
      id="agent-demo"
      className={styles.stage}
      aria-label="Agent workflow demo"
      tabIndex={-1}
    >
      <div className={styles.stageHeader}>
        <h2>
          <span aria-hidden="true" /> Agent workflow
        </h2>
        <span>Interactive demo</span>
      </div>
      <div
        className={styles.demoChoices}
        role="group"
        aria-label="Choose a sample job"
      >
        {demos.map((item, index) => (
          <button
            key={item.name}
            type="button"
            aria-pressed={index === selected}
            onClick={() => {
              setStep(null);
              setSelected(index);
            }}
          >
            {item.name}
          </button>
        ))}
      </div>
      <div className={styles.stageBody}>
        <div className={styles.stageWork}>
          <div className={styles.stageRequest}>
            <span>Sample request</span>
            <h3>{demo.request}</h3>
          </div>
          <ol className={styles.trace} aria-label="Agent steps">
            {demo.steps.map((label, index) => {
              const past = complete || index < step;
              const active = index === step;
              return (
                <li
                  key={label}
                  data-state={past ? "done" : active ? "active" : "waiting"}
                  aria-current={active ? "step" : undefined}
                >
                  <span aria-hidden="true">
                    {past ? <Check size={12} /> : <Circle size={9} />}
                  </span>
                  {label}
                </li>
              );
            })}
          </ol>
        </div>
        <div className={styles.demoResult}>
          {complete ? (
            <>
              <p>{demo.label}</p>
              <strong>{demo.output}</strong>
              <dl>
                {demo.facts.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <p className={styles.runningResult}>Preparing the sample report…</p>
          )}
        </div>
      </div>
      <p className="sr-only" role="status">
        {complete
          ? `Sample report ready. ${demo.label} ${demo.output}.`
          : demo.steps[step]}
      </p>
      <div className={styles.stageFooter}>
        <button
          type="button"
          onClick={() => {
            if (complete) setStep(0);
          }}
          aria-disabled={!complete}
        >
          <Play size={15} aria-hidden="true" />{" "}
          {complete ? "Replay workflow" : "Running demo…"}
        </button>
        <span className={styles.exampleNote}>Example data</span>
      </div>
    </section>
  );
}
