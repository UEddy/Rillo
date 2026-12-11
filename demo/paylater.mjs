#!/usr/bin/env node
// Another app using a Rillo record, on chain: a sample shop's pay-later checkout (contracts/rillo-paylater).
//
//   node demo/paylater.mjs <rillo contract address> <seller address>
//   SHOP=<shop contract> node demo/paylater.mjs ...   reuse a shop deployed by an earlier run
//
// Three keys are asked for at hidden prompts: the deployer (it runs the shop here), the borrower (the buyer,
// who holds the advanced testnet ME ID) and the lender (used only as an address with no ME ID).
//   1. upload the shop's wasm; the chain's checksum must match artifacts/rillo_paylater.wasm.
//   2. instantiate it (no wasm admin). It asks Rillo for its config first and refuses anything else.
//   3. fund its float.
//   4. refused: the buyer asks for more than the shop fronts for this ME ID.
//   5. refused: an address with no ME ID asks (Rillo has no record for it).
//   6. checkout: the shop pays the seller at once; the buyer owes it back within the term.
//   7. refused: a second order while the first is open (one per ME ID, whichever address asks).
//   8. (wait out the term) refused: the order is overdue.
//   9. the buyer pays the order back (late): the ME ID is free again.
// Every refusal is simulated first, then sent so it is on chain as a record. The buyer's Rillo record is read
// before and after: the shop only reads it, so it must not change.
//
// The run record goes to demo/runs/<rillo>.paylater.{json,md}. Testnet only.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  CHAIN_ID,
  RPC,
  SigningCosmWasmClient,
  DirectSecp256k1HdWallet,
  GasPrice,
  lcd,
  txLink,
  accountLink,
  promptWallet,
  refuseEnvKeys,
  estimateFee,
  feeFor,
  executeMsg,
  instantiateMsg,
  mec,
} from "../deploy/lib.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const WASM = new URL("../artifacts/rillo_paylater.wasm", import.meta.url).pathname;
const [RILLO, SELLER] = process.argv.slice(2);
const isAddr = (a, len) => new RegExp(`^me1[0-9a-z]{${len}}$`).test(a ?? "");
if (!isAddr(RILLO, 58) || !isAddr(SELLER, 38)) {
  console.error("usage: node demo/paylater.mjs <rillo contract address> <seller address>");
  process.exit(2);
}
refuseEnvKeys();

// The shop's policy, and the amounts (umec; 1 MEC = 10^8 umec). The term is short so the run can show an
// overdue order; the rest is what a shop might pick.
const POLICY = { min_tier: 1, limit_share_bps: 5_000, max_order: "10000000", term_secs: 180 };
const FLOAT = 15_000_000n; // 0.15 MEC
const ORDER = 3_000_000n; // 0.03 MEC
const OVER = 11_000_000n; // 0.11 MEC, over the 0.1 MEC cap

const out = [];
const line = (s = "") => {
  out.push(s);
  console.log(s);
};
const steps = [];
const record = (id, title, r, result) => {
  steps.push({ id, title, hash: r?.hash ?? null, height: r?.height ?? null, refused: !!r?.refused, result });
  line(`${steps.length}. ${title}: ${result}${r ? `\n   ${txLink(r.hash)}` : ""}`);
};
const smart = async (contract, msg) => {
  const b64 = Buffer.from(JSON.stringify(msg)).toString("base64");
  return (await lcd(`/cosmwasm/wasm/v1/contract/${contract}/smart/${encodeURIComponent(b64)}`)).data;
};
const balance = async (a) => BigInt((await lcd(`/cosmos/bank/v1beta1/balances/${a}/by_denom?denom=umec`)).balance?.amount ?? "0");
const attrs = (r) => Object.fromEntries((r.events ?? []).filter((e) => e.type === "wasm").flatMap((e) => e.attributes.map((x) => [x.key, x.value])));
const must = (r, what) => {
  if (r.code !== 0) throw new Error(`${what} failed (code ${r.code}): ${r.rawLog}\n  ${txLink(r.transactionHash)}`);
  return r;
};

