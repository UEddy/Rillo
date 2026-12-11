// Shared by deploy/deploy.mjs and demo/run.mjs: chain settings, the hidden
// seed-phrase prompt, explorer links and an LCD helper.
//
// Keys are read from the terminal only, never from argv or the environment,
// so they do not land in shell history, `ps` output or CI logs.

import { createInterface } from "node:readline";
import { toUtf8 } from "@cosmjs/encoding";
import { MsgExecuteContract, MsgInstantiateContract } from "cosmjs-types/cosmwasm/wasm/v1/tx.js";
import { BinaryWriter, BinaryReader } from "cosmjs-types/binary.js";

export { SigningCosmWasmClient, CosmWasmClient } from "@cosmjs/cosmwasm-stargate";
export { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
export { GasPrice, calculateFee } from "@cosmjs/stargate";
// for demo/growth.mjs: a bank send and an x/feegrant gas allowance
export { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx.js";
export { MsgGrantAllowance } from "cosmjs-types/cosmos/feegrant/v1beta1/tx.js";
export { AllowedMsgAllowance, BasicAllowance } from "cosmjs-types/cosmos/feegrant/v1beta1/feegrant.js";
export { Timestamp } from "cosmjs-types/google/protobuf/timestamp.js";

export const CHAIN_ID = "mechain_400-1";
export const PREFIX = "me";
export const RPC = process.env.RPC ?? "https://beta-hub-26657.explorer-testnet.me";
export const LCD = process.env.LCD ?? "https://beta-hub-1317.explorer-testnet.me";
export const EXPLORER = process.env.EXPLORER ?? "https://www.explorer-testnet.me";

// Link formats used by ME's own apps (the bridge's run records link
// explorer.mec.me/en-US/transactions/<HASH> and .../accountDetails/<addr>?netType=hub).
export const txLink = (hash) => `${EXPLORER}/en-US/transactions/${hash}?netType=hub`;
export const accountLink = (addr) => `${EXPLORER}/en-US/accountDetails/${addr}?netType=hub`;

// Retries what isn't an answer: network errors, 429, 5xx other than a contract's query error, and a 403
// from the gateway in front of the testnet LCD (an HTML page). Any other 4xx is the LCD's answer.
// Same rule as agents/lib/lcd.mjs (tested in agents/test/lcd.test.mjs).
export async function lcd(path, { tries = 6, fetchFn = fetch, wait = (ms) => new Promise((s) => setTimeout(s, ms)) } = {}) {
  let last;
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt) await wait(Math.min(500 * 2 ** (attempt - 1), 8000));
    let r, body;
    try {
      r = await fetchFn(LCD + path);
      body = await r.text();
    } catch (e) {
      last = e;
      continue;
    }
    if (r.ok) return JSON.parse(body);
    const err = new Error(`${path}: HTTP ${r.status} ${body.slice(0, 200)}`);
    err.status = r.status;
    err.body = body;
    const gateway = r.status === 429 || (r.status === 403 && /<html/i.test(body));
    if (!gateway && ((r.status >= 400 && r.status < 500) || /query wasm contract failed/i.test(body))) throw err;
    last = err;
  }
  throw last;
}

/** Read one line from the terminal with echo off. */
export function promptHidden(question) {
  if (!process.stdin.isTTY) throw new Error("the seed phrase prompt needs an interactive terminal");
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let muted = false;
    rl._writeToOutput = (s) => {
      if (!muted || s.includes("\n")) rl.output.write(muted ? "\n" : s);
    };
    rl.on("SIGINT", () => {
      rl.close();
      reject(new Error("cancelled"));
    });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
    muted = true;
  });
}

