// The ME Pass bridge (src/mepass/bridge.ts) against fake hosts built from ME's JSBridge
// guide, and the zip packer (scripts/pack-mepass.mjs). npm run test:mepass
import { test } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync, crc32 } from "node:zlib";
import { hostChannel, invokeAppFunction, call, getUser, pickUser, openExternal, BridgeError, AUTH_WORDS } from "../src/mepass/bridge.ts";
import { zip, problems, MAX_BYTES } from "./pack-mepass.mjs";

const ADDR = "me1pyf505zafcp6qyg9tdn5xyxyhqgsjxzpft6nlz";

/** A host that answers like the guide's examples. `answer(req)` returns the params to send back, or null for silence. */
function host(kind, answer = () => null) {
  const sent = [];
  const w = {};
  const deliver = (payload) => {
    sent.push(payload);
    const req = JSON.parse(payload);
    const params = answer(req);
    if (params) queueMicrotask(() => w.MeConnect({ method: req.method, params }));
  };
  if (kind === "flutter") w.flutter_inappwebview = { callHandler: (name, payload) => (assert.equal(name, "jsToApp"), deliver(payload)) };
  if (kind === "webkit") w.webkit = { messageHandlers: { jsToApp: { postMessage: deliver } } };
  if (kind === "jsToApp" || kind === "JSBright" || kind === "MyKotlinObject") w[kind] = { postMessage: deliver };
  return { w, sent };
}

// the guide's §5.1 fields, with every personal one filled in
const FULL = { result: true, token: "tok-SECRET-123", way: "IOS", langH5: "en_US", address: ADDR, nation: "XX", authNation: "YY", authStatus: "ADVANCED_AUTH", inviteCode: "INV", level: "3" };

test("channels are found in the guide's order", () => {
  assert.equal(hostChannel({}), null);
  assert.equal(hostChannel(host("flutter").w), "flutter");
  assert.equal(hostChannel(host("webkit").w), "webkit");
  for (const k of ["jsToApp", "JSBright", "MyKotlinObject"]) assert.equal(hostChannel(host(k).w), `android:${k}`);
  const both = { ...host("webkit").w, ...host("flutter").w };
  assert.equal(hostChannel(both), "flutter", "Flutter first");
});

test("the payload is a JSON string with params.method equal to method", () => {
  for (const k of ["flutter", "webkit", "jsToApp", "JSBright", "MyKotlinObject"]) {
    const h = host(k);
    assert.equal(invokeAppFunction("openLink", { type: "external", url: "https://www.mec.me/en-US" }, undefined, h.w), true);
    assert.equal(typeof h.sent[0], "string");
    const o = JSON.parse(h.sent[0]);
    assert.equal(o.method, "openLink");
    assert.equal(o.params.method, "openLink");
    assert.equal(o.params.type, "external");
  }
});

test("outside the host: errorFn runs, nothing throws, call() rejects as not-host", async () => {
  let ran = false;
  assert.equal(invokeAppFunction("getUserInfo", {}, () => (ran = true), {}), false);
  assert.ok(ran);
  await assert.rejects(call("getUserInfo", {}, 1000, {}), (e) => e instanceof BridgeError && e.kind === "not-host");
});

test("getUserInfo keeps the address and status only, on every channel", async () => {
  for (const k of ["flutter", "webkit", "jsToApp"]) {
    const h = host(k, (req) => ({ ...FULL, methodId: req.params.methodId }));
    const u = await getUser(h.w);
    assert.deepEqual(u, { address: ADDR, authStatus: "ADVANCED_AUTH" });
    assert.deepEqual(Object.keys(u).sort(), ["address", "authStatus"], "token, nation, authNation, inviteCode, level are dropped");
  }
});

test("answers under params.data are read too (guide §4.2)", async () => {
  const h = host("flutter", (req) => ({ result: true, methodId: req.params.methodId, data: { address: ADDR, authStatus: "NORMAL_AUTH", token: "t" } }));
  assert.deepEqual(await getUser(h.w), { address: ADDR, authStatus: "NORMAL_AUTH" });
});

test("a callback with another methodId is ignored, so the call times out", async () => {
  const h = host("flutter", () => ({ ...FULL, methodId: "/elsewhere20260101000000000" }));
  await assert.rejects(getUser(h.w, 50), (e) => e.kind === "timeout");
});

test("a silent host times out; a failing host is reported with its code", async () => {
  await assert.rejects(getUser(host("flutter").w, 50), (e) => e.kind === "timeout");
  const h = host("flutter", (req) => ({ result: false, methodId: req.params.methodId, code: "APP_BRIDGE_ERROR", message: "App Bridge call failed" }));
  await assert.rejects(getUser(h.w), (e) => e.kind === "host-error" && e.code === "APP_BRIDGE_ERROR");
});

test("a legacy host without methodId is accepted only when one call waits", async () => {
  const h = host("flutter", () => ({ ...FULL }));
  assert.equal((await getUser(h.w)).address, ADDR);
});

