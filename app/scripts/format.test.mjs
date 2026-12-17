// A guard against passing a formatter straight to .map(): .map(mecNumber) hands each item's index in as
// mecNumber's maxFrac, so the first item got 0 decimals, "0".repeat(-1) threw, and the whole Score screen
// stayed blank (caught 2026-12-17 before it reached main). npm run test:format
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const files = [];
const walk = (d) => readdirSync(d).forEach((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.tsx?$/.test(n) && files.push(join(d, n))));
walk(new URL("../src", import.meta.url).pathname);

// every function in src/lib/format.ts whose second parameter is optional
const formatters = [...readFileSync(new URL("../src/lib/format.ts", import.meta.url), "utf8").matchAll(/export (?:function (\w+)\([^,)]+,\s*\w+\s*[=?]|const (\w+) = \([^,)]+,\s*\w+\s*[=?])/g)].map((m) => m[1] ?? m[2]);

test("format.ts has formatters with an optional second argument (the guard below has something to guard)", () => {
  assert.ok(formatters.includes("mecNumber") && formatters.includes("mec"), formatters.join(", "));
});

test("no such formatter is passed by reference to .map() (the index would become its second argument)", () => {
  const re = new RegExp(`\\.map\\((${formatters.join("|")})\\)`, "g");
  const bad = files.flatMap((f) => [...readFileSync(f, "utf8").matchAll(re)].map((m) => `${f.replace(/.*\/src\//, "src/")}: ${m[0]}`));
  assert.deepEqual(bad, []);
});
