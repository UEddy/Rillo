// Read-only access to ME Hub through the public LCD (REST). Every agent reads the
// contract only this way, so the same code runs against the live testnet and the
// mock LCD in test/mock-lcd.mjs.
//
// Endpoints used (all standard Cosmos SDK 0.47 / wasmd 0.43 routes, plus ME's DID route):
//   /cosmwasm/wasm/v1/contract/{addr}/smart/{base64 query}   contract queries
//   /cosmos/base/tendermint/v1beta1/blocks/latest            chain time
//   /cosmos/base/tendermint/v1beta1/node_info                chain id
//   /cosmos/bank/v1beta1/balances/{addr}/by_denom?denom=     balances
//   /cosmos/tx/v1beta1/txs?events=..&limit=&page=&order_by=  tx search (SDK 0.47 takes
//                                                            limit/page, not pagination.*)
//   /cosmos/tx/v1beta1/txs/{hash}                            one tx
//   /metaearth/did/did?address=                              address -> ME ID (mirrors the
//                                                            contract's Did query; CLAUDE.md)

export const TESTNET = {
  chainId: "mechain_400-1",
  lcd: "https://beta-hub-1317.explorer-testnet.me",
  rpc: "https://beta-hub-26657.explorer-testnet.me",
  explorer: "https://www.explorer-testnet.me",
};

// Explorer link format used by ME's own apps (deploy/lib.mjs).
export const txLink = (hash, explorer = TESTNET.explorer) => `${explorer}/en-US/transactions/${hash}?netType=hub`;

const KYC = { KYC_LEVEL_NONE: 0, KYC_LEVEL_ONE: 1, KYC_LEVEL_TWO: 2, KYC_LEVEL_THREE: 3, KYC_LEVEL_FOUR: 4, KYC_LEVEL_FIVE: 5 };
const PAGE = 100; // the contract's MAX_PAGE (contract.rs)

export class Lcd {
  constructor(base = process.env.RILLO_LCD ?? TESTNET.lcd, fetchImpl = globalThis.fetch) {
    this.base = base.replace(/\/$/, "");
    this.fetch = fetchImpl;
  }

