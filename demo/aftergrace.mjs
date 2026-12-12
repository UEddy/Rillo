#!/usr/bin/env node
// Contract 0.4.4 on chain: a promotion needs the score, and a repayment after grace books a default.
//
//   node demo/aftergrace.mjs <rillo contract>
//
// Two ME IDs on mechain_400-1:
//   1. the deployer sends the run's first borrower gas money (it holds very little MEC);
//   2-3. that borrower (tier 2, held at tier 1's limit by a score of 300) borrows half its limit and repays on
//      time after the minimum age: in 0.4.3 that would have raised the tier to 3; in 0.4.4 it reports
//      promotion = score and the tier stays;
//   4. the second ME ID (from demo/overdue.mjs) borrows a small loan and leaves it past due + grace;
//   5. it tries to put money in its repayment vault: refused (PastGrace), so the vault can't settle the loan
//      as merely late;
//   6. it repays the loan itself, after grace: the contract books a default (default_booked), the same
//      record as a keeper's MarkDefault followed by repayment, and nothing is frozen since nothing is owed.
// Refused steps are simulated first (they must fail with the expected reason), then sent with a fixed gas limit
// so the refusal is on chain. Finished steps are saved at once to demo/runs/<rillo>.aftergrace.json and a rerun
// skips them. Three keys at hidden prompts: the first borrower, the second borrower and the deployer. Testnet only.

import { writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { CHAIN_ID, RPC, SigningCosmWasmClient, DirectSecp256k1HdWallet, GasPrice, lcd, txLink, accountLink, promptHidden, refuseEnvKeys, estimateFee, feeFor, executeMsg, mec, PREFIX } from "../deploy/lib.mjs";
import { registerSecret } from "../agents/lib/redact.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const [RILLO] = process.argv.slice(2);
if (!/^me1[0-9a-z]{58}$/.test(RILLO ?? "")) {
  console.error("usage: node demo/aftergrace.mjs <rillo contract>");
  process.exit(2);
}
refuseEnvKeys();

const GAS_MONEY = 1_000_000n; // 0.01 MEC for the first borrower's fee and gas
const SMALL = 2_000_000n; // 0.02 MEC: the second borrower's loan, left past grace
const VAULT_TRY = 500_000n; // 0.005 MEC: the refused vault deposit
const MARGIN_S = 15;
const FILE = `${HERE}runs/${RILLO}.aftergrace`;

const saved = existsSync(`${FILE}.json`) ? JSON.parse(readFileSync(`${FILE}.json`, "utf8")) : null;
const steps = saved?.steps ?? [];
const done = (id) => steps.find((s) => s.id === id);
const line = (s = "") => console.log(s);
const smart = async (msg) => (await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/smart/${encodeURIComponent(Buffer.from(JSON.stringify(msg)).toString("base64"))}`)).data;
const attrs = (r) => Object.fromEntries((r.events ?? []).filter((e) => e.type === "wasm").flatMap((e) => e.attributes.map((x) => [x.key, x.value])));
const said = (rawLog) => (rawLog ?? "").match(/message index: \d+: (.*): execute wasm contract failed/)?.[1] ?? rawLog;
const memo = (id) => `rillo aftergrace: ${id}`;
const chainSecs = async () => Math.floor(Date.parse((await lcd("/cosmos/base/tendermint/v1beta1/blocks/latest")).block.header.time) / 1000);
const waitUntil = async (t, why) => {
  line(`   waiting for chain time ${new Date(t * 1000).toISOString()} (${why})`);
  while ((await chainSecs()) < t) await new Promise((s) => setTimeout(s, 10_000));
};
const half = (limit, bps) => (BigInt(limit) * BigInt(bps) + 9999n) / 10000n; // the smallest loan that counts

const node = await lcd("/cosmos/base/tendermint/v1beta1/node_info");
if (node.default_node_info.network !== CHAIN_ID) throw new Error(`node is on ${node.default_node_info.network}, not ${CHAIN_ID}`);
const info = await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}`);
const cw2 = JSON.parse(Buffer.from((await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/raw/${Buffer.from("contract_info").toString("base64")}`)).data, "base64").toString());
if (cw2.version < "0.4.4") throw new Error("Rillo must run 0.4.4 or later");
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
const b1 = await wallet("First borrower (tier 2, score 300)");
const b2 = await wallet("Second borrower (the new ME ID)");
const dp = await wallet("Deployer (sends the gas money)");
if (dp.address !== info.contract_info.creator) throw new Error(`that key is ${dp.address}, not Rillo's deployer ${info.contract_info.creator}`);
const price = GasPrice.fromString("0.02umec");
const client = async (x) => SigningCosmWasmClient.connectWithSigner(RPC, x.w, { gasPrice: price });
const [c1, c2, cd] = await Promise.all([client(b1), client(b2), client(dp)]);

const identity = async (addr) => {
  const d = (await lcd(`/metaearth/did/did?address=${addr}`)).info;
  if (d.address !== addr) throw new Error("the Did answer names another address; stopping");
  if (d.kycLevel !== "KYC_LEVEL_TWO" || d.status !== "DID_STATUS_ACTIVE") throw new Error(`${addr}'s ME ID is ${d.status} ${d.kycLevel}`);
  return d.did;
};
const DID1 = await identity(b1.address);
const DID2 = await identity(b2.address);
line(`first borrower ${b1.address} (ME ID ${DID1}), second ${b2.address} (ME ID ${DID2}), deployer ${dp.address}`);

const before = saved?.before ?? {
  borrower: await smart({ credit_by_address: { address: b1.address } }),
  borrower2: await smart({ credit_by_address: { address: b2.address } }),
};
if (!saved) {
  const c = before.borrower;
  if (c.record.tier < 2 || c.score.score >= 400) throw new Error(`the first borrower is tier ${c.record.tier}, score ${c.score.score}: this run needs a record held down by its score`);
  if (c.record.active_loans || before.borrower2.record.active_loans) throw new Error("both borrowers must start with no loan open");
}

const save = (extra = {}) => {
  mkdirSync(`${HERE}runs`, { recursive: true });
  writeFileSync(`${FILE}.json`, JSON.stringify({ contract: RILLO, chain: CHAIN_ID, borrower: b1.address, borrower2: b2.address, deployer: dp.address, dids: { borrower: DID1, borrower2: DID2 }, before, steps, ...extra }, null, 2) + "\n");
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

// 1. gas money for the first borrower
if (!done("gas")) {
  const r = await cd.sendTokens(dp.address, b1.address, [{ denom: "umec", amount: String(GAS_MONEY) }], feeFor(200_000, price), memo("gas"));
  if (r.code !== 0) throw new Error(`gas failed: ${r.rawLog}`);
  record("gas", "The deployer sends the first borrower gas money", { hash: r.transactionHash, height: r.height, signer: "deployer (secp256k1)" }, mec(GAS_MONEY));
}

// 4 first, so its grace runs while the first borrower's steps happen: the second ME ID's small loan
if (!done("late_borrow")) {
  const r = await call(b2.address, c2, "borrower2", { borrow: { amount: String(SMALL) } }, 0, "late_borrow");
  record("late_borrow", "The second ME ID borrows a small loan and leaves it unpaid", r, `loan ${r.attrs.loan_id}: ${mec(SMALL)}`, { loan_id: Number(r.attrs.loan_id) });
}
const lateId = done("late_borrow").loan_id;

// 2-3. the first borrower: a qualifying loan, repaid on time, no promotion the score can't use
if (!done("capped_borrow")) {
  const c = await smart({ credit_by_address: { address: b1.address } });
  const amount = half(c.limit, cfg.min_utilization_bps);
  const r = await call(b1.address, c1, "borrower", { borrow: { amount: String(amount) } }, 0, "capped_borrow");
  record("capped_borrow", `The first borrower (tier ${c.record.tier}, score ${c.score.score}) borrows half the limit the score allows`, r, `loan ${r.attrs.loan_id}: ${mec(amount)}`, { loan_id: Number(r.attrs.loan_id) });
}
if (!done("capped_repay")) {
  const id = done("capped_borrow").loan_id;
  const loan = await smart({ loan: { id } });
  await waitUntil(Math.floor(Number(loan.opened_at) / 1e9) + Number(cfg.min_promotion_age_secs) + 5, "the minimum loan age");
  const owed = await owedOn(id);
  const r = await call(b1.address, c1, "borrower", { repay: { loan_id: id } }, owed, "capped_repay");
  if (r.attrs.promotion !== "score") throw new Error(`expected promotion=score, got ${r.attrs.promotion}`);
  record("capped_repay", "Repaid on time after the minimum age, with the score still under 400", r, `loan ${id}: ${mec(owed)}; on time: ${r.attrs.on_time}, promotion: ${r.attrs.promotion}, tier ${r.attrs.tier}, score ${r.attrs.score}`);
}

// 5. past due + grace: the vault takes nothing more
const late = await smart({ loan: { id: lateId } });
const lateDue = Math.floor(Number(late.due_at) / 1e9);
await waitUntil(lateDue + Number(cfg.grace_secs) + MARGIN_S, "the small loan's due time + grace");
if (!done("refused_vault")) {
  const l = await smart({ loan: { id: lateId } });
  if (l.status !== "active") throw new Error(`loan ${lateId} is ${l.status}; it must be unmarked for this step`);
  const r = await call(b2.address, c2, "borrower2", { fund_vault: {} }, VAULT_TRY, "refused_vault", "past due and grace");
  record("refused_vault", "Past due + grace: the second ME ID tries to fill its repayment vault", r, `refused: ${r.said}`);
}

// 6. repaid after grace: a default
if (!done("late_repay")) {
  const owed = await owedOn(lateId);
  const r = await call(b2.address, c2, "borrower2", { repay: { loan_id: lateId } }, owed, "late_repay");
  if (r.attrs.default_booked !== "true") throw new Error(`expected default_booked=true, got ${JSON.stringify(r.attrs)}`);
  record("late_repay", "The second ME ID repays the small loan itself, late, after grace", r, `loan ${lateId}: ${mec(owed)}; on time: ${r.attrs.on_time}, default booked, tier ${r.attrs.tier}, score ${r.attrs.score}`);
}

const after = {
  borrower: await smart({ credit_by_address: { address: b1.address } }),
  borrower2: await smart({ credit_by_address: { address: b2.address } }),
};
const finished = new Date().toISOString();
save({ finished, after });

const fig = (c) => `tier ${c.record.tier}, score ${c.score.score}, limit ${mec(BigInt(c.limit))}, ${c.record.defaults} default(s), frozen ${c.frozen}`;
const md = [
  "# A promotion needs the score; a repayment after grace is a default (mechain_400-1)",
  "",
  `Rillo: [${RILLO}](${accountLink(RILLO)}), code ${info.contract_info.code_id} (${cw2.version})`,
  `First borrower: [${b1.address}](${accountLink(b1.address)}), ME ID ${DID1}, the lifecycle's borrower`,
  `Second borrower: [${b2.address}](${accountLink(b2.address)}), ME ID ${DID2}, from the past-grace run`,
  `Finished: ${finished}`,
  "",
  "Run by `node demo/aftergrace.mjs`. Contract 0.4.4 raises a tier only if the score can use the new tier (tier 2 and up",
  "need 400), so a record held down by its score stops climbing. A loan its borrower repays after due + grace books a",
  "default, the same record as a keeper marking it first, and the repayment vault takes nothing while a loan is past",
  "grace. Refused steps were simulated first, then sent so the refusal is on chain. The demo copy's 10-minute term and",
  "5-minute grace apply.",
  "",
  "| # | Step | Signed by | Result | Tx |",
  "|---|------|-----------|--------|----|",
  ...steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.signer} | ${s.result.replace(/\|/g, "/")} | [${s.hash.slice(0, 10)}...](${txLink(s.hash)}) |`),
  "",
  "Read from the chain (the credit query) before and after the run:",
  "",
  `- ME ID ${DID1}: ${fig(before.borrower)} at the start; ${fig(after.borrower)} at the end.`,
  `- ME ID ${DID2}: ${fig(before.borrower2)} at the start; ${fig(after.borrower2)} at the end.`,
  "",
].join("\n");
writeFileSync(`${FILE}.md`, md);
line(`\nrecord: demo/runs/${RILLO}.aftergrace.md`);
process.exit(0);
