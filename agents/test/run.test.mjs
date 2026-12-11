// The full simulated run: every agent against the mock LCD (HTTP) and the mock
// chain, through the same code paths the live agents use.
//
// Story: a lender funds the pool; the borrower gives an AI agent a 0.05 MEC line;
// the agent borrows through the MCP server, harder and harder; the underwriter
// lowers the borrower's cap, with a validated on-chain reason; the keeper
// auto-repays one loan from the vault and marks the other defaulted; the borrower
// recovers; after a quiet term the underwriter clears its own cap; the agent
// borrows and repays again through MCP.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixture, ADDR, DID, MEC } from "./fixture.mjs";
import { underwrite } from "../underwriter/run.mjs";
import { keep } from "../keeper/run.mjs";
import { Journal, lock } from "../keeper/journal.mjs";
import { createRilloServer } from "../mcp/server.mjs";
import { wasmAttr } from "../lib/chain.mjs";
import { parse } from "../lib/units.mjs";

const tmp = () => mkdtempSync(join(tmpdir(), "rillo-keeper-"));

/** A model endpoint stub: answers with `text` and records what it was asked. */
function modelStub(text) {
  const asked = [];
  const fetchImpl = async (url, init) => {
    asked.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ choices: [{ message: { content: typeof text === "function" ? text(asked.length) : text } }] }), { status: 200 });
  };
  return { fetchImpl, asked, model: { baseUrl: "https://model.invalid/v1", model: "test-model", apiKey: "sk-test-not-a-real-key-000000" } };
}

