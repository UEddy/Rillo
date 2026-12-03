// Deploy Rillo on ME Hub testnet with its admin held by a 2-of-3 multisig.
//
//   node deploy.mjs <config.json> --check     read-only: chain, VM, gas price, both wasm files, config, roles
//   node deploy.mjs <config.json>             deploy: asks for the deployer's and two signers' seed phrases (hidden)
//   node deploy.mjs --verify <rillo> <admin.json>  read-only: both admins of a deployed Rillo are the 2-of-3 multisig
//
//   node deploy.mjs instantiate.demo.json      demo copy (10-minute terms), label rillo-credit-v0.3-demo
//   node deploy.mjs instantiate.testnet.json   real settings (14-day terms), label rillo-credit-v0.3-testnet
//
// Each config has an admin file beside it (admin.demo.json, admin.testnet.json): the
// three signers, the threshold (2) and the longest a proposal may stay open.
//
// What a deploy does, in order (DEPLOY.md §3):
//   1. upload and instantiate the multisig (cw3-fixed-multisig v1.1.2; no wasm admin);
//   2. upload and instantiate Rillo, with the deployer as both admins for now;
//   3. the deployer proposes the multisig as Rillo's admin (ProposeAdmin);
//   4. signer A proposes, in the multisig, that it accepts (AcceptAdmin); signer B votes
//      yes; signer A executes: Rillo's admin is now the multisig;
//   5. the deployer moves the wasm admin (migrate) to the multisig (MsgUpdateAdmin);
//   6. both admins are read back from chain; any mismatch fails the deploy.
// After step 6 the deployer key has no power over Rillo.
//
// Env (all optional):
//   RPC, LCD        testnet endpoints (see lib.mjs)
//   WASM            default ../artifacts/rillo_credit.wasm
//   MULTISIG_WASM   default ../artifacts/cw3_fixed_multisig.wasm (scripts/build-multisig.sh)
//   CODE_ID, MULTISIG_CODE_ID   skip that upload and use this code id
//   GAS_PRICE       default: the node's minimum gas price
//
// Treasury left empty in the config is set to the deployer. Admin must be left empty:
// the deployer is admin only until the handover. The underwriter must be the underwriter
// agent's own address (roles.mjs), and the three signers are keys of their own
// (multisig.mjs checkAdminConfig).

import { readFileSync, existsSync } from "node:fs";
import { basename, resolve, dirname, join } from "node:path";
import { createHash } from "node:crypto";
import {
  CHAIN_ID,
  RPC,
  SigningCosmWasmClient,
  CosmWasmClient,
  DirectSecp256k1HdWallet,
  GasPrice,
  lcd,
  txLink,
  accountLink,
  estimateFee,
  executeMsg,
  instantiateMsg,
  feeFor,
  promptWallet,
  promptLine,
  refuseEnvKeys,
  mec,
} from "./lib.mjs";
import { checkRoles } from "./roles.mjs";
import { checkAdminConfig, multisigInstantiate, readMultisigWasm, handOver, verifyAdmins, isContractAddress, MULTISIG_SHA256, RILLO_SHA256 } from "./multisig.mjs";

const WASM = process.env.WASM ?? new URL("../artifacts/rillo_credit.wasm", import.meta.url).pathname;
const MULTISIG_WASM = process.env.MULTISIG_WASM ?? new URL("../artifacts/cw3_fixed_multisig.wasm", import.meta.url).pathname;
const VERSION = "v0.3";

const args = process.argv.slice(2);
const check = args.includes("--check");

// ----- read-only: verify a deployed Rillo's admins
if (args[0] === "--verify") {
  const rillo = args[1];
  if (!isContractAddress(rillo) || !args[2]) {
    console.error("usage: node deploy.mjs --verify <rillo contract> <admin.json>   (the signers' file the deploy used)");
    process.exit(2);
  }
  // the configured signers are required: without them any three voters would pass (audit C2b)
  const admin = JSON.parse(readFileSync(resolve(args[2]), "utf8"));
  try {
    checkAdminConfig(admin, {});
  } catch (e) {
    console.error(`refused: ${e.message}`);
    process.exit(2);
  }
  const client = await CosmWasmClient.connect(RPC);
  if ((await client.getChainId()) !== CHAIN_ID) throw new Error("RPC is not on " + CHAIN_ID);
  const { admin: ms } = await client.queryContractSmart(rillo, { config: {} });
  const v = await verifyAdmins(client, rillo, ms, admin, { rilloSha256: RILLO_SHA256 }).catch((e) => ({ problems: [`the admin ${ms} is not a cw3 multisig (${e.message})`] }));
  report(v, rillo, ms);
  process.exit(v.problems.length ? 1 : 0);
}

