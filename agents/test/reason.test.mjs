// The reason validator, the template, and the model path with its fallbacks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mockConfig } from "../../app/src/contract/mock.ts";
import { validateReason, factsFor, templateReason, writeReason, numbersIn, modelFromEnv, rolesFor, MAX_REASON } from "../underwriter/reason.mjs";

const cfg = mockConfig;
const lower = {
  action: "lower",
  did: "2611290001234",
  current: "20000000",
  ladder: "20000000",
  cap: "15000000",
  triggers: [
    { rule: "agent_line_strain", outstanding: 4_500_000n, lineCap: 5_000_000n, usedPct: 90, agentLoans: 2, windowSecs: 600, last: 3_500_000n, prev: 1_000_000n },
    { rule: "loan_burst", opened: 3, windowSecs: 600 },
    { rule: "late_repayments", late: 2, closed: 5 },
  ],
};
const clear = { action: "clear", did: "2611290001234", current: "15000000", ladder: "20000000", capNow: "15000000", clearAfterSecs: 600, triggers: [] };
const facts = factsFor(lower, cfg);

test("facts carry formatted figures and nothing identifying", () => {
  assert.deepEqual(facts, [
    "limit now: 0.2 MEC",
    "new cap: 0.15 MEC",
    "agent line used: 0.045 of 0.05 MEC (90%)",
    "agent loans in the last 10 minutes: 2, the latest 0.035 MEC after 0.01 MEC",
    "loans opened in the last 10 minutes: 3",
    "late repayments: 2 of the last 5 repaid loans",
  ]);
  assert.ok(!facts.join(" ").includes("2611290001234"));
});

test("numbersIn normalises", () => {
  assert.deepEqual(numbersIn("1,000.50 and 0.150 and 90%"), ["1000.5", "0.15", "90"]);
});

test("validator accepts a faithful sentence", () => {
  assert.equal(validateReason("Cap lowered to 0.15 MEC from 0.2 MEC: the agent line is 90% used and 3 loans opened in 10 minutes.", facts), null);
});

test("validator rejects any number not in the facts", () => {
  assert.match(validateReason("Cap lowered to 0.1 MEC.", facts), /0\.1 is not in the facts/);
  assert.match(validateReason("Cap lowered after 4 late repayments.", facts), /4 is not in the facts/);
  assert.match(validateReason("Borrower paid late in 2025.", facts), /2025/);
  assert.match(validateReason("Cap is 15,000,000 umec.", facts), /15000000/, "base units weren't given");
});

test("validator rejects number words not in the facts", () => {
  assert.match(validateReason("Cap halved after twice paying late.", facts) ?? "", /twice/);
  assert.match(validateReason("Cap lowered: three late loans.", facts), /three/);
});

test("validator rejects long, multi-line, empty, control characters and addresses", () => {
  assert.match(validateReason("x".repeat(MAX_REASON + 1), facts), /characters/);
  const longest = `Cap lowered to 0.15 MEC ${"x".repeat(MAX_REASON - 25)}.`;
  assert.equal(longest.length, MAX_REASON);
  assert.equal(validateReason(longest, facts), null);
  assert.match(validateReason("line one\nline two", facts), /more than one line/);
  assert.equal(validateReason("   ", facts), "empty");
  assert.match(validateReason("bad\u0007bell", facts), /control/);
  assert.match(validateReason("Lowered for me1pyf505zafcp6qyg9tdn5xyxyhqgsjxzpft6nlz.", facts), /address/);
});

test("validator rejects a cut-off answer: under four words, or no full stop at the end", () => {
  // the live failure: gemini-3.5-flash with a small max_tokens answered just "The"
  assert.match(validateReason("The", facts), /fewer than four words/);
  assert.match(validateReason("Cap lowered because", facts), /fewer than four words/);
  assert.match(validateReason("Cap lowered to 0.15 MEC from 0.2 MEC because the agent", facts), /full stop/);
  assert.equal(validateReason("Cap lowered to 0.15 MEC.", facts), null);
});