test("full simulated run: underwriter, keeper and MCP server on the mock chain", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { chain, lcd, log, call, umec } = f;
  const contract = chain.contract;

  // ----- setup: lender funds both layers, borrower opens a 0.05 MEC line for the agent
  await call(ADDR.lender, { deposit: { tranche: "senior" } }, umec(MEC(0.5)));
  await call(ADDR.lender, { deposit: { tranche: "first_loss" } }, umec(MEC(0.5)));
  await call(ADDR.borrower, { open_agent_line: { agent: ADDR.agent, cap: MEC(0.05), expires_at: null } });

  // ----- the agent uses its line through the MCP server
  const { tools } = createRilloServer({ lcd, contract, sender: chain.sender(ADDR.agent), agent: ADDR.agent, log });
  // the line is only an offer until the agent accepts it: nothing can be borrowed yet
  const pending = await tools.rillo_line_status({});
  assert.match(pending.content[0].text, /Offers waiting for it to accept/);
  assert.ok((await tools.rillo_borrow({ amount: "0.01" })).isError);
  const acc = await tools.rillo_accept_line({ did: DID });
  assert.ok(!acc.isError, acc.content[0].text);
  assert.match(acc.content[0].text, /^Accepted\. The line from ME ID/);
  assert.ok((await tools.rillo_accept_line({ did: DID })).isError, "a live line can't be accepted again");
  const status = await tools.rillo_line_status({});
  assert.equal(status.structuredContent.available, MEC(0.05), "available = the line's room (owner and pool have more)");
  assert.match(status.content[0].text, /Available to borrow now: 0\.05 MEC/);

  const preview = await tools.rillo_borrow({ amount: "0.01", preview: true });
  assert.ok(!preview.isError);
  assert.match(preview.content[0].text, /Preview only, nothing sent/);
  assert.equal(chain.loans.size, 0, "a preview sends nothing");

  const b1 = await tools.rillo_borrow({ amount: "0.01" });
  assert.ok(!b1.isError, b1.content[0].text);
  assert.match(b1.content[0].text, /Borrowed 0\.01 MEC\. It has been sent to/);
  assert.match(b1.content[0].text, /owes 0\.0101 MEC \(principal 0\.01 MEC \+ fee 0\.0001 MEC\)/);
  chain.advance(30);
  const b2 = await tools.rillo_borrow({ amount: "0.035" });
  assert.ok(!b2.isError, b2.content[0].text);

  // over the line: refused before it ever reaches the chain
  const before = chain.broadcasts;
  const over = await tools.rillo_borrow({ amount: "0.01" });
  assert.ok(over.isError);
  assert.match(over.content[0].text, /^Not sent:/);
  assert.equal(chain.broadcasts, before, "nothing broadcast for a refused borrow");

  // ----- the underwriter: the line is 90% used and borrowing is rising -> lower the cap
  const said = "Cap lowered to 0.15 MEC from 0.2 MEC: the agent line is 90% used and its borrowing rose from 0.01 MEC to 0.035 MEC.";
  const m = modelStub(said);
  const uw = await underwrite({ lcd, contract, me: ADDR.underwriter, sender: chain.sender(ADDR.underwriter), model: m.model, mode: "live", log, fetchImpl: m.fetchImpl });
  assert.equal(uw.length, 1);
  assert.equal(uw[0].decision.action, "lower");
  assert.equal(uw[0].decision.cap, MEC(0.15), "75% of the 0.2 MEC tier-0 limit");
  assert.equal(uw[0].reasonSource, "model");
  // the model was given numbers only: no ME ID, no address
  const prompt = JSON.stringify(m.asked[0].body.messages);
  assert.ok(!prompt.includes(DID) && !prompt.includes("me1"), "the model never sees the ME ID or an address");
  const setCap = chain.txs.find((x) => wasmAttr(x.events, "action") === "rillo/set_cap");
  assert.equal(wasmAttr(setCap.events, "reason"), said, "the reason is on chain, word for word");
  assert.equal(wasmAttr(setCap.events, "by"), ADDR.underwriter);
  assert.equal(chain.records.get(DID).cap, BigInt(MEC(0.15)));

  // a second pass changes nothing and sends nothing
  const n = chain.broadcasts;
  const uw2 = await underwrite({ lcd, contract, me: ADDR.underwriter, sender: chain.sender(ADDR.underwriter), model: null, mode: "live", log });
  assert.equal(uw2[0].decision.action, "none");
  assert.equal(chain.broadcasts, n);

  // a key that isn't the contract's underwriter is refused at startup
  await assert.rejects(underwrite({ lcd, contract, me: ADDR.keeper, sender: chain.sender(ADDR.keeper), mode: "live", log }), /Refusing to run/);

  // ----- the keeper: vault covers loan 1; loan 2 will default
  await call(ADDR.borrower, { fund_vault: {} }, umec(MEC(0.0101)));
  const due1 = Number(BigInt(chain.loans.get(1).due_at) / 1_000_000_000n);
  chain.time = due1 - 100; // inside the 120 s window
  // before the window opens nothing happens; inside it, auto-repay
  const dir = tmp();
  const journal = new Journal(dir);
  const k1 = await keep({ lcd, contract, sender: chain.sender(ADDR.keeper), journal, mode: "live", log });
  assert.deepEqual(k1.map((a) => [a.kind, a.loanId, !!a.hash]), [["auto_repay", 1, true]]);
  assert.equal(chain.loans.get(1).status, "repaid");
  const l1 = chain.loans.get(1);
  assert.ok(BigInt(l1.closed_at) <= BigInt(l1.due_at), "auto-repaid inside the window is on time");
  // 0.01 of a 0.2 MEC limit is under half: on time, but too small to add to the score
  assert.equal(chain.records.get(DID).repaid_on_time, 0, "dust loans earn no score (contract.rs used_enough)");
  assert.equal(chain.vaults.get(DID), 0n);

  // running again sends nothing: the loan is repaid, loan 2 has no vault money and isn't past grace
  const n2 = chain.broadcasts;
  await keep({ lcd, contract, sender: chain.sender(ADDR.keeper), journal, mode: "live", log });
  assert.equal(chain.broadcasts, n2);

  // past loan 2's grace: two keepers on two machines at once (separate journals, separate keys)
  const due2 = Number(BigInt(chain.loans.get(2).due_at) / 1_000_000_000n);
  chain.time = due2 + 300 + 6;
  const [ka, kb] = await Promise.all([
    keep({ lcd, contract, sender: chain.sender(ADDR.keeper), journal, mode: "live", log }),
    keep({ lcd, contract, sender: chain.sender(ADDR.keeper2), journal: new Journal(tmp()), mode: "live", log }),
  ]);
  const defaults = chain.txs.filter((x) => x.code === 0 && wasmAttr(x.events, "action") === "rillo/default");
  assert.equal(defaults.length, 1, "exactly one MarkDefault lands");
  assert.equal(chain.records.get(DID).defaults, 1, "the record counts one default, not two");
  const outcomes = [...ka, ...kb].map((a) => (a.hash ? "sent" : a.refused ? "refused" : a.skipped ? "skipped" : a.failed ? "failed" : "?"));
  assert.ok(outcomes.includes("sent"));
  assert.equal(wasmAttr(defaults[0].events, "first_loss_absorbed"), MEC(0.035), "first-loss takes the whole loss");
  assert.equal(wasmAttr(defaults[0].events, "senior_absorbed"), "0");

  // the same keeper again: the journal says done, nothing re-sent
  const n3 = chain.broadcasts;
  await keep({ lcd, contract, sender: chain.sender(ADDR.keeper), journal, mode: "live", log });
  assert.equal(chain.broadcasts, n3);

  // on one machine, the lock lets one keeper in at a time
  const held = lock(dir);
  assert.ok(held);
  assert.equal(lock(dir), null, "a second keeper on the same machine waits");
  held.release();

  // ----- frozen: the underwriter leaves it; the MCP server says why it can't borrow
  const uw3 = await underwrite({ lcd, contract, me: ADDR.underwriter, sender: chain.sender(ADDR.underwriter), model: null, mode: "live", log });
  assert.equal(uw3[0].decision.action, "none");
  assert.match(uw3[0].decision.why, /frozen/);
  const frozen = await tools.rillo_borrow({ amount: "0.001" });
  assert.match(frozen.content[0].text, /Not sent: the owner's ME ID is frozen/);

  // ----- recovery, then a quiet term: the underwriter clears the cap it set
  const owed2 = 3_500_000n + 35_000n;
  await call(ADDR.borrower, { repay: { loan_id: 2 } }, umec(owed2));
  assert.equal(chain.loans.get(2).status, "recovered");
  chain.advance(Number(chain.cfg.loan_term_secs) + 10);
  const uw4 = await underwrite({ lcd, contract, me: ADDR.underwriter, sender: chain.sender(ADDR.underwriter), model: null, mode: "live", log });
  assert.equal(uw4[0].decision.action, "clear");
  assert.equal(uw4[0].reasonSource, "template");
  assert.equal(chain.records.get(DID).cap, null);
  const cleared = chain.txs.filter((x) => wasmAttr(x.events, "action") === "rillo/set_cap").pop();
  assert.equal(wasmAttr(cleared.events, "cap"), "none");
  assert.match(wasmAttr(cleared.events, "reason"), /^Cap of 0\.15 MEC cleared/);

  // ----- the agent borrows and repays through MCP
  const b3 = await tools.rillo_borrow({ amount: "0.01" });
  assert.ok(!b3.isError, b3.content[0].text);
  const id3 = b3.structuredContent.loan_id;
  const tooMuch = await tools.rillo_repay({ loan_id: id3, amount: "1" });
  assert.match(tooMuch.content[0].text, /owes 0\.0101 MEC; 1 MEC is more than that/);
  const notMine = await tools.rillo_repay({ loan_id: 999, amount: "0.01" });
  assert.match(notMine.content[0].text, /no loan with that id/);
  const paid = await tools.rillo_repay({ loan_id: id3, amount: "0.0101" });
  assert.ok(!paid.isError, paid.content[0].text);
  assert.match(paid.content[0].text, /Repaid 0\.0101 MEC on loan #3\.\nThe loan is closed, on time/);
  const loans = await tools.rillo_loans({});
  assert.deepEqual(
    loans.structuredContent.loans.map((l) => [l.id, l.status]),
    [
      [1, "repaid"],
      [2, "recovered"],
      [3, "repaid"],
    ],
  );
  // the words say how each closed: an agent must see its default even after it was repaid
  assert.match(loans.content[0].text, /^#2: .*defaulted, then repaid$/m);
  assert.match(loans.content[0].text, /^#3: .*repaid on time$/m);

  // every fee paid in the run respected the floor
  for (const x of chain.txs) assert.ok(BigInt(x.fee.amount[0].amount) >= 10_000n);
});

test("MCP session spend cap refuses before the chain", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { chain, lcd, log, call, umec } = f;
  await call(ADDR.lender, { deposit: { tranche: "senior" } }, umec(MEC(0.5)));
  await call(ADDR.lender, { deposit: { tranche: "first_loss" } }, umec(MEC(0.5)));
  await call(ADDR.borrower, { open_agent_line: { agent: ADDR.agent, cap: MEC(0.05), expires_at: null } });
  await call(ADDR.agent, { accept_agent_line: { did: DID } });
  const { tools } = createRilloServer({ lcd, contract: chain.contract, sender: chain.sender(ADDR.agent), agent: ADDR.agent, sessionCap: parse("0.015", "umec"), log });
  assert.ok(!(await tools.rillo_borrow({ amount: "0.01" })).isError);
  const n = chain.broadcasts;
  const r = await tools.rillo_borrow({ amount: "0.01" });
  assert.match(r.content[0].text, /more than you can borrow now \(0\.005 MEC, set by this connection's spend cap\)/);
  assert.equal(chain.broadcasts, n);
  const s = await tools.rillo_line_status({});
  assert.match(s.content[0].text, /This connection's spend cap leaves 0\.005 MEC/);
});

test("underwriter --check mode reads only: no key, no sends", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { chain, lcd, log, call, umec } = f;
  await call(ADDR.lender, { deposit: { tranche: "senior" } }, umec(MEC(0.5)));
  await call(ADDR.lender, { deposit: { tranche: "first_loss" } }, umec(MEC(0.5)));
  for (let i = 0; i < 3; i++) {
    await call(ADDR.borrower, { borrow: { amount: MEC(0.01) } });
    await call(ADDR.borrower, { repay: { loan_id: i + 1 } }, umec(MEC(0.0101)));
  }
  const n = chain.broadcasts;
  const out = await underwrite({ lcd, contract: chain.contract, me: undefined, sender: undefined, model: null, mode: "check", log });
  assert.equal(out[0].decision.action, "lower", "3 loans opened inside one term");
  assert.match(out[0].reason, /3 loans opened in 10 minutes/);
  assert.equal(chain.broadcasts, n);
});

test("the underwriter refuses a key that is also the contract's admin", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  f.chain.cfg.admin = ADDR.underwriter;
  await assert.rejects(
    underwrite({ lcd: f.lcd, contract: f.chain.contract, me: ADDR.underwriter, sender: f.chain.sender(ADDR.underwriter), mode: "live", log: f.log }),
    /also its admin/,
  );
});