/** Read one visible line (for y/N confirmations). */
export function promptLine(question) {
  if (!process.stdin.isTTY) throw new Error("confirmation needs an interactive terminal");
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

export function refuseEnvKeys() {
  for (const k of ["MNEMONIC", "SEED", "SEED_PHRASE", "PRIVATE_KEY"]) {
    if (process.env[k]) throw new Error(`${k} is set in the environment; keys are only read at the hidden prompt. Unset it first.`);
  }
}

/** Prompt for a seed phrase and return { wallet, address }. */
export async function promptWallet(DirectSecp256k1HdWallet, label) {
  const phrase = (await promptHidden(`${label} seed phrase (cosmos secp256k1, coin type 118; input hidden): `))
    .trim()
    .split(/\s+/)
    .join(" ");
  const wallet = await DirectSecp256k1HdWallet.fromMnemonic(phrase, { prefix: PREFIX });
  const [{ address }] = await wallet.getAccounts();
  return { wallet, address };
}

// me-hub rejects any tx paying less than 10000umec in CheckTx, whatever its gas
// (app/ante/fee_deduct.go:27 minimumFee, enforced at :344). CosmJS "auto" fees
// for small wasm txs come out below that, so every tx here goes through feeFor().
export const MIN_FEE_UMEC = 10_000n;
export const GAS_MULTIPLIER = 1.4; // CosmJS's own default for signAndBroadcast

/** Fee for a gas limit: gas price x limit, but never below the chain's floor. */
export function feeFor(gasLimit, gasPrice) {
  const denom = gasPrice.denom;
  // gasPrice.amount is a Decimal; scale to avoid float error
  const perGas = BigInt(gasPrice.amount.atomics); // price x 10^18
  let amount = (BigInt(gasLimit) * perGas + 10n ** 18n - 1n) / 10n ** 18n;
  if (denom === "umec" && amount < MIN_FEE_UMEC) amount = MIN_FEE_UMEC;
  return { amount: [{ denom, amount: amount.toString() }], gas: String(gasLimit) };
}

export const executeMsg = (sender, contract, msg, funds = []) => ({
  typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
  value: MsgExecuteContract.fromPartial({ sender, contract, msg: toUtf8(JSON.stringify(msg)), funds }),
});

export const instantiateMsg = (sender, codeId, msg, label, admin) => ({
  typeUrl: "/cosmwasm.wasm.v1.MsgInstantiateContract",
  value: MsgInstantiateContract.fromPartial({
    sender, admin, codeId: BigInt(codeId), label, msg: toUtf8(JSON.stringify(msg)), funds: [],
  }),
});

/** Simulate, add the margin, and apply the fee floor. Throws the chain's error if the tx would fail. */
export async function estimateFee(client, signer, msgs, gasPrice) {
  const sim = await client.simulate(signer, msgs, "");
  return feeFor(Math.ceil(sim * GAS_MULTIPLIER), gasPrice);
}

export const mec = (umec) => `${(Number(umec) / 1e8).toFixed(8).replace(/0+$/, "").replace(/\.$/, "")} MEC`;

// ----- ME Hub's fixed deposit (x/wstaking), for the commitment bonus
// me-hub proto/metaearth/wstaking/tx.proto:239-246:
//   message MsgDoFixedDeposit { string account = 1; cosmos.base.v1beta1.Coin principal = 2; int64 term = 4; }
//   message MsgDoFixedDepositResponse { uint64 id = 1; }
// `term` is in days (x/wstaking/keeper/msg_server_fixed_deposit.go:22-29, TermToDuration).
// Only terms with an active config for the account's KYC region are accepted (same file, :71-78).
// med v2.0.20 (testnet, me-hub d5d0e10c) adds MsgDoFixedDepositForSctPrompt: the same deposit,
// with `term` as field 3, also indexed so that contracts can read it through the
// FixedDepositForSctPrompt query (the only fixed-deposit query a contract may call there).
export const FIXED_DEPOSIT_TYPE = "/metaearth.wstaking.MsgDoFixedDeposit";
export const FIXED_DEPOSIT_SCT_TYPE = "/metaearth.wstaking.MsgDoFixedDepositForSctPrompt";
const fixedDepositCodec = (termField) => ({
  encode(m, w = BinaryWriter.create()) {
    if (m.account) w.uint32(10).string(m.account);
    if (m.principal) {
      w.uint32(18).fork();
      w.uint32(10).string(m.principal.denom);
      w.uint32(18).string(m.principal.amount);
      w.ldelim();
    }
    if (m.term) w.uint32((termField << 3) | 0).int64(BigInt(m.term));
    return w;
  },
  decode(bytes) {
    const r = bytes instanceof BinaryReader ? bytes : new BinaryReader(bytes);
    const m = { account: "", principal: { denom: "", amount: "" }, term: 0n };
    while (r.pos < r.len) {
      const tag = r.uint32();
      if (tag >>> 3 === 1) m.account = r.string();
      else if (tag >>> 3 === 2) {
        const end = r.uint32() + r.pos;
        while (r.pos < end) {
          const t = r.uint32();
          if (t >>> 3 === 1) m.principal.denom = r.string();
          else if (t >>> 3 === 2) m.principal.amount = r.string();
          else r.skipType(t & 7);
        }
      } else if (tag >>> 3 === termField) m.term = r.int64();
      else r.skipType(tag & 7);
    }
    return m;
  },
  fromPartial: (m) => ({ account: m.account ?? "", principal: m.principal, term: m.term ?? 0 }),
});
export const MsgDoFixedDeposit = fixedDepositCodec(4);
export const MsgDoFixedDepositForSctPrompt = fixedDepositCodec(3);

/** A fixed deposit a contract can read on med v2.0.20 (sct = true), or the plain one. */
export const fixedDepositMsg = (account, amount, denom, term, { sct = true } = {}) => ({
  typeUrl: sct ? FIXED_DEPOSIT_SCT_TYPE : FIXED_DEPOSIT_TYPE,
  value: { account, principal: { denom, amount: String(amount) }, term: Number(term) },
});

/** The new deposit's id from MsgDoFixedDepositResponse (field 1, uint64). */
export function fixedDepositIdFrom(bytes) {
  const r = new BinaryReader(bytes);
  while (r.pos < r.len) {
    const tag = r.uint32();
    if (tag >>> 3 === 1) return r.uint64().toString();
    r.skipType(tag & 7);
  }
  return null;
}

