// The keeper's plan, at the contract's exact boundaries, and its journal and lock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mockConfig } from "../../app/src/contract/mock.ts";
import { plan, actionKey } from "../keeper/plan.mjs";
import { Journal, lock, clearToSend, PENDING_TTL_MS, LOCK_TTL_MS } from "../keeper/journal.mjs";

const cfg = mockConfig; // window 120 s, grace 300 s
const ns = (s) => (BigInt(s) * 1_000_000_000n).toString();
const DUE = 2_000_000;
const loan = (id, did, over = {}) => ({ id, did, principal: "5000000", fee: "50000", repaid: "0", due_at: ns(DUE), status: "active", ...over });

test("auto-repay opens exactly when the contract allows it (now + window >= due)", () => {
  const v = new Map([["d", 9_000_000n]]);
  assert.deepEqual(plan([loan(1, "d")], v, cfg, DUE - 121), []);
  assert.equal(plan([loan(1, "d")], v, cfg, DUE - 120)[0].kind, "auto_repay");
});

test("no vault money, no auto-repay", () => {
  assert.deepEqual(plan([loan(1, "d")], new Map([["d", 0n]]), cfg, DUE - 10), []);
  assert.deepEqual(plan([loan(1, "d")], new Map(), cfg, DUE - 10), []);
});

test("default opens exactly when the contract allows it (now > due + grace)", () => {
  assert.deepEqual(plan([loan(1, "d")], new Map(), cfg, DUE + 300), []);
  const a = plan([loan(1, "d")], new Map(), cfg, DUE + 301);
  assert.equal(a[0].kind, "mark_default");
});

test("past grace with vault money: MarkDefault, which spends the vault first (0.4.5 refuses AutoRepay then)", () => {
  // part of it: the vault pays 1, the rest is the default
  const a = plan([loan(1, "d")], new Map([["d", 1n]]), cfg, DUE + 999);
  assert.deepEqual(a.map((x) => [x.kind, x.pays]), [["mark_default", 1n]]);
  assert.match(a[0].why, /the vault pays part/);
  // all of it: MarkDefault closes it late, nothing is lost
  const b = plan([loan(1, "d")], new Map([["d", 9_000_000n]]), cfg, DUE + 999);
  assert.deepEqual(b.map((x) => [x.kind, x.pays]), [["mark_default", 5_050_000n]]);
  assert.match(b[0].why, /closes late/);
  // inside grace, AutoRepay as before
  const c = plan([loan(1, "d")], new Map([["d", 1n]]), cfg, DUE + 300);
  assert.deepEqual(c.map((x) => x.kind), ["auto_repay"]);
});

test("vault money is shared across an ME ID's loans in due order", () => {
  const loans = [loan(2, "d", { due_at: ns(DUE + 10) }), loan(1, "d")];
  const a = plan(loans, new Map([["d", 6_000_000n]]), cfg, DUE + 5);
  assert.deepEqual(a.map((x) => [x.loanId, x.pays]), [
    [1, 5_050_000n],
    [2, 950_000n],
  ]);
});

test("only active loans are considered", () => {
  for (const status of ["repaid", "defaulted", "recovered"]) assert.deepEqual(plan([loan(1, "d", { status })], new Map([["d", 9n]]), cfg, DUE + 999), []);
});

test("action keys: a partial auto-repay may repeat after the vault refills; a default never", () => {
  assert.notEqual(actionKey("C", { kind: "auto_repay", loanId: 1, repaid: "0" }), actionKey("C", { kind: "auto_repay", loanId: 1, repaid: "100" }));
  assert.equal(actionKey("C", { kind: "mark_default", loanId: 1, repaid: "0" }), actionKey("C", { kind: "mark_default", loanId: 1, repaid: "5" }));
});

test("journal: done is never re-sent, pending waits for the chain", async () => {
  const j = new Journal(mkdtempSync(join(tmpdir(), "j-")));
  assert.deepEqual(await clearToSend(j, "k", async () => null), { ok: true });
  j.set("k", { status: "done", hash: "H1" });
  assert.equal((await clearToSend(j, "k", async () => null)).ok, false);
  j.set("p", { status: "pending", hash: "H2" });
  assert.equal((await clearToSend(j, "p", async () => null)).ok, false, "unseen and young: wait");
  assert.equal((await clearToSend(j, "p", async () => null, Date.now() + PENDING_TTL_MS + 1)).ok, true, "unseen after the TTL: the chain decides");
  j.set("q", { status: "pending", hash: "H3" });
  assert.equal((await clearToSend(j, "q", async () => ({ code: 0, height: "9" }))).ok, false, "landed: done");
  assert.equal(j.get("q").status, "done");
  const reread = new Journal(j.dir);
  assert.equal(reread.get("k").hash, "H1", "the journal survives a restart");
});

test("lock: one holder; a stale lock is taken over", () => {
  const dir = mkdtempSync(join(tmpdir(), "l-"));
  const a = lock(dir);
  assert.ok(a);
  assert.equal(lock(dir), null);
  const old = (Date.now() - LOCK_TTL_MS - 1000) / 1000;
  utimesSync(a.path, old, old);
  const b = lock(dir);
  assert.ok(b, "a crashed run's lock is taken over");
  b.release();
  assert.ok(lock(dir));
});

test("the demo's case: two loans in the window, vault funded for the later one", async () => {
  // the borrower's late loan falls due 12 s before the agent's loan; by due order the vault pays the late loan
  const loans = [loan(2, "d", { due_at: ns(DUE) }), loan(3, "d", { due_at: ns(DUE + 12) })];
  const v = new Map([["d", 5_050_000n]]);
  assert.deepEqual(plan(loans, v, cfg, DUE - 100).map((a) => a.loanId), [2]);
  // scoped to loan 3 (keeper --loan 3), the vault is weighed against loan 3 alone
  assert.deepEqual(plan(loans.filter((l) => l.id === 3), v, cfg, DUE - 100).map((a) => [a.loanId, a.pays]), [[3, 5_050_000n]]);
});
