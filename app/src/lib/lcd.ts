// Direct reads from the public testnet LCD. It sends Access-Control-Allow-Origin: *
// for GET and for POST with Content-Type (checked on /simulate), so the browser
// talks to the chain with no backend in between.

import { LCD } from "../config";

export class ChainError extends Error {
  constructor(
    message: string,
    /** The contract's own reason, when the chain reports one. */
    public readonly reason?: string,
    public readonly status?: number,
  ) {
    super(message);
  }
}

/**
 * wasmd wraps contract errors like
 * "failed to execute message; message index: 0: credit is frozen for this ME ID ...: execute wasm contract failed".
 * Pull out the contract's sentence.
 */
export function contractReason(raw: string): string | undefined {
  let m = raw.match(/message index: \d+: (.+?): execute wasm contract failed/);
  if (m) return m[1];
  m = raw.match(/Generic error: (.+?)(?:: query wasm contract failed|$)/);
  if (m) return m[1];
  m = raw.match(/codespace did code 111: (DID not found)/);
  if (m) return m[1];
  return undefined;
}

async function req<T>(path: string, init?: RequestInit, timeoutMs = 12_000): Promise<T> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(LCD + path, { ...init, signal: ctl.signal });
  } catch (e) {
    throw new ChainError(
      ctl.signal.aborted
        ? "The testnet node took too long to answer. Check your connection and try again."
        : "Couldn't reach the testnet node. Check your connection and try again.",
    );
  } finally {
    clearTimeout(t);
  }
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ChainError(`The testnet node sent an unreadable answer (HTTP ${res.status}).`, undefined, res.status);
  }
  if (!res.ok) {
    const msg = (body as { message?: string })?.message ?? `HTTP ${res.status}`;
    throw new ChainError(msg, contractReason(msg), res.status);
  }
  return body as T;
}

