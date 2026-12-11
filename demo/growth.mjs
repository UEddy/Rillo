#!/usr/bin/env node
// Growth, on chain: more money in the pool, a second promotion, and gas paid by Rillo.
//
//   node demo/growth.mjs <rillo contract address>
//
// Seven testnet transactions, with three keys asked for at hidden prompts (deployer, lender, borrower):
//   1. fund_lender: the deployer sends the lender MEC (bank MsgSend).
//   2. deposit_first_loss, 3. deposit_senior: the lender puts it in both layers (first-loss first).
//   4. grant_gas: the deployer, as Rillo's gas sponsor, gives the borrower a fee allowance (x/feegrant
//      AllowedMsgAllowance over BasicAllowance): only MsgExecuteContract, a spend limit and an expiry.
//      ME Hub's ante handler charges a granted fee to the granter (me-hub app/ante/fee_deduct.go,
//      UseGrantedFees), so the borrower's next transactions cost them no gas.
//   5. borrow: half the borrower's limit, gas paid by the sponsor through fee.granter.
//   6. (wait out min_promotion_age_secs)
//   7. repay: on time, at half the limit, after the minimum age and the cooldown: the tier goes up.
//      Gas again paid by the sponsor.
// The borrower's balance is read before and after: it changes by exactly the loan and the 1% fee.
//
// The run record goes to demo/runs/<contract>.growth.{json,md}. Testnet only.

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
  promptWallet,
  refuseEnvKeys,
  estimateFee,
  feeFor,
  executeMsg,
  mec,
  MsgSend,
  MsgGrantAllowance,
  AllowedMsgAllowance,
  BasicAllowance,
  Timestamp,
} from "../deploy/lib.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const CONTRACT = process.argv[2];
if (!/^me1[0-9a-z]{58}$/.test(CONTRACT ?? "")) {
  console.error("usage: node demo/growth.mjs <rillo contract address>");
  process.exit(2);
}
refuseEnvKeys();

// amounts, in umec (1 MEC = 10^8 umec)
const SEND_TO_LENDER = 90_000_000n; // 0.9 MEC
const SENIOR = 70_000_000n; // 0.7 MEC
const FIRST_LOSS = 15_000_000n; // 0.15 MEC
const GAS_SPEND_LIMIT = 1_000_000n; // 0.01 MEC: enough for a handful of transactions at the 10000umec floor
const GAS_GRANT_SECS = 7 * 86_400;

const out = [];
const line = (s = "") => {
  out.push(s);
  console.log(s);
};
const steps = [];
const record = (id, title, r, result) => {
  steps.push({ id, title, hash: r?.transactionHash ?? null, height: r?.height ?? null, ok: r ? r.code === 0 : false, result });
  line(`${steps.length}. ${title}: ${result}${r ? `  ${txLink(r.transactionHash)}` : ""}`);
};
const smart = async (msg) => {
  const b64 = Buffer.from(JSON.stringify(msg)).toString("base64");
  return (await lcd(`/cosmwasm/wasm/v1/contract/${CONTRACT}/smart/${encodeURIComponent(b64)}`)).data;
};
const balance = async (a) => BigInt((await lcd(`/cosmos/bank/v1beta1/balances/${a}/by_denom?denom=umec`)).balance?.amount ?? "0");
const attrs = (r) => Object.fromEntries((r.events ?? []).filter((e) => e.type === "wasm").flatMap((e) => e.attributes.map((x) => [x.key, x.value])));
const must = (r, what) => {
  if (r.code !== 0) throw new Error(`${what} failed: ${r.rawLog}`);
  return r;
};

const status = await lcd("/cosmos/base/tendermint/v1beta1/node_info");
if (status.default_node_info.network !== CHAIN_ID) throw new Error(`node is on ${status.default_node_info.network}, not ${CHAIN_ID}`);
const cfg = await smart({ config: {} });
line(`Rillo ${CONTRACT} on ${CHAIN_ID} (med ${status.application_version.version})`);

const price = GasPrice.fromString("0.02umec");
const keys = {};
for (const [role, label] of [
  ["deployer", "Deployer (Rillo's gas sponsor here)"],
  ["lender", "Lender"],
  ["borrower", "Borrower (holds the advanced testnet ME ID)"],
]) {
  const { wallet, address } = await promptWallet(DirectSecp256k1HdWallet, label);
  keys[role] = { address, client: await SigningCosmWasmClient.connectWithSigner(RPC, wallet, { gasPrice: price }) };
}
const { deployer, lender, borrower } = keys;
const did = (await lcd(`/metaearth/did/did?address=${borrower.address}`)).info;
if (did.address !== borrower.address) throw new Error("the Did answer names another address; stopping");
const before = await smart({ credit: { did: did.did } });
line(`Borrower ${borrower.address}, ME ID ${did.did}: tier ${before.record.tier}, limit ${mec(before.limit)}, score ${before.score.score}`);
if (before.frozen || before.record.active_loans > 0) throw new Error("the borrower must have no open loan and no unpaid default");
const pool0 = await smart({ pool: {} });
line(`Pool before: senior ${mec(pool0.senior.total_assets)}, first-loss ${mec(pool0.first_loss.total_assets)}, free ${mec(pool0.pool.idle)}`);
line("");

