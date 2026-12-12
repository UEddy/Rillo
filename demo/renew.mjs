#!/usr/bin/env node
// The commitment counts only while its ME fixed deposit is locked (contract 0.4.6), on chain.
//
//   node demo/renew.mjs <rillo contract address>
//
// Two ME IDs on mechain_400-1:
//   1. fund: the deployer sends the first borrower the MEC its deposit needs (only if it is short);
//   2. fixed_deposit: the second borrower (never committed before) locks MEC in an ME fixed deposit
//      (x/wstaking MsgDoFixedDepositForSctPrompt), at the shortest term ME offers that outlasts a loan term;
//   3. verify_commitment: Rillo reads it (FixedDepositForSctPrompt) and adds the +30; a first commitment also
//      lifts tier 0 to 1 (renewal=false);
//   4. refused_stack: the same ME ID tries again while that deposit is locked: refused, one commitment counts
//      at a time;
//   5. fixed_deposit_main: the first borrower, whose commitment from 0.3.1 lapsed when 0.4.6 dated it, locks a
//      new deposit;
//   6. renew: Rillo brings the +30 back (renewal=true) and leaves the tier alone: the step up came once.
// Refused steps are simulated first, then sent with a fixed gas limit so the refusal is on chain. Finished
// steps are saved at once to demo/runs/<contract>.renew.json and a rerun skips them. Three keys at hidden
// prompts: the second borrower, the first borrower and the deployer. Testnet only.

import { writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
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
  FIXED_DEPOSIT_SCT_TYPE,
  MsgDoFixedDepositForSctPrompt,
  fixedDepositMsg,
  fixedDepositIdFrom,
} from "../deploy/lib.mjs";
import { registerSecret } from "../agents/lib/redact.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const RILLO = process.argv[2];
if (!/^me1[0-9a-z]{58}$/.test(RILLO ?? "")) {
  console.error("usage: node demo/renew.mjs <rillo contract address>");
  process.exit(2);
}
refuseEnvKeys();

