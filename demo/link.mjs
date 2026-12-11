#!/usr/bin/env node
// One person, two wallets, one record: an ME ID's EVM sub-account on Rillo (contract 0.4.0).
//
//   node demo/link.mjs <rillo contract> <pay-later shop>
//
// ME lets an ME ID's main account bind one EVM wallet (the Ethereum-style address of the same
// key) as its sub-account, with x/kyc MsgCreateSubAccount. ME's Did query doesn't resolve that
// wallet ("DID not found"), so to Rillo it is a stranger until it links itself. This run shows,
// on mechain_400-1, every step with the sub-account signing as eth_secp256k1 (deploy/ethsign.mjs):
//   1. the main account binds its EVM address as ME sub-account (skipped if already bound; the
//      earlier tx is found on chain and recorded);
//   2. the deployer gives the sub-account a little MEC for gas and the order;
//   3. before linking, the sub-account can't borrow: refused on chain;
//   4. a wallet ME doesn't list can't link to the ME ID: refused on chain;
//   5. the sub-account links; credit_by_address now gives it the main account's record;
//   6. it borrows; the loan is on the main account's ME ID;
//   7. the pay-later shop, deployed before 0.4.0 and unchanged, quotes it and sells to it;
//   8. the main account can't open a second order there: one ME ID, one open order;
//   9-10. the sub-account pays the order and repays the loan.
// Writes demo/runs/<rillo>.link.{json,md}. Two keys at hidden prompts: the borrower (main account;
// its EVM key is the same key) and the deployer. Testnet only.

import { writeFileSync, mkdirSync } from "node:fs";
import {
  CHAIN_ID,
  RPC,
  SigningCosmWasmClient,
  DirectSecp256k1HdWallet,
  GasPrice,
  lcd,
  txLink,
  accountLink,
  promptHidden,
  refuseEnvKeys,
  estimateFee,
  feeFor,
  executeMsg,
  mec,
  PREFIX,
} from "../deploy/lib.mjs";
import { keyFromMnemonic, signAndBroadcastEth, simulateEth, executeEth, registry, subAccountPubkeyJson, CREATE_SUB_ACCOUNT_TYPE } from "../deploy/ethsign.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const [RILLO, SHOP] = process.argv.slice(2);
const isContract = (a) => /^me1[0-9a-z]{58}$/.test(a ?? "");
if (!isContract(RILLO) || !isContract(SHOP)) {
  console.error("usage: node demo/link.mjs <rillo contract> <pay-later shop>");
  process.exit(2);
}
refuseEnvKeys();

const BORROW = 5_000_000n; // 0.05 MEC from Rillo
const ORDER = 1_000_000n; // 0.01 MEC at the shop
const GAS_MONEY = 2_000_000n; // 0.02 MEC to the sub-account: gas, the loan fee and the order

const out = [];
const line = (s = "") => {
  out.push(s);
  console.log(s);
};
const steps = [];
const record = (id, title, r, result) => {
  steps.push({ id, title, hash: r?.hash ?? null, height: r?.height ?? null, refused: !!r?.refused, signer: r?.signer ?? null, result });
  line(`${steps.length}. ${title}: ${result}${r?.hash ? `\n   ${txLink(r.hash)}` : ""}`);
};
const smart = async (contract, msg) => {
  const b64 = Buffer.from(JSON.stringify(msg)).toString("base64");
  return (await lcd(`/cosmwasm/wasm/v1/contract/${contract}/smart/${encodeURIComponent(b64)}`)).data;
};
const smartErr = async (contract, msg) => {
  try {
    await smart(contract, msg);
    return null;
  } catch (e) {
    return e.message;
  }
};
const attrs = (r) => Object.fromEntries((r.events ?? []).filter((e) => e.type === "wasm").flatMap((e) => e.attributes.map((x) => [x.key, x.value])));
const said = (rawLog) => (rawLog ?? "").match(/message index: \d+: (.*): execute wasm contract failed/)?.[1] ?? rawLog;
const memo = (id) => `rillo link: ${id}`;

const status = await lcd("/cosmos/base/tendermint/v1beta1/node_info");
if (status.default_node_info.network !== CHAIN_ID) throw new Error(`node is on ${status.default_node_info.network}, not ${CHAIN_ID}`);
const info = await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}`);
const rillo2 = JSON.parse(Buffer.from((await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/raw/${Buffer.from("contract_info").toString("base64")}`)).data, "base64").toString());
line(`Rillo ${RILLO} (code ${info.contract_info.code_id}, ${rillo2.version}) on ${CHAIN_ID}, med ${status.application_version.version}`);
if (rillo2.version < "0.4.0") throw new Error("Rillo must run 0.4.0 or later (linked wallets)");

