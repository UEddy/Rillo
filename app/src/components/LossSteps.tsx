import { Step, standOn } from "./motifs";

/**
 * Who pays in a default, drawn from the motifs: the pool as two steps. Senior is
 * the upper step; first-loss is the bottom step, in front, and it takes the fall
 * (pool.rs apply_loss: junior absorbs first, senior only once junior is empty).
 *
 * The unpaid loan is a small slab that drops onto first-loss; the step then fills
 * from its tread down in a calm slate as the loss is absorbed. Senior only fills
 * once first-loss is full. The amounts are CSS variables, so the landing page can
 * drive them from the scroll (--flow on .pool-scene) and the Pool page from real
 * figures (`fl`, `sl`, both 0 to 1).
 */
const BASE = 490;
const SEN = { x: 24, w: 270, h: 360 };
const FL = { x: 294, w: 270, h: 180 };

export function LossSteps({ fl, sl = 0, label }: { fl?: number; sl?: number; label: string }) {
  const set = fl !== undefined;
  const land = standOn(FL.x, BASE, FL.w, FL.h);
  const sTop = BASE - SEN.h;
  const fTop = BASE - FL.h;
  return (
    <svg
      viewBox="0 60 640 450"
      class={`loss-steps motif on-paper ${set ? "set" : ""}`}
      role="img"
      aria-label={label}
      style={set ? ({ "--fl": String(fl), "--sl": String(sl), "--drop": "1" } as never) : undefined}
    >
      <Step x={SEN.x} base={BASE} w={SEN.w} h={SEN.h} />
      <rect class="ls-fill sen" x={SEN.x} y={sTop} width={SEN.w} height={SEN.h} />
      <Step x={FL.x} base={BASE} w={FL.w} h={FL.h} />
      <rect class="ls-fill fl" x={FL.x} y={fTop} width={FL.w} height={FL.h} />

      <text class="ls-name" x={SEN.x + 24} y={sTop + 52}>
        Senior
      </text>
      <text class="ls-sub" x={SEN.x + 24} y={sTop + 84}>
        paid last
      </text>
      <text class="ls-name" x={FL.x + 24} y={fTop + 52}>
        First-loss
      </text>
      <text class="ls-sub" x={FL.x + 24} y={fTop + 84}>
        pays first
      </text>

      {/* the unpaid loan, a slab dropping onto the bottom step */}
      <g class="ls-slab">
        <Step x={land.x - 104} base={land.y + 6} w={190} h={44} cls="slab" />
        <text class="ls-slabt" x={land.x - 9} y={land.y - 9}>
          unpaid loan
        </text>
      </g>
      {/* where the loss stops: the face of senior that first-loss stands against */}
      <g class="ls-stop">
        <rect x={FL.x - 8} y={fTop} width={8} height={FL.h} />
        <text x={FL.x - 22} y={fTop + FL.h / 2 + 8} text-anchor="end">
          Stops here
        </text>
      </g>
    </svg>
  );
}
