// Frame times while Rillo moves, on a throttled phone: 4x CPU slowdown, 360x780.
//   node scripts/fps.mjs [baseUrl]
// Phase 1: the landing sequence (first 2.4 s after load, including the render of the sections below the fold: hero entrance, staircase
// build, score count). Phase 2: the shift's sequence, once its ladder is on screen. Phase 3: scrolling through the pool scene.
// A frame over 16.7 ms misses 60 fps; over 33 ms is a visible stutter.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const base = process.argv[2] ?? "http://localhost:4173/";
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, reducedMotion: "no-preference" });
const p = await ctx.newPage();
const cdp = await ctx.newCDPSession(p);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
await p.addInitScript(() => {
  const w = window;
  w.__frames = [];
  let last = 0;
  const tick = (t) => {
    if (last) w.__frames.push(t - last);
    last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
const stats = (f) => {
  const s = [...f].sort((a, b) => a - b);
  const q = (k) => s[Math.min(s.length - 1, Math.floor(k * s.length))];
  return { frames: f.length, median: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), over16_7: f.filter((x) => x > 17.5).length, over33: f.filter((x) => x > 34).length };
};
await p.goto(base, { waitUntil: "load" });
await p.waitForTimeout(2400);
const lf = await p.evaluate(() => window.__frames.splice(0));
const landing = { ...stats(lf), long: lf.map((x, i) => [i, Math.round(lf.slice(0, i).reduce((a, c) => a + c, 0)), Math.round(x)]).filter((x) => x[2] > 34) };
// the shift: bring the ladder on screen and record its sequence
const sh = await p.evaluate(() => document.querySelector(".shift-scene .blocks").getBoundingClientRect().top + scrollY - innerHeight * 0.3);
await p.evaluate((y) => scrollTo(0, y), sh);
await p.evaluate(() => window.__frames.splice(0));
await p.waitForTimeout(2400);
const sf = await p.evaluate(() => window.__frames.splice(0));
const shift = { ...stats(sf), long: sf.map((x, i) => [i, Math.round(sf.slice(0, i).reduce((a, c) => a + c, 0)), Math.round(x)]).filter((x) => x[2] > 34) };
// scroll through the moment in small steps, as a thumb would
const top = await p.evaluate(() => document.querySelector(".pool-scene").getBoundingClientRect().top + scrollY - innerHeight);
await p.evaluate((y) => scrollTo(0, y), top);
await p.waitForTimeout(300);
await p.evaluate(() => window.__frames.splice(0));
for (let i = 0; i < 60; i++) {
  await p.mouse.wheel(0, 30);
  await p.waitForTimeout(16);
}
await p.waitForTimeout(200);
const scroll = stats(await p.evaluate(() => window.__frames.splice(0)));
console.log(JSON.stringify({ landing, shift, scroll }, null, 1));
await b.close();