const status = await lcd("/cosmos/base/tendermint/v1beta1/node_info");
if (status.default_node_info.network !== CHAIN_ID) throw new Error(`node is on ${status.default_node_info.network}, not ${CHAIN_ID}`);
const rcfg = await smart(RILLO, { config: {} });
line(`Rillo ${RILLO} on ${CHAIN_ID} (med ${status.application_version.version}), lending ${rcfg.denom}`);

const price = GasPrice.fromString("0.02umec");
const keys = {};
for (const [role, label] of [
  ["deployer", "Deployer (runs the sample shop here)"],
  ["borrower", "Borrower (the buyer; holds the advanced testnet ME ID)"],
  ["lender", "Lender (used only as an address with no ME ID)"],
]) {
  const { wallet, address } = await promptWallet(DirectSecp256k1HdWallet, label);
  keys[role] = { address, client: await SigningCosmWasmClient.connectWithSigner(RPC, wallet, { gasPrice: price }) };
}
const { deployer, borrower, lender } = keys;
const buyerDid = (await lcd(`/metaearth/did/did?address=${borrower.address}`)).info;
if (buyerDid.address !== borrower.address) throw new Error("the Did answer names another address; stopping");
const noId = await lcd(`/metaearth/did/did?address=${lender.address}`).catch(() => null);
if (noId?.info?.did) throw new Error("the lender address has an ME ID; this run needs one without");

/** Send a shop call. With `expect`, the contract must refuse it in simulation first; then it is sent
 *  with a fixed fee so the refusal is on chain. */
async function call(who, shop, msg, funds, memo, expect) {
  const m = executeMsg(who.address, shop, msg, funds);
  let fee;
  if (expect) {
    let why = null;
    try {
      await who.client.simulate(who.address, [m], "");
    } catch (e) {
      why = e.message;
    }
    if (!why?.includes(expect)) throw new Error(`expected a refusal with "${expect}", got: ${why ?? "success"}. Nothing was sent.`);
    fee = feeFor(400_000, price);
  } else {
    fee = await estimateFee(who.client, who.address, [m], price);
  }
  const r = await who.client.signAndBroadcast(who.address, [m], fee, `rillo paylater: ${memo}`);
  if (expect) {
    if (r.code === 0) throw new Error(`${memo} was expected to be refused but succeeded: ${txLink(r.transactionHash)}`);
    // wasmd's raw log: "failed to execute message; message index: 0: <the contract's words>: execute wasm contract failed"
    const said = (r.rawLog ?? "").match(/message index: \d+: (.*): execute wasm contract failed/)?.[1] ?? r.rawLog;
    return { hash: r.transactionHash, height: r.height, refused: true, said };
  }
  must(r, memo);
  return { hash: r.transactionHash, height: r.height, attrs: attrs(r) };
}

const credit0 = await smart(RILLO, { credit_by_address: { address: borrower.address } });
line(`Buyer ${borrower.address}, ME ID ${credit0.did}: Rillo tier ${credit0.record.tier}, score ${credit0.score.score}, free ${mec(credit0.available)}, frozen ${credit0.frozen}`);
line("");

