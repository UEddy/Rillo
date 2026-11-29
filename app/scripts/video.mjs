// A short screen recording of the landing sequence and the scroll moment.
//   node scripts/video.mjs [baseUrl] [outDir]
// Writes landing-1440.webm, landing-390.webm and landing-360.webm (Playwright's recorder, VP8):
// the Before held, the Shift played out, then each After section with a pause to read.
import { createRequire } from "node:module";
import { mkdirSync, renameSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const base = process.argv[2] ?? "http://localhost:4173/";
const out = process.argv[3] ?? "shots/video";
mkdirSync(out, { recursive: true });
const b = await chromium.launch();
for (const [tag, vp] of [
  ["1440", { width: 1440, height: 900 }],
  ["390", { width: 390, height: 844 }],
  ["360", { width: 360, height: 780 }],
]) {
  const ctx = await b.newContext({ viewport: vp, reducedMotion: "no-preference", recordVideo: { dir: out, size: vp } });
  const p = await ctx.newPage();
  await p.goto(base, { waitUntil: "load" });
  const glide = async (px) => {
    for (let i = 0; i < px / 12; i++) {
      await p.mouse.wheel(0, 12);
      await p.waitForTimeout(16);
    }
  };
  // BEFORE: let it sit
  await p.waitForTimeout(2800);
  // to THE SHIFT, then let its sequence land
  await glide(await p.evaluate(() => document.querySelector(".shift-scene").getBoundingClientRect().top));
  await p.waitForTimeout(2800);
  // AFTER: a screen at a time, with a pause to read; the pool scene runs as it scrolls
  for (;;) {
    const left = await p.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY);
    if (left < 4) break;
    await glide(Math.min(vp.height, left));
    await p.waitForTimeout(1600);
  }
  const v = p.video();
  await ctx.close();
  renameSync(await v.path(), `${out}/landing-${tag}.webm`);
  console.log("wrote", `${out}/landing-${tag}.webm`);
}
await b.close();
