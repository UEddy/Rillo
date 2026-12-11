// The one-line reason that goes on-chain with SetCap.
//
// The rules (rules.mjs) have already decided. This file turns the decision into
// plain words, in two ways:
// 1. A model (optional) is given ONLY the facts below, as text, and asked for one
//    sentence. Its answer must pass validateReason(): at most 280 characters (the
//    contract keeps 280, contract.rs MAX_REASON_LEN), one line, no address, no
//    number that isn't in the facts it was given, and each figure in its own role
//    (rolesFor: "to" the new limit, "from" the old one, the verb of the decision). A failed answer gets one retry
//    with the validator's complaint; a second failure falls back to (2).
// 2. A template built from the same facts. It passes the validator by construction
//    (tested), so a reason always exists, with or without a model.
//
// The model never sees the ME ID, addresses or anything but these numbers.

import { show, plain, unitOf, duration } from "../lib/units.mjs";

export const MAX_REASON = 280;

/** The facts the model may use: plain lines with every number already formatted. */
export function factsFor(decision, cfg) {
  const d = cfg.denom;
  const f = [];
  if (decision.action === "lower") {
    f.push(`limit now: ${show(decision.current, d)}`);
    f.push(`new cap: ${show(decision.cap, d)}`);
    for (const t of decision.triggers) {
      if (t.rule === "late_repayments") f.push(`late repayments: ${t.late} of the last ${t.closed} repaid loans`);
      if (t.rule === "loan_burst") f.push(`loans opened in the last ${duration(t.windowSecs)}: ${t.opened}`);
      if (t.rule === "overdue_loan") f.push(`loans past due and unpaid now: ${t.overdue}`);
      if (t.rule === "agent_line_strain") {
        f.push(`agent line used: ${plain(t.outstanding, d)} of ${show(t.lineCap, d)} (${t.usedPct}%)`);
        f.push(`agent loans in the last ${duration(t.windowSecs)}: ${t.agentLoans}, the latest ${show(t.last, d)} after ${show(t.prev, d)}`);
      }
    }
  } else if (decision.action === "clear") {
    f.push(`cap now: ${show(decision.capNow, d)}`);
    f.push(`ladder limit after clearing: ${show(decision.ladder, d)}`);
    f.push(`this underwriter's cap has held for ${duration(decision.clearAfterSecs)} or more, and no rule fires now`);
  }
  return f;
}

/** The template reason. Built only from the facts' own figures. */
export function templateReason(decision, cfg) {
  const d = cfg.denom;
  if (decision.action === "clear") {
    return `Cap of ${show(decision.capNow, d)} cleared: it has held for ${duration(decision.clearAfterSecs)}, and no rule fires now (no late repayments, loan bursts, agent-line strain or overdue loans). Limit back to ${show(decision.ladder, d)}.`;
  }
  const parts = decision.triggers.map((t) => {
    if (t.rule === "late_repayments") return `${t.late} of the last ${t.closed} repaid loans were late`;
    if (t.rule === "loan_burst") return `${t.opened} loans opened in ${duration(t.windowSecs)}`;
    if (t.rule === "overdue_loan") return `${t.overdue} loan${t.overdue === 1 ? "" : "s"} past due and unpaid`;
    if (t.rule === "agent_line_strain") return `agent line ${t.usedPct}% used and its borrowing rising (${plain(t.prev, d)} then ${plain(t.last, d)} ${unitOf(d).display})`;
    return t.rule;
  });
  let s = `Cap lowered to ${show(decision.cap, d)} from ${show(decision.current, d)}: ${parts.join("; ")}.`;
  if (s.length > MAX_REASON) s = `Cap lowered to ${show(decision.cap, d)} from ${show(decision.current, d)}: ${decision.triggers.map((t) => t.rule.replace(/_/g, " ")).join(", ")}.`;
  return s;
}

