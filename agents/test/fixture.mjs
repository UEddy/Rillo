// A fresh mock chain for a test: the app's typed mock config (the demo copy's
// settings: 0.2/0.5/1/2 MEC ladder, 1% fee, 600 s term, 300 s grace, 120 s
// auto-repay window), its sample borrower's ME ID, and one key per role.

import { mockConfig, mockMeIds, MOCK } from "../../app/src/contract/mock.ts";
import { MockChain } from "./mock-chain.mjs";
import { startMockLcd } from "./mock-lcd.mjs";
import { Lcd } from "../lib/lcd.mjs";
import { execMsg } from "../lib/chain.mjs";
import { makeLog } from "../lib/redact.mjs";

export const ADDR = {
  borrower: MOCK.borrower,
  agent: MOCK.agent,
  lender: MOCK.lender,
  keeper: MOCK.keeper,
  underwriter: "me1underwriter000000000000000000000000000",
  admin: "me1admin00000000000000000000000000000000000",
  keeper2: "me1keeper2000000000000000000000000000000000",
};
export const DID = mockMeIds[MOCK.borrower].did;
export const MEC = (m) => String(Math.round(m * 1e8));

export async function fixture() {
  const chain = new MockChain({
    cfg: { ...mockConfig, underwriter: ADDR.underwriter, admin: ADDR.admin, treasury: ADDR.admin },
    meIds: { [ADDR.borrower]: mockMeIds[MOCK.borrower] },
    balances: { [ADDR.lender]: MEC(5), [ADDR.borrower]: MEC(2), [ADDR.agent]: MEC(1), [ADDR.keeper]: MEC(1), [ADDR.keeper2]: MEC(1), [ADDR.underwriter]: MEC(1) },
  });
  const lcdServer = await startMockLcd(chain);
  const lcd = new Lcd(lcdServer.url);
  const lines = [];
  const log = makeLog({ write: (s) => lines.push(s) });
  const call = async (who, msg, funds = []) => {
    const s = chain.sender(who);
    const r = await s.broadcast([execMsg(who, chain.contract, msg, funds)], { amount: [{ denom: "umec", amount: "10000" }], gas: "300000" }, "test");
    if (r.code !== 0) throw new Error(`${Object.keys(msg)[0]} failed: ${r.rawLog}`);
    return r;
  };
  const umec = (amount) => [{ denom: "umec", amount: String(amount) }];
  return { chain, lcd, lcdServer, log, lines, call, umec, close: () => lcdServer.close() };
}
