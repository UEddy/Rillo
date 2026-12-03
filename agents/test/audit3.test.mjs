// Third hostile audit: how the agent-side tooling uses the accept step. Both tests FAIL
// on the current code. Proofs only; nothing is fixed here.
//
//   cd agents && node --experimental-strip-types --no-warnings --import ./test/ts-resolve.mjs --test test/audit3.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, ADDR, DID, MEC } from "./fixture.mjs";
import { createRilloServer } from "../mcp/server.mjs";

const SQUATTER = "me1squatter00000000000000000000000000000000";

async function setup(t) {
  const f = await fixture();
  t.after(() => f.close());
  // any testnet ME ID at level 2 (free on ME's faucet page)
  f.chain.meIds.set(SQUATTER, { did: "did:me:squatter", active: true, level: 2 });
  f.chain.balances.set(SQUATTER, BigInt(MEC(1)));
  await f.call(ADDR.lender, { deposit: { tranche: "senior" } }, f.umec(MEC(0.5)));
  await f.call(ADDR.lender, { deposit: { tranche: "first_loss" } }, f.umec(MEC(0.5)));
  const { tools } = createRilloServer({ lcd: f.lcd, contract: f.chain.contract, sender: f.chain.sender(ADDR.agent), agent: ADDR.agent, log: f.log });
  return { ...f, tools };
}

// C7a. demo/run.mjs:632 accepts with `rillo_accept_line({})`, no did. One stranger's
// offer to the demo agent's (public) address makes that step refuse ("2 offers are
// waiting"), so the recorded run can't get past the accept step until the stranger's
// offer lapses or the agent rejects it; the stranger can re-offer at will.
test("C7a: a stranger's offer does not block the demo's accept step", async (t) => {
  const { call, tools } = await setup(t);
  await call(SQUATTER, { open_agent_line: { agent: ADDR.agent, cap: "1", expires_at: null } });
  await call(ADDR.borrower, { open_agent_line: { agent: ADDR.agent, cap: MEC(0.05), expires_at: null } }); // demo step open_agent_line
  const res = await tools.rillo_accept_line({ did: DID }); // what demo/run.mjs now sends: the borrower's ME ID
  assert.ok(!res.isError, `the demo's accept step refused: ${res.content[0].text}`);
});

// C7b. With a single offer waiting, rillo_accept_line without did accepts it whoever made
// it (agents/mcp/server.mjs:149-153). An agent told "accept your line" before its owner's
// offer lands ends up bound to the squatter's ME ID; once it borrows, it can't take its
// owner's line until that debt is repaid (exec_accept_line LineExists).
test("C7b: rillo_accept_line without did does not accept a stranger's offer", async (t) => {
  const { call, tools } = await setup(t);
  await call(SQUATTER, { open_agent_line: { agent: ADDR.agent, cap: MEC(0.05), expires_at: null } });
  const res = await tools.rillo_accept_line({});
  assert.ok(res.isError || res.structuredContent.did === DID, `the agent accepted ${res.structuredContent.did}, not its owner's ${DID}`);
});
