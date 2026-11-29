import { Step, Person, Light, standOn } from "./motifs";
import { TERMS } from "../contract/terms";

/**
 * The score as the person's path across the steps. Three loans, each held at
 * least a week and repaid on time, take a new ME ID from tier 0 to tier 3: the
 * fastest the contract allows (min_promotion_age and the promotion cooldown, 7
 * days each). Each on-time repayment adds 25 to the score (score.rs: start 500,
 * +25 on time), so the scores are 500, 525, 550 and 575. The steps the person has
 * left keep the light on their treads: credit, once earned, stays on the record.
 */
const W = 720;
const H = 520;
const BASE = 480;
const BW = 128;
const GAP = 30;
const X0 = 28;
const HEIGHTS = [110, 200, 290, 380];
const SCORES = [500, 525, 550, 575];
const bx = (i: number) => X0 + i * (BW + GAP);

export function ScorePath() {
  const top = TERMS.limits.length - 1;
  const at = (i: number) => standOn(bx(i), BASE, BW, HEIGHTS[i]);
  const p = at(top);
  const label = `The path to the top tier: ${TERMS.limits
    .map((l, i) => `tier ${i}, limit ${l} ${TERMS.asset}, score ${SCORES[i]}`)
    .join("; ")}. Each step up is one loan held at least ${TERMS.holdDays} days and repaid on time.`;
  return (
    <svg class="climb motif on-paper" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      <Light id="climb-light" cx={p.x} cy={BASE - HEIGHTS[top] - 30} rx={150} ry={150} />
      {TERMS.limits.map((lim, i) => {
        const x = bx(i);
        const y = BASE - HEIGHTS[i];
        return (
          <g class={`blk ${i === top ? "is-lit" : "passed"}`}>
            <Step x={x} base={BASE} w={BW} h={HEIGHTS[i]} tone={i === top ? "lit" : ""} cls={i < top ? "trail" : ""} />
            <text class="c-lim" x={x + BW / 2} y={y + 44}>
              {lim}
            </text>
            <text class="c-unit" x={x + BW / 2} y={y + 74}>
              {TERMS.asset}
            </text>
            {/* the score, on the floor under its step */}
            <text class="c-score" x={x + BW / 2} y={BASE + 30}>
              {i === 0 ? `score ${SCORES[i]}` : SCORES[i]}
            </text>
          </g>
        );
      })}
      {/* the hops: one loan each */}
      {[0, 1, 2].map((i) => {
        const a = at(i);
        const b = at(i + 1);
        const peak = Math.min(a.y, b.y) - 74;
        const mx = (a.x + b.x) / 2;
        return (
          <g class="hop">
            <path d={`M${a.x} ${a.y - 44} Q ${mx} ${peak - 30} ${b.x} ${b.y - 48}`} />
            <text x={mx - 6} y={peak - 22}>
              +25
            </text>
          </g>
        );
      })}
      <Person x={p.x} y={p.y} ring />
    </svg>
  );
}
