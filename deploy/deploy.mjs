// Upload and instantiate rillo-credit on ME Hub testnet.
//
//   node deploy.mjs <config.json> --check   read-only: chain id, VM versions, gas price, wasm, config
//   node deploy.mjs <config.json>           prompts for the deployer seed phrase (hidden input)
//
//   node deploy.mjs instantiate.demo.json      demo copy (10-minute terms), label rillo-credit-v0.2-demo
//   node deploy.mjs instantiate.testnet.json   real settings (14-day terms), label rillo-credit-v0.2-testnet
//
// Each config gets its own contract label, so the demo copy and the real
// settings never share an instance.
//
// Env (all optional):
//   RPC, LCD   testnet endpoints (see lib.mjs)
//   WASM       default ../artifacts/rillo_credit.wasm
//   CODE_ID    skip the upload and instantiate this code id
//   GAS_PRICE  default: the node's minimum gas price
//
// Admin and treasury left empty in the config are set to the deployer. The underwriter
// must be set to the underwriter agent's own address: an empty one, or one equal to the
// admin, is refused before anything is signed (roles.mjs, DEPLOY.md §2).

import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { createHash } from "node:crypto";
import {
  CHAIN_ID,
  RPC,
  SigningCosmWasmClient,
  DirectSecp256k1HdWallet,
  GasPrice,
  lcd,
  txLink,
  accountLink,
  estimateFee,
  instantiateMsg,
  promptWallet,
  refuseEnvKeys,
} from "./lib.mjs";
import { checkRoles } from "./roles.mjs";

const WASM = process.env.WASM ?? new URL("../artifacts/rillo_credit.wasm", import.meta.url).pathname;
const VERSION = "v0.2";

const args = process.argv.slice(2);
const check = args.includes("--check");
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
  console.log(`config    ${CONFIG_PATH}`);
  console.log(`label     ${LABEL}`);
  console.log(`terms     loan ${msg.loan_term_secs}s, grace ${msg.grace_secs}s, auto-repay window ${msg.autorepay_window_secs}s, denom ${msg.denom}`);
  console.log(`ladder    ${msg.limit_ladder.join(" / ")} ${msg.denom}`);
  console.log(`fee       ${msg.fee_bps} bps per loan; promotion needs a loan held ${msg.min_promotion_age_secs}s, at most one per ${msg.promotion_cooldown_secs}s`);
  // Node reports e.g. 0.020000000000000000umec; GAS_PRICE overrides it.
  const price = GasPrice.fromString(process.env.GAS_PRICE ?? minimum_gas_price);
  return { wasm, price, msg };
}

const { wasm, price, msg } = await preflight().catch((e) => {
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
try {
  checkRoles(msg, address);
} catch (e) {
  console.error(`refused: ${e.message}`);
  process.exit(1);
}
console.log(`underwriter ${msg.underwriter}`);

let codeId = process.env.CODE_ID ? Number(process.env.CODE_ID) : undefined;
if (!codeId) {
  // "auto" simulates and adds a 1.1x margin for uploads; CosmJS gzips the wasm at level 9.
  const up = await client.upload(address, wasm, "auto", `rillo-credit ${VERSION}`);
  codeId = up.codeId;
  console.log(`stored    code_id ${codeId}  gas ${up.gasUsed}`);
  console.log(`          ${txLink(up.transactionHash)}`);
}

for (const k of ["admin", "treasury"]) if (!msg[k]) msg[k] = address;
// Simulate + 1.4x, with the chain's 10000umec fee floor (see lib.mjs).
const instFee = await estimateFee(client, address, [instantiateMsg(address, codeId, msg, LABEL, address)], price);
const inst = await client.instantiate(address, codeId, msg, LABEL, instFee, { admin: address });
console.log(`contract  ${inst.contractAddress}  gas ${inst.gasUsed}`);
console.log(`          ${txLink(inst.transactionHash)}`);
console.log(`          ${accountLink(inst.contractAddress)}`);

const cfg = await client.queryContractSmart(inst.contractAddress, { config: {} }).catch((e) => `(config query failed: ${e.message})`);
console.log("config   ", JSON.stringify(cfg));
console.log(`\nnext: node ../demo/run.mjs ${inst.contractAddress} --dry-run`);
