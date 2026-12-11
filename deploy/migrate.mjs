#!/usr/bin/env node
// Move a deployed Rillo to the recorded build, through its 2-of-3 multisig.
//
//   node deploy/migrate.mjs <rillo contract> <admin.json> [--check]
//
// 1. Checks, with no keys: the local artifacts/rillo_credit.wasm is the recorded build
//    (multisig.mjs RILLO_SHA256), and Rillo's admins are the multisig (verifyAdmins).
// 2. The deployer uploads the wasm (CODE_ID=<n> reuses an upload with the same sha256).
// 3. Two signers: propose WasmMsg::Migrate in the multisig, vote, execute
//    (multisig.mjs migrateThroughMultisig). The deployer has no power here: it only pays
//    for the upload.
// 4. Reads the chain back: Rillo runs the new code, its cw2 version is the new one, and both
//    admins are still the multisig. Writes demo/runs/<rillo>.migrate-<version>.{json,md}
//    (the 0.3.1 upgrade, run before versioned names, is demo/runs/<rillo>.migrate.{json,md}).
//
// Keys are read at hidden prompts only (lib.mjs). Testnet only, like every key here.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import {
  CHAIN_ID,
  RPC,
  SigningCosmWasmClient,
  CosmWasmClient,
  DirectSecp256k1HdWallet,
  GasPrice,
  txLink,
  accountLink,
  promptWallet,
  promptLine,
  refuseEnvKeys,
  estimateFee,
  executeMsg,
} from "./lib.mjs";
import { checkAdminConfig, verifyAdmins, isContractAddress, migrateThroughMultisig, attrOf, RILLO_SHA256 } from "./multisig.mjs";

const [RILLO, adminPath] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const check = process.argv.includes("--check");
if (!isContractAddress(RILLO ?? "") || !adminPath) {
  console.error("usage: node deploy/migrate.mjs <rillo contract> <admin.json> [--check]");
  process.exit(2);
}
const WASM = process.env.WASM ?? new URL("../artifacts/rillo_credit.wasm", import.meta.url).pathname;
const admin = JSON.parse(readFileSync(resolve(adminPath), "utf8"));
checkAdminConfig(admin, {});

const wasm = readFileSync(WASM);
const VERSION = readFileSync(new URL("../contracts/rillo-credit/Cargo.toml", import.meta.url), "utf8").match(/^version = "([^"]+)"/m)[1];
const hash = createHash("sha256").update(wasm).digest("hex");
if (hash !== RILLO_SHA256) {
  console.error(`refused: ${WASM} has sha256 ${hash}, not the recorded build ${RILLO_SHA256} (DEPLOY.md §1)`);
  process.exit(1);
}

const reader = await CosmWasmClient.connect(RPC);
if ((await reader.getChainId()) !== CHAIN_ID) throw new Error("RPC is not on " + CHAIN_ID);
const cw2 = async () => JSON.parse(Buffer.from(await reader.queryContractRaw(RILLO, Buffer.from("contract_info"))).toString());
const info = await reader.getContract(RILLO);
const MULTISIG = info.admin;
const pre = await verifyAdmins(reader, RILLO, MULTISIG, admin);
if (pre.problems.length) {
  console.error(`refused: ${pre.problems.join("; ")}`);
  process.exit(1);
}
const from = await cw2();
console.log(`rillo     ${RILLO}  code ${info.codeId}  ${from.contract} ${from.version}`);
console.log(`multisig  ${MULTISIG}  (both admins; 2 of ${pre.voters.join(", ")})`);
console.log(`wasm      ${WASM}  ${wasm.length} bytes  sha256 ${hash} (recorded build)`);
if (check) process.exit(0);

refuseEnvKeys();
const price = GasPrice.fromString(process.env.GAS_PRICE ?? "0.02umec");
const steps = [];
const note = (id, title, hash, result) => {
  steps.push({ id, title, hash, result });
  console.log(`  ${title}: ${result}`);
  console.log(`     ${txLink(hash)}`);
};

