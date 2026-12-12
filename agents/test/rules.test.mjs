// Every underwriting rule, and the two limits on what the agent may do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mockConfig, mockCredit, mockLoans, mockLines, MOCK } from "../../app/src/contract/mock.ts";
import { evaluate, settingsFor, lastSetCapFrom, capStep, effectiveTier } from "../underwriter/rules.mjs";

const NOW = 1_800_000_000;
const ns = (s) => (BigInt(s) * 1_000_000_000n).toString();
const ME = "me1underwriter000000000000000000000000000";
const cfg = { ...mockConfig, underwriter: ME };
const DID = "2611290001234";

function credit(over = {}, rec = {}) {
  const base = structuredClone(mockCredit[MOCK.borrower]);
  // tier 0 (limit 0.2 MEC) unless a test says otherwise
  return { ...base, limit: "20000000", available: "20000000", ...over, record: { ...base.record, tier: 0, active_loans: 0, outstanding: "0", cap: null, ...rec } };
}
let nextId = 1;
function loan(p) {
  const opened = p.opened ?? NOW - 1000;
  return {
    id: p.id ?? nextId++,
    did: DID,
    owner: MOCK.borrower,
    recipient: p.agent ?? MOCK.borrower,
    agent: p.agent ?? null,
    principal: String(p.principal ?? 10_000_000),
    fee: String(Math.floor((p.principal ?? 10_000_000) / 100)),
    repaid: "0",
    opened_at: ns(opened),
    due_at: ns(opened + 600),
    closed_at: p.closed !== undefined ? ns(p.closed) : null,
    status: p.status ?? "repaid",
    limit_at_open: "50000000",
  };
}
const line = (over = {}) => ({ ...mockLines[DID][0], ...over });
const ev = (x) => evaluate({ cfg, credit: credit(), loans: [], lines: [], now: NOW, me: ME, lastSetCap: null, ...x });

test("settings scale with the contract's loan term", () => {
  assert.equal(settingsFor(cfg).burstWindowSecs, 600);
  assert.equal(settingsFor({ ...cfg, loan_term_secs: 1_209_600 }).burstWindowSecs, 1_209_600);
});

test("the app's sample borrower: its repaid default and one late loan count as two late (rule 1 only)", () => {
  const d = evaluate({ cfg, credit: mockCredit[MOCK.borrower], loans: mockLoans[DID], lines: mockLines[DID], now: Math.floor(Date.now() / 1000), me: ME, lastSetCap: null });
  assert.deepEqual(d.triggers.map((t) => [t.rule, t.late]), [["late_repayments", 2]]);
});

test("rule 1: two late repayments among the last five lower the cap to half the ladder limit", () => {
  const loans = [
    loan({ opened: NOW - 5000, closed: NOW - 4300 }), // due NOW-4400: late
    loan({ opened: NOW - 4000, closed: NOW - 3300 }), // late
    loan({ opened: NOW - 3000, closed: NOW - 2900 }), // on time
  ];
  const d = ev({ loans, credit: credit({ limit: "50000000" }, { tier: 1 }) });
  assert.equal(d.action, "lower");
  assert.equal(d.cap, "25000000");
  assert.deepEqual(d.triggers.map((t) => [t.rule, t.late, t.closed]), [["late_repayments", 2, 3]]);
});

test("rule 1: one late repayment is not enough", () => {
  const loans = [loan({ opened: NOW - 5000, closed: NOW - 4300 }), loan({ opened: NOW - 3000, closed: NOW - 2900 })];
  assert.equal(ev({ loans }).action, "none");
});

test("rule 1: late repayments older than the last five no longer count", () => {
  const late = [loan({ opened: NOW - 99000, closed: NOW - 98000 }), loan({ opened: NOW - 97000, closed: NOW - 96000 })];
  const onTime = [1, 2, 3, 4, 5].map((i) => loan({ opened: NOW - 9000 + i * 700, closed: NOW - 9000 + i * 700 + 60 }));
  assert.equal(ev({ loans: [...late, ...onTime] }).action, "none");
});

test("rule 2: three loans opened inside one loan term lower the cap to half", () => {
  const loans = [loan({ opened: NOW - 500 }), loan({ opened: NOW - 300 }), loan({ opened: NOW - 100, status: "active" })];
  const d = ev({ loans });
  assert.equal(d.action, "lower");
  assert.equal(d.cap, "10000000");
  assert.equal(d.triggers[0].rule, "loan_burst");
  assert.equal(d.triggers[0].opened, 3);
});

test("rule 2: the same three loans spread over more than a term do not", () => {
  const loans = [loan({ opened: NOW - 1300 }), loan({ opened: NOW - 650 }), loan({ opened: NOW - 100 })];
  assert.equal(ev({ loans }).action, "none");
});

