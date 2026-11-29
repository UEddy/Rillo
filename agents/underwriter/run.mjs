#!/usr/bin/env node
// Rillo underwriting agent.
//
//   node underwriter/run.mjs --check     read-only: evaluates every ME ID against the live LCD, no key, sends nothing
//   node underwriter/run.mjs --dry-run   loads the key, checks it is the contract's underwriter, prints decisions and reasons, sends nothing
//   node underwriter/run.mjs             the same, then sends each SetCap (simulated first)
//
// Options: --contract me1... (or RILLO_CONTRACT), --no-model (template reasons only), --json.
// Key: hidden prompt, or RILLO_UNDERWRITER_MNEMONIC for unattended runs (agents/README.md).
// The hard rules decide (rules.mjs); a model, if configured, only writes the reason (reason.mjs).

import { Lcd, Rillo, txLink } from "../lib/lcd.mjs";
import { assertTestnet, execMsg, simulateAndSend, liveSender } from "../lib/chain.mjs";
import { loadKey } from "../lib/keys.mjs";
import { makeLog, guardProcess, registerSecret } from "../lib/redact.mjs";
import { show } from "../lib/units.mjs";
import { evaluate, lastSetCapFrom } from "./rules.mjs";
import { writeReason, modelFromEnv } from "./reason.mjs";
import { checkLcd, contractOrNote, runMain } from "../lib/check.mjs";

/**
 * One pass over every ME ID that has borrowed. Exported for the simulated run
 * (test/run.test.mjs), which passes the mock LCD and the mock chain's sender.
 */
export async function underwrite({ lcd, contract, me, sender, model, mode, log, fetchImpl }) {
  const rillo = new Rillo(lcd, contract);
  const cfg = await rillo.config();
  if (me && cfg.underwriter !== me) {
    throw new Error(`this key is ${me}, but the contract's underwriter is ${cfg.underwriter}. Refusing to run: SetCap from any other key is refused on chain anyway.`);
  }
  if (me && cfg.underwriter === cfg.admin) {
    throw new Error(
      `the contract's underwriter is also its admin (${cfg.admin}). Refusing to run: the underwriting agent needs its own key, without admin powers. ` +
        "Set `underwriter` in the instantiate config before deploying, or have the admin send UpdateConfig { underwriter } with the agent's address.",
    );
  }
  const { t: now } = await lcd.now();
  // Loans is the only way to list who has borrowed (the contract has no query over all records)
  const dids = [...new Set((await rillo.allLoans()).map((l) => l.did))];
  log.info(`${dids.length} ME ID${dids.length === 1 ? "" : "s"} with loans on ${contract}`);
  const out = [];
  for (const did of dids) {
    const [credit, loans, lines, hist] = await Promise.all([
      rillo.credit(did),
      rillo.loansByDid(did),
      rillo.agentLinesByDid(did),
      lcd.txs([`wasm._contract_address='${contract}'`, `wasm.action='rillo/set_cap'`, `wasm.did='${did}'`], { limit: 1 }),
    ]);
    const decision = evaluate({ cfg, credit, loans, lines, now, me: me ?? cfg.underwriter, lastSetCap: lastSetCapFrom(hist, contract, did) });
    const entry = { did, decision };
    out.push(entry);
    if (decision.action === "none") {
      log.info(`  ${did}: no change (${decision.why})`);
      continue;
    }
    const { reason, source, rejected } = await writeReason(decision, cfg, mode === "check" ? null : model, fetchImpl);
    entry.reason = reason;
    entry.reasonSource = source;
    for (const r of rejected) log.warn(`  model answer rejected (${r.complaint})${r.text ? `: ${r.text}` : ""}`);
    const what = decision.action === "lower" ? `lower the limit ${show(decision.current, cfg.denom)} -> cap ${show(decision.cap, cfg.denom)}` : `clear its own cap`;
    log.info(`  ${did}: ${mode === "live" ? "" : "would "}${what}`);
    log.info(`    reason (${source}): ${reason}`);
    if (mode !== "live") continue;
    const msg = { set_cap: { did, cap: decision.cap, reason } };
    const r = await simulateAndSend(sender, [execMsg(sender.address, contract, msg)], `rillo underwriter: ${decision.action}`);
    if (r.refused) {
      entry.refused = r.refused;
      log.warn(`    not sent: the chain refused it in simulation (${r.refused})`);
    } else if (r.pending) {
      entry.hash = r.hash;
      log.warn(`    sent, not yet included: ${txLink(r.hash)}; the next pass re-reads the record before doing anything`);
    } else if (r.code !== 0) {
      entry.failed = r.rawLog;
      log.error(`    failed on chain (code ${r.code}): ${r.rawLog}`);
    } else {
      entry.hash = r.hash;
      log.info(`    sent: ${txLink(r.hash)}`);
    }
  }
  return out;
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
    if (!contractOrNote(contract, log, "the underwriter's rules over real records")) return;
  }
  if (!contract) throw new Error("no contract: pass --contract me1... or set RILLO_CONTRACT");

  let me;
  let sender;
  if (mode !== "check") {
    const key = await loadKey("underwriter", { interactive: process.stdin.isTTY });
    me = key.address;
    log.info(`underwriter ${me}`);
    if (mode === "live") sender = await liveSender(key.wallet, me);
  } else {
    log.info("check mode: read-only, no key loaded, nothing will be sent");
  }
  const model = has("--no-model") ? null : modelFromEnv(process.env, registerSecret);
  log.info(model ? `reasons: written by ${model.model} at ${new URL(model.baseUrl).host}, checked by the validator` : "reasons: template (no model configured)");
  const out = await underwrite({ lcd, contract, me, sender, model, mode, log });
  if (has("--json")) process.stdout.write(JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  const acted = out.filter((e) => e.decision.action !== "none").length;
  log.info(`${acted} change${acted === 1 ? "" : "s"} ${mode === "live" ? "sent" : "proposed"}; ${out.length - acted} unchanged`);
}

if (import.meta.url === `file://${process.argv[1]}`) await runMain(main, makeLog(process.stdout));
