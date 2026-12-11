// End-to-end check of the mini-app package, in Chromium, loaded from a file URL (the
// strictest way ME Pass could serve the zip: an opaque origin). A fake host is injected
// the way ME's JSBridge guide describes ME Pass (window.flutter_inappwebview.callHandler
// ("jsToApp", payload), answers through window.MeConnect).
//
//   npm run build:mepass && node scripts/test-mepass-e2e.mjs [dist-mepass]
//
// Checks: the page renders from file://; getUserInfo is asked once and only the address
// and status show; nothing is written to storage; Borrow and Lend are gone; links inside
// Rillo route in the page; links out go through openLink "external"; outside ME Pass the
// page still works.
import { createRequire } from "node:module";
import { resolve } from "node:path";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const dir = resolve(process.argv[2] ?? new URL("../dist-mepass", import.meta.url).pathname);
const url = (q = "") => `file://${dir}/index.html${q}`;
const ADDR = "me1pyf505zafcp6qyg9tdn5xyxyhqgsjxzpft6nlz"; // the typed mock's borrower

const fakeHost = (addr) => `
  window.__sent = [];
  window.flutter_inappwebview = { callHandler(name, payload) {
    const req = JSON.parse(payload);
    window.__sent.push(req);
    if (req.method === "getUserInfo") setTimeout(() => window.MeConnect({ method: "getUserInfo", params: {
      result: true, methodId: req.params.methodId, token: "tok-SECRET-123", way: "ANDROID", langH5: "en_US",
      address: ${JSON.stringify(addr)}, nation: "XX", authNation: "YY", authStatus: "ADVANCED_AUTH", inviteCode: "INV", level: "3" } }), 60);
  } };
  const _set = Storage.prototype.setItem;
  window.__stored = [];
  Storage.prototype.setItem = function (k, v) { window.__stored.push([k, String(v)]); return _set.call(this, k, v); };
`;

const fails = [];
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) fails.push(what);
};

const b = await chromium.launch();
try {
  // inside ME Pass
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(fakeHost(ADDR));
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  // a contract query the chain refuses comes back as HTTP 500, which Chromium also logs as a console
  // error; those are listed apart and must be the one expected refusal (no ME ID on this address)
  const refused = [];
  p.on("response", (r) => {
    if (r.status() < 500) return;
    const m = /\/smart\/([^?]+)/.exec(r.url());
    refused.push(m ? Object.keys(JSON.parse(Buffer.from(decodeURIComponent(m[1]), "base64").toString()))[0] : r.url().includes("/metaearth/did/did?") ? "did" : r.url());
  });
  p.on("console", (m) => m.type() === "error" && !/^Failed to load resource: the server responded with a status of 500/.test(m.text()) && errors.push(m.text()));
  await p.goto(url());
  await p.waitForSelector(".mepass-id", { timeout: 10000 });
  check((await p.textContent("h1")) === "Your Rillo record", "home renders from a file URL");
  const id = await p.textContent(".mepass-id");
  check(id.includes("Advanced verification"), "ME Pass's verification status shows in words");
  check(!/tok-SECRET|INV\b|XX|YY/.test(await p.content()), "token, country, region and invite code never reach the page");
  await p.waitForSelector(".page .label", { timeout: 10000 });
  check((await p.textContent("body")).includes("Credit for"), "the address's testnet record shows below");
  const sent = await p.evaluate(() => window.__sent);
  check(sent.filter((r) => r.method === "getUserInfo").length === 1, "getUserInfo asked once");
  check(sent.every((r) => typeof r.params.methodId === "string" && r.params.method === r.method), "every call carries method and methodId");
  check(!sent.some((r) => r.method === "sendAuthSign" || r.method === "authSign"), "nothing asks for a signature");
  check((await p.evaluate(() => window.__stored)).every(([, v]) => !v.includes("me1") && !v.includes("tok")), "nothing from ME Pass is written to storage");
  const nav = await p.$$eval("nav a", (as) => as.map((a) => a.textContent));
  check(!nav.some((t) => /Borrow|Lend/.test(t)), "no Borrow or Lend in the menus");

  // a link inside Rillo routes in the page, without reloading
  await p.evaluate(() => (window.__alive = true));
  await p.click('.navlinks a[href="?v=pool"], #sheet a[href="?v=pool"]').catch(async () => {
    await p.click(".menubtn");
    await p.click('#sheet a[href="?v=pool"]');
  });
  await p.waitForFunction(() => document.querySelector("h1")?.textContent?.length, null, { timeout: 5000 });
  check(await p.evaluate(() => window.__alive === true && location.search === "?v=pool"), "Pool opens in the page (no reload) from a file URL");

  // a link out goes through openLink "external", and the page stays
  await p.goto(url());
  await p.waitForSelector(".mepass-id a[target=_blank]");
  await p.click(".mepass-id a[target=_blank]");
  await p.waitForTimeout(200);
  const out = (await p.evaluate(() => window.__sent)).filter((r) => r.method === "openLink");
  check(out.length === 1 && out[0].params.type === "external" && out[0].params.url.startsWith("https://www.explorer-testnet.me/"), "the explorer link opens through openLink external");
  check(p.url().startsWith("file://"), "the mini-app itself stays open");

  await p.goto(url("?v=borrow"));
  await p.waitForSelector("h1");
  check((await p.textContent("h1")) === "Read-only inside ME Pass", "?v=borrow shows the read-only notice");
  check(errors.length === 0, `no page errors${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
  check(refused.every((q) => q === "credit_by_address" || q === "did" || q === "agent_line"), `the only chain refusals are "no ME ID on this address" (the Did lookup and credit_by_address) and "not an agent" (agent_line)${refused.length ? ` (${refused.join(", ")})` : ""}`);
  await ctx.close();

  // a host that sends a bad address
  const bad = await b.newContext({ viewport: { width: 390, height: 844 } });
  await bad.addInitScript(fakeHost("not-an-address"));
  const q = await bad.newPage();
  await q.goto(url());
  await q.waitForSelector(".notice", { timeout: 10000 });
  check((await q.textContent("body")).includes("had no ME address"), "a bad answer is reported, with a way on");
  await bad.close();

  // outside ME Pass: the page still works
  const plain = await b.newContext({ viewport: { width: 390, height: 844 } });
  const r = await plain.newPage();
  await r.goto(url());
  await r.waitForSelector(".notice", { timeout: 10000 });
  check((await r.textContent("body")).includes("Open Rillo inside ME Pass"), "outside ME Pass: a plain notice, and the page works");
  await plain.close();
} finally {
  await b.close();
}
if (fails.length) {
  console.error(`\n${fails.length} failed`);
  process.exit(1);
}
console.log("\nall passed");
