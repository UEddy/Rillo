// The underwriter's hard rules. They decide; the model only explains (reason.mjs).
//
// Pure functions of on-chain data: the contract's config, one ME ID's credit
// record (Credit), its loans (LoansByDid), its agent lines (AgentLinesByDid), the
// chain time, and the last SetCap recorded for that ME ID (tx search). No model,
// no network, no clock of its own, so every rule has a unit test.
//
// What the agent may do, by construction:
// - LOWER a cap: only to a value below the borrower's current effective limit
//   (the contract's credit_limit: the ladder limit, or the cap if lower). It never
//   proposes a cap at or above that, so it can never raise anyone's credit.
// - CLEAR a cap: only one this underwriter set itself (the last set_cap event for
//   that ME ID names it in `by`), once it has held for a full loan term and no rule
//   fires at that pass. Rules are judged on the record as it is then, not replayed
//   for the moments in between (passes are separate). A cap the admin set is left alone. While any rule fires (an overdue loan
//   included) nothing is cleared.
//
// The rules: 1. late repayments (a loan repaid after a default counts as late);
// 2. a burst of loans; 3. an agent line near its cap with rising borrowing;
// 4. a loan past due and unpaid now.
// The contract enforces its own ceiling on top (SetCap can never lift a limit
// above the ladder; contract.rs exec_set_cap, score.rs credit_limit).

import { secs } from "../lib/units.mjs";

/** Rule settings, scaled to the contract's own loan term so the demo copy (600 s) and the real one (14 days) behave alike. */
export function settingsFor(cfg) {
  const term = Number(cfg.loan_term_secs);
  return {
    // repeated late repayments
    lateRepayments: 2, // this many late repayments...
    lateLookback: 5, // ...among the last 5 repaid loans...
    lateCapBps: 5000, // ...cap the limit at half the ladder limit
    // many loans opened in a short window
    burstLoans: 3, // this many loans opened...
    burstWindowSecs: term, // ...within one loan term...
    burstCapBps: 5000, // ...cap at half the ladder limit
    // an agent line close to its cap, with borrowing rising
    lineUsedBps: 8000, // line outstanding at 80% or more of its cap...
    lineWindowSecs: term, // ...and within one loan term at least two agent loans, the latest larger than the one before
    lineCapBps: 7500, // ...cap at three quarters of the ladder limit
    // a cap this underwriter set is cleared once it has held a full term and no rule fires now
    clearAfterSecs: term,
  };
}

/** Caps are rounded down to a hundredth of the display unit (0.01 MEC, 0.01 USDT), never below one such step. */
export function capStep(denom) {
  return denom === "umec" ? 1_000_000n : denom === "uusdt" ? 10_000n : 1n;
}

const bps = (v, b) => (BigInt(v) * BigInt(b)) / 10_000n;

/** The ladder limit for a tier (score.rs credit_limit, before the cap). */
export function ladderLimit(cfg, tier) {
  const l = cfg.limit_ladder;
  return BigInt(l[Math.min(Number(tier), l.length - 1)]);
}

/** The lowest score each tier needs (score.rs TIER_MIN_SCORE): tier 1 300, tier 2 and up 400. */
export const TIER_MIN_SCORE = [0, 300, 400];
/** score.rs effective_tier: the tier held down to what the score allows (0.4.3); the limit is read from it. */
export function effectiveTier(tier, score) {
  let t = Number(tier);
  while (t > 0 && Number(score) < TIER_MIN_SCORE[Math.min(t, TIER_MIN_SCORE.length - 1)]) t--;
  return t;
}

/**
 * Evaluate one ME ID.
 * @param {object} x
 * @param {object} x.cfg      Config query
 * @param {object} x.credit   Credit query (CreditResponse)
 * @param {object[]} x.loans  LoansByDid
 * @param {object[]} x.lines  AgentLinesByDid
 * @param {number} x.now      chain time, seconds
 * @param {string} x.me       this underwriter's address
 * @param {{by:string, at:number, cap:string}|null} x.lastSetCap  the newest set_cap event for this ME ID
 * @returns {{action:"lower"|"clear"|"none", did:string, cap?:string|null, current:string, ladder:string, triggers:object[], why:string}}
 */