test("rule 3: an agent line 80%+ used with rising borrowing lowers the cap to three quarters", () => {
  const a = MOCK.agent;
  const loans = [loan({ agent: a, principal: 1_000_000, opened: NOW - 200, status: "active" }), loan({ agent: a, principal: 3_000_000, opened: NOW - 100, status: "active" })];
  const d = ev({ loans, lines: [line({ cap: "5000000", outstanding: "4000000" })] });
  assert.equal(d.action, "lower");
  assert.equal(d.cap, "15000000");
  const t = d.triggers[0];
  assert.deepEqual([t.rule, t.usedPct, t.agentLoans, t.prev, t.last], ["agent_line_strain", 80, 2, 1_000_000n, 3_000_000n]);
});

test("rule 3: not when borrowing is flat or falling, under 80%, revoked or expired", () => {
  const a = MOCK.agent;
  const falling = [loan({ agent: a, principal: 3_000_000, opened: NOW - 200 }), loan({ agent: a, principal: 1_000_000, opened: NOW - 100 })];
  const rising = [loan({ agent: a, principal: 1_000_000, opened: NOW - 200 }), loan({ agent: a, principal: 3_000_000, opened: NOW - 100 })];
  assert.equal(ev({ loans: falling, lines: [line({ outstanding: "4500000" })] }).action, "none");
  assert.equal(ev({ loans: rising, lines: [line({ outstanding: "3900000" })] }).action, "none", "78% used");
  assert.equal(ev({ loans: rising, lines: [line({ outstanding: "4500000", revoked: true })] }).action, "none");
  assert.equal(ev({ loans: rising, lines: [line({ outstanding: "4500000", expires_at: ns(NOW - 1) })] }).action, "none");
});

test("several rules: the lowest cap wins", () => {
  const a = MOCK.agent;
  const loans = [loan({ opened: NOW - 500 }), loan({ agent: a, principal: 1_000_000, opened: NOW - 300 }), loan({ agent: a, principal: 3_000_000, opened: NOW - 100 })];
  const d = ev({ loans, lines: [line({ outstanding: "4000000" })] });
  assert.equal(d.cap, "10000000", "burst (50%) beats strain (75%)");
  assert.deepEqual(d.triggers.map((t) => t.rule).sort(), ["agent_line_strain", "loan_burst"]);
});

test("it never raises: a rule that fires when the limit is already lower changes nothing", () => {
  const loans = [loan({ opened: NOW - 500 }), loan({ opened: NOW - 300 }), loan({ opened: NOW - 100 })];
  const d = ev({ loans, credit: credit({ limit: "8000000" }, { cap: "8000000" }), lastSetCap: { by: ME, at: NOW - 50, cap: "8000000" } });
  assert.equal(d.action, "none");
  assert.match(d.why, /already at or below/);
});

test("every lower decision is strictly below the current limit (sweep)", () => {
  for (let tier = 0; tier < 4; tier++) {
    for (const limit of ["1000000", "9000000", "20000000", "50000000", "100000000", "200000000"]) {
      const loans = [loan({ opened: NOW - 500 }), loan({ opened: NOW - 300 }), loan({ opened: NOW - 100 })];
      const d = ev({ loans, credit: credit({ limit }, { tier }) });
      if (d.action === "lower") assert.ok(BigInt(d.cap) < BigInt(limit), `tier ${tier} limit ${limit} -> ${d.cap}`);
      assert.notEqual(d.action, "clear");
    }
  }
});

test("caps round down to 0.01 MEC and never below one step", () => {
  assert.equal(capStep("umec"), 1_000_000n);
  assert.equal(capStep("uusdt"), 10_000n);
  const loans = [loan({ opened: NOW - 500 }), loan({ opened: NOW - 300 }), loan({ opened: NOW - 100 })];
  const tiny = { ...cfg, limit_ladder: ["1500000", "50000000"] };
  const d = evaluate({ cfg: tiny, credit: credit({ limit: "1500000" }, { tier: 0 }), loans, lines: [], now: NOW, me: ME, lastSetCap: null });
  assert.equal(d.cap, "1000000");
});

test("a frozen ME ID is left alone", () => {
  const d = ev({ credit: credit({ frozen: true, limit: "0" }, { unresolved_defaults: 1 }), loans: [loan({ opened: NOW - 500 }), loan({ opened: NOW - 300 }), loan({ opened: NOW - 100 })] });
  assert.equal(d.action, "none");
  assert.match(d.why, /frozen/);
});

