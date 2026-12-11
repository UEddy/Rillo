#!/usr/bin/env node
// A loan past due and grace stops the whole ME ID before anyone marks it (contract 0.4.2 / 0.4.3).
//
//   node demo/overdue.mjs <rillo contract> <pay-later shop>
//
// A fresh borrower with its own testnet ME ID (issued by ME's faucet page) shows, on mechain_400-1:
//   1. the deployer sends the borrower gas money (it brings no MEC of its own);
//   2-3. a first loan of half the limit, repaid on time after the minimum age: promoted to tier 1,
//      and the pay-later shop (min tier 1) now quotes it;
//   4. a small loan, left unpaid;
//   5. inside that loan's grace, a second loan of half the new limit;
//   6. past due + grace, nobody has marked the small loan: the credit query shows nothing available,
//      the borrower's next borrow is refused (PastGrace), and so is the shop's checkout (it reads
//      `available`, with no change to the shop);
//   7. the second loan is repaid on time, but there's no promotion while the small one is past grace
//      (promotion = overdue);
//   8. the small loan is repaid, late, and credit is available again.
// Refused steps are simulated first (they must fail with the expected reason), then sent with a fixed gas
// limit so the refusal is on chain. Finished steps are saved at once to demo/runs/<rillo>.overdue.json and
// a rerun skips them. Two keys at hidden prompts: the borrower and the deployer. Testnet only.

import { writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { CHAIN_ID, RPC, SigningCosmWasmClient, DirectSecp256k1HdWallet, GasPrice, lcd, txLink, accountLink, promptHidden, refuseEnvKeys, estimateFee, feeFor, executeMsg, mec, PREFIX } from "../deploy/lib.mjs";
import { registerSecret } from "../agents/lib/redact.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const [RILLO, SHOP] = process.argv.slice(2);
if (!/^me1[0-9a-z]{58}$/.test(RILLO ?? "") || !/^me1[0-9a-z]{58}$/.test(SHOP ?? "")) {
  console.error("usage: node demo/overdue.mjs <rillo contract> <pay-later shop>");
  process.exit(2);
}
refuseEnvKeys();

const GAS_MONEY = 5_000_000n; // 0.05 MEC: fees and gas for the whole run
const SMALL = 1_000_000n; // 0.01 MEC: the loan left to run past grace
const MARGIN_S = 15;
const FILE = `${HERE}runs/${RILLO}.overdue`;

const saved = existsSync(`${FILE}.json`) ? JSON.parse(readFileSync(`${FILE}.json`, "utf8")) : null;
const steps = saved?.steps ?? [];
const snapshots = saved?.snapshots ?? {};
const done = (id) => steps.find((s) => s.id === id);
const line = (s = "") => console.log(s);
const smartOf = async (c, msg) => (await lcd(`/cosmwasm/wasm/v1/contract/${c}/smart/${encodeURIComponent(Buffer.from(JSON.stringify(msg)).toString("base64"))}`)).data;
const smart = (msg) => smartOf(RILLO, msg);
const attrs = (r) => Object.fromEntries((r.events ?? []).filter((e) => e.type === "wasm").flatMap((e) => e.attributes.map((x) => [x.key, x.value])));
const said = (rawLog) => (rawLog ?? "").match(/message index: \d+: (.*): execute wasm contract failed/)?.[1] ?? rawLog;
const memo = (id) => `rillo overdue: ${id}`;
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
if (cw2.version < "0.4.3") throw new Error("Rillo must run 0.4.3 or later");
const cfg = await smart({ config: {} });
const shopCfg = await smartOf(SHOP, { config: {} });
if (shopCfg.rillo !== RILLO) throw new Error("that shop reads another Rillo");
line(`Rillo ${RILLO} (code ${info.contract_info.code_id}, ${cw2.version}): term ${cfg.loan_term_secs} s, grace ${cfg.grace_secs} s; shop ${SHOP} (min tier ${shopCfg.min_tier})`);

const ask = async (label) => {
  const p = (await promptHidden(`${label} seed phrase (input hidden): `)).trim().split(/\s+/).join(" ");
  registerSecret(p);
  return p;
};
const bWallet = await DirectSecp256k1HdWallet.fromMnemonic(await ask("Borrower (the new ME ID)"), { prefix: PREFIX });
const [{ address: BORROWER }] = await bWallet.getAccounts();
const dWallet = await DirectSecp256k1HdWallet.fromMnemonic(await ask("Deployer (sends the gas money)"), { prefix: PREFIX });
const [{ address: DEPLOYER }] = await dWallet.getAccounts();
if (DEPLOYER !== info.contract_info.creator) throw new Error(`that key is ${DEPLOYER}, not Rillo's deployer ${info.contract_info.creator}`);
const price = GasPrice.fromString("0.02umec");
const borrower = await SigningCosmWasmClient.connectWithSigner(RPC, bWallet, { gasPrice: price });
const deployer = await SigningCosmWasmClient.connectWithSigner(RPC, dWallet, { gasPrice: price });

const did = (await lcd(`/metaearth/did/did?address=${BORROWER}`)).info;
if (did.address !== BORROWER) throw new Error("the Did answer names another address; stopping");
if (did.kycLevel !== "KYC_LEVEL_TWO" || did.status !== "DID_STATUS_ACTIVE") throw new Error(`the borrower's ME ID is ${did.status} ${did.kycLevel}; it needs an active level 2`);
line(`borrower ${BORROWER}: ME ID ${did.did} (${did.kycLevel}), deployer ${DEPLOYER}`);

const before = saved?.record_before ?? (await smart({ credit_by_address: { address: BORROWER } }));
if (!saved && (before.record.loans_taken > 0 || before.record.tier !== 0)) throw new Error("start from a new ME ID: this one has borrowed before");

const save = (extra = {}) => {
  mkdirSync(`${HERE}runs`, { recursive: true });
  writeFileSync(`${FILE}.json`, JSON.stringify({ contract: RILLO, chain: CHAIN_ID, shop: SHOP, did: did.did, borrower: BORROWER, deployer: DEPLOYER, record_before: before, snapshots, steps, ...extra }, null, 2) + "\n");
};
const record = (id, title, r, result, more = {}) => {
  steps.push({ id, title, hash: r.hash, height: r.height, refused: !!r.refused, signer: r.signer, result, ...more });
  save();
  line(`${steps.length}. ${title}: ${result}\n   ${txLink(r.hash)}`);
};

/** A contract call by the borrower. With `expect`, it must be refused in simulation, then is sent so the refusal is on chain. */
async function call(contract, msg, funds, id, expect) {
  const coins = funds ? [{ denom: "umec", amount: String(funds) }] : [];
  const m = executeMsg(BORROWER, contract, msg, coins);
  let fee;
  if (expect) {
    let why = null;
    try {
      await borrower.simulate(BORROWER, [m], "");
    } catch (e) {
      why = e.message;
    }
    if (!why?.includes(expect)) throw new Error(`expected a refusal with "${expect}", got: ${why ?? "success"}. Nothing was sent.`);
    fee = feeFor(400_000, price);
  } else fee = await estimateFee(borrower, BORROWER, [m], price);
  const r = await borrower.signAndBroadcast(BORROWER, [m], fee, memo(id));
  if (expect) {
    if (r.code === 0) throw new Error(`${id} was expected to be refused but succeeded: ${txLink(r.transactionHash)}`);
    return { hash: r.transactionHash, height: r.height, refused: true, said: said(r.rawLog), signer: "borrower (secp256k1)" };
  }
  if (r.code !== 0) throw new Error(`${id} failed (code ${r.code}): ${r.rawLog}\n  ${txLink(r.transactionHash)}`);
  return { hash: r.transactionHash, height: r.height, attrs: attrs(r), signer: "borrower (secp256k1)" };
}
const owedOn = async (id) => {
  const loan = await smart({ loan: { id } });
  return BigInt(loan.principal) + BigInt(loan.fee) - BigInt(loan.repaid);
};

// 1. gas money
if (!done("fund")) {
  const fee = feeFor(200_000, price);
  const r = await deployer.sendTokens(DEPLOYER, BORROWER, [{ denom: "umec", amount: String(GAS_MONEY) }], fee, memo("fund"));
  if (r.code !== 0) throw new Error(`fund failed: ${r.rawLog}`);
  record("fund", "The deployer sends the new borrower gas money", { hash: r.transactionHash, height: r.height, signer: "deployer (secp256k1)" }, mec(GAS_MONEY));
}

// 2-3. a qualifying loan, repaid on time: tier 0 -> 1
if (!done("first_borrow")) {
  const c = await smart({ credit_by_address: { address: BORROWER } });
  const amount = half(c.limit, cfg.min_utilization_bps);
  const r = await call(RILLO, { borrow: { amount: String(amount) } }, 0, "first_borrow");
  record("first_borrow", "The new ME ID borrows half its tier-0 limit", r, `loan ${r.attrs.loan_id}: ${mec(amount)}`, { loan_id: Number(r.attrs.loan_id) });
}
if (!done("first_repay")) {
  const id = done("first_borrow").loan_id;
  const loan = await smart({ loan: { id } });
  await waitUntil(Math.floor(Number(loan.opened_at) / 1e9) + Number(cfg.min_promotion_age_secs) + 5, "the minimum loan age");
  const owed = await owedOn(id);
  const r = await call(RILLO, { repay: { loan_id: id } }, owed, "first_repay");
  record("first_repay", "Repaid on time after the minimum age", r, `${mec(owed)}; on time: ${r.attrs.on_time}, promotion: ${r.attrs.promotion}, tier ${r.attrs.tier}, score ${r.attrs.score}`);
}
if (!snapshots.shop_before) {
  snapshots.shop_before = await smartOf(SHOP, { quote: { address: BORROWER } });
  save();
}
line(`   shop quote at tier 1: eligible ${snapshots.shop_before.eligible}, up to ${mec(BigInt(snapshots.shop_before.max_amount))}`);

// 4. a small loan, left to run late
if (!done("small_borrow")) {
  const r = await call(RILLO, { borrow: { amount: String(SMALL) } }, 0, "small_borrow");
  record("small_borrow", "A small loan, left unpaid", r, `loan ${r.attrs.loan_id}: ${mec(SMALL)}`, { loan_id: Number(r.attrs.loan_id) });
}
const smallId = done("small_borrow").loan_id;
const small = await smart({ loan: { id: smallId } });
const smallDue = Math.floor(Number(small.due_at) / 1e9);

// 5. inside its grace, a second loan of half the new limit
if (!done("second_borrow")) {
  await waitUntil(smallDue + MARGIN_S, "the small loan's due time: it is now in grace");
  const c = await smart({ credit_by_address: { address: BORROWER } });
  const amount = half(c.limit, cfg.min_utilization_bps);
  const r = await call(RILLO, { borrow: { amount: String(amount) } }, 0, "second_borrow");
  record("second_borrow", `Inside the small loan's grace, it borrows half its tier-${c.record.tier} limit`, r, `loan ${r.attrs.loan_id}: ${mec(amount)}`, { loan_id: Number(r.attrs.loan_id) });
}
const secondId = done("second_borrow").loan_id;

// 6. past due + grace, unmarked
await waitUntil(smallDue + Number(cfg.grace_secs) + MARGIN_S, "the small loan's due time + grace");
if (!snapshots.past_grace) {
  const c = await smart({ credit_by_address: { address: BORROWER } });
  if (c.available !== "0") throw new Error(`the credit query still shows ${c.available} available`);
  const l = await smart({ loan: { id: smallId } });
  if (l.status !== "active") throw new Error(`loan ${smallId} is ${l.status}; it must be unmarked for this step`);
  snapshots.past_grace = { at: await chainSecs(), credit: c, loan_status: l.status, shop_quote: await smartOf(SHOP, { quote: { address: BORROWER } }) };
  save();
}
line(`   credit query: limit ${mec(BigInt(snapshots.past_grace.credit.limit))}, available ${snapshots.past_grace.credit.available}, frozen ${snapshots.past_grace.credit.frozen}; loan ${smallId} still ${snapshots.past_grace.loan_status}`);
if (!done("refused_borrow")) {
  const r = await call(RILLO, { borrow: { amount: String(SMALL) } }, 0, "refused_borrow", "past due and grace");
  record("refused_borrow", "Past due + grace, unmarked: the borrower asks for another loan", r, `refused: ${r.said}`);
}
if (!done("refused_checkout")) {
  const r = await call(SHOP, { checkout: { reference: "overdue-demo", amount: String(SMALL) } }, 0, "refused_checkout", "no free credit");
  record("refused_checkout", "The same buyer checks out at the pay-later shop", r, `refused: ${r.said}`);
}

// 7. the second loan, on time, but no promotion while the small one is past grace
if (!done("second_repay")) {
  const owed = await owedOn(secondId);
  const r = await call(RILLO, { repay: { loan_id: secondId } }, owed, "second_repay");
  if (r.attrs.promotion !== "overdue") throw new Error(`expected promotion=overdue, got ${r.attrs.promotion}`);
  record("second_repay", "The second loan is repaid on time", r, `loan ${secondId}: ${mec(owed)}; on time: ${r.attrs.on_time}, promotion: ${r.attrs.promotion}, tier ${r.attrs.tier}`);
}

// 8. the small loan, late
if (!done("small_repay")) {
  const owed = await owedOn(smallId);
  const r = await call(RILLO, { repay: { loan_id: smallId } }, owed, "small_repay");
  record("small_repay", "The small loan is repaid, late", r, `loan ${smallId}: ${mec(owed)}; on time: ${r.attrs.on_time}, tier ${r.attrs.tier}, score ${r.attrs.score}`);
}

const after = await smart({ credit_by_address: { address: BORROWER } });
if (after.available === "0") throw new Error("still nothing available after both loans are repaid");
const finished = new Date().toISOString();
save({ finished, record_after: after.record, after: { tier: after.record.tier, score: after.score.score, limit: after.limit, available: after.available } });

const pg = snapshots.past_grace;
const md = [
  "# A loan past grace stops the ME ID before anyone marks it (mechain_400-1)",
  "",
  `Rillo: [${RILLO}](${accountLink(RILLO)}), code ${info.contract_info.code_id} (${cw2.version}); pay-later shop [${SHOP}](${accountLink(SHOP)}), unchanged since it was deployed`,
  `Borrower: [${BORROWER}](${accountLink(BORROWER)}), a new testnet ME ID ${did.did} (${did.kycLevel}) from ME's faucet page, with nothing borrowed before this run`,
  `Finished: ${finished}`,
  "",
  "Run by `node demo/overdue.mjs`. CosmWasm has no timers, so a loan past due and grace stays active until someone",
  "sends MarkDefault. Since 0.4.2 the ME ID can't borrow meanwhile, and since 0.4.3 the credit query says so (nothing",
  "available) and the tier can't rise. Refused steps were simulated first, then sent so the refusal is on chain. The",
  "demo copy's 10-minute term and 5-minute grace apply.",
  "",
  "| # | Step | Signed by | Result | Tx |",
  "|---|------|-----------|--------|----|",
  ...steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.signer} | ${s.result.replace(/\|/g, "/")} | [${s.hash.slice(0, 10)}...](${txLink(s.hash)}) |`),
  "",
  `Read from the chain at ${new Date(pg.at * 1000).toISOString()}, past the small loan's due time + grace, before any step above refused anything:`,
  `the credit query for ME ID ${did.did} showed a limit of ${mec(BigInt(pg.credit.limit))}, ${pg.credit.available} available and frozen ${pg.credit.frozen}; loan ${smallId} was still ${pg.loan_status};`,
  `the shop's quote was eligible ${pg.shop_quote.eligible}${pg.shop_quote.reason ? ` ("${pg.shop_quote.reason}")` : ""}. At tier 1, before the small loan, the shop quoted up to ${mec(BigInt(snapshots.shop_before.max_amount))}.`,
  "",
  `ME ID ${did.did} before: tier ${before.record.tier}, score ${before.score.score}. After: tier ${after.record.tier}, score ${after.score.score}, ${mec(BigInt(after.available))} available.`,
  "",
].join("\n");
writeFileSync(`${FILE}.md`, md);
line(`\nrecord: demo/runs/${RILLO}.overdue.md`);
process.exit(0);
