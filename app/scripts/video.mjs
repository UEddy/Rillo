// A short screen recording of the landing sequence and the scroll moment.
//   node scripts/video.mjs [baseUrl] [outDir]
// Writes landing-1440.webm, landing-390.webm and landing-360.webm (Playwright's recorder, VP8).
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
  await p.waitForTimeout(2600);
  // scroll at a reading pace through the limits section and the default moment
  for (let i = 0; i < 320; i++) {
    await p.mouse.wheel(0, 14);
    await p.waitForTimeout(24);
  }
  await p.waitForTimeout(800);
  await p.waitForTimeout(1500);
  const v = p.video();
  await ctx.close();
  renameSync(await v.path(), `${out}/landing-${tag}.webm`);
  console.log("wrote", `${out}/landing-${tag}.webm`);
}
await b.close();
