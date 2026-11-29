import { useEffect, useRef, useState } from "preact/hooks";
import type { Config } from "../contract/types";
import { api } from "../contract/api";
import { MOCK } from "../contract/mock";
import { useAsync, go, href } from "../lib/hooks";
import { isMeAddress, mecNumber, pct, duration } from "../lib/format";
import { friendly } from "../lib/lcd";
import { Skeleton } from "../components/ui";
import { LadderShape, Staircase } from "../components/Ladder";
import { DefaultMoment } from "../components/DefaultMoment";
import { ScorePath } from "../components/ScorePath";
import { AgentLine } from "../components/AgentLine";
import type { RunEntry } from "../contract/run";

export function Lookup({ initial = "", autoFocus = false }: { initial?: string; autoFocus?: boolean }) {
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
    <form class="lookup" onSubmit={submit} noValidate role="search">
      <label class="label" for="lookup" style={{ marginBottom: 8 }}>
        ME address
      </label>
      <div class="field">
        <input
          id="lookup"
          class="mono"
          type="text"
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          placeholder="me1…"
          value={v}
          onInput={(e) => setV((e.target as HTMLInputElement).value)}
          aria-invalid={err ? "true" : "false"}
          aria-describedby={err ? "lookup-err" : undefined}
          autoFocus={autoFocus}
        />
        <button class="btn primary" type="submit">
          Check a score
        </button>
      </div>
      <p id="lookup-err" class="small bad" role="status" style={{ marginTop: err ? 8 : 0 }}>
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

const UNLOCK_AT = 1300; // ms after load: the treads have built, then the step up

/**
 * The product on the first screen: a new ME ID repays its first qualifying loan
 * and the next limit unlocks. Drawn from the contract's own limit ladder, so it
 * is true for every ME ID, with no one's record needed to show it.
 */
function Showcase({ cfg }: { cfg: Config | null }) {
  const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [up, setUp] = useState(reduce);
  useEffect(() => {
    if (reduce || !cfg) return;
    const t = setTimeout(() => setUp(true), UNLOCK_AT);
    return () => clearTimeout(t);
  }, [cfg]);
  const l0 = cfg ? Number(BigInt(cfg.limit_ladder[0])) / 1e8 : 0;
  const l1 = cfg ? Number(BigInt(cfg.limit_ladder[1])) / 1e8 : 0;
  const shown = useCountTo(up ? l1 : l0, 700);
  // as many decimals as the two limits need, at least one
  const dec = Math.max(1, ...[l0, l1].map((x) => (String(x).split(".")[1] ?? "").length));
  const fmt = (x: number) => x.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  if (!cfg)
    return (
      <div class="card">
        <LadderShape wide />
      </div>
    );
  return (
    <div class={`card ${up ? "tierup" : ""}`}>
      <div class="ladder">
        <p class="label">A new ME ID's limit, after its first loan is repaid on time</p>
        <p class="score" aria-label={`Limit ${mecNumber(cfg.limit_ladder[1])} MEC after the step up`}>
          {/* fixed decimals and a fixed-width box, so the count never moves " MEC" */}
          <span class="countbox" style={{ minWidth: `${fmt(l1).length}ch` } as never}>
            {fmt(shown)}
          </span>
          <span class="unitbig"> MEC</span>
        </p>
        <p class={`unlock ${up ? "on" : ""}`} aria-hidden={!up}>
          +{mecNumber(BigInt(cfg.limit_ladder[1]) - BigInt(cfg.limit_ladder[0]))} MEC unlocked
        </p>
        <div style={{ marginTop: 16 }}>
          <Staircase
            limits={cfg.limit_ladder}
            tier={up ? 1 : 0}
            build
            wide
            locks={[
              { key: "utilization", state: "unknown", label: "", note: "" },
              { key: "age", state: "unknown", label: "", note: "" },
              { key: "cooldown", state: "unknown", label: "", note: "" },
            ]}
          />
        </div>
      </div>
    </div>
  );
}

/** Eases a number to its new value. */
function useCountTo(target: number, ms: number) {
  const [v, setV] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = from.current;
    if (start === target) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      const x = start + (target - start) * e;
      from.current = x;
      setV(x);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return v;
}

export function Home() {
  const a = api();
  const cfg = useAsync(() => a.config(), []);
  const pool = useAsync(() => a.pool(), []);
  const run = useAsync(() => a.run(), []);
  const c = cfg.state === "ok" ? cfg.data : null;
  const runData = run.state === "ok" ? run.data : run.state === "error" ? [] : undefined;
  // The sections below the fold render once the hero's sequence has played (or on the
  // first scroll), so their render never lands in the middle of the hero's animation.
  const [rest, setRest] = useState(false);
  useEffect(() => {
    const go = () => setRest(true);
    const t = setTimeout(go, 2100);
    window.addEventListener("scroll", go, { once: true, passive: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener("scroll", go);
    };
  }, []);
  return (
    <>
      <section class="hero enter" data-enter aria-labelledby="hero-h">
        <div class="wrap">
          <div class="hero-text grid">
          <div class="c-6">
            <h1 id="hero-h" class="rise">
              Credit that climbs with your ME ID.
            </h1>
            <p class="fact fade" style={{ "--i": 0, minHeight: "1.5em" } as never}>
              {c ? (
                <>
                  <b>{pct(c.fee_bps)} per loan.</b> Limits from {mecNumber(c.limit_ladder[0])} to {mecNumber(c.limit_ladder[c.limit_ladder.length - 1])} MEC on testnet.
                </>
              ) : (
                " "
              )}
            </p>
            <div class="fade" style={{ "--i": 1 } as never}>
              <Lookup />
              <Tries run={runData} />
            </div>
          </div>
          <div class="s-7 showcase fade" style={{ "--i": 2 } as never}>
            <Showcase cfg={c} />
          </div>
          </div>
        </div>
      </section>

      {rest ? (
        <>
      <section class="screen" aria-labelledby="h-grow">
        <div class="wrap grid">
          <div class="c-5">
            <h2 id="h-grow">Credit limits grow with your record.</h2>
            {c ? (
              <ol class="rules" style={{ marginTop: 40 }}>
                <li>
                  <span class="n">1</span>
                  <span>
                    <b>Borrow {c.min_utilization_bps / 100}% of your limit or more</b>
                    Small loans don't move you up.
                  </span>
                </li>
                <li>
                  <span class="n">2</span>
                  <span>
                    <b>Keep it {duration(c.min_promotion_age_secs)}, repay on time</b>
                    Due {duration(c.loan_term_secs)} after you borrow.
                  </span>
                </li>
                <li>
                  <span class="n">3</span>
                  <span>
                    <b>{duration(c.promotion_cooldown_secs)} between steps</b>
                    Nobody farms a limit in a day.
                  </span>
                </li>
              </ol>
            ) : (
              <Skeleton h={300} />
            )}
          </div>
          <div class="s-7">
            <div class="card">
              {c ? (
                <>
                  <p class="label">A new ME ID, tier 0</p>
                  <div style={{ marginTop: 16 }}>
                    <Staircase
                      limits={c.limit_ladder}
                      tier={0}
                      locks={[
                        { key: "utilization", state: "unknown", label: "", note: "" },
                        { key: "age", state: "unknown", label: "", note: "" },
                        { key: "cooldown", state: "unknown", label: "", note: "" },
                      ]}
                    />
                  </div>
                  <div class="figs" style={{ "--n": 4, marginTop: 24 } as never}>
                    <div>
                      <span class="label">Start</span>
                      <b>500</b>
                    </div>
                    <div>
                      <span class="label">On time</span>
                      <b>+25</b>
                    </div>
                    <div>
                      <span class="label">Late</span>
                      <b>−30</b>
                    </div>
                    <div>
                      <span class="label">Default</span>
                      <b class="bad">−150</b>
                    </div>
                  </div>
                </>
              ) : (
                <LadderShape />
              )}
            </div>
          </div>
        </div>
      </section>

      <DefaultMoment pool={pool.state === "ok" ? pool.data : null} cfg={c} error={pool.state === "error" ? friendly(pool.error).what : ""} />

      <section class="screen" aria-labelledby="h-agents">
        <div class="wrap grid">
          <div class="c-5">
            <h2 id="h-agents">Rillo agent lines: your AI borrows inside your cap.</h2>
            <p class="lead" style={{ marginTop: 16 }}>
              The agent gets the money. The debt stays on your ME ID, and you close the line whenever you like.
            </p>
          </div>
          <div class="s-7">
            <AgentLine cap={c ? c.limit_ladder[0] : null} />
          </div>
        </div>
      </section>

      <section class="screen" aria-labelledby="h-run">
        <div class="wrap grid">
          <div class="c-5">
            <h2 id="h-run">One Rillo borrower, start to finish.</h2>
            <ol class="beats" style={{ marginTop: 40 }}>
              <li class="up">
                <b>Repays on time, moves up</b>
              </li>
              <li class="down">
                <b>Pays late, drops a tier</b>
              </li>
              <li class="down">
                <b>Defaults; first-loss pays</b>
              </li>
              <li class="up">
                <b>Repays, unfrozen</b>
              </li>
            </ol>
            <p style={{ marginTop: 32 }}>
              <a class="link go" href={href({ name: "run" })}>
                See all {run.state === "ok" && run.data.length ? run.data.length : 15} steps
              </a>
            </p>
          </div>
          <div class="s-7">
            <div class="card">
              <p class="label">The borrower's score through the run</p>
              <div style={{ marginTop: 16 }}>
                <ScorePath />
              </div>
              <div class="figs" style={{ "--n": 3, marginTop: 24 } as never}>
                <div>
                  <span class="label">Loans</span>
                  <b>4</b>
                </div>
                <div>
                  <span class="label">Lowest score</span>
                  <b class="bad">300</b>
                </div>
                <div>
                  <span class="label">After repaying</span>
                  <b>370</b>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
        </>
      ) : (
        <div aria-hidden="true" style={{ minHeight: "400svh" }} />
      )}
    </>
  );
}