test("concurrent calls each get their own answer", async () => {
  let n = 0;
  const addrs = [ADDR, "me1h46k0aa5j90ttfd9rpdhfz0v50m76889hzyc8p"];
  const h = host("flutter", (req) => ({ result: true, methodId: req.params.methodId, address: addrs[n++], authStatus: "NO_AUTH" }));
  const [a, b] = await Promise.all([getUser(h.w), getUser(h.w)]);
  assert.deepEqual([a.address, b.address], addrs);
  const ids = h.sent.map((s) => JSON.parse(s).params.methodId);
  assert.notEqual(ids[0], ids[1]);
  assert.match(ids[0], /^\/rillo\d{20}$/);
});

test("an answer without a usable account address is refused", () => {
  for (const address of [undefined, "", "cosmos1abc", "me1short", ADDR.toUpperCase(), "me14hj2tavq8fpesdwxxcu44rty3hh90vhujrvcmstl4zr3txmfvw9sm8kmh7"])
    assert.throws(() => pickUser({ address, authStatus: "ADVANCED_AUTH" }), (e) => e.kind === "bad-answer", String(address));
});

test("unknown statuses are not passed through", () => {
  assert.equal(pickUser({ address: ADDR, authStatus: "SOMETHING_NEW" }).authStatus, "UNKNOWN");
  assert.equal(pickUser({ address: ADDR }).authStatus, "UNKNOWN");
  for (const k of Object.keys(AUTH_WORDS)) assert.ok(AUTH_WORDS[k].length > 0);
});

test("the bridge never logs or stores what ME Pass sends", async () => {
  const seen = [];
  const orig = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  for (const k of Object.keys(orig)) console[k] = (...a) => seen.push(a.join(" "));
  const writes = [];
  globalThis.localStorage = { setItem: (k, v) => writes.push([k, v]), getItem: () => null };
  globalThis.sessionStorage = globalThis.localStorage;
  try {
    const h = host("flutter", (req) => ({ ...FULL, methodId: req.params.methodId }));
    await getUser(h.w);
  } finally {
    Object.assign(console, orig);
    delete globalThis.localStorage;
    delete globalThis.sessionStorage;
  }
  assert.deepEqual(seen, []);
  assert.deepEqual(writes, []);
});

test("openExternal: https only; openLink type external inside the host, a new tab outside", () => {
  const h = host("flutter");
  openExternal("https://www.mec.me/en-US/faucet", h.w);
  assert.deepEqual(JSON.parse(h.sent[0]).params.type, "external");
  openExternal("javascript:alert(1)", h.w);
  assert.equal(h.sent.length, 1);
  const opened = [];
  openExternal("https://www.mec.me/en-US/faucet", { open: (...a) => opened.push(a) });
  assert.deepEqual(opened, [["https://www.mec.me/en-US/faucet", "_blank", "noopener"]]);
});

// ---------- the package ----------

/** Reads a zip back with a tiny parser: the entries' names and contents, checking CRCs. */
function unzip(buf) {
  const out = [];
  let i = 0;
  while (buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8), crc = buf.readUInt32LE(i + 14), size = buf.readUInt32LE(i + 18), n = buf.readUInt16LE(i + 26), x = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + n).toString("utf8");
    const body = buf.subarray(i + 30 + n + x, i + 30 + n + x + size);
    const data = method === 8 ? inflateRawSync(body) : Buffer.from(body);
    assert.equal(crc32(data) >>> 0, crc >>> 0, name);
    out.push({ name, data });
    i += 30 + n + x + size;
  }
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50, "end of central directory");
  assert.equal(buf.readUInt16LE(buf.length - 12), out.length);
  return out;
}

test("zip round-trips, stored and deflated, with stable bytes", () => {
  const entries = [
    { name: "index.html", data: Buffer.from("<!doctype html>" + "x".repeat(500)) },
    { name: "assets/a.js", data: Buffer.from([1, 2, 3]) },
  ];
  const z = zip(entries);
  assert.deepEqual(unzip(z).map((e) => [e.name, e.data.toString("hex")]), entries.map((e) => [e.name, e.data.toString("hex")]));
  assert.ok(zip(entries).equals(z), "same input, same bytes");
});

test("the packer refuses what must not ship", () => {
  const ok = [{ name: "index.html", data: Buffer.from('<script defer src="./assets/a.js"></script>') }];
  assert.deepEqual(problems(ok), []);
  assert.match(problems([{ name: "a.js", data: Buffer.from("") }]).join(), /no index.html/);
  assert.match(problems([...ok, { name: "assets/a.js.map", data: Buffer.from("") }]).join(), /must not ship/);
  assert.match(problems([{ name: "index.html", data: Buffer.from('<script src="/assets/a.js">') }]).join(), /root-absolute/);
  assert.equal(MAX_BYTES, 5_242_880);
});
