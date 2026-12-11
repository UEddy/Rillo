// Rillo lifecycle runner for the testnet demo copy of the contract.
//
//   node demo/run.mjs <contract> --dry-run [--lender me1.. --borrower me1.. --agent me1.. --keeper me1.. --underwriter me1..
//                                           --signer1 me1.. --signer2 me1.. --signer3 me1.. --second me1..]
//   node demo/run.mjs <contract>
//
// --dry-run prints the plan and checks the contract, balances and ME IDs.
// It sends nothing and asks for addresses only (flags or a visible prompt).
//
// A live run asks for each actor's seed phrase at a hidden prompt (never argv
// or environment), then runs the full lifecycle and prints every tx hash with
// an explorer link. Those links are the run records for the submission; they
// are also written to demo/runs/<contract>.json and .md, so an interrupted run
// can resume where it stopped.
//
// The plan, amounts and timings are pinned by the contract test
// `demo_lifecycle_runs_with_demo_timings` (contracts/rillo-credit/src/tests.rs).
// Change them together. Budget and faucet notes are in DEMO.md.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import {
  CHAIN_ID,
  RPC,
  CosmWasmClient,
  SigningCosmWasmClient,
  DirectSecp256k1HdWallet,
  GasPrice,
  lcd,
  txLink,
  accountLink,
  promptWallet,
  promptLine,
  refuseEnvKeys,
  estimateFee,
  feeFor,
  executeMsg,
  mec,
} from "../deploy/lib.mjs";
// The agents (agents/README.md): the run uses the same code the agents run on their own.
// Install their dependencies once with: cd agents && npm ci
import { Lcd } from "../agents/lib/lcd.mjs";
import { liveSender, wasmAttr as agentAttr } from "../agents/lib/chain.mjs";
import { makeLog, registerSecret } from "../agents/lib/redact.mjs";
import { underwrite } from "../agents/underwriter/run.mjs";
import { modelFromEnv } from "../agents/underwriter/reason.mjs";
import { keep } from "../agents/keeper/run.mjs";
import { Journal } from "../agents/keeper/journal.mjs";
import { createRilloServer } from "../agents/mcp/server.mjs";
import { connectLocal } from "../agents/mcp/local.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const DEMO_CONFIG = JSON.parse(readFileSync(new URL("../deploy/instantiate.demo.json", import.meta.url), "utf8"));
const FAUCET = "https://www.mec.me/en-US/faucet";

// ---------------------------------------------------------------- plan

// Amounts in umec. See DEMO.md for why these are the smallest that work.
const A = {
  senior: 5_000_000n, // 0.05 MEC
  firstLoss: 5_000_000n, // 0.05 MEC: covers the whole defaulted principal
  onTime: 10_000_000n, // 0.1 MEC = 50% of the 0.2 MEC tier-0 limit (min_utilization_bps)
  late: 5_000_000n,
  agentCap: 5_000_000n,
  agent: 5_000_000n,
  def: 5_000_000n,
  refused: 1_000_000n, // asked for while frozen; never lent
};
const feeOf = (p) => (p * BigInt(DEMO_CONFIG.fee_bps) + 9_999n) / 10_000n; // rounds up, like contract.rs loan_fee
const VAULT = A.agent + feeOf(A.agent); // exactly what the agent loan will owe
const MARGIN_S = 6; // seconds past a chain-time boundary before acting (blocks are ~5 s)

// Per-tx fee budget for the balance check. Real fees are max(0.02 umec/gas x
// 1.4 x simulated gas, 10000 umec): about 10000 umec for these txs.
const FEE_BUDGET = 20_000n;

const ACTORS = ["lender", "borrower", "agent", "keeper", "underwriter", "signer1", "signer2", "signer3", "second"];
const ROLE = {
  lender: "Lender (funds both pool layers)",
  borrower: "Borrower (needs an advanced testnet ME ID)",
  agent: "Agent (AI agent wallet; no ME ID needed)",
  keeper: "Keeper (triggers auto-repay and default; no ME ID needed)",
  underwriter: "Underwriter (the contract's underwriter key; no ME ID needed)",
  signer1: "Admin signer 1 (one of the 3 keys of the 2-of-3 admin multisig)",
  signer2: "Admin signer 2",
  signer3: "Admin signer 3",
  second: "Second wallet holding the borrower's ME ID (Enter to skip)",
};

