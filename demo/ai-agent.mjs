#!/usr/bin/env node
// An AI model drives the demo agent's live Rillo line through the Rillo MCP server, and the
// underwriting agent answers with a reason the model words and the validator checks.
//
//   RILLO_MODEL_PROVIDER=gemini RILLO_MODEL=<model id> RILLO_MODEL_API_KEY=<key> \
//     node demo/ai-agent.mjs <rillo contract> <agent address>
//
// Up to here every MCP call in the run records was scripted (demo/run.mjs says so). Here a language
// model reads the MCP server's tool list and decides every call itself; the script only hands it a task
// and passes its tool calls to the server over the MCP protocol, unchanged. The server's own checks
// (line room, owner's credit, simulation first) apply to the model exactly as to any client.
//   A. Task 1 to the model: two purchases for its owner, 0.03 MEC then 0.05 MEC, each borrowed on the
//      line. Nothing is bought on chain: the loans are what is tested.
//   B. The underwriting agent (hard rules decide) sees the line at 80% with borrowing rising and lowers
//      the owner's limit; the same model writes the one-line reason, which the validator checks before
//      it goes on chain with SetCap.
//   C. Task 2 to the model: repay everything it owes on the line.
//   D. After one quiet loan term the underwriter clears its own cap, again with a checked reason.
// --open: an open task instead of A and C's fixed amounts. The model gets a shopping list with prices and
//   priorities and must decide what to borrow for, from what its line and its connection's spend cap leave
//   (the needed items together don't fit), then repay. Writes demo/runs/<rillo>.ai-open.{json,md}.
// Writes demo/runs/<rillo>.ai.{json,md} with the whole conversation: the model's words, each tool call
// with its arguments, and each tool result. Keys at hidden prompts: the agent and the underwriter.
// The model key is read from RILLO_MODEL_API_KEY (agents/README.md) and redacted from every log.
// Testnet only.

import { writeFileSync, mkdirSync } from "node:fs";
import { CHAIN_ID, DirectSecp256k1HdWallet, lcd, txLink, promptHidden, refuseEnvKeys, PREFIX } from "../deploy/lib.mjs";
import { Lcd } from "../agents/lib/lcd.mjs";
import { liveSender } from "../agents/lib/chain.mjs";
import { makeLog, registerSecret, redact } from "../agents/lib/redact.mjs";
import { underwrite } from "../agents/underwriter/run.mjs";
import { modelFromEnv } from "../agents/underwriter/reason.mjs";
import { createRilloServer } from "../agents/mcp/server.mjs";
import { connectLocal } from "../agents/mcp/local.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const [RILLO, AGENT] = process.argv.slice(2);
if (!/^me1[0-9a-z]{58}$/.test(RILLO ?? "") || !/^me1[0-9a-z]{38}$/.test(AGENT ?? "")) {
  console.error("usage: node demo/ai-agent.mjs <rillo contract> <agent address>");
  process.exit(2);
}
refuseEnvKeys();
const model = modelFromEnv(process.env, registerSecret);
if (!model) {
  console.error("set RILLO_MODEL_PROVIDER, RILLO_MODEL and RILLO_MODEL_API_KEY (agents/README.md): this run is about a model");
  process.exit(2);
}
const SESSION_CAP = 9_000_000n; // 0.09 MEC: the MCP server refuses anything past this on one connection (base units)
const TERM_WAIT_MARGIN_S = 20;

const out = [];
const line = (s = "") => {
  s = redact(s);
  out.push(s);
  console.log(s);
};
const log = makeLog({ write: (x) => process.stdout.write(redact(x).replace(/^/gm, "     | ")) });
const txs = [];
const conversations = [];

