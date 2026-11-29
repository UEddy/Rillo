import { useEffect, useRef, useState } from "preact/hooks";
import type { Config, PoolResponse } from "../contract/types";
import { mecNumber, pct } from "../lib/format";
import { href } from "../lib/hooks";
import { Skeleton } from "./ui";

/** The contract's apply_loss (pool.rs): first-loss absorbs first, senior only once it is empty. */
export function absorb(firstLoss: bigint, senior: bigint, loss: bigint) {
  const j = loss < firstLoss ? loss : firstLoss;
  const rest = loss - j;
  const s = rest < senior ? rest : senior;
  return { firstLossPays: j, seniorPays: s, uncovered: rest - s };
}

/**
 * The page's scroll moment. As the section passes through the screen, the
 * default grows from nothing to more than the whole first-loss layer, and the
 * layers show who pays. Nothing is pinned. Native scroll,
 * one passive listener, one state write per frame at most. Reduced motion shows
 * the finished picture: a default first-loss covers.
 */
export function DefaultMoment({ pool, cfg, error, slider = false }: { pool: PoolResponse | null; cfg: Config | null; error: string; slider?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const [p, setP] = useState(0.5);
  useEffect(() => {
    const el = ref.current;
    if (slider || !el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const read = () => {
      raf = 0;
      // 0 as the section's top reaches the bottom of the screen, 1 as its bottom leaves the top;
      // the default grows through the middle half of that passage
      const r = el.getBoundingClientRect();
      const t = (window.innerHeight - r.top) / (window.innerHeight + r.height);
      const k = Math.min(1, Math.max(0, (t - 0.25) / 0.5));
      setP(Math.round(k * 200) / 200);
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    read();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on, { passive: true });
    return () => {
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  let body = <Skeleton h={320} />;
  let line = <span>&nbsp;</span>;
  if (error) body = <p class="bad">{error}</p>;
  else if (pool && cfg) {
    const senior = BigInt(pool.senior.total_assets);
    const first = BigInt(pool.first_loss.total_assets);
    const total = senior + first;
    // the default grows to 1.4 times the first-loss layer, so the end shows senior starting to pay
    const max = first > 0n ? (first * 14n) / 10n : total / 4n;
    const loss = (max * BigInt(Math.round(p * 1000))) / 1000n;
    const r = absorb(first, senior, loss);
    const frac = (part: bigint, whole: bigint) => (whole > 0n ? Number((part * 10000n) / whole) / 10000 : 0);
    const share = (x: bigint) => Math.max(0.3, frac(x, total));
    body = (
      <div
        class="vat"
        role="img"
        aria-label={`Senior layer ${mecNumber(senior)} MEC above first-loss layer ${mecNumber(first)} MEC. A default is taken from first-loss first.`}
        style={{ "--sr": `${share(senior)}fr`, "--fr": `${share(first)}fr` } as never}
      >
        <div class="layer senior" style={{ "--sloss": frac(r.seniorPays, senior) } as never}>
          <span class="drain" aria-hidden="true" />
          <span>Senior</span>
          <span class="num">{mecNumber(senior)} MEC</span>
        </div>
        <div class="layer first" style={{ "--loss": frac(r.firstLossPays, first) } as never}>
          <span class="drain" aria-hidden="true" />
          <span>First-loss</span>
          <span class="num">{mecNumber(first)} MEC</span>
        </div>
      </div>
    );
    line = (
      <>
        <span>A {mecNumber(loss)} MEC default</span>
        <span class="num">
          first-loss pays {mecNumber(r.firstLossPays)} · <span class={r.seniorPays > 0n ? "bad" : ""}>senior pays {mecNumber(r.seniorPays)}</span>
        </span>
      </>
    );
  }

  return (
    <section class={slider ? "" : "screen moment"} ref={ref} aria-labelledby="h-default">
      <div class={slider ? "grid" : "wrap grid"}>
        <div class="c-5">
          <h2 id="h-default">{slider ? "Who pays in a default" : "Rillo's first-loss layer pays for defaults first."}</h2>
          <p class="lead" style={{ marginTop: 16 }}>
            {cfg
              ? slider
                ? `First-loss lenders take a default first, up to their whole layer. For that they earn ${cfg.junior_weight_bps / 10_000} times senior's fee share per MEC.`
                : `In return it earns ${cfg.junior_weight_bps / 10_000} times senior's share of fees. New loans stop below ${pct(cfg.min_junior_ratio_bps)} first-loss.`
              : " "}
          </p>
          {!slider && (
            <p style={{ marginTop: 16 }}>
              <a class="link go" href={href({ name: "pool" })}>
                See the pool
              </a>
            </p>
          )}
        </div>
        <div class="s-7">
          {body}
          <p class="lossline small">{line}</p>
          {slider && (
            <>
              <label class="label" for="loss" style={{ marginTop: 16 }}>
                Size of the default
              </label>
              <input id="loss" type="range" min="0" max="200" value={Math.round(p * 200)} onInput={(e) => setP(Number((e.target as HTMLInputElement).value) / 200)} />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