// Each step: who signs, what moves (umec, + received / - sent, fees excluded),
// and whether it is meant to be refused by the contract.
const STEPS = [
  // the admin is a 2-of-3 multisig (DEPLOY.md): every admin action is a proposal, a
  // second signer's vote, and an execute, each its own transaction
  { id: "ms_pause_propose", by: "signer1", flow: {}, about: "Admin signer 1 proposes pausing new loans (its proposal counts as its vote)" },
  { id: "ms_pause_vote", by: "signer2", flow: {}, about: "Admin signer 2 votes yes: 2 of 3, the proposal passes" },
  { id: "ms_pause_execute", by: "signer3", flow: {}, about: "The passed proposal is executed: the multisig pauses Rillo" },
  { id: "refused_paused", by: "borrower", flow: {}, refused: true, about: "Borrower asks for a loan while paused: refused" },
  { id: "ms_unpause_propose", by: "signer1", flow: {}, about: "Admin signer 1 proposes unpausing" },
  { id: "refused_single_signer", by: "signer1", flow: {}, refused: true, about: "Signer 1 tries to execute its own proposal alone: refused (1 of 2 votes)" },
  { id: "ms_unpause_vote", by: "signer2", flow: {}, about: "Admin signer 2 votes yes: the proposal passes" },
  { id: "ms_unpause_execute", by: "signer3", flow: {}, about: "Executed: the multisig unpauses Rillo" },
  { id: "deposit_senior", by: "lender", flow: { lender: -A.senior }, about: "Lender deposits 0.05 MEC into the senior layer" },
  { id: "deposit_first_loss", by: "lender", flow: { lender: -A.firstLoss }, about: "Lender deposits 0.05 MEC into the first-loss layer" },
  { id: "borrow_on_time", by: "borrower", flow: { borrower: A.onTime }, about: "Borrower borrows 0.1 MEC at tier 0 (limit 0.2 MEC)" },
  { id: "repay_on_time", by: "borrower", flow: { borrower: -(A.onTime + feeOf(A.onTime)) }, wait: "60 s promotion age and any running cooldown", about: "Borrower repays on time after holding the loan 60 s: tier 0 -> 1 (limit 0.5 MEC)" },
  { id: "borrow_late", by: "borrower", flow: { borrower: A.late }, about: "Borrower borrows 0.05 MEC (will repay late)" },
  { id: "open_agent_line", by: "borrower", flow: {}, about: "Borrower offers the agent a 0.05 MEC credit line (pending until the agent accepts)" },
  { id: "accept_agent_line", by: "agent", flow: {}, about: "Agent accepts the line through the Rillo MCP server; only the named agent can" },
  { id: "agent_borrow", by: "agent", flow: { agent: A.agent }, about: "Agent borrows 0.05 MEC through the Rillo MCP server; the debt sits on the borrower's ME ID" },
  { id: "underwriter_lower", by: "underwriter", flow: {}, about: "Underwriting agent sees 3 loans opened inside one term and lowers the cap, with its reason on chain" },
  { id: "fund_vault", by: "borrower", flow: { borrower: -VAULT }, about: "Borrower tops up the repayment vault with what the agent loan owes" },
  { id: "auto_repay", by: "keeper", flow: {}, wait: "agent loan's auto-repay window", about: "Keeper agent auto-repays the agent loan from the vault (window opens 120 s before due)" },
  { id: "borrow_default", by: "borrower", flow: { borrower: A.def }, about: "Borrower borrows 0.05 MEC (will not repay)" },
  { id: "repay_late", by: "borrower", flow: { borrower: -(A.late + feeOf(A.late)) }, wait: "late loan's due time", about: "Borrower repays after due, inside the 300 s grace: late, tier 1 -> 0" },
  { id: "mark_default", by: "keeper", flow: {}, wait: "defaulting loan's grace period", about: "Keeper agent marks the loan defaulted: first-loss absorbs it, ME ID frozen" },
  { id: "refused_frozen", by: "borrower", flow: {}, refused: true, about: "Borrower asks for 0.01 MEC: refused (frozen)" },
  { id: "refused_second_wallet", by: "second", flow: {}, refused: true, optional: true, about: "Second wallet with the same ME ID asks: refused (frozen)" },
  { id: "recover", by: "borrower", flow: { borrower: -(A.def + feeOf(A.def)) }, about: "Borrower repays the defaulted debt: recovered, ME ID unfrozen" },
  { id: "revoke_agent_line", by: "borrower", flow: {}, about: "Borrower revokes the agent line (leaves the contract ready for a re-run)" },
];

/** Smallest starting balance per actor: the deepest point of its cash flow, fees included. */
function budget(skipSecond, done = {}) {
  const need = {};
  for (const a of ACTORS) {
    let bal = 0n;
    let low = 0n;
    for (const s of STEPS) {
      if (done[s.id]) continue;
      if (s.by === "second" && skipSecond) continue;
      // the fee is paid before the tx's own transfer lands
      if (s.by === a) bal -= FEE_BUDGET;
      if (bal < low) low = bal;
      bal += s.flow[a] ?? 0n;
      if (bal < low) low = bal;
    }
    need[a] = -low;
  }
  if (skipSecond) need.second = 0n;
  return need;
}

// ---------------------------------------------------------------- helpers

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const VALUE_FLAGS = new Set(ACTORS.map((a) => `--${a}`));
let CONTRACT;
for (let i = 0; i < args.length; i++) {
  if (VALUE_FLAGS.has(args[i])) {
    i++;
    continue;
  }
  if (!args[i].startsWith("--")) {
    CONTRACT = args[i];
    break;
  }
}
if (CONTRACT && !/^me1[02-9ac-hj-np-z]{38,58}$/.test(CONTRACT)) throw new Error(`${CONTRACT} is not an me1... contract address`);

/** The admin as a cw3 multisig: its voters and threshold, or null if it isn't one. */
async function adminMultisig(client, admin) {
  try {
    const th = await client.queryContractSmart(admin, { threshold: {} });
    const vs = await client.queryContractSmart(admin, { list_voters: { limit: 30 } });
    const need = th.absolute_count?.weight ?? null;
    return { need, voters: vs.voters.map((v) => v.addr) };
  } catch {
    return null;
  }
}

const KYC = { KYC_LEVEL_NONE: 0, KYC_LEVEL_ONE: 1, KYC_LEVEL_TWO: 2, KYC_LEVEL_THREE: 3, KYC_LEVEL_FOUR: 4, KYC_LEVEL_FIVE: 5 };

