import { useState } from "preact/hooks";
/**
 * The credit ladder as an object: four lit tiers in oblique projection, each a
 * block with a front, top and side face. The tier a person stands on is lit
 * yellow from above; the person is a yellow sphere. One drawing, two grounds
 * (dark for the landing scene, light for the app). Gradients only, no filters,
 * so it stays cheap on a mid-range phone.
 *
 * With `play`, it runs the opening sequence in CSS (styles.css, "blocks"): the
 * tiers rise, the person lands on tier `from`, climbs to tier `tier`, and that
 * tier lights up. Without motion (or under reduced motion) it shows the end.
 */

export interface BlocksProps {
  limits: readonly number[];
  unit: string;
  /** the tier the person ends on, lit */
  tier: number;
  /** where the climb starts, when playing */
  from?: number;
  play?: boolean;
  /** the next tier carries the three promotion conditions */
  locks?: boolean;
  theme?: "dark" | "light";
  /** a taller drawing, for a frame with more height than width to fill */
  tall?: boolean;
  /** a pointer or a tap on a tier moves the person there (an extra, never the only way to read it) */
  pick?: boolean;
  label: string;
}

const W = 760;
const BW = 136; // block width
const GAP = 30;
const DX = 34; // depth, right
const DY = -20; // depth, up
const X0 = 24;
const blockX = (i: number) => X0 + i * (BW + GAP);