const NUM_RE = /\d+(?:,\d{3})*(?:\.\d+)?/g;
const norm = (n) => n.replace(/,/g, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety", "hundred", "thousand", "million", "billion", "dozen", "half", "twice", "double", "triple", "quarter"];
const WORD_RE = new RegExp(`\\b(${WORDS.join("|")})\\b`, "gi");

/** Every number in a text, normalised ("1,000.50" -> "1000.5"). */
export function numbersIn(text) {
  return (String(text).match(NUM_RE) ?? []).map(norm);
}

/**
 * What each figure means in a decision, so a reason can't put a true number in the
 * wrong place. A live run (agents.yml, 2026-12-11) wrote "The cap is cleared to 0.5 MEC
 * ... no rule has fired for 10 minutes": every number was in the facts, but 0.5 MEC was
 * the old cap and the 10 minutes were how long the cap had held.
 */
export function rolesFor(decision, cfg) {
  const d = cfg.denom;
  const nums = (...xs) => xs.flatMap((x) => numbersIn(show(x, d)));
  if (decision.action === "clear") return { action: "clear", to: nums(decision.ladder), from: nums(decision.capNow), heldFor: duration(decision.clearAfterSecs) };
  return { action: "lower", to: nums(decision.cap), from: nums(decision.current) };
}

const NUM = String.raw`(\d+(?:,\d{3})*(?:\.\d+)?)`;
const WRONG_VERB = {
  clear: /\b(lower(?:ed|s|ing)?|reduc\w*|cut|tighten\w*|decreas\w*)\b/i,
  lower: /\b(clear(?:ed|s|ing)?|lift\w*|rais\w*|remov\w*|restor\w*|increas\w*)\b/i,
};

const CLAUSE = /[,;:()]|\band\b|\bbecause\b|\bsince\b|\bwhile\b|\bso\b/i;
/** The words of the clause that ends at `i`. */
const clauseBefore = (r, i) => r.slice(0, i).split(CLAUSE).pop();
/** The whole clause around `i`. */
const clauseAt = (r, i) => clauseBefore(r, i) + r.slice(i).split(CLAUSE)[0];

/** The first figure used in the wrong role, or null. */
export function roleProblem(reason, roles) {
  const r = String(reason);
  const verb = r.match(WRONG_VERB[roles.action]);
  if (verb) return `"${verb[1]}" doesn't describe this decision (${roles.action === "clear" ? "the cap is cleared" : "the cap is lowered"})`;
  // "to"/"from" figures are checked in a clause about the cap or limit, not in one about
  // the agent's borrowing trend ("its borrowing rose from 0.01 MEC to 0.035 MEC")
  const aboutCap = (i) => {
    const c = clauseAt(r, i);
    return /\b(cap|limit|lower\w*|clear\w*)\b/i.test(c) && !/\b(borrow\w*|line|loans?|rose|ris\w*|after)\b/i.test(c);
  };
  for (const m of r.matchAll(new RegExp(String.raw`\bto\s+` + NUM, "gi"))) {
    if (aboutCap(m.index) && !roles.to.includes(norm(m[1]))) return `"to ${m[1]}" names the wrong figure: the limit becomes ${roles.to.join(" or ")}`;
  }
  for (const m of r.matchAll(new RegExp(String.raw`\bfrom\s+` + NUM, "gi"))) {
    if (aboutCap(m.index) && !roles.from.includes(norm(m[1]))) return `"from ${m[1]}" names the wrong figure: it was ${roles.from.join(" or ")}`;
  }
  if (roles.heldFor) {
    const [n] = numbersIn(roles.heldFor);
    for (const m of r.matchAll(new RegExp(String.raw`\b${n.replace(".", "\\.")}\s+(?:second|minute|hour|day)s?\b`, "gi"))) {
      const clause = clauseBefore(r, m.index);
      if (/\brules?\b/i.test(clause) || !/\b(held|in place|stood|been)\b/i.test(clause)) {
        return `"${m[0]}" is how long the cap has held; say so ("the cap has held for ${roles.heldFor}")`;
      }
    }
  }
  return null;
}

/**
 * Check a reason against the facts it was written from (and, given the decision's
 * roles, that each figure sits in its own place). Returns null when it's fine, or
 * the first problem in plain words.
 */
export function validateReason(reason, facts, roles) {
  if (typeof reason !== "string") return "not text";
  const r = reason.trim();
  if (!r) return "empty";
  if (r.length > MAX_REASON) return `${r.length} characters; the limit is ${MAX_REASON}`;
  if (/[\r\n]/.test(r)) return "more than one line";
  if (/[\u0000-\u001f\u007f]/.test(r)) return "control characters";
  if (/\bme1[0-9a-z]{20,}/i.test(r)) return "contains an address";
  const allowed = new Set(numbersIn(facts.join("\n")));
  for (const n of numbersIn(r)) if (!allowed.has(n)) return `the number ${n} is not in the facts`;
  const factText = facts.join(" ").toLowerCase();
  for (const w of r.match(WORD_RE) ?? []) {
    if (!factText.includes(w.toLowerCase())) return `the number word "${w}" is not in the facts`;
  }
  // a whole sentence: a model that ran out of tokens can stop after one word ("The"), and that must
  // never reach the chain as the reason (judge 8, live run on gemini-3.5-flash)
  if ((r.match(/[A-Za-z]+/g) ?? []).length < 4) return "not a full sentence (fewer than four words)";
  if (!/[.!]$/.test(r)) return "not a full sentence (it doesn't end with a full stop)";
  return roles ? roleProblem(r, roles) : null;
}

const SYSTEM = [
  "You write the one-line reason that Rillo's underwriting agent records on-chain when it changes a borrower's credit cap.",
  "The decision is already made. Explain it using only the facts given.",
  "Rules: one plain English sentence, at most 200 characters. Copy any figure exactly as written in the facts.",
  "Do not add any number, date, name, address, guess or advice that is not in the facts. Do not write number words.",
  "Reply with the sentence only.",
].join(" ");

/**
 * Ask an OpenAI-compatible chat endpoint for the reason (Gemini, Groq and
 * OpenRouter all serve one; RESEARCH.md). `model` is { baseUrl, model, apiKey }.
 */
export async function askModel(model, decision, facts, complaint, fetchImpl = globalThis.fetch) {
  const user = [
    `Decision: ${decision.action === "clear" ? "clear the cap" : "lower the cap"}.`,
    "Facts:",
    ...facts.map((x) => `- ${x}`),
    complaint ? `Your last answer was rejected: ${complaint}. Write it again within the rules.` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const r = await fetchImpl(`${model.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${model.apiKey}` },
    body: JSON.stringify({
      model: model.model,
      temperature: 0,
      // thinking models spend part of this before they answer; the 280-character limit is the validator's job
      max_tokens: 2048,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user },
      ],
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`model endpoint answered HTTP ${r.status}`);
  const j = await r.json();
  const finish = j.choices?.[0]?.finish_reason;
  if (finish === "length") throw new Error("the model's answer was cut off (finish_reason length)");
  const text = j.choices?.[0]?.message?.content;
  return typeof text === "string" ? text.trim().replace(/^["']|["']$/g, "") : "";
}

/**
 * The reason for a decision: the model's if it passes the validator (two tries),
 * else the template. Returns { reason, source: "model" | "template", rejected: [] }.
 */
export async function writeReason(decision, cfg, model, fetchImpl) {
  const facts = factsFor(decision, cfg);
  const roles = rolesFor(decision, cfg);
  const rejected = [];
  if (model?.apiKey && model?.baseUrl && model?.model) {
    let complaint = null;
    for (let i = 0; i < 2; i++) {
      try {
        const text = await askModel(model, decision, facts, complaint, fetchImpl);
        complaint = validateReason(text, facts, roles);
        if (!complaint) return { reason: text, source: "model", facts, rejected };
        rejected.push({ text, complaint });
      } catch (e) {
        rejected.push({ text: null, complaint: e.message });
        break;
      }
    }
  }
  const reason = templateReason(decision, cfg);
  const bad = validateReason(reason, facts, roles);
  if (bad) throw new Error(`template reason failed its own check (${bad}): ${reason}`);
  return { reason, source: "template", facts, rejected };
}

/**
 * Model settings from the environment. Two presets (RESEARCH.md); the model id
 * is always the operator's choice, because free-tier model lists change.
 *   RILLO_MODEL_PROVIDER = gemini | groq | openrouter (sets the base URL)
 *   RILLO_MODEL          = the model id (required with a provider)
 *   RILLO_MODEL_API_KEY  = the key (a secret; registered with the redactor)
 *   RILLO_MODEL_BASE_URL = any other OpenAI-compatible endpoint
 */
export const PROVIDERS = {
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

export function modelFromEnv(env = process.env, register = () => {}) {
  const apiKey = env.RILLO_MODEL_API_KEY;
  if (apiKey !== undefined) delete env.RILLO_MODEL_API_KEY;
  if (!apiKey) return null;
  register(apiKey);
  const baseUrl = env.RILLO_MODEL_BASE_URL ?? PROVIDERS[env.RILLO_MODEL_PROVIDER ?? ""];
  if (!baseUrl) throw new Error("RILLO_MODEL_API_KEY is set but no provider: set RILLO_MODEL_PROVIDER (gemini, groq, openrouter) or RILLO_MODEL_BASE_URL");
  if (!env.RILLO_MODEL) throw new Error("set RILLO_MODEL to the model id (see agents/RESEARCH.md for the free ones)");
  return { baseUrl, model: env.RILLO_MODEL, apiKey };
}