// 1. deployer -> lender
{
  const m = {
    typeUrl: "/cosmos.bank.v1beta1.MsgSend",
    value: MsgSend.fromPartial({ fromAddress: deployer.address, toAddress: lender.address, amount: [{ denom: "umec", amount: String(SEND_TO_LENDER) }] }),
  };
  const r = must(await deployer.client.signAndBroadcast(deployer.address, [m], await estimateFee(deployer.client, deployer.address, [m], price), "rillo growth: fund_lender"), "fund_lender");
  record("fund_lender", `Deployer sends the lender ${mec(SEND_TO_LENDER)}`, r, "sent");
}
// 2-3. lender deposits in both layers
// first-loss first: a senior deposit that would leave first-loss under its minimum share is refused (SECURITY.md B2)
for (const [tranche, amount, id] of [
  ["first_loss", FIRST_LOSS, "deposit_first_loss"],
  ["senior", SENIOR, "deposit_senior"],
]) {
  const m = executeMsg(lender.address, CONTRACT, { deposit: { tranche } }, [{ denom: cfg.denom, amount: String(amount) }]);
  const r = must(await lender.client.signAndBroadcast(lender.address, [m], await estimateFee(lender.client, lender.address, [m], price), `rillo growth: ${id}`), id);
  record(id, `Lender deposits ${mec(amount)} in ${tranche === "senior" ? "senior" : "first-loss"}`, r, `${attrs(r).shares ?? "?"} shares`);
}
// 4. the gas grant
const expiry = Math.floor(Date.now() / 1000) + GAS_GRANT_SECS;
{
  const allowance = {
    typeUrl: "/cosmos.feegrant.v1beta1.AllowedMsgAllowance",
    value: AllowedMsgAllowance.encode(
      AllowedMsgAllowance.fromPartial({
        allowance: {
          typeUrl: "/cosmos.feegrant.v1beta1.BasicAllowance",
          value: BasicAllowance.encode(
            BasicAllowance.fromPartial({
              spendLimit: [{ denom: "umec", amount: String(GAS_SPEND_LIMIT) }],
              expiration: Timestamp.fromPartial({ seconds: BigInt(expiry), nanos: 0 }),
            }),
          ).finish(),
        },
        allowedMessages: ["/cosmwasm.wasm.v1.MsgExecuteContract"],
      }),
    ).finish(),
  };
  const m = {
    typeUrl: "/cosmos.feegrant.v1beta1.MsgGrantAllowance",
    value: MsgGrantAllowance.fromPartial({ granter: deployer.address, grantee: borrower.address, allowance }),
  };
  const r = must(await deployer.client.signAndBroadcast(deployer.address, [m], await estimateFee(deployer.client, deployer.address, [m], price), "rillo growth: grant_gas"), "grant_gas");
  record("grant_gas", `Rillo's sponsor grants the borrower gas: up to ${mec(GAS_SPEND_LIMIT)}, contract calls only, for 7 days`, r, `allowance until ${new Date(expiry * 1000).toISOString()}`);
}
const sponsored = async (msg, memo) => {
  const m = executeMsg(borrower.address, CONTRACT, msg.body, msg.funds ?? []);
  const sim = await borrower.client.simulate(borrower.address, [m], "");
  const fee = { ...feeFor(Math.ceil(sim * 1.4), price), granter: deployer.address };
  return borrower.client.signAndBroadcast(borrower.address, [m], fee, memo);
};

// 5. borrow half the limit
const limit = BigInt(before.limit);
const principal = (limit * BigInt(cfg.min_utilization_bps)) / 10_000n;
const fee = (principal * BigInt(cfg.fee_bps) + 9_999n) / 10_000n;
const bal0 = await balance(borrower.address);
const sponsor0 = await balance(deployer.address);
const rb = must(await sponsored({ body: { borrow: { amount: String(principal) } } }, "rillo growth: borrow"), "borrow");
const loanId = Number(attrs(rb).loan_id);
const bal1 = await balance(borrower.address);
record("borrow", `Borrower borrows ${mec(principal)} (half the ${mec(limit)} limit); gas paid by the sponsor`, rb, `loan #${loanId}; the borrower's balance rose by exactly ${mec(bal1 - bal0)}`);

