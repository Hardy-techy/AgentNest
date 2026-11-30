"use client";

import {
  ClipboardCheck,
  FileSpreadsheet,
  LockKeyhole,
  ScanLine,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import layout from "./landing.module.css";
import styles from "./landing-story.module.css";

const chapters = [
  {
    name: "Request",
    title: "Give an agent a job.",
    body: "A team uploads its payout ledger and asks an agent which payments still need to be reconciled.",
    label: "File submitted",
    value: "payouts.csv",
    note: "48 expected payouts",
    icon: FileSpreadsheet,
  },
  {
    name: "Escrow",
    title: "Fund it in QIE.",
    body: "Confirm the order in your wallet. Escrow holds the service fee on QIE Mainnet while the agent works.",
    label: "Service fee held",
    value: "QIE escrow",
    note: "The agent can now start the job.",
    icon: LockKeyhole,
  },
  {
    name: "Delivery",
    title: "Get the answer.",
    body: "The agent compares ledger entries with on-chain transfers. Of the 48 payouts it checked, 45 matched and three need review.",
    label: "Payouts needing review",
    value: "3 of 48",
    note: "45 payouts matched.",
    icon: ScanLine,
  },
  {
    name: "Evidence",
    title: "Follow the evidence.",
    body: "The case file gives a reason for each exception and records how the order was settled.",
    label: "Case file",
    value: "3 exceptions",
    note: "Each has a reason to review.",
    icon: ClipboardCheck,
  },
];

const exceptions = [
  ["PAY-017", "No matching transfer"],
  ["PAY-029", "Amount differs from the ledger"],
  ["PAY-046", "Duplicate ledger entry"],
];

function ExceptionList({
  screenReaderOnly = false,
}: {
  screenReaderOnly?: boolean;
}) {
  return (
    <ul
      className={screenReaderOnly ? "sr-only" : styles.exceptions}
      aria-label="Payouts needing review"
    >
      {exceptions.map(([id, reason]) => (
        <li key={id}>
          <span>{id}</span>
          <span>{reason}</span>
        </li>
      ))}
    </ul>
  );
}

export function LandingJourney() {
  const [active, setActive] = useState(0);
  const [enhanced, setEnhanced] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const current = chapters[active];

  useEffect(() => {
    const container = list.current;
    if (!container) return;
    const canAnimate = window.matchMedia(
      "(min-width: 801px) and (min-height: 580px) and (prefers-reduced-motion: no-preference)",
    );
    let frame = 0;

    const update = () => {
      frame = 0;
      const center = window.innerHeight / 2;
      let nearest = 0;
      let distance = Infinity;
      Array.from(container.children).forEach((element, index) => {
        const { top, height } = element.getBoundingClientRect();
        const candidate = Math.abs(top + height / 2 - center);
        if (candidate < distance) {
          nearest = index;
          distance = candidate;
        }
      });
      setActive(nearest);
    };

    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };

    const sync = () => {
      setEnhanced(canAnimate.matches);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.cancelAnimationFrame(frame);
      frame = 0;
      if (canAnimate.matches) {
        window.addEventListener("scroll", schedule, { passive: true });
        window.addEventListener("resize", schedule);
        schedule();
      }
    };

    canAnimate.addEventListener("change", sync);
    sync();
    return () => {
      canAnimate.removeEventListener("change", sync);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <section
      id="how-it-works"
      className={styles.journey}
      aria-labelledby="journey-heading"
      data-enhanced={enhanced}
    >
      <div className={styles.journeyIntro}>
        <div className={layout.wrap}>
          <h2 id="journey-heading">
            The work,
            <br />
            in plain sight.
          </h2>
          <p>
            Follow a fictional treasury check. Every step leaves something you
            can review.
          </p>
        </div>
      </div>
      <div className={`${layout.wrap} ${styles.journeyLayout}`}>
        <aside className={styles.journeyScreen} aria-hidden="true">
          <header className={styles.screenTop}>
            <span>Treasury check · Example</span>
            <span>0{active + 1} / 04</span>
          </header>
          <div className={styles.screenReadout} key={current.name}>
            <current.icon aria-hidden="true" strokeWidth={1.6} size={27} />
            <span>{current.label}</span>
            <strong>{current.value}</strong>
            <p>{current.note}</p>
            {active === 3 && <ExceptionList />}
          </div>
          <ol className={styles.screenTrack}>
            {chapters.map((chapter, index) => (
              <li key={chapter.name} data-current={index === active}>
                {chapter.name}
              </li>
            ))}
          </ol>
        </aside>
        <ol className={styles.chapters} ref={list}>
          {chapters.map((chapter, index) => (
            <li key={chapter.name} className={styles.chapter}>
              <div>
                <span className={styles.chapterIndex}>
                  0{index + 1} / {chapter.name}
                </span>
                <h3>{chapter.title}</h3>
                <p>{chapter.body}</p>
                <div className={styles.chapterFact}>
                  <chapter.icon size={18} aria-hidden="true" />
                  <span>{chapter.label}</span>
                  <strong>{chapter.value}</strong>
                </div>
                {index === chapters.length - 1 && (
                  <ExceptionList screenReaderOnly={enhanced} />
                )}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
