import { useState } from "preact/hooks";
import { api } from "../contract/api";
import { MOCK } from "../contract/mock";
import { useAsync, useNow, go, href } from "../lib/hooks";
import { isMeAddress, mecNumber, pct } from "../lib/format";
import { friendly } from "../lib/lcd";
import { Skeleton } from "../components/ui";
import { Ladder, Staircase } from "../components/Ladder";
import { ladderState } from "../contract/promotion";

export function Lookup({ initial = "", autoFocus = false }: { initial?: string; autoFocus?: boolean }) {
  const [v, setV] = useState(initial);
  const [err, setErr] = useState("");
  const mock = api().mock;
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
          {mock ? "Paste any ME address, or try a sample below." : "Paste any ME address. Every score is public and read from the chain."}
        </p>
      )}
    </form>
  );
}

export function Samples() {
  const a = api();
  if (!a.mock) return null;
  return (
    <p class="small chips" style={{ marginTop: 0 }}>
      <span class="muted hit">Samples:</span>
      <a class="hit" href={href({ name: "score", address: MOCK.borrower })}>
        Borrower on tier 1
      </a>
      <a class="hit" href={href({ name: "score", address: MOCK.frozen })}>
        Frozen after a default
      </a>
      <a class="hit" href={href({ name: "score", address: MOCK.newcomer })}>
        New ME ID
      </a>
    </p>
  );
}

/** The recorded run's borrower on the ladder; or, before any run, where everyone starts. */
function HeroLadder() {
  const a = api();
  const now = useNow(15000);
  const d = useAsync(async () => {
    const cfg = await a.config();
    const run = await a.run().catch(() => []);
    const borrower = run.find((e) => e.step?.id === "borrow_on_time")?.signer || (a.mock ? MOCK.borrower : "");
    if (!borrower) return { cfg, person: null };
    const me = await a.meId(borrower);
    if (!me) return { cfg, person: null };
    const [credit, loans] = await Promise.all([a.creditByAddress(borrower), a.loansByDid(me.did)]);
    return { cfg, person: { borrower, credit, loans } };
  }, []);
  if (d.state === "loading")
    return (
      <div class="hero-ladder" aria-hidden="true">
        <Skeleton h={222} />
      </div>
    );
  if (d.state === "error") return null;
  const { cfg, person } = d.data;
  if (!person)
    return (
      <figure class="hero-ladder" style={{ marginLeft: 0, marginRight: 0, marginBottom: 0 }}>
        <p class="label">The credit ladder</p>
        <Staircase limits={cfg.limit_ladder} tier={null} />
        <figcaption class="small muted" style={{ marginTop: 12 }}>
          Every new ME ID starts on tier 0, up to {mecNumber(cfg.limit_ladder[0])} MEC. Repaying on time moves it up.
        </figcaption>
      </figure>
    );
  const state = ladderState(cfg, person.credit, person.loans, now);
  return (
    <figure class="hero-ladder" style={{ marginLeft: 0, marginRight: 0, marginBottom: 0 }}>
      <Ladder cfg={cfg} credit={person.credit} state={state} compact />
      <figcaption class="small muted" style={{ marginTop: 12 }}>
        {a.mock ? "A sample borrower." : "The borrower from the recorded run, read from the chain just now."} The dashed tread is the next tier;
        its three marks are the contract's conditions for moving up.{" "}
        <a class="hit" href={href({ name: "score", address: person.borrower })}>
          See their record
        </a>
      </figcaption>
    </figure>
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
            Rillo lends to people with a verified ME ID, and to the AI agents they vouch for. Repay on time and your limit grows. Every number
            here comes from a contract on ME Network that anyone can check.
          </p>
          <div style={{ marginTop: 20 }}>
            <Lookup />
            <Samples />
          </div>
        </div>
        <HeroLadder />
      </section>

      <section class="section" aria-labelledby="h-pool">
        <div class="head">
          <h2 id="h-pool">The pool</h2>
          <a class="hit" href={href({ name: "pool" })}>
            Who pays in a default
          </a>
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
                <small>new loans need at least 10%</small>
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
          <p class="small bad">{friendly(pool.error).what}</p>
        )}
      </section>

      <section class="section" aria-labelledby="h-agents">
        <h2 id="h-agents">Agents</h2>
        <p>
          You can let an AI agent borrow for you, inside a cap you set and can close any time. The money goes to the agent; the debt stays on
          your ME ID.
        </p>
      </section>

      <section class="section" aria-labelledby="h-run">
        <div class="head">
          <h2 id="h-run">The recorded run</h2>
          <a class="hit" href={href({ name: "run" })}>
            See every step
          </a>
        </div>
        <p>
          One borrower's whole life on Rillo: a first loan, moving up a tier, a late payment, an agent borrowing, a default that first-loss
          absorbs, and the recovery.
        </p>
        <p class="small muted">
          {run.state === "ok"
            ? a.mock
              ? `${run.data.length} sample steps. On testnet, each will link to ME's explorer.`
              : run.data.length
                ? `${run.data.length} transactions on testnet, each linked to ME's explorer.`
                : "Not recorded on this contract yet."
            : run.state === "loading"
              ? "Reading the run…"
              : "Couldn't read the run right now."}
        </p>
      </section>

      <section class="section" aria-labelledby="h-start">
        <h2 id="h-start">No ME ID yet?</h2>
        <p>
          Everything above works without one. To borrow on testnet you need desktop Chrome with ME's wallet extension, a free testnet ME ID and
          some test MEC: about five minutes of steps, then up to two hours for ME to send the MEC.
        </p>
        <p>
          <a class="btn quiet" href={href({ name: "start" })}>
            Get a testnet ME ID
          </a>
        </p>
      </section>
    </>
  );
}
