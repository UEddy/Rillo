import type { Config, CreditResponse } from "../contract/types";
import { effectiveTier, type LadderState, type Lock } from "../contract/promotion";
import { mecNumber } from "../lib/format";

/** One plain word for where a record stands. */
export function standing(c: CreditResponse): { word: string; tone: "" | "bad" | "quiet" } {
  if (c.frozen) return { word: "Frozen", tone: "bad" };
  const r = c.record;
  if (r.repaid_on_time + r.repaid_late + r.defaults === 0) return { word: "New", tone: "quiet" };
  if (r.defaults > 0) return { word: "Rebuilding after a default", tone: "" };
  if (c.score.score >= 650) return { word: "Strong record", tone: "" };
  return { word: "Good record", tone: "" };
}

export function LockGlyph({ state, size = 18 }: { state: Lock["state"]; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" class={`lockglyph ${state}`}>
      {state === "open" ? (
        <>
          <circle cx="12" cy="12" r="9.5" fill="currentColor" />
          <path d="M7.8 12.4l2.8 2.8 5.6-5.8" fill="none" stroke="var(--paper)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
        </>
      ) : state === "closed" ? (
        <>
          <rect x="5.5" y="10.5" width="13" height="9.5" rx="2" fill="currentColor" />
          <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" fill="none" stroke="currentColor" stroke-width="2" />
        </>
      ) : (
        <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 3" />
      )}
    </svg>
  );
}

interface StairProps {
  limits: string[];
  /** null: nobody yet, so the person stands where everyone starts */
  tier: number | null;
  frozen?: boolean;
  locks?: Lock[];
  build?: boolean;
  /** a wider drawing for a wide frame, so full width doesn't mean full height */
  wide?: boolean;
  /** the tier whose limit applies: the tier held down by the score (0.4.3). Treads above it, up to the tier, are "held". */
  usable?: number;
}

/**
 * The ladder of limits as a staircase on one baseline. Your tread is yellow and
 * the person stands on it; the next one is dashed and carries the contract's
 * three conditions for moving up.
 */
export function Staircase({ limits, tier, frozen = false, locks, build = false, wide = false, usable }: StairProps) {
  const n = limits.length;
  const W = wide ? 480 : 320;
  const gap = 8;
  const colW = (W - gap * (n - 1)) / n;
  const base = 196;
  const first = 40;
  const rise = 38;
  const H = base + 40;
  // the person stands on the tread whose limit they can use; a tier the score holds back is drawn as held
  const here = tier === null ? 0 : Math.min(usable ?? tier, tier);
  const held = tier !== null && here < tier;
  const label =
    tier === null
      ? `Limits from ${mecNumber(limits[0])} to ${mecNumber(limits[n - 1])} MEC. Everyone starts on tier 0.`
      : frozen
        ? `Tier ${tier} of ${n - 1}, frozen.`
        : `Tier ${tier} of ${n - 1}, limit ${mecNumber(limits[here])} MEC${held ? `: the score holds it at tier ${here}'s limit` : ""}.${tier < n - 1 && locks ? ` Next tier ${mecNumber(limits[tier + 1])} MEC: ${locks.filter((l) => l.state === "open").length} of ${locks.length} conditions met.` : ""}`;
  const hx = here * (colW + gap) + colW / 2;
  const hy = base - (first + rise * here);
  return (
    <svg class={`stairs ${build ? "build" : ""}`} viewBox={`0 -26 ${W} ${H + 26}`} role="img" aria-label={label}>
      <line x1="0" x2={W} y1={base + 0.5} y2={base + 0.5} class="base" />
      {limits.map((lim, i) => {
        const h = first + rise * i;
        const x = i * (colW + gap);
        const y = base - h;
        const isHere = i === here;
        const cls =
          tier === null
            ? i === 0
              ? "t-start"
              : "t-above"
            : isHere
              ? frozen
                ? "t-frozen"
                : "t-here"
              : i < here
                ? "t-below"
                : !frozen && held && i <= tier
                  ? "t-held"
                  : !frozen && i === (tier ?? 0) + 1
                    ? "t-next"
                    : "t-above";
        return (
          <g class={`tread-g ${cls}`} style={{ "--i": i } as never}>
            <rect x={x + 0.5} y={y + 0.5} width={colW - 1} height={h} rx="3" class="tread" />
            <text x={x + colW / 2} y={base + 18} class="tier">
              tier {i}
            </text>
            {isHere && tier !== null && (
              <text x={x + colW / 2} y={base + 34} class="tier you">
                {frozen ? "frozen" : "you"}
              </text>
            )}
            {cls === "t-held" && (
              <text x={x + colW / 2} y={base + 34} class="tier">
                held
              </text>
            )}
            <text x={x + colW / 2} y={y + 20} class="lim">
              {mecNumber(lim)} MEC
            </text>
            {cls === "t-next" && locks && (
              <g>
                {locks.map((l, k) => (
                  <g transform={`translate(${x + colW / 2 - 8 + (k - (locks.length - 1) / 2) * 20}, ${y + 30})`}>
                    <LockGlyph state={l.state} size={16} />
                  </g>
                ))}
                <text x={x + colW / 2} y={y + 64} class="tier">
                  {locks.filter((l) => l.state === "open").length} of {locks.length} met
                </text>
              </g>
            )}
          </g>
        );
      })}
      {!frozen && (
        <g class="person-at" style={{ transform: `translate(${hx}px, ${hy - 12}px)` }}>
          <circle class="person" cx="0" cy="0" r="9" />
          {/* the ME ID: the ring that stays with the person */}
          <circle class="m-ring" cx="0" cy="0" r="14.5" />
        </g>
      )}
    </svg>
  );
}

