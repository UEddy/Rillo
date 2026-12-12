#!/usr/bin/env node
// Rillo keeper. Not AI: fixed rules that trigger two contract calls anyone may send.
//
//   node keeper/run.mjs --check     read-only against the live LCD: prints what it would do; no key, sends nothing
//   node keeper/run.mjs --dry-run   loads the key, plans and simulates each call, sends nothing
//   node keeper/run.mjs             one pass: plan, simulate, send (each call at most once)
//   node keeper/run.mjs --loop 30   repeat every 30 s until stopped (for the demo; Actions runs single passes)
//
// Options: --contract me1... (or RILLO_CONTRACT), --state <dir> (or RILLO_STATE_DIR; default agents/.state),
// --loan <id> (act on that loan only).
// Key: hidden prompt, or RILLO_KEEPER_MNEMONIC for unattended runs. The key needs no role in
// the contract (AutoRepay and MarkDefault are open to anyone), only testnet MEC for fees.

import { fileURLToPath } from "node:url";
import { Lcd, Rillo, txLink } from "../lib/lcd.mjs";
import { assertTestnet, execMsg, simulateAndSend, liveSender } from "../lib/chain.mjs";
import { loadKey } from "../lib/keys.mjs";
import { makeLog, guardProcess } from "../lib/redact.mjs";
import { show } from "../lib/units.mjs";
import { plan, actionKey } from "./plan.mjs";
import { Journal, lock, clearToSend } from "./journal.mjs";
import { checkLcd, contractOrNote, runMain } from "../lib/check.mjs";

/** One pass. Exported for the simulated run, which passes the mock LCD and the mock chain's sender. */
export async function keep({ lcd, contract, sender, journal, mode, log, only = null }) {
  const rillo = new Rillo(lcd, contract);
  const cfg = await rillo.config();
  if (sender && (sender.address === cfg.underwriter || sender.address === cfg.admin)) {
    throw new Error(`the keeper key ${sender.address} is also the contract's ${sender.address === cfg.underwriter ? "underwriter" : "admin"}; each agent needs its own key`);
  }
  const { t: now } = await lcd.now();
  const loans = await rillo.allLoans();
  const dids = [...new Set(loans.filter((l) => l.status === "active").map((l) => l.did))];
  const vaults = new Map(await Promise.all(dids.map(async (d) => [d, await rillo.vault(d)])));
  // `only` scopes a pass to given loan ids (--loan; the recorded demo uses it so that each
  // keeper step acts on the loan it is about)
  // (applied before planning, so the vault's money is weighed only against those loans)
  const actions = plan(only ? loans.filter((l) => only.includes(l.id)) : loans, vaults, cfg, now);
  log.info(`${loans.filter((l) => l.status === "active").length} active loan(s); ${actions.length} to act on`);
  const results = [];
  for (const a of actions) {
    const key = actionKey(contract, a);
    const label = a.kind === "auto_repay" ? `auto-repay loan ${a.loanId} from its vault (${show(a.pays, cfg.denom)} of ${show(a.owed, cfg.denom)})` : a.pays ? `mark loan ${a.loanId} defaulted; its vault pays ${show(a.pays, cfg.denom)} of ${show(a.owed, cfg.denom)} first` : `mark loan ${a.loanId} defaulted`;
    const res = { ...a, key };
    results.push(res);
    if (mode === "check") {
      log.info(`  would ${label}: ${a.why}`);
      continue;
    }
    const gate = await clearToSend(journal, key, (h) => lcd.tx(h));
    if (!gate.ok) {
      res.skipped = gate.why;
      log.info(`  skip ${label}: ${gate.why}`);
      continue;
    }
    // re-read the loan right before acting: another keeper may have got there first
    const fresh = await rillo.loan(a.loanId);
    if (fresh.status !== "active" || String(fresh.repaid) !== a.repaid) {
      res.skipped = `loan changed since planning (now ${fresh.status})`;
      log.info(`  skip ${label}: ${res.skipped}`);
      continue;
    }
    const msg = a.kind === "auto_repay" ? { auto_repay: { loan_id: a.loanId } } : { mark_default: { loan_id: a.loanId } };
    const r = await simulateAndSend(sender, [execMsg(sender.address, contract, msg)], `rillo keeper: ${a.kind}`, { send: mode === "live" });
    if (r.refused) {
      res.refused = r.refused;
      log.info(`  skip ${label}: the contract refuses it now (${r.refused})`);
      continue;
    }
    if (mode !== "live") {
      log.info(`  would ${label}: simulation passed (gas ${r.gas}, fee ${r.fee.amount[0].amount}${r.fee.amount[0].denom})`);
      continue;
    }
    if (r.pending) {
      journal.set(key, { status: "pending", hash: r.hash });
      res.hash = r.hash;
      log.warn(`  sent ${label}, not yet included: ${txLink(r.hash)}`);
    } else if (r.code !== 0) {
      journal.set(key, { status: "failed", hash: r.hash, log: r.rawLog });
      res.failed = r.rawLog;
      log.error(`  ${label} failed on chain (code ${r.code}): ${r.rawLog}`);
    } else {
      journal.set(key, { status: "done", hash: r.hash, height: r.height });
      res.hash = r.hash;
      res.events = r.events;
      log.info(`  ${label}: done ${txLink(r.hash)}`);
    }
  }
  return results;
}

async function main() {
  const args = process.argv.slice(2);
  const has = (f) => args.includes(f);
  const val = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
  const mode = has("--check") ? "check" : has("--dry-run") ? "dry-run" : "live";
  const log = makeLog(process.stdout);
  guardProcess(log);
  const lcd = new Lcd();
  await assertTestnet(lcd);
  const contract = val("--contract") ?? process.env.RILLO_CONTRACT;
  if (mode === "check") {
    await checkLcd(lcd, log);
    if (!contractOrNote(contract, log, "the keeper's plan over real loans")) return;
  }
  if (!contract) throw new Error("no contract: pass --contract me1... or set RILLO_CONTRACT");
  const stateDir = val("--state") ?? process.env.RILLO_STATE_DIR ?? fileURLToPath(new URL("../.state", import.meta.url));

  let sender;
  let journal;
  if (mode !== "check") {
    const key = await loadKey("keeper", { interactive: process.stdin.isTTY });
    log.info(`keeper ${key.address}`);
    sender = await liveSender(key.wallet, key.address);
    journal = new Journal(stateDir);
  } else {
    log.info("check mode: read-only, no key loaded, nothing will be sent");
  }
  const loop = Number(val("--loop") ?? 0);
  for (;;) {
    const held = mode === "check" ? { release() {} } : lock(stateDir);
    if (!held) {
      log.warn(`another keeper holds ${stateDir}/keeper.lock; this pass is skipped`);
    } else {
      try {
        await keep({ lcd, contract, sender, journal, mode, log, only: val("--loan") ? [Number(val("--loan"))] : null });
      } finally {
        held.release();
      }
    }
    if (!loop) break;
    await new Promise((r) => setTimeout(r, loop * 1000));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await runMain(main, makeLog(process.stdout));