/** A read failure in the user's words, plus what to do. */
export function friendly(e: Error): { what: string; fix: string; kind: "config" | "network" | "contract" | "other" } {
  const m = e.message;
  if (/unknown variant|Error parsing into type/.test(m))
    return {
      kind: "config",
      what: "Rillo can't read its contract right now. This is a problem on our side, not with your address.",
      fix: "For whoever runs this page: the configured address holds a contract that isn't Rillo. Check DEPLOYED_CONTRACT in app/src/config.ts.",
    };
  if (/contract: not found|no such contract|not found: invalid request/i.test(m))
    return {
      kind: "config",
      what: "Rillo can't find its contract on testnet right now. This is a problem on our side, not with your address.",
      fix: "For whoever runs this page: nothing is deployed at the configured address. Check DEPLOYED_CONTRACT in app/src/config.ts.",
    };
  if (/took too long|Couldn't reach/.test(m))
    return { kind: "network", what: m, fix: "Check your connection, then try again. The testnet node can be slow for a minute." };
  const reason = e instanceof ChainError ? e.reason : undefined;
  if (reason) return { kind: "contract", what: `The contract says: “${reason}”.`, fix: "" };
  return { kind: "other", what: "The testnet node returned an error.", fix: "Try again in a minute." };
}

const b64 = (s: string) => btoa(unescape(encodeURIComponent(s)));

export async function smart<T>(contract: string, msg: unknown): Promise<T> {
  const r = await req<{ data: T }>(`/cosmwasm/wasm/v1/contract/${contract}/smart/${b64(JSON.stringify(msg))}`);
  return r.data;
}

export interface DidInfo {
  did: string;
  address: string;
  status: string;
  kycLevel: string;
}
const KYC: Record<string, number> = {
  KYC_LEVEL_NONE: 0,
  KYC_LEVEL_ONE: 1,
  KYC_LEVEL_TWO: 2,
  KYC_LEVEL_THREE: 3,
  KYC_LEVEL_FOUR: 4,
  KYC_LEVEL_FIVE: 5,
};
export interface MeId {
  did: string;
  active: boolean;
  level: number;
}
/** The same lookup the contract makes (/metaearth.did.Query/Did). null = no ME ID. */
export async function meId(address: string): Promise<MeId | null> {
  try {
    const { info } = await req<{ info: DidInfo }>(`/metaearth/did/did?address=${address}`);
    // The ME ID counts only if ME says it is bound to this same address, as in the
    // contract (meid.rs): after ME re-binds an ME ID, the old address still resolves.
    if (info.address !== address) return null;
    return { did: info.did, active: info.status === "DID_STATUS_ACTIVE", level: KYC[info.kycLevel] ?? Number(info.kycLevel) };
  } catch (e) {
    if (e instanceof ChainError && /DID not found/i.test(e.message)) return null;
    throw e;
  }
}

export async function balance(address: string, denom: string): Promise<bigint> {
  const r = await req<{ balance?: { amount: string } }>(`/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=${denom}`);
  return BigInt(r.balance?.amount ?? "0");
}

export interface BaseAccount {
  address: string;
  account_number: string;
  sequence: string;
  pub_key?: { "@type": string; key: string } | null;
}
/** null when the address has never received funds (no account on chain yet). */
export async function account(address: string): Promise<BaseAccount | null> {
  try {
    const r = await req<{ account: BaseAccount & { base_account?: BaseAccount } }>(`/cosmos/auth/v1beta1/accounts/${address}`);
    return r.account.base_account ?? r.account;
  } catch (e) {
    if (e instanceof ChainError && (e.status === 404 || /not found/i.test(e.message))) return null;
    throw e;
  }
}

export interface Block {
  height: number;
  timeMs: number;
}
export async function latestBlock(): Promise<Block> {
  const r = await req<{ block: { header: { height: string; time: string } } }>(`/cosmos/base/tendermint/v1beta1/blocks/latest`);
  return { height: Number(r.block.header.height), timeMs: Date.parse(r.block.header.time) };
}

export interface TxEvent {
  type: string;
  attributes: { key: string; value: string }[];
}
export interface TxResponse {
  height: string;
  txhash: string;
  code: number;
  raw_log: string;
  gas_used: string;
  gas_wanted: string;
  timestamp: string;
  events: TxEvent[];
  tx: {
    body: { memo: string; messages: { "@type": string; sender?: string; msg?: unknown }[] };
    /** fee.granter: set when someone else's x/feegrant allowance paid the gas */
    auth_info?: { fee?: { granter?: string; amount?: { denom: string; amount: string }[] } };
  };
}

/** The latest transactions `sender` signed, newest first (bank sends and fee grants are not contract calls). */
export async function senderTxs(sender: string, limit = 50): Promise<TxResponse[]> {
  const q = encodeURIComponent(`message.sender='${sender}'`);
  const r = await req<{ tx_responses: TxResponse[] }>(
    `/cosmos/tx/v1beta1/txs?events=${q}&order_by=ORDER_BY_DESC&pagination.limit=${limit}`,
    undefined,
    20_000,
  );
  return r.tx_responses ?? [];
}

/** Transactions that executed `contract`, oldest first. */
export async function contractTxs(contract: string, limit = 100): Promise<TxResponse[]> {
  const q = encodeURIComponent(`execute._contract_address='${contract}'`);
  const r = await req<{ tx_responses: TxResponse[] }>(
    `/cosmos/tx/v1beta1/txs?events=${q}&order_by=ORDER_BY_ASC&pagination.limit=${limit}`,
    undefined,
    20_000,
  );
  return r.tx_responses ?? [];
}

/**
 * ME fixed deposits `account` made with MsgDoFixedDepositForSctPrompt, the kind a contract can
 * read on med v2.0.20 (me-hub d5d0e10c x/wstaking: event fixed_deposit_for_sct_prompt, attribute account).
 */
export async function sctDepositTxs(account: string): Promise<TxResponse[]> {
  const q = encodeURIComponent(`fixed_deposit_for_sct_prompt.account='${account}'`);
  const r = await req<{ tx_responses: TxResponse[] }>(`/cosmos/tx/v1beta1/txs?events=${q}&pagination.limit=20`, undefined, 20_000);
  return r.tx_responses ?? [];
}

/** The address that instantiated `contract` (from its contract info). */
export async function contractCreator(contract: string): Promise<string> {
  const r = await req<{ contract_info: { creator: string } }>(`/cosmwasm/wasm/v1/contract/${contract}`);
  return r.contract_info.creator;
}

/**
 * Every transaction that paid a fee to contracts made by `creator`, refused ones included, oldest first.
 * A refused execute emits no wasm events, so `execute._contract_address` misses it. ME Hub's fee
 * split (me-hub app/ante/fee_deduct.go) emits `fee_to_receivers.contract_creator` in the ante
 * handler for every single-message wasm execute, and ante events survive a failed message.
 */
export async function creatorTxs(creator: string, limit = 200): Promise<TxResponse[]> {
  const q = encodeURIComponent(`fee_to_receivers.contract_creator='${creator}'`);
  const r = await req<{ tx_responses: TxResponse[] }>(
    `/cosmos/tx/v1beta1/txs?events=${q}&order_by=ORDER_BY_ASC&pagination.limit=${limit}`,
    undefined,
    20_000,
  );
  return r.tx_responses ?? [];
}

/**
 * Event filters that AND a `wasm.` attribute must name the contract through the same `wasm`
 * event: on ME Hub testnet `execute._contract_address` AND `wasm.<key>` returns nothing, while
 * `wasm._contract_address` AND `wasm.<key>` finds the transactions (checked 2026-12-10).
 */
/** Successful repayments for one ME ID on `contract`, newest first (for "why did my tier move"). */
export async function repaymentsFor(contract: string, did: string, limit = 10): Promise<TxResponse[]> {
  // The testnet node rejects `EXISTS` in event queries ("should be of the format
  // {eventType}.{eventAttribute}={value}"), so filter by ME ID and keep the
  // transactions that carry a promotion attribute.
  const ev = [`wasm._contract_address='${contract}'`, `wasm.did='${did}'`]
    .map((e) => `events=${encodeURIComponent(e)}`)
    .join("&");
  const r = await req<{ tx_responses: TxResponse[] }>(
    `/cosmos/tx/v1beta1/txs?${ev}&order_by=ORDER_BY_DESC&pagination.limit=${limit}`,
    undefined,
    20_000,
  );
  return (r.tx_responses ?? []).filter((t) => t.code === 0 && wasmAttr(t.events, "promotion") !== undefined);
}

/** Successful transactions on `contract` whose wasm event has this `action`, oldest first. */
export async function actionTxs(contract: string, action: string, limit = 50): Promise<TxResponse[]> {
  const ev = [`wasm._contract_address='${contract}'`, `wasm.action='${action}'`]
    .map((e) => `events=${encodeURIComponent(e)}`)
    .join("&");
  const r = await req<{ tx_responses: TxResponse[] }>(`/cosmos/tx/v1beta1/txs?${ev}&order_by=ORDER_BY_ASC&pagination.limit=${limit}`, undefined, 20_000);
  return (r.tx_responses ?? []).filter((t) => t.code === 0);
}

/** Every deposit and withdrawal by one lender on `contract`. */
export async function lenderTxs(contract: string, lender: string): Promise<TxResponse[]> {
  const ev = [`wasm._contract_address='${contract}'`, `wasm.lender='${lender}'`]
    .map((e) => `events=${encodeURIComponent(e)}`)
    .join("&");
  const r = await req<{ tx_responses: TxResponse[] }>(`/cosmos/tx/v1beta1/txs?${ev}&pagination.limit=100`, undefined, 20_000);
  return r.tx_responses ?? [];
}

export async function txByHash(hash: string): Promise<TxResponse | null> {
  try {
    const r = await req<{ tx_response: TxResponse }>(`/cosmos/tx/v1beta1/txs/${hash}`);
    return r.tx_response;
  } catch (e) {
    if (e instanceof ChainError && (e.status === 404 || /not found/i.test(e.message))) return null;
    throw e;
  }
}

export interface SimulateResult {
  gasUsed: number;
  events: TxEvent[];
}
export async function simulate(txBytesBase64: string): Promise<SimulateResult> {
  const r = await req<{ gas_info: { gas_used: string }; result: { events: TxEvent[] } }>(
    `/cosmos/tx/v1beta1/simulate`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tx_bytes: txBytesBase64 }) },
    20_000,
  );
  return { gasUsed: Number(r.gas_info.gas_used), events: r.result?.events ?? [] };
}

export async function broadcast(txBytesBase64: string): Promise<{ txhash: string; code: number; raw_log: string }> {
  const r = await req<{ tx_response: { txhash: string; code: number; raw_log: string } }>(
    `/cosmos/tx/v1beta1/txs`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tx_bytes: txBytesBase64, mode: "BROADCAST_MODE_SYNC" }) },
    20_000,
  );
  return r.tx_response;
}

export const wasmAttr = (events: TxEvent[], key: string): string | undefined => {
  for (const e of events) if (e.type === "wasm") for (const a of e.attributes) if (a.key === key) return a.value;
  return undefined;
};