function report(v, rillo, ms) {
  if (v.problems.length) {
    console.error(`NOT HANDED OVER: ${rillo}`);
    v.problems.forEach((p) => console.error(`  - ${p}`));
    return;
  }
  console.log(`verified  Rillo ${rillo}`);
  console.log(`          admin (pause, config, write-offs):  ${v.admin}`);
  console.log(`          wasm admin (migrate):               ${v.wasmAdmin}`);
  console.log(`          both are the ${v.need}-of-${v.total} multisig ${ms}, voters ${v.voters.join(", ")}`);
  console.log(`          ${accountLink(ms)}`);
}

const configArg = args.find((a) => !a.startsWith("--"));
if (!configArg) {
  console.error("usage: node deploy.mjs <config.json> [--check]\n  e.g. node deploy.mjs instantiate.demo.json");
  process.exit(2);
}
const CONFIG_PATH = resolve(configArg);
// instantiate.demo.json -> demo; my-config.json -> my-config
const configName = basename(CONFIG_PATH).replace(/^instantiate\./, "").replace(/\.json$/, "");
if (!/^[a-z0-9-]+$/.test(configName)) throw new Error(`config name "${configName}" must be lowercase letters, digits or dashes`);
const LABEL = `rillo-credit-${VERSION}-${configName}`;
const MS_LABEL = `rillo-admin-2of3-${VERSION}-${configName}`;
const ADMIN_PATH = join(dirname(CONFIG_PATH), `admin.${configName}.json`);

const REQUIRED = [
  "denom", "min_kyc_level", "loan_term_secs", "grace_secs", "autorepay_window_secs", "fee_bps",
  "protocol_fee_bps", "junior_weight_bps", "min_junior_ratio_bps", "limit_ladder", "min_utilization_bps",
  "min_promotion_age_secs", "promotion_cooldown_secs", "max_active_loans", "max_agent_lines", "line_offer_secs", "commitment_denom", "commitment_min_amount",
];

function loadConfig() {
  const msg = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
  const missing = REQUIRED.filter((k) => !(k in msg));
  if (missing.length) throw new Error(`${CONFIG_PATH} is missing ${missing.join(", ")}`);
  // The contract's validate_config is the authority (and the shipped files are
  // covered by contracts/rillo-credit/src/tests.rs); this only catches typos early.
  checkRoles(msg);
  return msg;
}

