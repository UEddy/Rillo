// The three conditions the contract checks before raising a tier
// (promotion_check in contracts/rillo-credit/src/contract.rs), evaluated
// against what the chain says right now.

import type { Config, CreditResponse, Loan } from "./types";
import { tsToMs, duration, when } from "../lib/format";

export type LockState = "open" | "closed" | "unknown";
export interface Lock {
  key: "utilization" | "age" | "cooldown";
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
      next: "Credit is frozen until the defaulted loan is repaid. Repaying it unfreezes this ME ID at tier 0.",
    };
  }
  if (tier >= top) {
    return { tier, top, frozen, locks: [], next: "This is the top tier. On-time repayments still raise the score." };
  }

  const coolUntil = credit.next_promotion_after ? tsToMs(credit.next_promotion_after) : 0;
  const cooldown: Lock =
    coolUntil > nowMs
      ? { key: "cooldown", state: "closed", label: `Wait ${duration(cfg.promotion_cooldown_secs)} after your last promotion`, note: `${duration((coolUntil - nowMs) / 1000)} to go` }
      : {
          key: "cooldown",
          state: "open",
          label: `Wait ${duration(cfg.promotion_cooldown_secs)} after your last promotion`,
          note: credit.next_promotion_after ? "Done" : "No promotion yet, so nothing to wait for",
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
        { key: "utilization", state: "unknown", label: `Borrow at least ${utilPct}% of the limit`, note: "No loan open right now" },
        { key: "age", state: "unknown", label: `Hold it at least ${duration(ageS)}`, note: "Starts when you borrow" },
        cooldown,
      ],
      next: `To move up, borrow at least ${utilPct}% of your limit, keep it at least ${duration(ageS)}, and repay it on time.`,
    };
  }

  const used = BigInt(candidate.principal) * 10_000n >= BigInt(candidate.limit_at_open) * BigInt(cfg.min_utilization_bps);
  const heldMs = nowMs - tsToMs(candidate.opened_at);
  const agedAt = tsToMs(candidate.opened_at) + ageS * 1000;
  const due = tsToMs(candidate.due_at);
  const locks: Lock[] = [
    used
      ? { key: "utilization", state: "open", label: `Borrow at least ${utilPct}% of the limit`, note: `Loan #${candidate.id} qualifies` }
      : { key: "utilization", state: "closed", label: `Borrow at least ${utilPct}% of the limit`, note: `Loan #${candidate.id} is too small to count` },
    heldMs >= ageS * 1000
      ? { key: "age", state: "open", label: `Hold it at least ${duration(ageS)}`, note: `Held ${duration(heldMs / 1000)}` }
      : { key: "age", state: "closed", label: `Hold it at least ${duration(ageS)}`, note: `${duration((agedAt - nowMs) / 1000)} to go` },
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
  low_utilization: "Repaid on time, but the loan was too small to count toward a promotion.",
  top_tier: "Repaid on time. Already at the top tier.",
  none: "No change to the tier: the payment was late, partial, or settled a defaulted loan.",
};
