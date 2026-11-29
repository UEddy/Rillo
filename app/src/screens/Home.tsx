import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../contract/api";
import { MOCK } from "../contract/mock";
import { useAsync, go, href } from "../lib/hooks";
import { isMeAddress } from "../lib/format";
import { Blocks } from "../components/Blocks";
import { PoolScene } from "../components/PoolScene";
import { ScorePath } from "../components/ScorePath";
import { AgentLine } from "../components/AgentLine";
import { ScoreCard } from "../components/ScoreCard";
import { TERMS, APR_PCT } from "../contract/terms";
import { REPO } from "../config";
import type { RunEntry } from "../contract/run";

export function Lookup({ initial = "", autoFocus = false, id = "lookup" }: { initial?: string; autoFocus?: boolean; id?: string }) {
  const [v, setV] = useState(initial);
  const [err, setErr] = useState("");
  const submit = (e: Event) => {
    e.preventDefault();
    const a = v.trim();
    if (!isMeAddress(a)) {
      setErr("That isn't an ME address. It starts with me1 and is 41 characters long.");
      return;
    }
    setErr("");
    go({ name: "score", address: a });
  };
  return (
    <form class="lookup" onSubmit={submit} noValidate role="search" aria-label={id === "lookup" ? "Check a score" : "Check another score"}>
      <label class="label" for={id} style={{ marginBottom: 8 }}>
        ME address
      </label>
      <div class="field">
        <input
          id={id}
          class="mono"
          type="text"
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          placeholder="me1…"
          value={v}
          onInput={(e) => setV((e.target as HTMLInputElement).value)}
          aria-invalid={err ? "true" : "false"}
          aria-describedby={err ? `${id}-err` : undefined}
          autoFocus={autoFocus}
        />
        <button class="btn primary" type="submit">
          Check a score
        </button>
      </div>
      <p id={`${id}-err`} class="small bad" role="status" style={{ marginTop: err ? 8 : 0 }}>
        {err}
      </p>
    </form>
  );
}

/** Addresses to try: the samples, or the recorded run's borrower on the live chain. */
export function Tries({ run }: { run?: RunEntry[] }) {
  const a = api();
  const borrower = run?.find((e) => e.step?.id === "borrow_on_time")?.signer;
  const items = a.mock
    ? [
        ["The run's borrower", MOCK.borrower],
        ["Frozen", MOCK.frozen],
        ["New", MOCK.newcomer],
      ]
    : borrower
      ? [["The run's borrower", borrower]]
      : [];
  if (!items.length) return null;
  return (
    <p class="tries">
      <span class="muted">Try</span>
      {items.map(([label, addr]) => (
        <a class="link" href={href({ name: "score", address: addr })}>
          {label}
        </a>
      ))}
    </p>
  );
}

const usdt = (n: number) => `${n.toLocaleString("en-US")} ${TERMS.asset}`;

/**
 * The opening scene. Dark, with yellow as the light. The headline at billboard
 * scale, one action, and the credit ladder as an object that builds itself: the
 * tiers rise, the person climbs from tier 0 to tier 1, and the limit unlocks.
 * Product terms only (contract/terms.ts); the demo's are on the run page and in the FAQ.
 */
