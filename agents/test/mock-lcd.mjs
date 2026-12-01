// A mock LCD over HTTP: the same routes lib/lcd.mjs calls on the live testnet,
// answered from a MockChain, with the response envelopes the real LCD uses
// ({ data } for smart queries, tx_responses for search, wasmd's 500 for a
// failed contract query, 400 for an unknown ME ID).

import { createServer } from "node:http";

const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

export async function startMockLcd(chain, { chainId = "mechain_400-1" } = {}) {
  const server = createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    const p = u.pathname;
    try {
      let m;
      if ((m = p.match(/^\/cosmwasm\/wasm\/v1\/contract\/([^/]+)\/smart\/(.+)$/))) {
        if (m[1] !== chain.contract) return json(res, 500, { code: 2, message: `no such contract: ${m[1]}: query wasm contract failed`, details: [] });
        const q = JSON.parse(Buffer.from(decodeURIComponent(m[2]), "base64").toString("utf8"));
        try {
          return json(res, 200, { data: chain.query(q) });
        } catch (e) {
          return json(res, 500, { code: 2, message: e.message, details: [] });
        }
      }
      if (p === "/cosmos/base/tendermint/v1beta1/node_info") return json(res, 200, { default_node_info: { network: chainId } });
      if (p === "/cosmos/base/tendermint/v1beta1/blocks/latest") return json(res, 200, { block: { header: { height: String(chain.height), time: new Date(chain.time * 1000).toISOString() } } });
      if ((m = p.match(/^\/cosmos\/bank\/v1beta1\/balances\/([^/]+)\/by_denom$/))) {
        return json(res, 200, { balance: { denom: u.searchParams.get("denom"), amount: String(chain.balances.get(m[1]) ?? 0n) } });
      }
      if (p === "/metaearth/did/did") {
        const id = chain.meIds.get(u.searchParams.get("address"));
        if (!id) return json(res, 400, { code: 3, message: "DID not found", details: [] });
        return json(res, 200, { info: { did: id.did, address: id.boundTo ?? u.searchParams.get("address"), status: id.active ? "DID_STATUS_ACTIVE" : "DID_STATUS_DISABLE", kycLevel: ["KYC_LEVEL_NONE", "KYC_LEVEL_ONE", "KYC_LEVEL_TWO", "KYC_LEVEL_THREE"][id.level] } });
      }
      if (p === "/cosmos/tx/v1beta1/txs") {
        const want = u.searchParams.getAll("events").map((e) => {
          const [, type, key, value] = e.match(/^([^.]+)\.([^=]+)='(.*)'$/);
          return { type, key, value };
        });
        const limit = Number(u.searchParams.get("limit") ?? 10);
        const hits = chain.txs
          .filter((t) => t.code === 0 && want.every((w) => t.events.some((e) => e.type === w.type && e.attributes.some((a) => a.key === w.key && a.value === w.value))))
          .reverse()
          .slice(0, limit);
        return json(res, 200, { txs: [], tx_responses: hits, total: String(hits.length) });
      }
      if ((m = p.match(/^\/cosmos\/tx\/v1beta1\/txs\/([0-9A-Z]+)$/))) {
        const t = chain.txs.find((x) => x.txhash === m[1]);
        if (!t) return json(res, 404, { code: 5, message: `tx not found: ${m[1]}`, details: [] });
        return json(res, 200, { tx_response: t });
      }
      return json(res, 501, { code: 12, message: `mock LCD: ${p} not modelled`, details: [] });
    } catch (e) {
      return json(res, 500, { code: 2, message: String(e?.message ?? e), details: [] });
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, close: () => new Promise((r) => server.close(r)) };
}
