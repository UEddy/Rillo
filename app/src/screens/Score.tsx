import { api } from "../contract/api";
import type { Config, CreditResponse, Loan } from "../contract/types";
import { ladderState, PROMOTION_WORDS } from "../contract/promotion";
import { Ladder, Locks } from "../components/Ladder";
import { Addr, Loading, Notice, ReadError, TxLink, MockTag } from "../components/ui";
import { Lookup, Samples } from "./Home";
import { useAsync, useNow, href } from "../lib/hooks";
import { mecNumber, tsToMs, when, relative, duration } from "../lib/format";
import { ChainError, type MeId } from "../lib/lcd";

interface ScoreData {
  me: MeId | null;
  cfg: Config;
  credit?: CreditResponse;
  loans: Loan[];
  last: Awaited<ReturnType<ReturnType<typeof api>["lastPromotion"]>>;
}

async function load(address: string): Promise<ScoreData> {
  const a = api();
  // credit_by_address resolves the ME ID on chain itself, so it runs in the first round
  const [me, cfg, credit] = await Promise.all([
    a.meId(address),
    a.config(),
    a.creditByAddress(address).catch((e): CreditResponse | undefined => {
      if (!(e instanceof ChainError)) throw e;
      return undefined;
    }),
  ]);
  if (!me) return { me, cfg, loans: [], last: null };
  const [loans, last] = await Promise.all([a.loansByDid(me.did), a.lastPromotion(me.did).catch(() => null)]);
  return { me, cfg, credit, loans, last };
}

const STATUS_WORDS: Record<string, [string, string]> = {
  active: ["Open", ""],
  repaid: ["Repaid", "good"],
  defaulted: ["Defaulted", "bad"],
  recovered: ["Recovered after default", "warn"],
};

export function Score({ address }: { address?: string }) {
  if (!address) {
    return (
      <section class="section">
        <h1>Check a credit score</h1>
        <p class="lede" style={{ marginBottom: 16 }}>
          A Rillo score is computed only from the ME ID's own record of loans, so anyone can check it.
        </p>
        <Lookup autoFocus />
        <Samples />
      </section>
    );
  }
  return <ScoreFor address={address} />;
}

function ScoreFor({ address }: { address: string }) {
  const s = useAsync(() => load(address), [address]);
  const now = useNow(1000);
  const a = api();

  return (
    <>
      <section class="section" style={{ paddingBottom: 8 }}>
        <p class="small">
          <a class="hit" href={href({ name: "score" })}>← Check another address</a>
        </p>
        <h1 style={{ fontSize: 24, marginTop: 0 }}>
          Credit for <Addr value={address} />
          {a.mock && <MockTag />}
        </h1>
      </section>

      {s.state === "loading" && (
        <section class="section">
          <Loading what="the credit record" />
        </section>
      )}
      {s.state === "error" && (
        <section class="section">
          <ReadError error={s.error} retry={s.reload} what="this credit record" />
        </section>
      )}
      {s.state === "ok" && <Body d={s.data} now={now} />}
    </>
  );
}