async function meId(address) {
  try {
    const { info } = await lcd(`/metaearth/did/did?address=${address}`);
    const level = KYC[info.kycLevel] ?? Number(info.kycLevel);
    return { did: info.did, active: info.status === "DID_STATUS_ACTIVE", level, levelName: info.kycLevel };
  } catch (e) {
    if (e.status && /DID not found/i.test(e.body ?? "")) return null;
    throw e;
  }
}

const secs = (ts) => Number(BigInt(ts) / 1_000_000_000n); // cosmwasm Timestamp (ns string) -> s

async function chainTime(client) {
  const b = await client.getBlock();
  return { height: b.header.height, t: Math.floor(new Date(b.header.time).getTime() / 1000) };
}

async function waitUntil(client, target, what) {
  for (;;) {
    const { t } = await chainTime(client);
    const left = target - t;
    if (left <= 0) {
      process.stdout.write("\n");
      return;
    }
    process.stdout.write(`\r  waiting for ${what}: ${left}s of chain time left   `);
    await new Promise((r) => setTimeout(r, Math.min(5000, left * 1000)));
  }
}

const wasmAttr = (events, key) => {
  for (const e of events ?? []) {
    if (e.type !== "wasm") continue;
    for (const a of e.attributes) if (a.key === key) return a.value;
  }
  return undefined;
};

function line(s = "") {
  console.log(s);
}

// ---------------------------------------------------------------- checks

async function checkContract(client) {
  const cfg = await client.queryContractSmart(CONTRACT, { config: {} });
  const mismatches = Object.keys(DEMO_CONFIG)
    .filter((k) => !["admin", "underwriter", "treasury"].includes(k))
    .filter((k) => JSON.stringify(cfg[k]) !== JSON.stringify(DEMO_CONFIG[k]));
  if (mismatches.length) {
    throw new Error(
      `contract ${CONTRACT} is not the demo copy: ${mismatches.map((k) => `${k}=${JSON.stringify(cfg[k])}`).join(", ")}\n` +
        "  The plan's amounts and waits assume deploy/instantiate.demo.json. Deploy that with: node deploy/deploy.mjs deploy/instantiate.demo.json",
    );
  }
  // a fresh run starts unpaused (its first steps pause and unpause); a resumed run may be mid-pause
  const pool = await client.queryContractSmart(CONTRACT, { pool: {} });
  return { cfg, pool };
}

async function checkActors(client, addrs, cfg, resume) {
  const problems = [];
  const notes = [];
  const seen = new Map();
  for (const a of ACTORS) {
    if (!addrs[a]) continue;
    if (seen.has(addrs[a])) problems.push(`${a} and ${seen.get(addrs[a])} are the same address; every actor needs its own key`);
    seen.set(addrs[a], a);
  }

  if (CONTRACT && !resume && cfg.paused) problems.push("the contract is paused; the run's own first steps pause and unpause it, so it must start unpaused");
  // the admin must be the 2-of-3 multisig, and the three signers its voters
  if (CONTRACT) {
    const ms = await adminMultisig(client, cfg.admin);
    if (!ms) {
      problems.push(`the contract's admin ${cfg.admin} is not a cw3 multisig; deploy with deploy.mjs, which hands both admins to the 2-of-3 multisig`);
    } else {
      notes.push(`admin: ${cfg.admin}, a ${ms.need}-of-${ms.voters.length} multisig`);
      if (ms.need !== 2 || ms.voters.length !== 3) problems.push(`the admin multisig is ${ms.need}-of-${ms.voters.length}; the demo expects 2-of-3`);
      for (const k of ["signer1", "signer2", "signer3"]) {
        if (addrs[k] && !ms.voters.includes(addrs[k])) problems.push(`${k} ${addrs[k]} is not a voter of the admin multisig`);
      }
    }
  }
  if (CONTRACT && addrs.underwriter && addrs.underwriter !== cfg.underwriter) {
    problems.push(`underwriter ${addrs.underwriter} is not this contract's underwriter (${cfg.underwriter}); the underwriting step needs that key`);
  }
  const borrowerId = await meId(addrs.borrower);
  if (!borrowerId) {
    problems.push(`borrower ${addrs.borrower} has no ME ID. Get an advanced testnet ME ID at ${FAUCET} (tab "Testnet ME ID", Advanced Verification), then re-run.`);
  } else if (!borrowerId.active || borrowerId.level < cfg.min_kyc_level) {
    problems.push(
      `borrower ME ID ${borrowerId.did} is ${borrowerId.active ? "active" : "NOT active"} at ${borrowerId.levelName}; the contract needs an active ME ID at level ${cfg.min_kyc_level}+ (Advanced). Upgrade at ${FAUCET} (tab "Testnet ME ID").`,
    );
  } else {
    notes.push(`borrower ME ID ${borrowerId.did} (${borrowerId.levelName}, active)`);
    if (CONTRACT && !resume) {
      const c = await client.queryContractSmart(CONTRACT, { credit_by_address: { address: addrs.borrower } });
      const r = c.record;
      if (r.cap !== null) {
        problems.push(
          `borrower's ME ID carries an underwriter cap of ${r.cap} from an earlier run, so the underwriting step would have nothing to lower. ` +
            "The underwriter clears its own cap one quiet loan term later: run node agents/underwriter/run.mjs, or deploy a fresh demo copy.",
        );
      }
      if (c.frozen || r.active_loans > 0 || r.tier !== 0 || r.outstanding !== "0") {
        problems.push(
          `borrower's ME ID already has history on this contract (tier ${r.tier}, active loans ${r.active_loans}, outstanding ${r.outstanding}, frozen ${c.frozen}). ` +
            "The plan needs tier 0 with nothing owed: settle it, use another ME ID, or deploy a fresh demo copy.",
        );
      }
    }
  }

  let skipSecond = !addrs.second;
  if (addrs.second) {
    const s = await meId(addrs.second);
    if (!borrowerId || !s || s.did !== borrowerId.did) {
      skipSecond = true;
      notes.push(
        `second wallet ${addrs.second} resolves to ${s ? `ME ID ${s.did}` : "no ME ID"}, not the borrower's. ` +
          "That step will be skipped: only ME can bind an existing ME ID to a new address (see DEMO.md).",
      );
    } else {
      notes.push(`second wallet holds the borrower's ME ID ${s.did}`);
    }
  } else {
    notes.push("no second wallet given: the same-ME-ID refusal step will be skipped (it is covered by the contract tests; see DEMO.md)");
  }

  if (CONTRACT && addrs.agent && !resume) {
    const l = await client.queryContractSmart(CONTRACT, { agent_line: { agent: addrs.agent } }).catch(() => null);
    if (l && !(l.revoked && l.outstanding === "0")) {
      problems.push(`agent ${addrs.agent} already has an open line on this contract (owner ${l.owner}); revoke and settle it, or use another agent key`);
    }
  }

  const need = budget(skipSecond, resume?.steps);
  const balances = {};
  for (const a of ACTORS) {
    if (!addrs[a]) continue;
    const b = BigInt((await client.getBalance(addrs[a], cfg.denom)).amount);
    balances[a] = b;
  }
  return { problems, notes, need, balances, skipSecond, borrowerId };
}