let shop = process.env.SHOP;
let codeId = null;
if (!shop) {
  // 1. upload
  const wasm = readFileSync(WASM);
  const sha = createHash("sha256").update(wasm).digest("hex");
  const up = await deployer.client.upload(deployer.address, wasm, "auto", "rillo-paylater 0.1.0");
  codeId = up.codeId;
  const onChain = (await lcd(`/cosmwasm/wasm/v1/code/${codeId}`)).code_info.data_hash.toLowerCase();
  if (onChain !== sha) throw new Error(`code ${codeId} checksum ${onChain} is not the local ${sha}`);
  record("upload", `Upload the shop's wasm (code ${codeId}, sha256 ${sha.slice(0, 12)}…)`, { hash: up.transactionHash, height: up.height }, `checksum matches artifacts/rillo_paylater.wasm`);

  // 2. instantiate, no wasm admin: nobody can change the shop's code
  const init = { owner: null, rillo: RILLO, denom: rcfg.denom, seller: SELLER, ...POLICY };
  const im = instantiateMsg(deployer.address, codeId, init, "rillo-paylater-demo", "");
  const inst = must(await deployer.client.signAndBroadcast(deployer.address, [im], await estimateFee(deployer.client, deployer.address, [im], price), "rillo paylater: instantiate"), "instantiate");
  shop = inst.events.find((e) => e.type === "instantiate").attributes.find((x) => x.key === "_contract_address").value;
  record("instantiate", `Open the shop: tier ${POLICY.min_tier}+, up to half of the free Rillo credit and at most ${mec(POLICY.max_order)}, ${POLICY.term_secs} s to pay`, { hash: inst.transactionHash, height: inst.height }, `shop ${shop}`);

  // 3. float
  const f = await call(deployer, shop, { fund: {} }, [{ denom: rcfg.denom, amount: String(FLOAT) }], "fund");
  record("fund", `The shop puts ${mec(FLOAT)} in its float`, f, "funded");
} else {
  line(`Reusing shop ${shop}`);
}
const shopCfg = await smart(shop, { config: {} });
if (shopCfg.rillo !== RILLO || shopCfg.seller !== SELLER) throw new Error("that shop reads another Rillo or pays another seller");

const quote0 = await smart(shop, { quote: { address: borrower.address } });
line(`   quote for the buyer: eligible ${quote0.eligible}, up to ${mec(quote0.max_amount)}${quote0.reason ? ` (${quote0.reason})` : ""}`);
if (!quote0.eligible) throw new Error(`the buyer must be eligible to start: ${quote0.reason}`);

// 4-5. refusals before the order
const over = await call(borrower, shop, { checkout: { reference: "demo-over", amount: String(OVER) } }, [], "refused_over_limit", "over this ME ID's pay-later limit");
record("refused_over_limit", `The buyer asks for ${mec(OVER)}: refused, over the limit`, over, `refused: ${over.said}`);
const none = await call(lender, shop, { checkout: { reference: "demo-no-id", amount: "1000000" } }, [], "refused_no_me_id", "Rillo has no record");
record("refused_no_me_id", "An address with no ME ID asks for 0.01 MEC: refused", none, "refused: Rillo has no record to go on for this address (no ME ID)");

// 6. the order
const seller0 = await balance(SELLER);
const co = await call(borrower, shop, { checkout: { reference: "demo-order-1", amount: String(ORDER) } }, [], "checkout");
const orderId = Number(co.attrs.order_id);
const seller1 = await balance(SELLER);
record("checkout", `The buyer checks out ${mec(ORDER)}, pay later`, co, `order #${orderId} for ME ID ${co.attrs.did} (Rillo tier ${co.attrs.rillo_tier}, score ${co.attrs.rillo_score}); the seller was paid ${mec(seller1 - seller0)} at once`);

// 7. a second order while the first is open
const again = await call(borrower, shop, { checkout: { reference: "demo-order-2", amount: "1000000" } }, [], "refused_open_order", "already has open order");
record("refused_open_order", "The buyer asks for a second order: refused, one open order per ME ID", again, `refused: ${again.said}`);

// 8. wait out the term, then: overdue
const order = await smart(shop, { order: { id: orderId } });
const dueMs = Number(BigInt(order.due) / 1_000_000n);
const waitMs = dueMs + 15_000 - Date.now();
if (waitMs > 0) {
  line(`   waiting ${Math.ceil(waitMs / 1000)} s for the order's term (${POLICY.term_secs} s) to pass…`);
  await new Promise((r) => setTimeout(r, waitMs));
}
const late = await call(borrower, shop, { checkout: { reference: "demo-order-3", amount: "1000000" } }, [], "refused_overdue", "is overdue");
record("refused_overdue", "Past the term, the buyer asks again: refused, the order is overdue", late, `refused: ${late.said}`);

