import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../contract/api";
import type { AgentLine, Config, CreditResponse, Loan } from "../contract/types";
import { TERMS } from "../contract/terms";
import { ladderState, PROMOTION_WORDS, effectiveTier, pastGraceLoan, TIER_MIN_SCORE } from "../contract/promotion";
import { Ladder, Locks } from "../components/Ladder";
import { Addr, Loading, Notice, ReadError, TxLink } from "../components/ui";
import { LoanReminder } from "../components/Reminder";
import { Lookup, Tries } from "./Home";
import { useAsync, useNow, href } from "../lib/hooks";
import { mecNumber, tsToMs, when, relative, isMeAddress } from "../lib/format";
import { ChainError, type MeId } from "../lib/lcd";
import { CLIMB_BORROWER, LCD, PAYLATER_SHOP, RILLO_CONTRACT } from "../config";
import { Person, Step, standOn } from "../components/motifs";

interface ScoreData {
  me: MeId | null;
  cfg: Config;
  credit?: CreditResponse;
  loans: Loan[];
  last: Awaited<ReturnType<ReturnType<typeof api>["lastPromotion"]>>;
  /** The record read by ME ID alone; it matches the one read through the address. */
  byDid?: CreditResponse;
  /** Set when the address has no ME ID but is an AI agent on someone's credit line. */
  line?: AgentLine | null;
  /** Set when the address is an ME ID's EVM sub-account linked to Rillo (0.4.0): its main account. */
  linkedTo?: string;
  /** Loans whose repayment booked a default (0.4.4). */
  booked?: number[];
}

async function load(address: string): Promise<ScoreData> {
  const a = api();
  let noMeId = false;
  // credit_by_address resolves the ME ID on chain itself, so it runs in the first round. So does the
  // contract's linked_wallet: ME's Did query doesn't resolve a linked sub-account (it answers HTTP 500
  // "DID not found", which the browser logs), so a linked wallet's ME ID is asked for its main account.
  const [linked, cfg, credit] = await Promise.all([
    a.linkedWallet(address).catch(() => null),
    a.config(),
    a.creditByAddress(address).catch((e): CreditResponse | undefined => {
      if (!(e instanceof ChainError)) throw e;
      noMeId = /has no ME ID/i.test(`${e.reason ?? ""} ${e.message}`);
      return undefined;
    }),
  ]);
  const linkedTo = linked ?? undefined;
  // the contract already said this address has no ME ID (and it isn't a linked wallet): skip ME's own
  // Did query, which would only fail again in the browser's console
  const id = noMeId && !linkedTo ? null : await a.meId(linkedTo ?? address);
  const me = linkedTo ? null : id;
  if (!id) return { me, cfg, loans: [], last: null, line: await a.agentLine(address).catch(() => null) };
  const [loans, last, byDid, booked] = await Promise.all([
    a.loansByDid(id.did),
    a.lastPromotion(id.did).catch(() => null),
    a.creditByDid(id.did).catch(() => undefined),
    a.bookedDefaults(id.did).catch(() => [] as number[]),
  ]);
  return { me: id, cfg, credit, loans, last, byDid, linkedTo, booked };
}

const LOANS_SHOWN = 5;

/** A wallet with no ME ID: the person with no ring, on an unlit step (the Before's motif). */
function NoRing() {
  const x = 30, base = 150, w = 200, h = 70;
  const p = standOn(x, base, w, h);
  return (
    <svg viewBox="0 0 300 170" class="motif on-paper nomeid-scene" aria-hidden="true">
      <Step x={x} base={base} w={w} h={h} />
      <Person x={p.x} y={p.y} r={24} ring={false} cls="wallet" />
    </svg>
  );
}

const STATUS: Record<string, [string, string]> = {
  active: ["Open", ""],
  repaid: ["Repaid", ""],
  defaulted: ["Defaulted", "bad"],
  recovered: ["Repaid after default", ""],
};

