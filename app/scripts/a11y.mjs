// axe-core on every screen, light and dark, at 360 and 1280 px, and no sideways scroll at 360 px.
// node scripts/a11y.mjs [baseUrl]
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const axe = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const base = process.argv[2] ?? "http://localhost:4173/";
const ROUTES = ["", "?v=score", "?v=score&a=me1pyf505zafcp6qyg9tdn5xyxyhqgsjxzpft6nlz", "?v=score&a=me1gnzcuyxv8cpnarcdkyl5s723lm6gjaxe8vkq6f",
  "?v=score&a=me1v5mmlkcwth6fwmrdcm6fggtm788u7r302568c8", "?v=pool", "?v=run", "?v=borrow", "?v=lend", "?v=start", "?v=faq",
  // the live demo borrower and its linked EVM wallet (contract 0.4.0)
  "?v=score&a=me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6", "?v=score&a=me1ca92l7k03cmqnw4u00ksq2hl2zgc828pgywwph"];
const b = await chromium.launch();
let total = 0;
for (const scheme of ["light", "dark"]) {
  for (const width of [360, 1280]) {
    const ctx = await b.newContext({ viewport: { width, height: 800 }, colorScheme: scheme });
    const p = await ctx.newPage();
    for (const r of ROUTES) {
      await p.goto(base + r, { waitUntil: "networkidle" });
      await p.waitForTimeout(400);
      await p.addScriptTag({ content: axe });
      const res = await p.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"] })).violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, ex: v.nodes[0]?.target?.join(" "), why: v.nodes[0]?.failureSummary?.split("\n").slice(0, 3).join(" | ") })));
      const wide = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (wide > 0) res.push({ id: "horizontal-scroll", n: 1, why: `the page is ${wide}px wider than the ${width}px viewport` });
      if (res.length) {
        total += res.length;
        console.log(scheme, width, r, JSON.stringify(res, null, 0));
      }
    }
    await ctx.close();
  }
}
console.log(total ? `${total} violation groups` : "no axe violations");
await b.close();
