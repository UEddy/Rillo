// What the keeper should do right now. Not AI: plain rules that mirror the
// contract's own conditions, so the keeper never asks for something the contract
// would refuse.
//
// AutoRepay (contract.rs exec_auto_repay): an active loan once
//   now + autorepay_window_secs >= due_at   (the contract refuses while now + window < due)
// and until due_at + grace_secs (0.4.5 refuses it after), with money in the owner's ME ID's
// repayment vault. It pays min(vault, owed).
// MarkDefault (contract.rs exec_mark_default): an active loan once
//   now > due_at + grace_secs.
// It spends the vault first: if that covers the loan it closes late ("instead_of default",
// lenders lose nothing), otherwise the rest is the default.
//
// Vault money is shared by all of an ME ID's loans, so it is allocated in due-date order
// within one pass.

import { secs } from "../lib/units.mjs";

/**
 * @param {object[]} loans  every loan (Loans query)
 * @param {Map<string, bigint>} vaults  vault balance by ME ID (Vault query)
 * @param {object} cfg  Config query
 * @param {number} now  chain time, seconds
 * @returns {{kind:"auto_repay"|"mark_default", loanId:number, did:string, why:string, pays?:bigint}[]}
 */
export function plan(loans, vaults, cfg, now) {
  const window = Number(cfg.autorepay_window_secs);
  const grace = Number(cfg.grace_secs);
  const left = new Map([...vaults].map(([k, v]) => [k, BigInt(v)]));
  const actions = [];
  const active = loans.filter((l) => l.status === "active").sort((a, b) => secs(a.due_at) - secs(b.due_at) || a.id - b.id);
  for (const l of active) {
    const due = secs(l.due_at);
    const owed = BigInt(l.principal) + BigInt(l.fee) - BigInt(l.repaid);
    if (owed <= 0n) continue;
    const vault = left.get(l.did) ?? 0n;
    const inWindow = now + window >= due;
    const pastGrace = now > due + grace;
    if (pastGrace) {
      const pays = vault < owed ? vault : owed;
      left.set(l.did, vault - pays);
      const why = pays === owed ? `past due + grace by ${now - due - grace} s; the vault covers it, so it closes late`
        : pays > 0n ? `past due + grace by ${now - due - grace} s; the vault pays part, the rest is a default`
        : `past due + grace by ${now - due - grace} s, vault empty`;
      actions.push({ kind: "mark_default", loanId: l.id, did: l.did, repaid: String(l.repaid), owed, pays, why });
    } else if (inWindow && vault > 0n) {
      const pays = vault < owed ? vault : owed;
      left.set(l.did, vault - pays);
      actions.push({
        kind: "auto_repay",
        loanId: l.id,
        did: l.did,
        repaid: String(l.repaid),
        pays,
        owed,
        why: now <= due ? `due in ${due - now} s, vault holds enough for ${pays === owed ? "all of it" : "part of it"}` : `past due by ${now - due} s, inside grace; vault can still settle ${pays === owed ? "it" : "part of it"}`,
      });
    }
  }
  return actions;
}

/**
 * The idempotency key for an action. AutoRepay can legitimately run twice on one
 * loan (a partial payment, then a refilled vault), so its key includes how much the
 * loan had repaid when the action was planned; MarkDefault can only ever happen once.
 */
export const actionKey = (contract, a) => (a.kind === "auto_repay" ? `${contract}:auto_repay:${a.loanId}:${a.repaid}` : `${contract}:mark_default:${a.loanId}`);
