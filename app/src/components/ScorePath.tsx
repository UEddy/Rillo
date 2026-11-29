/**
 * The recorded run's borrower, score by score. The values follow from the
 * contract's score rules (score.rs: start 500, +25 on time, −30 late, −150 a
 * default, −100 while it's unpaid, floor 300) applied to the run's steps in
 * order, so this is the same chart on sample data and on testnet.
 */
const POINTS: { label: string; score: number; tone: "" | "up" | "down" }[] = [
  { label: "Start", score: 500, tone: "" },
  { label: "Repays #1 on time", score: 525, tone: "up" },
  { label: "Agent's #3 repaid on time", score: 550, tone: "up" },
  { label: "Repays #2 late", score: 520, tone: "down" },
  { label: "#4 defaults", score: 300, tone: "down" },
  { label: "Repays the default", score: 370, tone: "up" },
];

export function ScorePath() {
  const W = 640;
  const H = 340;
  const pad = { l: 40, r: 16, t: 20, b: 28 };
  const lo = 300;
  const hi = 600;
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / (POINTS.length - 1);
  const y = (s: number) => pad.t + ((hi - s) * (H - pad.t - pad.b)) / (hi - lo);
  // a step line: the score holds until the next event changes it
  let d = `M${x(0)} ${y(POINTS[0].score)}`;
  for (let i = 1; i < POINTS.length; i++) d += `H${x(i)}V${y(POINTS[i].score)}`;
  const desc = POINTS.map((p) => `${p.label}: ${p.score}`).join(". ");
  return (
    <svg class="path" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`The run's borrower's score over the run. ${desc}.`}>
      {[300, 400, 500, 600].map((s) => (
        <g>
          <line x1={pad.l} x2={W - pad.r} y1={y(s)} y2={y(s)} class="grid-l" />
          {(s === 300 || s === 600) && (
            <text x={pad.l - 8} y={y(s) + 4} class="axis" text-anchor="end">
              {s}
            </text>
          )}
        </g>
      ))}
      <path d={d} class="line" />
      {POINTS.map((p, i) => (
        <g>
          <circle cx={x(i)} cy={y(p.score)} r={i === POINTS.length - 1 ? 7 : 5} class={`pt ${p.tone}`} />
          <text x={x(i)} y={y(p.score) - 12} class="val" text-anchor="middle">
            {p.score}
          </text>
        </g>
      ))}
    </svg>
  );
}
