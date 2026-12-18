// Signing and sending. One path for every write any agent makes:
//   simulate -> fee (with the chain's floor) -> broadcast -> wait for inclusion.
// A write that fails simulation is never broadcast.
//
// The Sender interface is small on purpose, so tests can swap in the mock chain
// (test/mock-chain.mjs) and exercise exactly the code the live agents run:
//   { address, simulate(msgs) -> gasUsed, broadcast(msgs, fee, memo) -> result, gasPrice }

import { toUtf8 } from "@cosmjs/encoding";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx.js";
import { SigningCosmWasmClient } from "@cosmjs/cosmwasm-stargate";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { GasPrice } from "@cosmjs/stargate";
import { TESTNET } from "./lcd.mjs";
import { registerSecret } from "./redact.mjs";

// me-hub rejects any tx paying less than 10000umec in CheckTx, whatever its gas
// (app/ante/fee_deduct.go:27 minimumFee, enforced at :344; deploy/lib.mjs).
// CosmJS "auto" fees for small wasm txs come out below that, so every fee here
// goes through feeFor().
export const MIN_FEE_UMEC = 10_000n;
export const GAS_MULTIPLIER = 1.4; // CosmJS's own default margin for "auto"

/** Fee for a gas limit: price x limit rounded up, never below the floor. `price` is { amount: "0.02", denom }. */
export function feeFor(gasLimit, price) {
  const [w, f = ""] = String(price.amount).split(".");
  const scale = 10n ** BigInt(f.length);
  const perGas = BigInt(w) * scale + BigInt(f || "0");
  let amount = (BigInt(gasLimit) * perGas + scale - 1n) / scale;
  if (price.denom === "umec" && amount < MIN_FEE_UMEC) amount = MIN_FEE_UMEC;
  return { amount: [{ denom: price.denom, amount: amount.toString() }], gas: String(gasLimit) };
}

export const execMsg = (sender, contract, msg, funds = []) => ({
  typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
  value: MsgExecuteContract.fromPartial({ sender, contract, msg: toUtf8(JSON.stringify(msg)), funds }),
});

/** The first `wasm` event attribute with this key, across a tx's events. */
export function wasmAttr(events, key) {
  for (const e of events ?? []) {
    if (e.type !== "wasm") continue;
    for (const a of e.attributes ?? []) if (a.key === key) return a.value;
  }
  return undefined;
}

/**
 * Refuse to run anywhere but ME testnet. Every Rillo agent key holds testnet
 * funds only (agents/README.md, "Keys"); a mainnet chain id here means a
 * misconfigured endpoint, and the agent stops before signing anything.
 */
export async function assertTestnet(lcd) {
  const id = await lcd.chainId();
  if (id !== TESTNET.chainId) throw new Error(`the LCD reports chain "${id}"; Rillo's agents run on ${TESTNET.chainId} only`);
}

/** A wallet from a seed phrase. The phrase is registered with the redactor first. */
export async function walletFrom(phrase) {
  const p = String(phrase).trim().split(/\s+/).join(" ");
  registerSecret(p);
  const wallet = await DirectSecp256k1HdWallet.fromMnemonic(p, { prefix: "me" });
  const [{ address }] = await wallet.getAccounts();
  return { wallet, address };
}

/** The live Sender: CosmJS over the testnet RPC. */
export async function liveSender(wallet, address, { rpc = process.env.RILLO_RPC ?? TESTNET.rpc, gasPrice } = {}) {
  const price = gasPrice ?? { amount: "0.02", denom: "umec" }; // the chain's min gas price (DEPLOY.md, "Target")
  const client = await SigningCosmWasmClient.connectWithSigner(rpc, wallet, { gasPrice: GasPrice.fromString(`${price.amount}${price.denom}`) });
  if ((await client.getChainId()) !== TESTNET.chainId) throw new Error(`RPC ${rpc} is not on ${TESTNET.chainId}`);
  return {
    address,
    gasPrice: price,
    simulate: (msgs) => client.simulate(address, msgs, ""),
    broadcast: async (msgs, fee, memo) => {
      try {
        const r = await client.signAndBroadcast(address, msgs, fee, memo);
        return { code: r.code, hash: r.transactionHash, height: r.height, events: r.events, rawLog: r.rawLog, gasUsed: r.gasUsed };
      } catch (e) {
        // CosmJS throws TimeoutError with the hash when inclusion takes longer than its wait:
        // the tx may still land, so the caller records it as pending and never re-sends blindly.
        if (e?.txId) return { code: -1, hash: e.txId, pending: true, rawLog: e.message };
        throw e;
      }
    },
  };
}

/**
 * Simulate, price and send one set of messages. Never broadcasts a write whose
 * simulation fails: the simulation error comes back as { refused: reason }.
 */
export async function simulateAndSend(sender, msgs, memo, { send = true } = {}) {
  let gas;
  try {
    gas = await sender.simulate(msgs);
  } catch (e) {
    return { refused: cleanChainError(e) };
  }
  const fee = feeFor(Math.ceil(Number(gas) * GAS_MULTIPLIER), sender.gasPrice);
  if (!send) return { simulated: true, gas: Number(gas), fee };
  const r = await sender.broadcast(msgs, fee, memo);
  return { ...r, fee, gas: Number(gas) };
}

/** The contract's own words from a chain error ("Over limit: ...", "credit is frozen"), without the wasm wrapping. */
export function cleanChainError(e) {
  const m = String(e?.message ?? e);
  // wasmd: "... message index: 0: <the contract's error>: execute wasm contract failed [file:line] ..."
  const hit = m.match(/message index: \d+: (.*?): execute wasm contract failed/i);
  const core = (hit ? hit[1] : m).trim();
  return core.length > 300 ? core.slice(0, 300) + "..." : core;
}
