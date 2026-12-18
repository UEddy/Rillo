// The in-app reminder picks the loan that needs doing first (src/contract/reminder.ts). npm run test:reminder
import { test } from "node:test";
import assert from "node:assert/strict";
import { reminder, soonWindowSecs, owedOn } from "../src/contract/reminder.ts";

const NOW = 1_800_000_000_000;
const ns = (ms) => String(BigInt(ms) * 1_000_000n);
const DEMO = { loan_term_secs: 600, grace_secs: 300 };
const REAL = { loan_term_secs: 14 * 86_400, grace_secs: 7 * 86_400 };
let n = 0;
const loan = (dueInSecs, o = {}) => ({
  id: ++n, did: "2612107060538", owner: "me1x", recipient: "me1x", principal: "1000000", fee: "10000", repaid: "0",
  limit_at_open: "2000000", opened_at: ns(NOW - 600_000), due_at: ns(NOW + dueInSecs * 1000), status: "active", ...o,
});

test("nothing owed, nothing to say", () => {
  assert.equal(reminder([], DEMO, NOW), null);
  assert.equal(reminder([loan(-9999, { status: "repaid", repaid: "1010000" })], DEMO, NOW), null);
});

test("a loan far from due stays quiet; inside the window it is due soon", () => {
  assert.equal(reminder([loan(400)], DEMO, NOW), null); // demo window: half of 600 s
  const r = reminder([loan(200)], DEMO, NOW);
  assert.equal(r.kind, "due_soon");
  assert.equal(r.owed, 1_010_000n);
  assert.equal(reminder([loan(2 * 86_400)], REAL, NOW), null); // real window: one day
  assert.equal(reminder([loan(3600)], REAL, NOW).kind, "due_soon");
});

test("past due inside grace is late; past grace is past_grace, and grace end is reported", () => {
  const late = reminder([loan(-60)], DEMO, NOW);
  assert.equal(late.kind, "late");
  assert.equal(late.graceEndsMs, NOW - 60_000 + 300_000);
  assert.equal(reminder([loan(-301)], DEMO, NOW).kind, "past_grace");
});

test("a defaulted loan with money owed freezes, written off or not; once repaid it doesn't", () => {
  assert.equal(reminder([loan(-9999, { status: "defaulted" })], DEMO, NOW).kind, "frozen");
  assert.equal(reminder([loan(-9999, { status: "defaulted", written_off: true })], DEMO, NOW).kind, "frozen");
  assert.equal(reminder([loan(-9999, { status: "recovered", repaid: "1010000" })], DEMO, NOW), null);
});

test("the most urgent state wins, and the earliest due loan of it is named, with a count of the rest", () => {
  const a = loan(-400), b = loan(-350), c = loan(100);
  const r = reminder([c, b, a], DEMO, NOW);
  assert.equal(r.kind, "past_grace");
  assert.equal(r.loan.id, a.id);
  assert.equal(r.more, 1);
  assert.equal(reminder([c, loan(-9999, { status: "defaulted" })], DEMO, NOW).kind, "frozen");
});

test("partly repaid loans remind for what is left", () => {
  assert.equal(owedOn(loan(100, { repaid: "500000" })), 510_000n);
  assert.equal(reminder([loan(100, { repaid: "500000" })], DEMO, NOW).owed, 510_000n);
});

test("the window is a day on the real term and half the demo's 10 minutes", () => {
  assert.equal(soonWindowSecs(REAL.loan_term_secs), 86_400);
  assert.equal(soonWindowSecs(DEMO.loan_term_secs), 300);
});