function Hero({ run }: { run?: RunEntry[] }) {
  const ref = useRef<HTMLElement>(null);
  // the hand-off from dark to light: as the page scrolls on, the scene lifts away
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const read = () => {
      raf = 0;
      const k = Math.min(1, Math.max(0, window.scrollY / (el.offsetHeight * 0.9)));
      el.style.setProperty("--lift", k.toFixed(3));
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    window.addEventListener("scroll", on, { passive: true });
    return () => {
      window.removeEventListener("scroll", on);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  const [play] = useState(() => typeof window !== "undefined" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  // a wide screen gives the ladder a taller drawing, so it fills the scene
  const [tall] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches);
  return (
    <section class="hero-scene enter" data-enter ref={ref} aria-labelledby="hero-h">
        <div class="wrap">
          <div class="hero-text hero-row">
            <div class="hero-act">
              <h1 id="hero-h" class="billboard rise">
                Credit that climbs with your ME&nbsp;ID.
              </h1>
              <div class="fade" style={{ "--i": 0 } as never}>
                <p class="fact">
                  <b>{TERMS.feePct}% per loan.</b> Limits from {usdt(TERMS.limits[0])} to {usdt(TERMS.limits[TERMS.limits.length - 1])}, one tier at a
                  time.
                </p>
                <Lookup />
                <Tries run={run} />
                <p class="demo-note">Live demo runs on ME testnet with test MEC and shortened timers.</p>
              </div>
            </div>
            <div class="hero-object">
              <Blocks
                limits={TERMS.limits}
                unit={TERMS.asset}
                from={0}
                tier={1}
                play={play}
                tall={tall}
                pick
                theme="dark"
                label={`The credit ladder: ${TERMS.limits.map(usdt).join(", ")}. A new ME ID repays its first loan on time and steps up from ${usdt(TERMS.limits[0])} to ${usdt(TERMS.limits[1])}.`}
              />
            </div>
          </div>
          <ul class="hero-facts" aria-label="What Rillo is built on">
            <li>A CosmWasm contract on ME Hub</li>
            <li>Unaudited: testnet first</li>
            <li>Credit follows the ME ID, not the wallet</li>
            <li>
              <a class="link" href={REPO} target="_blank" rel="noopener">
                Source on GitHub
              </a>
            </li>
            <li>
              <a class="link" href={href({ name: "run" })}>
                The recorded run
              </a>
            </li>
          </ul>
        </div>
    </section>
  );
}

export function Home() {
  const run = useAsync(() => api().run(), []);
  const runData = run.state === "ok" ? run.data : run.state === "error" ? [] : undefined;
  // The sections below the fold render once the opening has played (or on the first
  // scroll), so their render never lands in the middle of the hero's sequence.
  const [rest, setRest] = useState(false);
  useEffect(() => {
    const show = () => setRest(true);
    const t = setTimeout(show, 1800);
    window.addEventListener("scroll", show, { once: true, passive: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener("scroll", show);
    };
  }, []);
  return (
    <>
      <Hero run={runData} />
      {rest ? (
        <>
          <section class="band limits" aria-labelledby="h-grow">
            <div class="wrap">
              <div class="split">
                <div class="split-copy">
                  <h2 id="h-grow">Credit limits rise one tier at a time.</h2>
                  <ol class="conds">
                    <li>
                      <b class="num">{TERMS.minUsePct}%</b>
                      <span>Borrow at least half your limit. Small loans don't move you up.</span>
                    </li>
                    <li>
                      <b class="num">{TERMS.holdDays} days</b>
                      <span>Hold the loan at least a week, then repay it on time.</span>
                    </li>
                    <li>
                      <b class="num">{TERMS.cooldownDays} days</b>
                      <span>Wait at least a week between steps up.</span>
                    </li>
                  </ol>
                  <p class="small">
                    Every ME ID starts at a score of 500: +25 for each on-time repayment, −30 for a late one, −150 for a default. A late
                    payment drops a tier; a default sends you back to tier 0.
                  </p>
                </div>
                <div class="split-visual">
                  <ScoreCard />
                </div>
              </div>
              <dl class="termrow" aria-label="The price of Rillo credit">
                <div>
                  <dt>Fee per loan</dt>
                  <dd class="num">{TERMS.feePct}%</dd>
                </div>
                <div>
                  <dt>Term</dt>
                  <dd class="num">{TERMS.termDays} days</dd>
                </div>
                <div>
                  <dt>Grace</dt>
                  <dd class="num">{TERMS.graceDays} days</dd>
                </div>
                <div>
                  <dt>A year, if rolled</dt>
                  <dd class="num">about {APR_PCT}%</dd>
                </div>
              </dl>
            </div>
          </section>

          <PoolScene />

          <section class="band agents" aria-labelledby="h-agents">
            <div class="wrap split">
              <div class="split-copy">
                <h2 id="h-agents">Give your AI agent a credit line you control.</h2>
                <p class="lead">
                  Set a cap and the agent borrows up to it. The money goes to the agent; the debt stays on your ME ID, and you can close the line
                  at any time.
                </p>
              </div>
              <div class="split-visual">
                <AgentLine />
              </div>
            </div>
          </section>

          <section class="band runband" aria-labelledby="h-run">
            <div class="wrap">
              <h2 id="h-run">One Rillo borrower, start to finish, on testnet.</h2>
              <p class="lead" style={{ marginTop: 16 }}>
                A shortened copy with 10-minute loans: on time, late, a default, and the way back.
              </p>
              <p>
                <a class="link go" href={href({ name: "run" })}>
                  See all {run.state === "ok" && run.data.length ? run.data.length : 15} steps
                </a>
              </p>
              <div class="runchart">
                <ScorePath />
              </div>
            </div>
          </section>
        </>
      ) : (
        <div aria-hidden="true" style={{ minHeight: "500svh" }} />
      )}
    </>
  );
}