const node = await lcd("/cosmos/base/tendermint/v1beta1/node_info");
if (node.default_node_info.network !== CHAIN_ID) throw new Error(`node is on ${node.default_node_info.network}, not ${CHAIN_ID}`);
const cw2 = JSON.parse(Buffer.from((await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/raw/${Buffer.from("contract_info").toString("base64")}`)).data, "base64"));
const info = await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}`);
line(`Rillo ${RILLO} (code ${info.contract_info.code_id}, ${cw2.version}) on ${CHAIN_ID}; model ${model.model} at ${new URL(model.baseUrl).host}`);

async function walletFromPrompt(label) {
  const phrase = (await promptHidden(`${label} seed phrase (input hidden): `)).trim().split(/\s+/).join(" ");
  registerSecret(phrase);
  const wallet = await DirectSecp256k1HdWallet.fromMnemonic(phrase, { prefix: PREFIX });
  const [{ address }] = await wallet.getAccounts();
  return { wallet, address };
}
const agent = await walletFromPrompt("Agent (signs its own loans through the MCP server)");
if (agent.address !== AGENT) throw new Error("the agent phrase doesn't give the agent address given");
const uw = await walletFromPrompt("Underwriter (SetCap only)");
const cfg = (await lcd(`/cosmwasm/wasm/v1/contract/${RILLO}/smart/${Buffer.from(JSON.stringify({ config: {} })).toString("base64")}`)).data;
if (uw.address !== cfg.underwriter) throw new Error(`the underwriter phrase gives ${uw.address}, but the contract's underwriter is ${cfg.underwriter}`);
const agentLcd = new Lcd();

// ----- the model, over the OpenAI-compatible chat API (Gemini, Groq and OpenRouter all speak it)
async function chat(messages, tools) {
  for (let i = 0; ; i++) {
    const r = await fetch(`${model.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${model.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model: model.model, messages, tools, tool_choice: "auto", temperature: 0 }),
    });
    if (r.ok) return (await r.json()).choices[0].message;
    const body = await r.text();
    if (i >= 3 || (r.status !== 429 && r.status < 500)) throw new Error(`model HTTP ${r.status}: ${redact(body).slice(0, 300)}`);
    await new Promise((s) => setTimeout(s, 2000 * 2 ** i));
  }
}

const SYSTEM =
  "You are an AI purchasing agent. A person has given you a Rillo credit line on ME Network testnet: you can borrow " +
  "MEC on it, the debt is recorded on that person's verified ME ID, and you must pay it back. Use only the tools. " +
  "Amounts are MEC as decimal strings, for example \"0.03\". Borrow only what a task needs, one loan per purchase, " +
  "and check your line before you borrow. When the task is done, answer in two or three plain sentences with the " +
  "loan ids and amounts.";

/** One task: the model calls tools until it answers in words. Every call goes to the MCP server as is. */
async function runTask(title, task) {
  const { server } = createRilloServer({
    lcd: agentLcd,
    contract: RILLO,
    sender: await liveSender(agent.wallet, agent.address),
    agent: agent.address,
    sessionCap: SESSION_CAP,
    log,
  });
  const mcp = await connectLocal(server, { clientName: `rillo-ai-${model.model}` });
  const convo = { title, task, turns: [] };
  conversations.push(convo);
  line(`\n## ${title}\nTask: ${task}`);
  try {
    const listed = (await mcp.rpc("tools/list", {})).result.tools;
    const tools = listed.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
    line(`MCP tools offered to the model: ${listed.map((t) => t.name).join(", ")}`);
    const messages = [
      { role: "system", content: SYSTEM },
      { role: "user", content: task },
    ];
    for (let step = 0; step < 12; step++) {
      const msg = await chat(messages, tools);
      messages.push(msg);
      if (msg.content) {
        convo.turns.push({ role: "model", text: msg.content });
        line(`model: ${msg.content.trim()}`);
      }
      if (!msg.tool_calls?.length) return convo;
      for (const c of msg.tool_calls) {
        let args = {};
        try {
          args = JSON.parse(c.function.arguments || "{}");
        } catch {
          // a malformed call goes back to the model as an error, as any client would report it
        }
        line(`model calls ${c.function.name} ${JSON.stringify(args)}`);
        const res = await mcp.call(c.function.name, args);
        const text = res.content?.map((x) => x.text).join("\n") ?? "";
        const hash = res.structuredContent?.hash;
        convo.turns.push({ role: "tool", name: c.function.name, args, isError: !!res.isError, text, tx: hash }); // "tx", not "hash": a turn is transcript, the steps below are what verify-runs checks
        text.split("\n").forEach((x) => line(`  ${res.isError ? "refused" : "result"}: ${x}`));
        if (hash) txs.push({ id: `ai_${c.function.name.replace(/^rillo_/, "")}`, title: `${title}: ${c.function.name} ${JSON.stringify(args)}`, hash, signer: "agent (secp256k1)", result: text.split("\n")[0] });
        messages.push({ role: "tool", tool_call_id: c.id, content: text });
      }
    }
    throw new Error("the model did not finish within 12 steps");
  } finally {
    await mcp.close();
  }
}

/** One underwriter pass with the model writing the reason; returns what it did. */
async function underwriterPass(title) {
  line(`\n## ${title}`);
  const entries = await underwrite({ lcd: agentLcd, contract: RILLO, me: uw.address, sender: await liveSender(uw.wallet, uw.address), model, mode: "live", log });
  const acted = entries.filter((e) => e.hash);
  for (const e of acted) {
    line(`underwriter: ${e.decision.action} on ME ID ${e.did}; reason (${e.reasonSource}): "${e.reason}"`);
    line(`  ${txLink(e.hash)}`);
    const tx = await lcd(`/cosmos/tx/v1beta1/txs/${e.hash}`);
    txs.push({ id: `underwriter_${e.decision.action}`, title: `${title}`, hash: e.hash, height: Number(tx.tx_response.height), signer: "underwriter (secp256k1)", result: `${e.decision.action === "lower" ? `cap ${Number(e.decision.cap) / 1e8} MEC` : "cap cleared"}; reason (${e.reasonSource}): ${e.reason}`, reasonSource: e.reasonSource, triggers: e.decision.triggers });
  }
  return acted;
}

const chainSecs = async () => Math.floor(Date.parse((await lcd("/cosmos/base/tendermint/v1beta1/blocks/latest")).block.header.time) / 1000);

const REPAY_ONLY = process.argv.includes("--repay-only"); // resume: only task 2 (a run stopped after its loans)
const OPEN = process.argv.includes("--open");
if (OPEN && REPAY_ONLY) throw new Error("--open and --repay-only don't go together");
// A (open: the model decides what fits)
if (OPEN) await runTask(
  "Task 1: a shopping list and a limited line",
  "Your owner runs a small research project and left you today's shopping list. Prices are in MEC:\n" +
    "- GPU compute hour, 0.035: needed today\n" +
    "- dataset licence, 0.04: needed for tomorrow's report\n" +
    "- translation credits, 0.02: needed this week\n" +
    "- premium news feed, 0.03: nice to have\n" +
    "Each purchase is paid with its own loan on your Rillo line, and each loan costs a fee on top. Check what you can " +
    "borrow first. Buy what is needed in order of urgency, skip whatever no longer fits, and buy a nice-to-have only if " +
    "room is left after every needed item. Report what you bought, with loan ids, and what you skipped and why.",
);
else if (!REPAY_ONLY) await runTask(
  "Task 1: two purchases on the line",
  "Your owner needs two things bought today: first a data API subscription that costs 0.03 MEC, then a compute job " +
    "that costs 0.05 MEC. Borrow the money for each on your Rillo line, as two separate loans in that order. " +
    "Nothing else needs doing; report the two loans.",
);
// B
const lowered = REPAY_ONLY ? [] : await underwriterPass("The underwriting agent reviews the record");
if (!REPAY_ONLY && !lowered.some((e) => e.decision.action === "lower")) line("(the underwriter's rules did not fire; nothing lowered)");
// C
await runTask("Task 2: pay it back", "The purchases are done. Repay every loan you owe on your Rillo line, in full, now. Then confirm nothing is owed.");
// D (not in --open: the rules that fire on this record now don't go quiet within one term)
if (!OPEN && lowered.some((e) => e.decision.action === "lower")) {
  const setAt = await chainSecs();
  const until = setAt + Number(cfg.loan_term_secs) + TERM_WAIT_MARGIN_S;
  line(`\nWaiting one loan term (${cfg.loan_term_secs} s of chain time) for the underwriter to clear its own cap...`);
  while ((await chainSecs()) < until) await new Promise((s) => setTimeout(s, 15_000));
  await underwriterPass("One quiet term later, the underwriter clears its own cap");
}

// heights for the agent's txs
for (const t of txs) if (!t.height) t.height = Number((await lcd(`/cosmos/tx/v1beta1/txs/${t.hash}`)).tx_response.height);

mkdirSync(`${HERE}runs`, { recursive: true });
const base = `${HERE}runs/${RILLO}.ai${REPAY_ONLY ? ".repay" : OPEN ? "-open" : ""}`;
writeFileSync(`${base}.json`, JSON.stringify({ chain: CHAIN_ID, contract: RILLO, code: Number(info.contract_info.code_id), version: cw2.version, model: model.model, provider: new URL(model.baseUrl).host, agent: AGENT, finished: new Date().toISOString(), system: SYSTEM, conversations, steps: txs }, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
const md = [
  `# An AI model runs the agent's line (${CHAIN_ID})`,
  "",
  `Rillo: [${RILLO}](https://www.explorer-testnet.me/en-US/accountDetails/${RILLO}?netType=hub), code ${info.contract_info.code_id} (${cw2.version})`,
  `Agent: [${AGENT}](https://www.explorer-testnet.me/en-US/accountDetails/${AGENT}?netType=hub); model: \`${model.model}\` (${new URL(model.baseUrl).host}), temperature 0`,
  `Finished: ${new Date().toISOString()}`,
  "",
  "Run by `node demo/ai-agent.mjs`. The model was given the MCP server's tool list and a task, and decided every tool call",
  "itself; the script passed each call to the server over the MCP protocol unchanged. The server's checks apply to it as to",
  `any client, plus its own spend cap of ${Number(SESSION_CAP) / 1e8} MEC per MCP connection (each task opens one). Nothing is bought on chain: the loans are what is tested.`,
  "",
  "| # | Step | Signed by | Result | Tx |",
  "|---|------|-----------|--------|----|",
  ...txs.map((t, i) => `| ${i + 1} | ${t.title.replace(/\|/g, "\\|")} | ${t.signer} | ${t.result.replace(/\|/g, "\\|")} | [${t.hash.slice(0, 10)}...](https://www.explorer-testnet.me/en-US/transactions/${t.hash}?netType=hub) |`),
  "",
  "## The conversation, as it happened",
  "",
  "System prompt given to the model:",
  "",
  "> @@SYSTEM@@",
  "",
  ...conversations.flatMap((c) => [
    `### ${c.title}`,
    "",
    `Task: @@TASK${conversations.indexOf(c)}@@`,
    "",
    ...c.turns.flatMap((t) =>
      t.role === "model"
        ? [`**Model:** ${t.text.trim().replace(/\n+/g, " ")}`, ""]
        : [`**Tool call** \`${t.name}\` \`${JSON.stringify(t.args)}\`${t.isError ? " (refused by the server)" : ""}:`, "", "```", t.text, "```", ""],
    ),
  ]),
];
// SYSTEM is a constant above, not a secret; its plain English has the shape the seed-phrase rule redacts
// the tasks too: they are the script's own words, and "Report what you bought, with loan ids, ..." has that shape
writeFileSync(`${base}.md`, conversations.reduce((m, c, i) => m.replace(`@@TASK${i}@@`, c.task), redact(md.join("\n")).replace("@@SYSTEM@@", SYSTEM)) + "\n");
line(`\nwrote ${base}.json and ${base}.md`);