export function evaluate({ cfg, credit, loans, lines, now, me, lastSetCap }) {
  const S = settingsFor(cfg);
  const rec = credit.record;
  const did = credit.did;
  const current = BigInt(credit.limit);
  // the ladder limit the record can use: the tier held down by the score (0.4.3), so a record whose score holds it
  // at a lower rung is judged against that rung's limit, not the one its tier names (judge 14)
  const ladder = ladderLimit(cfg, effectiveTier(rec.tier, credit.score?.score ?? 850));
  const base = { did, current: current.toString(), ladder: ladder.toString(), triggers: [] };

  if (credit.frozen) return { ...base, action: "none", why: "frozen: an unpaid default already holds the limit at 0" };

  const triggers = [];

  // 1. repeated late repayments, among the most recent repaid loans (so a borrower who
  //    then repays on time grows out of it; the record's lifetime count never drops).
  //    A loan repaid after a default ("recovered") always counts as late.
  const repaid = loans
    .filter((l) => (l.status === "repaid" || l.status === "recovered") && l.closed_at)
    .sort((a, b) => secs(b.closed_at) - secs(a.closed_at) || b.id - a.id)
    .slice(0, S.lateLookback);
  const late = repaid.filter((l) => l.status === "recovered" || secs(l.closed_at) > secs(l.due_at)).length;
  if (late >= S.lateRepayments) {
    triggers.push({ rule: "late_repayments", late, closed: repaid.length, target: bps(ladder, S.lateCapBps) });
  }

  // 2. many loans opened in a short window
  const recent = loans.filter((l) => now - secs(l.opened_at) <= S.burstWindowSecs);
  if (recent.length >= S.burstLoans) {
    triggers.push({ rule: "loan_burst", opened: recent.length, windowSecs: S.burstWindowSecs, target: bps(ladder, S.burstCapBps) });
  }

  // 3. an agent line close to its cap, with borrowing rising
  for (const line of lines) {
    if (line.revoked) continue;
    if (line.expires_at && secs(line.expires_at) <= now) continue;
    const cap = BigInt(line.cap);
    if (cap === 0n) continue;
    const out = BigInt(line.outstanding);
    const usedBps = Number((out * 10_000n) / cap);
    if (usedBps < S.lineUsedBps) continue;
    const agentLoans = loans
      .filter((l) => l.agent === line.agent && now - secs(l.opened_at) <= S.lineWindowSecs)
      .sort((a, b) => secs(a.opened_at) - secs(b.opened_at) || a.id - b.id);
    if (agentLoans.length < 2) continue;
    const last = BigInt(agentLoans[agentLoans.length - 1].principal);
    const prev = BigInt(agentLoans[agentLoans.length - 2].principal);
    if (last <= prev) continue;
    triggers.push({
      rule: "agent_line_strain",
      agent: line.agent,
      outstanding: out,
      lineCap: cap,
      usedPct: Math.floor(usedBps / 100),
      agentLoans: agentLoans.length,
      windowSecs: S.lineWindowSecs,
      last,
      prev,
      target: bps(ladder, S.lineCapBps),
    });
  }

  // 4. a loan in arrears now: past due and not repaid. It holds the cap down for as long as it
  //    lasts, so a cap is never cleared while the ME ID owes overdue money (judge 9: a cap was
  //    cleared while two loans were overdue).
  const overdue = loans.filter((l) => l.status === "active" && secs(l.due_at) < now);
  if (overdue.length) {
    triggers.push({ rule: "overdue_loan", overdue: overdue.length, target: bps(ladder, S.lateCapBps) });
  }

  if (triggers.length) {
    const step = capStep(cfg.denom);
    let target = triggers.reduce((m, t) => (t.target < m ? t.target : m), triggers[0].target);
    target = (target / step) * step;
    if (target < step) target = step;
    if (target >= current) {
      return { ...base, action: "none", triggers, why: "a rule fired, but the limit is already at or below what it would set (and nothing is cleared while a rule fires)" };
    }
    return { ...base, action: "lower", cap: target.toString(), triggers, why: triggers.map((t) => t.rule).join(", ") };
  }

  // no rule fired: a cap this underwriter set may be cleared after a quiet term
  if (rec.cap != null) {
    if (!lastSetCap) return { ...base, action: "none", why: "capped, but no set_cap record found: it is not cleared without knowing who set it" };
    if (lastSetCap.by !== me) return { ...base, action: "none", why: `capped by ${lastSetCap.by}, not this underwriter: left alone` };
    if (lastSetCap.cap === "none") return { ...base, action: "none", why: "the last set_cap cleared it; the record still shows a cap" };
    const quiet = now - lastSetCap.at;
    if (quiet < S.clearAfterSecs) return { ...base, action: "none", why: `capped by this underwriter ${quiet} s ago; clears once it has held ${S.clearAfterSecs} s and no rule fires then` };
    return { ...base, action: "clear", cap: null, capNow: rec.cap, quietSecs: quiet, clearAfterSecs: S.clearAfterSecs, triggers, why: "the cap has held a full loan term and no rule fires now" };
  }

  return { ...base, action: "none", why: "no rule fired" };
}

/** The newest set_cap for an ME ID from tx-search results: { by, cap, at } or null. */
export function lastSetCapFrom(txResponses, contract, did) {
  for (const tx of txResponses) {
    for (const e of tx.events ?? []) {
      if (e.type !== "wasm") continue;
      const a = Object.fromEntries((e.attributes ?? []).map((x) => [x.key, x.value]));
      if (a._contract_address === contract && a.action === "rillo/set_cap" && a.did === did) {
        return { by: a.by, cap: a.cap, at: Math.floor(new Date(tx.timestamp).getTime() / 1000), hash: tx.txhash, reason: a.reason };
      }
    }
  }
  return null;
}