// keys
const phrase = (await promptHidden("Borrower (the ME ID's main account) seed phrase (input hidden): ")).trim().split(/\s+/).join(" ");
const mainWallet = await DirectSecp256k1HdWallet.fromMnemonic(phrase, { prefix: PREFIX });
const [{ address: MAIN }] = await mainWallet.getAccounts();
const key = await keyFromMnemonic(phrase);
const SUB = key.ethAddress;
const dPhrase = (await promptHidden("Deployer (sends the sub-account its gas money; also the wallet ME doesn't list) seed phrase (input hidden): ")).trim().split(/\s+/).join(" ");
const dWallet = await DirectSecp256k1HdWallet.fromMnemonic(dPhrase, { prefix: PREFIX });
const [{ address: DEPLOYER }] = await dWallet.getAccounts();
const price = GasPrice.fromString("0.02umec");
const main = await SigningCosmWasmClient.connectWithSigner(RPC, mainWallet, { gasPrice: price, registry: registry() });
const dep = await SigningCosmWasmClient.connectWithSigner(RPC, dWallet, { gasPrice: price });

const did0 = (await lcd(`/metaearth/did/did?address=${MAIN}`)).info;
if (did0.address !== MAIN) throw new Error("the Did answer names another address; stopping");
const depDid = await lcd(`/metaearth/did/did?address=${DEPLOYER}`).catch(() => null);
if (depDid?.info?.did) throw new Error("the deployer has an ME ID; this run needs a wallet without one");
line(`Main account ${MAIN}: ME ID ${did0.did}, ${did0.kycLevel}`);
line(`Its EVM address (same key, eth_secp256k1): ${SUB}`);
line("");

/** A Rillo/shop call from the sub-account (eth-signed) or the main account. With `expect`, it must be
 *  refused in simulation first, then is sent with a fixed gas limit so the refusal is on chain. */
async function call(who, contract, msg, funds, id, expect) {
  const coins = funds ? [{ denom: "umec", amount: String(funds) }] : [];
  if (who === "sub") {
    const m = executeEth(SUB, contract, msg, coins);
    if (expect) {
      let why = null;
      try {
        await simulateEth(key, [m], "");
      } catch (e) {
        why = e.message;
      }
      if (!why?.includes(expect)) throw new Error(`expected a refusal with "${expect}", got: ${why ?? "success"}. Nothing was sent.`);
      const r = await signAndBroadcastEth(key, [m], memo(id), { gas: 400_000 });
      if (r.code === 0) throw new Error(`${id} was expected to be refused but succeeded: ${txLink(r.transactionHash)}`);
      return { hash: r.transactionHash, height: r.height, refused: true, said: said(r.rawLog), signer: "sub (eth_secp256k1)" };
    }
    const r = await signAndBroadcastEth(key, [m], memo(id));
    if (r.code !== 0) throw new Error(`${id} failed (code ${r.code}): ${r.rawLog}\n  ${txLink(r.transactionHash)}`);
    return { hash: r.transactionHash, height: r.height, attrs: attrs(r), signer: "sub (eth_secp256k1)" };
  }
  const [client, sender] = who === "main" ? [main, MAIN] : [dep, DEPLOYER];
  const m = executeMsg(sender, contract, msg, coins);
  let fee;
  if (expect) {
    let why = null;
    try {
      await client.simulate(sender, [m], "");
    } catch (e) {
      why = e.message;
    }
    if (!why?.includes(expect)) throw new Error(`expected a refusal with "${expect}", got: ${why ?? "success"}. Nothing was sent.`);
    fee = feeFor(400_000, price);
  } else fee = await estimateFee(client, sender, [m], price);
  const r = await client.signAndBroadcast(sender, [m], fee, memo(id));
  const signer = who === "main" ? "main (secp256k1)" : "deployer (secp256k1)";
  if (expect) {
    if (r.code === 0) throw new Error(`${id} was expected to be refused but succeeded: ${txLink(r.transactionHash)}`);
    return { hash: r.transactionHash, height: r.height, refused: true, said: said(r.rawLog), signer };
  }
  if (r.code !== 0) throw new Error(`${id} failed (code ${r.code}): ${r.rawLog}\n  ${txLink(r.transactionHash)}`);
  return { hash: r.transactionHash, height: r.height, attrs: attrs(r), signer };
}

const credit0 = await smart(RILLO, { credit_by_address: { address: MAIN } });