function Body({ d, now }: { d: ScoreData; now: number }) {
  if (!d.me) {
    return (
      <section class="section">
        <Notice title="This address has no ME ID, so it has no Rillo score.">
          <p>
            Rillo only lends to verified people. On testnet anyone can get a free ME ID in a few minutes.{" "}
            <a href={href({ name: "start" })}>Here's how</a>.
          </p>
        </Notice>
      </section>
    );
  }
  if (!d.credit) {
    return (
      <section class="section">
        <Notice tone="warn" title="The contract couldn't read this ME ID right now.">
          <p>Try again in a minute. If it keeps happening, the ME ID may be inactive.</p>
        </Notice>
      </section>
    );
  }
  const { cfg, credit, loans, me, last } = d;
  const state = ladderState(cfg, credit, loans, now);
  const b = credit.score;
  const coolUntil = credit.next_promotion_after ? tsToMs(credit.next_promotion_after) : 0;

  return (
    <div class="split">
      <section class="section rail" aria-labelledby="h-ladder" style={{ borderTop: 0, paddingTop: 8 }}>
        <h2 id="h-ladder" class="sr-only">
          Score and tier
        </h2>
        <Ladder cfg={cfg} credit={credit} state={state} />
        <ul class="rows" style={{ marginTop: 16 }}>
          <li>
            <span class="k">Limit now</span>
            <span class="v">{mecNumber(credit.limit)} MEC</span>
          </li>
          <li>
            <span class="k">Available to borrow</span>
            <span class="v">{mecNumber(credit.available)} MEC</span>
          </li>
          <li>
            <span class="k">ME ID</span>
            <span class="v mono">
              {me!.did}
              <small>
                {me!.level < cfg.min_kyc_level
                  ? `Level ${me!.level}: needs level ${cfg.min_kyc_level} to borrow`
                  : credit.frozen
                    ? "Advanced, frozen"
                    : "Advanced, can borrow"}
              </small>
            </span>
          </li>
        </ul>
      </section>

      <div>
        {credit.frozen && (
          <section class="section">
            <Notice tone="bad" title="Credit is frozen.">
              <p>
                A loan on this ME ID defaulted and hasn't been repaid. No wallet holding this ME ID can borrow until it is. Repaying it in
                full unfreezes the ME ID at tier 0; the default stays on the record.
              </p>
            </Notice>
          </section>
        )}

        <section class="section" aria-labelledby="h-next">
          <div class="head">
            <h2 id="h-next">{state.tier >= state.top ? "Top tier" : credit.frozen ? "Next step" : `Moving up to ${mecNumber(cfg.limit_ladder[state.tier + 1])} MEC`}</h2>
          </div>
          <Locks state={state} />
          {last && !credit.frozen && (
            <p class="small muted">
              Last repayment {relative(last.timeMs, now)}: {PROMOTION_WORDS[last.promotion] ?? last.promotion}{" "}
              {last.hash && <TxLink hash={last.hash}>See it</TxLink>}
            </p>
          )}
          {coolUntil > now && !credit.frozen && (
            <p class="small muted">
              The next promotion is possible after {when(coolUntil)}. Promotions are at least {duration(cfg.promotion_cooldown_secs)} apart.
            </p>
          )}
        </section>

        <section class="section" aria-labelledby="h-score">
          <div class="head">
            <h2 id="h-score">How the score adds up</h2>
          </div>
          <ul class="rows">
            <li>
              <span class="k">Everyone starts at</span>
              <span class="v">{b.base}</span>
            </li>
            <li>
              <span class="k">
                On-time repayments
                <br />
                <span class="small">+25 each, up to +300</span>
              </span>
              <span class={`v ${b.on_time_bonus ? "good" : "muted"}`}>{b.on_time_bonus ? `+${b.on_time_bonus}` : "0"}</span>
            </li>
            {b.commitment_bonus > 0 && (
              <li>
                <span class="k">Locked ME fixed deposit</span>
                <span class="v good">+{b.commitment_bonus}</span>
              </li>
            )}
            <li>
              <span class="k">
                Late repayments
                <br />
                <span class="small">−30 each</span>
              </span>
              <span class={`v ${b.late_penalty ? "warn" : "muted"}`}>{b.late_penalty ? `−${b.late_penalty}` : "0"}</span>
            </li>
            <li>
              <span class="k">
                Defaults
                <br />
                <span class="small">−150 each, permanent</span>
              </span>
              <span class={`v ${b.default_penalty ? "bad" : "muted"}`}>{b.default_penalty ? `−${b.default_penalty}` : "0"}</span>
            </li>
            {b.unresolved_penalty > 0 && (
              <li>
                <span class="k">
                  Defaults not yet repaid
                  <br />
                  <span class="small">−100 each, lifted on repayment</span>
                </span>
                <span class="v bad">−{b.unresolved_penalty}</span>
              </li>
            )}
            {(() => {
              // the contract clamps the sum to 300..850; show it so the rows add up
              const raw = b.base + b.on_time_bonus + b.commitment_bonus - b.late_penalty - b.default_penalty - b.unresolved_penalty;
              const adj = b.score - raw;
              return adj === 0 ? null : (
                <li>
                  <span class="k">
                    {adj > 0 ? "Floor applied" : "Cap applied"}
                    <br />
                    <span class="small">{adj > 0 ? "scores never go below 300" : "scores never go above 850"}</span>
                  </span>
                  <span class="v">{adj > 0 ? `+${adj}` : `−${-adj}`}</span>
                </li>
              );
            })()}
            <li>
              <span class="k">
                <strong>Score</strong>
              </span>
              <span class="v figure">{b.score}</span>
            </li>
          </ul>
        </section>

        <section class="section" aria-labelledby="h-loans">
          <div class="head">
            <h2 id="h-loans">Loans</h2>
            <span class="small muted">
              {credit.record.loans_taken} taken · {credit.record.repaid_on_time} on time · {credit.record.repaid_late} late · {credit.record.defaults} defaulted
            </span>
          </div>
          {loans.length === 0 ? (
            <p class="muted">No loans yet. The first one starts at tier 0, up to {mecNumber(cfg.limit_ladder[0])} MEC.</p>
          ) : (
            <ul class="rows">
              {loans
                .slice()
                .sort((x, y) => y.id - x.id)
                .map((l) => {
                  const [word, tone] = STATUS_WORDS[l.status] ?? [l.status, ""];
                  const due = tsToMs(l.due_at);
                  return (
                    <li>
                      <span class="k">
                        <span style={{ color: "var(--ink)" }}>
                          #{l.id} · {mecNumber(l.principal)} MEC
                        </span>
                        {l.agent && <span class="small"> · via an agent</span>}
                        <br />
                        <span class="small">
                          {l.status === "active" ? (due > now ? `Due ${when(due)}, ${relative(due, now)}` : `Was due ${relative(due, now)}`) : `Opened ${when(tsToMs(l.opened_at))}`}
                        </span>
                      </span>
                      <span class={`v ${tone}`}>
                        {word}
                        <small>
                          {l.status === "repaid" || l.status === "recovered"
                            ? `paid ${mecNumber(l.repaid)} MEC`
                            : `owes ${mecNumber(BigInt(l.principal) + BigInt(l.fee) - BigInt(l.repaid))} MEC`}
                        </small>
                      </span>
                    </li>
                  );
                })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