async function preflight() {
  const ni = await lcd("/cosmos/base/tendermint/v1beta1/node_info");
  const network = ni.default_node_info.network;
  if (network !== CHAIN_ID) throw new Error(`LCD is on ${network}, expected ${CHAIN_ID}`);
  const deps = Object.fromEntries(ni.application_version.build_deps.map((d) => [d.path, d.version]));
  const wasmvm = deps["github.com/CosmWasm/wasmvm"];
  console.log(`chain     ${network} (${ni.application_version.app_name} ${ni.application_version.version})`);
  console.log(`wasmd     ${deps["github.com/CosmWasm/wasmd"]}  wasmvm ${wasmvm}`);
  if (!wasmvm?.startsWith("v1.4.")) console.warn(`WARNING: expected wasmvm v1.4.x; rebuild/recheck for ${wasmvm}`);

  const { minimum_gas_price } = await lcd("/cosmos/base/node/v1beta1/config");
  const perm = (await lcd("/cosmwasm/wasm/v1/codes/params")).params.code_upload_access.permission;
  console.log(`min gas   ${minimum_gas_price}   upload access: ${perm}`);
  if (perm !== "Everybody") console.warn("WARNING: code upload is permissioned; MsgStoreCode needs an allowed address or governance");

  const wasm = readFileSync(WASM);
  const hash = createHash("sha256").update(wasm).digest("hex");
  console.log(`wasm      ${WASM} ${wasm.length} bytes sha256 ${hash}`);

  const msg = loadConfig();
  if (msg.admin) throw new Error(`"admin" must be left empty: the deployer is admin only until it hands over to the multisig`);
  if (!existsSync(ADMIN_PATH)) throw new Error(`no admin config at ${ADMIN_PATH}`);
  const admin = JSON.parse(readFileSync(ADMIN_PATH, "utf8"));
  checkAdminConfig(admin, { underwriter: msg.underwriter, treasury: msg.treasury, keeper: admin.keeper, agent: admin.agent });
  const msWasm = readMultisigWasm(MULTISIG_WASM);
  console.log(`multisig  ${MULTISIG_WASM} ${msWasm.length} bytes (cw3-fixed-multisig v1.1.2, sha256 recorded)`);
  console.log(`admin     2 of ${admin.signers.join(", ")}; proposals open at most ${admin.max_voting_period_secs}s`);
  console.log(`config    ${CONFIG_PATH}`);
  console.log(`label     ${LABEL}`);
  console.log(`terms     loan ${msg.loan_term_secs}s, grace ${msg.grace_secs}s, auto-repay window ${msg.autorepay_window_secs}s, denom ${msg.denom}`);
  console.log(`ladder    ${msg.limit_ladder.join(" / ")} ${msg.denom}`);
  console.log(`fee       ${msg.fee_bps} bps per loan; promotion needs a loan held ${msg.min_promotion_age_secs}s, at most one per ${msg.promotion_cooldown_secs}s`);
  // Node reports e.g. 0.020000000000000000umec; GAS_PRICE overrides it.
  const price = GasPrice.fromString(process.env.GAS_PRICE ?? minimum_gas_price);
  return { wasm, hash, msWasm, price, msg, admin };
}

const { wasm, hash, msWasm, price, msg, admin } = await preflight().catch((e) => {
  console.error(`refused: ${e.message}`);
  process.exit(1);
});
if (check) process.exit(0);

refuseEnvKeys();
const { wallet, address } = await promptWallet(DirectSecp256k1HdWallet, "Deployer");
const client = await SigningCosmWasmClient.connectWithSigner(RPC, wallet, { gasPrice: price });
if ((await client.getChainId()) !== CHAIN_ID) throw new Error("RPC is not on " + CHAIN_ID);
const bal = await client.getBalance(address, price.denom);
console.log(`deployer  ${address}  balance ${bal.amount}${bal.denom}`);
// the deployer is admin only until step 3-4 hand it to the multisig
msg.admin = address;
if (!msg.treasury) msg.treasury = address;
try {
  checkRoles(msg, address);
  checkAdminConfig(admin, { deployer: address, underwriter: msg.underwriter, treasury: msg.treasury, keeper: admin.keeper, agent: admin.agent });
} catch (e) {
  console.error(`refused: ${e.message}`);
  process.exit(1);
}
console.log(`underwriter ${msg.underwriter}`);

// two of the three signers accept the handover; ask for their keys up front
const signers = [];
for (const n of [1, 2]) {
  const s = await promptWallet(DirectSecp256k1HdWallet, `Admin signer (${n} of the 2 needed)`);
  if (!admin.signers.includes(s.address)) throw new Error(`${s.address} is not one of the configured signers`);
  if (signers.some((x) => x.address === s.address)) throw new Error("that signer was already given; the handover needs two different signers");
  signers.push(s);
}
// each signer pays its own fees: top up from the deployer if it holds under 0.01 MEC
const FLOOR = 1_000_000n;
const short = [];
for (const addr of admin.signers) {
  const b = BigInt((await client.getBalance(addr, price.denom)).amount);
  if (b < FLOOR) short.push([addr, FLOOR - b]);
}
if (short.length) {
  const ok = await promptLine(`Send ${short.map(([a, x]) => `${mec(x)} to ${a}`).join(", ")} from the deployer for the signers' fees? [y/N] `);
  if (!/^y/i.test(ok)) process.exit(1);
  for (const [addr, x] of short) {
    const r = await client.sendTokens(address, addr, [{ denom: price.denom, amount: String(x) }], feeFor(200_000, price), "rillo deploy: signer fees");
    console.log(`funded    ${addr} ${mec(x)}  ${txLink(r.transactionHash)}`);
  }
}

