import type { Config, CreditResponse } from "../contract/types";
import type { LadderState, Lock } from "../contract/promotion";
import { mecNumber } from "../lib/format";

// ---------- the score's standing word ----------

export function standing(c: CreditResponse): { word: string; tone: "good" | "warn" | "bad" | "" } {
  if (c.frozen) return { word: "Frozen", tone: "bad" };
  const r = c.record;
  if (r.repaid_on_time + r.repaid_late + r.defaults === 0) return { word: "New, no history yet", tone: "" };
  if (r.defaults > 0) return { word: "Rebuilding after a default", tone: "warn" };
  if (r.repaid_late > 0 && c.score.score < 500) return { word: "Rebuilding", tone: "warn" };
  if (c.score.score >= 650) return { word: "Strong record", tone: "good" };
  return { word: "Good record", tone: "good" };
}

// ---------- lock glyph, shared by the staircase and the list ----------

export function LockGlyph({ state, size = 18 }: { state: Lock["state"]; size?: number }) {
  // open: a check in a circle; closed: a padlock; unknown: an empty circle
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" class={`lockglyph ${state}`}>
      {state === "open" ? (
        <>
          <circle cx="12" cy="12" r="9" fill="currentColor" />
          <path d="M8 12.5l2.6 2.6L16 9.6" fill="none" stroke="var(--paper)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
        </>
      ) : state === "closed" ? (
        <>
          <rect x="5.5" y="10.5" width="13" height="9.5" rx="2" fill="currentColor" />
          <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" fill="none" stroke="currentColor" stroke-width="2" />
        </>
      ) : (
        <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 3" />
      )}
    </svg>
  );
}

// ---------- the staircase ----------

interface StairProps {
  limits: string[];
  tier: number | null; // null: no account yet (shows where everyone starts)
  frozen?: boolean;
  locks?: Lock[];
}

/**
 * Four treads on one baseline, each a step higher than the last. The user's
 * tread is filled; the next one is dashed and carries the contract's three
 * promotion locks. Not interactive: it's a picture of the record.
 */
export function Staircase({ limits, tier, frozen = false, locks }: StairProps) {
  const n = limits.length;
  const W = 248;
  const gap = 6;
  const colW = (W - gap * (n - 1)) / n;
  const base = 150; // baseline y
  const rise = 26;
  const first = 34;
  const H = base + 34;
  const here = tier ?? 0;
  const label =
    tier === null
      ? `Credit tiers from ${mecNumber(limits[0])} to ${mecNumber(limits[n - 1])} MEC. Everyone starts on tier 0.`
      : frozen
        ? `Tier ${tier} of ${n - 1}, frozen.`
        : `Tier ${tier} of ${n - 1}, limit ${mecNumber(limits[tier])} MEC.${tier < n - 1 && locks ? ` Next tier ${mecNumber(limits[tier + 1])} MEC: ${locks.filter((l) => l.state === "open").length} of 3 conditions met.` : ""}`;
  return (
    <svg class="stairs" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      <line x1="0" x2={W} y1={base + 0.5} y2={base + 0.5} class="stairs-base" />
      {limits.map((lim, i) => {
        const h = first + rise * i;
        const x = i * (colW + gap);
        const y = base - h;
        const isHere = tier !== null && i === here;
        const below = tier !== null && i < here;
        const isNext = tier !== null && !frozen && i === here + 1;
        const cls = isHere ? (frozen ? "t-frozen" : "t-here") : below ? "t-below" : isNext ? "t-next" : tier === null && i === 0 ? "t-start" : "t-above";
        return (
          <g class={cls}>
            <rect x={x + 0.5} y={y + 0.5} width={colW - 1} height={h} rx="2" class="tread-shape" />
            <text x={x + colW / 2} y={y - 6} text-anchor="middle" class="tread-limit">
              {mecNumber(lim)}
            </text>
            <text x={x + colW / 2} y={base + 18} text-anchor="middle" class="tread-tier">
              {isHere ? (frozen ? "frozen" : tier === null ? "start" : "you") : `tier ${i}`}
            </text>
            {isNext && locks && (
              <g>
                {locks.map((l, k) => (
                  <g transform={`translate(${x + colW / 2 - 8}, ${y + 8 + k * 21})`}>
                    <LockGlyph state={l.state} size={16} />
                  </g>
                ))}
              </g>
            )}
          </g>
        );
      })}
      <text x={W} y={H - 1} text-anchor="end" class="tread-unit">
        limits in MEC
      </text>
    </svg>
  );
}

/** Score beside the staircase. */
export function Ladder({ cfg, credit, state, compact = false }: { cfg: Config; credit: CreditResponse; state: LadderState; compact?: boolean }) {
  const st = standing(credit);
  return (
    <div class={`ladder ${compact ? "compact" : ""}`}>
      <div>
        <p class="label">Rillo score</p>
        <p class="score" aria-label={`Score ${credit.score.score}. Everyone starts at 500; the range is 300 to 850.`}>
          {credit.score.score}
        </p>
        <p class={`score-cap ${st.tone}`}>
          <strong>{st.word}</strong>
        </p>
        <p class="muted small">Starts at 500. Range 300 to 850.</p>
      </div>
      <Staircase limits={cfg.limit_ladder} tier={state.tier} frozen={state.frozen} locks={state.locks} />
    </div>
  );
}

export function Locks({ state }: { state: LadderState }) {
  if (!state.locks.length) return <p>{state.next}</p>;
  return (
    <div>
      <ul class="locks" aria-label="What the contract checks before moving you up">
        {state.locks.map((l) => (
          <li class={l.state}>
            <LockGlyph state={l.state} size={20} />
            <span>
              {l.label}
              <span class="note">
                <span class="sr-only">{l.state === "open" ? "Met. " : l.state === "closed" ? "Not yet. " : "Not started. "}</span>
                {l.note}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <p style={{ marginTop: 12 }}>{state.next}</p>
    </div>
  );
}
