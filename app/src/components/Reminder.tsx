import type { ComponentChildren } from "preact";
import type { Config, Loan } from "../contract/types";
import { reminder, type ReminderKind } from "../contract/reminder";
import { duration, mecNumber, relative, when } from "../lib/format";
import { Notice } from "./ui";

const TONE: Record<ReminderKind, "bad" | "warn" | undefined> = { frozen: "bad", past_grace: "bad", late: "warn", due_soon: undefined };
const SAME: Record<ReminderKind, string> = {
  frozen: "defaulted and unpaid",
  past_grace: "past its grace period",
  late: "late",
  due_soon: "due soon",
};

/**
 * The owner's reminder, shown when they open Rillo (ME Pass gives mini-apps no notifications). It names the one
 * loan to deal with first and the way out, never more than the owner's own record says.
 */
export function LoanReminder({ loans, cfg, now, action }: { loans: Loan[]; cfg: Config; now: number; action?: ComponentChildren }) {
  const r = reminder(loans, cfg, now);
  if (!r) return null;
  const id = r.loan.id;
  const owed = `${mecNumber(r.owed)} MEC`;
  const title =
    r.kind === "frozen"
      ? `This ME ID is frozen until loan #${id} is repaid.`
      : r.kind === "past_grace"
        ? `Loan #${id} is past its grace period.`
        : r.kind === "late"
          ? `Loan #${id} is late.`
          : `Loan #${id} is due ${relative(r.dueMs, now)}.`;
  const body =
    r.kind === "frozen"
      ? `It still owes ${owed}. Repaying it lifts the freeze on every wallet of this ME ID and on its agents' lines; the default stays on the record.`
      : r.kind === "past_grace"
        ? `It owes ${owed}, and this ME ID can't borrow until it's repaid. Repaying now books a default; if the keeper marks it first, the ME ID is also frozen until it's repaid.`
        : r.kind === "late"
          ? `Repay the ${owed} within ${duration((r.graceEndsMs - now) / 1000)} (by ${when(r.graceEndsMs)}) and it counts as late, which costs one tier. After that it becomes a default.`
          : `Repay the ${owed} by ${when(r.dueMs)} to keep it on time.`;
  return (
    <div class="reminder" style={{ marginTop: 16 }}>
      <Notice tone={TONE[r.kind]} title={title}>
        <p>
          {body}
          {r.more > 0 && ` ${r.more === 1 ? "One more loan is" : `${r.more} more loans are`} also ${SAME[r.kind]}.`}
        </p>
        {action}
      </Notice>
    </div>
  );
}