export function Blocks({ limits, unit, tier, from = tier, play = false, locks = true, theme = "dark", tall = false, label, pick = false }: BlocksProps) {
  // with `pick`, pointing at or tapping a tier moves the person there and shows its limit
  const [hover, setHover] = useState<number | null>(null);
  const H = tall ? 630 : 540;
  const BASE = H - 54;
  const HEIGHTS = tall ? [150, 260, 370, 470] : [124, 204, 284, 364];
  const top = (i: number) => BASE - HEIGHTS[i];
  /** the centre of a block's top face, where the person stands */
  const stand = (i: number) => ({ x: blockX(i) + BW / 2 + DX / 2, y: top(i) + DY / 2 - 20 });
  const p0 = stand(from);
  const p1 = stand(tier);
  const fmt = (n: number) => `${n.toLocaleString("en-US")} ${unit}`;
  const diff = limits[tier] - limits[from];
  return (
    <svg
      class={`blocks ${theme} ${play ? "play" : ""} ${pick ? "pick" : ""} ${hover !== null && hover !== tier ? "picking" : ""}`}
      viewBox={`0 0 ${W} ${H}`}
      role={pick ? "group" : "img"}
      aria-label={label}
    >
      <defs>
        <linearGradient id={`front-${theme}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" class="f-top" />
          <stop offset="1" class="f-bot" />
        </linearGradient>
        <linearGradient id={`lit-${theme}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" class="l-top" />
          <stop offset="1" class="l-bot" />
        </linearGradient>
        <radialGradient id={`glow-${theme}`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stop-color="#FFC21A" stop-opacity="0.55" />
          <stop offset="0.45" stop-color="#FFC21A" stop-opacity="0.16" />
          <stop offset="1" stop-color="#FFC21A" stop-opacity="0" />
        </radialGradient>
        <radialGradient id={`sphere-${theme}`} cx="0.36" cy="0.32" r="0.75">
          <stop offset="0" stop-color="#FFF1C2" />
          <stop offset="0.35" stop-color="#FFC21A" />
          <stop offset="1" stop-color="#B07A00" />
        </radialGradient>
        <radialGradient id={`floor-${theme}`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" class="fl-in" />
          <stop offset="1" class="fl-out" />
        </radialGradient>
      </defs>

      {/* the floor the ladder stands on */}
      <ellipse cx={W / 2} cy={BASE + 8} rx={W / 2} ry="34" fill={`url(#floor-${theme})`} />

      {/* the light on the lit tier: behind the blocks, so it spills around them */}
      <ellipse class="glow" cx={p1.x} cy={top(tier) - 10} rx="210" ry="150" fill={`url(#glow-${theme})`} />

      {limits.map((lim, i) => {
        const x = blockX(i);
        const y = top(i);
        const lit = i === tier;
        const next = locks && i === tier + 1;
        return (
          <g
            class={`blk ${lit ? "is-lit" : ""} ${i < tier ? "is-below" : ""} ${hover === i ? "is-hover" : ""}`}
            style={{ "--i": i } as never}
            onPointerEnter={pick ? () => setHover(i) : undefined}
            onPointerLeave={pick ? () => setHover(null) : undefined}
            onClick={pick ? () => setHover(hover === i ? null : i) : undefined}
            onFocus={pick ? () => setHover(i) : undefined}
            onBlur={pick ? () => setHover(null) : undefined}
            tabIndex={pick ? 0 : undefined}
            role={pick ? "button" : undefined}
            aria-label={pick ? `Tier ${i}: limit ${fmt(lim)}${lit ? ", where you are" : ""}` : undefined}
          >
            {/* side, top, front */}
            <polygon class="side" points={`${x + BW},${y} ${x + BW + DX},${y + DY} ${x + BW + DX},${BASE + DY} ${x + BW},${BASE}`} />
            <polygon class="topf" points={`${x},${y} ${x + BW},${y} ${x + BW + DX},${y + DY} ${x + DX},${y + DY}`} />
            <rect class="front" x={x} y={y} width={BW} height={BASE - y} fill={`url(#front-${theme})`} />
            {lit && (
              <>
                {/* the lit faces fade in over the plain ones when the tier unlocks */}
                <polygon class="topf lit" points={`${x},${y} ${x + BW},${y} ${x + BW + DX},${y + DY} ${x + DX},${y + DY}`} />
                <rect class="front lit" x={x} y={y} width={BW} height={BASE - y} fill={`url(#lit-${theme})`} />
              </>
            )}
            <line class="edge" x1={x} y1={y + 0.5} x2={x + BW} y2={y + 0.5} />
            <text class="lim lim-full" x={x + BW / 2} y={y + 44}>
              {fmt(lim)}
            </text>
            {/* on a phone the number alone, the unit under it */}
            <text class="lim lim-short" x={x + BW / 2} y={y + 46}>
              {lim.toLocaleString("en-US")}
            </text>
            {lit ? (
              <>
                {/* "tier 1" until the person lands, then "you" */}
                <text class="tierl t-before" x={x + BW / 2} y={y + 72}>
                  tier {i}
                </text>
                <text class="tierl t-you" x={x + BW / 2} y={y + 72}>
                  you
                </text>
              </>
            ) : (
              <text class="tierl" x={x + BW / 2} y={y + 72}>
                tier {i}
              </text>
            )}
            <text class="tierl unit-short" x={x + BW / 2} y={y + 72}>
              {unit}
            </text>
            {next && (
              <g class="locks">
                {[0, 1, 2].map((k) => (
                  <circle cx={x + BW / 2 + (k - 1) * 26} cy={y + 104} r="8" />
                ))}
                <text class="tierl" x={x + BW / 2} y={y + 138}>
                  3 conditions
                </text>
              </g>
            )}
          </g>
        );
      })}

      {/* the step up, in yellow, beside the person */}
      {diff > 0 && (
        <g class="gain">
          <rect x={p1.x - 64} y={top(tier) - 142} width="128" height="40" rx="20" />
          <text x={p1.x} y={top(tier) - 115}>
            +{diff.toLocaleString("en-US")} {unit}
          </text>
        </g>
      )}

      {/* pointing at a tier: its limit, over the person */}
      {hover !== null && hover !== tier && (
        <g class="peek">
          {/* anchored to the tread: just above its top face */}
          <rect x={blockX(hover) + BW / 2 - 100} y={top(hover) - 96} width="200" height="40" rx="20" />
          <text x={blockX(hover) + BW / 2} y={top(hover) - 69}>
            {hover > tier ? `${hover - tier} step${hover - tier > 1 ? "s" : ""} up from here` : hover === 0 ? "Every ME ID starts here" : "Below you"}
          </text>
        </g>
      )}
      {/* the person: lands on `from`, climbs to `tier` */}
      <g class="climber" style={{ "--x0": `${p0.x}px`, "--y0": `${p0.y}px`, "--x1": `${p1.x}px`, "--y1": `${p1.y}px`, transform: `translate(${(hover !== null ? stand(hover) : p1).x}px, ${(hover !== null ? stand(hover) : p1).y}px)` } as never}>
        <ellipse class="shadow" cx="0" cy="20" rx="18" ry="5" />
        <circle r="19" fill={`url(#sphere-${theme})`} />
      </g>
    </svg>
  );
}
