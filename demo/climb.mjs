#!/usr/bin/env node
// A clean record climbs the ladder, on chain: a new ME ID that has never borrowed goes from tier 0 to the top.
//
//   node demo/climb.mjs <rillo contract address>
//
// One fresh advanced testnet ME ID on mechain_400-1:
//   1. gas: the deployer sends the borrower gas and fee money (only if it is short);
//   2. for each tier below the top: borrow 60% of the limit (the promotion needs at least min_utilization_bps),
//      wait until the loan is old enough and the last step up is out of its cooldown, then repay it on time.
//      Each repayment reports promotion = promoted and the new tier.
// Every step is saved at once to demo/runs/<contract>.climb.json and a rerun skips it. Two keys at hidden
// prompts: the borrower and the deployer. Testnet only.

import { writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { CHAIN_ID, RPC, SigningCosmWasmClient, DirectSecp256k1HdWallet, GasPrice, lcd, txLink, accountLink, promptHidden, refuseEnvKeys, estimateFee, feeFor, executeMsg, mec, PREFIX } from "../deploy/lib.mjs";
import { registerSecret } from "../agents/lib/redact.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const RILLO = process.argv[2];
if (!/^me1[0-9a-z]{58}$/.test(RILLO ?? "")) {
  console.error("usage: node demo/climb.mjs <rillo contract address>");
  process.exit(2);
}
refuseEnvKeys();

const USE_BPS = 6000n; // 60% of each limit: above the 50% a promotion needs, with room for the 1% fee
const GAS_MONEY = 2_000_000n; // 0.02 MEC: every loan fee plus the gas of six transactions, with room to spare
const FILE = `${HERE}runs/${RILLO}.climb`;
const saved = existsSync(`${FILE}.json`) ? JSON.parse(readFileSync(`${FILE}.json`, "utf8")) : null;
const steps = saved?.steps ?? [];
const done = (id) => steps.find((s) => s.id === id);
const line = (s = "") => console.log(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const smart = async (msg) => (await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/smart/${encodeURIComponent(Buffer.from(JSON.stringify(msg)).toString("base64"))}`)).data;
const attrs = (r) => Object.fromEntries((r.events ?? []).filter((e) => e.type === "wasm").flatMap((e) => e.attributes.map((x) => [x.key, x.value])));
const memo = (id) => `rillo climb: ${id}`;

const node = await lcd("/cosmos/base/tendermint/v1beta1/node_info");
if (node.default_node_info.network !== CHAIN_ID) throw new Error(`node is on ${node.default_node_info.network}, not ${CHAIN_ID}`);
const info = await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}`);
const cw2 = JSON.parse(Buffer.from((await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/raw/${Buffer.from("contract_info").toString("base64")}`)).data, "base64").toString());
const cfg = await smart({ config: {} });
const ladder = cfg.limit_ladder.map(BigInt);
line(`Rillo ${RILLO} (code ${info.contract_info.code_id}, ${cw2.version}): ladder ${ladder.map(mec).join(" / ")}, hold ${cfg.min_promotion_age_secs} s, cooldown ${cfg.promotion_cooldown_secs} s`);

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
const b = await wallet("Borrower (a fresh ME ID that has never borrowed)");
const dp = await wallet("Deployer (sends gas money if needed)");
if (dp.address !== info.contract_info.creator) throw new Error(`that key is ${dp.address}, not Rillo's deployer ${info.contract_info.creator}`);
const price = GasPrice.fromString("0.02umec");
const [cb, cd] = await Promise.all([b, dp].map((x) => SigningCosmWasmClient.connectWithSigner(RPC, x.w, { gasPrice: price })));

const d = (await lcd(`/metaearth/did/did?address=${b.address}`)).info;
if (d.address !== b.address) throw new Error(`the Did answer for ${b.address} names another address; stopping`);
if (d.kycLevel !== "KYC_LEVEL_TWO" || d.status !== "DID_STATUS_ACTIVE") throw new Error(`${b.address}'s ME ID is ${d.status} ${d.kycLevel}`);
const DID = d.did;
line(`borrower ${b.address} (ME ID ${DID}), deployer ${dp.address}`);

const reading = () => smart({ credit_by_address: { address: b.address } });
const before = saved?.before ?? (await reading());
if (!saved && Number(before.record.loans_taken) !== 0) throw new Error(`ME ID ${DID} has borrowed before; this run needs a clean record`);

const save = (extra = {}) => {
  mkdirSync(`${HERE}runs`, { recursive: true });
  writeFileSync(`${FILE}.json`, JSON.stringify({ contract: RILLO, chain: CHAIN_ID, borrower: b.address, deployer: dp.address, dids: { borrower: DID }, before, steps, ...(saved?.finished ? { finished: saved.finished, after: saved.after } : {}), ...extra }, null, 2) + "\n");
};
const record = (id, title, r, result, more = {}) => {
  steps.push({ id, title, hash: r.hash, height: r.height, refused: false, signer: r.signer, result, ...more });
  save();
  line(`${steps.length}. ${title}: ${result}\n   ${txLink(r.hash)}`);
};
async function call(msg, funds, id) {
  const m = executeMsg(b.address, RILLO, msg, funds ? [{ denom: "umec", amount: String(funds) }] : []);
  const r = await cb.signAndBroadcast(b.address, [m], await estimateFee(cb, b.address, [m], price), memo(id));
  if (r.code !== 0) throw new Error(`${id} failed (code ${r.code}): ${r.rawLog}\n  ${txLink(r.transactionHash)}`);
  return { hash: r.transactionHash, height: r.height, attrs: attrs(r), signer: "borrower (secp256k1)" };
}
const owedOn = async (id) => {
  const loan = await smart({ loan: { id } });
  return BigInt(loan.principal) + BigInt(loan.fee) - BigInt(loan.repaid);
};
const chainNow = async () => Date.parse((await lcd("/cosmos/base/tendermint/v1beta1/blocks/latest")).block.header.time) / 1000;

// 1. gas and fee money, only if the borrower is short
if (!done("gas") && !steps.length) {
  const bal = BigInt((await lcd(`/cosmos/bank/v1beta1/balances/${b.address}/by_denom?denom=umec`)).balance.amount);
  if (bal < GAS_MONEY) {
    const r = await cd.sendTokens(dp.address, b.address, [{ denom: "umec", amount: String(GAS_MONEY) }], feeFor(200_000, price), memo("gas"));
    if (r.code !== 0) throw new Error(`gas failed: ${r.rawLog}`);
    record("gas", "The deployer sends the borrower gas and fee money", { hash: r.transactionHash, height: r.height, signer: "deployer (secp256k1)" }, mec(GAS_MONEY));
  }
}

// 2. one qualifying loan per step up
for (let tier = 0; tier < ladder.length - 1; tier++) {
  const n = tier + 1;
  if (!done(`borrow_${n}`)) {
    const c = await reading();
    if (Number(c.record.tier) !== tier) throw new Error(`expected tier ${tier}, the record is at tier ${c.record.tier}`);
    const amount = (BigInt(c.limit) * USE_BPS) / 10_000n;
    const r = await call({ borrow: { amount: String(amount) } }, 0, `borrow_${n}`);
    record(`borrow_${n}`, `Tier ${tier}: it borrows ${mec(amount)} (limit ${mec(BigInt(c.limit))})`, r, `loan ${r.attrs.loan_id}: ${mec(amount)}`, { loan_id: Number(r.attrs.loan_id) });
  }
  if (!done(`repay_${n}`)) {
    const id = done(`borrow_${n}`).loan_id;
    const loan = await smart({ loan: { id } });
    const c = await reading();
    const opened = Number(BigInt(loan.opened_at ?? loan.created_at) / 1_000_000_000n);
    const last = Number(BigInt(c.record.last_promoted_at ?? 0) / 1_000_000_000n);
    const ready = Math.max(opened + Number(cfg.min_promotion_age_secs), last ? last + Number(cfg.promotion_cooldown_secs) : 0) + 8;
    for (let now = await chainNow(); now < ready; now = await chainNow()) {
      line(`   waiting ${Math.ceil(ready - now)} s for the hold and the cooldown`);
      await sleep(Math.min(30, ready - now + 2) * 1000);
    }
    const owed = await owedOn(id);
    const r = await call({ repay: { loan_id: id } }, owed, `repay_${n}`);
    if (r.attrs.promotion !== "promoted") throw new Error(`repay ${n} reported promotion: ${r.attrs.promotion}`);
    record(`repay_${n}`, `It repays loan ${id} on time: tier ${tier} → ${r.attrs.tier}`, r, `loan ${id}: ${mec(owed)}; on time: ${r.attrs.on_time}, promotion: ${r.attrs.promotion}, tier ${r.attrs.tier}, score ${r.attrs.score}`);
  }
}

const after = saved?.after ?? (await reading());
const finished = saved?.finished ?? new Date().toISOString();
save({ finished, after });

const fig = (c) => `tier ${c.record.tier}, limit ${mec(BigInt(c.limit))}, score ${c.score.score}, ${c.record.defaults} defaults, ${mec(BigInt(c.available))} available`;
const md = [
  "# A clean record climbs to the top tier (mechain_400-1)",
  "",
  `Rillo: [${RILLO}](${accountLink(RILLO)}), code ${info.contract_info.code_id} (${cw2.version})`,
  `Borrower: [${b.address}](${accountLink(b.address)}), ME ID ${DID}, no loan before this run`,
  `Finished: ${finished}`,
  "",
  "Run by `node demo/climb.mjs`. A new advanced ME ID starts at tier 0. Each step up takes one loan that used at least",
  `half its limit, was held at least ${cfg.min_promotion_age_secs} s and was repaid on time, at least ${cfg.promotion_cooldown_secs} s after the last step up. These are`,
  "the demo copy's shortened times; the product's are 7 days each, so the same climb takes at least three weeks there.",
  "",
  "| # | Step | Signed by | Result | Tx |",
  "|---|------|-----------|--------|----|",
  ...steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.signer} | ${s.result.replace(/\|/g, "/")} | [${s.hash.slice(0, 10)}...](${txLink(s.hash)}) |`),
  "",
  "Read from the chain (the credit query) before and after the run:",
  "",
  `- before: ${fig(before)}`,
  `- after: ${fig(after)}`,
  "",
].join("\n");
writeFileSync(`${FILE}.md`, md);
line(`\nrecord: demo/runs/${RILLO}.climb.md`);
process.exit(0);
