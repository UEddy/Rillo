#!/usr/bin/env node
// Re-checks, against ME Hub testnet, everything this repo says happened on chain. No keys, no writes.
//
//   cd deploy && npm ci && npm run judge          (or: node deploy/verify-runs.mjs [--md <summary.md>])
//
// 1. The node is mechain_400-1.
// 2. The live Rillo copy: both admin powers are the 2-of-3 multisig with the signers in
//    deploy/admin.demo.json, the multisig runs the pinned cw3 build, and Rillo runs the pinned
//    0.4.2 build (verifyAdmins, the same check as `deploy.mjs --verify`).
// 3. Every code id DEPLOY.md's checksum table names has, on chain, the sha256 that table gives.
// 4. The sample shop runs code 112, has no wasm admin and reads this Rillo.
// 5. Every transaction in demo/runs/*.json exists, at the recorded height, with the recorded outcome:
//    a step recorded as refused must have failed on chain, every other step must have succeeded. Each
//    step sends the message its id names (EXPECT: a "borrow" step sends `borrow`), and every figure its
//    result states is carried by that tx: "0.05 MEC" as 5000000, "loan 9" / "order 2" / "proposal 6" /
//    "code 114" / "promotion=promoted" / "tier 2" / "score 425" as the matching wasm attribute. A
//    record's after-snapshot (tier, score) and record_after's tier must equal what its last repay
//    reported on chain. Words too: "late" / "on time" against the repay's on_time, and "first-loss" /
//    "senior" absorbing a loss against first_loss_absorbed / senior_absorbed. A record's Markdown twin
//    must link exactly the JSON's steps, and its "before/after: tier N, score M" lines match the JSON.
// 6. Every explorer transaction link in the repo's Markdown exists on chain; a table row or line
//    that says "refused" must point at a failed transaction, any other at a successful one. In a run
//    record's table (demo/runs/*.md), the result cell next to the link is checked like a JSON step.
// 7. What each of those transactions did: a contract call's memo starts with "rillo", every contract message goes to
//    this Rillo, the shop or the admin multisig (or instantiates a code from DEPLOY.md's table), and every
//    other message is one of the few ME Hub / Cosmos kinds the runs use. A JSON step that names its
//    signer's key type ("secp256k1" / "eth_secp256k1"), or a Markdown "Signed by" cell that does, was
//    signed with that kind of key, and the
//    sub-account steps were signed by the wallet ME lists as the main account's sub_account.
// Exit code 0 only if every check passes.

