// Upload and instantiate rillo-credit on ME Hub testnet.
//
//   node deploy.mjs --check     read-only: chain id, VM versions, gas price, wasm
//   MNEMONIC="..." node deploy.mjs
//
// Env (all optional except MNEMONIC for a real deploy):
//   RPC        default https://beta-hub-26657.explorer-testnet.me
//   LCD        default https://beta-hub-1317.explorer-testnet.me
//   WASM       default ../artifacts/rillo_credit.wasm
//   INIT       default ./instantiate.testnet.json
//   CODE_ID    skip the upload and instantiate this code id
//   LABEL      default rillo-credit-v0.1
//
// Admin, underwriter and treasury left empty in INIT are set to the deployer.

import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { SigningCosmWasmClient } from "@cosmjs/cosmwasm-stargate";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { GasPrice } from "@cosmjs/stargate";

const CHAIN_ID = "mechain_400-1";
const PREFIX = "me";
const RPC = process.env.RPC ?? "https://beta-hub-26657.explorer-testnet.me";
const LCD = process.env.LCD ?? "https://beta-hub-1317.explorer-testnet.me";
const WASM = process.env.WASM ?? new URL("../artifacts/rillo_credit.wasm", import.meta.url).pathname;
const INIT = process.env.INIT ?? new URL("./instantiate.testnet.json", import.meta.url).pathname;
const LABEL = process.env.LABEL ?? "rillo-credit-v0.1";

const lcd = async (path) => {
  const r = await fetch(LCD + path);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`);
  return r.json();
};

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
  // Node reports e.g. 0.020000000000000000umec; GAS_PRICE overrides it.
  const price = GasPrice.fromString(process.env.GAS_PRICE ?? minimum_gas_price);
  return { wasm, price };
}

const check = process.argv.includes("--check");
const { wasm, price } = await preflight();
if (check) process.exit(0);

if (!process.env.MNEMONIC) throw new Error("set MNEMONIC (cosmos secp256k1 key, coin type 118) or run with --check");
const wallet = await DirectSecp256k1HdWallet.fromMnemonic(process.env.MNEMONIC, { prefix: PREFIX });
const [{ address }] = await wallet.getAccounts();
const client = await SigningCosmWasmClient.connectWithSigner(RPC, wallet, { gasPrice: price });
if ((await client.getChainId()) !== CHAIN_ID) throw new Error("RPC is not on " + CHAIN_ID);
const bal = await client.getBalance(address, price.denom);
console.log(`deployer  ${address}  balance ${bal.amount}${bal.denom}`);

let codeId = process.env.CODE_ID ? Number(process.env.CODE_ID) : undefined;
if (!codeId) {
  // "auto" simulates and applies a 1.3x margin; CosmJS gzips the wasm.
  const up = await client.upload(address, wasm, "auto", "rillo-credit v0.1");
  codeId = up.codeId;
  console.log(`stored    code_id ${codeId}  tx ${up.transactionHash}  gas ${up.gasUsed}`);
}

const msg = JSON.parse(readFileSync(INIT, "utf8"));
for (const k of ["admin", "underwriter", "treasury"]) if (!msg[k]) msg[k] = address;
const inst = await client.instantiate(address, codeId, msg, LABEL, "auto", { admin: address });
console.log(`contract  ${inst.contractAddress}  tx ${inst.transactionHash}  gas ${inst.gasUsed}`);

const cfg = await client.queryContractSmart(inst.contractAddress, { config: {} }).catch((e) => `(config query failed: ${e.message})`);
console.log("config   ", JSON.stringify(cfg));
