import { api } from "../contract/api";
import { Vessel } from "../components/Vessel";
import { Loading, ReadError, MockTag, Notice } from "../components/ui";
import { useAsync, href } from "../lib/hooks";
import { mecNumber, pct } from "../lib/format";

export function Pool() {
  const a = api();
  const d = useAsync(async () => {
    const [pool, cfg] = await Promise.all([a.pool(), a.config()]);
    return { pool, cfg };
  }, []);

  return (
    <>
      <section class="section">
        <h1>
          The pool{a.mock && <MockTag />}
        </h1>
        <p class="lede">
          Lenders choose one of two layers. Both earn from loan fees. They differ in who pays first when a loan isn't repaid.
        </p>
      </section>

      {d.state === "loading" && (
        <section class="section">
          <Loading what="the pool" />
        </section>
      )}
      {d.state === "error" && (
        <section class="section">
          <ReadError error={d.error} retry={d.reload} what="the pool" />
        </section>
      )}
      {d.state === "ok" &&
        (() => {
          const { pool, cfg } = d.data;
          const senior = BigInt(pool.senior.total_assets);
          const first = BigInt(pool.first_loss.total_assets);
          return (
            <>
              <section class="section" aria-labelledby="h-who">
                <h2 id="h-who">Who pays in a default</h2>
                <Vessel pool={pool} />
              </section>

              {!pool.new_loans_open && (
                <section class="section">
                  <Notice tone="warn" title="New loans are paused.">
                    <p>
                      First-loss is {pct(pool.first_loss_ratio_bps)} of the pool, below the {pct(cfg.min_junior_ratio_bps)} minimum. Loans reopen
                      when first-loss is refilled, by a defaulted loan being repaid or by new first-loss deposits. Repaying and withdrawing still
                      work.
                    </p>
                  </Notice>
                </section>
              )}

              <section class="section" aria-labelledby="h-now">
                <h2 id="h-now">Right now</h2>
                <ul class="rows">
                  <li>
                    <span class="k">Senior layer</span>
                    <span class="v">
                      {mecNumber(senior)} MEC
                      <small>
                        share price {Number(pool.senior_share_price).toFixed(4)}
                        {pool.senior.unrecovered_loss !== "0" ? ` · ${mecNumber(pool.senior.unrecovered_loss)} MEC lost, not yet recovered` : ""}
                      </small>
                    </span>
                  </li>
                  <li>
                    <span class="k">First-loss layer</span>
                    <span class="v">
                      {mecNumber(first)} MEC
                      <small>
                        share price {Number(pool.first_loss_share_price).toFixed(4)}
                        {pool.first_loss.unrecovered_loss !== "0" ? ` · ${mecNumber(pool.first_loss.unrecovered_loss)} MEC lost, not yet recovered` : ""}
                      </small>
                    </span>
                  </li>
                  <li>
                    <span class="k">First-loss share of the pool</span>
                    <span class={`v ${pool.new_loans_open ? "" : "bad"}`}>
                      {pct(pool.first_loss_ratio_bps)}
                      <small>new loans need at least {pct(cfg.min_junior_ratio_bps)}</small>
                    </span>
                  </li>
                  <li>
                    <span class="k">Out on loans</span>
                    <span class="v">{mecNumber(pool.pool.lent)} MEC</span>
                  </li>
                  <li>
                    <span class="k">Available to lend or withdraw</span>
                    <span class="v">{mecNumber(pool.pool.idle)} MEC</span>
                  </li>
                  <li>
                    <span class="k">New loans</span>
                    <span class={`v ${pool.new_loans_open ? "good" : "bad"}`}>{pool.new_loans_open ? "Open" : "Paused"}</span>
                  </li>
                </ul>
              </section>

              <section class="section" aria-labelledby="h-earn">
                <h2 id="h-earn">What each layer earns</h2>
                <p>
                  Every loan pays a flat {pct(cfg.fee_bps)} fee. Rillo keeps {pct(cfg.protocol_fee_bps)} of each fee; lenders get the rest. Per MEC
                  deposited, first-loss earns {cfg.junior_weight_bps / 10_000} times what senior earns, because it takes losses first.
                </p>
                <p class="small muted">
                  Share prices start at 1 and rise as fees come in. A default lowers first-loss's share price first. Money can only be withdrawn
                  from what isn't lent out, and first-loss can't withdraw below the {pct(cfg.min_junior_ratio_bps)} minimum while loans are open.
                </p>
                <p>
                  <a href={href({ name: "lend" })}>Lend from your wallet</a>
                </p>
              </section>
            </>
          );
        })()}
    </>
  );
}
