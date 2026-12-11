// Two checks on what the agents talk to and through:
// 1. Shapes: the mock chain answers every query with exactly the keys and value
//    types of the app's typed mock (whose types are generated from the contract's
//    own JSON schema, app/src/contract/types.ts). If the contract's shapes change,
//    regenerating the app's types breaks this test.
// 2. MCP: the server speaks the protocol over stdio streams (JSON-RPC, one message
//    per line): initialize, tools/list and tools/call, with nothing but protocol
//    messages on stdout.

import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { mockConfig, mockPool, mockCredit, mockLoans, mockLines, MOCK } from "../../app/src/contract/mock.ts";
import { fixture, ADDR, DID, MEC } from "./fixture.mjs";
import { createRilloServer } from "../mcp/server.mjs";

/** "string" | "number" | "boolean" | "null" | {..} | [..], recursively */
function shape(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return v.length ? [shape(v[0])] : [];
  if (typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape(v[k])]));
  return typeof v;
}
/** Same keys everywhere; where one side is null (an Option), any type matches. */
function sameShape(a, b, path = "") {
  if (a === "null" || b === "null") return;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (a.length && b.length) sameShape(a[0], b[0], path + "[]");
    return;
  }
  if (typeof a === "object" && typeof b === "object") {
    assert.deepEqual(Object.keys(a), Object.keys(b), `keys at ${path || "root"}`);
    for (const k of Object.keys(a)) sameShape(a[k], b[k], `${path}.${k}`);
    return;
  }
  assert.equal(a, b, `type at ${path}`);
}

test("the mock chain answers with the contract's exact query shapes", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { chain, call, umec } = f;
  await call(ADDR.lender, { deposit: { tranche: "senior" } }, umec(MEC(0.5)));
  await call(ADDR.lender, { deposit: { tranche: "first_loss" } }, umec(MEC(0.5)));
  await call(ADDR.borrower, { open_agent_line: { agent: ADDR.agent, cap: MEC(0.05), expires_at: null } });
  await call(ADDR.agent, { accept_agent_line: { did: DID } });
  await call(ADDR.borrower, { borrow: { amount: MEC(0.01) } });
  await call(ADDR.borrower, { repay: { loan_id: 1 } }, umec(MEC(0.0101)));
  sameShape(shape(chain.query({ config: {} })), shape(mockConfig));
  sameShape(shape(chain.query({ pool: {} })), shape(mockPool));
  sameShape(shape(chain.query({ credit: { did: DID } })), shape(mockCredit[MOCK.borrower]));
  sameShape(shape(chain.query({ loans_by_did: { did: DID } }).loans), shape(mockLoans[DID]));
  sameShape(shape(chain.query({ loans: {} }).loans), shape(mockLoans[DID]));
  sameShape(shape(chain.query({ agent_lines_by_did: { did: DID } }).lines), shape(mockLines[DID]));
  sameShape(shape(chain.query({ agent_line: { agent: ADDR.agent } })), shape(mockLines[DID][0]));
  assert.equal(typeof chain.query({ vault: { did: DID } }), "string", "Uint128 serialises as a string");
});

test("MCP over stdio: initialize, list the five tools, call one", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { chain, lcd, log, call, umec } = f;
  await call(ADDR.lender, { deposit: { tranche: "senior" } }, umec(MEC(0.5)));
  await call(ADDR.lender, { deposit: { tranche: "first_loss" } }, umec(MEC(0.5)));
  await call(ADDR.borrower, { open_agent_line: { agent: ADDR.agent, cap: MEC(0.05), expires_at: null } });
  await call(ADDR.agent, { accept_agent_line: { did: DID } });

  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const { server } = createRilloServer({ lcd, contract: chain.contract, sender: chain.sender(ADDR.agent), agent: ADDR.agent, log });
  await server.connect(new StdioServerTransport(stdin, stdout));
  t.after(() => server.close());

  let buf = "";
  const waiting = new Map();
  stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const lineText = buf.slice(0, i);
      buf = buf.slice(i + 1);
      const msg = JSON.parse(lineText); // anything but JSON-RPC on stdout would throw here
      assert.equal(msg.jsonrpc, "2.0");
      waiting.get(msg.id)?.(msg);
    }
  });
  let id = 0;
  const rpc = (method, params) =>
    new Promise((resolve) => {
      const n = ++id;
      waiting.set(n, resolve);
      stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n");
    });

  const init = await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(init.result.serverInfo.name, "rillo");
  assert.equal(init.result.protocolVersion, "2025-11-25");
  stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

  const list = await rpc("tools/list", {});
  const names = list.result.tools.map((x) => x.name).sort();
  assert.deepEqual(names, ["rillo_accept_line", "rillo_borrow", "rillo_line_status", "rillo_loans", "rillo_repay"]);
  const borrow = list.result.tools.find((x) => x.name === "rillo_borrow");
  assert.deepEqual(borrow.inputSchema.required, ["amount"]);
  assert.equal(list.result.tools.find((x) => x.name === "rillo_line_status").annotations.readOnlyHint, true);

  const st = await rpc("tools/call", { name: "rillo_line_status", arguments: {} });
  assert.match(st.result.content[0].text, /Available to borrow now: 0\.05 MEC/);
  const over = await rpc("tools/call", { name: "rillo_borrow", arguments: { amount: "0.06" } });
  assert.equal(over.result.isError, true);
  assert.match(over.result.content[0].text, /^Not sent:/);
  const bad = await rpc("tools/call", { name: "rillo_borrow", arguments: {} });
  assert.ok(bad.error || bad.result?.isError, "a call without an amount is rejected by the schema");
});

test("--watch: with no key, only the two read tools exist, and a write tool can't be called", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { chain, lcd, log, call, umec } = f;
  await call(ADDR.lender, { deposit: { tranche: "senior" } }, umec(MEC(0.5)));
  await call(ADDR.lender, { deposit: { tranche: "first_loss" } }, umec(MEC(0.5)));
  await call(ADDR.borrower, { open_agent_line: { agent: ADDR.agent, cap: MEC(0.05), expires_at: null } });
  await call(ADDR.agent, { accept_agent_line: { did: DID } });

  const { server, tools } = createRilloServer({ lcd, contract: chain.contract, sender: null, agent: ADDR.agent, log, readOnly: true });
  assert.deepEqual(Object.keys(tools).sort(), ["rillo_line_status", "rillo_loans"]);
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  await server.connect(new StdioServerTransport(stdin, stdout));
  t.after(() => server.close());
  const replies = [];
  stdout.on("data", (d) => String(d).trim().split("\n").forEach((l) => replies.push(JSON.parse(l))));
  const send = (id, method, params) => stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  const reply = async (id) => {
    for (let i = 0; i < 200 && !replies.find((r) => r.id === id); i++) await new Promise((r) => setTimeout(r, 10));
    return replies.find((r) => r.id === id);
  };
  send(1, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  await reply(1);
  stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  send(2, "tools/list", {});
  assert.deepEqual((await reply(2)).result.tools.map((x) => x.name).sort(), ["rillo_line_status", "rillo_loans"]);
  send(3, "tools/call", { name: "rillo_borrow", arguments: { amount: "0.01" } });
  const r = await reply(3);
  assert.ok(r.error || r.result?.isError, "a write tool is not there to call");
  send(4, "tools/call", { name: "rillo_line_status", arguments: {} });
  assert.match((await reply(4)).result.content[0].text, /Available to borrow now: 0\.05 MEC/);
});
