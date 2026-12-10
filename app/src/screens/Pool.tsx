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
          ? `Defaults on chain (${list.length})`
          : "Defaults on chain"}
      </h3>
      {list.length === 0 ? (
        <p class="small muted">None yet.</p>
      ) : (
        <ul class="rows" style={{ marginTop: 8 }}>
          {list.map((x) => (
            <li>
              <span class="k">
                Loan #{x.loanId}: {mecNumber(x.loss)} MEC lost
              </span>
              <span class="v small">
                first-loss {mecNumber(x.firstLoss)}, senior{" "}
                {mecNumber(x.senior)} <TxLink hash={x.hash}>View</TxLink>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Share prices start at 1 (contract.rs share_price), so price - 1 is the return since launch. */
const since = (price: string) => {
  const r = (Number(price) - 1) * 100;
  return Math.abs(r) < 0.005
    ? "0%"
    : `${r > 0 ? "+" : "−"}${Math.abs(r).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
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
                  <div class="figs" style={{ "--n": 4 } as never}>
                    <div>
                      <span class="label">Senior</span>
                      <b>{pct(10_000 - pool.first_loss_ratio_bps)}</b>
                      <span class="small muted">
                        {mecNumber(pool.senior.total_assets)} MEC ·{" "}
                        {since(pool.senior_share_price)}
                      </span>
                    </div>
                    <div>
                      <span class="label">First-loss</span>
                      <b class={pool.new_loans_open ? "" : "bad"}>
                        {pct(pool.first_loss_ratio_bps)}
                      </b>
                      <span class="small muted">
                        {mecNumber(pool.first_loss.total_assets)} MEC ·{" "}
                        {since(pool.first_loss_share_price)}
                      </span>
                    </div>
                    <div>
                      <span class="label">Lent out</span>
                      <b>{mecNumber(pool.pool.lent)} MEC</b>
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
                    Returns are since launch. Only money that isn't lent out can
                    be withdrawn.
                  </p>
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
