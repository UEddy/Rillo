// The Pool screen's calculator against the README's worked numbers ("The arithmetic, with the real settings").
import { test } from "node:test";
import assert from "node:assert/strict";
import { economics } from "../src/contract/terms.ts";

const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);

test("full use, first-loss at its 10% minimum: about 23%, 59% and 20% a year", () => {
  const e = economics(1000, 10, 100);
  near(e.yearlyOnLentPct, 23.46, 0.01);
  near(e.firstLossApyPct, 58.66, 0.01);
  near(e.seniorApyPct, 19.55, 0.01);
});

test("half the pool lent out halves both", () => {
  const full = economics(1000, 10, 100);
  const half = economics(1000, 10, 50);
  near(half.firstLossApyPct, full.firstLossApyPct / 2, 1e-9);
  near(half.seniorApyPct, full.seniorApyPct / 2, 1e-9);
});

test("about one full default in 110 loans breaks even", () => {
  near(economics(1000, 10, 100).breakEvenLoansPerDefault, 111.1, 0.1);
});

test("a 1,000 USDT pool needs 104.5 of first-loss for one tier-0 default and 145 for ten", () => {
  assert.equal(economics(1000, 10.45, 100).tier0Defaults, 1);
  assert.equal(economics(1000, 14.5, 100).tier0Defaults, 10);
  assert.equal(economics(1000, 10, 100).tier0Defaults, 0);
});
