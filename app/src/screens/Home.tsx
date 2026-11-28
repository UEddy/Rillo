import { useState } from "preact/hooks";
import { api } from "../contract/api";
import { MOCK } from "../contract/mock";
import { useAsync, go, href } from "../lib/hooks";
import { isMeAddress, mecNumber, pct } from "../lib/format";
import { Skeleton } from "../components/ui";
import { friendly } from "../lib/lcd";
import { Ladder } from "../components/Ladder";
import { ladderState } from "../contract/promotion";
import { useNow } from "../lib/hooks";

/** The recorded run's borrower, on the ladder, read live. Proof before explanation. */
function HeroLadder() {
  const a = api();
  const now = useNow(5000);
  const d = useAsync(async () => {
    const run = await a.run();
    const borrower = run.find((e) => e.step?.id === "borrow_on_time")?.signer || (a.mock ? MOCK.borrower : "");
    if (!borrower) return null;
    const me = await a.meId(borrower);
    if (!me) return null;
    const [cfg, credit, loans] = await Promise.all([a.config(), a.creditByAddress(borrower), a.loansByDid(me.did)]);
    return { borrower, cfg, credit, loans };
  }, []);
  if (d.state === "loading") return <div class="hero-ladder" aria-hidden="true"><Skeleton h={222} /></div>;
  if (d.state !== "ok" || !d.data) return null;
  const { borrower, cfg, credit, loans } = d.data;
  return (
    <figure class="hero-ladder" style={{ marginLeft: 0, marginRight: 0, marginBottom: 0 }}>
      <Ladder cfg={cfg} credit={credit} state={ladderState(cfg, credit, loans, now)} />
      <figcaption class="small muted" style={{ marginTop: 12 }}>
        {a.mock ? "Sample borrower." : "The borrower from the recorded run, read from the chain just now."}{" "}
        <a href={href({ name: "score", address: borrower })}>See how this score was built</a>
      </figcaption>
    </figure>
  );
}

export function Lookup({ initial = "", autoFocus = false }: { initial?: string; autoFocus?: boolean }) {
  const [v, setV] = useState(initial);
  const [err, setErr] = useState("");
  const submit = (e: Event) => {
    e.preventDefault();
    const a = v.trim();
    if (!isMeAddress(a)) {
      setErr("That isn't an ME address. It should start with me1 and be 41 characters long.");
      return;
    }
    setErr("");
    go({ name: "score", address: a });
  };
  return (
    <form onSubmit={submit} noValidate>
      <label class="label" for="lookup">
        Check any score
      </label>
      <div class="field" style={{ marginTop: 6 }}>
        <input
          id="lookup"
          class="mono"
          type="text"
          inputMode="text"
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          placeholder="me1…"
          value={v}
          onInput={(e) => setV((e.target as HTMLInputElement).value)}
          aria-invalid={err ? "true" : "false"}
          aria-describedby={err ? "lookup-err" : "lookup-help"}
          autoFocus={autoFocus}
        />
        <button class="btn" type="submit">
          Check
        </button>
      </div>
      {err ? (
        <p id="lookup-err" class="small bad" style={{ marginTop: 6 }}>
          {err}
        </p>
      ) : (
        <p id="lookup-help" class="small muted" style={{ marginTop: 6 }}>
          Paste any ME address. Scores are public and read straight from the chain.
        </p>
      )}
    </form>
  );
}

export function Samples() {
  const a = api();
  if (!a.mock) return null;
  return (
    <p class="small chips" style={{ marginTop: 4 }}>
      <span class="muted">Try a sample:</span>
      <a href={href({ name: "score", address: MOCK.borrower })}>Borrower, tier 1</a>
      <a href={href({ name: "score", address: MOCK.frozen })}>Frozen after a default</a>
      <a href={href({ name: "score", address: MOCK.newcomer })}>New ME ID</a>
    </p>
  );
}

export function Home() {
  const a = api();
  const pool = useAsync(() => a.pool(), []);
  const run = useAsync(() => a.run(), []);
  return (
    <>
      <section class="section hero" aria-labelledby="hero">
        <div>
          <h1 id="hero" style={{ maxWidth: "14em" }}>
            Credit that belongs to you, not your wallet.
          </h1>
          <p class="lede" style={{ marginTop: 12 }}>
            Rillo lends to people with a verified ME ID and to the AI agents they vouch for. Repay on time and your limit grows. It's all on
            ME Network, so every number here can be checked.
          </p>
        </div>
        <HeroLadder />
      </section>

      <section class="section" aria-label="Look up a credit score">
        <Lookup />
        <Samples />
      </section>

      <section class="section" aria-labelledby="h-pool">
        <div class="head">
          <h2 id="h-pool">The pool</h2>
          <a href={href({ name: "pool" })}>Who pays in a default</a>
        </div>
        {pool.state === "ok" ? (
          <ul class="rows">
            <li>
              <span class="k">Lenders' money in the pool</span>
              <span class="v">{mecNumber(BigInt(pool.data.senior.total_assets) + BigInt(pool.data.first_loss.total_assets))} MEC</span>
            </li>
            <li>
              <span class="k">First-loss share</span>
              <span class="v">
                {pct(pool.data.first_loss_ratio_bps)}
                <small>at least 10% for new loans</small>
              </span>
            </li>
            <li>
              <span class="k">New loans</span>
              <span class={`v ${pool.data.new_loans_open ? "good" : "bad"}`}>{pool.data.new_loans_open ? "Open" : "Paused"}</span>
            </li>
          </ul>
        ) : pool.state === "loading" ? (
          <Skeleton h={120} />
        ) : (
          <p class="small bad">Couldn't read the pool. {friendly(pool.error).what}</p>
        )}
      </section>

      <section class="section" aria-labelledby="h-run">
        <div class="head">
          <h2 id="h-run">The recorded run</h2>
          <a href={href({ name: "run" })}>See every step</a>
        </div>
        <p>
          One borrower's whole life on Rillo, on testnet: a first loan, moving up a tier, a late payment, an AI agent borrowing, a default
          that first-loss absorbs, and the recovery.
        </p>
        <p class="small muted">
          {run.state === "ok"
            ? run.data.length
              ? `${run.data.length} transactions, each linked to ME's explorer.`
              : "Not recorded yet on this contract."
            : run.state === "loading"
              ? "Reading the run from the chain…"
              : "Couldn't read the run right now."}
        </p>
      </section>

      <section class="section" aria-labelledby="h-start">
        <h2 id="h-start">No ME ID yet?</h2>
        <p>Everything above works without one. To borrow on testnet you need a free testnet ME ID and a little test MEC, which takes about five minutes.</p>
        <p>
          <a class="btn quiet" href={href({ name: "start" })}>
            Get a testnet ME ID
          </a>
        </p>
      </section>
    </>
  );
}