// 1. the ME sub-account
if (did0.sub_account === SUB) {
  const q = encodeURIComponent(`message.action='${CREATE_SUB_ACCOUNT_TYPE}' AND message.sender='${MAIN}'`);
  const found = await lcd(`/cosmos/tx/v1beta1/txs?query=${q}`).catch(() => null);
  const found2 = found?.tx_responses?.length ? found : await lcd(`/cosmos/tx/v1beta1/txs?events=${q.replace(/%20AND%20/g, "&events=")}`).catch(() => null);
  const t = (found2?.tx_responses ?? []).find((x) => x.code === 0);
  record("sub_account", "The main account binds its EVM address as its ME sub-account (x/kyc MsgCreateSubAccount, done earlier)", t ? { hash: t.txhash, height: Number(t.height), signer: "main (secp256k1)" } : null, `ME lists ${SUB} under ME ID ${did0.did}`);
} else if (!did0.sub_account) {
  const m = { typeUrl: CREATE_SUB_ACCOUNT_TYPE, value: { creator: MAIN, subAccount: SUB, subAccountPubkey: subAccountPubkeyJson(key.compressed) } };
  const fee = await estimateFee(main, MAIN, [m], price);
  const r = await main.signAndBroadcast(MAIN, [m], fee, memo("sub_account"));
  if (r.code !== 0) throw new Error(`MsgCreateSubAccount failed: ${r.rawLog}`);
  record("sub_account", "The main account binds its EVM address as its ME sub-account (x/kyc MsgCreateSubAccount)", { hash: r.transactionHash, height: r.height, signer: "main (secp256k1)" }, `ME lists ${SUB} under ME ID ${did0.did}`);
} else throw new Error(`ME lists another sub-account for this ME ID (${did0.sub_account}); stopping`);
const subDid = await lcd(`/metaearth/did/did?address=${SUB}`).catch((e) => ({ error: e.message }));
line(`   ME's Did query for the sub-account itself: ${subDid.info?.did ? `ME ID ${subDid.info.did}` : "DID not found"}`);

// 2. gas money
{
  const m = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: DEPLOYER, toAddress: SUB, amount: [{ denom: "umec", amount: String(GAS_MONEY) }] } };
  const fee = await estimateFee(dep, DEPLOYER, [m], price);
  const r = await dep.signAndBroadcast(DEPLOYER, [m], fee, memo("gas"));
  if (r.code !== 0) throw new Error(`gas money failed: ${r.rawLog}`);
  record("gas", "The deployer sends the sub-account gas money", { hash: r.transactionHash, height: r.height, signer: "deployer (secp256k1)" }, `${mec(GAS_MONEY)}`);
}

// 3. a stranger to Rillo before it links
const linked0 = await smart(RILLO, { linked_wallet: { address: SUB } });
if (linked0) throw new Error(`the sub-account is already linked (to ${linked0}); this run starts unlinked`);
const before = await smartErr(RILLO, { credit_by_address: { address: SUB } });
line(`   credit_by_address for the sub-account before linking: ${before ?? "a record (unexpected)"}`);
{
  const r = await call("sub", RILLO, { borrow: { amount: String(BORROW) } }, 0, "borrow_unlinked", "has no ME ID");
  record("borrow_unlinked", "Before linking, the sub-account tries to borrow", r, `refused: ${r.said}`);
}

// 4. a wallet ME doesn't list
{
  const r = await call("deployer", RILLO, { link_wallet: { main: MAIN } }, 0, "link_stranger", "does not list this wallet");
  record("link_stranger", "A wallet ME doesn't list tries to link to the same ME ID", r, `refused: ${r.said}`);
}

// 5. link
{
  const r = await call("sub", RILLO, { link_wallet: { main: MAIN } }, 0, "link");
  record("link", "The sub-account links itself to its ME ID", r, `linked to ${r.attrs.main}, ME ID ${r.attrs.did}`);
}
const subCredit = await smart(RILLO, { credit_by_address: { address: SUB } });
const mainCredit = await smart(RILLO, { credit_by_address: { address: MAIN } });
if (JSON.stringify(subCredit) !== JSON.stringify(mainCredit)) throw new Error("the linked wallet reads a different record");
line(`   credit_by_address for the sub-account now: ME ID ${subCredit.did}, tier ${subCredit.record.tier}, score ${subCredit.score.score}, free ${mec(subCredit.available)} (the main account's record)`);

// 6. borrow
let loanId;
{
  const r = await call("sub", RILLO, { borrow: { amount: String(BORROW) } }, 0, "borrow");
  loanId = Number(r.attrs.loan_id);
  const loan = await smart(RILLO, { loan: { id: loanId } });
  record("borrow", "The sub-account borrows", r, `loan ${loanId}: ${mec(BORROW)} on ME ID ${loan.did}, sent to ${loan.recipient === SUB ? "the sub-account" : loan.recipient}`);
}

