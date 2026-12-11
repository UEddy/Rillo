// The agent line, worked out before anything reaches the chain. Pure functions
// of on-chain data, so every refusal has a unit test.
//
// How much an agent can borrow right now is the smallest of (contract.rs exec_agent_borrow + open_loan):
// - the line's room:      cap - outstanding                      (line.outstanding counts principal)
// - the owner's room:     largest x with x + fee(x) <= the owner's available credit (the fee counts against the limit)
// - the pool's idle cash: pool.idle
// - this session's room:  the MCP server's own optional spend cap, minus what this connection (one client, one server process) already borrowed
// and it is zero if anything blocks the line: revoked, expired, owner frozen, owner's ME ID no longer
// verified at the contract's level, too many active loans, contract paused, pool closed to new loans.

import { feeOf, secs } from "../lib/units.mjs";

/** Largest principal x with x + ceil(x*feeBps/10000) <= room (the contract's fee rounds up). */
export function maxPrincipal(room, feeBps) {
  const A = BigInt(room);
  if (A <= 0n) return 0n;
  let x = (A * 10_000n) / (10_000n + BigInt(feeBps));
  while (x + 1n + feeOf(x + 1n, feeBps) <= A) x += 1n;
  while (x > 0n && x + feeOf(x, feeBps) > A) x -= 1n;
  return x;
}

/**
 * @returns {{ ok: boolean, available: bigint, parts: object, blockers: string[], expiresIn: number|null }}
 */
export function lineStatus({ line, credit, cfg, pool, ownerId, now, sessionCap = null, sessionSpent = 0n }) {
  const blockers = [];
  if (!line) return { ok: false, available: 0n, parts: {}, blockers: ["this address has no Rillo agent line"], expiresIn: null };
  const expiresIn = line.expires_at ? secs(line.expires_at) - now : null;
  if (line.revoked) blockers.push("the owner revoked this line");
  if (expiresIn !== null && expiresIn <= 0) blockers.push("this line has expired");
  if (cfg.paused) blockers.push("the contract is paused for new loans");
  if (!pool.new_loans_open) blockers.push("the pool is closed to new loans (first-loss below its minimum)");
  if (credit.frozen) blockers.push("the owner's ME ID is frozen by an unpaid default");
  // 0.4.3: nothing available although the limit isn't used up means a loan is past due and grace
  else if (BigInt(credit.available) === 0n && BigInt(credit.limit) > BigInt(credit.record.outstanding))
    blockers.push("a loan of the owner's ME ID is past due and grace: nothing can be borrowed until it's repaid");
  if (!ownerId) blockers.push("the owner's address no longer resolves to an ME ID");
  else if (ownerId.did !== line.did) blockers.push("the owner's address now holds a different ME ID");
  else if (!ownerId.active || ownerId.level < cfg.min_kyc_level) blockers.push(`the owner's ME ID is not active at level ${cfg.min_kyc_level} or higher`);
  if (credit.record.active_loans >= cfg.max_active_loans) blockers.push(`the owner already has ${credit.record.active_loans} active loans, the most the contract allows`);

  const lineRoom = BigInt(line.cap) > BigInt(line.outstanding) ? BigInt(line.cap) - BigInt(line.outstanding) : 0n;
  const ownerRoom = maxPrincipal(credit.available, cfg.fee_bps);
  const poolIdle = BigInt(pool.pool.idle);
  const sessionRoom = sessionCap === null ? null : sessionCap > sessionSpent ? sessionCap - sessionSpent : 0n;
  const candidates = [lineRoom, ownerRoom, poolIdle, ...(sessionRoom === null ? [] : [sessionRoom])];
  let available = candidates.reduce((m, v) => (v < m ? v : m));
  if (blockers.length) available = 0n;
  return { ok: blockers.length === 0, available, parts: { lineRoom, ownerRoom, poolIdle, sessionRoom }, blockers, expiresIn };
}

/** Why a borrow of `amount` (base units) must not be sent, or null. Checked before any simulation. */
export function refuseBorrow(amount, status) {
  if (amount <= 0n) return "the amount must be more than zero";
  if (status.blockers.length) return status.blockers[0];
  const p = status.parts;
  if (amount > status.available) {
    const which =
      p.sessionRoom !== null && p.sessionRoom === status.available
        ? "this connection's spend cap"
        : status.available === p.lineRoom
          ? "the line's cap"
          : status.available === p.ownerRoom
            ? "the owner's available credit (fee included)"
            : "the pool's idle cash";
    return { over: true, which };
  }
  return null;
}

/** Why a repayment must not be sent, or null. The agent repays only loans it took on this line. */
export function refuseRepay(loan, agent, amount) {
  if (!loan) return "no loan with that id";
  if (loan.agent !== agent) return "that loan was not taken by this agent; it can only repay its own loans";
  if (loan.status !== "active" && loan.status !== "defaulted") return `that loan is already ${loan.status}`;
  if (amount <= 0n) return "the amount must be more than zero";
  const owed = BigInt(loan.principal) + BigInt(loan.fee) - BigInt(loan.repaid);
  if (amount > owed) return { over: true, owed };
  return null;
}
