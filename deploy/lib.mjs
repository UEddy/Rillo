// Shared by deploy/deploy.mjs and demo/run.mjs: chain settings, the hidden
// seed-phrase prompt, explorer links and an LCD helper.
//
// Keys are read from the terminal only, never from argv or the environment,
// so they do not land in shell history, `ps` output or CI logs.

import { createInterface } from "node:readline";
import { toUtf8 } from "@cosmjs/encoding";
import { MsgExecuteContract, MsgInstantiateContract } from "cosmjs-types/cosmwasm/wasm/v1/tx.js";

export { SigningCosmWasmClient, CosmWasmClient } from "@cosmjs/cosmwasm-stargate";
export { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
export { GasPrice, calculateFee } from "@cosmjs/stargate";

export const CHAIN_ID = "mechain_400-1";
export const PREFIX = "me";
export const RPC = process.env.RPC ?? "https://beta-hub-26657.explorer-testnet.me";
export const LCD = process.env.LCD ?? "https://beta-hub-1317.explorer-testnet.me";
export const EXPLORER = process.env.EXPLORER ?? "https://www.explorer-testnet.me";

// Link formats used by ME's own apps (the bridge's run records link
// explorer.mec.me/en-US/transactions/<HASH> and .../accountDetails/<addr>?netType=hub).
export const txLink = (hash) => `${EXPLORER}/en-US/transactions/${hash}?netType=hub`;
export const accountLink = (addr) => `${EXPLORER}/en-US/accountDetails/${addr}?netType=hub`;

export async function lcd(path) {
  const r = await fetch(LCD + path);
  const body = await r.text();
  if (!r.ok) {
    const err = new Error(`${path}: HTTP ${r.status} ${body.slice(0, 200)}`);
    err.status = r.status;
    err.body = body;
    throw err;
  }
  return JSON.parse(body);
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