// 7. the shop
const quote = await smart(SHOP, { quote: { address: SUB } });
line(`   The shop's quote for the sub-account: eligible ${quote.eligible}, ME ID ${quote.did}, up to ${mec(quote.max_amount)}`);
let orderId;
{
  const r = await call("sub", SHOP, { checkout: { reference: "link-demo", amount: String(ORDER) } }, 0, "checkout");
  orderId = Number(r.attrs.order_id);
  record("checkout", "At the pay-later shop (code 112, unchanged since before 0.4.0), the sub-account checks out", r, `order ${orderId}: ${mec(ORDER)} on ME ID ${r.attrs.did}; the seller is paid`);
}

// 8. one ME ID, one open order
{
  const r = await call("main", SHOP, { checkout: { reference: "link-demo-2", amount: String(ORDER) } }, 0, "checkout_main", "already has open order");
  record("checkout_main", "The main account tries a second order at the shop", r, `refused: ${r.said}`);
}

// 9. pay the order, 10. repay the loan
{
  const r = await call("sub", SHOP, { pay: { order_id: orderId } }, ORDER, "pay");
  record("pay", "The sub-account pays the order back", r, `order ${orderId} paid`);
}
{
  const loan = await smart(RILLO, { loan: { id: loanId } });
  const owed = BigInt(loan.principal) + BigInt(loan.fee) - BigInt(loan.repaid);
  const r = await call("sub", RILLO, { repay: { loan_id: loanId } }, owed, "repay");
  record("repay", "The sub-account repays the loan", r, `${mec(owed)}; on time: ${r.attrs.on_time}, promotion: ${r.attrs.promotion}`);
}

const credit1 = await smart(RILLO, { credit_by_address: { address: MAIN } });
const finished = new Date().toISOString();
line("");
line(`Record of ME ID ${credit1.did}: loans ${credit0.record.loans_taken} -> ${credit1.record.loans_taken}, on time ${credit0.record.repaid_on_time} -> ${credit1.record.repaid_on_time}, tier ${credit1.record.tier}, score ${credit0.score.score} -> ${credit1.score.score}`);

mkdirSync(`${HERE}runs`, { recursive: true });
const json = { contract: RILLO, shop: SHOP, chain: CHAIN_ID, finished, main: MAIN, sub: SUB, did: did0.did, steps, record_before: credit0.record, record_after: credit1.record };
writeFileSync(`${HERE}runs/${RILLO}.link.json`, JSON.stringify(json, null, 2) + "\n");
const md = [
  "# One person, two wallets, one record: a linked ME sub-account (mechain_400-1)",
  "",
  `Rillo: [${RILLO}](${accountLink(RILLO)}), code ${info.contract_info.code_id} (${rillo2.version})`,
  `Main account: [${MAIN}](${accountLink(MAIN)}), ME ID ${did0.did}`,
  `Its EVM sub-account: [${SUB}](${accountLink(SUB)}), signing as eth_secp256k1`,
  `Pay-later shop: [${SHOP}](${accountLink(SHOP)}), code 112`,
  `Finished: ${finished}`,
  "",
  "Run by `node demo/link.mjs`. ME lets an ME ID's main account bind the EVM address of its own key as its",
  "sub-account (x/kyc `MsgCreateSubAccount`). ME's Did query doesn't resolve that address, so to Rillo it is a",
  "stranger until it sends `link_wallet`. Rillo then checks ME's answer for the main account names this wallet as",
  "`sub_account`, and checks it again on every later use. Steps marked sub-account are signed as eth_secp256k1",
  "(`deploy/ethsign.mjs`). Refused steps were simulated first, then sent so they are on chain.",
  "",
  "| # | Step | Signed by | Result | Tx |",
  "|---|------|-----------|--------|----|",
  ...steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.signer ?? ""} | ${s.result.replace(/\|/g, "/")} | ${s.hash ? `[${s.hash.slice(0, 10)}...](${txLink(s.hash)})` : ""} |`),
  "",
  `ME ID ${credit1.did}'s one record: loans ${credit0.record.loans_taken} -> ${credit1.record.loans_taken}, on time ${credit0.record.repaid_on_time} -> ${credit1.record.repaid_on_time}, score ${credit0.score.score} -> ${credit1.score.score}. The loan was small on purpose (under half the limit), so it is on time but adds no score: the anti-farming rule counts only loans that use at least half the limit. The sub-account stays linked: \`credit_by_address\` for either address gives this record.`,
  "",
].join("\n");
writeFileSync(`${HERE}runs/${RILLO}.link.md`, md);
line(`\nrecord: demo/runs/${RILLO}.link.md`);
process.exit(0);