import { readFileSync, readdirSync, writeFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { CosmWasmClient, CHAIN_ID, RPC, LCD } from "./lib.mjs";
import { verifyAdmins, RILLO_SHA256 } from "./multisig.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const RILLO = "me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu";
const SHOP = "me1q8afd22a4xc8cquen7zlzpuy8tqw0h63d0r38j45w5q5yl5wd09s3gtnmp";
const SHOP_CODE = 112;
// the demo's limit for a tier: before 0.4.3 the tier alone, from 0.4.3 the tier held down to what the score allows
const DEMO_LADDER = JSON.parse(readFileSync(new URL("./instantiate.demo.json", import.meta.url), "utf8")).limit_ladder.map(Number);
const TIER_MIN_SCORE = [0, 300, 400]; // contracts/rillo-credit/src/score.rs
// the real-terms copy (deploy/instantiate.testnet.json, 14-day term), its own multisig admin: demo/runs/*.terms.md
const TERMS = "me10wy9fm5n283kn87q2dyg7vv9yl6rn57zw0hz3z80q64l2wyssm3srgtqfd";
const RILLOS = new Set([RILLO, TERMS]);
const TERMS_LADDER = JSON.parse(readFileSync(new URL("./instantiate.testnet.json", import.meta.url), "utf8")).limit_ladder.map(Number);
const LADDERS = [DEMO_LADDER, TERMS_LADDER];
function limitsFor(tier, score, ladder = DEMO_LADDER) {
  let t = tier;
  while (t > 0 && score < TIER_MIN_SCORE[Math.min(t, TIER_MIN_SCORE.length - 1)]) t--;
  return [...new Set([ladder[tier], ladder[t]])];
}
const ladderOf = (file) => (/\.terms\.(json|md)$/.test(file) ? TERMS_LADDER : DEMO_LADDER);
const mdOut = process.argv.includes("--md") ? process.argv[process.argv.indexOf("--md") + 1] : null;

const problems = [];
const lines = [];
const say = (s) => {
  lines.push(s);
  console.log(s);
};
const fail = (s) => {
  problems.push(s);
  say(`  FAIL ${s}`);
};

async function get(path, tries = 5) {
  for (let i = 0; ; i++) {
    const r = await fetch(`${LCD}${path}`).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
    if (r.ok) return r.json();
    const body = await r.text();
    if (r.status === 404 || /not found/i.test(body)) return null;
    if (i >= tries) throw new Error(`${path}: HTTP ${r.status} ${body.slice(0, 200)}`);
    await new Promise((s) => setTimeout(s, 500 * 2 ** i));
  }
}

// 1. the chain
const node = await get("/cosmos/base/tendermint/v1beta1/node_info");
if (node?.default_node_info?.network !== CHAIN_ID) {
  console.error(`the LCD ${LCD} is on ${node?.default_node_info?.network}, not ${CHAIN_ID}`);
  process.exit(2);
}
say(`ME Hub ${CHAIN_ID}, med ${node.application_version.version}, read ${new Date().toISOString()} from ${LCD}`);

// 2. admins and Rillo's code
say("\nRillo and its admins");
const client = await CosmWasmClient.connect(RPC);
const admin = JSON.parse(readFileSync(join(ROOT, "deploy/admin.demo.json"), "utf8"));
const { admin: ms } = await client.queryContractSmart(RILLO, { config: {} });
const v = await verifyAdmins(client, RILLO, ms, admin, { rilloSha256: RILLO_SHA256 }).catch((e) => ({ problems: [`admin check failed: ${e.message}`] }));
if (v.problems.length) v.problems.forEach(fail);
else {
  const info = await client.getContract(RILLO);
  const cw2 = JSON.parse(Buffer.from((await get(`/cosmwasm/wasm/v1/contract/${RILLO}/raw/${Buffer.from("contract_info").toString("base64")}`)).data, "base64"));
  say(`  ok   Rillo ${RILLO}: code ${info.codeId} (sha256 ${RILLO_SHA256.slice(0, 12)}…, ${cw2.contract} ${cw2.version})`);
  say(`  ok   admin and wasm admin are the ${v.need}-of-${v.total} multisig ${ms}, voters = deploy/admin.demo.json's signers`);
}
const termsAdmin = JSON.parse(readFileSync(join(ROOT, "deploy/admin.testnet.json"), "utf8"));
const { admin: termsMs } = await client.queryContractSmart(TERMS, { config: {} });
const vt = await verifyAdmins(client, TERMS, termsMs, termsAdmin, { rilloSha256: RILLO_SHA256 }).catch((e) => ({ problems: [`real-terms admin check failed: ${e.message}`] }));
if (vt.problems.length) vt.problems.forEach((x) => fail(`real-terms copy: ${x}`));
else {
  const tcfg = await client.queryContractSmart(TERMS, { config: {} });
  const want = JSON.parse(readFileSync(join(ROOT, "deploy/instantiate.testnet.json"), "utf8"));
  const off = ["loan_term_secs", "grace_secs", "min_promotion_age_secs", "promotion_cooldown_secs", "fee_bps", "limit_ladder"].filter((k) => JSON.stringify(tcfg[k]) !== JSON.stringify(want[k]));
  if (off.length) fail(`real-terms copy ${TERMS}: ${off.join(", ")} differ from deploy/instantiate.testnet.json`);
  else say(`  ok   real-terms copy ${TERMS}: deploy/instantiate.testnet.json's terms, admin and wasm admin the ${vt.need}-of-${vt.total} multisig ${termsMs}, voters = deploy/admin.testnet.json's signers`);
}

// 3. DEPLOY.md's checksum table against the chain
say("\nCode hashes (DEPLOY.md checksum table)");
const deployMd = readFileSync(join(ROOT, "DEPLOY.md"), "utf8");
const pinned = [];
for (const row of deployMd.split("\n").filter((l) => /^\| `[a-z0-9_]+\.wasm`/.test(l) && !/Not uploaded/.test(l))) {
  const sha = row.match(/`([0-9a-f]{64})`/)?.[1];
  const code = row.match(/\bcode (\d+)\b/)?.[1];
  if (sha && code) pinned.push({ name: row.split("|")[1].trim(), sha, code: Number(code) });
}
const msInfo = await client.getContract(ms);
const msRow = deployMd.split("\n").find((l) => l.startsWith("| `cw3_fixed_multisig.wasm`"));
const msSha = msRow?.match(/`([0-9a-f]{64})`/)?.[1];
if (msSha) pinned.push({ name: "`cw3_fixed_multisig.wasm` (the live admin)", sha: msSha, code: msInfo.codeId });
if (pinned.length < 4) fail(`expected at least 4 code ids in DEPLOY.md's checksum table, found ${pinned.length}`);
for (const p of pinned) {
  const d = await client.getCodeDetails(p.code);
  const got = String(d.checksum).toLowerCase();
  if (got === p.sha) say(`  ok   code ${p.code} ${p.name.replace(/`/g, "")}: ${got.slice(0, 12)}…`);
  else fail(`code ${p.code} (${p.name}) has sha256 ${got} on chain; DEPLOY.md says ${p.sha}`);
}

// 4. the shop
say("\nThe sample pay-later shop");
{
  const info = await client.getContract(SHOP);
  const cfg = await client.queryContractSmart(SHOP, { config: {} });
  if (info.codeId !== SHOP_CODE) fail(`the shop runs code ${info.codeId}, not ${SHOP_CODE}`);
  if (info.admin) fail(`the shop has a wasm admin (${info.admin}); it was deployed with none`);
  if (cfg.rillo !== RILLO) fail(`the shop reads ${cfg.rillo}, not this Rillo`);
  if (info.codeId === SHOP_CODE && !info.admin && cfg.rillo === RILLO) say(`  ok   ${SHOP}: code ${SHOP_CODE}, no wasm admin, reads Rillo ${RILLO.slice(0, 12)}…`);
}

// fetch every hash once
const txCache = new Map();
async function tx(hash) {
  if (!txCache.has(hash)) txCache.set(hash, get(`/cosmos/tx/v1beta1/txs/${hash}`).then((r) => r?.tx_response ?? null));
  return txCache.get(hash);
}
async function pool(items, n, f) {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await f(items[k]);
      }
    }),
  );
  return out;
}
const outcome = (t) => (t.code === 0 ? "succeeded" : `failed (code ${t.code})`);

// 5. demo/runs/*.json
const signed = [];
let tied = 0;
let snapshots = 0;
/** The step id -> the message it must send (a contract message's key, or a Cosmos message's type name). */
const EXPECT = [
  // the real-terms copy's deploy (demo/runs/*.terms.json deploy_steps)
  [/^deploy_gas_\d$/, "MsgSend"],
  [/^deploy_(multisig|rillo)$/, "MsgInstantiateContract"],
  [/^deploy_propose_admin$/, "propose_admin"],
  [/^deploy_wasm_admin$/, "MsgUpdateAdmin"],
  [/^(ms_\w+|migrate)_propose$/, "propose"],
  [/_vote$/, "vote"],
  [/^(ms_\w+|migrate)_execute$|^refused_single_signer$/, "execute"],
  [/^sub_account$/, "MsgCreateSubAccount"],
  [/^(gas|fund_lender)$/, "MsgSend"],
  [/^grant_gas$/, "MsgGrantAllowance"],
  [/^fixed_deposit(_main)?$/, "MsgDoFixedDepositForSctPrompt"],
  [/^upload$/, "MsgStoreCode"],
  [/^instantiate$/, "MsgInstantiateContract"],
  [/^underwriter_/, "set_cap"],
  [/^(ai_borrow|agent_borrow|refused_frozen_agent)$/, "agent_borrow"],
  [/^(auto_repay|refused_autorepay)$/, "auto_repay"],
  [/^refused_withdraw$/, "withdraw_vault"],
  [/^(fund_vault|refused_vault)$/, "fund_vault"],
  [/^(mark_default|mark)$/, "mark_default"],
  [/^(open_agent_line|offer|self_agent)$/, "open_agent_line"],
  [/^(accept_agent_line|accept)$/, "accept_agent_line"],
  [/^revoke_agent_line$/, "revoke_agent_line"],
  [/^unlink$/, "unlink_wallet"],
  [/^(link|relink|link_stranger)$/, "link_wallet"],
  [/^(refused_foreign_deposit|refused_stack|verify_commitment|renew)$/, "verify_commitment"],
  [/^(checkout|checkout_main|refused_(over_limit|no_me_id|open_order|overdue|checkout))$/, "checkout"],
  [/^pay$/, "pay"],
  [/^fund$/, "fund"],
  [/^deposit_/, "deposit"],
  [/repay|^recover$/, "repay"],
  [/borrow|^refused_(paused|frozen|second_wallet)$/, "borrow"],
];
// records whose step ids mean something else: the overdue run's "fund" is the gas money the deployer sends,
// the vault run's "fund" fills the repayment vault
const EXPECT_IN = { overdue: { fund: "MsgSend" }, vault: { fund: "fund_vault" }, renew: { fund: "MsgSend" } };
const expectedKind = (id, file = "") =>
  EXPECT_IN[file.match(/\.([a-z0-9.-]+)\.json$/)?.[1]]?.[id] ?? EXPECT.find(([re]) => re.test(id ?? ""))?.[1] ?? null;
/** What a tx sent: each contract message's key and each message's type name. */
function kindsOf(t) {
  const out = new Set();
  for (const m of t.tx.body.messages) {
    out.add(m["@type"].split(".").pop());
    if (m.msg && typeof m.msg === "object") Object.keys(m.msg).forEach((k) => out.add(k));
  }
  return out;
}
/** The wasm attributes of a tx, flattened (later events win). */
function attrsOf(t) {
  const a = {};
  for (const e of t?.events ?? []) if (e.type === "wasm") for (const x of e.attributes) a[x.key] = x.value;
  return a;
}
/**
 * Claims in a step's result (its title is context) that the tx must bear out. Everything the tx carries (its messages, events and
 * log) is one text; an amount "0.05 MEC" must appear there as 5000000 (or as written, inside an on-chain
 * reason), a bare figure of four digits or more as itself, and "loan 9", "order 2", "proposal 6", "code 114",
 * "promotion=promoted", "on_time true", "tier 2", "score 425" as the matching attribute where the tx has one.
 */
/** Who paid the gas: "gas paid by the sponsor" (or Rillo) needs an x/feegrant granter on the tx; any other payer, none. */
function gasProblems(text, t) {
  const out = [];
  for (const m of (text ?? "").matchAll(/\bgas (?:was )?paid by (?:the )?(\w+)/gi)) {
    const granter = t.tx.auth_info.fee?.granter ?? "";
    const sponsored = /^(sponsor|rillo)$/i.test(m[1]);
    if (sponsored !== (granter !== "")) out.push(`"${m[0]}", but the tx's fee granter is ${granter || "empty"}`);
  }
  return out;
}
/**
 * A step's title is context, but the figures and outcomes it states must be real too:
 * "half the 0.5 MEC limit" means the tx carries half of a limit the ladder has; "(limit 0.2 MEC)" beside "tier N" is a
 * limit that tier can have; any other "X MEC" is an amount the tx carries; "for N days" on a fee grant is the grant's
 * expiry; and a MarkDefault that the vault covered (instead_of=default) can't be called a default, nor the reverse.
 */
