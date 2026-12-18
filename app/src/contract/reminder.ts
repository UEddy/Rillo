// The in-app reminder: the one thing about this ME ID's loans that needs doing first. ME Pass has no
// notification capability for mini-apps (JSBridge guide, 2026-05-10), so Rillo says it on screen, whenever
// the person opens the app. Pure: no formatting, no fetching; npm run test:reminder.
import type { Loan } from "./types";

export type ReminderKind =
  /** A loan marked defaulted still owes money: every wallet of the ME ID is frozen until it is repaid. */
  | "frozen"
  /** Past due + grace and not marked yet: no new loans, and repaying now books a default. */
  | "past_grace"
  /** Past due, still inside grace: repaying now is late (one tier), not a default. */
  | "late"
  /** Due within the reminder window. */
  | "due_soon";

export interface Reminder {
  kind: ReminderKind;
  /** The most urgent loan of that kind. */
  loan: Loan;
  /** What that loan still owes, in base units: principal + fee - repaid. */
  owed: bigint;
  dueMs: number;
  /** When grace ends for that loan (due + grace). */
  graceEndsMs: number;
  /** How many other loans are in the same state. */
  more: number;
}

const ns = (t: string) => Number(BigInt(t) / 1_000_000n);
export const owedOn = (l: Loan) => {
  const o = BigInt(l.principal) + BigInt(l.fee) - BigInt(l.repaid);
  return o > 0n ? o : 0n;
};

/** How early "due soon" starts: a day before, or half the term when the term is shorter (the demo's 10 minutes). */
export const soonWindowSecs = (loanTermSecs: number) => Math.min(86_400, Math.floor(loanTermSecs / 2));

const ORDER: ReminderKind[] = ["frozen", "past_grace", "late", "due_soon"];

export function reminder(loans: Loan[], cfg: { grace_secs: number; loan_term_secs: number }, nowMs: number): Reminder | null {
  const soonMs = soonWindowSecs(cfg.loan_term_secs) * 1000;
  const graceMs = cfg.grace_secs * 1000;
  const found = new Map<ReminderKind, Loan[]>();
  for (const l of loans) {
    // a written-off default still freezes the ME ID (write-off leaves unresolved_defaults alone)
    if (owedOn(l) === 0n) continue;
    const due = ns(l.due_at);
    let kind: ReminderKind | null = null;
    if (l.status === "defaulted") kind = "frozen";
    else if (l.status !== "active") continue;
    else if (nowMs > due + graceMs) kind = "past_grace";
    else if (nowMs > due) kind = "late";
    else if (due - nowMs <= soonMs) kind = "due_soon";
    if (kind) found.set(kind, [...(found.get(kind) ?? []), l]);
  }
  for (const kind of ORDER) {
    const list = found.get(kind);
    if (!list) continue;
    // the earliest due first: it has waited longest, or has the least time left
    const loan = [...list].sort((a, b) => ns(a.due_at) - ns(b.due_at))[0];
    const dueMs = ns(loan.due_at);
    return { kind, loan, owed: owedOn(loan), dueMs, graceEndsMs: dueMs + graceMs, more: list.length - 1 };
  }
  return null;
}
