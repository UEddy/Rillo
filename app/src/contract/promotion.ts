// The four conditions the contract checks before raising a tier
// (promotion_check in contracts/rillo-credit/src/contract.rs), evaluated
// against what the chain says right now.

import type { Config, CreditResponse, Loan } from "./types";
import { tsToMs, duration, when } from "../lib/format";

export type LockState = "open" | "closed" | "unknown";
export interface Lock {
  key: "utilization" | "age" | "cooldown" | "score";
  state: LockState;
  label: string;
  /** Why it's open or what's missing, in plain words. */
  note: string;
}

export interface LadderState {
  tier: number;
  top: number;
  frozen: boolean;
  locks: Lock[];
  /** Plain one-line summary of what moves the tier next. */
  next: string;
}

/** The lowest score each tier lends at (score.rs TIER_MIN_SCORE, contract 0.4.3): tier 1 300, tier 2 and up 400. */
export const TIER_MIN_SCORE = [0, 300, 400];

/** The tier the limit is read from: the record's tier, held down to what the score allows. */
export function effectiveTier(tier: number, score: number): number {
  let t = tier;
  while (t > 0 && score < TIER_MIN_SCORE[Math.min(t, TIER_MIN_SCORE.length - 1)]) t--;
  return t;
}

/** The score the next tier needs, and roughly how many qualifying on-time repayments (+25 each) reach it. */
export function scoreForNext(tier: number, score: number, raw = score): { need: number; repayments: number } {
  const need = TIER_MIN_SCORE[Math.min(tier + 1, TIER_MIN_SCORE.length - 1)];
  // counted from the unclamped total: a record shown at the 300 floor may sit below it
  return { need, repayments: Math.max(0, Math.ceil((need - Math.min(score, raw)) / 25)) };
}

/** score.rs compute(): the total before it is clamped to 300-850. */
export function rawScore(s: { base: number; on_time_bonus: number; commitment_bonus: number; late_penalty: number; default_penalty: number; unresolved_penalty: number }): number {
  return s.base + s.on_time_bonus + s.commitment_bonus - s.late_penalty - s.default_penalty - s.unresolved_penalty;
}

/** The score right after one more qualifying on-time repayment (+25 while the bonus is under its 300 cap). */
export function scoreAfterQualifying(s: Parameters<typeof rawScore>[0]): number {
  const bonus = s.on_time_bonus < 300 ? Math.min(25, 300 - s.on_time_bonus) : 0;
  return Math.min(850, Math.max(300, rawScore(s) + bonus));
}

/** The newest active loan past due + grace (MarkDefault could be sent now), if any. */
export function pastGraceLoan(cfg: Config, loans: Loan[], nowMs: number): Loan | undefined {
  return loans
    .filter((l) => l.status === "active" && nowMs > tsToMs(l.due_at) + cfg.grace_secs * 1000)
    .sort((a, b) => b.id - a.id)[0];
}