  async get(path, { tries = 6, wait = (ms) => new Promise((res) => setTimeout(res, ms)) } = {}) {
    let last;
    for (let attempt = 0; attempt < tries; attempt++) {
      const r = await this.fetch(this.base + path).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));
      const body = await r.text();
      if (r.ok) return JSON.parse(body);
      const err = new Error(`${path.split("?")[0]}: HTTP ${r.status} ${body.slice(0, 200)}`);
      err.status = r.status;
      err.body = body;
      // 4xx is an answer (not found, bad query), and so is a contract query error (wasmd
      // returns those as 500 "query wasm contract failed"). Retried: network errors, other 5xx,
      // 429, and a 403 from the gateway in front of ME's testnet LCD (an nginx HTML page, not an
      // LCD answer): on 2026-12-11 one such 403 lasted long enough to stop an agent repaying, and
      // its loans went late (demo/runs/<contract>.ai.md)
      const gateway = r.status === 429 || (r.status === 403 && /<html/i.test(body));
      if (!gateway && ((r.status >= 400 && r.status < 500) || /query wasm contract failed/i.test(body))) throw err;
      last = err;
      if (attempt < tries - 1) await wait(Math.min(500 * 2 ** attempt, 8000));
    }
    throw last;
  }

  async smart(contract, msg) {
    const q = Buffer.from(JSON.stringify(msg)).toString("base64");
    const { data } = await this.get(`/cosmwasm/wasm/v1/contract/${contract}/smart/${encodeURIComponent(q)}`);
    return data;
  }

  async chainId() {
    const r = await this.get("/cosmos/base/tendermint/v1beta1/node_info");
    return r.default_node_info?.network;
  }

  /** Chain time in whole seconds and the height it was read at. Agents act on chain time, never the local clock. */
  async now() {
    const r = await this.get("/cosmos/base/tendermint/v1beta1/blocks/latest");
    const h = r.block?.header ?? r.sdk_block?.header;
    return { t: Math.floor(new Date(h.time).getTime() / 1000), height: Number(h.height) };
  }

  async balance(address, denom) {
    const r = await this.get(`/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=${encodeURIComponent(denom)}`);
    return BigInt(r.balance?.amount ?? "0");
  }

  /** Address -> { did, active, level } or null when the address holds no ME ID.
   *  Like the contract (meid.rs parse_did_response), an ME ID counts only if the chain
   *  says it is bound to this same address: after ME re-binds an ME ID, the old address
   *  still resolves, but names the new one. */
  async meId(address) {
    try {
      const { info } = await this.get(`/metaearth/did/did?address=${address}`);
      if (info.address !== address) return null;
      return { did: info.did, active: info.status === "DID_STATUS_ACTIVE", level: KYC[info.kycLevel] ?? Number(info.kycLevel) };
    } catch (e) {
      if (e.status && /not found/i.test(e.body ?? "")) return null;
      throw e;
    }
  }

  /** Tx search by events, newest first. Each event is "type.key='value'". */
  async txs(events, { limit = 10, page = 1 } = {}) {
    const qs = events.map((e) => `events=${encodeURIComponent(e)}`).join("&");
    const r = await this.get(`/cosmos/tx/v1beta1/txs?${qs}&limit=${limit}&page=${page}&order_by=ORDER_BY_DESC`);
    return r.tx_responses ?? [];
  }

  /** One tx by hash, or null if the node doesn't know it (yet). */
  async tx(hash) {
    try {
      return (await this.get(`/cosmos/tx/v1beta1/txs/${hash}`)).tx_response ?? null;
    } catch (e) {
      if (e.status === 404 || (e.status === 400 && /not found/i.test(e.body ?? ""))) return null;
      throw e;
    }
  }
}

/** Typed contract queries (shapes: contracts/rillo-credit/src/msg.rs, app/src/contract/types.ts). */
export class Rillo {
  constructor(lcd, contract) {
    this.lcd = lcd;
    this.contract = contract;
  }
  q(msg) {
    return this.lcd.smart(this.contract, msg);
  }
  config() {
    return this.q({ config: {} });
  }
  pool() {
    return this.q({ pool: {} });
  }
  credit(did) {
    return this.q({ credit: { did } });
  }
  loan(id) {
    return this.q({ loan: { id: Number(id) } });
  }
  vault(did) {
    return this.q({ vault: { did } }).then((v) => BigInt(v));
  }
  agentLine(agent) {
    return this.q({ agent_line: { agent } }).catch((e) => {
      if (e.status && /not found/i.test(e.body ?? "")) return null;
      throw e;
    });
  }
  /** Pending line offers made to this agent, waiting for it to accept or reject. */
  async agentLineOffers(agent) {
    return (await this.q({ agent_line_offers: { agent } })).offers;
  }
  /** One offer, by the offering owner's ME ID; null if there is none. It may have lapsed: see accept_by. */
  async agentLineOffer(did, agent) {
    return this.q({ agent_line_offer: { did, agent } });
  }
  async agentLinesByDid(did) {
    return (await this.q({ agent_lines_by_did: { did } })).lines;
  }
  /** Every loan the contract holds, in id order (pages of 100). */
  async allLoans() {
    const out = [];
    let after = null;
    for (;;) {
      const { loans } = await this.q({ loans: { start_after: after, limit: PAGE } });
      out.push(...loans);
      if (loans.length < PAGE) return out;
      after = loans[loans.length - 1].id;
    }
  }
  async loansByDid(did) {
    const out = [];
    let after = null;
    for (;;) {
      const { loans } = await this.q({ loans_by_did: { did, start_after: after, limit: PAGE } });
      out.push(...loans);
      if (loans.length < PAGE) return out;
      after = loans[loans.length - 1].id;
    }
  }
}