function printPlan(skipSecond, done = {}) {
  line("Plan (demo copy: 10-minute term, 5-minute grace, auto-repay window 2 minutes):");
  STEPS.forEach((s, i) => {
    const skip = done[s.id] ? "  [done]" : s.id === "refused_second_wallet" && skipSecond ? "  [skipped]" : "";
    const wait = s.wait ? `  (waits for the ${s.wait})` : "";
    line(`  ${String(i + 1).padStart(2)}. [${s.by}] ${s.about}${wait}${skip}`);
  });
  line("  About 27 minutes end to end, almost all of it waiting on chain time.");
}

function printBudget(addrs, need, balances) {
  line("\nBalances (umec; need = deepest point of the actor's cash flow, with 20000 umec per tx for fees):");
  let short = false;
  for (const a of ACTORS) {
    if (!addrs[a]) continue;
    const have = balances[a] ?? 0n;
    const ok = have >= need[a];
    if (!ok) short = true;
    line(`  ${a.padEnd(11)} ${addrs[a]}  have ${String(have).padStart(12)}  need ${String(need[a]).padStart(11)} (${mec(need[a])})  ${ok ? "ok" : "SHORT " + (need[a] - have)}`);
  }
  const total = Object.values(need).reduce((x, y) => x + y, 0n);
  line(`  total needed ${total} umec = ${mec(total)}; one faucet claim is 2 MEC (${FAUCET}, one claim per address per day)`);
  return short;
}

// ---------------------------------------------------------------- run state

const runPath = (ext) => `${HERE}runs/${CONTRACT}.${ext}`;

function loadState() {
  if (!existsSync(runPath("json"))) return null;
  return JSON.parse(readFileSync(runPath("json"), "utf8"));
}

function saveState(st) {
  mkdirSync(`${HERE}runs`, { recursive: true });
  writeFileSync(runPath("json"), JSON.stringify(st, null, 2));
  const md = [
    `# Rillo demo run on ${CHAIN_ID}`,
    "",
    `Contract: [${CONTRACT}](${accountLink(CONTRACT)})`,
    `Started: ${st.started}${st.finished ? `  Finished: ${st.finished}` : ""}`,
    "",
    "| # | Step | Signer | Result | Tx |",
    "|---|------|--------|--------|----|",
    ...STEPS.map((s, i) => {
      const r = st.steps[s.id];
      if (!r) return `| ${i + 1} | ${s.about} | ${s.by} | pending | |`;
      if (r.skipped) return `| ${i + 1} | ${s.about} | ${s.by} | skipped: ${r.skipped} | |`;
      return `| ${i + 1} | ${s.about} | ${s.by} | ${r.summary} | [${r.hash.slice(0, 10)}...](${txLink(r.hash)}) |`;
    }),
    "",
  ].join("\n");
  writeFileSync(runPath("md"), md);
}

// ---------------------------------------------------------------- main

if (!CONTRACT && !DRY) {
  console.error("usage: node demo/run.mjs <contract> [--dry-run]");
  process.exit(2);
}

const reader = await CosmWasmClient.connect(RPC);
if ((await reader.getChainId()) !== CHAIN_ID) throw new Error(`RPC ${RPC} is not on ${CHAIN_ID}`);
const { minimum_gas_price } = await lcd("/cosmos/base/node/v1beta1/config");
const price = GasPrice.fromString(minimum_gas_price);

let cfg = DEMO_CONFIG;
if (CONTRACT) {
  const c = await checkContract(reader);
  cfg = c.cfg;
  line(`contract  ${CONTRACT}  ${accountLink(CONTRACT)}`);
  line(`pool      idle ${c.pool.pool.idle}  senior ${c.pool.senior.total_assets}  first-loss ${c.pool.first_loss.total_assets}  new loans open: ${c.pool.new_loans_open}`);
} else {
  line("no contract given: plan and actor checks only (deploy with: node deploy/deploy.mjs deploy/instantiate.demo.json)");
}

