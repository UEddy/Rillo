#!/usr/bin/env node
// Rillo MCP server: gives an AI agent its Rillo agent line as five tools.
//
//   rillo_line_status   cap, outstanding, available, expiry, and the owner's ME ID status
//                       (or, before the line is live, the offers waiting for this agent)
//   rillo_accept_line   accept an owner's offer: a line goes live only when its agent accepts
//   rillo_borrow        borrow on the line (amount in display units, e.g. "0.05")
//   rillo_repay         repay one of this agent's loans from the agent's own balance
//   rillo_loans         the loans this agent has taken on the line
//
// Runs over stdio for any local MCP client (agents/README.md). Every client can pass
// arguments, so the same entry works everywhere: --contract, --key-file (the agent's
// phrase in a private file outside the repository; the config holds only its path)
// and --session-cap. The variables below remain for clients that fill them from a secret.
// stdout carries only MCP messages; every log line goes to stderr, redacted
// (MCP spec 2026-07-28, transports/stdio: "The server MUST NOT write anything to
// its stdout that is not a valid MCP message").
//
// Safety, in the order a write meets it:
// 1. It signs only with the agent's own key (--key-file / RILLO_AGENT_KEY_FILE, or
//    RILLO_AGENT_MNEMONIC). At startup it
//    refuses a key that is the line's owner, or that holds the owner's ME ID.
// 2. A borrow over the line's available amount, or over this connection's own spend
//    cap (--session-cap / RILLO_SESSION_CAP, optional), is refused here, before it reaches the chain.
// 3. Every write is simulated first; a write the contract would refuse is never sent.
// 4. Every result says what happened in plain words, with the tx link.
//
//   node mcp/server.mjs --contract me1.. --key-file ~/.rillo/agent-key [--session-cap 0.1]
//                                             serve over stdio (or RILLO_CONTRACT and RILLO_AGENT_MNEMONIC)
//   node mcp/server.mjs --check --agent me1.. read-only: print that agent's line status from the live LCD, no key
//   node mcp/server.mjs --watch me1..         serve over stdio with no key: only rillo_line_status and rillo_loans,
//                                             for that agent (anyone can look; nothing can be signed)

import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { Lcd, Rillo, txLink } from "../lib/lcd.mjs";
import { assertTestnet, execMsg, simulateAndSend, liveSender, wasmAttr } from "../lib/chain.mjs";
import { loadKey } from "../lib/keys.mjs";
import { makeLog, guardProcess } from "../lib/redact.mjs";
import { show, parse, secs, feeOf } from "../lib/units.mjs";
import { lineStatus, refuseBorrow, refuseRepay } from "./line.mjs";
import { checkLcd, contractOrNote, runMain } from "../lib/check.mjs";

const iso = (t) => new Date(t * 1000).toISOString().replace(".000Z", "Z");
const inWords = (s) => (s < 120 ? `${s} seconds` : s < 7200 ? `${Math.round(s / 60)} minutes` : s < 172800 ? `${Math.round(s / 3600)} hours` : `${Math.round(s / 86400)} days`);

/**
 * Build the server and its tool handlers. Exported so tests (and demo/run.mjs) can
 * drive it with the mock LCD and mock chain, or over a real stdio pipe.
 */