/** `own`: the viewer's own record (the ME Pass mini-app), so it opens with their loan reminder. */
export function Score({ address, own }: { address?: string; own?: boolean }) {
  const run = useAsync(() => api().run(), []);
  if (!address) {
    return (
      <div class="page">
        <div class="wrap" style={{ maxWidth: 640, marginInline: "max(var(--gut), (100% - var(--wrap)) / 2)" }}>
          <h1>Check a score</h1>
          <p class="lead" style={{ marginTop: 12 }}>
            Every score is public.
          </p>
          <div style={{ marginTop: 32 }}>
            <Lookup autoFocus />
            <Tries run={run.state === "ok" ? run.data : []} />
          </div>
        </div>
      </div>
    );
  }
  if (!isMeAddress(address)) {
    return (
      <div class="page">
        <div class="wrap" style={{ maxWidth: 640, marginInline: "max(var(--gut), (100% - var(--wrap)) / 2)" }}>
          <h1>Not an ME address</h1>
          <p class="lead" style={{ marginTop: 12 }}>
            <code class="mono">{address.slice(0, 64)}</code> isn't a valid ME address. ME addresses start with me1, are 41 characters long
            and end in a checksum, so check for a mistyped character.
          </p>
          <div style={{ marginTop: 32 }}>
            <Lookup autoFocus initial={address.slice(0, 64)} />
            <Tries run={run.state === "ok" ? run.data : []} />
          </div>
        </div>
      </div>
    );
  }
  return <ScoreFor address={address} own={own} />;
}

function ScoreFor({ address, own }: { address: string; own?: boolean }) {
  const a = api();
  const s = useAsync(() => load(address), [address]);
  const now = useNow(1000);
  // live data: read again every 30 s, so a repayment or a step up shows here as it lands
  useEffect(() => {
    if (a.mock) return;
    const t = setInterval(() => s.reload(), 30_000);
    return () => clearInterval(t);
  }, [address]);
  return (
    <div class="page">
      <div class="wrap">
        <p>
          <a class="link small" href={href({ name: "score" })} style={{ display: "inline-flex", alignItems: "center", minHeight: 44 }}>
            ← Another address
          </a>
        </p>
        <p class="label">
          Credit for <Addr value={address} />
        </p>
        {!s.data?.credit && <h1 class="sr-only">Rillo score</h1>}
        <div style={{ marginTop: 32 }}>
          {s.state === "loading" && !s.data && <Loading what="the credit record" />}
          {s.state === "error" && <ReadError error={s.error} retry={s.reload} what="this credit record" />}
          {s.data && <Body d={s.data} now={now} address={address} own={own} />}
        </div>
      </div>
    </div>
  );
}