// ----- an unfinished run on this contract resumes where it stopped
const prior = CONTRACT ? loadState() : null;
const resume = prior && !prior.finished ? prior : null;
if (resume) line(`resuming   ${runPath("json")}: ${STEPS.filter((s) => resume.steps[s.id]).length} of ${STEPS.length} steps done`);

// ----- actors
const addrs = {};
const wallets = {};
if (DRY) {
  for (const a of ACTORS) {
    addrs[a] = flag(a) ?? (process.stdin.isTTY ? await promptLine(`${ROLE[a]} address: `) : undefined);
    if (!addrs[a]) delete addrs[a];
  }
} else {
  if (ACTORS.some((a) => flag(a))) throw new Error("address flags are for --dry-run only; a live run takes each key at the hidden prompt");
  refuseEnvKeys();
  for (const a of ACTORS) {
    if (a === "second") {
      const want = await promptLine("Add a second wallet holding the borrower's ME ID? [y/N] ");
      if (!/^y/i.test(want)) continue;
    }
    const w = await promptWallet(DirectSecp256k1HdWallet, ROLE[a]);
    wallets[a] = w.wallet;
    addrs[a] = w.address;
    line(`  ${a.padEnd(9)} ${addrs[a]}`);
  }
}
const missing = ["lender", "borrower", "agent", "keeper", "underwriter", "signer1", "signer2", "signer3"].filter((a) => !addrs[a]);
if (missing.length) {
  printPlan(true);
  line(`\nmissing addresses for: ${missing.join(", ")}; nothing else checked.`);
  process.exit(DRY ? 0 : 1);
}

if (resume) {
  const same = ACTORS.every((a) => (resume.addrs[a] ?? null) === (addrs[a] ?? null));
  if (!same) throw new Error(`${runPath("json")} belongs to a run with other keys; move it aside to start a new run`);
}
const chk = await checkActors(reader, addrs, cfg, resume);
line("");
printPlan(chk.skipSecond, resume?.steps);
line("");
chk.notes.forEach((n) => line(`note: ${n}`));
const short = printBudget(addrs, chk.need, chk.balances);
if (chk.problems.length) {
  line("\nCannot run yet:");
  chk.problems.forEach((p) => line(`  - ${p}`));
}

if (DRY) {
  line(`\ndry run: nothing was sent.${chk.problems.length || short ? " Fix the items above before a live run." : " Ready for a live run."}`);
  process.exit(0);
}
if (chk.problems.length) process.exit(1);

// ----- top up short actors from the lender (one faucet claim can fund everyone)
if (short) {
  const lacking = ACTORS.filter((a) => addrs[a] && chk.balances[a] < chk.need[a] && a !== "lender");
  const totalTopUp = lacking.reduce((s, a) => s + (chk.need[a] - chk.balances[a]), 0n);
  if (chk.balances.lender < chk.need.lender + totalTopUp + FEE_BUDGET * BigInt(lacking.length) || lacking.length === 0) {
    line(`\nnot enough MEC: claim at ${FAUCET} for the short addresses above, then re-run.`);
    process.exit(1);
  }
  const ok = await promptLine(`\nSend ${lacking.map((a) => `${chk.need[a] - chk.balances[a]} umec to ${a}`).join(", ")} from the lender? [y/N] `);
  if (!/^y/i.test(ok)) process.exit(1);
  const lc = await SigningCosmWasmClient.connectWithSigner(RPC, wallets.lender, { gasPrice: price });
  for (const a of lacking) {
    const amt = chk.need[a] - chk.balances[a];
    const r = await lc.sendTokens(addrs.lender, addrs[a], [{ denom: cfg.denom, amount: String(amt) }], feeFor(200_000, price), "rillo demo top-up");
    line(`  top-up ${a}: ${amt} umec  ${txLink(r.transactionHash)}`);
  }
}

// ----- signing clients
const clients = {};
for (const a of Object.keys(wallets)) clients[a] = await SigningCosmWasmClient.connectWithSigner(RPC, wallets[a], { gasPrice: price });

// ----- start or resume
let st = resume;
if (st) {
  const done = STEPS.filter((s) => st.steps[s.id]).length;
  const go = await promptLine(`Resume at step ${done + 1}? [Y/n] `);
  if (/^n/i.test(go)) process.exit(1);
} else {
  if (prior?.finished) line(`note: ${runPath("json")} holds a finished run; it will be replaced (its .md copy too)`);
  const go = await promptLine("Start the live run? Every step sends a real testnet transaction. [y/N] ");
  if (!/^y/i.test(go)) process.exit(1);
  st = { contract: CONTRACT, chain: CHAIN_ID, started: new Date().toISOString(), addrs, loans: {}, steps: {} };
}
saveState(st);

/** Send one contract call, print its hash and link, record it. */
async function send(step, msg, funds = [], expectError, target = CONTRACT) {
  const who = step.by;
  const signer = addrs[who];
  const m = executeMsg(signer, target, msg, funds);
  let fee;
  if (expectError) {
    // Confirm the contract refuses it, then put the refusal on chain as a record.
    let refusedWith = null;
    try {
      await clients[who].simulate(signer, [m], "");
    } catch (e) {
      refusedWith = e.message;
    }
    if (!refusedWith || !refusedWith.includes(expectError)) {
      throw new Error(`expected the contract to refuse with "${expectError}", got: ${refusedWith ?? "success"}. Stopping before sending anything.`);
    }
    fee = feeFor(400_000, price);
  } else {
    fee = await estimateFee(clients[who], signer, [m], price);
  }
  const r = await clients[who].signAndBroadcast(signer, [m], fee, `rillo demo: ${step.id}`);
  const failed = r.code !== 0;
  if (failed && !expectError) throw new Error(`${step.id} failed on chain (code ${r.code}): ${r.rawLog}\n  ${txLink(r.transactionHash)}`);
  if (!failed && expectError) throw new Error(`${step.id} was expected to be refused but succeeded: ${txLink(r.transactionHash)}`);
  line(`  tx ${r.transactionHash}  gas ${r.gasUsed}/${r.gasWanted}  fee ${fee.amount[0].amount}${fee.amount[0].denom}${failed ? "  (refused on chain, as intended)" : ""}`);
  line(`     ${txLink(r.transactionHash)}`);
  return { hash: r.transactionHash, events: r.events, rawLog: r.rawLog, height: r.height };
}

