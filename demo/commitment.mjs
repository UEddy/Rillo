#!/usr/bin/env node
// The commitment bonus, on chain: Rillo's second ME capability after the ME ID.
//
//   node demo/commitment.mjs <rillo contract address>
//
// Three testnet transactions, signed with the borrower's key (asked for at a hidden prompt):
//   1. fixed_deposit: the borrower locks MEC in an ME Hub fixed deposit (x/wstaking
//      MsgDoFixedDepositForSctPrompt, which med v2.0.20 added so that contracts can read the
//      deposit), at the shortest term ME offers in the borrower's KYC region.
//   2. refused_foreign_deposit: the borrower names someone else's fixed deposit.
//      Rillo refuses: ME's FixedDeposit query looks up by id only, so the contract
//      checks the deposit's account itself (SECURITY.md; contract.rs exec_verify_commitment).
//   3. verify_commitment: the borrower proves their own deposit. Rillo reads it through the
//      chain's /metaearth.wstaking.Query/FixedDepositForSctPrompt Stargate query (0.3.1; it
//      falls back to /metaearth.wstaking.Query/FixedDeposit on older ME Hubs) and adds the
//      commitment bonus (+30 score; tier 0 -> 1 if the ME ID is at tier 0).
//
// The run record goes to demo/runs/<contract>.commitment.{json,md}. Testnet only.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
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
  promptLine,
  refuseEnvKeys,
  estimateFee,
  feeFor,
  executeMsg,
  mec,
  FIXED_DEPOSIT_SCT_TYPE,
  MsgDoFixedDepositForSctPrompt,
  fixedDepositMsg,
  fixedDepositIdFrom,
} from "../deploy/lib.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const CONTRACT = process.argv[2];
if (!/^me1[0-9a-z]{58}$/.test(CONTRACT ?? "")) {
  console.error("usage: node demo/commitment.mjs <rillo contract address>");
  process.exit(2);
}
refuseEnvKeys();

const out = [];
const line = (s = "") => {
  out.push(s);
  console.log(s);
};

const smart = async (msg) => {
  const b64 = Buffer.from(JSON.stringify(msg)).toString("base64");
  return (await lcd(`/cosmwasm/wasm/v1/contract/${CONTRACT}/smart/${encodeURIComponent(b64)}`)).data;
};

const status = await lcd("/cosmos/base/tendermint/v1beta1/node_info");
if (status.default_node_info.network !== CHAIN_ID) throw new Error(`node is on ${status.default_node_info.network}, not ${CHAIN_ID}`);
const cfg = await smart({ config: {} });
line(`Rillo ${CONTRACT} on ${CHAIN_ID}`);
line(`Commitment rule: an ME fixed deposit of at least ${mec(cfg.commitment_min_amount)} (${cfg.commitment_denom}), locked at least one loan term (${cfg.loan_term_secs} s) more.`);

const { wallet, address: borrower } = await promptWallet(DirectSecp256k1HdWallet, "Borrower (holds the advanced testnet ME ID)");
const did = (await lcd(`/metaearth/did/did?address=${borrower}`)).info;
if (did.address !== borrower) throw new Error("the Did answer names another address; stopping");
line(`Borrower ${borrower}, ME ID ${did.did}, ${did.kycLevel}, region ${did.regionId}`);

// the shortest active fixed-deposit term in the borrower's region
const cfgs = (await lcd("/metaearth/wstaking/fixed_deposit_cfg")).RegionFixedDepositCfgs ?? [];
const terms = (cfgs.find((c) => c.regionId === did.regionId)?.RegionFixedDepositCfg ?? [])
  .filter((c) => c.status === "FIXED_DEPOSIT_CFG_ACTIVE")
  .map((c) => ({ term: Number(c.term), rate: c.rate }))
  .filter((c) => c.term * 86_400 > Number(cfg.loan_term_secs) + 120)
  .sort((x, y) => x.term - y.term);
if (!terms.length) throw new Error(`no active fixed-deposit term in region ${did.regionId} that outlasts a loan term`);
const { term, rate } = terms[0];
const amount = BigInt(cfg.commitment_min_amount) + 1_000_000n; // the minimum plus 0.01 MEC
line(`ME fixed deposit: ${mec(amount)} for ${term} day(s) at ${(Number(rate) * 100).toFixed(0)}% a year (region ${did.regionId}).`);

const price = GasPrice.fromString("0.02umec");
const client = await SigningCosmWasmClient.connectWithSigner(RPC, wallet, { gasPrice: price });
client.registry.register(FIXED_DEPOSIT_SCT_TYPE, MsgDoFixedDepositForSctPrompt);

const before = await smart({ credit_by_address: { address: borrower } });
line(`Before: tier ${before.record.tier}, score ${before.score.score}, commitment ${before.record.commitment_verified ? "verified" : "none"}`);
if (before.record.commitment_verified) throw new Error("this ME ID already used its commitment bonus; nothing to show");

if ((await promptLine("Send the three testnet transactions? [y/N] ")).trim().toLowerCase() !== "y") process.exit(1);

const steps = [];
const record = (id, title, r, result) => {
  steps.push({ id, title, hash: r.transactionHash, height: r.height, code: r.code, result });
  line(`  ${id}: ${result}`);
  line(`     ${txLink(r.transactionHash)}`);
};

