#!/usr/bin/env node
// Contract 0.4.5 on chain: the vault money that counts is what was there when grace ended.
//
//   node demo/vault.mjs <rillo contract>
//
// The second ME ID (from demo/overdue.mjs) on mechain_400-1:
//   1. borrows a small loan;
//   2. near the end of grace, puts the whole amount owed in its repayment vault (allowed: grace isn't over);
//   3. once grace is over, tries to take it back out: refused (PastGrace). MarkDefault spends the vault first,
//      so taking it out then would move the loss onto first-loss lenders;
//   4. sends AutoRepay on the loan: refused (PastGrace). Past its own grace a loan is closed by the borrower's own
//      repayment (a default, 0.4.4) or by MarkDefault;
//   5. the keeper sends MarkDefault: the vault covers the loan, so it closes late (`instead_of: default`) and the
//      record gains no default. The money was in the contract before grace ended.
// It also reads the first borrower's record, held at tier 1's limit by a score of 300: since 0.4.5 the credit
// query's next_tier_limit is tier 2's limit, the next one that record can reach, not tier 3's.
// Refused steps are simulated first (they must fail with the expected reason), then sent with a fixed gas limit so
// the refusal is on chain. Finished steps are saved at once to demo/runs/<rillo>.vault.json and a rerun skips them.
// Two keys at hidden prompts: the second borrower and the keeper. Testnet only.

import { writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { CHAIN_ID, RPC, SigningCosmWasmClient, DirectSecp256k1HdWallet, GasPrice, lcd, txLink, accountLink, promptHidden, refuseEnvKeys, estimateFee, feeFor, executeMsg, mec, PREFIX } from "../deploy/lib.mjs";
import { registerSecret } from "../agents/lib/redact.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const [RILLO] = process.argv.slice(2);
if (!/^me1[0-9a-z]{58}$/.test(RILLO ?? "")) {
  console.error("usage: node demo/vault.mjs <rillo contract>");
  process.exit(2);
}
refuseEnvKeys();

const FIRST = "me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6"; // the lifecycle's borrower, read only
const SMALL = 2_000_000n; // 0.02 MEC
const BACK = 500_000n; // 0.005 MEC: the refused withdrawal
const FUND_BEFORE_END_S = 45; // fund the vault this long before grace ends
const MARGIN_S = 15;
const FILE = `${HERE}runs/${RILLO}.vault`;

const saved = existsSync(`${FILE}.json`) ? JSON.parse(readFileSync(`${FILE}.json`, "utf8")) : null;
const steps = saved?.steps ?? [];
const done = (id) => steps.find((s) => s.id === id);
const line = (s = "") => console.log(s);
const smart = async (msg) => (await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/smart/${encodeURIComponent(Buffer.from(JSON.stringify(msg)).toString("base64"))}`)).data;
const attrs = (r) => Object.fromEntries((r.events ?? []).filter((e) => e.type === "wasm").flatMap((e) => e.attributes.map((x) => [x.key, x.value])));
const said = (rawLog) => (rawLog ?? "").match(/message index: \d+: (.*): execute wasm contract failed/)?.[1] ?? rawLog;
const memo = (id) => `rillo vault: ${id}`;
const chainSecs = async () => Math.floor(Date.parse((await lcd("/cosmos/base/tendermint/v1beta1/blocks/latest")).block.header.time) / 1000);
const waitUntil = async (t, why) => {
  line(`   waiting for chain time ${new Date(t * 1000).toISOString()} (${why})`);
  while ((await chainSecs()) < t) await new Promise((s) => setTimeout(s, 5_000));
};

const node = await lcd("/cosmos/base/tendermint/v1beta1/node_info");
if (node.default_node_info.network !== CHAIN_ID) throw new Error(`node is on ${node.default_node_info.network}, not ${CHAIN_ID}`);
const info = await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}`);
const cw2 = JSON.parse(Buffer.from((await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/raw/${Buffer.from("contract_info").toString("base64")}`)).data, "base64").toString());
if (cw2.version < "0.4.5") throw new Error("Rillo must run 0.4.5 or later");
const cfg = await smart({ config: {} });
line(`Rillo ${RILLO} (code ${info.contract_info.code_id}, ${cw2.version}): term ${cfg.loan_term_secs} s, grace ${cfg.grace_secs} s`);

const ask = async (label) => {
  const p = (await promptHidden(`${label} seed phrase (input hidden): `)).trim().split(/\s+/).join(" ");
  registerSecret(p);
  return p;
};
const wallet = async (label) => {
  const w = await DirectSecp256k1HdWallet.fromMnemonic(await ask(label), { prefix: PREFIX });
  const [{ address }] = await w.getAccounts();
  return { w, address };
};
const b2 = await wallet("Second borrower (the new ME ID)");
const kp = await wallet("Keeper (marks the default)");
const price = GasPrice.fromString("0.02umec");
const client = async (x) => SigningCosmWasmClient.connectWithSigner(RPC, x.w, { gasPrice: price });
const [c2, ck] = await Promise.all([client(b2), client(kp)]);

const d = (await lcd(`/metaearth/did/did?address=${b2.address}`)).info;
if (d.address !== b2.address) throw new Error("the Did answer names another address; stopping");
if (d.kycLevel !== "KYC_LEVEL_TWO" || d.status !== "DID_STATUS_ACTIVE") throw new Error(`${b2.address}'s ME ID is ${d.status} ${d.kycLevel}`);
const DID2 = d.did;
const DID1 = (await lcd(`/metaearth/did/did?address=${FIRST}`)).info.did;
line(`second borrower ${b2.address} (ME ID ${DID2}), keeper ${kp.address}`);

const before = saved?.before ?? {
  borrower2: await smart({ credit_by_address: { address: b2.address } }),
  borrower: await smart({ credit_by_address: { address: FIRST } }),
  vault: (await smart({ vault: { did: DID2 } })),
};
if (!saved && before.borrower2.record.active_loans) throw new Error("the second borrower must start with no loan open");

const save = (extra = {}) => {
  mkdirSync(`${HERE}runs`, { recursive: true });
  writeFileSync(`${FILE}.json`, JSON.stringify({ contract: RILLO, chain: CHAIN_ID, borrower2: b2.address, keeper: kp.address, borrower: FIRST, dids: { borrower2: DID2, borrower: DID1 }, before, steps, ...extra }, null, 2) + "\n");
};
const record = (id, title, r, result, more = {}) => {
  steps.push({ id, title, hash: r.hash, height: r.height, refused: !!r.refused, signer: r.signer, result, ...more });
  save();
  line(`${steps.length}. ${title}: ${result}\n   ${txLink(r.hash)}`);
};

/** A Rillo call by `who`. With `expect`, it must be refused in simulation, then is sent so the refusal is on chain. */
async function call(who, cl, role, msg, funds, id, expect) {
  const coins = funds ? [{ denom: "umec", amount: String(funds) }] : [];
  const m = executeMsg(who, RILLO, msg, coins);
  let fee;
  if (expect) {
    let why = null;
    try {
      await cl.simulate(who, [m], "");
    } catch (e) {
      why = e.message;
    }
    if (!why?.includes(expect)) throw new Error(`expected a refusal with "${expect}", got: ${why ?? "success"}. Nothing was sent.`);
    fee = feeFor(400_000, price);
  } else fee = await estimateFee(cl, who, [m], price);
  const r = await cl.signAndBroadcast(who, [m], fee, memo(id));
  const signer = `${role} (secp256k1)`;
  if (expect) {
    if (r.code === 0) throw new Error(`${id} was expected to be refused but succeeded: ${txLink(r.transactionHash)}`);
    return { hash: r.transactionHash, height: r.height, refused: true, said: said(r.rawLog), signer };
  }
  if (r.code !== 0) throw new Error(`${id} failed (code ${r.code}): ${r.rawLog}\n  ${txLink(r.transactionHash)}`);
  return { hash: r.transactionHash, height: r.height, attrs: attrs(r), signer };
}
const owedOn = async (id) => {
  const loan = await smart({ loan: { id } });
  return BigInt(loan.principal) + BigInt(loan.fee) - BigInt(loan.repaid);
};

// 1. a small loan
if (!done("borrow")) {
  const r = await call(b2.address, c2, "borrower2", { borrow: { amount: String(SMALL) } }, 0, "borrow");
  record("borrow", "The second ME ID borrows a small loan", r, `loan ${r.attrs.loan_id}: ${mec(SMALL)}`, { loan_id: Number(r.attrs.loan_id) });
}
const id = done("borrow").loan_id;
const loan = await smart({ loan: { id } });
const due = Math.floor(Number(loan.due_at) / 1e9);
const graceEnd = due + Number(cfg.grace_secs);

// 2. the vault, inside grace
if (!done("fund")) {
  await waitUntil(graceEnd - FUND_BEFORE_END_S, "a little before grace ends");
  const owed = await owedOn(id);
  const r = await call(b2.address, c2, "borrower2", { fund_vault: {} }, owed, "fund");
  record("fund", "Inside grace, it puts everything it owes in its repayment vault", r, `${mec(owed)} in the vault, balance ${mec(BigInt(r.attrs.balance))}`, { owed: String(owed) });
}

// 3-4. after grace: the vault money stays put, and AutoRepay leaves the loan to MarkDefault
await waitUntil(graceEnd + MARGIN_S, "the end of grace");
const l = await smart({ loan: { id } });
if (l.status !== "active") throw new Error(`loan ${id} is ${l.status}; something else settled it first`);
if (!done("refused_withdraw")) {
  const r = await call(b2.address, c2, "borrower2", { withdraw_vault: { amount: String(BACK) } }, 0, "refused_withdraw", "past due and grace");
  record("refused_withdraw", "Past grace, it tries to take part of the vault back", r, `refused: ${r.said}`);
}
if (!done("refused_autorepay")) {
  const r = await call(b2.address, c2, "borrower2", { auto_repay: { loan_id: id } }, 0, "refused_autorepay", "past due and grace");
  record("refused_autorepay", "Past grace, it sends AutoRepay on the loan", r, `refused: ${r.said}`);
}

// 5. the keeper: MarkDefault spends the vault first, which covers it
if (!done("mark")) {
  const r = await call(kp.address, ck, "keeper", { mark_default: { loan_id: id } }, 0, "mark");
  if (r.attrs.instead_of !== "default") throw new Error(`expected the vault to settle it, got ${JSON.stringify(r.attrs)}`);
  record("mark", "The keeper sends MarkDefault: the vault pays first and covers the loan", r, `loan ${id} closed from the vault instead of defaulting; on time: ${r.attrs.on_time}, tier ${r.attrs.tier}, score ${r.attrs.score}`);
}

const after = {
  borrower2: await smart({ credit_by_address: { address: b2.address } }),
  borrower: await smart({ credit_by_address: { address: FIRST } }),
  vault: await smart({ vault: { did: DID2 } }),
};
const finished = new Date().toISOString();
save({ finished, after });

const fig = (c) => `tier ${c.record.tier}, score ${c.score.score}, limit ${mec(BigInt(c.limit))}, ${c.record.defaults} default(s), ${c.record.repaid_late} late`;
const b1 = after.borrower;
const md = [
  "# Vault money past grace stays put (mechain_400-1)",
  "",
  `Rillo: [${RILLO}](${accountLink(RILLO)}), code ${info.contract_info.code_id} (${cw2.version})`,
  `Second borrower: [${b2.address}](${accountLink(b2.address)}), ME ID ${DID2}, from the past-grace run`,
  `Keeper: [${kp.address}](${accountLink(kp.address)})`,
  `Finished: ${finished}`,
  "",
  "Run by `node demo/vault.mjs`. In contract 0.4.5 the vault money that counts is what was there when grace ended. After",
  "that nothing goes in (0.4.4) and nothing comes out, AutoRepay leaves the loan alone, and MarkDefault spends the vault",
  "first: if it covers the loan, the loan closes late and nobody loses anything. Every step is sent by `demo/vault.mjs`, step 5 with the keeper's key (the",
  "scheduled keeper would send the same message). Refused steps were simulated first, then",
  "sent so the refusal is on chain. The demo copy's 10-minute term and 5-minute grace apply.",
  "",
  "| # | Step | Signed by | Result | Tx |",
  "|---|------|-----------|--------|----|",
  ...steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.signer} | ${s.result.replace(/\|/g, "/")} | [${s.hash.slice(0, 10)}...](${txLink(s.hash)}) |`),
  "",
  "Read from the chain (the credit query) before and after the run:",
  "",
  `- ME ID ${DID2}: ${fig(before.borrower2)} at the start; ${fig(after.borrower2)} at the end.`,
  `- ME ID ${DID1}, read only: tier ${b1.record.tier}, score ${b1.score.score}, limit ${mec(BigInt(b1.limit))}; next tier limit ${b1.next_tier_limit ? mec(BigInt(b1.next_tier_limit)) : "none"} (tier ${b1.record.tier}'s own limit, once the score reaches 400).`,
  "",
].join("\n");
writeFileSync(`${FILE}.md`, md);
line(`\nrecord: demo/runs/${RILLO}.vault.md`);
process.exit(0);
