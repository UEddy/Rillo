import { Step, Person, Light, standOn } from "./motifs";

/**
 * The credit ladder: four steps, one per tier, built from the motifs (motifs.tsx).
 * Two states of one frame, so the landing page can show the same ladder twice:
 *
 * - "before": the steps unlit and unlabelled. A grey wallet with no ring stands on
 *   the first step, and the wallets thrown away before it fall off the edge.
 * - "shift": the ME ID arrives. The person (yellow, with the ring) lands on tier 0,
 *   the step lights, and the limits appear. With `play` the sequence waits for the
 *   `lit-up` class (Home.tsx adds it when the ladder is on screen); without motion it
 *   shows the end.
 */

export interface BlocksProps {
  limits: readonly number[];
  unit: string;
  mode: "before" | "shift";
  play?: boolean;
  /** a taller drawing, for a frame with more height than width to fill */
  tall?: boolean;
  label: string;
}

const W = 760;
const BW = 136;
const GAP = 30;
const X0 = 46;
const blockX = (i: number) => X0 + i * (BW + GAP);

export function Blocks({ limits, unit, mode, play = false, tall = false, label }: BlocksProps) {
  const H = tall ? 630 : 540;
  const BASE = H - 54;
  const HEIGHTS = tall ? [150, 260, 370, 470] : [124, 204, 284, 364];
  const at = (i: number) => standOn(blockX(i), BASE, BW, HEIGHTS[i]);
  const fmt = (n: number) => `${n.toLocaleString("en-US")} ${unit}`;
  const before = mode === "before";
  const p0 = at(0);
  return (
    <svg
      class={`blocks motif on-dark ${mode} ${play ? "play" : ""}`}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={label}
    >
      {!before && <Light id={`light-${mode}`} cx={p0.x} cy={BASE - HEIGHTS[0] - 40} rx={250} ry={190} cls="ladder-light" />}

      {limits.map((lim, i) => {
        const x = blockX(i);
        const y = BASE - HEIGHTS[i];
        const lit = !before && i === 0;
        return (
          <g class={`blk ${lit ? "is-lit" : ""}`} style={{ "--i": i } as never}>
            <Step x={x} base={BASE} w={BW} h={HEIGHTS[i]} tone={before ? "dim" : ""} />
            {/* the lit faces fade in over the plain ones when the person lands */}
            {lit && <Step x={x} base={BASE} w={BW} h={HEIGHTS[i]} tone="lit" cls="lit-over" />}
            {!before && (
              <>
                <text class="lim lim-full" x={x + BW / 2} y={y + 44}>
                  {fmt(lim)}
                </text>
                <text class="lim lim-short" x={x + BW / 2} y={y + 46}>
                  {lim.toLocaleString("en-US")}
                </text>
                <text class={`tierl ${lit ? "t-you" : ""}`} x={x + BW / 2} y={y + 72}>
                  {lit ? "you" : `tier ${i}`}
                </text>
                <text class="tierl unit-short" x={x + BW / 2} y={y + 76}>
                  {unit}
                </text>
              </>
            )}
          </g>
        );
      })}

      {before ? (
        <g class="wallets">
          {/* wallets thrown away after a default: hollow, no ring, falling off the edge */}
          <circle class="w-gone" cx={p0.x - 92} cy={BASE - HEIGHTS[0] + 40} r="17" />
          <circle class="w-gone" cx={p0.x - 120} cy={BASE - HEIGHTS[0] + 104} r="17" />
          <circle class="w-gone" cx={p0.x - 70} cy={BASE + 6} r="17" />
          {/* the next one, standing where the last one stood */}
          <Person x={p0.x} y={p0.y} ring={false} cls="wallet" />
        </g>
      ) : (
        <>
          <g class="arrive">
            <Person x={p0.x} y={p0.y} r={19} ring />
          </g>
        </>
      )}
    </svg>
  );
}