// 1. the fixed deposit, through ME Hub's own module
{
  const m = fixedDepositMsg(borrower, amount, cfg.commitment_denom, term);
  const fee = await estimateFee(client, borrower, [m], price);
  const r = await client.signAndBroadcast(borrower, [m], fee, "rillo demo: fixed_deposit");
  if (r.code !== 0) throw new Error(`fixed deposit failed (code ${r.code}): ${r.rawLog}`);
  var fdId = r.msgResponses?.[0]?.value ? fixedDepositIdFrom(r.msgResponses[0].value) : null;
  if (!fdId) {
    const mine = await lcd(`/metaearth/wstaking/fixed_deposit_by_acct/${borrower}/NOT_EXPIRED`);
    fdId = (mine.FixedDeposit ?? mine.fixedDeposit ?? []).map((d) => d.id).sort((a, b) => Number(b) - Number(a))[0];
  }
  var fd = (await lcd(`/metaearth/wstaking/fixed_deposit/${fdId}`)).FixedDeposit;
  record("fixed_deposit", `Borrower locks ${mec(amount)} in an ME fixed deposit (${term} day)`, r, `fixed deposit ${fdId}: ${mec(fd.principal.amount)} locked until ${fd.end_time}`);
}

// 2. someone else's deposit: the contract checks the owner itself
{
  const all = (await lcd("/metaearth/wstaking/fixed_deposit?pagination.limit=50&pagination.reverse=true")).FixedDeposit ?? [];
  // one a contract can read (made with the SctPrompt tx), so the only reason to refuse is the owner
  let foreign = null;
  for (const d of all) {
    if (d.account === borrower || Date.parse(d.end_time) <= Date.now() + Number(cfg.loan_term_secs) * 1000) continue;
    if (await lcd(`/metaearth/wstaking/fixed_deposit_for_sct_prompt/${d.id}`).then(() => true, () => false)) {
      foreign = d;
      break;
    }
  }
  if (!foreign) throw new Error("no other unexpired, contract-readable fixed deposit on chain to try");
  const m = executeMsg(borrower, CONTRACT, { verify_commitment: { fixed_deposit_id: Number(foreign.id) } });
  let refusedWith = null;
  try {
    await client.simulate(borrower, [m], "");
  } catch (e) {
    refusedWith = e.message;
  }
  if (!refusedWith?.includes("does not belong to the sender")) throw new Error(`expected a refusal for a foreign deposit, got: ${refusedWith ?? "success"}. Nothing sent.`);
  const r = await client.signAndBroadcast(borrower, [m], feeFor(400_000, price), "rillo demo: refused_foreign_deposit");
  if (r.code === 0) throw new Error(`foreign deposit was accepted: ${txLink(r.transactionHash)}`);
  record("refused_foreign_deposit", `Borrower names fixed deposit ${foreign.id}, owned by ${foreign.account}: refused`, r, `refused: fixed deposit ${foreign.id} does not belong to the sender`);
}

// 3. the borrower's own deposit
{
  const m = executeMsg(borrower, CONTRACT, { verify_commitment: { fixed_deposit_id: Number(fdId) } });
  const fee = await estimateFee(client, borrower, [m], price);
  const r = await client.signAndBroadcast(borrower, [m], fee, "rillo demo: verify_commitment");
  if (r.code !== 0) throw new Error(`verify_commitment failed (code ${r.code}): ${r.rawLog}`);
  const attr = (k) => r.events.find((e) => e.type === "wasm")?.attributes.find((a) => a.key === k)?.value;
  record("verify_commitment", `Borrower proves fixed deposit ${fdId}: Rillo reads it from ME Hub and adds the commitment bonus`, r, `commitment verified: tier ${attr("tier")}, score ${attr("score")}`);
}

const after = await smart({ credit_by_address: { address: borrower } });
line(`After: tier ${after.record.tier}, score ${after.score.score} (commitment +${after.score.commitment_bonus}), commitment ${after.record.commitment_verified ? "verified" : "none"}`);

const rec = {
  contract: CONTRACT,
  chain: CHAIN_ID,
  finished: new Date().toISOString(),
  borrower,
  did: did.did,
  fixed_deposit: { id: fdId, term_days: term, rate, principal: fd.principal, end_time: fd.end_time },
  before: { tier: before.record.tier, score: before.score.score },
  after: { tier: after.record.tier, score: after.score.score, commitment_bonus: after.score.commitment_bonus },
  steps,
};
mkdirSync(`${HERE}runs`, { recursive: true });
const base = `${HERE}runs/${CONTRACT}.commitment`;
writeFileSync(`${base}.json`, JSON.stringify(rec, null, 2) + "\n");
const md = [
  `# Commitment bonus on ${CHAIN_ID}`,
  "",
  `Contract: [${CONTRACT}](${accountLink(CONTRACT)})`,
  `Borrower: [${borrower}](${accountLink(borrower)}), ME ID ${did.did} (${did.kycLevel})`,
  `Finished: ${rec.finished}`,
  "",
  "Run by `node demo/commitment.mjs`. The fixed deposit is ME Hub's own (x/wstaking `MsgDoFixedDepositForSctPrompt`);",
  "Rillo 0.3.1 reads it through the chain's `/metaearth.wstaking.Query/FixedDepositForSctPrompt` Stargate query.",
  "",
  "| # | Step | Result | Tx |",
  "|---|------|--------|----|",
  ...steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.result} | [${s.hash.slice(0, 10)}...](${txLink(s.hash)}) |`),
  "",
  `Before: tier ${before.record.tier}, score ${before.score.score}. After: tier ${after.record.tier}, score ${after.score.score} (commitment +${after.score.commitment_bonus}).`,
  after.record.tier === before.record.tier
    ? `The tier stays at ${after.record.tier}: the bonus lifts only tier 0 to 1, and this ME ID had already climbed past 0.`
    : `Tier ${before.record.tier} -> ${after.record.tier}: the bonus lifts tier 0 to 1 once, and starts the promotion cooldown.`,
  "",
].join("\n");
writeFileSync(`${base}.md`, md);
line(`Run record: demo/runs/${CONTRACT}.commitment.md`);
