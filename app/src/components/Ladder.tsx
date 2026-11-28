import type { Config, CreditResponse } from "../contract/types";
import type { LadderState } from "../contract/promotion";
import { mecNumber } from "../lib/format";
import { ICheck, IDash, ILock } from "./icons";

const STANDING = (c: CreditResponse) => {
  if (c.frozen) return { word: "Frozen", tone: "bad" };
  if (c.score.score >= 650) return { word: "Strong standing", tone: "good" };
  if (c.score.score >= 500) return { word: "Good standing", tone: "good" };
  return { word: "Rebuilding", tone: "warn" };
};

/**
 * The credit ladder: the score beside four treads, the user's tread filled,
 * the next one dashed with the contract's three promotion locks below.
 */
export function Ladder({ cfg, credit, state }: { cfg: Config; credit: CreditResponse; state: LadderState }) {
  const st = STANDING(credit);
  const tiers = cfg.limit_ladder;
  return (
    <div>
      <div class="ladder">
        <div>
          <p class="label">Rillo score</p>
          <p class="score" aria-label={`Score ${credit.score.score} out of 850`}>
            {credit.score.score}
          </p>
          <p class={`score-cap ${st.tone}`}>
            <strong>{st.word}</strong>
          </p>
          <p class="muted small">on a scale of 300 to 850</p>
        </div>
        <ol class="treads" aria-label={`Credit tiers. You are on tier ${state.tier} of ${state.top}.`}>
          {tiers.map((limit, i) => {
            const here = i === state.tier;
            const cls = here ? (state.frozen ? "frozen" : "here") : i < state.tier ? "below" : i === state.tier + 1 && !state.frozen ? "next" : "";
            return (
              <li class={`tread ${cls}`} aria-current={here ? "step" : undefined}>
                <span class="t">Tier {i}</span>
                <span class="num">
                  {state.frozen && here ? "0" : mecNumber(limit)} MEC
                  {here && <span class="sr-only"> (you are here{state.frozen ? ", frozen" : ""})</span>}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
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
            {l.state === "open" ? <ICheck title="Met" /> : l.state === "closed" ? <ILock title="Not yet" /> : <IDash title="Not started" />}
            <span>
              {l.label}
              <span class="note">{l.note}</span>
            </span>
          </li>
        ))}
      </ul>
      <p style={{ marginTop: 12 }}>{state.next}</p>
    </div>
  );
}
