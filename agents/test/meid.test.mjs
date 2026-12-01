// The agents read ME IDs the way the contract does (meid.rs parse_did_response): an
// ME ID counts only if the chain says it is bound to the address asked about.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, ADDR, DID } from "./fixture.mjs";

test("an old address left behind by an ME ID re-bind has no ME ID", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.lcd.meId(ADDR.borrower)).did, DID);
    // ME re-binds the ME ID: the old address still resolves, but names the new one
    f.chain.meIds.set(ADDR.borrower, { ...f.chain.meIds.get(ADDR.borrower), boundTo: ADDR.lender });
    assert.equal(await f.lcd.meId(ADDR.borrower), null);
    assert.equal(await f.lcd.meId(ADDR.keeper), null, "no ME ID at all");
  } finally {
    f.close();
  }
});
