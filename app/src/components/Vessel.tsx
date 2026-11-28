import { useState } from "preact/hooks";
import type { PoolResponse } from "../contract/types";
import { mecNumber, parseMec } from "../lib/format";
import { api } from "../contract/api";

/**
 * Who pays when a loan defaults. The same rule as the contract's apply_loss
 * (pool.rs): first-loss absorbs first, senior only once first-loss is empty.
 */
export function absorb(firstLoss: bigint, senior: bigint, loss: bigint) {
  const j = loss < firstLoss ? loss : firstLoss;
  const rest = loss - j;
  const s = rest < senior ? rest : senior;
  return { firstLossPays: j, seniorPays: s, uncovered: rest - s };
}

export function Vessel({ pool }: { pool: PoolResponse }) {
  const senior = BigInt(pool.senior.total_assets);
  const first = BigInt(pool.first_loss.total_assets);
  const total = senior + first;
  // the slider runs to 1.5x the pool's lent + idle, in 1% steps of the total
  const max = total > 0n ? total : 1n;
  // start at a round number: half of first-loss, rounded down to 0.01 MEC
  const step = 1_000_000n;
  const start = first > 0n ? ((first / 2n) / step) * step || first / 2n : 0n;
  const [lossUmec, setLoss] = useState<bigint>(start);
  const [typed, setTyped] = useState<string>(mecNumber(start, 8));
  const r = absorb(first, senior, lossUmec);

  // heights: proportional, with a floor so a tiny layer stays visible and labelled
  const H = 180;
  const minH = 44;
  const share = (x: bigint) => (total > 0n ? Number((x * 1000n) / total) / 1000 : 0.5);
  let hs = Math.max(minH, Math.round(H * share(senior)));
  let hf = Math.max(minH, Math.round(H * share(first)));
  const scale = H / (hs + hf);
  hs = Math.round(hs * scale);
  hf = H - hs;
  const lossH = (part: bigint, whole: bigint, h: number) => (whole > 0n ? Math.round((Number((part * 1000n) / whole) / 1000) * h) : 0);

  const onRange = (e: Event) => {
    const v = BigInt((e.target as HTMLInputElement).value);
    const u = (max * v) / 1000n;
    setLoss(u);
    setTyped(mecNumber(u, 8));
  };
  const onType = (e: Event) => {
    const s = (e.target as HTMLInputElement).value;
    setTyped(s);
    const u = parseMec(s);
    if (u !== null) setLoss(u > max ? max : u);
  };

  return (
    <div class="pair">
      <div>
        <div class="vessel" role="img" aria-label={`Senior layer ${mecNumber(senior)} MEC on top of first-loss layer ${mecNumber(first)} MEC.`}>
          <div class="layer senior" style={{ height: `${hs}px` }}>
            <span class="loss" style={{ height: `${lossH(r.seniorPays, senior, hs)}px`, bottom: "auto" }} />
            <span style={{ position: "relative" }}>Senior</span>
            <span class="num" style={{ position: "relative" }}>
              {mecNumber(senior)} MEC
            </span>
          </div>
          <div class="layer first" style={{ height: `${hf}px` }}>
            <span class="loss" style={{ height: `${lossH(r.firstLossPays, first, hf)}px` }} />
            <span style={{ position: "relative" }}>First-loss</span>
            <span class="num" style={{ position: "relative" }}>
              {mecNumber(first)} MEC
            </span>
          </div>
        </div>
        <p class="small muted" style={{ marginTop: 8 }}>
          Striped: the part of each layer this loss would take. {api().mock ? "Sample pool, not read from the chain." : "Layer sizes read from the contract just now."}
        </p>
      </div>
      <div>
        <label class="label" for="loss-amt">
          If a loan this size defaults
        </label>
        <div class="field" style={{ marginTop: 6 }}>
          <input id="loss-amt" inputMode="decimal" type="text" value={typed} onInput={onType} aria-describedby="loss-out" autocomplete="off" />
          <span style={{ alignSelf: "center" }}>MEC</span>
        </div>
        <input
          type="range"
          min={0}
          max={1000}
          step={5}
          value={Number((lossUmec * 1000n) / max)}
          onInput={onRange}
          aria-label="Size of the defaulted loan"
          aria-valuetext={`${mecNumber(lossUmec)} MEC`}
        />
        <ul class="rows" id="loss-out" aria-live="polite">
          <li>
            <span class="k">First-loss pays</span>
            <span class="v warn">{mecNumber(r.firstLossPays)} MEC</span>
          </li>
          <li>
            <span class="k">Senior pays</span>
            <span class={`v ${r.seniorPays > 0n ? "bad" : "good"}`}>{mecNumber(r.seniorPays)} MEC</span>
          </li>
        </ul>
        <p class="small">
          {r.seniorPays === 0n
            ? "Senior lenders lose nothing: first-loss covers all of it."
            : r.firstLossPays === first && first > 0n
              ? "First-loss is used up, so senior lenders take the rest."
              : ""}{" "}
          When the borrower repays later, senior is refilled first.
        </p>
      </div>
    </div>
  );
}