export function ladderState(cfg: Config, credit: CreditResponse, activeLoans: Loan[], nowMs: number): LadderState {
  const tier = credit.record.tier;
  const top = cfg.limit_ladder.length - 1;
  const frozen = credit.frozen;
  const ageS = cfg.min_promotion_age_secs;
  const utilPct = cfg.min_utilization_bps / 100;

  if (frozen) {
    return {
      tier,
      top,
      frozen,
      locks: [],
      next: "Frozen until the defaulted loan is repaid. Repaying unfreezes it at tier 0.",
    };
  }
  const late = pastGraceLoan(cfg, activeLoans, nowMs);
  if (late) {
    return {
      tier,
      top,
      frozen,
      locks: [],
      next: `Loan #${late.id} is past due and grace. Until it's repaid, no wallet or agent of this ME ID can borrow and the tier can't rise.`,
    };
  }
  if (tier >= top) {
    return { tier, top, frozen, locks: [], next: "You're at the top. On-time repayments still raise the score." };
  }
  // 0.4.4: a step up must be one the score can use (promotion_check "score")
  const score = credit.score.score;
  const raw = rawScore(credit.score);
  const { need, repayments } = scoreForNext(tier, score, raw);
  const held = effectiveTier(tier, score) < tier;
  if (held || effectiveTier(tier + 1, scoreAfterQualifying(credit.score)) <= tier) {
    const n = repayments === 1 ? "one qualifying on-time repayment" : `about ${repayments} qualifying on-time repayments`;
    return {
      tier,
      top,
      frozen,
      locks: [{ key: "score", state: "closed", label: `A score of ${need} for the next tier`, note: `${score} now` }],
      next: held
        ? `The score (${score}) holds this record at tier ${effectiveTier(tier, score)}'s limit. ${raw < score ? `Under the ${score} floor it is ${raw}, so reaching` : "Reaching"} ${need} takes ${n}, each at ${utilPct}% of the limit or more.${effectiveTier(tier, need) === tier ? ` At ${need}, the tier-${tier} limit it already earned opens.` : ""}`
        : `The tier can't rise until the score reaches ${need} (${score} now): ${n}, each at ${utilPct}% of the limit or more.`,
    };
  }

  const coolUntil = credit.next_promotion_after ? tsToMs(credit.next_promotion_after) : 0;
  const cooldown: Lock =
    coolUntil > nowMs
      ? { key: "cooldown", state: "closed", label: `${duration(cfg.promotion_cooldown_secs)} since the last step up`, note: `${duration((coolUntil - nowMs) / 1000)} to go` }
      : {
          key: "cooldown",
          state: "open",
          label: `${duration(cfg.promotion_cooldown_secs)} since the last step up`,
          note: credit.next_promotion_after ? "Done" : "Nothing to wait for",
        };

  // The best candidate: an active loan that could promote when repaid on time.
  const candidate = [...activeLoans]
    .filter((l) => l.status === "active")
    .sort((a, b) => Number(BigInt(b.principal) * 10_000n / BigInt(b.limit_at_open || "1") - BigInt(a.principal) * 10_000n / BigInt(a.limit_at_open || "1")))[0];

  if (!candidate) {
    return {
      tier,
      top,
      frozen,
      locks: [
        { key: "utilization", state: "unknown", label: `Borrow ${utilPct}% of the limit or more`, note: "No loan open" },
        { key: "age", state: "unknown", label: `Keep it ${duration(ageS)} or more`, note: "Starts when you borrow" },
        cooldown,
      ],
      next: `Borrow ${utilPct}% of your limit or more, keep it ${duration(ageS)}, repay on time.`,
    };
  }

  const used = BigInt(candidate.principal) * 10_000n >= BigInt(candidate.limit_at_open) * BigInt(cfg.min_utilization_bps);
  const heldMs = nowMs - tsToMs(candidate.opened_at);
  const agedAt = tsToMs(candidate.opened_at) + ageS * 1000;
  const due = tsToMs(candidate.due_at);
  const locks: Lock[] = [
    used
      ? { key: "utilization", state: "open", label: `Borrow ${utilPct}% of the limit or more`, note: `Loan #${candidate.id} qualifies` }
      : { key: "utilization", state: "closed", label: `Borrow ${utilPct}% of the limit or more`, note: `Loan #${candidate.id} is too small to count` },
    heldMs >= ageS * 1000
      ? { key: "age", state: "open", label: `Keep it ${duration(ageS)} or more`, note: `Held ${duration(heldMs / 1000)}` }
      : { key: "age", state: "closed", label: `Keep it ${duration(ageS)} or more`, note: `${duration((agedAt - nowMs) / 1000)} to go` },
    cooldown,
  ];
  const readyAt = Math.max(agedAt, coolUntil);
  const next = !used
    ? `Loan #${candidate.id} won't move the tier: it used less than ${utilPct}% of the limit. Repaying it on time still raises the score.`
    : readyAt > due
      ? `Loan #${candidate.id} is due before both rules are met, so repaying it won't move the tier. It still raises the score.`
      : readyAt <= nowMs
        ? `Repay loan #${candidate.id} by ${when(due)} to move up a tier.`
        : `Repay loan #${candidate.id} between ${when(readyAt)} and ${when(due)} to move up a tier.`;
  return { tier, top, frozen, locks, next };
}

/** The contract's promotion attribute, in the user's words. */
export const PROMOTION_WORDS: Record<string, string> = {
  promoted: "Moved up a tier.",
  too_young: "Repaid on time, but too soon after borrowing to count toward a promotion.",
  cooldown: "Repaid on time, but the last promotion was too recent.",
  low_utilization: "Repaid on time, but the loan was under half the limit: too small to count for the score or a promotion.",
  frozen: "Repaid on time, but a defaulted loan is still unpaid: no promotion until it is.",
  overdue: "Repaid on time, but another loan of this ME ID is past due and grace: no promotion until it's repaid.",
  top_tier: "Repaid on time. Already at the top tier.",
  score: "Repaid on time. No promotion until the score is high enough to use the next tier.",
  none: "No promotion: the payment was late (the tier drops one), partial, or settled a defaulted loan.",
  default_booked: "Repaid after the grace period, so the contract booked it as a default: one more default, which stays on the record, and the tier back to 0. Nothing is owed, so nothing is frozen.",
};
