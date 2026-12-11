// The LCD client's retries: which failures are answers, which are the gateway, and how long it keeps trying.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Lcd } from "../lib/lcd.mjs";

const NGINX_403 = "<html>\r\n<head><title>403 Forbidden</title></head>\r\n<body>\r\n<center><h1>403 Forbidden</h1></center>\r\n</body>\r\n</html>\r\n";
const answers = (...rs) => {
  let i = 0;
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    const [status, body] = rs[Math.min(i++, rs.length - 1)];
    return { ok: status === 200, status, text: async () => body };
  };
  return { fetch, calls };
};
const noWait = { wait: async () => {} };

test("a gateway 403 (an HTML page) and a 429 are retried until the LCD answers", async () => {
  const { fetch, calls } = answers([403, NGINX_403], [429, "slow down"], [403, NGINX_403], [200, '{"ok":1}']);
  assert.deepEqual(await new Lcd("https://lcd.invalid", fetch).get("/x", noWait), { ok: 1 });
  assert.equal(calls.length, 4);
});

test("a gateway 403 that never ends fails after the last try, saying so", async () => {
  const { fetch, calls } = answers([403, NGINX_403]);
  await assert.rejects(new Lcd("https://lcd.invalid", fetch).get("/x", noWait), /HTTP 403/);
  assert.equal(calls.length, 6);
});

test("a real answer is not retried: 404, a 400 from the LCD, a contract query error", async () => {
  for (const r of [[404, '{"code":5,"message":"not found"}'], [400, '{"code":3,"message":"bad"}'], [500, '{"message":"query wasm contract failed: loan not found"}']]) {
    const { fetch, calls } = answers(r);
    await assert.rejects(new Lcd("https://lcd.invalid", fetch).get("/x", noWait));
    assert.equal(calls.length, 1, `HTTP ${r[0]} was retried`);
  }
});

test("other 5xx and network errors are retried", async () => {
  const { fetch, calls } = answers([502, "bad gateway"], [200, '{"ok":2}']);
  assert.deepEqual(await new Lcd("https://lcd.invalid", fetch).get("/x", noWait), { ok: 2 });
  assert.equal(calls.length, 2);
});
