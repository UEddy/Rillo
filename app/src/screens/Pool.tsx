import { api } from "../contract/api";
import { DefaultMoment } from "../components/DefaultMoment";
import { Loading, ReadError, Notice } from "../components/ui";
import { useAsync, href } from "../lib/hooks";
import { mecNumber, pct } from "../lib/format";

/** Share prices start at 1 (contract.rs share_price), so price - 1 is the return since launch. */
const since = (price: string) => {
  const r = (Number(price) - 1) * 100;
  return Math.abs(r) < 0.005 ? "0%" : `${r > 0 ? "+" : "−"}${Math.abs(r).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
};

export function Pool() {
  const a = api();
  const d = useAsync(async () => {
    const [pool, cfg] = await Promise.all([a.pool(), a.config()]);
    return { pool, cfg };
  }, []);

  return (
    <div class="page">
      <div class="wrap">
        <div class="head">
          <h1>
            Pool
          </h1>
          <a class="btn primary" href={href({ name: "lend" })}>
            Lend MEC
          </a>
        </div>
        <p class="lead" style={{ marginTop: 12 }}>
          Two layers of lenders, one pool of loans.
        </p>
        <div style={{ marginTop: 48 }}>
          {d.state === "loading" && <Loading what="the pool" />}
          {d.state === "error" && <ReadError error={d.error} retry={d.reload} what="the pool" />}
          {d.state === "ok" &&
            (() => {
              const { pool, cfg } = d.data;
              return (
                <div class="stack" style={{ "--gap": "72px" } as never}>
                  {!pool.new_loans_open && (
                    <Notice tone="bad" title="New loans are paused.">
                      <p>
                        First-loss is {pct(pool.first_loss_ratio_bps)} of the pool, under the {pct(cfg.min_junior_ratio_bps)} minimum. Repaying and
                        withdrawing still work.
                      </p>
                    </Notice>
                  )}
                  <div class="figs" style={{ "--n": 4 } as never}>
                    <div>
                      <span class="label">Senior</span>
                      <b>{pct(10_000 - pool.first_loss_ratio_bps)}</b>
                      <span class="small muted">
                        {mecNumber(pool.senior.total_assets)} MEC · {since(pool.senior_share_price)}
                      </span>
                    </div>
                    <div>
                      <span class="label">First-loss</span>
                      <b class={pool.new_loans_open ? "" : "bad"}>{pct(pool.first_loss_ratio_bps)}</b>
                      <span class="small muted">
                        {mecNumber(pool.first_loss.total_assets)} MEC · {since(pool.first_loss_share_price)}
                      </span>
                    </div>
                    <div>
                      <span class="label">Lent out</span>
                      <b>{mecNumber(pool.pool.lent)} MEC</b>
                      <span class="small muted">{mecNumber(pool.pool.idle)} MEC free</span>
                    </div>
                    <div>
                      <span class="label">New loans</span>
                      <b class={pool.new_loans_open ? "" : "bad"}>{pool.new_loans_open ? "Open" : "Paused"}</b>
                      <span class="small muted">{pct(cfg.min_junior_ratio_bps)} first-loss minimum</span>
                    </div>
                  </div>
                  <DefaultMoment pool={pool} cfg={cfg} error="" slider />
                  <ul class="rows">
                    <li>
                      <span class="k">Fee on every loan</span>
                      <span class="v">{pct(cfg.fee_bps)}</span>
                    </li>
                    <li>
                      <span class="k">Kept by Rillo</span>
                      <span class="v">{pct(cfg.protocol_fee_bps)} of the fee</span>
                    </li>
                    <li>
                      <span class="k">First-loss earns per MEC</span>
                      <span class="v">{cfg.junior_weight_bps / 10_000}× senior</span>
                    </li>
                  </ul>
                  <p class="small muted">Returns are since launch. Only money that isn't lent out can be withdrawn.</p>
                </div>
              );
            })()}
        </div>
      </div>
    </div>
  );
}
