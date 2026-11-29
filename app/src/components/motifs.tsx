/**
 * Rillo's four motifs, as drawing parts. Every illustration on the site is built
 * from these and nothing else (BRAND.md, "The motifs"):
 *
 * - Step: the tread from the hero ladder. A block in oblique projection, three flat
 *   faces (front, top, side), no outline, no gradient. Height is always a limit or
 *   an amount: a taller step holds more.
 * - Person: the yellow disc from the logo. It is always the user, never a coin.
 *   An agent is a smaller disc in ink, never yellow.
 * - Ring: the ME ID. A thin ring around the person: one person, one record. A
 *   wallet without an ME ID has no ring.
 * - Light: yellow used as light. It glows only where credit is earned: on the
 *   person's tread, and on the tie that hands credit to an agent.
 *
 * Cut-shape style: flat fills, hard edges, few colours. Colour comes from the CSS
 * classes (styles.css, "motifs"), so one drawing works on the dark and light grounds.
 */
import type { ComponentChildren } from "preact";

/** the depth of every step, as a share of its width: the same angle everywhere */
export const DEPTH_X = 0.25;
export const DEPTH_Y = -0.15;

export interface StepProps {
  x: number;
  /** the floor line the step stands on */
  base: number;
  w: number;
  h: number;
  /** lit: the person's tread; dim: unlit, before the shift; loss: a step taking a default */
  tone?: "" | "lit" | "dim" | "small";
  cls?: string;
  children?: ComponentChildren;
}

/** One step: side, top, front. Returns the faces in paint order. */
export function Step({ x, base, w, h, tone = "", cls = "", children }: StepProps) {
  const dx = w * DEPTH_X;
  const dy = w * DEPTH_Y;
  const y = base - h;
  return (
    <g class={`m-step ${tone} ${cls}`}>
      <polygon class="s-side" points={`${x + w},${y} ${x + w + dx},${y + dy} ${x + w + dx},${base + dy} ${x + w},${base}`} />
      <polygon class="s-top" points={`${x},${y} ${x + w},${y} ${x + w + dx},${y + dy} ${x + dx},${y + dy}`} />
      <rect class="s-front" x={x} y={y} width={w} height={h} />
      {children}
    </g>
  );
}

/** Where a person stands on a step: the middle of its top face. */
export function standOn(x: number, base: number, w: number, h: number) {
  return { x: x + w / 2 + (w * DEPTH_X) / 2, y: base - h + (w * DEPTH_Y) / 2 };
}

/**
 * The person, standing with their feet at (x, y). `ring` draws the ME ID around
 * them. `agent` draws the smaller ink figure instead.
 */
export function Person({ x, y, r = 19, ring = true, agent = false, cls = "" }: { x: number; y: number; r?: number; ring?: boolean; agent?: boolean; cls?: string }) {
  return (
    <g class={`m-person ${agent ? "agent" : ""} ${cls}`} transform={`translate(${x} ${y})`}>
      <ellipse class="p-shadow" cx="0" cy="0" rx={r * 0.95} ry={r * 0.26} />
      <circle class="p-disc" cx="0" cy={-r - 2} r={r} />
      {ring && <circle class="m-ring" cx="0" cy={-r - 2} r={r * 1.62} />}
    </g>
  );
}

/**
 * The emblem: one lit step with the person on it, in its light. The page ends on it:
 * what the Before couldn't show, a person with a record standing on credit.
 */
export function Emblem() {
  const w = 300;
  const h = 170;
  const base = 470;
  const x = 90;
  const p = standOn(x, base, w, h);
  return (
    <svg viewBox="0 0 520 500" class="emblem motif on-paper" aria-hidden="true">
      <Light id="emblem-light" cx={p.x} cy={base - h - 70} rx={240} ry={200} />
      <Step x={x} base={base} w={w} h={h} tone="lit" />
      <Person x={p.x} y={p.y} r={34} ring />
    </svg>
  );
}

/** Yellow as light: a soft pool of it, centred on (cx, cy). Each drawing gives it a unique id. */
export function Light({ id, cx, cy, rx, ry, cls = "" }: { id: string; cx: number; cy: number; rx: number; ry: number; cls?: string }) {
  return (
    <>
      <defs>
        <radialGradient id={id} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stop-color="#FFC21A" stop-opacity="0.5" />
          <stop offset="0.5" stop-color="#FFC21A" stop-opacity="0.14" />
          <stop offset="1" stop-color="#FFC21A" stop-opacity="0" />
        </radialGradient>
      </defs>
      <ellipse class={`m-light ${cls}`} cx={cx} cy={cy} rx={rx} ry={ry} fill={`url(#${id})`} />
    </>
  );
}
