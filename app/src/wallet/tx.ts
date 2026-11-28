// Encode, simulate and (for Keplr) assemble transactions in the browser.
// Loaded only by the wallet screens.

import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { TxBody, AuthInfo, TxRaw, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing";
import { PubKey } from "cosmjs-types/cosmos/crypto/secp256k1/keys";
import { Any } from "cosmjs-types/google/protobuf/any";
import { DENOM, GAS_PRICE_UMEC, MIN_FEE_UMEC, CHAIN_ID } from "../config";
import * as lcd from "../lib/lcd";

export interface Coin {
  denom: string;
  amount: string;
}

export const toB64 = (u: Uint8Array) => {
  let s = "";
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
};
export const fromB64 = (b: string) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
const utf8 = (s: string) => new TextEncoder().encode(s);

export function executeAny(sender: string, contract: string, msg: unknown, funds: Coin[]): Any {
  return Any.fromPartial({
    typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
    value: MsgExecuteContract.encode(MsgExecuteContract.fromPartial({ sender, contract, msg: utf8(JSON.stringify(msg)), funds })).finish(),
  });
}

function pubKeyAny(pk: { "@type": string; key: string }): Any {
  // ethsecp256k1 and secp256k1 public keys share the same protobuf shape: { key: bytes }
  return Any.fromPartial({ typeUrl: pk["@type"], value: PubKey.encode(PubKey.fromPartial({ key: fromB64(pk.key) })).finish() });
}

export interface Simulation {
  gasUsed: number;
  gasLimit: number;
  feeUmec: bigint;
  events: lcd.TxEvent[];
}

/** me-hub fee rule: price x gas limit, never below the 10,000 umec floor. */
export function feeFor(gasLimit: number): bigint {
  const f = BigInt(Math.ceil(gasLimit * GAS_PRICE_UMEC));
  return f < MIN_FEE_UMEC ? MIN_FEE_UMEC : f;
}

export class NoAccountError extends Error {}

/**
 * Ask the chain what this exact message would do, without signing.
 * Throws ChainError with the contract's own reason when it would be refused.
 */
export async function simulateExecute(sender: string, contract: string, msg: unknown, funds: Coin[]): Promise<Simulation> {
  const acct = await lcd.account(sender);
  if (!acct) throw new NoAccountError("This address has no MEC on testnet yet, so the chain can't check the transaction.");
  const body = TxBody.encode(TxBody.fromPartial({ messages: [executeAny(sender, contract, msg, funds)], memo: "" })).finish();
  const authInfo = AuthInfo.encode(
    AuthInfo.fromPartial({
      signerInfos: [
        {
          // a never-used account has no public key yet; the chain simulates with a placeholder
          publicKey: acct.pub_key ? pubKeyAny(acct.pub_key) : undefined,
          modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } },
          sequence: BigInt(acct.sequence),
        },
      ],
      fee: { amount: [], gasLimit: 0n },
    }),
  ).finish();
  const raw = TxRaw.encode(TxRaw.fromPartial({ bodyBytes: body, authInfoBytes: authInfo, signatures: [new Uint8Array()] })).finish();
  const r = await lcd.simulate(toB64(raw));
  const gasLimit = Math.ceil(r.gasUsed * 1.4);
  return { gasUsed: r.gasUsed, gasLimit, feeUmec: feeFor(gasLimit), events: r.events };
}

/** For Keplr: build the sign doc, have the wallet sign it, broadcast through the LCD. */
export async function signAndBroadcastDirect(
  sender: string,
  pubKey: Uint8Array,
  contract: string,
  msg: unknown,
  funds: Coin[],
  memo: string,
  gasLimit: number,
  sign: (doc: SignDoc) => Promise<{ signed: SignDoc; signature: Uint8Array }>,
): Promise<string> {
  const acct = await lcd.account(sender);
  if (!acct) throw new NoAccountError("This address has no MEC on testnet yet. Get test MEC from ME's faucet first.");
  const bodyBytes = TxBody.encode(TxBody.fromPartial({ messages: [executeAny(sender, contract, msg, funds)], memo })).finish();
  const authInfoBytes = AuthInfo.encode(
    AuthInfo.fromPartial({
      signerInfos: [
        {
          publicKey: Any.fromPartial({ typeUrl: "/cosmos.crypto.secp256k1.PubKey", value: PubKey.encode(PubKey.fromPartial({ key: pubKey })).finish() }),
          modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } },
          sequence: BigInt(acct.sequence),
        },
      ],
      fee: { amount: [{ denom: DENOM, amount: feeFor(gasLimit).toString() }], gasLimit: BigInt(gasLimit) },
    }),
  ).finish();
  const doc = SignDoc.fromPartial({ bodyBytes, authInfoBytes, chainId: CHAIN_ID, accountNumber: BigInt(acct.account_number) });
  const { signed, signature } = await sign(doc);
  const raw = TxRaw.encode(TxRaw.fromPartial({ bodyBytes: signed.bodyBytes, authInfoBytes: signed.authInfoBytes, signatures: [signature] })).finish();
  const r = await lcd.broadcast(toB64(raw));
  if (r.code !== 0) throw new lcd.ChainError(r.raw_log, lcd.contractReason(r.raw_log));
  return r.txhash;
}

/** Wait for a transaction to land in a block (blocks are about 5 s apart). */
export async function waitForTx(hash: string, timeoutMs = 60_000): Promise<lcd.TxResponse | null> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const t = await lcd.txByHash(hash).catch(() => null);
    if (t) return t;
    await new Promise((r) => setTimeout(r, 2500));
  }
  return null;
}
