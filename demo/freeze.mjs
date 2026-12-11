#!/usr/bin/env node
// A default on one wallet freezes the whole ME ID: every wallet linked to it, and its AI agent's line.
//
//   node demo/freeze.mjs <rillo contract>
//
// Contract 0.4.0 lets an ME ID's EVM sub-account link itself and borrow on the main account's record
// (demo/link.mjs). This run proves the other half of "one person, one record" on mechain_400-1:
//   1. the linked EVM wallet borrows (signed as eth_secp256k1) and doesn't repay;
//   2. after due + grace the keeper agent (agents/keeper, its own key) marks the loan defaulted;
//   3. the main wallet tries to borrow: refused, "credit is frozen for this ME ID";
//   4. the ME ID's AI agent tries to borrow on its line: refused the same way;
//   5. the EVM wallet repays the defaulted loan: the pool gets its money back and the ME ID thaws;
//   6-9. the main wallet climbs back with two on-time loans of at least half its limit, each held past
//      min_promotion_age_secs: tier 0 -> 1 -> 2, the cooldown and anti-farming rules applying as always.
// Refused steps are simulated first (they must fail with the expected reason), then sent with a fixed
// gas limit so the refusal is on chain. Each finished step is saved at once to
// demo/runs/<rillo>.freeze.json, and a rerun skips what is saved, so a dropped connection never sends
// anything twice. Three keys at hidden prompts: the borrower (main account; its EVM key is the same
// key), the keeper and the agent. Testnet only.

import { writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { CHAIN_ID, RPC, SigningCosmWasmClient, DirectSecp256k1HdWallet, GasPrice, lcd, txLink, accountLink, promptHidden, refuseEnvKeys, estimateFee, feeFor, executeMsg, mec, PREFIX } from "../deploy/lib.mjs";
import { keyFromMnemonic, signAndBroadcastEth, simulateEth, executeEth, registry } from "../deploy/ethsign.mjs";
import { Lcd } from "../agents/lib/lcd.mjs";
import { liveSender } from "../agents/lib/chain.mjs";
import { makeLog, registerSecret } from "../agents/lib/redact.mjs";
import { keep } from "../agents/keeper/run.mjs";
import { Journal } from "../agents/keeper/journal.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const [RILLO] = process.argv.slice(2);
if (!/^me1[0-9a-z]{58}$/.test(RILLO ?? "")) {
  console.error("usage: node demo/freeze.mjs <rillo contract>");
  process.exit(2);
}
refuseEnvKeys();

const DEFAULTED = 5_000_000n; // 0.05 MEC: the loan the EVM wallet leaves unpaid
const TRY = 1_000_000n; // 0.01 MEC: what the frozen wallets ask for
const MARGIN_S = 15;
const FILE = `${HERE}runs/${RILLO}.freeze`;

const saved = existsSync(`${FILE}.json`) ? JSON.parse(readFileSync(`${FILE}.json`, "utf8")) : null;
const steps = saved?.steps ?? [];
const done = (id) => steps.find((s) => s.id === id);
const line = (s = "") => console.log(s);
const smart = async (msg) => (await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/smart/${encodeURIComponent(Buffer.from(JSON.stringify(msg)).toString("base64"))}`)).data;
const attrs = (r) => Object.fromEntries((r.events ?? []).filter((e) => e.type === "wasm").flatMap((e) => e.attributes.map((x) => [x.key, x.value])));
const said = (rawLog) => (rawLog ?? "").match(/message index: \d+: (.*): execute wasm contract failed/)?.[1] ?? rawLog;
const memo = (id) => `rillo freeze: ${id}`;
const chainSecs = async () => Math.floor(Date.parse((await lcd("/cosmos/base/tendermint/v1beta1/blocks/latest")).block.header.time) / 1000);
const waitUntil = async (t, why) => {
  line(`   waiting for chain time ${new Date(t * 1000).toISOString()} (${why})`);
  while ((await chainSecs()) < t) await new Promise((s) => setTimeout(s, 10_000));
};

const node = await lcd("/cosmos/base/tendermint/v1beta1/node_info");
if (node.default_node_info.network !== CHAIN_ID) throw new Error(`node is on ${node.default_node_info.network}, not ${CHAIN_ID}`);
const info = await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}`);
const cw2 = JSON.parse(Buffer.from((await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/raw/${Buffer.from("contract_info").toString("base64")}`)).data, "base64").toString());
if (cw2.version < "0.4.1") throw new Error("Rillo must run 0.4.1 or later");
const cfg = await smart({ config: {} });
line(`Rillo ${RILLO} (code ${info.contract_info.code_id}, ${cw2.version}) on ${CHAIN_ID}: term ${cfg.loan_term_secs} s, grace ${cfg.grace_secs} s`);

// keys
const ask = async (label) => {
  const p = (await promptHidden(`${label} seed phrase (input hidden): `)).trim().split(/\s+/).join(" ");
  registerSecret(p);
  return p;
};
const phrase = await ask("Borrower (the ME ID's main account; its EVM wallet is the same key)");
const mainWallet = await DirectSecp256k1HdWallet.fromMnemonic(phrase, { prefix: PREFIX });
const [{ address: MAIN }] = await mainWallet.getAccounts();
const key = await keyFromMnemonic(phrase);
const SUB = key.ethAddress;
const kWallet = await DirectSecp256k1HdWallet.fromMnemonic(await ask("Keeper"), { prefix: PREFIX });
const [{ address: KEEPER }] = await kWallet.getAccounts();
const aWallet = await DirectSecp256k1HdWallet.fromMnemonic(await ask("Agent (the ME ID's AI agent line)"), { prefix: PREFIX });
const [{ address: AGENT }] = await aWallet.getAccounts();
const price = GasPrice.fromString("0.02umec");
const main = await SigningCosmWasmClient.connectWithSigner(RPC, mainWallet, { gasPrice: price, registry: registry() });
const agentClient = await SigningCosmWasmClient.connectWithSigner(RPC, aWallet, { gasPrice: price });

const did = (await lcd(`/metaearth/did/did?address=${MAIN}`)).info;
if (did.address !== MAIN) throw new Error("the Did answer names another address; stopping");
if (did.sub_account !== SUB) throw new Error(`ME lists ${did.sub_account || "no sub-account"} for this ME ID, not ${SUB}`);
if ((await smart({ linked_wallet: { address: SUB } })) !== MAIN) throw new Error("the EVM wallet isn't linked to the main account (run demo/link.mjs first)");
const agentLine = await smart({ agent_line: { agent: AGENT } });
if (agentLine?.did !== did.did || agentLine.revoked) throw new Error("the agent has no active line from this ME ID");
line(`ME ID ${did.did}: main ${MAIN}, EVM wallet ${SUB} (linked), agent ${AGENT} (line active), keeper ${KEEPER}`);

const before = saved?.record_before ?? (await smart({ credit_by_address: { address: MAIN } }));
if (!saved && (before.record.active_loans > 0 || before.frozen)) throw new Error("the ME ID has active loans or is frozen; start from a clean record");

const save = (extra = {}) => {
  mkdirSync(`${HERE}runs`, { recursive: true });
  writeFileSync(`${FILE}.json`, JSON.stringify({ contract: RILLO, chain: CHAIN_ID, did: did.did, main: MAIN, sub: SUB, agent: AGENT, keeper: KEEPER, record_before: before, steps, ...extra }, null, 2) + "\n");
};
const record = (id, title, r, result, more = {}) => {
  steps.push({ id, title, hash: r.hash, height: r.height, refused: !!r.refused, signer: r.signer, result, ...more });
  save();
  line(`${steps.length}. ${title}: ${result}\n   ${txLink(r.hash)}`);
};

/** A Rillo call from "sub" (eth-signed), "main" or "agent". With `expect`, it must be refused in simulation, then is sent so the refusal is on chain. */
async function call(who, msg, funds, id, expect) {
  const coins = funds ? [{ denom: "umec", amount: String(funds) }] : [];
  if (who === "sub") {
    const m = executeEth(SUB, RILLO, msg, coins);
    const r = await signAndBroadcastEth(key, [m], memo(id));
    if (r.code !== 0) throw new Error(`${id} failed (code ${r.code}): ${r.rawLog}\n  ${txLink(r.transactionHash)}`);
    return { hash: r.transactionHash, height: r.height, attrs: attrs(r), signer: "sub (eth_secp256k1)" };
  }
  const [client, sender, signer] = who === "main" ? [main, MAIN, "main (secp256k1)"] : [agentClient, AGENT, "agent (secp256k1)"];
  const m = executeMsg(sender, RILLO, msg, coins);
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
  if (expect) {
    if (r.code === 0) throw new Error(`${id} was expected to be refused but succeeded: ${txLink(r.transactionHash)}`);
    return { hash: r.transactionHash, height: r.height, refused: true, said: said(r.rawLog), signer };
  }
  if (r.code !== 0) throw new Error(`${id} failed (code ${r.code}): ${r.rawLog}\n  ${txLink(r.transactionHash)}`);
  return { hash: r.transactionHash, height: r.height, attrs: attrs(r), signer };
}

// 1. the EVM wallet borrows and leaves it
if (!done("sub_borrow")) {
  const r = await call("sub", { borrow: { amount: String(DEFAULTED) } }, 0, "sub_borrow");
  const loan = await smart({ loan: { id: Number(r.attrs.loan_id) } });
  record("sub_borrow", "The linked EVM wallet borrows, and doesn't pay it back", r, `loan ${r.attrs.loan_id}: ${mec(DEFAULTED)} on ME ID ${loan.did}`, { loan_id: Number(r.attrs.loan_id) });
}
const loanId = done("sub_borrow").loan_id;

// 2. the keeper marks it defaulted after due + grace
if (!done("mark_default")) {
  const loan = await smart({ loan: { id: loanId } });
  await waitUntil(Math.floor(Number(loan.due_at) / 1e9) + Number(cfg.grace_secs) + MARGIN_S, "due + grace");
  const log = makeLog(process.stdout);
  const res = await keep({ lcd: new Lcd(), contract: RILLO, sender: await liveSender(kWallet, KEEPER), journal: new Journal(`${HERE}runs/${RILLO}.keeper`), mode: "live", log, only: [loanId] });
  const act = res.find((a) => a.kind === "mark_default" && a.loanId === loanId && a.hash);
  if (!act) throw new Error(`the keeper didn't mark loan ${loanId}: ${JSON.stringify(res)}`);
  const tx = (await lcd(`/cosmos/tx/v1beta1/txs/${act.hash}`)).tx_response;
  const a = attrs(tx);
  record("mark_default", "Past due and grace, the keeper agent marks it defaulted", { hash: act.hash, height: Number(tx.height), signer: "keeper (secp256k1)" }, `loan ${loanId} defaulted; first-loss layer absorbs ${mec(BigInt(a.first_loss_absorbed ?? 0))}; the ME ID's tier is reset to 0 and its credit frozen`);
}
const frozen = await smart({ credit_by_address: { address: MAIN } });
if (!frozen.frozen) throw new Error("the ME ID isn't frozen after the default");

// 3-4. both other wallets are refused
if (!done("refused_frozen")) {
  const r = await call("main", { borrow: { amount: String(TRY) } }, 0, "refused_frozen", "credit is frozen");
  record("refused_frozen", "The main wallet, which never missed a payment here, tries to borrow", r, `refused: ${r.said}`);
}
if (!done("refused_frozen_agent")) {
  const r = await call("agent", { agent_borrow: { amount: String(TRY) } }, 0, "refused_frozen_agent", "credit is frozen");
  record("refused_frozen_agent", "The ME ID's AI agent tries to borrow on its line", r, `refused: ${r.said}`);
}

// 5. the EVM wallet repays the defaulted loan
if (!done("recover")) {
  const loan = await smart({ loan: { id: loanId } });
  const owed = BigInt(loan.principal) + BigInt(loan.fee) - BigInt(loan.repaid);
  const r = await call("sub", { repay: { loan_id: loanId } }, owed, "recover");
  record("recover", "The EVM wallet repays the defaulted loan", r, `${mec(owed)}; loan ${loanId} ${r.attrs.status}, the pool gets its money back`);
}
const thawed = await smart({ credit_by_address: { address: MAIN } });
if (thawed.frozen) throw new Error("still frozen after the repayment");

// 6-9. climb back: two qualifying on-time loans, each at least half the limit and held past the minimum age
for (const n of [1, 2]) {
  if (!done(`climb_borrow_${n}`)) {
    const c = await smart({ credit_by_address: { address: MAIN } });
    const amount = (BigInt(c.limit) * BigInt(cfg.min_utilization_bps) + 9999n) / 10000n; // the smallest that counts
    const after = Number(c.next_promotion_after ?? 0) / 1e9;
    if (after > (await chainSecs())) await waitUntil(Math.ceil(after) + 2, "the promotion cooldown");
    const r = await call("main", { borrow: { amount: String(amount) } }, 0, `climb_borrow_${n}`);
    record(`climb_borrow_${n}`, `Climbing back, loan ${n} of 2: the main wallet borrows half its tier-${c.record.tier} limit`, r, `loan ${r.attrs.loan_id}: ${mec(amount)}`, { loan_id: Number(r.attrs.loan_id) });
  }
  if (!done(`climb_repay_${n}`)) {
    const id = done(`climb_borrow_${n}`).loan_id;
    const loan = await smart({ loan: { id } });
    await waitUntil(Math.floor(Number(loan.opened_at) / 1e9) + Number(cfg.min_promotion_age_secs) + 5, "the minimum loan age");
    const owed = BigInt(loan.principal) + BigInt(loan.fee) - BigInt(loan.repaid);
    const r = await call("main", { repay: { loan_id: id } }, owed, `climb_repay_${n}`);
    record(`climb_repay_${n}`, `Climbing back, loan ${n} of 2: repaid on time`, r, `${mec(owed)}; on time: ${r.attrs.on_time}, promotion: ${r.attrs.promotion}, tier ${r.attrs.tier}, score ${r.attrs.score}`);
  }
}

const after = await smart({ credit_by_address: { address: MAIN } });
const finished = new Date().toISOString();
save({ finished, record_after: after.record, after: { tier: after.record.tier, score: after.score.score } });
const md = [
  "# A default on one wallet freezes the whole ME ID (mechain_400-1)",
  "",
  `Rillo: [${RILLO}](${accountLink(RILLO)}), code ${info.contract_info.code_id} (${cw2.version})`,
  `ME ID ${did.did}: main account [${MAIN}](${accountLink(MAIN)}); linked EVM sub-account [${SUB}](${accountLink(SUB)}), signing as eth_secp256k1; AI agent [${AGENT}](${accountLink(AGENT)}) with an open line`,
  `Keeper agent: [${KEEPER}](${accountLink(KEEPER)})`,
  `Finished: ${finished}`,
  "",
  "Run by `node demo/freeze.mjs`. Rillo keys credit by ME ID, not by wallet, so a default can't be left behind on",
  "a wallet the person stops using. One wallet defaults; the person's other wallet and their AI agent are refused",
  "until it is repaid, and then the record climbs back under the same rules as any other. Refused steps were",
  "simulated first, then sent so the refusal is on chain. The demo copy's 10-minute term and 5-minute grace apply.",
  "",
  "| # | Step | Signed by | Result | Tx |",
  "|---|------|-----------|--------|----|",
  ...steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.signer} | ${s.result.replace(/\|/g, "/")} | [${s.hash.slice(0, 10)}...](${txLink(s.hash)}) |`),
  "",
  `ME ID ${did.did} before: tier ${before.record.tier}, score ${before.score.score}, ${before.record.defaults} default(s). After: tier ${after.record.tier}, score ${after.score.score}, ${after.record.defaults} default(s), none unpaid. The default stays on the record and keeps weighing on the score; repaying it only lifts the freeze.`,
  "",
].join("\n");
writeFileSync(`${FILE}.md`, md);
line(`\nrecord: demo/runs/${RILLO}.freeze.md`);
process.exit(0);
