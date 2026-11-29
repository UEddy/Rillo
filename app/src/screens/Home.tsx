import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../contract/api";
import { MOCK } from "../contract/mock";
import { useAsync, go, href } from "../lib/hooks";
import { isMeAddress } from "../lib/format";
import { Blocks } from "../components/Blocks";
import { PoolScene } from "../components/PoolScene";
import { ScorePath } from "../components/ScorePath";
import { AgentLine } from "../components/AgentLine";
import { TERMS, APR_PCT } from "../contract/terms";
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
const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * BEFORE. The first screen: dark, grey, quiet, no yellow anywhere. The problem in a
 * few words and one image: the ladder exists, but nothing can stand on it. A wallet
 * with no ring waits on the first step; the ones thrown away before it fall off.
 */
function Before({ tall }: { tall: boolean }) {
  return (
    <section class="hero-scene before enter" data-enter aria-labelledby="hero-h">
      <div class="wrap">
        <div class="hero-text hero-row">
          <div class="hero-act">
            <h1 id="hero-h" class="billboard rise">
              Onchain credit can't tell who you are.
            </h1>
            <ul class="before-list fade" style={{ "--i": 0 } as never}>
              <li>No credit history a lender can use.</li>
              <li>A wallet you can throw away after a default.</li>
              <li>Loans that need more collateral than you borrow.</li>
            </ul>
          </div>
          <div class="hero-object">
            <Blocks
              limits={TERMS.limits}
              unit={TERMS.asset}
              mode="before"
              tall={tall}
              label="Four unlit steps in the dark. A grey wallet with no ME ID stands on the first; the wallets thrown away before it fall off the edge."
            />
          </div>
        </div>
        <p class="titlecard">
          Rillo: credit from {usdt(TERMS.limits[0])} to {usdt(TERMS.limits[TERMS.limits.length - 1])} for verified people on ME Network
        </p>
      </div>
    </section>
  );
}

/**
 * THE SHIFT. The ME ID arrives: one person, one record that can't be thrown away.
 * The same ladder as the screen before, now lit. When it comes on screen the person
 * (yellow, with the ring) lands on tier 0, the step lights and the limits appear.
 * Product terms only (contract/terms.ts); the demo's are on the run page and in the FAQ.
 */
function Shift({ run, tall }: { run?: RunEntry[]; tall: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const [play] = useState(() => typeof window !== "undefined" && !reduced());
  useEffect(() => {
    const svg = ref.current?.querySelector(".blocks");
    if (!svg || !play) return;
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          svg.classList.add("lit-up");
          io.disconnect();
        }
      },
      { threshold: 0.45 },
    );
    io.observe(svg);
    return () => io.disconnect();
  }, [play]);
  return (
    <section class="shift-scene" ref={ref} aria-labelledby="h-shift">
      <div class="wrap">
        <div class="split">
          <div class="split-copy hero-act">
            <h2 id="h-shift" class="shift-h">
              Then your ME&nbsp;ID arrives.
            </h2>
            <p class="fact">
              One person, one record you can't throw away. <b>{TERMS.feePct}% per loan</b>, limits from {usdt(TERMS.limits[0])} to{" "}
              {usdt(TERMS.limits[TERMS.limits.length - 1])}, one tier at a time.
            </p>
            <Lookup />
            <Tries run={run} />
            <p class="demo-note">Live demo runs on ME testnet with test MEC and shortened timers.</p>
          </div>
          <div class="split-visual">
            <Blocks
              limits={TERMS.limits}
              unit={TERMS.asset}
              mode="shift"
              play={play}
              tall={tall}
              label={`The credit ladder, lit: ${TERMS.limits.map(usdt).join(", ")}. You, with your ME ID, stand on tier 0.`}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

export function Home() {
  const run = useAsync(() => api().run(), []);
  const runData = run.state === "ok" ? run.data : run.state === "error" ? [] : undefined;
  // a wide screen gives the ladder a taller drawing, so it fills the scene
  const [tall] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches);
  // The After sections render once the first screen has settled (or on the first
  // scroll), so their render never lands in the middle of the entrance.
  const [rest, setRest] = useState(false);
  useEffect(() => {
    const show = () => setRest(true);
    const t = setTimeout(show, 1200);
    window.addEventListener("scroll", show, { once: true, passive: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener("scroll", show);
    };
  }, []);
  return (
    <>
      <Before tall={tall} />
      <Shift run={runData} tall={tall} />
      {rest ? (
        <>
          <section class="band climb" aria-labelledby="h-grow">
            <div class="wrap">
              <div class="split">
                <div class="split-copy">
                  <h2 id="h-grow">Your credit limit climbs with every loan repaid on time.</h2>
                  <ol class="conds">
                    <li>
                      <b class="num">{TERMS.minUsePct}%</b>
                      <span>Borrow at least half your limit.</span>
                    </li>
                    <li>
                      <b class="num">{TERMS.holdDays} days</b>
                      <span>Hold the loan a week, then repay it on time.</span>
                    </li>
                    <li>
                      <b class="num">{TERMS.cooldownDays} days</b>
                      <span>At most one step up a week.</span>
                    </li>
                  </ol>
                  <p class="small">A late payment drops a tier. A default sends you back to tier 0.</p>
                </div>
                <div class="split-visual">
                  <ScorePath />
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

          <section class="band agents" aria-labelledby="h-agents">
            <div class="wrap split">
              <div class="split-copy">
                <h2 id="h-agents">Your AI agent gets a credit line, capped by you.</h2>
                <p class="lead">The agent gets the money. The debt stays on your ME ID, and you can close the line at any time.</p>
              </div>
              <div class="split-visual">
                <AgentLine />
              </div>
            </div>
          </section>

          <PoolScene />
        </>
      ) : (
        <div aria-hidden="true" style={{ minHeight: "300svh" }} />
      )}
    </>
  );
}
