// The keeper's memory of what it has sent, and its lock.
//
// Never the same transaction twice:
// 1. Before planning, every action is re-read from the chain (the loan's status and
//    repaid amount), so anything already done simply drops out of the plan.
// 2. Every planned action is simulated right before it is sent; the contract
//    refuses a repeat (LoanNotActive, VaultEmpty, NotDefaultable), so a repeat is
//    caught before broadcast.
// 3. The journal records each send by its action key (plan.mjs actionKey) with the
//    tx hash. A key already "done" is never sent again. A key "pending" (broadcast
//    but not seen in a block yet) is looked up by hash first; it is only retried
//    once the chain says that tx doesn't exist and its timeout has passed.
//
// Safe to run concurrently:
// - On one machine, a lock file created with O_EXCL lets one keeper run at a time;
//   a lock older than its TTL (a crashed run) is taken over.
// - Across machines (GitHub Actions), the workflow's `concurrency` group allows one
//   run at a time (.github/workflows/agents.yml).
// - On chain, two keepers that both pass simulation can't both succeed: the second
//   tx hits the contract's own checks and fails, costing only its fee. With the same
//   key, the account sequence makes the second one invalid before it executes.

import { openSync, closeSync, writeFileSync, readFileSync, renameSync, mkdirSync, unlinkSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";

export const PENDING_TTL_MS = 3 * 60_000;
export const LOCK_TTL_MS = 10 * 60_000;

export class Journal {
  constructor(dir) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    this.path = join(dir, "keeper-journal.json");
    this.entries = existsSync(this.path) ? JSON.parse(readFileSync(this.path, "utf8")) : {};
  }
  get(key) {
    return this.entries[key];
  }
  set(key, value) {
    this.entries[key] = { ...value, at: new Date().toISOString() };
    // write-then-rename, so a crash mid-write never leaves a half journal
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.entries, null, 2));
    renameSync(tmp, this.path);
  }
}

/** Take the lock or return null. `release()` frees it. */
export function lock(dir, name = "keeper.lock", now = Date.now()) {
  mkdirSync(dir, { recursive: true });
  const p = join(dir, name);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(p, "wx");
      writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date(now).toISOString() }));
      closeSync(fd);
      return { path: p, release: () => existsSync(p) && unlinkSync(p) };
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const age = now - statSync(p).mtimeMs;
      if (age < LOCK_TTL_MS) return null;
      unlinkSync(p); // a crashed run's lock: take over once
    }
  }
  return null;
}

/**
 * May this action be sent now? Returns { ok: true } or { ok: false, why }.
 * `lookup(hash)` returns the tx (or null) from the chain.
 */
export async function clearToSend(journal, key, lookup, now = Date.now()) {
  const e = journal.get(key);
  if (!e) return { ok: true };
  if (e.status === "done") return { ok: false, why: `already sent in ${e.hash}` };
  if (e.status === "pending") {
    const tx = await lookup(e.hash);
    if (tx) {
      const done = tx.code === 0;
      journal.set(key, { ...e, status: done ? "done" : "failed", height: tx.height });
      return done ? { ok: false, why: `already included in ${e.hash}` } : { ok: true };
    }
    if (now - Date.parse(e.at) < PENDING_TTL_MS) return { ok: false, why: `sent ${e.hash}, waiting for it to land` };
    return { ok: true };
  }
  return { ok: true }; // failed before: the chain state decides, via simulation
}
