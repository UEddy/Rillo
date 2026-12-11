#!/usr/bin/env node
// Contract 0.4.1 on chain, and a live agent line anyone can look at with no key.
//
//   node demo/agentline.mjs <rillo contract> <agent address>
//
// 0.4.0 refused an owner's own wallet as its agent only once that wallet had linked itself to Rillo.
// 0.4.1 also refuses the sub-account ME lists for the owner's ME ID before it links (judge 7). This run
// shows it on mechain_400-1, then opens a small line to the demo agent and leaves it open:
//   1. the EVM sub-account unlinks itself (signed as eth_secp256k1);
//   2. the main account offers that unlinked EVM wallet an agent line: refused, "an agent cannot be its owner";
//   3. the EVM wallet links itself again;
//   4. the main account offers the demo agent a 0.1 MEC line, no expiry;
//   5. the agent accepts it with its own key;
//   6. the MCP server's read tools (the same code as `--watch`) report the live line.
// Writes demo/runs/<rillo>.agentline.{json,md}. Keys at hidden prompts: the borrower (main account; its
// EVM key is the same key) and the agent. Testnet only.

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
  promptHidden,
  refuseEnvKeys,
  estimateFee,
  feeFor,
  executeMsg,
  mec,
  PREFIX,
} from "../deploy/lib.mjs";
import { keyFromMnemonic, signAndBroadcastEth, simulateEth, executeEth } from "../deploy/ethsign.mjs";
import { Lcd } from "../agents/lib/lcd.mjs";
import { createRilloServer } from "../agents/mcp/server.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const [RILLO, AGENT] = process.argv.slice(2);
if (!/^me1[0-9a-z]{58}$/.test(RILLO ?? "") || !/^me1[0-9a-z]{38}$/.test(AGENT ?? "")) {
  console.error("usage: node demo/agentline.mjs <rillo contract> <agent address>");
  process.exit(2);
}
refuseEnvKeys();
const CAP = 10_000_000n; // 0.1 MEC

const out = [];
const line = (s = "") => {
  out.push(s);
  console.log(s);
};
const steps = [];
const record = (id, title, r, result) => {
  steps.push({ id, title, hash: r.hash, height: r.height, refused: !!r.refused, signer: r.signer, result });
  line(`${steps.length}. ${title}: ${result}\n   ${txLink(r.hash)}`);
};
const smart = async (msg) => (await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/smart/${encodeURIComponent(Buffer.from(JSON.stringify(msg)).toString("base64"))}`)).data;
const attrs = (r) => Object.fromEntries((r.events ?? []).filter((e) => e.type === "wasm").flatMap((e) => e.attributes.map((x) => [x.key, x.value])));
const said = (rawLog) => (rawLog ?? "").match(/message index: \d+: (.*): execute wasm contract failed/)?.[1] ?? rawLog;

const node = await lcd("/cosmos/base/tendermint/v1beta1/node_info");
if (node.default_node_info.network !== CHAIN_ID) throw new Error(`node is on ${node.default_node_info.network}, not ${CHAIN_ID}`);
const cw2 = JSON.parse(Buffer.from((await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/raw/${Buffer.from("contract_info").toString("base64")}`)).data, "base64"));
const info = await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}`);
if (cw2.version < "0.4.1") throw new Error(`Rillo runs ${cw2.version}; this run needs 0.4.1 or later`);
line(`Rillo ${RILLO} (code ${info.contract_info.code_id}, ${cw2.version}) on ${CHAIN_ID}`);

const phrase = (await promptHidden("Borrower (the ME ID's main account) seed phrase (input hidden): ")).trim().split(/\s+/).join(" ");
const mainWallet = await DirectSecp256k1HdWallet.fromMnemonic(phrase, { prefix: PREFIX });
const [{ address: MAIN }] = await mainWallet.getAccounts();
const key = await keyFromMnemonic(phrase);
const SUB = key.ethAddress;
const aPhrase = (await promptHidden("Agent (accepts the line with its own key) seed phrase (input hidden): ")).trim().split(/\s+/).join(" ");
const agentWallet = await DirectSecp256k1HdWallet.fromMnemonic(aPhrase, { prefix: PREFIX });
const [{ address: agentAddr }] = await agentWallet.getAccounts();
if (agentAddr !== AGENT) throw new Error("the agent phrase doesn't give the agent address given");
const price = GasPrice.fromString("0.02umec");
const main = await SigningCosmWasmClient.connectWithSigner(RPC, mainWallet, { gasPrice: price });
const agent = await SigningCosmWasmClient.connectWithSigner(RPC, agentWallet, { gasPrice: price });
const did = (await lcd(`/metaearth/did/did?address=${MAIN}`)).info;
if (did.address !== MAIN || did.sub_account !== SUB) throw new Error("ME must list this key's EVM address as the main account's sub-account");
line(`Main ${MAIN}, ME ID ${did.did}; EVM sub-account ${SUB}; agent ${AGENT}\n`);

async function viaSub(msg, id, expect) {
  const m = executeEth(SUB, RILLO, msg, []);
  if (expect) throw new Error("not used");
  const r = await signAndBroadcastEth(key, [m], `rillo link: ${id}`);
  if (r.code !== 0) throw new Error(`${id} failed: ${r.rawLog}`);
  return { hash: r.transactionHash, height: r.height, attrs: attrs(r), signer: "EVM sub-account (eth_secp256k1)" };
}
async function via(client, sender, msg, memo, expect) {
  const m = executeMsg(sender, RILLO, msg, []);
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
  const r = await client.signAndBroadcast(sender, [m], fee, memo);
  const signer = sender === MAIN ? "main (secp256k1)" : "agent (secp256k1)";
  if (expect) {
    if (r.code === 0) throw new Error(`${memo} was expected to be refused but succeeded`);
    return { hash: r.transactionHash, height: r.height, refused: true, said: said(r.rawLog), signer };
  }
  if (r.code !== 0) throw new Error(`${memo} failed: ${r.rawLog}`);
  return { hash: r.transactionHash, height: r.height, attrs: attrs(r), signer };
}

// 1-3: the 0.4.1 rule, shown with the wallet unlinked
if (await smart({ linked_wallet: { address: SUB } })) {
  const r = await viaSub({ unlink_wallet: {} }, "unlink");
  record("unlink", "The EVM sub-account unlinks itself from Rillo", r, "unlinked; ME still lists it as the ME ID's sub-account");
}
{
  const r = await via(main, MAIN, { open_agent_line: { agent: SUB, cap: String(CAP), expires_at: null } }, "rillo link: self_agent", "an agent cannot be its owner");
  record("self_agent", "The main account offers its own unlinked EVM wallet an agent line", r, `refused: ${r.said}`);
}
{
  const r = await viaSub({ link_wallet: { main: MAIN } }, "link");
  record("relink", "The EVM sub-account links itself again", r, `linked to ${r.attrs.main}, ME ID ${r.attrs.did}`);
}

// 4-5: a live line for the demo agent
const before = await smart({ agent_line: { agent: AGENT } }).catch(() => null);
if (before && !before.revoked) throw new Error("the agent already has a live line; nothing to do");
{
  const r = await via(main, MAIN, { open_agent_line: { agent: AGENT, cap: String(CAP), expires_at: null } }, "rillo line: offer");
  record("offer", "The main account offers the demo agent a line", r, `cap ${mec(CAP)}, no expiry; the agent must accept before ${new Date(Number(r.attrs.accept_by) * 1000).toISOString()}`);
}
{
  const r = await via(agent, AGENT, { accept_agent_line: { did: did.did } }, "rillo line: accept");
  record("accept", "The agent accepts with its own key", r, `line live: cap ${mec(BigInt(r.attrs.cap))} on ME ID ${r.attrs.did}`);
}

// 6: what the keyless MCP server says now
const { tools } = createRilloServer({ lcd: new Lcd(), contract: RILLO, sender: null, agent: AGENT, log: { info() {}, warn() {}, error() {} }, readOnly: true });
const status = (await tools.rillo_line_status({})).content[0].text;
line(`\nThe MCP server's rillo_line_status, read-only (no key):\n${status}`);

