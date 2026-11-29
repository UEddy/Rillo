// Screenshots of every screen at phone and desktop widths (Playwright).
//   node scripts/shots.mjs [baseUrl] [outDir] [--dark]
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const base = process.argv[2] ?? "http://localhost:4173/";
const out = process.argv[3] ?? "shots";
const dark = process.argv.includes("--dark");
mkdirSync(out, { recursive: true });
const ROUTES = [
  ["home", ""],
  ["score-empty", "?v=score"],
  ["score-tier1", "?v=score&a=me1pyf505zafcp6qyg9tdn5xyxyhqgsjxzpft6nlz"],
  ["score-frozen", "?v=score&a=me1gnzcuyxv8cpnarcdkyl5s723lm6gjaxe8vkq6f"],
  ["score-noid", "?v=score&a=me1v5mmlkcwth6fwmrdcm6fggtm788u7r302568c8"],
  ["pool", "?v=pool"],
  ["run", "?v=run"],
  ["borrow", "?v=borrow"],
  ["lend", "?v=lend"],
  ["start", "?v=start"],
  ["faq", "?v=faq"],
];
const b = await chromium.launch();
for (const [tag, vp] of [["m360", { width: 360, height: 780 }], ["d1280", { width: 1280, height: 860 }]]) {
  const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1, colorScheme: dark ? "dark" : "light", reducedMotion: "reduce" });
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  for (const [name, hash] of ROUTES) {
    await p.goto(base + hash, { waitUntil: "networkidle" });
    await p.waitForTimeout(700);
    // the landing page renders its lower sections after the hero plays or on the first scroll
    await p.evaluate(() => window.scrollBy(0, 1));
    await p.waitForTimeout(400);
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.waitForTimeout(200);
    const wide = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    await p.screenshot({ path: `${out}/${name}-${tag}${dark ? "-dark" : ""}.png`, fullPage: true });
    console.log(tag, name, wide ? "HORIZONTAL OVERFLOW" : "ok");
  }
  // interaction states: the "what will happen" preview
  for (const [name, hash, input, button] of [
    ["borrow-preview", "?v=borrow", "#borrow-amt", "Check this loan"],
    ["lend-preview", "?v=lend", "#lend-amt", "Check this deposit"],
  ]) {
    await p.goto(base + hash, { waitUntil: "networkidle" });
    await p.waitForTimeout(500);
    // an open loan makes Repay the first tab; the preview is on Borrow
    if (name === "borrow-preview") await p.getByRole("tab", { name: "Borrow" }).click();
    await p.fill(input, "0.1");
    await p.getByRole("button", { name: button }).click();
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${out}/${name}-${tag}${dark ? "-dark" : ""}.png`, fullPage: true });
    console.log(tag, name, "ok");
  }
  if (errs.length) console.log("console errors:", errs.slice(0, 5));
  await ctx.close();
}
await b.close();