let codeId = process.env.CODE_ID ? Number(process.env.CODE_ID) : undefined;
const signers = [];
for (const n of [1, 2]) {
  const s = await promptWallet(DirectSecp256k1HdWallet, `Admin signer (${n} of the 2 needed)`);
  if (!admin.signers.includes(s.address)) throw new Error(`${s.address} is not one of the configured signers`);
  if (signers.some((x) => x.address === s.address)) throw new Error("that signer was already given; a migrate needs two different signers");
  signers.push(s);
}
if (!codeId) {
  const d = await promptWallet(DirectSecp256k1HdWallet, "Deployer (pays for the upload only)");
  const dc = await SigningCosmWasmClient.connectWithSigner(RPC, d.wallet, { gasPrice: price });
  if ((await promptLine(`Upload ${wasm.length} bytes and migrate ${RILLO}? [y/N] `)).trim().toLowerCase() !== "y") process.exit(1);
  const up = await dc.upload(d.address, wasm, "auto", `rillo-credit v${VERSION}`);
  codeId = up.codeId;
  note("upload", `Deployer uploads rillo-credit ${VERSION} (code ${codeId})`, up.transactionHash, `code ${codeId}, sha256 ${hash.slice(0, 8)}…`);
} else if ((await promptLine(`Migrate ${RILLO} to code ${codeId}? [y/N] `)).trim().toLowerCase() !== "y") process.exit(1);
const onChain = String((await reader.getCodeDetails(codeId)).checksum).toLowerCase();
if (onChain !== hash) throw new Error(`code ${codeId} has sha256 ${onChain}, not ${hash}`);

const clients = await Promise.all(signers.map((x) => SigningCosmWasmClient.connectWithSigner(RPC, x.wallet, { gasPrice: price })));
const as = { a: [clients[0], signers[0].address], b: [clients[1], signers[1].address] };
const titles = { propose: "Signer 1 proposes the migrate in the multisig", vote: "Signer 2 votes yes: 2 of 3, passed", execute: "The multisig executes: Rillo runs the new code" };
const { id, executed } = await migrateThroughMultisig({
  rillo: RILLO,
  multisig: MULTISIG,
  newCodeId: codeId,
  exec: async (who, contract, m, memo) => {
    const [c, sender] = as[who];
    const fee = await estimateFee(c, sender, [executeMsg(sender, contract, m)], price);
    const r = await c.execute(sender, contract, m, fee, memo);
    const k = Object.keys(m)[0];
    const result =
      k === "propose" ? `proposal ${attrOf(r.events, "proposal_id")}` : k === "vote" ? "passed" : `migrated ${attrOf(r.events, "from")} -> ${attrOf(r.events, "to")}`;
    note(`migrate_${k}`, titles[k], r.transactionHash, result);
    return r;
  },
});

const after = await reader.getContract(RILLO);
const to = await cw2();
const v = await verifyAdmins(reader, RILLO, MULTISIG, admin, { rilloSha256: hash });
const problems = [...v.problems];
if (after.codeId !== codeId) problems.push(`Rillo runs code ${after.codeId}, not ${codeId}`);
console.log(`after     code ${after.codeId}  ${to.contract} ${to.version}  admins: ${v.problems.length ? "PROBLEM" : "both the multisig"}`);

const rec = {
  contract: RILLO,
  chain: CHAIN_ID,
  finished: new Date().toISOString(),
  multisig: MULTISIG,
  proposal: id,
  from: { code: info.codeId, version: from.version },
  to: { code: codeId, version: to.version, sha256: hash },
  steps,
  executed: executed.transactionHash,
  problems,
};
mkdirSync(new URL("../demo/runs/", import.meta.url), { recursive: true });
const name = `${RILLO}.migrate-${to.version}`;
const base = new URL(`../demo/runs/${name}`, import.meta.url).pathname;
writeFileSync(`${base}.json`, JSON.stringify(rec, null, 2) + "\n");
writeFileSync(
  `${base}.md`,
  [
    `# Rillo migrated through its multisig on ${CHAIN_ID}`,
    "",
    `Contract: [${RILLO}](${accountLink(RILLO)})`,
    `Multisig (both admins): [${MULTISIG}](${accountLink(MULTISIG)})`,
    `Finished: ${rec.finished}`,
    "",
    `Code ${info.codeId} (${from.version}) -> code ${codeId} (${to.version}, sha256 \`${hash}\`). Run by \`node deploy/migrate.mjs\`.`,
    "",
    "| # | Step | Result | Tx |",
    "|---|------|--------|----|",
    ...steps.map((s, i) => `| ${i + 1} | ${s.title} | ${s.result} | [${s.hash.slice(0, 10)}...](${txLink(s.hash)}) |`),
    "",
    problems.length ? `Read back: PROBLEMS: ${problems.join("; ")}` : "Read back from chain: Rillo runs the new code; its admin and its wasm admin are still the 2-of-3 multisig.",
    "",
  ].join("\n"),
);
console.log(`record    demo/runs/${name}.md`);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