// 6. wait out the minimum age (and leave a margin for block time)
const loan = await smart({ loan: { id: loanId } });
const openedMs = Number(BigInt(loan.opened_at) / 1_000_000n);
const waitMs = openedMs + Number(cfg.min_promotion_age_secs) * 1000 + 15_000 - Date.now();
if (waitMs > 0) {
  line(`   waiting ${Math.ceil(waitMs / 1000)} s for the minimum loan age (${cfg.min_promotion_age_secs} s)…`);
  await new Promise((r) => setTimeout(r, waitMs));
}

// 7. repay on time
const owed = principal + fee;
const rr = must(await sponsored({ body: { repay: { loan_id: loanId } }, funds: [{ denom: cfg.denom, amount: String(owed) }] }, "rillo growth: repay"), "repay");
const a = attrs(rr);
const bal2 = await balance(borrower.address);
const sponsor1 = await balance(deployer.address);
record("repay", `Borrower repays ${mec(owed)} on time; gas paid by the sponsor`, rr, `promotion=${a.promotion}, tier ${a.tier}; the borrower's balance fell by exactly ${mec(bal1 - bal2)}`);

const after = await smart({ credit: { did: did.did } });
const pool1 = await smart({ pool: {} });
const grant = await lcd(`/cosmos/feegrant/v1beta1/allowance/${deployer.address}/${borrower.address}`).catch(() => null);
line("");
line(`Borrower after: tier ${after.record.tier}, limit ${mec(after.limit)}, score ${after.score.score} (was tier ${before.record.tier}, ${mec(before.limit)}, ${before.score.score})`);
line(`Borrower's net change: ${mec(bal2 - bal0)} (the 1% fee, ${mec(fee)}); the sponsor paid both gas fees (${mec(sponsor0 - sponsor1)}, less ME's 40% fee share back to the contract's creator, which is the sponsor here)`);
line(`Pool after: senior ${mec(pool1.senior.total_assets)}, first-loss ${mec(pool1.first_loss.total_assets)}, free ${mec(pool1.pool.idle)}`);
line(`Gas allowance left: ${grant ? JSON.stringify(grant.allowance?.allowance?.spend_limit ?? grant.allowance) : "unread"}`);

// the record
mkdirSync(`${HERE}runs`, { recursive: true });
const finished = new Date().toISOString();
const json = {
  contract: CONTRACT, chain: CHAIN_ID, finished, borrower: borrower.address, did: did.did, lender: lender.address, sponsor: deployer.address,
  before: { tier: before.record.tier, limit: before.limit, score: before.score.score },
  after: { tier: after.record.tier, limit: after.limit, score: after.score.score },
  borrowerNetUmec: String(bal2 - bal0), feeUmec: String(fee), steps,
};
writeFileSync(`${HERE}runs/${CONTRACT}.growth.json`, JSON.stringify(json, null, 2) + "\n");
const md = [
  "# Growth: a bigger pool, a second promotion, gas paid by Rillo (mechain_400-1)",
  "",
  `Contract: [${CONTRACT}](${accountLink(CONTRACT)})`,
  `Borrower: [${borrower.address}](${accountLink(borrower.address)}), ME ID ${did.did}`,
  `Gas sponsor (the deployer key): [${deployer.address}](${accountLink(deployer.address)})`,
  `Finished: ${finished}`,
  "",
  "Run by `node demo/growth.mjs`. The gas grant is the Cosmos SDK's x/feegrant: an `AllowedMsgAllowance` (only",
  "`/cosmwasm.wasm.v1.MsgExecuteContract`) over a `BasicAllowance` (spend limit and expiry). The borrower's",
  "transactions name the sponsor in `fee.granter`; ME Hub's ante handler charges the granter",
  "(me-hub `app/ante/fee_deduct.go`, `UseGrantedFees`). x/feegrant can't limit an allowance to one contract, so the",
  "spend limit and the expiry are the bounds.",
  "",
  "| # | Step | Result | Tx |",
  "|---|------|--------|----|",
  ...steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.result} | ${s.hash ? `[${s.hash.slice(0, 10)}...](${txLink(s.hash)})` : ""} |`),
  "",
  `Before: tier ${before.record.tier}, limit ${mec(before.limit)}, score ${before.score.score}. After: tier ${after.record.tier}, limit ${mec(after.limit)}, score ${after.score.score}.`,
  `The borrower's balance changed by ${mec(bal2 - bal0)} over the loan: the 1% fee and nothing else, since the sponsor paid the gas.`,
  "",
].join("\n");
writeFileSync(`${HERE}runs/${CONTRACT}.growth.md`, md);
line(`\nrecord: demo/runs/${CONTRACT}.growth.md`);
process.exit(0);