// 1. the multisig
let msCode = process.env.MULTISIG_CODE_ID ? Number(process.env.MULTISIG_CODE_ID) : undefined;
if (!msCode) {
  const up = await client.upload(address, msWasm, "auto", "cw3-fixed-multisig v1.1.2");
  msCode = up.codeId;
  console.log(`stored    multisig code_id ${msCode}  ${txLink(up.transactionHash)}`);
}
// a given MULTISIG_CODE_ID must be the pinned build too (audit C2)
const msOnChain = String((await client.getCodeDetails(msCode)).checksum).toLowerCase();
if (msOnChain !== MULTISIG_SHA256) throw new Error(`multisig code ${msCode} has sha256 ${msOnChain}, not cw3-fixed-multisig v1.1.2 (${MULTISIG_SHA256})`);
const msMsg = multisigInstantiate(admin);
const msFee = await estimateFee(client, address, [instantiateMsg(address, msCode, msMsg, MS_LABEL, undefined)], price);
// no wasm admin: nobody can swap the multisig's code
const ms = await client.instantiate(address, msCode, msMsg, MS_LABEL, msFee);
const MULTISIG = ms.contractAddress;
console.log(`multisig  ${MULTISIG}  ${txLink(ms.transactionHash)}`);

// 2. Rillo, with the deployer as both admins until the handover
let codeId = process.env.CODE_ID ? Number(process.env.CODE_ID) : undefined;
if (!codeId) {
  // "auto" simulates and adds a 1.1x margin for uploads; CosmJS gzips the wasm at level 9.
  const up = await client.upload(address, wasm, "auto", `rillo-credit ${VERSION}`);
  codeId = up.codeId;
  console.log(`stored    code_id ${codeId}  gas ${up.gasUsed}`);
  console.log(`          ${txLink(up.transactionHash)}`);
}
const rilloOnChain = String((await client.getCodeDetails(codeId)).checksum).toLowerCase();
if (rilloOnChain !== hash) throw new Error(`Rillo code ${codeId} has sha256 ${rilloOnChain}, not the local wasm's ${hash}`);
// Simulate + 1.4x, with the chain's 10000umec fee floor (see lib.mjs).
const instFee = await estimateFee(client, address, [instantiateMsg(address, codeId, msg, LABEL, address)], price);
const inst = await client.instantiate(address, codeId, msg, LABEL, instFee, { admin: address });
const RILLO = inst.contractAddress;
console.log(`contract  ${RILLO}  gas ${inst.gasUsed}`);
console.log(`          ${txLink(inst.transactionHash)}`);

// 3-5. the handover (multisig.mjs handOver: propose, multisig propose + vote + execute, wasm admin)
async function exec(c, sender, contract, m, memo) {
  const fee = await estimateFee(c, sender, [executeMsg(sender, contract, m)], price);
  const r = await c.execute(sender, contract, m, fee, memo);
  console.log(`          ${memo}: ${txLink(r.transactionHash)}`);
  return r;
}
const [ca, cb] = await Promise.all(signers.map((x) => SigningCosmWasmClient.connectWithSigner(RPC, x.wallet, { gasPrice: price })));
const as = { deployer: [client, address], a: [ca, signers[0].address], b: [cb, signers[1].address] };
await handOver({
  rillo: RILLO,
  multisig: MULTISIG,
  exec: (who, contract, m, memo) => exec(as[who][0], as[who][1], contract, m, memo),
  updateAdmin: async (memo) => {
    const r = await client.updateAdmin(address, RILLO, MULTISIG, feeFor(300_000, price), memo);
    console.log(`          ${memo}: ${txLink(r.transactionHash)}`);
  },
});

// 6. prove the deployer has no power left
const v = await verifyAdmins(client, RILLO, MULTISIG, admin, { rilloSha256: hash });
report(v, RILLO, MULTISIG);
if (v.problems.length) process.exit(1);
const cfg = await client.queryContractSmart(RILLO, { config: {} });
console.log("config   ", JSON.stringify(cfg));
console.log(`\nnext: node ../demo/run.mjs ${RILLO} --dry-run`);