const q = (msg) => reader.queryContractSmart(CONTRACT, msg);
const credit = () => q({ credit_by_address: { address: addrs.borrower } });
const showCredit = async (label) => {
  const c = await credit();
  line(`     ${label}: tier ${c.record.tier}, limit ${mec(c.limit)}, available ${mec(c.available)}, score ${c.score.score}, frozen ${c.frozen}` +
    (c.next_promotion_after ? `, next promotion after ${new Date(secs(c.next_promotion_after) * 1000).toISOString()}` : ""));
  return c;
};
const loan = (id) => q({ loan: { id: Number(id) } });

// ----- the agents, with this run's keys and memos
const agentLcd = new Lcd();
const agentLog = makeLog({ write: (x) => process.stdout.write(x.replace(/^/gm, "     | ")) });
const plainMec = (umec) => (Number(umec) / 1e8).toString();
/** An agents/ Sender for one actor whose txs carry this step's memo, so the app can rebuild the run from chain. */
async function agentSender(who, stepId) {
  const sd = await liveSender(wallets[who], addrs[who]);
  return { ...sd, broadcast: (msgs, fee) => sd.broadcast(msgs, fee, `rillo demo: ${stepId}`) };
}
/** One keeper-agent pass scoped to a loan; returns the tx it sent. */
async function keeperPass(step, loanId, kind) {
  const journal = new Journal(`${HERE}runs/${CONTRACT}.keeper`);
  const res = await keep({ lcd: agentLcd, contract: CONTRACT, sender: await agentSender("keeper", step.id), journal, mode: "live", log: agentLog, only: [loanId] });
  const hit = res.find((a) => a.kind === kind && a.loanId === loanId && a.hash);
  if (!hit) throw new Error(`the keeper did not ${kind} loan ${loanId}: ${res.map((a) => a.skipped ?? a.refused ?? a.failed).join("; ") || "nothing eligible"}`);
  return { hash: hit.hash, events: hit.events };
}

// ----- the admin multisig: propose, vote, execute (cw3-fixed-multisig v1.1.2)
const MULTISIG = cfg.admin;
const rilloCall = (msg) => ({ wasm: { execute: { contract_addr: CONTRACT, msg: Buffer.from(JSON.stringify(msg)).toString("base64"), funds: [] } } });
async function propose(s, title, msg) {
  const r = await send(s, { propose: { title, description: `Rillo demo: ${title}`, msgs: [rilloCall(msg)], latest: null } }, [], undefined, MULTISIG);
  const id = wasmAttr(r.events, "proposal_id");
  if (!id) throw new Error("the multisig returned no proposal id");
  return { r, id };
}
const vote = (s, id) => send(s, { vote: { proposal_id: Number(id), vote: "yes" } }, [], undefined, MULTISIG);
const execute = (s, id) => send(s, { execute: { proposal_id: Number(id) } }, [], undefined, MULTISIG);
const paused = async () => (await q({ config: {} })).paused;