// 9. pay it back
const buyer0 = await balance(borrower.address);
const paid = await call(borrower, shop, { pay: { order_id: orderId } }, [{ denom: rcfg.denom, amount: String(ORDER) }], "pay");
record("pay", `The buyer pays order #${orderId} back (${mec(ORDER)}), after the term`, paid, `paid, on_time=${paid.attrs.on_time}`);
const buyer1 = await balance(borrower.address);

const quote1 = await smart(shop, { quote: { address: borrower.address } });
const credit1 = await smart(RILLO, { credit_by_address: { address: borrower.address } });
const float = await smart(shop, { float: {} });
const unchanged = JSON.stringify(credit0) === JSON.stringify(credit1);
line("");
line(`Quote after paying: eligible ${quote1.eligible}, up to ${mec(quote1.max_amount)}`);
line(`The buyer's Rillo record ${unchanged ? "is unchanged (the shop only reads it)" : "CHANGED"}: tier ${credit1.record.tier}, score ${credit1.score.score}`);
line(`Shop float ${mec(float.balance)}, owed to it ${mec(float.owed)}; the buyer's balance fell by ${mec(buyer0 - buyer1)} (the order and the gas)`);
if (!unchanged) throw new Error("the Rillo record changed; the shop must only read it");

// the record
mkdirSync(`${HERE}runs`, { recursive: true });
const finished = new Date().toISOString();
const json = {
  rillo: RILLO, shop, codeId, seller: SELLER, chain: CHAIN_ID, finished, buyer: borrower.address, did: credit0.did,
  noMeId: lender.address, policy: POLICY, order: String(ORDER), rilloUnchanged: unchanged,
  quoteBefore: quote0, quoteAfter: quote1, steps,
};
writeFileSync(`${HERE}runs/${RILLO}.paylater.json`, JSON.stringify(json, null, 2) + "\n");
const md = [
  "# Another app on a Rillo record: a pay-later shop (mechain_400-1)",
  "",
  `Rillo: [${RILLO}](${accountLink(RILLO)})`,
  `Shop: [${shop}](${accountLink(shop)})${codeId ? `, code ${codeId}` : ""} (contracts/rillo-paylater, no wasm admin)`,
  `Buyer: [${borrower.address}](${accountLink(borrower.address)}), ME ID ${credit0.did}`,
  `Seller: [${SELLER}](${accountLink(SELLER)})`,
  `Finished: ${finished}`,
  "",
  "Run by `node demo/paylater.mjs`. The shop fronts the seller from its own float and the buyer pays it back.",
  "Before it says yes it reads the buyer's Rillo record with one `credit_by_address` query: no ME ID, an unpaid",
  `default or a tier under ${POLICY.min_tier} means no; an order is at most half the credit Rillo has free and at most`,
  `${mec(POLICY.max_order)}; one open order per ME ID, whichever of its addresses asks. The ${POLICY.term_secs} s term is`,
  "short so the run can show an overdue order. Refused steps were simulated first, then sent so they are on chain.",
  "",
  "| # | Step | Result | Tx |",
  "|---|------|--------|----|",
  ...steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.result.replace(/\|/g, "/")} | ${s.hash ? `[${s.hash.slice(0, 10)}...](${txLink(s.hash)})` : ""} |`),
  "",
  `The buyer's Rillo record was read before and after the run and did not change: the shop only reads it.`,
  `Quote after paying back: eligible ${quote1.eligible}, up to ${mec(quote1.max_amount)}.`,
  "",
].join("\n");
writeFileSync(`${HERE}runs/${RILLO}.paylater.md`, md);
line(`\nrecord: demo/runs/${RILLO}.paylater.md`);
process.exit(0);
