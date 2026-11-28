// Load the built app on a throttled mid-range phone profile and report
// FCP, LCP, CLS, long-task time and bytes. node scripts/perf.mjs [baseUrl] [route]
// Profile: 4x CPU slowdown, DevTools "Fast 3G" (562.5 ms RTT, 1.44 Mbps down, 675 kbps up), 360x780.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const base = process.argv[2] ?? "http://localhost:4173/";
const route = process.argv[3] ?? "#/";
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const p = await ctx.newPage();
const cdp = await ctx.newCDPSession(p);
await cdp.send("Network.enable");
await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 562.5, downloadThroughput: (1.44 * 1024 * 1024) / 8, uploadThroughput: (675 * 1024) / 8 });
await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
await p.addInitScript(() => {
  window.__m = { cls: 0, lcp: 0, longtasks: 0 };
  new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.__m.cls += e.value; })).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((l) => { const e = l.getEntries().at(-1); window.__m.lcp = e.startTime; window.__m.lcpEl = e.element?.tagName + "." + (e.element?.className ?? ""); }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((l) => l.getEntries().forEach((e) => (window.__m.longtasks += Math.max(0, e.duration - 50)))).observe({ type: "longtask", buffered: true });
});
let bytes = 0;
p.on("response", async (r) => {
  const h = await r.allHeaders().catch(() => ({}));
  bytes += Number(h["content-length"] ?? 0);
});
const t0 = Date.now();
await p.goto(base + route, { waitUntil: "load" });
const loadMs = Date.now() - t0;
await p.waitForTimeout(4000);
const m = await p.evaluate(() => {
  const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0;
  const nav = performance.getEntriesByType("navigation")[0];
  const res = performance.getEntriesByType("resource").map((r) => ({ n: r.name.split("/").pop(), kb: Math.round(r.transferSize / 102.4) / 10, t: Math.round(r.responseEnd) }));
  return { fcp: Math.round(fcp), lcp: Math.round(window.__m.lcp), lcpEl: window.__m.lcpEl, cls: Number(window.__m.cls.toFixed(4)), longTaskMs: Math.round(window.__m.longtasks), domInteractive: Math.round(nav.domInteractive), res };
});
console.log(JSON.stringify({ route, loadMs, ...m }, null, 1));
await b.close();