const ACT = {
  ms_pause_propose: async (s) => {
    const { r, id } = await propose(s, "pause new loans", { set_paused: { paused: true } });
    st.props = { ...(st.props ?? {}), pause: id };
    return { r, summary: `proposal ${id}: 1 of 2 votes` };
  },
  ms_pause_vote: async (s) => ({ r: await vote(s, st.props.pause), summary: `proposal ${st.props.pause}: 2 of 2 votes, passed` }),
  ms_pause_execute: async (s) => {
    const r = await execute(s, st.props.pause);
    if (!(await paused())) throw new Error("executed, but Rillo is not paused");
    return { r, summary: "Rillo paused by the multisig" };
  },
  refused_paused: async (s) => ({ r: await send(s, { borrow: { amount: String(A.refused) } }, [], "borrowing is paused"), summary: "refused: borrowing is paused" }),
  ms_unpause_propose: async (s) => {
    const { r, id } = await propose(s, "unpause new loans", { set_paused: { paused: false } });
    st.props = { ...(st.props ?? {}), unpause: id };
    return { r, summary: `proposal ${id}: 1 of 2 votes` };
  },
  refused_single_signer: async (s) => ({
    r: await send(s, { execute: { proposal_id: Number(st.props.unpause) } }, [], "Proposal must have passed", MULTISIG),
    summary: "refused: Proposal must have passed and not yet been executed (one signer can't execute alone)",
  }),
  ms_unpause_vote: async (s) => ({ r: await vote(s, st.props.unpause), summary: `proposal ${st.props.unpause}: 2 of 2 votes, passed` }),
  ms_unpause_execute: async (s) => {
    const r = await execute(s, st.props.unpause);
    if (await paused()) throw new Error("executed, but Rillo is still paused");
    return { r, summary: "Rillo unpaused by the multisig" };
  },
  deposit_senior: async (s) => ({ r: await send(s, { deposit: { tranche: "senior" } }, [{ denom: cfg.denom, amount: String(A.senior) }]), summary: "deposited" }),
  deposit_first_loss: async (s) => ({ r: await send(s, { deposit: { tranche: "first_loss" } }, [{ denom: cfg.denom, amount: String(A.firstLoss) }]), summary: "deposited" }),
  borrow_on_time: async (s) => {
    await showCredit("before");
    const r = await send(s, { borrow: { amount: String(A.onTime) } });
    st.loans.onTime = wasmAttr(r.events, "loan_id");
    return { r, summary: `loan ${st.loans.onTime}` };
  },
  repay_on_time: async (s) => {
    const l = await loan(st.loans.onTime);
    // Promotion needs the loan outstanding min_promotion_age_secs and, after an
    // earlier promotion (a re-run), the cooldown over. Repaying sooner would be
    // on time but would not change the tier.
    const before = await credit();
    const agedAt = secs(l.opened_at) + Number(cfg.min_promotion_age_secs);
    const cooledAt = before.next_promotion_after ? secs(before.next_promotion_after) : 0;
    await waitUntil(reader, Math.max(agedAt, cooledAt) + MARGIN_S, "the promotion rules (minimum loan age, cooldown)");
    if ((await chainTime(reader)).t > secs(l.due_at) - MARGIN_S) throw new Error("too close to the due time to show an on-time promotion");
    const r = await send(s, { repay: { loan_id: l.id } }, [{ denom: cfg.denom, amount: String(BigInt(l.principal) + BigInt(l.fee) - BigInt(l.repaid)) }]);
    const promotion = wasmAttr(r.events, "promotion");
    const c = await showCredit("after");
    if (promotion !== "promoted") throw new Error(`repaid on time but not promoted (contract says "${promotion}")`);
    return { r, summary: `on time, promoted to tier ${c.record.tier}` };
  },
  borrow_late: async (s) => {
    const r = await send(s, { borrow: { amount: String(A.late) } });
    st.loans.late = wasmAttr(r.events, "loan_id");
    const l = await loan(st.loans.late);
    line(`     loan ${l.id} due at chain time ${new Date(secs(l.due_at) * 1000).toISOString()}`);
    return { r, summary: `loan ${st.loans.late}` };
  },
  open_agent_line: async (s) => ({ r: await send(s, { open_agent_line: { agent: addrs.agent, cap: String(A.agentCap), expires_at: null } }), summary: "offered: pending until the agent accepts" }),
  accept_agent_line: async (s) => {
    // the agent's key accepts its own line, through the Rillo MCP server
    const { server } = createRilloServer({ lcd: agentLcd, contract: CONTRACT, sender: await agentSender("agent", s.id), agent: addrs.agent, log: agentLog });
    const mcp = await connectLocal(server, { clientName: "rillo-demo" });
    try {
      // name the borrower's ME ID: a stranger's offer to the same agent is never picked (audit C7)
      const owner = await meId(addrs.borrower);
      if (!owner) throw new Error(`the borrower ${addrs.borrower} has no ME ID`);
      const res = await mcp.call("rillo_accept_line", { did: owner.did });
      if (res.isError) throw new Error(`MCP rillo_accept_line: ${res.content[0].text}`);
      res.content[0].text.split("\n").forEach((x) => line(`     MCP: ${x}`));
      return { r: { hash: res.structuredContent.hash }, summary: "accepted by the agent: line live" };
    } finally {
      await mcp.close();
    }
  },
  agent_borrow: async (s) => {
    // the agent's side goes through the Rillo MCP server, over the MCP protocol,
    // exactly as an AI client would call it (the calls here are scripted)
    const { server } = createRilloServer({ lcd: agentLcd, contract: CONTRACT, sender: await agentSender("agent", s.id), agent: addrs.agent, log: agentLog });
    const mcp = await connectLocal(server, { clientName: "rillo-demo" });
    try {
      const status = await mcp.call("rillo_line_status");
      line(`     MCP rillo_line_status: ${status.content[0].text.split("\n").find((x) => x.startsWith("Available")) ?? ""}`);
      const res = await mcp.call("rillo_borrow", { amount: plainMec(A.agent) });
      if (res.isError) throw new Error(`MCP rillo_borrow: ${res.content[0].text}`);
      res.content[0].text.split("\n").forEach((x) => line(`     MCP: ${x}`));
      st.loans.agent = String(res.structuredContent.loan_id);
      const l = await loan(st.loans.agent);
      line(`     loan ${l.id}: recipient ${l.recipient} (agent), owner ${l.owner}, ME ID ${l.did}`);
      return { r: { hash: res.structuredContent.hash }, summary: `loan ${st.loans.agent} through MCP, on the borrower's ME ID` };
    } finally {
      await mcp.close();
    }
  },
  underwriter_lower: async (s) => {
    const out = await underwrite({ lcd: agentLcd, contract: CONTRACT, me: addrs.underwriter, sender: await agentSender("underwriter", s.id), model: modelFromEnv(process.env, registerSecret), mode: "live", log: agentLog });
    const mine = out.find((e) => e.decision.action === "lower" && e.hash);
    if (!mine) throw new Error(`the underwriter did not lower a cap (${out.map((e) => e.decision.why).join("; ") || "no ME IDs"})`);
    st.reason = mine.reason;
    return { r: { hash: mine.hash }, summary: `cap ${mec(mine.decision.cap)} (${mine.reasonSource}): "${mine.reason}"` };
  },
  fund_vault: async (s) => ({ r: await send(s, { fund_vault: {} }, [{ denom: cfg.denom, amount: String(VAULT) }]), summary: `vault +${VAULT}` }),
  auto_repay: async (s) => {
    const l = await loan(st.loans.agent);
    await waitUntil(reader, secs(l.due_at) - Number(cfg.autorepay_window_secs) + MARGIN_S, "the auto-repay window");
    const now = (await chainTime(reader)).t;
    if (now > secs(l.due_at)) throw new Error("missed the auto-repay window (past the due time); resume would repay late");
    // the keeper agent, scoped to this loan: the borrower's late loan is in its window too,
    // and by due order the vault would pay that one first (DEMO.md, "Keeper scope")
    const r = await keeperPass(s, l.id, "auto_repay");
    return { r, summary: `keeper agent: repaid from vault, on_time ${agentAttr(r.events, "on_time")}` };
  },
  borrow_default: async (s) => {
    const r = await send(s, { borrow: { amount: String(A.def) } });
    st.loans.def = wasmAttr(r.events, "loan_id");
    const l = await loan(st.loans.def);
    line(`     loan ${l.id} defaultable after chain time ${new Date((secs(l.due_at) + Number(cfg.grace_secs)) * 1000).toISOString()}`);
    return { r, summary: `loan ${st.loans.def}` };
  },
  repay_late: async (s) => {
    const l = await loan(st.loans.late);
    await waitUntil(reader, secs(l.due_at) + MARGIN_S, "the late loan's due time");
    const now = (await chainTime(reader)).t;
    if (now > secs(l.due_at) + Number(cfg.grace_secs) - MARGIN_S) throw new Error("past the grace period; this would no longer show a late (in-grace) repayment");
    const r = await send(s, { repay: { loan_id: l.id } }, [{ denom: cfg.denom, amount: String(BigInt(l.principal) + BigInt(l.fee) - BigInt(l.repaid)) }]);
    const c = await showCredit("after late repayment");
    return { r, summary: `late (on_time ${wasmAttr(r.events, "on_time")}), tier ${c.record.tier}` };
  },
  mark_default: async (s) => {
    const l = await loan(st.loans.def);
    await waitUntil(reader, secs(l.due_at) + Number(cfg.grace_secs) + MARGIN_S, "the end of the grace period");
    const before = await q({ pool: {} });
    const r = await keeperPass(s, l.id, "mark_default");
    const after = await q({ pool: {} });
    const fl = wasmAttr(r.events, "first_loss_absorbed");
    const sl = wasmAttr(r.events, "senior_absorbed");
    line(`     loss ${wasmAttr(r.events, "loss")}: first-loss absorbed ${fl}, senior absorbed ${sl}`);
    line(`     first-loss ${before.first_loss.total_assets} -> ${after.first_loss.total_assets}; senior ${before.senior.total_assets} -> ${after.senior.total_assets}; new loans open: ${after.new_loans_open}`);
    await showCredit("borrower");
    return { r, summary: `first-loss absorbed ${fl}, senior ${sl}` };
  },
  refused_frozen: async (s) => ({ r: await send(s, { borrow: { amount: String(A.refused) } }, [], "credit is frozen"), summary: "refused: credit is frozen" }),
  refused_second_wallet: async (s) => {
    if (chk.skipSecond) return { skipped: "no wallet holding the same ME ID on testnet (see DEMO.md)" };
    const r = await send(s, { borrow: { amount: String(A.refused) } }, [], "credit is frozen");
    return { r, summary: "refused: same ME ID, still frozen" };
  },
  recover: async (s) => {
    const l = await loan(st.loans.def);
    const r = await send(s, { repay: { loan_id: l.id } }, [{ denom: cfg.denom, amount: String(BigInt(l.principal) + BigInt(l.fee) - BigInt(l.repaid)) }]);
    const c = await showCredit("after recovery");
    const p = await q({ pool: {} });
    line(`     first-loss ${p.first_loss.total_assets}, unrecovered ${p.first_loss.unrecovered_loss}; new loans open: ${p.new_loans_open}`);
    if (c.frozen) throw new Error("still frozen after recovery");
    return { r, summary: `status ${wasmAttr(r.events, "status")}, unfrozen` };
  },
  revoke_agent_line: async (s) => ({ r: await send(s, { revoke_agent_line: { agent: addrs.agent } }), summary: "line revoked" }),
};

line("");
for (const [i, s] of STEPS.entries()) {
  if (st.steps[s.id]) continue;
  line(`${String(i + 1).padStart(2)}. [${s.by}] ${s.about}`);
  try {
    const out = await ACT[s.id](s);
    st.steps[s.id] = out.skipped ? { skipped: out.skipped } : { hash: out.r.hash, height: out.r.height, summary: out.summary };
    if (out.skipped) line(`     skipped: ${out.skipped}`);
    saveState(st);
  } catch (e) {
    saveState(st);
    line(`\nstopped at step ${i + 1} (${s.id}): ${e.message}`);
    line(`progress saved to ${runPath("json")}; run the same command again to resume.`);
    process.exit(1);
  }
}
st.finished = new Date().toISOString();
saveState(st);

line("\nRun records:");
STEPS.forEach((s, i) => {
  const r = st.steps[s.id];
  line(`  ${String(i + 1).padStart(2)}. ${s.id.padEnd(22)} ${r.skipped ? `skipped (${r.skipped})` : txLink(r.hash)}`);
});
line(`\nwritten to ${runPath("md")}`);