test("clear: only its own cap, only after a quiet loan term", () => {
  const capped = credit({ limit: "10000000" }, { cap: "10000000" });
  assert.equal(ev({ credit: capped, lastSetCap: { by: ME, at: NOW - 601, cap: "10000000" } }).action, "clear");
  assert.equal(ev({ credit: capped, lastSetCap: { by: ME, at: NOW - 599, cap: "10000000" } }).action, "none", "not before a full term");
  const admin = ev({ credit: capped, lastSetCap: { by: "me1admin00000000000000000000000000000000000", at: NOW - 9999, cap: "10000000" } });
  assert.equal(admin.action, "none", "an admin's cap is never cleared");
  assert.match(admin.why, /not this underwriter/);
  assert.equal(ev({ credit: capped, lastSetCap: null }).action, "none", "unknown setter: left alone");
});

test("rule 1: a loan repaid after a default counts as late, however it closed", () => {
  const loans = [
    loan({ opened: NOW - 5000, closed: NOW - 4300 }), // late
    loan({ opened: NOW - 3000, closed: NOW - 2900, status: "recovered" }), // defaulted, then repaid
  ];
  const d = ev({ loans, credit: credit({ limit: "50000000" }, { tier: 1 }) });
  assert.equal(d.action, "lower");
  assert.deepEqual(d.triggers.map((t) => [t.rule, t.late]), [["late_repayments", 2]]);
});

test("rule 4: a loan past due and unpaid lowers the cap to half the ladder limit", () => {
  const d = ev({ loans: [loan({ opened: NOW - 700, status: "active" })], credit: credit({ limit: "50000000" }, { tier: 1 }) });
  assert.equal(d.action, "lower");
  assert.equal(d.cap, "25000000");
  assert.deepEqual(d.triggers.map((t) => [t.rule, t.overdue]), [["overdue_loan", 1]]);
  assert.equal(ev({ loans: [loan({ opened: NOW - 500, status: "active" })], credit: credit({ limit: "50000000" }, { tier: 1 }) }).action, "none", "not before it is due");
});

test("clear: never while a loan is overdue, even after a quiet term (judge 9)", () => {
  // what happened on 2026-12-11: the cap set at 10:16 was cleared at 10:27 while loans 12 and 13 were overdue
  const capped = credit({ limit: "25000000" }, { tier: 1, cap: "25000000" });
  const overdue = [loan({ opened: NOW - 700, status: "active" })];
  const d = ev({ credit: capped, loans: overdue, lastSetCap: { by: ME, at: NOW - 601, cap: "25000000" } });
  assert.notEqual(d.action, "clear");
  assert.match(d.why, /nothing is cleared/);
  // once it is repaid (late), the late-repayment rule alone is one late loan: the cap clears after its quiet term
  const repaidLate = [loan({ opened: NOW - 700, closed: NOW - 50 })];
  assert.equal(ev({ credit: capped, loans: repaidLate, lastSetCap: { by: ME, at: NOW - 601, cap: "25000000" } }).action, "clear");
});

test("lastSetCapFrom reads the newest set_cap for the ME ID from tx search", () => {
  const C = "me1contract";
  const tx = (did, by, cap, ts) => ({ txhash: "H" + ts, timestamp: new Date(ts * 1000).toISOString(), events: [{ type: "wasm", attributes: [["_contract_address", C], ["action", "rillo/set_cap"], ["did", did], ["cap", cap], ["by", by], ["reason", "r"]].map(([key, value]) => ({ key, value })) }] });
  const got = lastSetCapFrom([tx("x", ME, "1", 10), tx(DID, ME, "2000000", NOW)], C, DID);
  assert.deepEqual([got.by, got.cap, got.at], [ME, "2000000", NOW]);
  assert.equal(lastSetCapFrom([tx(DID, ME, "1", 10)], "me1other", DID), null);
});

test("a record the score holds below its tier is judged on the limit it can use (judge 14)", () => {
  // the live borrower: tier 2, score 300, so its limit is tier 1's 0.5 MEC, not tier 2's 1 MEC
  const loans = [loan({ opened: NOW - 5000, closed: NOW - 4300 }), loan({ opened: NOW - 4000, closed: NOW - 3300 })];
  const held = credit({ limit: "50000000", score: { ...mockCredit[MOCK.borrower].score, score: 300 } }, { tier: 2 });
  const d = ev({ loans, credit: held });
  assert.equal(d.ladder, "50000000");
  assert.equal(d.action, "lower");
  assert.equal(d.cap, "25000000");
  // with the score for tier 2, the same record is judged on tier 2's 1 MEC
  const free = credit({ limit: "100000000", score: { ...mockCredit[MOCK.borrower].score, score: 425 } }, { tier: 2 });
  assert.equal(ev({ loans, credit: free }).cap, "50000000");
});

test("effectiveTier mirrors score.rs: tier 2+ needs 400, tier 1 needs 300", () => {
  assert.deepEqual([[2, 300], [2, 399], [2, 400], [3, 350], [1, 300], [0, 300]].map(([t, s]) => effectiveTier(t, s)), [1, 1, 2, 1, 1, 0]);
});
