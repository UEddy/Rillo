// Checks the app's Meta Earth Wallet adapter against the extension's own request
// rules (read from Meta Earth Wallet 3.5.10's background script):
// - only these string fields pass for ContractExecution:
//   transactionType, initiatingAddress, contractAddress, msg, funds, memo
// - contractAddress: bech32 with prefix "me"
// - msg: a string that JSON.parse()s to non-null
// - funds (optional): a string that parses to [{denom, amount: digits}]
// Runs against the Vite dev server: node scripts/test-mewallet.mjs [http://localhost:5173/]
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const base = process.argv[2] ?? "http://localhost:5173/";
const b = await chromium.launch();
const p = await b.newPage();
await p.goto(base);
const out = await p.evaluate(async () => {
  const ALLOWED = ["transactionType", "initiatingAddress", "contractAddress", "msg", "funds", "memo"];
  const sent = [];
  let next = "ok";
  const parse = (s) => {
    const t = (s ?? "").trim();
    if (!t) return null;
    try {
      return JSON.parse(t);
    } catch {
      return null;
    }
  };
  window.meWallet = {
    async connect(p) {
      sent.push(["connect", p]);
      return { status: "success", addressList: ["me1pyf505zafcp6qyg9tdn5xyxyhqgsjxzpft6nlz"] };
    },
    async getAccount() {
      return {
        status: "success",
        addressList: [{ address: "me1pyf505zafcp6qyg9tdn5xyxyhqgsjxzpft6nlz", accountName: "A", isActive: true, avatar: 1, accountIndex: 0, type: "mnemonic" }],
      };
    },
    async requestTransaction(paramsStr) {
      sent.push(["requestTransaction", paramsStr]);
      const o = JSON.parse(paramsStr);
      const problems = [];
      for (const [k, v] of Object.entries(o)) {
        if (!ALLOWED.includes(k)) problems.push(`field ${k} would be dropped`);
        if (typeof v !== "string") problems.push(`field ${k} is not a string`);
      }
      if (o.transactionType !== "ContractExecution") problems.push("wrong transactionType");
      if (!/^me1[02-9ac-hj-np-z]{38,58}$/.test(o.contractAddress)) problems.push("contractAddress not bech32 me");
      if (parse(o.msg) === null) problems.push("msg not JSON");
      if ("funds" in o) {
        const f = parse(o.funds);
        if (!Array.isArray(f) || !f.every((c) => c && typeof c.denom === "string" && c.denom && /^\d+$/.test(String(c.amount)))) problems.push("funds invalid");
      }
      if (problems.length) return { status: "error", code: "TX_INVALID_PARAMS", message: problems.join("; ") };
      if (next === "cancel") return { status: "error", message: "cancelled" };
      if (next === "timeout") return { status: "error", code: "BRIDGE_REQUEST_TIMEOUT", message: "Bridge request timed out." };
      return { txHash: "A".repeat(64) };
    },
  };
  const w = await import("/src/wallet/wallets.ts");
  const s = await w.connectMeWallet();
  const res = { address: s.address };
  res.repay = await s.execute("me1gna7cw7h2jp9wmc0j6taz3jqk6njzdyxlgsu2ndq7l753qzwwwtsu0njqm", { repay: { loan_id: 7 } }, [{ denom: "umec", amount: "25250000" }], "rillo app: repay", 300000);
  res.borrow = await s.execute("me1gna7cw7h2jp9wmc0j6taz3jqk6njzdyxlgsu2ndq7l753qzwwwtsu0njqm", { borrow: { amount: "100" } }, [], "rillo app: borrow", 300000);
  next = "cancel";
  res.cancel = await s.execute("me1gna7cw7h2jp9wmc0j6taz3jqk6njzdyxlgsu2ndq7l753qzwwwtsu0njqm", { borrow: { amount: "1" } }, [], "m", 1).catch((e) => e.message);
  next = "timeout";
  res.timeout = await s.execute("me1gna7cw7h2jp9wmc0j6taz3jqk6njzdyxlgsu2ndq7l753qzwwwtsu0njqm", { borrow: { amount: "1" } }, [], "m", 1).catch((e) => e.message);
  res.sent = sent;
  return res;
});
console.log(JSON.stringify(out, null, 1));
const ok =
  out.repay === "A".repeat(64) &&
  out.borrow === "A".repeat(64) &&
  /cancelled/.test(out.cancel) &&
  /didn't answer in time/.test(out.timeout);
console.log(ok ? "PASS: requests match the extension's rules" : "FAIL");
await b.close();
process.exit(ok ? 0 : 1);