const FEES = 100_000n; // 0.001 MEC: room for the first borrower's two transactions
const FILE = `${HERE}runs/${RILLO}.renew`;
const saved = existsSync(`${FILE}.json`) ? JSON.parse(readFileSync(`${FILE}.json`, "utf8")) : null;
const steps = saved?.steps ?? [];
const done = (id) => steps.find((s) => s.id === id);
const line = (s = "") => console.log(s);
const smart = async (msg) => (await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/smart/${encodeURIComponent(Buffer.from(JSON.stringify(msg)).toString("base64"))}`)).data;
const attrs = (r) => Object.fromEntries((r.events ?? []).filter((e) => e.type === "wasm").flatMap((e) => e.attributes.map((x) => [x.key, x.value])));
const said = (rawLog) => (rawLog ?? "").match(/message index: \d+: (.*): execute wasm contract failed/)?.[1] ?? rawLog;
const memo = (id) => `rillo renew: ${id}`;
const day = (secs) => new Date(Number(secs) * 1000).toISOString().replace(".000Z", "Z");

const node = await lcd("/cosmos/base/tendermint/v1beta1/node_info");
if (node.default_node_info.network !== CHAIN_ID) throw new Error(`node is on ${node.default_node_info.network}, not ${CHAIN_ID}`);
const info = await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}`);
const cw2 = JSON.parse(Buffer.from((await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/raw/${Buffer.from("contract_info").toString("base64")}`)).data, "base64").toString());
if (cw2.version < "0.4.6") throw new Error(`Rillo runs ${cw2.version}; this run needs 0.4.6 or later`);
const cfg = await smart({ config: {} });
line(`Rillo ${RILLO} (code ${info.contract_info.code_id}, ${cw2.version}): commitment ${mec(cfg.commitment_min_amount)} or more, locked at least one loan term (${cfg.loan_term_secs} s) more`);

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
const b2 = await wallet("Second borrower (first commitment)");
const b1 = await wallet("First borrower (renews)");
const dp = await wallet("Deployer (sends deposit money if needed)");
if (dp.address !== info.contract_info.creator) throw new Error(`that key is ${dp.address}, not Rillo's deployer ${info.contract_info.creator}`);
const price = GasPrice.fromString("0.02umec");
const client = async (x) => {
  const c = await SigningCosmWasmClient.connectWithSigner(RPC, x.w, { gasPrice: price });
  c.registry.register(FIXED_DEPOSIT_SCT_TYPE, MsgDoFixedDepositForSctPrompt);
  return c;
};
const [c2, c1, cd] = await Promise.all([client(b2), client(b1), client(dp)]);

const didOf = async (address) => {
  const d = (await lcd(`/metaearth/did/did?address=${address}`)).info;
  if (d.address !== address) throw new Error(`the Did answer for ${address} names another address; stopping`);
  if (d.kycLevel !== "KYC_LEVEL_TWO" || d.status !== "DID_STATUS_ACTIVE") throw new Error(`${address}'s ME ID is ${d.status} ${d.kycLevel}`);
  return d;
};
const [d2, d1] = await Promise.all([didOf(b2.address), didOf(b1.address)]);
line(`second borrower ${b2.address} (ME ID ${d2.did}), first borrower ${b1.address} (ME ID ${d1.did}), deployer ${dp.address}`);

const reading = async () => ({
  borrower2: { ...(await smart({ credit_by_address: { address: b2.address } })), commitment: await smart({ commitment: { did: d2.did } }) },
  borrower: { ...(await smart({ credit_by_address: { address: b1.address } })), commitment: await smart({ commitment: { did: d1.did } }) },
});
const before = saved?.before ?? (await reading());
if (!saved) {
  if (before.borrower2.commitment) throw new Error(`ME ID ${d2.did} has committed before; this run needs one that never has`);
  if (!before.borrower.commitment) throw new Error(`ME ID ${d1.did} has no dated commitment; migrate to 0.4.6 first`);
  if (before.borrower.record.commitment_verified) throw new Error(`ME ID ${d1.did}'s commitment still counts; nothing to renew`);
}

// the shortest active fixed-deposit term in a region that outlasts a loan term (with 2 minutes to spare)
const termFor = async (region) => {
  const cfgs = (await lcd("/metaearth/wstaking/fixed_deposit_cfg")).RegionFixedDepositCfgs ?? [];
  const terms = (cfgs.find((c) => c.regionId === region)?.RegionFixedDepositCfg ?? [])
    .filter((c) => c.status === "FIXED_DEPOSIT_CFG_ACTIVE")
    .map((c) => ({ term: Number(c.term), rate: c.rate }))
    .filter((c) => c.term * 86_400 > Number(cfg.loan_term_secs) + 120)
    .sort((x, y) => x.term - y.term);
  if (!terms.length) throw new Error(`no active fixed-deposit term in region ${region} that outlasts a loan term`);
  return terms[0];
};
const AMOUNT = BigInt(cfg.commitment_min_amount); // the smallest deposit that counts

const save = (extra = {}) => {
  mkdirSync(`${HERE}runs`, { recursive: true });
  writeFileSync(
    `${FILE}.json`,
    JSON.stringify({ contract: RILLO, chain: CHAIN_ID, borrower2: b2.address, borrower: b1.address, deployer: dp.address, dids: { borrower2: d2.did, borrower: d1.did }, before, steps, ...(saved?.finished ? { finished: saved.finished, after: saved.after } : {}), ...extra }, null, 2) + "\n",
  );
};
const record = (id, title, r, result, more = {}) => {
  steps.push({ id, title, hash: r.hash, height: r.height, refused: !!r.refused, signer: r.signer, result, ...more });
  save();
  line(`${steps.length}. ${title}: ${result}\n   ${txLink(r.hash)}`);
};

/** One message from `who`. With `expect`, it must be refused in simulation, then is sent so the refusal is on chain. */
async function send(who, c, m, id, role, expect) {
  let fee;
  if (expect) {
    let why = null;
    try {
      await c.simulate(who, [m], "");
    } catch (e) {
      why = e.message;
    }
    if (!why?.includes(expect)) throw new Error(`expected a refusal with "${expect}", got: ${why ?? "success"}. Nothing was sent.`);
    fee = feeFor(400_000, price);
  } else fee = await estimateFee(c, who, [m], price);
  const r = await c.signAndBroadcast(who, [m], fee, memo(id));
  const signer = `${role} (secp256k1)`;
  if (expect) {
    if (r.code === 0) throw new Error(`${id} was expected to be refused but succeeded: ${txLink(r.transactionHash)}`);
    return { hash: r.transactionHash, height: r.height, refused: true, said: said(r.rawLog), signer };
  }
  if (r.code !== 0) throw new Error(`${id} failed (code ${r.code}): ${r.rawLog}\n  ${txLink(r.transactionHash)}`);
  return { hash: r.transactionHash, height: r.height, attrs: attrs(r), signer, msgResponses: r.msgResponses };
}

/** A fixed deposit of AMOUNT for `who`; returns the step result and the deposit. */
async function deposit(who, c, region, id, role) {
  const { term, rate } = await termFor(region);
  const r = await send(who, c, fixedDepositMsg(who, AMOUNT, cfg.commitment_denom, term), id, role);
  let fdId = r.msgResponses?.[0]?.value ? fixedDepositIdFrom(r.msgResponses[0].value) : null;
  if (!fdId) {
    const mine = await lcd(`/metaearth/wstaking/fixed_deposit_by_acct/${who}/NOT_EXPIRED`);
    fdId = (mine.FixedDeposit ?? mine.fixedDeposit ?? []).map((d) => d.id).sort((a, b) => Number(b) - Number(a))[0];
  }
  const fd = (await lcd(`/metaearth/wstaking/fixed_deposit/${fdId}`)).FixedDeposit;
  delete r.msgResponses;
  return { r, fd: { id: String(fdId), term_days: term, rate, principal: fd.principal, end_time: fd.end_time } };
}

// 1. deposit money for the first borrower, only if it is short
if (!done("fund") && !done("fixed_deposit_main")) {
  const bal = BigInt((await lcd(`/cosmos/bank/v1beta1/balances/${b1.address}/by_denom?denom=umec`)).balance.amount);
  const need = AMOUNT + FEES;
  if (bal < need) {
    const amount = need - bal;
    const r = await cd.sendTokens(dp.address, b1.address, [{ denom: "umec", amount: String(amount) }], feeFor(200_000, price), memo("fund"));
    if (r.code !== 0) throw new Error(`fund failed: ${r.rawLog}`);
    record("fund", "The deployer sends the first borrower the rest of its deposit money", { hash: r.transactionHash, height: r.height, signer: "deployer (secp256k1)" }, mec(amount));
  }
}

// 2-3. the second borrower's first commitment
if (!done("fixed_deposit")) {
  const { r, fd } = await deposit(b2.address, c2, d2.regionId, "fixed_deposit", "borrower2");
  record("fixed_deposit", `The second borrower locks ${mec(AMOUNT)} in an ME fixed deposit (${fd.term_days} day)`, r, `fixed deposit ${fd.id}: ${mec(fd.principal.amount)} locked until ${fd.end_time}`, { fixed_deposit: fd });
}
if (!done("verify_commitment")) {
  const fd = done("fixed_deposit").fixed_deposit;
  const r = await send(b2.address, c2, executeMsg(b2.address, RILLO, { verify_commitment: { fixed_deposit_id: Number(fd.id) } }), "verify_commitment", "borrower2");
  if (r.attrs.renewal !== "false") throw new Error(`expected a first commitment, got renewal=${r.attrs.renewal}`);
  record("verify_commitment", `It proves fixed deposit ${fd.id}: a first commitment`, r, `counts until ${day(r.attrs.locked_until)}; renewal: ${r.attrs.renewal}, tier ${r.attrs.tier}, score ${r.attrs.score}`);
}

// 4. no stacking while it counts
if (!done("refused_stack")) {
  const fd = done("fixed_deposit").fixed_deposit;
  const r = await send(b2.address, c2, executeMsg(b2.address, RILLO, { verify_commitment: { fixed_deposit_id: Number(fd.id) } }), "refused_stack", "borrower2", "a commitment already counts");
  record("refused_stack", "While that deposit is locked, it sends VerifyCommitment again", r, `refused: ${r.said}`);
}

// 5-6. the first borrower renews a lapsed commitment
if (!done("fixed_deposit_main")) {
  const { r, fd } = await deposit(b1.address, c1, d1.regionId, "fixed_deposit_main", "borrower");
  record("fixed_deposit_main", `The first borrower, whose old commitment lapsed, locks ${mec(AMOUNT)} in a new fixed deposit (${fd.term_days} day)`, r, `fixed deposit ${fd.id}: ${mec(fd.principal.amount)} locked until ${fd.end_time}`, { fixed_deposit: fd });
}
if (!done("renew")) {
  const fd = done("fixed_deposit_main").fixed_deposit;
  const r = await send(b1.address, c1, executeMsg(b1.address, RILLO, { verify_commitment: { fixed_deposit_id: Number(fd.id) } }), "renew", "borrower");
  if (r.attrs.renewal !== "true") throw new Error(`expected a renewal, got renewal=${r.attrs.renewal}`);
  record("renew", `It proves fixed deposit ${fd.id}: a renewal`, r, `counts until ${day(r.attrs.locked_until)}; renewal: ${r.attrs.renewal}, tier ${r.attrs.tier}, score ${r.attrs.score}`);
}

const after = saved?.after ?? (await reading());
const finished = saved?.finished ?? new Date().toISOString();
save({ finished, after });

const fig = (c) =>
  `tier ${c.record.tier}, score ${c.score.score} (commitment +${c.score.commitment_bonus}), limit ${mec(BigInt(c.limit))}, ${c.record.defaults} default(s), ${c.record.repaid_late} late`;
const held = (c) => (c.commitment ? `deposit ${c.commitment.fixed_deposit_id || "none recorded"}, counts until ${day(BigInt(c.commitment.locked_until) / 1_000_000_000n)}` : "none");
const md = [
  "# A commitment counts while its deposit is locked (mechain_400-1)",
  "",
  `Rillo: [${RILLO}](${accountLink(RILLO)}), code ${info.contract_info.code_id} (${cw2.version})`,
  `Second borrower: [${b2.address}](${accountLink(b2.address)}), ME ID ${d2.did}, never committed before this run`,
  `First borrower: [${b1.address}](${accountLink(b1.address)}), ME ID ${d1.did}, committed once on 0.3.1`,
  `Finished: ${finished}`,
  "",
  "Run by `node demo/renew.mjs`. Since contract 0.4.6 the commitment's +30 counts only while its ME fixed deposit is",
  "locked. The first commitment of an ME ID also lifts tier 0 to 1, once. When the deposit unlocks the +30 lapses, and a",
  "new locked deposit brings it back (a renewal) without a second step up. One commitment counts at a time. The upgrade",
  "dated every older commitment as lapsed at the migration, so the first borrower's from 0.3.1 no longer counts until it",
  "renews. Refused steps were simulated first, then sent so the refusal is on chain.",
  "",
  "| # | Step | Signed by | Result | Tx |",
  "|---|------|-----------|--------|----|",
  ...steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.signer} | ${s.result.replace(/\|/g, "/")} | [${s.hash.slice(0, 10)}...](${txLink(s.hash)}) |`),
  "",
  "Read from the chain (the credit and commitment queries) before and after the run:",
  "",
  `- ME ID ${d2.did}: ${fig(before.borrower2)} at the start; ${fig(after.borrower2)} at the end.`,
  `- ME ID ${d1.did}: ${fig(before.borrower)} at the start; ${fig(after.borrower)} at the end.`,
  `- Commitments held: ME ID ${d2.did} ${held(before.borrower2)} at the start, ${held(after.borrower2)} at the end; ME ID ${d1.did} ${held(before.borrower)} at the start, ${held(after.borrower)} at the end.`,
  "",
  `The deposits run for one day, ME's shortest term in the region. After that the +30 lapses on its own, with no transaction:`,
  "the credit query reads it from the stored date.",
  "",
].join("\n");
writeFileSync(`${FILE}.md`, md);
line(`\nrecord: demo/runs/${RILLO}.renew.md`);
process.exit(0);