test("writeReason: an answer the model was cut off in falls back to the template", async () => {
  const cut = async () => new Response(JSON.stringify({ choices: [{ finish_reason: "length", message: { content: "The" } }] }));
  const r = await writeReason(lower, cfg, model, cut);
  assert.equal(r.source, "template");
  assert.match(r.rejected[0].complaint, /cut off/);
  const one = await writeReason(lower, cfg, model, answering("The"));
  assert.equal(one.source, "template");
  assert.match(one.rejected[0].complaint, /fewer than four words/);
});

test("the template passes the validator for every rule and for clearing", () => {
  const overdue = { rule: "overdue_loan", overdue: 2 };
  for (const triggers of [[lower.triggers[0]], [lower.triggers[1]], [lower.triggers[2]], [overdue], [...lower.triggers, overdue]]) {
    const d = { ...lower, triggers };
    const r = templateReason(d, cfg);
    assert.equal(validateReason(r, factsFor(d, cfg), rolesFor(d, cfg)), null, r);
  }
  const r = templateReason(clear, cfg);
  assert.equal(r, "Cap of 0.15 MEC cleared: it has held for 10 minutes, and no rule fires now (no late repayments, loan bursts, agent-line strain or overdue loans). Limit back to 0.2 MEC.");
  assert.equal(validateReason(r, factsFor(clear, cfg), rolesFor(clear, cfg)), null);
  for (const denom of ["uusdt"]) {
    const c = { ...cfg, denom };
    assert.equal(validateReason(templateReason(lower, c), factsFor(lower, c), rolesFor(lower, c)), null);
  }
});

const model = { baseUrl: "https://model.invalid/v1", model: "m", apiKey: "k-000000000" };
const answering = (...answers) => {
  let i = 0;
  return async () => new Response(JSON.stringify({ choices: [{ message: { content: answers[Math.min(i++, answers.length - 1)] } }] }));
};

test("writeReason: a valid model answer is used", async () => {
  const r = await writeReason(lower, cfg, model, answering("Cap lowered to 0.15 MEC from 0.2 MEC: the agent line is 90% used."));
  assert.equal(r.source, "model");
});

test("writeReason: an invented number gets one retry, then the template", async () => {
  const r = await writeReason(lower, cfg, model, answering("Cap cut by 25% after 7 bad loans.", "Still 7 bad loans."));
  assert.equal(r.source, "template");
  assert.equal(r.rejected.length, 2);
  assert.match(r.rejected[0].complaint, /25/);
  const ok = await writeReason(lower, cfg, model, answering("Cap cut by 25%.", "Cap lowered to 0.15 MEC from 0.2 MEC."));
  assert.equal(ok.source, "model");
});

test("writeReason: a model that errors falls back to the template", async () => {
  const r = await writeReason(lower, cfg, model, async () => new Response("rate limited", { status: 429 }));
  assert.equal(r.source, "template");
  assert.match(r.rejected[0].complaint, /429/);
});

test("writeReason: no model configured uses the template", async () => {
  assert.equal((await writeReason(lower, cfg, null)).source, "template");
});

test("modelFromEnv reads, removes and registers the key", () => {
  const env = { RILLO_MODEL_API_KEY: "key-123456789", RILLO_MODEL_PROVIDER: "groq", RILLO_MODEL: "openai/gpt-oss-20b" };
  const seen = [];
  const m = modelFromEnv(env, (k) => seen.push(k));
  assert.equal(m.baseUrl, "https://api.groq.com/openai/v1");
  assert.equal(env.RILLO_MODEL_API_KEY, undefined);
  assert.deepEqual(seen, ["key-123456789"]);
  assert.equal(modelFromEnv({}), null);
  assert.throws(() => modelFromEnv({ RILLO_MODEL_API_KEY: "key-123456789", RILLO_MODEL_PROVIDER: "groq" }), /RILLO_MODEL/);
});

