/**
 * The recorded run's borrower, score by score. The values follow from the
 * contract's score rules (score.rs: start 500, +25 on time, −30 late, −150 a
 * default, −100 while it's unpaid, floor 300) applied to the run's steps in
 * order, so this is the same chart on sample data and on testnet. Each step is
 * written beside its point. Two drawings: a wide one, and a tall one for phones,
 * so the words never fall under 12 px.
 */
const POINTS: { label: string; score: number; tone: "" | "up" | "down" }[] = [
  { label: "Starts", score: 500, tone: "" },
  { label: "Repays on time, moves up", score: 525, tone: "up" },
  { label: "Agent repays on time", score: 550, tone: "up" },
  { label: "Pays late, drops a tier", score: 520, tone: "down" },
  { label: "Defaults, frozen", score: 300, tone: "down" },
  { label: "Repays the default", score: 370, tone: "up" },
];

function Chart({ W, H, pad, fs, wide }: { W: number; H: number; pad: { l: number; r: number; t: number; b: number }; fs: number; wide: boolean }) {
  const lo = 280;
  const hi = 600;
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / (POINTS.length - 1);
  const y = (s: number) => pad.t + ((hi - s) * (H - pad.t - pad.b)) / (hi - lo);
  let d = `M${x(0)} ${y(POINTS[0].score)}`;
  for (let i = 1; i < POINTS.length; i++) d += `H${x(i)}V${y(POINTS[i].score)}`;
  const area = `${d}V${H - pad.b}H${x(0)}Z`;
  const desc = POINTS.map((p) => `${p.label}: ${p.score}`).join(". ");
  return (
    <svg class={`path ${wide ? "wide" : "tall"}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`The borrower's score through the run. ${desc}.`}>
      <defs>
        <linearGradient id={`area-${wide}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#FFC21A" stop-opacity="0.22" />
          <stop offset="1" stop-color="#FFC21A" stop-opacity="0" />
        </linearGradient>
      </defs>
      {[300, 400, 500, 600].map((s) => (
        <g>
          <line x1={pad.l} x2={W - pad.r} y1={y(s)} y2={y(s)} class="grid-l" />
          <text x={pad.l - 10} y={y(s) + fs * 0.35} class="axis" text-anchor="end" style={{ fontSize: fs }}>
            {s}
          </text>
        </g>
      ))}
      <path d={area} fill={`url(#area-${wide})`} />
      <path d={d} class="line" />
      {POINTS.map((p, i) => {
        // a fall gets its words below the point, so they never sit on the line it fell from
        const below = p.tone === "down";
        const ty = below ? y(p.score) + fs * 2.3 : y(p.score) - fs * 2.6;
        const anchor = i === 0 ? "start" : i === POINTS.length - 1 ? "end" : "middle";
        return (
          <g>
            <circle cx={x(i)} cy={y(p.score)} r={fs * 0.42} class={`pt ${p.tone}`} />
            <text x={x(i)} y={ty} class="val" text-anchor={anchor} style={{ fontSize: fs * 1.15 }}>
              {p.score}
            </text>
            {wide && (
              <text x={x(i)} y={ty + fs * 1.25} class="lbl" text-anchor={anchor} style={{ fontSize: fs }}>
                {p.label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function ScorePath() {
  return (
    <>
      <Chart W={1200} H={400} pad={{ l: 56, r: 72, t: 84, b: 36 }} fs={15} wide />
      <Chart W={640} H={560} pad={{ l: 70, r: 40, t: 70, b: 70 }} fs={28} wide={false} />
      {/* on a phone the steps are a list under the chart, where the words have room */}
      <ol class="pathlist">
        {POINTS.map((p) => (
          <li class={p.tone}>
            <b class="num">{p.score}</b>
            <span>{p.label}</span>
          </li>
        ))}
      </ol>
    </>
  );
}