function Body({ d, now, address, own }: { d: ScoreData; now: number; address: string; own?: boolean }) {
  // what changed since the last read: a tier reached, a loan's status
  const prev = useRef<{ address: string; tier?: number; status: Record<number, string> }>({ address, status: {} });
  const tierUp = prev.current.address === address && prev.current.tier !== undefined && d.credit !== undefined && d.credit.record.tier > prev.current.tier;
  const changed = (l: Loan) => prev.current.address === address && prev.current.status[l.id] !== undefined && prev.current.status[l.id] !== l.status;
  useEffect(() => {
    prev.current = { address, tier: d.credit?.record.tier, status: Object.fromEntries(d.loans.map((l) => [l.id, l.status])) };
  });

  if (!d.me && d.line) {
    const l = d.line;
    return (
      <Notice title="An AI agent, not a person.">
        <p>
          Agents have no ME ID and no score of their own. This one borrows on a credit line from ME ID {l.did}: cap {mecNumber(l.cap)} MEC,{" "}
          {mecNumber(l.outstanding)} MEC owed now{l.revoked ? ", line closed" : ""}. Whatever it borrows, that person owes.
        </p>
        <p>
          <a href={href({ name: "score", address: l.owner })}>See the owner's score</a>
        </p>
      </Notice>
    );
  }
  if (!d.me) {
    return (
      <div class="nomeid">
        <NoRing />
        <div>
          <h2>No ME ID on this address, so no score.</h2>
          <p style={{ marginTop: 12 }}>
            Anyone can make a new wallet in seconds, so a wallet alone can't carry a record. Rillo keeps credit under an ME ID, which only a
            verified person holds. This address has none: it can't build a record or borrow. It can still lend: lending needs no ME ID.
          </p>
          <p class="actions" style={{ marginTop: 20 }}>
            <a class="btn" href={href({ name: "start" })}>
              Get a free testnet ME ID
            </a>
            {CLIMB_BORROWER && (
              <a class="link" href={href({ name: "score", address: CLIMB_BORROWER })}>
                See a record that has one <span aria-hidden="true">→</span>
              </a>
            )}
          </p>
        </div>
      </div>
    );
  }
  if (!d.credit) {
    return (
      <Notice tone="warn" title="The contract couldn't read this ME ID just now.">
        <p>Try again in a minute.</p>
      </Notice>
    );
  }
  const { cfg, credit, loans, me, last, byDid, linkedTo } = d;
  const state = ladderState(cfg, credit, loans, now);
  const b = credit.score;
  const open = loans.filter((l) => l.status === "active");
  const owed = open.reduce((t, l) => t + BigInt(l.principal) + BigInt(l.fee) - BigInt(l.repaid), 0n);
  const raw = b.base + b.on_time_bonus + b.commitment_bonus - b.late_penalty - b.default_penalty - b.unresolved_penalty;
  const adj = b.score - raw;
  const canBorrow = me!.level >= cfg.min_kyc_level;
  const heldAt = credit.frozen ? credit.record.tier : effectiveTier(credit.record.tier, b.score);
  const late = pastGraceLoan(cfg, loans, now);
  const [allLoans, setAllLoans] = useState(false);

  return (
    <div class="stack" style={{ "--gap": "32px" } as never}>
      {own && (
        <LoanReminder
          loans={loans}
          cfg={cfg}
          now={now}
          action={<p class="small">ME Pass can't sign on ME testnet yet, so repay in the web app with Meta Earth Wallet.</p>}
        />
      )}
      {linkedTo && (
        <Notice title="A linked wallet: the same person's record.">
          <p>
            ME lists this EVM wallet as the sub-account of ME ID {me!.did}, and it has linked itself to Rillo. It borrows on that ME ID's one
            record, the same one as <a href={href({ name: "score", address: linkedTo })}>the main account</a>: a default on either wallet
            freezes both.
          </p>
        </Notice>
      )}
    <div class="grid">
      <div class="c-5">
        <div class={`card ${tierUp ? "tierup" : ""}`}>
          <Ladder cfg={cfg} credit={credit} state={state} heading />
        </div>
        <div class="figs" style={{ "--n": 3, marginTop: 24, borderTop: 0 } as never}>
          <div>
            <span class="label">Limit</span>
            <b>
              {mecNumber(credit.limit)} <span class="unit">MEC</span>
            </b>
          </div>
          <div>
            <span class="label">Available</span>
            <b>
              {mecNumber(credit.available)} <span class="unit">MEC</span>
            </b>
          </div>
          <div>
            <span class="label">Owed</span>
            <b>
              {mecNumber(owed)} <span class="unit">MEC</span>
            </b>
          </div>
        </div>
        <p class="small muted" style={{ marginTop: 8 }}>
          ME ID {me!.did} ({canBorrow ? "advanced verification" : `level ${me!.level}; borrowing needs level ${cfg.min_kyc_level}`}). Testnet demo:{" "}
          {cfg.limit_ladder.map((u) => mecNumber(u)).join(" / ")} MEC, {Math.round(cfg.loan_term_secs / 60)}-minute loans. On mainnet:{" "}
          {TERMS.limits.join(" / ")} {TERMS.asset}, {TERMS.termDays} days.
        </p>
      </div>

      <div class="s-7 stack" style={{ "--gap": "56px" } as never}>
        {late && !credit.frozen && (
          <Notice tone="bad" title="A loan is past due and grace.">
            <p>
              Loan #{late.id} was due {relative(tsToMs(late.due_at), now)} and its grace is over. Nobody has marked it defaulted yet, but no wallet or
              agent of this ME ID can borrow, the record shows no free credit to apps that read it, and the tier can't rise until it's repaid.
            </p>
          </Notice>
        )}
        {heldAt < credit.record.tier && (
          <Notice title={`Held at tier ${heldAt}'s limit by the score.`}>
            <p>
              Repayments earned tier {credit.record.tier}, but tier {heldAt + 1} and up lend only at a score of{" "}
              {TIER_MIN_SCORE[Math.min(heldAt + 1, TIER_MIN_SCORE.length - 1)]} or more. This score is {b.score}, so the limit is tier {heldAt}'s. On-time
              repayments of half the limit raise it; late ones and defaults lower it.
            </p>
          </Notice>
        )}
        {credit.frozen && (
          <Notice tone="bad" title="Frozen.">
            <p>A loan defaulted. No wallet with this ME ID can borrow until it's repaid. Repaying unfreezes it at tier 0.</p>
          </Notice>
        )}

        {!credit.frozen && <section aria-labelledby="h-next">
          <h2 id="h-next" style={{ marginBottom: 16 }}>
            {state.tier >= state.top
              ? "Top tier"
              : credit.frozen
                ? "Next step"
                : state.locks.some((l) => l.key === "score")
                  ? "Next: a higher score"
                  : `Next tier: ${mecNumber(cfg.limit_ladder[state.tier + 1])} MEC`}
          </h2>
          <Locks state={state} />
          {credit.record.cap != null && state.tier < state.top && BigInt(credit.record.cap) < BigInt(cfg.limit_ladder[state.tier + 1]) && (
            <p class="small" style={{ marginTop: 8 }}>
              The underwriting agent has capped this ME ID at {mecNumber(credit.record.cap)} MEC, so a step up won't raise the limit until it lifts the cap.
            </p>
          )}
          {last && !credit.frozen && (
            <p class="small muted" style={{ marginTop: 8 }}>
              Last repayment {relative(last.timeMs, now)}: {PROMOTION_WORDS[last.promotion] ?? last.promotion} {last.hash && <TxLink hash={last.hash}>View</TxLink>}
            </p>
          )}
        </section>}

        <section aria-labelledby="h-score">
          <h2 id="h-score" style={{ marginBottom: 16 }}>
            How {b.score} adds up
          </h2>
          <ul class="rows">
            <li>
              <span class="k">Start</span>
              <span class="v">{b.base}</span>
            </li>
            <li>
              <span class="k">
                {credit.record.repaid_on_time} on time, at {cfg.min_utilization_bps / 100}% of the limit or more
              </span>
              <span class="v">+{b.on_time_bonus}</span>
            </li>
            {b.commitment_bonus > 0 && (
              <li>
                <span class="k">Locked fixed deposit</span>
                <span class="v">+{b.commitment_bonus}</span>
              </li>
            )}
            <li>
              <span class="k">{credit.record.repaid_late} late</span>
              <span class="v">{b.late_penalty ? `−${b.late_penalty}` : "0"}</span>
            </li>
            <li>
              <span class="k">{credit.record.defaults} defaulted</span>
              <span class={`v ${b.default_penalty ? "bad" : ""}`}>{b.default_penalty ? `−${b.default_penalty}` : "0"}</span>
            </li>
            {b.unresolved_penalty > 0 && (
              <li>
                <span class="k">Not yet repaid</span>
                <span class="v bad">−{b.unresolved_penalty}</span>
              </li>
            )}
            {adj !== 0 && (
              <li>
                <span class="k">{adj > 0 ? "Floor of 300" : "Cap of 850"}</span>
                <span class="v">{adj > 0 ? `+${adj}` : `−${-adj}`}</span>
              </li>
            )}
          </ul>
        </section>

        {byDid && (
          <section aria-labelledby="h-key">
            <h2 id="h-key" style={{ marginBottom: 16 }}>
              Kept under the ME ID, not the address
            </h2>
            <ul class="rows">
              <li>
                <span class="k">Read by this address</span>
                <span class="v">
                  score {credit.score.score} · limit {mecNumber(credit.limit)} MEC
                </span>
              </li>
              <li>
                <span class="k">Read by ME ID alone</span>
                <span class="v">
                  score {byDid.score.score} · limit {mecNumber(byDid.limit)} MEC
                </span>
              </li>
            </ul>
            <p class="small muted" style={{ marginTop: 8 }}>
              {byDid.record.did === credit.record.did && byDid.score.score === credit.score.score && byDid.limit === credit.limit
                ? `The same record for ME ID ${byDid.record.did}, read live two ways: by this address, and by the ME ID alone. `
                : "The two reads differ right now; reload in a moment. "}
              {linkedTo
                ? "This wallet finds the ME ID through its link: on every read, ME's own lookup must still name this wallet as that ME ID's sub-account. "
                : "The address is only used to find the ME ID, through ME's own lookup. "}
              The score, the limit and any freeze are stored under the ME
              ID, so a new wallet gets none of them, and if ME moves this ME ID to another address, the record moves with it.
            </p>
          </section>
        )}

        <section aria-labelledby="h-loans">
          <h2 id="h-loans" style={{ marginBottom: 16 }}>
            Loans
          </h2>
          {loans.length === 0 ? (
            <p class="muted">None yet. The first can be up to {mecNumber(cfg.limit_ladder[0])} MEC.</p>
          ) : (
            <ul class="rows">
              {loans
                .slice()
                .sort((x, y) => y.id - x.id)
                .slice(0, allLoans ? undefined : LOANS_SHOWN)
                .map((l) => {
                  const due = tsToMs(l.due_at);
                  const late = l.status === "repaid" && l.closed_at != null && tsToMs(l.closed_at) > due;
                  // 0.4.4: repaid by its borrower after due + grace books a default; the repayment says so
                  // (default_booked). The vault's money, there before grace ended, settles one late instead.
                  const booked = late && (d.booked ?? []).includes(l.id);
                  const [word, tone] = booked ? ["Repaid after grace: default booked", "bad"] : late ? ["Repaid late", "warn"] : (STATUS[l.status] ?? [l.status, ""]);
                  return (
                    <li key={l.id}>
                      <span class="k">
                        <span style={{ color: "var(--ink)", fontWeight: 600 }}>
                          #{l.id} · {mecNumber(l.principal)} MEC
                        </span>
                        {l.agent && " · by an agent"}
                        <br />
                        <span class="small">{l.status === "active" ? (due > now ? `Due ${when(due)}` : `Was due ${relative(due, now)}`) : `Opened ${when(tsToMs(l.opened_at))}`}</span>
                      </span>
                      <span class={`v ${tone} ${changed(l) ? "flip" : ""}`} key={`${l.id}-${l.status}`}>
                        {word}
                        <small>{l.status === "repaid" || l.status === "recovered" ? `paid ${mecNumber(l.repaid)} MEC` : `owes ${mecNumber(BigInt(l.principal) + BigInt(l.fee) - BigInt(l.repaid))} MEC`}</small>
                      </span>
                    </li>
                  );
                })}
            </ul>
          )}
          {loans.length > LOANS_SHOWN && (
            <button type="button" class="linkbtn small more-loans" onClick={() => setAllLoans((x) => !x)} aria-expanded={allLoans}>
              {allLoans ? "Show the latest five" : `Show all ${loans.length} loans`}
            </button>
          )}
        </section>

        {!api().mock && PAYLATER_SHOP && <PayLater address={address} />}
        {!api().mock && <ForApps address={address} />}
      </div>
    </div>
    </div>
  );
}

/**
 * Another app using this record, live: the sample shop's pay-later contract (contracts/rillo-paylater)
 * asks Rillo about this address and says what it would front. Its quote is read from the chain now.
 */
function PayLater({ address }: { address: string }) {
  const q = useAsync(() => api().paylaterQuote(address), [address]);
  if (q.state !== "ok" || !q.data) return null;
  const d = q.data;
  return (
    <section aria-labelledby="h-paylater">
      <h2 id="h-paylater" style={{ marginBottom: 8 }}>
        Pay later at a sample shop
      </h2>
      <p class="small muted" style={{ marginBottom: 12 }}>
        A sample shop's own contract on ME testnet reads this Rillo record before it fronts money. Its answer just now:
      </p>
      {d.eligible ? (
        <p>
          It would pay a seller up to <strong>{mecNumber(d.max_amount)} MEC</strong> for this person, within the shop's own cap, to be paid back later.
        </p>
      ) : (
        <p>It would say no{d.reason ? <>: {d.reason}</> : null}.</p>
      )}
      <p class="small muted">
        <a class="link" href={`${href({ name: "run" })}#paylater`}>
          How it decided, on chain
        </a>
        {" · "}
        <Addr value={PAYLATER_SHOP} />
      </p>
    </section>
  );
}

/**
 * For other ME apps: the same record, read the way any app or contract would. The URL is
 * the live LCD's smart-query route (no key, any origin), and the Rust lines use the
 * contract's own message types (crate rillo-credit, feature "library").
 */
function ForApps({ address }: { address: string }) {
  const q = btoa(JSON.stringify({ credit_by_address: { address } }));
  const url = `${LCD}/cosmwasm/wasm/v1/contract/${RILLO_CONTRACT}/smart/${q}`;
  return (
    <section aria-labelledby="h-apps">
      <details>
        <summary>
          <h2 id="h-apps" style={{ display: "inline", fontSize: "inherit" }}>
            Use this record in your own app
          </h2>
        </summary>
        <p class="small muted" style={{ marginTop: 12 }}>
          Any ME app can read the same score, limit and freeze with no key and no backend. One GET, from a browser or a server:
        </p>
        <p class="small">
          <a class="link mono" href={url} target="_blank" rel="noopener noreferrer" style={{ overflowWrap: "anywhere" }}>
            {url}
          </a>
        </p>
        <p class="small muted">From another CosmWasm contract on ME Hub, with Rillo's own message types:</p>
        <div class="onchain" style={{ marginTop: 0 }}>
          <pre class="snippet" tabIndex={0} aria-label="Rust: query a Rillo credit record from another contract">
            <code>{`use rillo_credit::msg::{CreditResponse, QueryMsg};

let c: CreditResponse = deps.querier.query_wasm_smart(
    rillo,
    &QueryMsg::CreditByAddress { address },
)?;
if c.frozen { /* an unpaid default under this ME ID */ }`}</code>
          </pre>
        </div>
      </details>
    </section>
  );
}