/** Same box as Ladder, nothing drawn: reserves the space while the record loads. */
export function LadderShape({ wide = false }: { wide?: boolean }) {
  return (
    <div class="ladder" aria-hidden="true" style={{ visibility: "hidden" }}>
      <p class="label">&nbsp;</p>
      <p class="score">000</p>
      {wide ? (
        <p class="unlock">&nbsp;</p>
      ) : (
        <p class="standing" style={{ marginTop: 12 }}>
          &nbsp;
        </p>
      )}
      <div style={{ marginTop: wide ? 16 : 24 }}>
        <svg class="stairs" viewBox={`0 -26 ${wide ? 480 : 320} 262`} />
      </div>
    </div>
  );
}

/** The score, its word, and the staircase beside it. */
export function Ladder({ cfg, credit, state, build = false, heading = false }: { cfg: Config; credit: CreditResponse; state: LadderState; build?: boolean; heading?: boolean }) {
  const st = standing(credit);
  // on the score page the figure is the page's heading
  const Fig = heading ? "h1" : "p";
  return (
    <div class="ladder">
      <p class="label">Rillo score, 300 to 850</p>
      <Fig class="score" data-count={credit.score.score}>
        {heading && <span class="sr-only">Rillo score </span>}
        {credit.score.score}
      </Fig>
      <p class={`standing ${st.tone}`} style={{ marginTop: 12 }}>
        {st.word}
      </p>
      <div style={{ marginTop: 24 }}>
        <Staircase limits={cfg.limit_ladder} tier={state.tier} usable={effectiveTier(state.tier, credit.score.score)} frozen={state.frozen} locks={state.locks} build={build} />
      </div>
    </div>
  );
}

export function Locks({ state }: { state: LadderState }) {
  if (!state.locks.length) return <p>{state.next}</p>;
  return (
    <>
      <ul class="locks" aria-label="What the contract checks before moving you up">
        {state.locks.map((l) => (
          <li class={l.state}>
            <LockGlyph state={l.state} size={20} />
            <span>{l.label}</span>
            <span class="note">
              <span class="sr-only">{l.state === "open" ? "Met. " : l.state === "closed" ? "Not yet. " : "Not started. "}</span>
              {l.note}
            </span>
          </li>
        ))}
      </ul>
      <p style={{ marginTop: 16 }}>{state.next}</p>
    </>
  );
}
