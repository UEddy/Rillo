// Signing as an ME ID's EVM sub-account (eth_secp256k1), from Node, with CosmJS pieces.
//
// ME lets an ME ID's main account bind one EVM wallet as its sub-account
// (x/kyc MsgCreateSubAccount, me-hub x/kyc/keeper/msg_server_sub_account.go):
//   - the main account must be a plain secp256k1 key;
//   - the sub-account is the Ethereum-style address of that same key: keccak256 of the
//     uncompressed public key, last 20 bytes, in bech32 `me` (ethermint ethsecp256k1);
//   - the pubkey is sent as Any-JSON: {"@type":"/ethermint.crypto.v1.ethsecp256k1.PubKey","key":<base64>}.
// The sub-account signs Cosmos txs like any account, but its signature is over keccak256 of the
// sign bytes (ethermint crypto/ethsecp256k1), and its pubkey type is the ethermint one, which
// CosmJS doesn't know. So this builds and signs the tx itself (SIGN_MODE_DIRECT), and reads
// account numbers from the LCD (CosmJS can't decode the account either).
//
// Testnet only, like every key here.

import { Secp256k1, Keccak256, Bip39, EnglishMnemonic, Slip10, Slip10Curve, stringToPath } from "@cosmjs/crypto";
import { toBech32, toBase64, toUtf8 } from "@cosmjs/encoding";
import { Registry, makeAuthInfoBytes, makeSignDoc, makeSignBytes } from "@cosmjs/proto-signing";
import { StargateClient, defaultRegistryTypes } from "@cosmjs/stargate";
import { TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx.js";
import { Any } from "cosmjs-types/google/protobuf/any.js";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx.js";
import { BinaryWriter } from "cosmjs-types/binary.js";
import { CHAIN_ID, LCD, RPC, PREFIX, MIN_FEE_UMEC } from "./lib.mjs";

export const ETH_PUBKEY_TYPE = "/ethermint.crypto.v1.ethsecp256k1.PubKey";
export const CREATE_SUB_ACCOUNT_TYPE = "/metaearth.kyc.MsgCreateSubAccount";

// me-hub proto/metaearth/kyc/tx.proto:92-96
export const MsgCreateSubAccount = {
  encode(m, w = BinaryWriter.create()) {
    w.uint32(10).string(m.creator);
    w.uint32(18).string(m.subAccount);
    w.uint32(26).string(m.subAccountPubkey);
    return w;
  },
  decode() {
    throw new Error("MsgCreateSubAccount: decode not needed");
  },
  fromPartial: (o) => o,
};

export const registry = () => {
  const r = new Registry(defaultRegistryTypes);
  r.register("/cosmwasm.wasm.v1.MsgExecuteContract", MsgExecuteContract);
  r.register(CREATE_SUB_ACCOUNT_TYPE, MsgCreateSubAccount);
  return r;
};

/** The ME (bech32 `me`) address of an eth_secp256k1 key, from its uncompressed (65-byte) pubkey. */
export function ethAddress(uncompressedPubkey) {
  if (uncompressedPubkey.length !== 65) throw new Error("need the 65-byte uncompressed public key");
  return toBech32(PREFIX, new Keccak256(uncompressedPubkey.slice(1)).digest().slice(-20));
}

/** The key behind a seed phrase (m/44'/118'/0'/0/0, as the main account), with both addresses. */
export async function keyFromMnemonic(mnemonic) {
  const seed = await Bip39.mnemonicToSeed(new EnglishMnemonic(mnemonic));
  const { privkey } = Slip10.derivePath(Slip10Curve.Secp256k1, seed, stringToPath("m/44'/118'/0'/0/0"));
  const kp = await Secp256k1.makeKeypair(privkey);
  const compressed = Secp256k1.compressPubkey(kp.pubkey);
  return { privkey, compressed, ethAddress: ethAddress(kp.pubkey) };
}

/** The `sub_account_pubkey` string MsgCreateSubAccount takes. */
export const subAccountPubkeyJson = (compressed) => JSON.stringify({ "@type": ETH_PUBKEY_TYPE, key: toBase64(compressed) });

/** The 64-byte r||s signature ethermint checks: secp256k1 over keccak256(signBytes). */
export async function ethSign(signBytes, privkey) {
  const sig = await Secp256k1.createSignature(new Keccak256(signBytes).digest(), privkey);
  return new Uint8Array([...sig.r(32), ...sig.s(32)]);
}

async function account(address) {
  const r = await fetch(`${LCD}/cosmos/auth/v1beta1/accounts/${address}`);
  const j = await r.json();
  if (!r.ok) throw new Error(`account ${address}: ${j.message ?? r.status}`);
  const a = j.account.base_account ?? j.account;
  return { accountNumber: Number(a.account_number), sequence: Number(a.sequence) };
}

function buildTx(reg, key, msgs, memo, { sequence, accountNumber }, gas, granter, sigs) {
  const bodyBytes = reg.encode({ typeUrl: "/cosmos.tx.v1beta1.TxBody", value: { messages: msgs, memo } });
  // ethermint's PubKey { bytes key = 1 } holding the 33-byte compressed key
  const pubkey = Any.fromPartial({ typeUrl: ETH_PUBKEY_TYPE, value: Uint8Array.from([10, 33, ...key.compressed]) });
  const fee = BigInt(Math.ceil(gas * 0.02));
  const amount = [{ denom: "umec", amount: String(fee > MIN_FEE_UMEC ? fee : MIN_FEE_UMEC) }];
  const authInfoBytes = makeAuthInfoBytes([{ pubkey, sequence }], amount, gas, granter, undefined);
  const signDoc = makeSignDoc(bodyBytes, authInfoBytes, CHAIN_ID, accountNumber);
  return { bodyBytes, authInfoBytes, signBytes: makeSignBytes(signDoc), sigs };
}

/** Gas the chain reports for these messages from the sub-account (no signature needed to simulate). */
export async function simulateEth(key, msgs, memo = "", granter) {
  const reg = registry();
  const acct = await account(key.ethAddress);
  const t = buildTx(reg, key, msgs, memo, acct, 1_000_000, granter);
  const raw = TxRaw.encode(TxRaw.fromPartial({ bodyBytes: t.bodyBytes, authInfoBytes: t.authInfoBytes, signatures: [new Uint8Array(64)] })).finish();
  const r = await fetch(`${LCD}/cosmos/tx/v1beta1/simulate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tx_bytes: toBase64(raw) }),
  });
  const j = await r.json();
  if (!r.ok) {
    const e = new Error(j.message ?? `simulate failed (${r.status})`);
    e.simulation = true;
    throw e;
  }
  return Number(j.gas_info.gas_used);
}

/**
 * Sign as the sub-account and broadcast. `gas` fixed, or simulated x1.4 when omitted.
 * Returns CosmJS's DeliverTxResponse (code, transactionHash, rawLog, events).
 */
export async function signAndBroadcastEth(key, msgs, memo = "", { gas, granter } = {}) {
  const reg = registry();
  const limit = gas ?? Math.ceil((await simulateEth(key, msgs, memo, granter)) * 1.4);
  const acct = await account(key.ethAddress);
  const t = buildTx(reg, key, msgs, memo, acct, limit, granter);
  const signature = await ethSign(t.signBytes, key.privkey);
  const raw = TxRaw.encode(TxRaw.fromPartial({ bodyBytes: t.bodyBytes, authInfoBytes: t.authInfoBytes, signatures: [signature] })).finish();
  const client = await StargateClient.connect(RPC);
  return client.broadcastTx(raw);
}

export const executeEth = (sender, contract, msg, funds = []) => ({
  typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
  value: MsgExecuteContract.fromPartial({ sender, contract, msg: toUtf8(JSON.stringify(msg)), funds }),
});