export function createRilloServer({ lcd, contract, sender, agent, sessionCap = null, log, readOnly = false }) {
  const rillo = new Rillo(lcd, contract);
  let spent = 0n; // principal borrowed through this server since it started

  async function read() {
    const [cfg, pool, line, { t: now }] = await Promise.all([rillo.config(), rillo.pool(), rillo.agentLine(agent), lcd.now()]);
    if (!line) return { cfg, pool, line: null, now, st: lineStatus({ line: null }), offers: await liveOffers(now) };
    const [credit, ownerId] = await Promise.all([rillo.credit(line.did), lcd.meId(line.owner)]);
    const st = lineStatus({ line, credit, cfg, pool, ownerId, now, sessionCap, sessionSpent: spent });
    return { cfg, pool, line, credit, ownerId, now, st };
  }

  const text = (s, data) => ({ content: [{ type: "text", text: s }], structuredContent: data });
  const fail = (s, data = {}) => ({ content: [{ type: "text", text: s }], structuredContent: { ok: false, ...data }, isError: true });

  async function liveOffers(now) {
    return (await rillo.agentLineOffers(agent)).filter((o) => secs(o.accept_by) > now);
  }

  function statusWords(r) {
    const d = r.cfg.denom;
    if (!r.line) {
      const offers = r.offers ?? [];
      if (!offers.length) return `This agent (${agent}) has no Rillo line on ${contract}. An owner offers one with OpenAgentLine; the agent then accepts it with rillo_accept_line.`;
      return [
        `This agent (${agent}) has no live Rillo line yet. Offers waiting for it to accept (rillo_accept_line):`,
        ...offers.map((o) => `- from ME ID ${o.did} (owner ${o.owner}): cap ${show(o.cap, d)}, ${o.expires_at ? `line expires ${iso(secs(o.expires_at))}` : "no expiry"}; accept before ${iso(secs(o.accept_by))}`),
      ].join("\n");
    }
    const l = r.line;
    const p = r.st.parts;
    const lines = [
      `Rillo line for agent ${agent}`,
      `Owner ME ID ${l.did}: ${r.ownerId ? `${r.ownerId.active ? "active" : "NOT active"}, level ${r.ownerId.level}${r.credit.frozen ? ", FROZEN by an unpaid default" : ""}` : "no longer resolves"}.`,
      `Cap ${show(l.cap, d)}, outstanding ${show(l.outstanding, d)}, line room ${show(p.lineRoom, d)}.`,
      `Owner's own available credit allows up to ${show(p.ownerRoom, d)} (the ${r.cfg.fee_bps / 100}% fee counts against the owner's limit).`,
      ...(p.sessionRoom !== null ? [`This connection's spend cap leaves ${show(p.sessionRoom, d)} (borrowed so far on this connection: ${show(spent, d)}).`] : []),
      `Available to borrow now: ${show(r.st.available, d)}.`,
      l.revoked ? "The line is revoked." : r.st.expiresIn === null ? "The line has no expiry." : r.st.expiresIn > 0 ? `The line expires ${iso(secs(l.expires_at))} (in ${inWords(r.st.expiresIn)}).` : "The line has expired.",
      ...(r.st.blockers.length ? [`Borrowing is blocked: ${r.st.blockers.join("; ")}.`] : []),
      `Each loan runs ${inWords(Number(r.cfg.loan_term_secs))}, with ${inWords(Number(r.cfg.grace_secs))} of grace; the debt is recorded on the owner's ME ID.`,
    ];
    return lines.join("\n");
  }

  function statusData(r) {
    const d = r.cfg.denom;
    if (!r.line) return { ok: false, has_line: false };
    return {
      ok: r.st.ok,
      has_line: true,
      denom: d,
      cap: r.line.cap,
      outstanding: r.line.outstanding,
      available: r.st.available.toString(),
      available_display: show(r.st.available, d),
      expires_at: r.line.expires_at ? iso(secs(r.line.expires_at)) : null,
      revoked: r.line.revoked,
      owner_did: r.line.did,
      owner_active: !!r.ownerId?.active,
      owner_level: r.ownerId?.level ?? null,
      owner_frozen: !!r.credit.frozen,
      blockers: r.st.blockers,
    };
  }

  const server = new McpServer({ name: "rillo", version: "0.1.0" });
  const tools = {};
  const register = (name, config, handler) => {
    // --watch: no key, so only the tools that read are offered at all
    if (readOnly && !config.annotations?.readOnlyHint) return;
    tools[name] = handler;
    server.registerTool(name, config, handler);
  };

  register(
    "rillo_line_status",
    {
      title: "Rillo line status",
      description:
        "Your Rillo credit line on ME Network testnet: its cap, what you owe on it, how much you can borrow now, when it expires, and whether the owner's ME ID is still verified. Read-only.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      const r = await read();
      return text(statusWords(r), statusData(r));
    },
  );

  register(
    "rillo_accept_line",
    {
      title: "Accept a Rillo line offer",
      description:
        "Accept a credit line an owner offered to this agent. A line goes live only when the agent itself accepts it, with this agent's own key; until then nobody can borrow on it. Name the owner with did (the owner's ME ID): anyone can make an offer, so only accept the one from the owner you work for. rillo_line_status lists the offers waiting. Simulated first. Set preview to true to simulate without sending.",
      inputSchema: z.object({
        did: z.string().min(1).describe("The ME ID of the owner whose offer to accept (the owner you work for); never accept an offer from someone you don't know"),
        preview: z.boolean().optional().describe("Simulate only; send nothing"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ did, preview }) => {
      const r = await read();
      if (r.line && !r.line.revoked) return fail(`Not sent: this agent already has a live line from ME ID ${r.line.did}. It must be revoked and settled before another can be accepted.`);
      // read the named owner's offer directly, so other offers can't hide it (audit C4, C7)
      const d = r.cfg.denom;
      const o = await rillo.agentLineOffer(did, agent);
      if (!o || secs(o.accept_by) <= r.now) return fail(`Not sent: no open offer from ME ID ${did}.`);
      const msgs = [execMsg(agent, contract, { accept_agent_line: { did: o.did } })];
      const res = await simulateAndSend(sender, msgs, "rillo mcp: accept_agent_line", { send: !preview });
      if (res.refused) return fail(`Not sent: the contract would refuse it (${res.refused}).`, { refused: res.refused });
      if (preview) return text(`Preview only, nothing sent. Accepting the offer from ME ID ${o.did} would succeed: cap ${show(o.cap, d)}.`, { ok: true, preview: true, did: o.did });
      if (res.pending) return fail(`Sent, but not yet included in a block: ${txLink(res.hash)}. Check rillo_line_status before accepting again.`, { hash: res.hash, pending: true });
      if (res.code !== 0) return fail(`Sent, but it failed on chain (code ${res.code}): ${res.rawLog}. ${txLink(res.hash)}`, { hash: res.hash });
      log.info(`accepted the line from ${o.did}: ${res.hash}`);
      const after = await read();
      return text(
        [
          `Accepted. The line from ME ID ${o.did} is live: cap ${show(o.cap, d)}, ${o.expires_at ? `expires ${iso(secs(o.expires_at))}` : "no expiry"}.`,
          `Available to borrow now: ${show(after.st.available, d)}. The debt of anything borrowed sits on the owner's ME ID.`,
          `Transaction: ${txLink(res.hash)}`,
        ].join("\n"),
        { ok: true, did: o.did, cap: o.cap, hash: res.hash },
      );
    },
  );

  register(
    "rillo_borrow",
    {
      title: "Borrow on the Rillo line",
      description:
        "Borrow on your Rillo line. The money is sent to this agent's address; the debt is recorded on the owner's ME ID, with a 1% fee (the contract's fee_bps), due at the end of the loan term. Amount in display units, e.g. \"0.05\" for 0.05 MEC. Anything over the available amount is refused before it reaches the chain. Set preview to true to simulate without sending.",
      inputSchema: z.object({
        amount: z.string().describe('Amount in display units, e.g. "0.05"'),
        preview: z.boolean().optional().describe("Simulate only; send nothing"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ amount, preview }) => {
      const r = await read();
      if (!r.line) return fail(statusWords(r));
      const d = r.cfg.denom;
      let base;
      try {
        base = parse(amount, d);
      } catch (e) {
        return fail(`Not sent: ${e.message}.`);
      }
      const why = refuseBorrow(base, r.st);
      if (why) {
        if (typeof why === "string") return fail(`Not sent: ${why}.`, { reason: why });
        return fail(`Not sent: ${show(base, d)} is more than you can borrow now (${show(r.st.available, d)}, set by ${why.which}).`, { available: r.st.available.toString(), limit: why.which });
      }
      const fee = feeOf(base, r.cfg.fee_bps);
      const msgs = [execMsg(agent, contract, { agent_borrow: { amount: base.toString() } })];
      const res = await simulateAndSend(sender, msgs, "rillo mcp: agent_borrow", { send: !preview });
      if (res.refused) return fail(`Not sent: the contract would refuse it (${res.refused}).`, { refused: res.refused });
      if (preview) {
        return text(
          `Preview only, nothing sent. Borrowing ${show(base, d)} would succeed: you receive ${show(base, d)}, the owner's ME ID owes ${show(base + fee, d)} (fee ${show(fee, d)}), due in ${inWords(Number(r.cfg.loan_term_secs))}. Network fee about ${res.fee.amount[0].amount}${res.fee.amount[0].denom}.`,
          { ok: true, preview: true, amount: base.toString(), fee: fee.toString() },
        );
      }
      if (res.pending) return fail(`Sent, but not yet included in a block: ${txLink(res.hash)}. Check rillo_loans before borrowing again.`, { hash: res.hash, pending: true });
      if (res.code !== 0) return fail(`Sent, but it failed on chain (code ${res.code}): ${res.rawLog}. Nothing was borrowed. ${txLink(res.hash)}`, { hash: res.hash });
      spent += base;
      const id = wasmAttr(res.events, "loan_id");
      const due = Number(wasmAttr(res.events, "due_at"));
      const after = await read();
      log.info(`borrowed ${show(base, d)} as loan ${id}: ${res.hash}`);
      return text(
        [
          `Borrowed ${show(base, d)}. It has been sent to ${agent}.`,
          `Loan #${id}: the owner's ME ID owes ${show(base + fee, d)} (principal ${show(base, d)} + fee ${show(fee, d)}), due ${iso(due)} (in ${inWords(due - after.now)}).`,
          `The line now has ${show(after.line.outstanding, d)} outstanding of its ${show(after.line.cap, d)} cap; available now ${show(after.st.available, d)}${after.st.blockers.length ? ` (${after.st.blockers[0]})` : ""}.`,
          ...(after.st.parts.sessionRoom !== null ? [`This connection has borrowed ${show(spent, d)}; its spend cap leaves ${show(after.st.parts.sessionRoom, d)}.`] : []),
          `Transaction: ${txLink(res.hash)}`,
        ].join("\n"),
        { ok: true, loan_id: Number(id), amount: base.toString(), fee: fee.toString(), owed: (base + fee).toString(), due_at: iso(due), hash: res.hash },
      );
    },
  );

  register(
    "rillo_repay",
    {
      title: "Repay a Rillo loan",
      description:
        "Repay one of the loans this agent took on its Rillo line, from this agent's own balance. Amount in display units; it may be part of what is owed, never more. Repaying by the due time counts as on time for the owner's ME ID. Set preview to true to simulate without sending.",
      inputSchema: z.object({
        loan_id: z.number().int().positive().describe("The loan id, from rillo_loans"),
        amount: z.string().describe('Amount in display units, e.g. "0.0505"'),
        preview: z.boolean().optional().describe("Simulate only; send nothing"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ loan_id, amount, preview }) => {
      const cfg = await rillo.config();
      const d = cfg.denom;
      let base;
      try {
        base = parse(amount, d);
      } catch (e) {
        return fail(`Not sent: ${e.message}.`);
      }
      const loan = await rillo.loan(loan_id).catch(() => null);
      const why = refuseRepay(loan, agent, base);
      if (why) {
        if (typeof why === "string") return fail(`Not sent: ${why}.`, { reason: why });
        return fail(`Not sent: loan #${loan_id} owes ${show(why.owed, d)}; ${show(base, d)} is more than that.`, { owed: why.owed.toString() });
      }
      const msgs = [execMsg(agent, contract, { repay: { loan_id } }, [{ denom: d, amount: base.toString() }])];
      const res = await simulateAndSend(sender, msgs, "rillo mcp: repay", { send: false });
      if (res.refused) return fail(`Not sent: the contract would refuse it (${res.refused}).`, { refused: res.refused });
      // the network fee is paid on top, so the balance must cover both
      const feeAmt = BigInt(res.fee.amount[0].amount);
      const bal = await lcd.balance(agent, d);
      const need = base + (res.fee.amount[0].denom === d ? feeAmt : 0n);
      if (bal < need) return fail(`Not sent: this agent holds ${show(bal, d)}; repaying ${show(base, d)} plus the network fee needs ${show(need, d)}.`);
      if (preview) return text(`Preview only, nothing sent. Repaying ${show(base, d)} on loan #${loan_id} would succeed. Network fee about ${res.fee.amount[0].amount}${res.fee.amount[0].denom}.`, { ok: true, preview: true });
      const sent = await sender.broadcast(msgs, res.fee, "rillo mcp: repay");
      if (sent.pending) return fail(`Sent, but not yet included in a block: ${txLink(sent.hash)}. Check rillo_loans before repaying again.`, { hash: sent.hash, pending: true });
      if (sent.code !== 0) return fail(`Sent, but it failed on chain (code ${sent.code}): ${sent.rawLog}. Nothing was repaid. ${txLink(sent.hash)}`, { hash: sent.hash });
      const paid = BigInt(wasmAttr(sent.events, "paid") ?? base);
      const remaining = BigInt(wasmAttr(sent.events, "remaining") ?? 0);
      const closed = wasmAttr(sent.events, "closed") === "true";
      const onTime = wasmAttr(sent.events, "on_time") === "true";
      log.info(`repaid ${show(paid, d)} on loan ${loan_id}: ${sent.hash}`);
      return text(
        [
          `Repaid ${show(paid, d)} on loan #${loan_id}.`,
          closed ? `The loan is closed${onTime ? ", on time: it counts in the owner's favour" : ", late: the owner's ME ID drops a tier"}.` : `Still owed: ${show(remaining, d)}.`,
          `Transaction: ${txLink(sent.hash)}`,
        ].join("\n"),
        { ok: true, loan_id, paid: paid.toString(), remaining: remaining.toString(), closed, on_time: onTime, hash: sent.hash },
      );
    },
  );

  register(
    "rillo_loans",
    {
      title: "Loans on the Rillo line",
      description: "The loans this agent has taken on its Rillo line: amount, what is still owed, due time and status. Read-only.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      const r = await read();
      if (!r.line) return fail(statusWords(r));
      const d = r.cfg.denom;
      const loans = (await rillo.loansByDid(r.line.did)).filter((l) => l.agent === agent);
      if (!loans.length) return text("This agent has no loans on its line yet.", { ok: true, loans: [] });
      const rows = loans.map((l) => {
        const owed = BigInt(l.principal) + BigInt(l.fee) - BigInt(l.repaid);
        const due = secs(l.due_at);
        // a closed loan says how it closed: an agent reading its own history must see the late ones
        const closedLate = l.closed_at && secs(l.closed_at) > due;
        const when =
          l.status === "repaid" ? (closedLate ? "repaid late" : "repaid on time")
          : l.status === "recovered" ? "defaulted, then repaid"
          : l.status === "defaulted" ? "defaulted, unpaid: the owner's ME ID is frozen until it is repaid"
          : l.status !== "active" ? l.status
          : due >= r.now ? `due ${iso(due)} (in ${inWords(due - r.now)})` : `overdue since ${iso(due)}`;
        return { id: l.id, principal: l.principal, owed: owed.toString(), status: l.status, due_at: iso(due), words: `#${l.id}: ${show(l.principal, d)} borrowed, ${show(owed, d)} owed, ${when}` };
      });
      return text(rows.map((x) => x.words).join("\n"), { ok: true, loans: rows.map(({ words, ...x }) => x) });
    },
  );

  return { server, tools };
}

async function main() {
  const args = process.argv.slice(2);
  const val = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
  for (const f of ["--contract", "--key-file", "--session-cap", "--agent"]) {
    if (args.includes(f) && (!val(f) || val(f).startsWith("--"))) throw new Error(`${f} needs a value`);
  }
  const log = makeLog(process.stderr);
  guardProcess(log);
  const lcd = new Lcd();
  await assertTestnet(lcd);
  const contract = val("--contract") ?? process.env.RILLO_CONTRACT;
  if (args.includes("--check")) {
    await checkLcd(lcd, log);
    const agent = val("--agent") ?? process.env.RILLO_AGENT_ADDRESS;
    if (agent) {
      const id = await lcd.meId(agent);
      log.info(`agent ${agent}: ${id ? `holds ME ID ${id.did} (an agent key normally holds none)` : "holds no ME ID, as an agent key should"}; balance ${show(await lcd.balance(agent, "umec"), "umec")}`);
    }
    if (!contractOrNote(contract, log, "the agent's line")) return;
  }
  if (!contract) throw new Error("no contract: pass --contract me1... or set RILLO_CONTRACT");
  const rillo = new Rillo(lcd, contract);
  const cfg = await rillo.config();
  const capArg = val("--session-cap") ?? process.env.RILLO_SESSION_CAP;
  const sessionCap = capArg ? parse(capArg, cfg.denom) : null;

  if (args.includes("--check")) {
    const agent = val("--agent") ?? process.env.RILLO_AGENT_ADDRESS;
    log.info(`check mode: read-only, no key loaded. contract ${contract}, denom ${cfg.denom}, fee ${cfg.fee_bps} bps`);
    if (!agent) {
      log.info("no --agent given: config read OK; pass --agent me1... to see that agent's line");
      return;
    }
    const { tools } = createRilloServer({ lcd, contract, sender: null, agent, sessionCap, log });
    log.info((await tools.rillo_line_status({})).content[0].text);
    return;
  }

  if (args.includes("--watch")) {
    const agent = val("--watch");
    if (!/^me1[0-9a-z]{38,58}$/.test(agent ?? "")) throw new Error("--watch needs the agent's address: --watch me1...");
    log.info(`rillo mcp, read-only: agent ${agent} on ${contract}; no key loaded, no write tools`);
    const { server } = createRilloServer({ lcd, contract, sender: null, agent, sessionCap, log, readOnly: true });
    await server.connect(new StdioServerTransport());
    return;
  }

  // stdin is the protocol, so the key comes from a private key file or the secret variable, never a prompt
  const key = await loadKey("agent", { interactive: false, keyFile: val("--key-file") ?? process.env.RILLO_AGENT_KEY_FILE });
  const agent = key.address;
  const line = await rillo.agentLine(agent);
  if (line && line.owner === agent) throw new Error("this key is the line's owner; the MCP server signs only with the agent's own key");
  const id = await lcd.meId(agent);
  if (line && id && id.did === line.did) throw new Error("this key holds the owner's ME ID; the MCP server signs only with the agent's own key");
  const sender = await liveSender(key.wallet, agent);
  log.info(`rillo mcp: agent ${agent} on ${contract}${line ? `, line of ${show(line.cap, cfg.denom)}` : ", no line yet"}${sessionCap !== null ? `, per-connection spend cap ${show(sessionCap, cfg.denom)}` : ""}`);
  const { server } = createRilloServer({ lcd, contract, sender, agent, sessionCap, log });
  await server.connect(new StdioServerTransport());
}

if (import.meta.url === `file://${process.argv[1]}`) await runMain(main, makeLog(process.stderr));