const SHARE = { all: 1, half: 0.5, quarter: 0.25, "a quarter": 0.25 };
function titleProblems(title, t, result = "") {
  const out = [];
  if (!t) return out;
  const blob = JSON.stringify([t.tx.body.messages, t.events, t.raw_log]);
  const has = (n) => new RegExp(`(^|[^0-9.])${n}([^0-9.]|$)`).test(blob);
  const umec = (x) => Math.round(Number(x) * 1e8);
  const short = `${t.txhash.slice(0, 10)}…`;
  out.push(...commitmentProblems(title, t));
  let rest = (title ?? "").replace(/\b(me1[0-9a-z]{38,58})\b/g, "");
  for (const m of rest.matchAll(/\b(all|half|a quarter|quarter)(?: of)? the (\d+(?:\.\d+)?) MEC limit\b/gi)) {
    const want = umec(Number(m[2]) * SHARE[m[1].toLowerCase()]);
    if (!LADDERS.some((L) => L.includes(umec(m[2])))) out.push(`"${m[0]}", but no tier has a ${m[2]} MEC limit`);
    else if (!has(want)) out.push(`"${m[0]}", but ${short} carries no ${want / 1e8} MEC`);
  }
  rest = rest.replace(/\b(all|half|a quarter|quarter)(?: of)? the (\d+(?:\.\d+)?) MEC limit\b/gi, "");
  const tiers = [...rest.matchAll(/\btier (?:\d+ (?:->|→) )?(\d+)/gi)].map((x) => Number(x[1]));
  for (const m of rest.matchAll(/\(limit (\d+(?:\.\d+)?) MEC\)/gi)) {
    const top = tiers.length ? tiers.at(-1) : DEMO_LADDER.length - 1;
    if (!LADDERS.some((L) => L.slice(0, top + 1).includes(umec(m[1])))) out.push(`"${m[0]}", which no tier up to ${top} has`);
  }
  rest = rest.replace(/\(limit (\d+(?:\.\d+)?) MEC\)/gi, "");
  for (const m of rest.matchAll(/(\d+(?:\.\d+)?) MEC\b/g))
    if (!has(String(umec(m[1]))) && !blob.includes(`${m[1]} MEC`)) out.push(`${m[1]} MEC, which ${short} doesn't carry`);
  // "for 7 days" on a fee grant: the allowance's expiry, counted from the block that granted it
  const days = rest.match(/\bfor (\d+) days?\b/i);
  if (days) {
    const exp = JSON.stringify(t.tx.body.messages).match(/"expiration":"([^"]+)"/)?.[1];
    const got = exp ? (Date.parse(exp) - Date.parse(t.timestamp)) / 86400e3 : NaN;
    if (!(Math.abs(got - Number(days[1])) < 0.05)) out.push(`"${days[0]}", but ${short} ${exp ? `expires after ${got.toFixed(2)} days` : "sets no expiry"}`);
  }
  // MarkDefault: closed from the vault (instead_of=default) or a default, and the words must say which
  if (t.code === 0 && kindsOf(t).has("mark_default")) {
    const text = `${title} ${result}`;
    const covered = attrsOf(t).instead_of === "default";
    const saysClosed = /\b(closed|closes|instead of default(?:ing)?)\b/i.test(text);
    const saysDefault = /\b(defaulted|defaults|marks? (?:it|the loan) default(?:ed)?|frozen)\b/i.test(text.replace(/\binstead of default(?:ing)?\b/gi, ""));
    if (covered && (saysDefault || !saysClosed)) out.push(`a default, but ${short} closed the loan from the vault (instead_of=default)`);
    if (!covered && saysClosed) out.push(`the loan closed, but ${short} booked a default`);
  }
  return out;
}
/**
 * 0.4.6 commitments: "fixed deposit N" must be the deposit the tx made or proved, "renewal: true|false" the
 * contract's `renewal`, "counts until <time>" its `locked_until` (seconds), and "locked until <time>" the deposit's
 * end_time as ME's wstaking event reports it.
 */
