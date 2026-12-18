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
import { CLIMB_BORROWER, RILLO_CONTRACT, RUN_BORROWER, RUN_LENDER } from "../config";
import type { RunEntry } from "../contract/run";

export function Lookup({ initial = "", autoFocus = false, id = "lookup" }: { initial?: string; autoFocus?: boolean; id?: string }) {
  const [v, setV] = useState(initial);
  const [err, setErr] = useState("");
  const submit = (e: Event) => {
    e.preventDefault();
    const a = v.trim();
    if (!isMeAddress(a)) {
      setErr("That isn't a valid ME address. ME addresses start with me1, are 41 characters long and end in a checksum, so check for a mistyped character.");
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

/** Addresses to try: the samples, or three live records that show the idea side by side. */
export function Tries({ run }: { run?: RunEntry[] }) {
  const a = api();
  const borrower = run?.find((e) => e.step?.id === "borrow_on_time")?.signer ?? (RUN_BORROWER || undefined);
  const items = a.mock
    ? [
        ["The run's borrower", MOCK.borrower],
        ["Frozen", MOCK.frozen],
        ["New", MOCK.newcomer],
      ]
    : [
        ...(CLIMB_BORROWER ? [["A clean climb to the top", CLIMB_BORROWER]] : []),
        ...(borrower ? [["Rebuilding after a default", borrower]] : []),
        ...(RUN_LENDER ? [["A wallet with no ME ID", RUN_LENDER]] : []),
      ];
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

const usdt = (n: number) => `${n.toLocaleString("en-US")}\u00a0${TERMS.asset}`;
const compact = () => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches;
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
              Onchain lenders can't tell who you are.
            </h1>
            <p class="hero-lead fade" style={{ "--i": 0 } as never}>
              Rillo is credit for verified people on ME Network: {usdt(TERMS.limits[0])} to {usdt(TERMS.limits[TERMS.limits.length - 1])}, tied to your
              ME ID instead of a wallet you can throw away. Live now on ME testnet with free test MEC; mainnet pools will lend{" "}
              {TERMS.mainnetAssets.join(" and ")}.
            </p>
            <ul class="before-list fade" style={{ "--i": 1 } as never}>
              <li>No credit history a lender can use.</li>
              <li>A wallet you can throw away after a default.</li>
              <li>Loans that need more collateral than you borrow.</li>
            </ul>
            {RUN_BORROWER && (
              <p class="hero-live fade" style={{ "--i": 2 } as never}>
                <a class="btn" href={href({ name: "score", address: CLIMB_BORROWER || RUN_BORROWER })}>
                  See a live credit record <span class="arrow" aria-hidden="true">→</span>
                </a>
                <a class="link" href={href({ name: "run" })}>
                  The testnet run, step by step <span aria-hidden="true">→</span>
                </a>
              </p>
            )}
          </div>
          <div class="hero-object">
            <Blocks
              limits={TERMS.limits}
              unit={TERMS.asset}
              mode="before"
              tall={tall}
              compact={!tall && compact()}
              label="Four unlit steps in the dark. A grey wallet with no ME ID stands on the first; the wallets thrown away before it fall off the edge."
            />
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * THE SHIFT. The ME ID arrives: one person, one record that can't be thrown away.
 * The same ladder as the screen before, now lit. When it comes on screen the person
 * (yellow, with the ring) lands on tier 0, the step lights and the limits appear.
 * Product terms (contract/terms.ts), with the demo's in one line; their details are on the run page and in the FAQ.
 */
function Shift({ run, tall }: { run?: RunEntry[]; tall: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const [play] = useState(() => typeof window !== "undefined" && !reduced());
  // the header stays grey through the Before; its yellow comes on with the shift
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // also once the shift is already above the viewport (End key, a fast fling, scroll restored on reload)
    const io = new IntersectionObserver(
      (es) => es.some((e) => e.isIntersecting || e.boundingClientRect.bottom < 0) && document.documentElement.classList.add("lit"),
      { threshold: 0.7 },
    );
    io.observe(el.querySelector(".blocks")!);
    return () => {
      io.disconnect();
      document.documentElement.classList.remove("lit");
    };
  }, []);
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
      { threshold: 0.7 },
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
              One person, one record you can't throw away. Designed for mainnet: <b>{TERMS.feePct}% per loan</b>, limits from {usdt(TERMS.limits[0])} to{" "}
              {usdt(TERMS.limits[TERMS.limits.length - 1])}, one tier at a time.
            </p>
            <Lookup />
            <Tries run={run} />
            <p class="demo-note">
              Mainnet pools will lend {TERMS.mainnetAssets.join(" and ")}. Until then the live demo on ME testnet lends free test MEC: 0.2 to 2 MEC,
              with 10-minute loans.
            </p>
          </div>
          <div class="split-visual">
            <Blocks
              limits={TERMS.limits}
              unit={TERMS.asset}
              mode="shift"
              play={play}
              tall={tall}
              compact={!tall && compact()}
              label={`The credit ladder, lit: ${TERMS.limits.map(usdt).join(", ")}. You, with your ME ID, stand on tier 0.`}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * The agents, shown working: the underwriting agent's rule in plain words, and the few
 * lines that give any MCP agent its line through Rillo's MCP server
 * (agents/README.md; the AI sessions in demo/runs drive the same tools with a Gemini model). The rule's thresholds are the agent's own (agents/underwriter/rules.mjs)
 * and its window is one loan term, so the real term is quoted; the demo's on-chain reasons,
 * with their MEC amounts, stay on the run page. The key stays in a private file outside the
 * repository; the entry passes only its path (--key-file, agents/lib/keys.mjs), so it is the
 * same for every MCP client and no client's config holds the phrase.
 */
function AgentProof() {
  return (
    <>
      <div class="onchain">
        <p class="label">Rillo's underwriting agent</p>
        <blockquote>
          It can cap an ME ID's limit below its tier when the record shows strain: two late repayments in the last five, three loans opened within {TERMS.termDays}{" "}
          days, an agent line nearly full and borrowing more each time, or a loan past due and unpaid.
        </blockquote>
        <p class="small muted">Fixed rules decide. A language model only words the reason, and every reason goes on chain with the change.</p>
        <a class="link" href={href({ name: "run" })}>
          Read its reasons in the recorded run
        </a>
      </div>
      <details class="onchain mcp-setup">
        <summary>Give your own AI agent a line</summary>
        <p class="small muted" style={{ marginTop: 8 }}>
          Rillo's agent tools are a standard MCP server, so any AI agent with an MCP client can use them (the recorded sessions use a Gemini
          model). Save the agent's own testnet recovery phrase (never your wallet's) in a file only you can read, for example{" "}
          <code>~/.rillo/agent-key</code> with <code>chmod 600</code>, and add this entry to your client's MCP servers. The entry holds the file's
          path, never the phrase.
        </p>
        <pre class="snippet" tabIndex={0} aria-label="MCP server entry for Rillo">
          <code>{`"rillo": {
  "command": "node",
  "args": [
    "/path/to/Rillo/agents/mcp/server.mjs",
    "--contract",
    "${RILLO_CONTRACT}",
    "--key-file",
    "~/.rillo/agent-key"
  ]
}`}</code>
        </pre>
        <p class="small muted">Use an agent-only testnet key here, never a wallet you hold money in: the agent's key can only draw on the line its owner offered.</p>
      </details>
    </>
  );
}

export function Home() {
  const run = useAsync(() => api().run(), []);
  const runData = run.state === "ok" ? run.data : run.state === "error" ? [] : undefined;
  // a wide screen gives the ladder a taller drawing, so it fills the scene
  const [tall] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches);
  // The After sections render after the Before's last wallet has fallen (3.6 s) or on
  // the first scroll, whichever comes first, so their render never lands mid-motion:
  // on a scroll it falls in the shift's opening beat of silence.
  const [rest, setRest] = useState(false);
  useEffect(() => {
    const show = () => setRest(true);
    const t = setTimeout(show, 3600);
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
          <section class="band climb after" aria-labelledby="h-grow">
            <div class="wrap">
              <div class="split">
                <div class="split-copy">
                  <h2 id="h-grow">Repay on time, and your credit limit climbs a step at a time.</h2>
                  <p class="lead">
                    Borrow at least half your limit, hold the loan a week and repay it on time, and you move up a step. One step a week at
                    most; each on-time repayment of at least half your limit adds 25 to your score.
                  </p>
                  <p class="lead">
                    Each loan costs {TERMS.feePct}% and runs {TERMS.termDays} days, with {TERMS.graceDays} days' grace: about {APR_PCT}% a year if
                    you keep rolling it. A late payment drops a tier; a default sends you back to tier 0. The two highest limits also need a
                    score of 400 or more, so a record with defaults and late payments stays at the second limit until its score recovers.
                  </p>
                </div>
                <div class="split-visual">
                  <ScorePath />
                </div>
              </div>
            </div>
          </section>
          <section class="band agents after" aria-labelledby="h-agents">
            <div class="wrap split">
              <div class="split-copy">
                <h2 id="h-agents">Your AI agent gets a credit line, capped by you.</h2>
                <p class="lead">The agent gets the money. The debt stays on your ME ID, and you can close the line at any time.</p>
                <AgentProof />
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