mkdirSync(`${HERE}runs`, { recursive: true });
const finished = new Date().toISOString();
writeFileSync(`${HERE}runs/${RILLO}.agentline.json`, JSON.stringify({ contract: RILLO, chain: CHAIN_ID, finished, main: MAIN, sub: SUB, agent: AGENT, did: did.did, cap: String(CAP), steps, mcp_status: status }, null, 2) + "\n");
writeFileSync(
  `${HERE}runs/${RILLO}.agentline.md`,
  [
    "# 0.4.1 on chain, and a live agent line (mechain_400-1)",
    "",
    `Rillo: [${RILLO}](${accountLink(RILLO)}), code ${info.contract_info.code_id} (${cw2.version})`,
    `Main account: [${MAIN}](${accountLink(MAIN)}), ME ID ${did.did}; EVM sub-account [${SUB}](${accountLink(SUB)})`,
    `Agent: [${AGENT}](${accountLink(AGENT)})`,
    `Finished: ${finished}`,
    "",
    "Run by `node demo/agentline.mjs`. 0.4.0 refused an owner's own wallet as its agent only once the wallet had",
    "linked itself; 0.4.1 also refuses the sub-account ME lists for the ME ID before it links (SECURITY.md, 0.4.1).",
    "Then the demo agent gets a small line and keeps it, so anyone can read it with the keyless MCP server",
    "(`node agents/mcp/server.mjs --watch " + AGENT + " --contract " + RILLO + "`).",
    "",
    "| # | Step | Signed by | Result | Tx |",
    "|---|------|-----------|--------|----|",
    ...steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.signer} | ${s.result.replace(/\|/g, "/")} | [${s.hash.slice(0, 10)}...](${txLink(s.hash)}) |`),
    "",
    "What the MCP server's `rillo_line_status` said right after, with no key loaded:",
    "",
    "```",
    status,
    "```",
    "",
  ].join("\n"),
);
line(`\nrecord: demo/runs/${RILLO}.agentline.md`);
process.exit(0);