function commitmentProblems(text, t) {
  const out = [];
  if (!text || !t) return out;
  const a = attrsOf(t);
  const fd = {};
  for (const e of t.events ?? []) if (e.type === "fixed_deposit") for (const x of e.attributes) fd[x.key] = x.value;
  const short = `${t.txhash.slice(0, 10)}…`;
  const sec = (iso) => Math.floor(Date.parse(iso) / 1000);
  for (const m of text.matchAll(/\bfixed deposit #?(\d+)/gi)) {
    // a refused VerifyCommitment emits nothing, so its message names the deposit
    const sent = (t.tx.body.messages ?? []).map((x) => x.msg?.verify_commitment?.fixed_deposit_id).find((x) => x !== undefined);
    const id = a.fixed_deposit_id ?? fd.id ?? (sent === undefined ? undefined : String(sent));
    if (id === undefined) out.push(`"${m[0]}", but ${short} names no fixed deposit`);
    else if (id !== m[1]) out.push(`"${m[0]}", but ${short} is about fixed deposit ${id}`);
  }
  for (const m of text.matchAll(/\brenewal[=:] ?(true|false)/gi))
    if (a.renewal !== m[1]) out.push(`"${m[0]}", but ${short} says renewal=${a.renewal ?? "nothing"}`);
  for (const m of text.matchAll(/\bcounts until (\d{4}-\d\d-\d\dT[\d:.]+Z)/gi))
    if (a.locked_until === undefined || sec(m[1]) !== Number(a.locked_until)) out.push(`"${m[0]}", but ${short} says locked_until=${a.locked_until ?? "nothing"}`);
  for (const m of text.matchAll(/\blocked until (\d{4}-\d\d-\d\dT[\d:.]+Z)/gi)) {
    const end = fd.end_time ? sec(fd.end_time.replace(" +0000 UTC", "Z").replace(" ", "T")) : NaN;
    if (sec(m[1]) !== end) out.push(`"${m[0]}", but ${short}'s deposit ends ${fd.end_time ?? "nowhere"}`);
  }
  return out;
}
function claimProblems(text, t) {
  if (!text || !t) return [];
  const blob = JSON.stringify([t.tx.body.messages, t.events, t.raw_log]);
  const has = (n) => new RegExp(`(^|[^0-9.])${n}([^0-9.]|$)`).test(blob);
  const a = attrsOf(t);
  // the shop reports the Rillo record it read as rillo_tier / rillo_score
  for (const k of ["tier", "score"]) if (a[k] === undefined && a[`rillo_${k}`] !== undefined) a[k] = a[`rillo_${k}`];
  const out = [];
  // addresses, ME IDs and timestamps are checked elsewhere (the sub-account check, the Did query) or are context
  const body = text.replace(/\b(me1[0-9a-z]{38,58})\b/g, "").replace(/\bME ID \d+/g, "")
    // "tier 0 → 1" claims the after value; "the 0.25 MEC limit" is context, not something the tx sends
    .replace(/\b(tier|score) \d+ (?:→|->) (\d+)/g, "$1 $2")
    .replace(/\d+(?:\.\d+)? MEC limit\b|\blimit (?:of )?\d+(?:\.\d+)? MEC\b/g, "").replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "")
    .replace(/\bsha256 [0-9a-f]{8,64}…?/g, ""); // a code hash, not a figure (46286419… is all digits)
  for (const m of body.matchAll(/(\d+(?:\.\d+)?) MEC\b/g)) {
    const umec = String(Math.round(Number(m[1]) * 1e8));
    if (!has(umec) && !blob.includes(`${m[1]} MEC`)) out.push(`${m[1]} MEC, which ${t.txhash.slice(0, 10)}… doesn't carry`);
  }
  for (const m of body.replace(/(\d+(?:\.\d+)?) MEC\b/g, "").matchAll(/(?<![\w.#])(\d{4,})(?![\w.])/g)) {
    if (!has(m[1])) out.push(`${m[1]}, which ${t.txhash.slice(0, 10)}… doesn't carry`);
  }
  const attr = (re, key, norm = (x) => x) => {
    for (const m of body.matchAll(re)) if (a[key] !== undefined && norm(a[key]) !== norm(m[1])) out.push(`${m[0]}, but the tx says ${key}=${a[key]}`);
  };
  attr(/\bloan #?(\d+)/gi, "loan_id");
  attr(/\border #?(\d+)/gi, "order_id");
  attr(/\bproposal #?(\d+)/gi, "proposal_id");
  attr(/\bcode (\d+)/gi, "code_id");
  attr(/\bpromotion[=:] ?([a-z_]+)/gi, "promotion");
  attr(/\bon[_ ]time[=:]? (true|false)/gi, "on_time");
  attr(/\btier (\d+)/gi, "tier");
  attr(/\bscore (\d+)/gi, "score");
  // and a figure the tx doesn't report at all can't be checked, so it's an error
  if (t.code === 0)
    for (const [re, key] of [[/\btier (\d+)/i, "tier"], [/\bscore (\d+)/i, "score"], [/\bpromotion[=:] ?([a-z_]+)/i, "promotion"]]) {
      const m = body.match(re);
      if (m && a[key] === undefined) out.push(`${m[0]}, but ${t.txhash.slice(0, 10)}… reports no ${key}`);
    }
  // 0.4.4: a repayment after grace books a default; the text and the tx must agree both ways
  if (t.code === 0) {
    const saysBooked = /\bdefault[ _]booked\b/i.test(body);
    if (saysBooked && a.default_booked !== "true") out.push(`"default booked", but ${t.txhash.slice(0, 10)}… booked none`);
    if (!saysBooked && a.default_booked === "true") out.push(`nothing about the default ${t.txhash.slice(0, 10)}… booked (default_booked=true)`);
  }
  // words, not only figures: "late" / "on time" against the repay's on_time, and which pool layer took a loss
  if (a.on_time !== undefined) {
    if (/\blate\b/i.test(body) && a.on_time !== "false") out.push(`"late", but the tx says on_time=${a.on_time}`);
    if (/\bon time\b(?!:? ?false)/i.test(body) && a.on_time !== "true") out.push(`"on time", but the tx says on_time=${a.on_time}`);
  }
  // "refused: <reason>" must be the chain's own reason (figures aside): raw_log carries the contract's error text
  const why = body.match(/\brefused:\s*([^(|]+?)\s*(?:\(|$)/i)?.[1];
  if (why && t.code !== 0) {
    const norm = (x) => x.toLowerCase().replace(/[0-9]+/g, "").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
    if (!norm(t.raw_log ?? "").includes(norm(why))) out.push(`"refused: ${why}", but the chain's reason is "${(t.raw_log ?? "").replace(/^failed to execute message; message index: \d+: /, "").replace(/: execute wasm contract failed$/, "")}"`);
  }
  out.push(...gasProblems(body, t));
  out.push(...commitmentProblems(text, t));
  if (a.first_loss_absorbed !== undefined) {
    for (const m of body.matchAll(/\b(first-loss|senior)(?: layer)?(?: \w+)? (?:absorbed|absorbs?|takes|took|pays|paid)\b(?: (\d+(?:\.\d+)?) MEC)?/gi)) {
      const key = /senior/i.test(m[1]) ? "senior_absorbed" : "first_loss_absorbed";
      if (m[2] !== undefined ? String(Math.round(Number(m[2]) * 1e8)) !== a[key] : a[key] === "0") out.push(`"${m[0]}", but the tx says ${key}=${a[key]}`);
    }
  }
  return out;
}
say("\nRun records (demo/runs/*.json)");
const runsDir = join(ROOT, "demo/runs");
let jsonCount = 0;
for (const f of readdirSync(runsDir).filter((x) => x.endsWith(".json")).sort()) {
  const steps = [];
  const walk = (x, path) => {
    // the main run stores its steps as [id, { hash, ... }] pairs
    if (Array.isArray(x) && x.length === 2 && typeof x[0] === "string" && x[1]?.hash) return walk({ id: x[0], ...x[1] }, path);
    if (Array.isArray(x)) return x.forEach((y, i) => walk(y, `${path}[${i}]`));
    if (!x || typeof x !== "object") return;
    if (typeof x.hash === "string" && /^[0-9A-F]{64}$/i.test(x.hash)) {
      const words = String(x.summary ?? x.result ?? "");
      const refused = x.refused === true || x.ok === false || (typeof x.code === "number" && x.code !== 0) || /^refused/i.test(words);
      steps.push({ path: x.id ?? path, id: x.id ?? path.split(".").pop(), hash: x.hash.toUpperCase(), height: x.height, refused, signer: x.signer, text: String(x.summary ?? x.result ?? ""), title: typeof x.title === "string" ? x.title : "" });
    }
    for (const [k, y] of Object.entries(x)) walk(y, path ? `${path}.${k}` : k);
  };
  const whole = JSON.parse(readFileSync(join(runsDir, f), "utf8"));
  walk(whole, "");
  const bad = [];
  // every credit reading the record holds (before/after, per borrower or flat), as "tier/score" pairs
  const readings = new Set();
  const collect = (x) => {
    if (!x || typeof x !== "object") return;
    const tier = x.record?.tier ?? (typeof x.tier === "number" ? x.tier : undefined);
    const score = x.score?.score ?? (typeof x.score === "number" ? x.score : undefined);
    if (tier !== undefined && score !== undefined) readings.add(`${tier}/${score}`);
    for (const y of Object.values(x)) if (y && typeof y === "object" && !Array.isArray(y)) collect(y);
  };
  for (const k of ["before", "after", "record_before", "record_after"]) collect(whole[k]);
  await pool(steps, 6, async (s) => {
    const t = await tx(s.hash);
    if (!t) return bad.push(`${f} ${s.path}: ${s.hash} is not on ${CHAIN_ID}`);
    if (s.height && Number(t.height) !== Number(s.height)) bad.push(`${f} ${s.path}: ${s.hash} is at height ${t.height}, the record says ${s.height}`);
    if (s.refused !== (t.code !== 0)) bad.push(`${f} ${s.path}: recorded as ${s.refused ? "refused" : "succeeded"}, but on chain it ${outcome(t)}`);
    // what the step is: its id names the message it sent
    const want = expectedKind(s.id, f);
    if (!want) bad.push(`${f} ${s.path}: no expected message for step id "${s.id}" (add it to EXPECT)`);
    else if (!kindsOf(t).has(want)) bad.push(`${f} ${s.path}: a "${s.id}" step should send ${want}, but ${s.hash.slice(0, 10)}… sends ${[...kindsOf(t)].join(", ")}`);
    else tied++;
    // what the step says: every amount, loan, order, proposal, code, promotion, tier and score it states
    for (const c of claimProblems(s.text, t)) bad.push(`${f} ${s.path}: says ${c}`);
    for (const c of titleProblems(s.title, t, s.text)) bad.push(`${f} ${s.path}: the title says ${c}`);
    // a title is context, but a tier and score it states must be real: the tx's own, or a reading in this record
    for (const m of s.title.matchAll(/\btier (\d+), score (\d+)/gi)) {
      const a = t.code === 0 ? attrsOf(t) : {};
      if (!(a.tier === m[1] && a.score === m[2]) && !readings.has(`${m[1]}/${m[2]}`))
        bad.push(`${f} ${s.path}: the title says "${m[0]}", which neither ${s.hash.slice(0, 10)}… nor any reading in ${f} shows`);
    }
  });
  // a record's before/after snapshot must match the chain's own report of the last repay
  const rec = JSON.parse(readFileSync(join(runsDir, f), "utf8"));
  if ((rec.after && typeof rec.after.tier === "number") || rec.record_after?.tier !== undefined) {
    let last = null;
    for (const s of steps) {
      const a = attrsOf(await tx(s.hash));
      if (a.tier !== undefined) last = { s, a };
    }
    if (!rec.after) {} // only a record_after snapshot: checked below
    else if (last && (Number(last.a.tier) !== rec.after.tier || (rec.after.score !== undefined && Number(last.a.score) !== rec.after.score)))
      bad.push(`${f} after: tier ${rec.after.tier}, score ${rec.after.score}, but ${last.s.path} reports tier ${last.a.tier}, score ${last.a.score}`);
    else if (last) snapshots++;
    if (last && rec.record_after?.tier !== undefined && Number(rec.record_after.tier) !== Number(last.a.tier))
      bad.push(`${f} record_after: tier ${rec.record_after.tier}, but ${last.s.path} reports tier ${last.a.tier}`);
  }
  // several borrowers in one record (after: { borrower: <credit>, borrower2: <credit> }), or one borrower's credit
  // reading as it stands (after: <credit>, demo/climb.mjs): each end reading agrees with the last step that reported
  // that ME ID's tier and score
  for (const c of rec.after?.record ? [rec.after] : Object.values(rec.after ?? {})) {
    if (!c || typeof c !== "object" || typeof c.did !== "string" || !c.record) continue;
    let last = null;
    for (const s of steps) {
      const t = await tx(s.hash);
      const a = t && t.code === 0 ? attrsOf(t) : {};
      if (a.did === c.did && a.tier !== undefined) last = { s, a };
    }
    if (last && (Number(last.a.tier) !== c.record.tier || (last.a.score !== undefined && Number(last.a.score) !== c.score.score)))
      bad.push(`${f} after (ME ID ${c.did}): tier ${c.record.tier}, score ${c.score.score}, but ${last.s.path} reports tier ${last.a.tier}, score ${last.a.score}`);
    else if (last) snapshots++;
  }
  // the record's Markdown twin (same name, .md): every tx it links is one of these steps, and every step is linked;
  // its prose "before"/"after" lines agree with this JSON's snapshots (which the check above ties to the chain)
  const twin = join(runsDir, f.replace(/\.json$/, ".md"));
  if (existsSync(twin)) {
    const md = readFileSync(twin, "utf8");
    const mine = new Set(steps.map((x) => x.hash));
    const linked = new Set([...md.matchAll(/\/transactions\/([0-9A-Fa-f]{64})/g)].map((m) => m[1].toUpperCase()));
    for (const h of linked) if (!mine.has(h)) bad.push(`${f.replace(/json$/, "md")} links ${h.slice(0, 10)}…, which isn't one of ${f}'s steps`);
    for (const h of mine) if (!linked.has(h)) bad.push(`${f.replace(/json$/, "md")} doesn't link ${h.slice(0, 10)}…, a step of ${f}`);
    const snap = (x) => (x ? { tier: x.record?.tier ?? x.tier, score: x.score?.score ?? (typeof x.score === "number" ? x.score : undefined), defaults: x.record?.defaults ?? x.defaults } : null);
    // record_before/record_after (most runs) or before/after (commitment, growth); a JSON before/after
    // that holds several borrowers keyed by role is checked per line elsewhere, not here
    const flat = (x) => (x && (typeof x.tier === "number" || x.record) ? x : null);
    const before = snap(rec.record_before) ?? snap(flat(rec.before)),
      after = { ...(snap(rec.record_after) ?? {}), ...(snap(flat(rec.after)) ?? {}) };
    const limitOf = (x) => (x?.limit !== undefined ? BigInt(x.limit) : undefined);
    // defaults after = defaults before + the defaults this record's own transactions booked (mark_default with a loss)
    const stepTx = await Promise.all(steps.map(async (x) => ({ x, t: await tx(x.hash) })));
    const booked = stepTx.filter(({ t }) => t && t.code === 0 && kindsOf(t).has("mark_default") && Number(attrsOf(t).loss ?? 0) > 0).length;
    if (after.defaults === undefined && before?.defaults !== undefined) after.defaults = before.defaults + booked;
    // each loan this record repaid, and whether the chain called it on time
    const timing = new Map();
    for (const { t } of stepTx) {
      const a = t && t.code === 0 ? attrsOf(t) : {};
      if (a.loan_id !== undefined && a.on_time !== undefined) timing.set(a.loan_id, a.on_time === "true");
    }
    const mdName = f.replace(/json$/, "md");
    let callLoans = []; // a transcript's tool call names its loan once; its output block below speaks of that loan
    for (const line of md.split("\n").filter((l) => !l.startsWith("|"))) {
      if (/^\*\*Tool call\*\*/.test(line)) callLoans = [...line.matchAll(/"loan_id":\s*"?(\d+)/g)].map((m) => m[1]);
      else if (/^(\*\*Model|#)/.test(line)) callLoans = [];
      // "Before: tier 1, score 400", also with the limit between ("tier 1, limit 0.5 MEC, score 400")
      for (const m of line.matchAll(/\b(before|after):? tier (\d+), (?:limit ([\d.]+) MEC, )?score (\d+)(?:, (\d+) default\(?s?\)?)?(?:, ([\d.]+) MEC available)?/gi)) {
        const availableSaid = m[6];
        m.splice(3, 1, m[4], m[5], m[3]); // m[2] tier, m[3] score, m[4] defaults, m[5] limit
        const want = /before/i.test(m[1]) ? before : after;
        const src = /before/i.test(m[1]) ? flat(rec.before) ?? rec.record_before : flat(rec.after);
        if (m[5] !== undefined && limitOf(src) !== undefined && BigInt(Math.round(Number(m[5]) * 1e8)) !== limitOf(src))
          bad.push(`${mdName}: "${m[0]}", but ${f} gives a limit of ${Number(limitOf(src)) / 1e8} MEC`);
        if (availableSaid !== undefined && src?.available !== undefined && String(Math.round(Number(availableSaid) * 1e8)) !== String(src.available))
          bad.push(`${mdName}: "${m[0]}", but ${f} gives ${Number(src.available) / 1e8} MEC available`);
        if (want && (Number(m[2]) !== Number(want.tier) || (want.score !== undefined && Number(m[3]) !== Number(want.score))))
          bad.push(`${mdName}: "${m[0]}", but ${f} has tier ${want.tier}, score ${want.score}`);
        else if (m[5] !== undefined && !limitsFor(Number(m[2]), Number(m[3]), ladderOf(f)).includes(Math.round(Number(m[5]) * 1e8)))
          bad.push(`${mdName}: "${m[0]}", but tier ${m[2]} at score ${m[3]} has a limit of ${limitsFor(Number(m[2]), Number(m[3]), ladderOf(f)).map((u) => u / 1e8).join(" or ")} MEC`);
        else if (want && m[4] !== undefined && want.defaults !== undefined && Number(m[4]) !== Number(want.defaults))
          bad.push(`${mdName}: "${m[0]}", but ${f} gives ${want.defaults} default(s)`);
      }
      // "- ME ID X: tier 2, score 300, limit 0.5 MEC, 2 default(s), frozen false at the start; ... at the end."
      // (several borrowers in one record), or "- ME ID X, read only: ...": every figure against that ME ID's reading
      const perId = line.match(/^- ME ID (\d+)(, read only)?: (.+)$/);
      if (perId && !perId[2] && !/ at the start\b.* at the end\b/.test(perId[3])) perId.length = 0;
      if (perId?.length) {
        const find = (side) => Object.values(rec[side] ?? {}).find((x) => x && typeof x === "object" && x.did === perId[1]);
        const parts = perId[2] ? [["after", perId[3]]] : [["before", perId[3].split(/ at the start;?/)[0]], ["after", (perId[3].split(/ at the start;? ?/)[1] ?? "").split(/ at the end/)[0]]];
        for (const [side, text] of parts) {
          const c = find(side);
          if (!text) continue;
          if (!c) {
            bad.push(`${mdName}: a line about ME ID ${perId[1]}, but ${f} has no ${side} reading of it`);
            continue;
          }
          const want = { tier: c.record.tier, score: c.score.score, limit: Number(c.limit) / 1e8, defaults: c.record.defaults, late: c.record.repaid_late, frozen: c.frozen, next: c.next_tier_limit == null ? "none" : Number(c.next_tier_limit) / 1e8, commitment: c.score.commitment_bonus };
          const said = {
            tier: text.match(/\btier (\d+)/)?.[1],
            score: text.match(/\bscore (\d+)/)?.[1],
            limit: text.match(/(?<!next tier )\blimit ([\d.]+) MEC/)?.[1],
            defaults: text.match(/(\d+) default/)?.[1],
            late: text.match(/(\d+) late\b/)?.[1],
            frozen: text.match(/\bfrozen (true|false)/)?.[1],
            next: text.match(/next tier limit ([\d.]+ MEC|none)/)?.[1]?.replace(/ MEC$/, ""),
            commitment: text.match(/\(commitment \+(\d+)\)/)?.[1],
          };
          for (const [k, v] of Object.entries(said))
            if (v !== undefined && String(v) !== String(want[k])) bad.push(`${mdName}: says ME ID ${perId[1]}'s ${k} was ${v} at the ${side === "before" ? "start" : "end"}, but ${f} has ${want[k]}`);
        }
      }
      // prose and transcripts: a line naming loans this record repaid must agree with the chain on late or on time
      // clause by clause; a clause that names no loan speaks of the last one named on the line (or the tool call's)
      let carry = callLoans;
      for (const clause of line.split(/[.;:,](?=\s|$)/)) {
        const named = [...clause.matchAll(/(?:#|\bloans? )(\d+)\b/gi)].map((m) => m[1]);
        if (named.length) carry = named;
        const ids = carry.filter((id) => timing.has(id));
        const saysLate = /\b(late|past (?:its|their) grace|overdue)\b/i.test(clause), saysOnTime = /\bon time\b/i.test(clause);
        if (ids.length && saysLate !== saysOnTime)
          for (const id of ids) if (timing.get(id) !== saysOnTime) bad.push(`${mdName}: says loan ${id} was ${saysOnTime ? "on time" : "late"}, but its repay says on_time=${timing.get(id)}: "${clause.trim().slice(0, 90)}"`);
      }
      // "allowance left ...: X umec of Y": Y less the fees this record's sponsored transactions paid
      const al = line.match(/allowance left[^:]*:.*?(\d+) umec of (\d+)/i);
      if (al) {
        const spent = stepTx.filter(({ t }) => t?.tx.auth_info.fee?.granter).reduce((n, { t }) => n + Number(t.tx.auth_info.fee.amount.find((c) => c.denom === "umec")?.amount ?? 0), 0);
        if (Number(al[2]) - spent !== Number(al[1])) bad.push(`${mdName}: allowance left ${al[1]} of ${al[2]}, but this record's sponsored transactions paid ${spent} umec in fees`);
      }
    }
  }
  jsonCount += steps.length;
  for (const st of steps) if (st.signer) signed.push({ file: f, ...st });
  bad.forEach(fail);
  if (!bad.length) say(`  ok   ${f.replace(RILLO, "<rillo>")}: ${steps.length} transactions, ${steps.filter((s) => s.refused).length} refused on purpose, each as recorded, each sending the message its step names and carrying the figures it states`);
}

// 6. explorer links in the Markdown
say("\nExplorer links in the docs (*.md)");
const mdFiles = [];
// local tool folders (.claude holds worktrees with stale copies) are not the repo
const skip = new Set(["node_modules", "target", ".git", ".claude", "dist", "dist-mepass", "release"]);
(function find(dir) {
  for (const e of readdirSync(dir)) {
    if (skip.has(e)) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) find(p);
    else if (e.endsWith(".md")) mdFiles.push(p);
  }
})(ROOT);
const links = [];
// who each role in a "Signed by" column is: the record's own addresses (its JSON twin), then the demo's fixed roles
const instDemo = JSON.parse(readFileSync(join(ROOT, "deploy/instantiate.demo.json"), "utf8"));
const mainRun = JSON.parse(readFileSync(join(runsDir, `${RILLO}.json`), "utf8"));
// the deployer is whoever created the contract, read from the chain, not from a file
const deployer = (await get(`/cosmwasm/wasm/v1/contract/${RILLO}`)).contract_info.creator;
const FIXED_ROLES = { underwriter: instDemo.underwriter, treasury: instDemo.treasury, deployer, ...(mainRun.addrs ?? {}) };
// other words a "Signed by" cell starts with for the same role
const ROLE_ALIASES = { evm: "sub" };
function rolesFor(mdPath) {
  const twin = mdPath.replace(/\.md$/, ".json");
  const out = { ...FIXED_ROLES };
  if (mdPath.startsWith(runsDir) && existsSync(twin)) {
    const rec = JSON.parse(readFileSync(twin, "utf8"));
    for (const [k, v] of Object.entries({ ...(rec.addrs ?? {}), ...rec })) if (typeof v === "string" && /^me1[0-9a-z]{38,}$/.test(v)) out[k] = v;
  }
  for (const [alias, role] of Object.entries(ROLE_ALIASES)) if (out[role] && !out[alias]) out[alias] = out[role];
  return out;
}
// the role a header label names, read from the record's own addresses; undefined when the label names none we know
function headerRole(label, roles, addr) {
  const pick = (...ks) => ks.map((k) => roles[k]).find(Boolean) ?? null;
  if (/multisig/.test(label)) return addr === termsMs ? termsMs : ms;
  if (/\bshop\b/.test(label)) return SHOP;
  if (/\b(rillo|contract)\b/.test(label)) return RILLOS.has(addr) ? addr : RILLO;
  if (/sponsor|deployer/.test(label)) return pick("sponsor", "deployer");
  if (/keeper/.test(label)) return pick("keeper");
  if (/underwriter/.test(label)) return pick("underwriter");
  if (/\bagent\b/.test(label)) return pick("agent");
  if (/sub-account|\bevm\b/.test(label)) return pick("sub");
  if (/second borrower|new me id/.test(label)) return pick("borrower2");
  if (/main account/.test(label)) return pick("main", "borrower");
  if (/borrower|buyer/.test(label)) return pick("borrower", "buyer");
  if (/seller/.test(label)) return pick("seller");
  if (/lender/.test(label)) return pick("lender");
  return undefined;
}
const headers = [];
const sender = (t) => {
  const m = t.tx.body.messages[0] ?? {};
  return m.sender ?? m.from_address ?? m.creator ?? m.granter ?? m.owner ?? m.depositor ?? m.account ?? null; // account: x/wstaking fixed deposits
};
for (const p of mdFiles.sort()) {
  const roles = rolesFor(p);
  let signedCol = -1;
  readFileSync(p, "utf8")
    .split("\n")
    .forEach((line, i) => {
      // a run record's header names who's who: "Agent: [me1…]", "Gas sponsor (the deployer key): [me1…]", "ME ID 26…: main account [me1…]"
      if (relative(ROOT, p).startsWith("demo/runs/") && i < 12 && !line.startsWith("|"))
        for (const m of line.matchAll(/\[(me1[0-9a-z]{38,})\]/g)) {
          const label = line.slice(0, m.index).split(/[;.)](?=\s)|\]\([^)]*\)/).pop().toLowerCase();
          const want = headerRole(label, roles, m[1]);
          // "ME ID N: main account [me1…]" or "[me1…](…), ME ID N"
          const did = label.match(/me id (\d{6,})/)?.[1] ?? line.slice(m.index + m[0].length).match(/^\([^)]*\),?[^;[]*?\bME ID (\d{6,})/)?.[1];
          headers.push({ file: relative(ROOT, p), line: i + 1, label: label.trim().replace(/:$/, ""), addr: m[1], want, did });
        }
      if (/^\|\s*#\s*\|/.test(line)) signedCol = line.split("|").map((c) => c.trim()).findIndex((c) => /^(signed by|signer)$/i.test(c));
      else if (!line.startsWith("|")) signedCol = -1;
      for (const m of line.matchAll(/\/transactions\/([0-9A-Fa-f]{64})/g)) {
        // in a run record's table, the cell before the link is the step's result: it must agree with the tx too
        const cells = line.split("|").map((c) => c.trim());
        const at = cells.findIndex((c) => c.includes(m[1]));
        const result = relative(ROOT, p).startsWith("demo/runs/") && at > 1 ? cells[at - 1] : null;
        // a "Signed by" cell naming a key type must match the key on chain
        const signer = result !== null ? cells.slice(1, at).find((c) => /\b(eth_)?secp256k1\b/.test(c)) ?? null : null;
        // and the role it names (keeper, main, sub, agent, ...) must be the address that signed
        const role = signedCol > 0 && result !== null ? cells[signedCol]?.match(/^([a-z0-9_]+)/i)?.[1].toLowerCase() : undefined;
        // a step title that says the keeper or the underwriter acts names who signed, too
        const actor = result !== null ? cells.slice(1, at).join(" ").match(/\b(?:the )?(keeper|underwriter|underwriting)(?: agent)? (?:marks|lowers|clears|sets|reviews|repays|auto-repays|writes)\b/i)?.[1].toLowerCase().replace("underwriting", "underwriter") : undefined;
        // and a title that calls the repayment late or on time must agree with the chain's on_time
        const title = result !== null ? cells.slice(1, at - 1).join(" ") : "";
        links.push({ file: relative(ROOT, p), line: i + 1, hash: m[1].toUpperCase(), refused: /refused/i.test(line), result, row: result !== null ? line : null, signer, role, roleAddr: role ? roles[role] : undefined, actor, actorAddr: actor ? roles[actor] : undefined, title });
      }
    });
}
const byFile = new Map();
let rolesChecked = 0, actorsChecked = 0, titlesTimed = 0;
await pool(links, 6, async (l) => {
  const t = await tx(l.hash);
  const r = byFile.get(l.file) ?? { n: 0, bad: [] };
  r.n++;
  if (!t) r.bad.push(`${l.file}:${l.line}: ${l.hash} is not on ${CHAIN_ID}`);
  else if (l.refused !== (t.code !== 0)) r.bad.push(`${l.file}:${l.line}: the line ${l.refused ? "says refused" : "reads as a success"}, but on chain ${l.hash.slice(0, 10)}… ${outcome(t)}`);
  else {
    if (l.result) for (const c of claimProblems(l.result.replace(/`/g, ""), t)) r.bad.push(`${l.file}:${l.line}: says ${c}`);
    const got = t.tx.auth_info.signer_infos[0]?.public_key?.["@type"] ?? "";
    if (l.signer && /eth_secp256k1/.test(l.signer) !== /ethsecp256k1/.test(got)) r.bad.push(`${l.file}:${l.line}: says signed by "${l.signer}", but the key on chain is ${got}`);
    // fail closed: a role the record doesn't define can't be checked, so it's an error
    if (l.role && !l.roleAddr) r.bad.push(`${l.file}:${l.line}: says signed by "${l.role}", a role this record doesn't name an address for`);
    if (l.roleAddr && sender(t) !== l.roleAddr) r.bad.push(`${l.file}:${l.line}: says signed by ${l.role} (${l.roleAddr}), but ${sender(t)} signed it`);
    if (l.actorAddr && sender(t) !== l.actorAddr) r.bad.push(`${l.file}:${l.line}: says the ${l.actor} acts (${l.actorAddr}), but ${sender(t)} signed it`);
    if (l.result !== null) for (const c of titleProblems(l.title, t, l.result)) r.bad.push(`${l.file}:${l.line}: says ${c}`);
    if (l.title) {
      const a = t.code === 0 ? attrsOf(t) : {};
      const saysLate = /\b(late|overdue)\b/i.test(l.title), saysOnTime = /\bon time\b/i.test(l.title);
      if (a.on_time !== undefined && saysLate !== saysOnTime && saysOnTime !== (a.on_time === "true"))
        r.bad.push(`${l.file}:${l.line}: the step's title says ${saysOnTime ? "on time" : "late"}, but the chain says on_time=${a.on_time}`);
      else if (a.on_time !== undefined && (saysLate || saysOnTime)) titlesTimed++;
    }
    if (l.row) for (const c of gasProblems(l.row.replace(l.result ?? "", "").replace(/`/g, ""), t)) r.bad.push(`${l.file}:${l.line}: says ${c}`);
    if (l.actorAddr) actorsChecked++;
    if (l.role) rolesChecked += l.roleAddr ? 1 : 0;
  }
  byFile.set(l.file, r);
});
for (const [file, r] of [...byFile].sort()) {
  r.bad.forEach(fail);
  if (!r.bad.length) say(`  ok   ${file.replace(RILLO, "<rillo>")}: ${r.n} links`);
}
// headers: fail closed on a label we can't place, and check any "ME ID N" against ME's own Did query
let headersChecked = 0;
for (const h of headers) {
  const where = `${h.file.replace(RILLO, "<rillo>")}:${h.line}`;
  if (h.want === undefined) fail(`${where}: header "${h.label}" names an address, but no role this check knows`);
  else if (h.want === null) fail(`${where}: header "${h.label}" names a role this record has no address for`);
  else if (h.want !== h.addr) fail(`${where}: header "${h.label}" gives ${h.addr}, but the record's ${h.label} is ${h.want}`);
  else if (h.did && (await get(`/metaearth/did/did?address=${h.addr}`))?.info?.did !== h.did) fail(`${where}: says ME ID ${h.did} for ${h.addr}, but ME's Did query disagrees`);
  else headersChecked++;
}
// "Rillo: [me1…], code 131 (0.4.5)": the code the contract ran at the record's last step (its on-chain code history),
// and the version DEPLOY.md's checksum table gives that code
const histories = new Map();
for (const c of RILLOS) histories.set(c, ((await get(`/cosmwasm/wasm/v1/contract/${c}/history`))?.entries ?? []).map((e) => ({ code: Number(e.code_id), at: Number(e.updated?.block_height ?? 0) })));
const codeAt = (c, h) => histories.get(c).filter((e) => e.at <= h).at(-1)?.code;
let codesChecked = 0;
for (const p of mdFiles.filter((x) => relative(ROOT, x).startsWith("demo/runs/"))) {
  const file = relative(ROOT, p);
  const m = readFileSync(p, "utf8").split("\n").slice(0, 12).join("\n").match(/^Rillo:.*?\bcode (\d+)(?: \((\d+\.\d+\.\d+)\))?/m);
  const named = m?.[0].match(/\[(me1[0-9a-z]{58})\]/)?.[1];
  const contract = RILLOS.has(named) ? named : RILLO;
  if (!m) continue;
  const heights = (await Promise.all(links.filter((l) => l.file === file && l.result !== null).map((l) => tx(l.hash)))).filter(Boolean).map((t) => Number(t.height));
  const where = file.replace(RILLO, "<rillo>");
  if (!heights.length) { fail(`${where}: the header says code ${m[1]}, but the record has no step to date it by`); continue; }
  const ran = codeAt(contract, Math.max(...heights));
  const version = pinned.find((x) => x.code === Number(m[1]))?.name.match(/(\d+\.\d+\.\d+)/)?.[1];
  if (ran !== Number(m[1])) fail(`${where}: the header says code ${m[1]}, but Rillo ran code ${ran} at the record's last step`);
  else if (m[2] && version !== m[2]) fail(`${where}: the header says code ${m[1]} is ${m[2]}, but DEPLOY.md's checksum table gives ${version ?? "no version"}`);
  else codesChecked++;
}
say(`  ok   ${codesChecked} run-record headers name the code Rillo ran at their last step (its on-chain code history) and that code's version in DEPLOY.md`);
say(`  ok   ${headersChecked} addresses in run-record headers are the record's own (agent, keeper, sponsor, borrower, ...); every ME ID beside one is ME's answer for it`);
say(`  ok   ${rolesChecked} "Signed by" roles and ${actorsChecked} step titles naming the keeper or underwriter name the address that signed; ${titlesTimed} titles calling a repayment late or on time agree with the chain`);

// 7. what each transaction did, and who signed it
say("\nWhat each transaction did");
const msAddr = ms;
const codeIds = new Set(pinned.map((x) => Number(x.code)));
const OTHER = new Set([
  "/cosmwasm.wasm.v1.MsgStoreCode",
  "/cosmwasm.wasm.v1.MsgUpdateAdmin",
  "/cosmos.bank.v1beta1.MsgSend",
  "/cosmos.feegrant.v1beta1.MsgGrantAllowance",
  "/metaearth.kyc.MsgCreateSubAccount",
  "/metaearth.wstaking.MsgDoFixedDepositForSctPrompt",
]);
const kinds = new Map();
for (const [hash, p] of txCache) {
  const t = await p;
  if (!t) continue;
  const body = t.tx.body;
  // contract calls carry the memo the Run screen groups by; code uploads and instantiation (DEPLOY.md) may not
  const calls = body.messages.some((m) => m["@type"] === "/cosmwasm.wasm.v1.MsgExecuteContract");
  if (calls && !/^rillo/i.test(body.memo)) fail(`${hash.slice(0, 10)}…: memo "${body.memo}" is not one of Rillo's`);
  for (const m of body.messages) {
    const type = m["@type"];
    let what = type.split(".").pop();
    if (type === "/cosmwasm.wasm.v1.MsgExecuteContract" || type === "/cosmwasm.wasm.v1.MsgMigrateContract") {
      const to = RILLOS.has(m.contract) ? "Rillo" : m.contract === SHOP ? "shop" : m.contract === msAddr || m.contract === termsMs ? "multisig" : null;
      if (!to) fail(`${hash.slice(0, 10)}…: ${what} to ${m.contract}, which is not Rillo, the shop or the admin multisig`);
      what = `${to ?? m.contract} ${type.endsWith("MsgMigrateContract") ? "migrate" : Object.keys(m.msg ?? {})[0]}`;
    } else if (type === "/cosmwasm.wasm.v1.MsgInstantiateContract") {
      if (!codeIds.has(Number(m.code_id))) fail(`${hash.slice(0, 10)}…: instantiates code ${m.code_id}, which DEPLOY.md's table doesn't pin`);
      what = `instantiate code ${m.code_id}`;
    } else if (!OTHER.has(type)) fail(`${hash.slice(0, 10)}…: unexpected message ${type}`);
    kinds.set(what, (kinds.get(what) ?? 0) + 1);
  }
}
say(`  ok   messages: ${[...kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ")}`);
const firstSender = (t) => {
  const m = t.tx.body.messages[0];
  return m.sender ?? m.from_address ?? m.creator ?? m.granter ?? m.owner ?? m.depositor ?? m.account ?? null; // account: x/wstaking fixed deposits
};
const keyType = (t) => t.tx.auth_info.signer_infos[0]?.public_key?.["@type"] ?? "";
let keyOk = 0;
const mains = new Set();
const subs = [];
for (const st of signed) {
  const t = await tx(st.hash);
  if (!t) continue;
  const eth = /eth_secp256k1/.test(st.signer);
  const got = keyType(t);
  if (eth !== /ethsecp256k1/.test(got)) fail(`${st.file} ${st.path}: recorded as signed by "${st.signer}", but the key on chain is ${got}`);
  else keyOk++;
  if (/^main\b/.test(st.signer)) mains.add(firstSender(t));
  if (/^(sub|EVM sub-account)\b/.test(st.signer)) subs.push({ st, who: firstSender(t) });
}
for (const main of mains) {
  const did = await get(`/metaearth/did/did?address=${main}`);
  const sub = did?.info?.sub_account ?? "";
  for (const { st, who } of subs) if (who !== sub) fail(`${st.file} ${st.path}: signed by ${who}, but ME lists ${sub || "no sub-account"} for ${main}`);
  if (subs.length && subs.every((x) => x.who === sub)) say(`  ok   ${subs.length} sub-account steps were signed by ${sub}, the sub_account ME lists for ${main}`);
}
say(`  ok   ${keyOk} of ${signed.length} steps that name a key type were signed with that kind of key`);

say(`\n${txCache.size} distinct transactions read (${jsonCount} in run records, ${links.length} links in ${byFile.size} Markdown files).`);
say(problems.length ? `${problems.length} PROBLEM(S): the repo and the chain disagree.` : "Everything the repo records matches the chain.");
if (mdOut) writeFileSync(mdOut, ["## On-chain check (`npm run judge`)", "", "```", ...lines, "```", ""].join("\n"), { flag: "a" });
process.exit(problems.length ? 1 : 0);
