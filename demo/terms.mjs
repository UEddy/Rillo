#!/usr/bin/env node
// Rillo on the product's own terms, on chain: a 14-day loan from a contract deployed with
// deploy/instantiate.testnet.json (5 / 20 / 50 / 150 MEC ladder, 14-day term, 7-day grace,
// promotion after 7 days), not the demo copy's shortened clock.
//
//   node demo/terms.mjs <rillo contract address>
//
// On mechain_400-1:
//   1. fund_lender: the borrower's key sends the lender key the MEC it lends (both are this project's
//      testnet keys; only if the lender is short);
//   2. deposit_first_loss, deposit_senior: the lender fills both layers, first-loss first;
//   3. borrow: an advanced ME ID with no loan on this contract borrows at tier 0 on the 14-day term;
//   4. repay: it repays early. On time, but no step up: it used a tenth of the limit (a step up needs half,
//      held 7 days).
// Every step is saved at once to demo/runs/<contract>.terms.json and a rerun skips it. Two keys at
// hidden prompts: the borrower and the lender. Testnet only.

import { writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { CHAIN_ID, RPC, SigningCosmWasmClient, DirectSecp256k1HdWallet, GasPrice, lcd, txLink, accountLink, promptHidden, refuseEnvKeys, estimateFee, feeFor, executeMsg, mec, PREFIX } from "../deploy/lib.mjs";
import { registerSecret } from "../agents/lib/redact.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const RILLO = process.argv[2];
if (!/^me1[0-9a-z]{58}$/.test(RILLO ?? "")) {
  console.error("usage: node demo/terms.mjs <rillo contract address>");
  process.exit(2);
}
refuseEnvKeys();

const FIRST_LOSS = 30_000_000n; // 0.3 MEC
const SENIOR = 100_000_000n; // 1 MEC: first-loss is 23% of the pool, above the 10% new loans need
const BORROW = 50_000_000n; // 0.5 MEC, a tenth of tier 0's 5 MEC limit
const GAS = 1_000_000n; // 0.01 MEC for the lender's two deposits
const FILE = `${HERE}runs/${RILLO}.terms`;
const saved = existsSync(`${FILE}.json`) ? JSON.parse(readFileSync(`${FILE}.json`, "utf8")) : null;
const steps = saved?.steps ?? [];
const done = (id) => steps.find((s) => s.id === id);
const line = (s = "") => console.log(s);
const smart = async (msg) => (await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/smart/${encodeURIComponent(Buffer.from(JSON.stringify(msg)).toString("base64"))}`)).data;
const attrs = (r) => Object.fromEntries((r.events ?? []).filter((e) => e.type === "wasm").flatMap((e) => e.attributes.map((x) => [x.key, x.value])));
const memo = (id) => `rillo terms: ${id}`;
const iso = (secs) => new Date(Number(secs) * 1000).toISOString().replace(".000Z", "Z");

const node = await lcd("/cosmos/base/tendermint/v1beta1/node_info");
if (node.default_node_info.network !== CHAIN_ID) throw new Error(`node is on ${node.default_node_info.network}, not ${CHAIN_ID}`);
const info = await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}`);
const cw2 = JSON.parse(Buffer.from((await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/raw/${Buffer.from("contract_info").toString("base64")}`)).data, "base64").toString());
const cfg = await smart({ config: {} });
const want = JSON.parse(readFileSync(new URL("../deploy/instantiate.testnet.json", import.meta.url), "utf8"));
for (const k of ["loan_term_secs", "grace_secs", "min_promotion_age_secs", "promotion_cooldown_secs", "fee_bps"])
  if (Number(cfg[k]) !== Number(want[k])) throw new Error(`${k} is ${cfg[k]}, not instantiate.testnet.json's ${want[k]}: this run is for the real terms`);
if (cfg.limit_ladder.join() !== want.limit_ladder.join()) throw new Error("the ladder is not instantiate.testnet.json's");
const ladder = cfg.limit_ladder.map(BigInt);
line(`Rillo ${RILLO} (code ${info.contract_info.code_id}, ${cw2.version}): term ${cfg.loan_term_secs} s, grace ${cfg.grace_secs} s, ladder ${ladder.map(mec).join(" / ")}`);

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
const b = await wallet("Borrower (an advanced ME ID with no loan on this contract)");
const l = await wallet("Lender");
const price = GasPrice.fromString("0.02umec");
const [cb, cl] = await Promise.all([b, l].map((x) => SigningCosmWasmClient.connectWithSigner(RPC, x.w, { gasPrice: price })));

const d = (await lcd(`/metaearth/did/did?address=${b.address}`)).info;
if (d.address !== b.address) throw new Error(`the Did answer for ${b.address} names another address; stopping`);
if (d.kycLevel !== "KYC_LEVEL_TWO" || d.status !== "DID_STATUS_ACTIVE") throw new Error(`${b.address}'s ME ID is ${d.status} ${d.kycLevel}`);
const DID = d.did;
line(`borrower ${b.address} (ME ID ${DID}), lender ${l.address}`);

const reading = () => smart({ credit_by_address: { address: b.address } });
const before = saved?.before ?? (await reading());
if (!saved && Number(before.record.loans_taken) !== 0) throw new Error(`ME ID ${DID} has borrowed on this contract before; this run needs a clean record`);
const poolBefore = saved?.pool_before ?? (await smart({ pool: {} }));

const save = (extra = {}) => {
  mkdirSync(`${HERE}runs`, { recursive: true });
  writeFileSync(`${FILE}.json`, JSON.stringify({ contract: RILLO, chain: CHAIN_ID, borrower: b.address, lender: l.address, dids: { borrower: DID }, before, pool_before: poolBefore, steps, ...(saved?.finished ? { finished: saved.finished, after: saved.after, pool_after: saved.pool_after } : {}), ...(saved?.multisig ? { multisig: saved.multisig, deploy_steps: saved.deploy_steps } : {}), ...extra }, null, 2) + "\n");
};
const record = (id, title, r, result, more = {}) => {
  steps.push({ id, title, hash: r.hash, height: r.height, refused: false, signer: r.signer, result, ...more });
  save();
  line(`${steps.length}. ${title}: ${result}\n   ${txLink(r.hash)}`);
};
async function call(who, client, msg, funds, id) {
  const m = executeMsg(who.address, RILLO, msg, funds ? [{ denom: cfg.denom, amount: String(funds) }] : []);
  const r = await client.signAndBroadcast(who.address, [m], await estimateFee(client, who.address, [m], price), memo(id));
  if (r.code !== 0) throw new Error(`${id} failed (code ${r.code}): ${r.rawLog}\n  ${txLink(r.transactionHash)}`);
  return { hash: r.transactionHash, height: r.height, attrs: attrs(r), signer: `${who === b ? "borrower" : "lender"} (secp256k1)` };
}

// 1. the lender's money, only if it is short
if (!done("fund_lender") && !steps.length) {
  const bal = BigInt((await lcd(`/cosmos/bank/v1beta1/balances/${l.address}/by_denom?denom=umec`)).balance.amount);
  const need = FIRST_LOSS + SENIOR + GAS;
  if (bal < need) {
    const amount = need - bal;
    const r = await cb.sendTokens(b.address, l.address, [{ denom: "umec", amount: String(amount) }], feeFor(200_000, price), memo("fund_lender"));
    if (r.code !== 0) throw new Error(`fund_lender failed: ${r.rawLog}`);
    record("fund_lender", "The borrower's key sends the lender key the MEC it lends (both are this project's testnet keys)", { hash: r.transactionHash, height: r.height, signer: "borrower (secp256k1)" }, mec(amount));
  }
}

// 2. both layers, first-loss first
if (!done("deposit_first_loss")) {
  const r = await call(l, cl, { deposit: { tranche: "first_loss" } }, FIRST_LOSS, "deposit_first_loss");
  record("deposit_first_loss", `The lender deposits ${mec(FIRST_LOSS)} as first-loss`, r, `${mec(FIRST_LOSS)} deposited`);
}
if (!done("deposit_senior")) {
  const r = await call(l, cl, { deposit: { tranche: "senior" } }, SENIOR, "deposit_senior");
  record("deposit_senior", `The lender deposits ${mec(SENIOR)} as senior`, r, `${mec(SENIOR)} deposited`);
}

// 3. a tier-0 loan on the 14-day term
if (!done("borrow")) {
  const c = await reading();
  if (Number(c.record.tier) !== 0) throw new Error(`expected tier 0, the record is at tier ${c.record.tier}`);
  const r = await call(b, cb, { borrow: { amount: String(BORROW) } }, 0, "borrow");
  const loan = await smart({ loan: { id: Number(r.attrs.loan_id) } });
  record("borrow", `Tier 0: it borrows ${mec(BORROW)} (limit ${mec(BigInt(c.limit))}) on the 14-day term`, r, `loan ${r.attrs.loan_id}: ${mec(BORROW)}, fee ${mec(BigInt(r.attrs.fee))}, due_at ${r.attrs.due_at}`, {
    loan_id: Number(r.attrs.loan_id),
    due: iso(r.attrs.due_at),
    opened: iso(Number(BigInt(loan.opened_at) / 1_000_000_000n)),
  });
}

// 4. repaid early: on time, and too young to step up
if (!done("repay")) {
  const id = done("borrow").loan_id;
  const loan = await smart({ loan: { id } });
  const owed = BigInt(loan.principal) + BigInt(loan.fee) - BigInt(loan.repaid);
  const r = await call(b, cb, { repay: { loan_id: id } }, owed, "repay");
  record("repay", `It repays loan ${id} early, well before it is due`, r, `loan ${id}: ${mec(owed)}; on time: ${r.attrs.on_time}, promotion: ${r.attrs.promotion}, tier ${r.attrs.tier}, score ${r.attrs.score}`);
}

const after = saved?.after ?? (await reading());
const poolAfter = saved?.pool_after ?? (await smart({ pool: {} }));
const finished = saved?.finished ?? new Date().toISOString();
save({ finished, after, pool_after: poolAfter });

const borrowStep = done("borrow");
const fig = (c) => `tier ${c.record.tier}, limit ${mec(BigInt(c.limit))}, score ${c.score.score}, ${c.record.defaults} defaults, ${mec(BigInt(c.available))} available`;
const days = (s) => `${Number(s) / 86400} days`;
const md = [
  "# Rillo on its real terms: a 14-day loan (mechain_400-1)",
  "",
  `Rillo: [${RILLO}](${accountLink(RILLO)}), code ${info.contract_info.code_id} (${cw2.version}), deployed with \`deploy/instantiate.testnet.json\``,
  `Borrower: [${b.address}](${accountLink(b.address)}), ME ID ${DID}, no loan on this contract before this run`,
  `Lender: [${l.address}](${accountLink(l.address)})`,
  `Finished: ${finished}`,
  "",
  "Run by `node demo/terms.mjs`. Every other record runs on the demo copy, whose clock is shortened to minutes so a whole",
  `lifecycle fits in a recording. This contract runs the product's own settings: a ${Number(cfg.loan_term_secs) / 86400}-day term, ${days(cfg.grace_secs)} of grace, a`,
  `step up only after a loan is held ${days(cfg.min_promotion_age_secs)}, and limits of ${ladder.map(mec).join(", ")}. Its admin is a 2-of-3 multisig of its own`,
  "(`node deploy/deploy.mjs instantiate.testnet.json`, transactions below). The money is test MEC.",
  "",
  "| # | Step | Signed by | Result | Tx |",
  "|---|------|-----------|--------|----|",
  ...steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.signer} | ${s.result.replace(/\|/g, "/")} | [${s.hash.slice(0, 10)}...](${txLink(s.hash)}) |`),
  "",
  `Loan ${borrowStep.loan_id} was due ${borrowStep.due}, ${days(cfg.loan_term_secs)} after it opened, with grace to ${iso(Date.parse(borrowStep.due) / 1000 + Number(cfg.grace_secs))}.`,
  `Repaid early it counts as on time. It brings no step up, and the chain says why (\`promotion: ${String(steps.find((s) => s.id === "repay")?.result.match(/promotion: (\w+)/)?.[1])}\`):`,
  `the loan used a tenth of the ${mec(ladder[0])} limit, and a step up needs a loan that used at least ${Number(cfg.min_utilization_bps) / 100}% of it, held ${days(cfg.min_promotion_age_secs)}.`,
  "",
  ...(saved?.deploy_steps?.length
    ? [
        `How it was deployed (\`node deploy/deploy.mjs instantiate.testnet.json\`, reusing uploaded codes 198 and 109; admin multisig \`${saved.multisig}\`):`,
        "",
        "| # | Step | Signed by | Tx |",
        "|---|------|-----------|----|",
        ...saved.deploy_steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.signer} | [${s.hash.slice(0, 10)}...](${txLink(s.hash)}) |`),
        "",
      ]
    : []),
  "Read from the chain (the credit and pool queries) before and after the run:",
  "",
  `- before: ${fig(before)}`,
  `- after: ${fig(after)}`,
  `- pool: ${mec(BigInt(poolBefore.pool.idle))} idle and ${mec(BigInt(poolBefore.pool.lent))} lent before; ${mec(BigInt(poolAfter.pool.idle))} idle, ${mec(BigInt(poolAfter.pool.lent))} lent, first-loss ${poolAfter.first_loss_ratio_bps / 100}% of the pool after`,
  "",
].join("\n");
writeFileSync(`${FILE}.md`, md);
line(`\nrecord: demo/runs/${RILLO}.terms.md`);
process.exit(0);
