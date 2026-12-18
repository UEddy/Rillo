import { useState } from "preact/hooks";
import { TERMS, economics } from "../contract/terms";
import { api } from "../contract/api";
import { DefaultMoment } from "../components/DefaultMoment";
import { Loading, ReadError, Notice, Addr, TxLink } from "../components/ui";
import { useAsync, href } from "../lib/hooks";
import { mecNumber, pct } from "../lib/format";
import type { DefaultEntry } from "../contract/api";

/** The contract's own record of every default: the loss and which layer paid it. */
function Defaults({ list }: { list: DefaultEntry[] | null }) {
  if (list === null) return null;
  return (
    <div class="defaults" style={{ marginTop: 32 }}>
      <h3 class="label">
        {list.length
          ? `Defaults that cost lenders (${list.length})`
          : "Defaults that cost lenders"}
      </h3>
      <p class="small muted" style={{ marginTop: 4 }}>
        Loans the keeper marked as defaulted after the grace period, so the pool covered the loss. A borrower who repays after grace has the
        default booked on their own record instead, at no cost to lenders; it shows on their score page.
      </p>
      {list.length === 0 ? (
        <p class="small muted">None yet.</p>
      ) : (
        <ul class="rows" style={{ marginTop: 8 }}>
          {list.map((x) => (
            <li>
              <span class="k">
                Loan #{x.loanId}: {mecNumber(x.loss)} MEC defaulted
                {x.status === "recovered" ? ", since repaid in full" : x.writtenOff ? ", written off" : ", still unpaid"}
              </span>
              <span class="v small">
                taken by <span class="nowrap">first-loss {mecNumber(x.firstLoss)}</span>, <span class="nowrap">senior {mecNumber(x.senior)}</span>
                <br />
                <TxLink hash={x.hash}>View</TxLink>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const usd = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n < 100 ? 1 : 0 });
const pc = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;

/**
 * Lending on the product's real terms (terms.ts), not the demo copy's: what each layer earns
 * before losses and how much loss the pool takes before new loans pause. Same formulas as the
 * README's "The arithmetic", pinned by scripts/terms.test.mjs.
 */
function Economics() {
  const [size, setSize] = useState(1000);
  const [fl, setFl] = useState(15);
  const [use, setUse] = useState(80);
  const e = economics(size, fl, use);
  return (
    <section aria-labelledby="h-econ">
      <h2 id="h-econ">What lenders would earn on mainnet terms</h2>
      <p class="lead" style={{ marginTop: 12 }}>
        In {TERMS.asset}, with {TERMS.termDays}-day loans at {TERMS.feePct}%, before losses. Move the sliders.
      </p>
      <div class="econ-inputs" style={{ marginTop: 16 }}>
        <label>
          <span class="label">
            Pool size: <b class="num">{usd(size)} {TERMS.asset}</b>
          </span>
          <input type="range" min={100} max={100000} step={100} value={size} aria-valuetext={`${usd(size)} ${TERMS.asset}`} onInput={(ev) => setSize(Number((ev.target as HTMLInputElement).value))} />
        </label>
        <label>
          <span class="label">
            First-loss share: <b class="num">{fl}%</b>
          </span>
          <input type="range" min={TERMS.minFirstLossPct} max={50} step={0.5} value={fl} aria-valuetext={`${fl}% first-loss`} onInput={(ev) => setFl(Number((ev.target as HTMLInputElement).value))} />
        </label>
        <label>
          <span class="label">
            Lent out: <b class="num">{use}%</b>
          </span>
          <input type="range" min={0} max={100} step={5} value={use} aria-valuetext={`${use}% lent out`} onInput={(ev) => setUse(Number((ev.target as HTMLInputElement).value))} />
        </label>
      </div>
      <div class="figs four" style={{ "--n": 4, marginTop: 16 } as never} aria-live="polite">
        <div>
          <span class="label">Senior would earn</span>
          <b>{pc(e.seniorApyPct)}</b>
          <span class="small muted">a year</span>
        </div>
        <div>
          <span class="label">First-loss would earn</span>
          <b>{pc(e.firstLossApyPct)}</b>
          <span class="small muted">a year, for taking defaults first</span>
        </div>
        <div>
          <span class="label">Losses before a pause</span>
          <b>
            {usd(e.absorbable)} {TERMS.asset}
          </b>
          <span class="small muted">
            {e.tier0Defaults} tier-0 default{e.tier0Defaults === 1 ? "" : "s"} ({TERMS.limits[0]} {TERMS.asset} each); senior untouched
          </span>
        </div>
        <div>
          <span class="label">Lenders break even at</span>
          <b>1 in {Math.round(e.breakEvenLoansPerDefault)}</b>
          <span class="small muted">loans defaulting each term</span>
        </div>
      </div>
      <p class="small muted" style={{ marginTop: 8 }}>
        Lenders keep {100 - TERMS.protocolPct}% of each fee, about {pc(e.yearlyOnLentPct)} a year on money lent out; first-loss gets{" "}
        {TERMS.firstLossWeight}× senior's share per {TERMS.asset}. Projections from the contract's settings, not results: Rillo has only run
        on testnet.
      </p>
    </section>
  );
}

/** Share prices start at 1 (contract.rs share_price), so price - 1 is the return since launch. */
const since = (price: string) => {
  const r = (Number(price) - 1) * 100;
  return Math.abs(r) < 0.005
    ? "0% since launch"
    : `${r > 0 ? "+" : "−"}${Math.abs(r).toLocaleString("en-US", { maximumFractionDigits: 2 })}% since launch`;
};

export function Pool() {
  const a = api();
  const d = useAsync(async () => {
    const [pool, cfg, admin, defaults] = await Promise.all([
      a.pool(),
      a.config(),
      a.admin().catch(() => null),
      a.defaults().catch(() => null),
    ]);
    return { pool, cfg, admin, defaults };
  }, []);

  return (
    <div class="page">
      <div class="wrap">
        <div class="head">
          <h1>Pool</h1>
          <a class="btn primary" href={href({ name: "lend" })}>
            Lend MEC
          </a>
        </div>
        <p class="lead" style={{ marginTop: 12 }}>
          Two layers of lenders, one pool of loans.
        </p>
        <div style={{ marginTop: 48 }}>
          {d.state === "loading" && <Loading what="the pool" />}
          {d.state === "error" && (
            <ReadError error={d.error} retry={d.reload} what="the pool" />
          )}
          {d.state === "ok" &&
            (() => {
              const { pool, cfg, admin, defaults } = d.data;
              return (
                <div class="stack" style={{ "--gap": "72px" } as never}>
                  {!pool.new_loans_open && (
                    <Notice tone="bad" title="New loans are paused.">
                      <p>
                        First-loss is {pct(pool.first_loss_ratio_bps)} of the
                        pool, under the {pct(cfg.min_junior_ratio_bps)} minimum.
                        Repaying and withdrawing still work.
                      </p>
                    </Notice>
                  )}
                  <div class="figs four" style={{ "--n": 4 } as never}>
                    <div>
                      <span class="label">Senior</span>
                      <b>
                        {pct(10_000 - pool.first_loss_ratio_bps)} <span class="unit">of the pool</span>
                      </b>
                      <span class="small muted">
                        {mecNumber(pool.senior.total_assets)} MEC ·{" "}
                        {since(pool.senior_share_price)}
                      </span>
                    </div>
                    <div>
                      <span class="label">First-loss</span>
                      <b class={pool.new_loans_open ? "" : "bad"}>
                        {pct(pool.first_loss_ratio_bps)} <span class="unit">of the pool</span>
                      </b>
                      <span class="small muted">
                        {mecNumber(pool.first_loss.total_assets)} MEC ·{" "}
                        {since(pool.first_loss_share_price)}
                      </span>
                    </div>
                    <div>
                      <span class="label">Lent out</span>
                      <b>
                        {mecNumber(pool.pool.lent)} <span class="unit">MEC</span>
                      </b>
                      <span class="small muted">
                        {mecNumber(pool.pool.idle)} MEC free
                      </span>
                    </div>
                    <div>
                      <span class="label">New loans</span>
                      <b class={pool.new_loans_open ? "" : "bad"}>
                        {pool.new_loans_open ? "Open" : "Paused"}
                      </b>
                      <span class="small muted">
                        {pct(cfg.min_junior_ratio_bps)} first-loss minimum
                      </span>
                    </div>
                  </div>
                  <DefaultMoment
                    pool={pool}
                    cfg={cfg}
                    error=""
                    slider
                    aside={
                      <>
                        <ul class="rows" style={{ marginTop: 32 }}>
                          <li>
                            <span class="k">Fee on every loan</span>
                            <span class="v">{pct(cfg.fee_bps)}</span>
                          </li>
                          <li>
                            <span class="k">Kept by Rillo</span>
                            <span class="v">
                              {pct(cfg.protocol_fee_bps)} of the fee
                            </span>
                          </li>
                          <li>
                            <span class="k">First-loss earns per MEC</span>
                            <span class="v">
                              {cfg.junior_weight_bps / 10_000}× senior
                            </span>
                          </li>
                        </ul>
                        <Defaults list={defaults} />
                      </>
                    }
                  />
                  <p class="small muted">
                    Only money that isn't lent out can be withdrawn.
                  </p>
                  <Economics />
                  {admin && (
                    <section aria-labelledby="h-admin">
                      <h2 id="h-admin">Who can change the rules</h2>
                      {admin.multisig ? (
                        <>
                          <p class="lead" style={{ marginTop: 12 }}>
                            A {admin.multisig.threshold}-of-
                            {admin.multisig.voters.length} multisig. Pausing new
                            loans, changing the settings, writing off a loss or
                            upgrading the contract each needs{" "}
                            {admin.multisig.threshold} of these{" "}
                            {admin.multisig.voters.length} keys to agree.
                          </p>
                          <ul
                            class="rows"
                            aria-label="Multisig signers"
                            style={{ marginTop: 16 }}
                          >
                            <li>
                              <span class="k">Multisig</span>
                              <span class="v">
                                <Addr value={admin.address} />
                              </span>
                            </li>
                            {admin.multisig.voters.map((v, i) => (
                              <li>
                                <span class="k">Signer {i + 1}</span>
                                <span class="v">
                                  <Addr value={v} />
                                </span>
                              </li>
                            ))}
                          </ul>
                          <p class="small muted" style={{ marginTop: 8 }}>
                            Read from the chain. On testnet one person holds all
                            three keys; with real money they would sit with
                            separate people.
                          </p>
                        </>
                      ) : (
                        <p class="lead" style={{ marginTop: 12 }}>
                          One key: <Addr value={admin.address} />.
                        </p>
                      )}
                    </section>
                  )}
                </div>
              );
            })()}
        </div>
      </div>
    </div>
  );
}