test("the app's sample reason is exactly what the template writes for the demo's underwriting step", async () => {
  const { MOCK_REASON } = await import("../../app/src/contract/mock.ts");
  // the demo: tier 1 (limit 0.5 MEC), 3 loans opened within the 600 s term -> cap at half the ladder limit
  const d = { action: "lower", current: "50000000", ladder: "50000000", cap: "25000000", triggers: [{ rule: "loan_burst", opened: 3, windowSecs: 600 }] };
  assert.equal(templateReason(d, cfg), MOCK_REASON);
  assert.equal(validateReason(MOCK_REASON, factsFor(d, cfg)), null);
});

test("each figure in its own role: a true number in the wrong place is refused", () => {
  // the live run of agents.yml on 2026-12-11 (cap 0.5 MEC cleared, ladder 1 MEC, held 10 minutes)
  const live = { action: "clear", did: "x", current: "50000000", ladder: "100000000", capNow: "50000000", clearAfterSecs: 600, triggers: [] };
  const lf = factsFor(live, cfg);
  const lr = rolesFor(live, cfg);
  const said = "The cap is cleared to 0.5 MEC because the ladder limit after clearing is 1 MEC and no rule has fired for 10 minutes or more.";
  assert.equal(validateReason(said, lf), null, "numbers alone pass: every figure is in the facts");
  assert.match(validateReason(said, lf, lr), /"to 0\.5" names the wrong figure: the limit becomes 1/);
  assert.match(
    validateReason("The 0.5 MEC cap is cleared and the limit returns to 1 MEC because no rule has fired for 10 minutes.", lf, lr),
    /how long the cap has held/,
  );
  assert.match(validateReason("The cap was lowered from 0.5 MEC to 1 MEC after it held for 10 minutes.", lf, lr), /"lowered" doesn't describe/);
  for (const ok of [
    "The 0.5 MEC cap is cleared because it has held for 10 minutes and no rule fires now, so the limit goes back to 1 MEC.",
    "No rule fires now and the cap of 0.5 MEC has been in place for 10 minutes or more, so it is cleared and the limit returns to 1 MEC.",
  ]) assert.equal(validateReason(ok, lf, lr), null, ok);
  // the AI record's session 2 reason (demo/runs/<contract>.ai.md), which that record already calls out
  const s2 = { action: "clear", did: "x", current: "75000000", ladder: "100000000", capNow: "75000000", clearAfterSecs: 600, triggers: [] };
  assert.match(validateReason("Cap cleared to 1 MEC as no rule has fired for 10 minutes or more.", factsFor(s2, cfg), rolesFor(s2, cfg)), /how long the cap has held/);
  const lrl = rolesFor(lower, cfg);
  assert.equal(validateReason("Cap lowered to 0.15 MEC from 0.2 MEC: 2 of the last 5 repaid loans were late.", facts, lrl), null);
  assert.match(validateReason("Cap lowered to 0.2 MEC from 0.15 MEC: 2 of the last 5 repaid loans were late.", facts, lrl), /"to 0\.2" names the wrong figure/);
  assert.match(validateReason("Cap raised to 0.15 MEC after 2 late repayments.", facts, lrl), /"raised" doesn't describe/);
});

test("a model reason with a figure in the wrong role gets the complaint, then the template", async () => {
  const live = { action: "clear", did: "x", current: "50000000", ladder: "100000000", capNow: "50000000", clearAfterSecs: 600, triggers: [] };
  const wrong = async () => new Response(JSON.stringify({ choices: [{ message: { content: "The cap is cleared to 0.5 MEC because no rule has fired for 10 minutes." } }] }));
  const r = await writeReason(live, cfg, model, wrong);
  assert.equal(r.source, "template");
  assert.equal(r.rejected.length, 2);
  assert.match(r.rejected[0].complaint, /names the wrong figure/);
  assert.equal(r.reason, "Cap of 0.5 MEC cleared: it has held for 10 minutes, and no rule fires now (no late repayments, loan bursts, agent-line strain or overdue loans). Limit back to 1 MEC.");
});
