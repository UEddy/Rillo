#!/usr/bin/env node
// Re-checks, against ME Hub testnet, everything this repo says happened on chain. No keys, no writes.
//
//   cd deploy && npm ci && npm run judge          (or: node deploy/verify-runs.mjs [--md <summary.md>])
//
// 1. The node is mechain_400-1.
// 2. The live Rillo copy: both admin powers are the 2-of-3 multisig with the signers in
//    deploy/admin.demo.json, the multisig runs the pinned cw3 build, and Rillo runs the pinned
//    0.4.1 build (verifyAdmins, the same check as `deploy.mjs --verify`).
// 3. Every code id DEPLOY.md's checksum table names has, on chain, the sha256 that table gives.
// 4. The sample shop runs code 112, has no wasm admin and reads this Rillo.
// 5. Every transaction in demo/runs/*.json exists, at the recorded height, with the recorded outcome:
//    a step recorded as refused must have failed on chain, every other step must have succeeded.
// 6. Every explorer transaction link in the repo's Markdown exists on chain; a table row or line
//    that says "refused" must point at a failed transaction, any other at a successful one.
// 7. What each of those transactions did: a contract call's memo starts with "rillo", every contract message goes to
//    this Rillo, the shop or the admin multisig (or instantiates a code from DEPLOY.md's table), and every
//    other message is one of the few ME Hub / Cosmos kinds the runs use. A JSON step that names its
//    signer's key type ("secp256k1" / "eth_secp256k1") was signed with that kind of key, and the
//    sub-account steps were signed by the wallet ME lists as the main account's sub_account.
// Exit code 0 only if every check passes.

import { readFileSync, readdirSync, writeFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { CosmWasmClient, CHAIN_ID, RPC, LCD } from "./lib.mjs";
import { verifyAdmins, RILLO_SHA256 } from "./multisig.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const RILLO = "me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu";
const SHOP = "me1q8afd22a4xc8cquen7zlzpuy8tqw0h63d0r38j45w5q5yl5wd09s3gtnmp";
const SHOP_CODE = 112;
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
say("\nRun records (demo/runs/*.json)");
const runsDir = join(ROOT, "demo/runs");
let jsonCount = 0;
for (const f of readdirSync(runsDir).filter((x) => x.endsWith(".json")).sort()) {
  const steps = [];
  const walk = (x, path) => {
    if (Array.isArray(x)) return x.forEach((y, i) => walk(y, `${path}[${i}]`));
    if (!x || typeof x !== "object") return;
    if (typeof x.hash === "string" && /^[0-9A-F]{64}$/i.test(x.hash)) {
      const words = String(x.summary ?? x.result ?? "");
      const refused = x.refused === true || x.ok === false || (typeof x.code === "number" && x.code !== 0) || /^refused/i.test(words);
      steps.push({ path: x.id ?? path, hash: x.hash.toUpperCase(), height: x.height, refused, signer: x.signer });
    }
    for (const [k, y] of Object.entries(x)) walk(y, path ? `${path}.${k}` : k);
  };
  walk(JSON.parse(readFileSync(join(runsDir, f), "utf8")), "");
  const bad = [];
  await pool(steps, 6, async (s) => {
    const t = await tx(s.hash);
    if (!t) return bad.push(`${f} ${s.path}: ${s.hash} is not on ${CHAIN_ID}`);
    if (s.height && Number(t.height) !== Number(s.height)) bad.push(`${f} ${s.path}: ${s.hash} is at height ${t.height}, the record says ${s.height}`);
    if (s.refused !== (t.code !== 0)) bad.push(`${f} ${s.path}: recorded as ${s.refused ? "refused" : "succeeded"}, but on chain it ${outcome(t)}`);
  });
  jsonCount += steps.length;
  for (const st of steps) if (st.signer) signed.push({ file: f, ...st });
  bad.forEach(fail);
  if (!bad.length) say(`  ok   ${f.replace(RILLO, "<rillo>")}: ${steps.length} transactions, ${steps.filter((s) => s.refused).length} refused on purpose, each as recorded`);
}

// 6. explorer links in the Markdown
say("\nExplorer links in the docs (*.md)");
const mdFiles = [];
const skip = new Set(["node_modules", "target", ".git", "dist", "dist-mepass", "release"]);
(function find(dir) {
  for (const e of readdirSync(dir)) {
    if (skip.has(e)) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) find(p);
    else if (e.endsWith(".md")) mdFiles.push(p);
  }
})(ROOT);
const links = [];
for (const p of mdFiles.sort()) {
  readFileSync(p, "utf8")
    .split("\n")
    .forEach((line, i) => {
      for (const m of line.matchAll(/\/transactions\/([0-9A-Fa-f]{64})/g)) {
        links.push({ file: relative(ROOT, p), line: i + 1, hash: m[1].toUpperCase(), refused: /refused/i.test(line) });
      }
    });
}
const byFile = new Map();
await pool(links, 6, async (l) => {
  const t = await tx(l.hash);
  const r = byFile.get(l.file) ?? { n: 0, bad: [] };
  r.n++;
  if (!t) r.bad.push(`${l.file}:${l.line}: ${l.hash} is not on ${CHAIN_ID}`);
  else if (l.refused !== (t.code !== 0)) r.bad.push(`${l.file}:${l.line}: the line ${l.refused ? "says refused" : "reads as a success"}, but on chain ${l.hash.slice(0, 10)}… ${outcome(t)}`);
  byFile.set(l.file, r);
});
for (const [file, r] of [...byFile].sort()) {
  r.bad.forEach(fail);
  if (!r.bad.length) say(`  ok   ${file.replace(RILLO, "<rillo>")}: ${r.n} links`);
}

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
      const to = m.contract === RILLO ? "Rillo" : m.contract === SHOP ? "shop" : m.contract === msAddr ? "multisig" : null;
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
  return m.sender ?? m.from_address ?? m.creator ?? m.granter ?? m.owner ?? m.depositor ?? null;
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
