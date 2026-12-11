// deploy/lib.mjs lcd(): the testnet gateway's 403 page and 429 are retried; the LCD's own answers are not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lcd } from "./lib.mjs";

const seq = (...rs) => {
  let i = 0;
  const f = async () => {
    f.calls++;
    const [status, body] = rs[Math.min(i++, rs.length - 1)];
    return { ok: status === 200, status, text: async () => body };
  };
  f.calls = 0;
  return f;
};
const wait = async () => {};

test("lcd retries a gateway 403 page and a 429, then returns the answer", async () => {
  const f = seq([403, "<html><head><title>403 Forbidden</title></head></html>"], [429, "slow"], [200, '{"a":1}']);
  assert.deepEqual(await lcd("/x", { fetchFn: f, wait }), { a: 1 });
  assert.equal(f.calls, 3);
});

test("lcd doesn't retry the LCD's own answers", async () => {
  for (const r of [[404, '{"code":5}'], [400, '{"code":3}'], [500, '{"message":"query wasm contract failed: x"}']]) {
    const f = seq(r);
    await assert.rejects(lcd("/x", { fetchFn: f, wait }), new RegExp(`HTTP ${r[0]}`));
    assert.equal(f.calls, 1);
  }
});

test("lcd gives up after six tries", async () => {
  const f = seq([502, "bad gateway"]);
  await assert.rejects(lcd("/x", { fetchFn: f, wait }), /HTTP 502/);
  assert.equal(f.calls, 6);
});
