import { TERMS } from "../contract/terms";
import { LockGlyph } from "./Ladder";

/**
 * The score screen, as a new ME ID sees it after its first loan is repaid on time:
 * the same person the hero shows stepping up. Every figure follows from the
 * contract's rules (score.rs: start 500, +25 on time; the tier-1 limit; the three
 * promotion conditions with their real values), so nothing here is invented.
 */
export function ScoreCard() {
  const [, l1, l2] = TERMS.limits;
  const minLoan = (l1 * TERMS.minUsePct) / 100;
  return (
    <div class="card scorecard" data-ui role="group" aria-label="Rillo's score screen, for a new ME ID after one on-time repayment">
      <div class="sc-top">
        <span class="label">Rillo score, 300 to 850</span>
        <span class="label">Tier 1</span>
      </div>
      <div class="sc-main">
        <div>
          <p class="sc-score num">525</p>
          <p class="standing">Good record</p>
        </div>
        <dl class="sc-figs">
          <div>
            <dt>Limit</dt>
            <dd class="num">
              {l1} {TERMS.asset}
            </dd>
          </div>
          <div>
            <dt>Can borrow</dt>
            <dd class="num">
              {l1} {TERMS.asset}
            </dd>
          </div>
        </dl>
      </div>
      <p class="sc-next">
        Next tier: {l2} {TERMS.asset}
      </p>
      <ul class="locks">
        <li class="unknown">
          <LockGlyph state="unknown" size={20} />
          <span>
            Borrow {minLoan} {TERMS.asset} or more
          </span>
          <span class="note">{TERMS.minUsePct}% of the limit</span>
        </li>
        <li class="unknown">
          <LockGlyph state="unknown" size={20} />
          <span>Keep it {TERMS.holdDays} days, repay on time</span>
          <span class="note">due in {TERMS.termDays} days</span>
        </li>
        <li class="closed">
          <LockGlyph state="closed" size={20} />
          <span>{TERMS.cooldownDays} days since the last step up</span>
          <span class="note">just stepped up</span>
        </li>
      </ul>
      {/* how the score adds up: shown on a phone, where this section has the room */}
      <ul class="rows sc-adds">
        <li>
          <span class="k">Start</span>
          <span class="v">500</span>
        </li>
        <li>
          <span class="k">1 on time</span>
          <span class="v">+25</span>
        </li>
      </ul>
    </div>
  );
}
