// What an agent may borrow and repay, checked before anything reaches the chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mockConfig, mockPool, mockCredit, mockLines, MOCK } from "../../app/src/contract/mock.ts";
import { maxPrincipal, lineStatus, refuseBorrow, refuseRepay } from "../mcp/line.mjs";
import { feeOf } from "../lib/units.mjs";

const DID = "2611290001234";
const base = () => ({
  line: structuredClone(mockLines[DID][0]),
  credit: structuredClone(mockCredit[MOCK.borrower]),
  cfg: mockConfig,
  pool: mockPool,
  ownerId: { did: DID, active: true, level: 2 },
  now: 1_800_000_000,
});

test("maxPrincipal is the largest x with x + fee(x) <= room", () => {
  for (const room of [0n, 1n, 100n, 101n, 24_750_000n, 20_000_000n, 99_999_999n]) {
    const x = maxPrincipal(room, 100);
    assert.ok(x + feeOf(x, 100) <= room, `${room}`);
    assert.ok(x + 1n + feeOf(x + 1n, 100) > room, `${room} not maximal`);
  }
});

test("available is the smallest of line, owner (fee included), pool and session", () => {
  const s = lineStatus(base());
  assert.equal(s.parts.lineRoom, 5_000_000n);
  assert.equal(s.parts.ownerRoom, maxPrincipal(24_750_000n, 100));
  assert.equal(s.available, 5_000_000n);
  const tight = lineStatus({ ...base(), sessionCap: 3_000_000n, sessionSpent: 1_000_000n });
  assert.equal(tight.available, 2_000_000n);
});

test("each blocker zeroes the line", () => {
  const cases = [
    [(b) => (b.line.revoked = true), /revoked/],
    [(b) => (b.line.expires_at = String(BigInt(b.now) * 1_000_000_000n)), /expired/],
    [(b) => (b.credit.frozen = true), /frozen/],
    [(b) => (b.ownerId = null), /no longer resolves/],
    [(b) => (b.ownerId = { did: "other", active: true, level: 2 }), /different ME ID/],
    [(b) => (b.ownerId = { did: DID, active: true, level: 1 }), /level 2/],
    [(b) => (b.credit.record.active_loans = 2), /active loans/],
    [(b) => (b.cfg = { ...mockConfig, paused: true }), /paused/],
    [(b) => (b.pool = { ...mockPool, new_loans_open: false }), /closed/],
    // 0.4.3: the credit query shows nothing available while a loan is past grace, limit unused
    [(b) => (b.credit.available = "0"), /past due and grace/],
  ];
  for (const [mut, re] of cases) {
    const b = base();
    mut(b);
    const s = lineStatus(b);
    assert.equal(s.available, 0n);
    assert.match(s.blockers.join(";"), re);
    assert.match(String(refuseBorrow(1n, s)), re);
  }
});

test("a borrow over the available amount is refused, naming the limit", () => {
  const s = lineStatus(base());
  assert.equal(refuseBorrow(5_000_000n, s), null);
  assert.deepEqual(refuseBorrow(5_000_001n, s), { over: true, which: "the line's cap" });
  assert.equal(refuseBorrow(0n, s), "the amount must be more than zero");
  const sess = lineStatus({ ...base(), sessionCap: 1_000_000n });
  assert.deepEqual(refuseBorrow(2_000_000n, sess), { over: true, which: "this connection's spend cap" });
});

test("repay: only this agent's own loans, never more than owed", () => {
  const l = { id: 3, agent: MOCK.agent, status: "active", principal: "5000000", fee: "50000", repaid: "0" };
  assert.equal(refuseRepay(l, MOCK.agent, 5_050_000n), null);
  assert.deepEqual(refuseRepay(l, MOCK.agent, 5_050_001n), { over: true, owed: 5_050_000n });
  assert.match(refuseRepay({ ...l, agent: null }, MOCK.agent, 1n), /not taken by this agent/);
  assert.match(refuseRepay({ ...l, status: "repaid" }, MOCK.agent, 1n), /already repaid/);
  assert.match(refuseRepay(null, MOCK.agent, 1n), /no loan/);
});

test("a limit used up exactly is not read as past grace", () => {
  const b = base();
  b.credit.available = "0";
  b.credit.record.outstanding = b.credit.limit;
  const s = lineStatus(b);
  assert.equal(s.available, 0n);
  assert.ok(!s.blockers.some((x) => /past due/.test(x)), s.blockers.join(";"));
});
