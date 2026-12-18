// Rillo's admin: a 2-of-3 cw3-fixed-multisig (cw-plus v1.1.2, unmodified; built by
// scripts/build-multisig.sh). Both admin powers go to it:
//   - Rillo's own admin (pause, config, write-offs, caps): through Rillo's two-step
//     handover, the deployer proposes and the multisig accepts in a proposal;
//   - the wasm admin (migrate): MsgUpdateAdmin from the deployer.
// After that the deployer key has no power, and verifyAdmins proves it from chain.

import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { isMeAddress } from "./roles.mjs";

/** cw3_fixed_multisig.wasm from cw-plus v1.1.2 with optimizer 0.16.1 (DEPLOY.md). */
export const MULTISIG_SHA256 = "abd1ee3b8fd33e4b733841ce3f084f42d99284f32c60d92dbb5018924b512ec2";

/** A contract address on ME Hub: bech32 "me", 32-byte hash. */
export function isContractAddress(a) {
  return typeof a === "string" && /^me1[02-9ac-hj-np-z]{58}$/.test(a);
}

/**
 * Checks the admin settings and every role against each other. Throws a plain message.
 * `roles` are the other keys of the deployment: deployer, underwriter, treasury,
 * keeper and agent. Every signer must be its own key.
 */
export function checkAdminConfig(admin, roles) {
  const { signers, threshold, max_voting_period_secs } = admin ?? {};
  if (!Array.isArray(signers) || signers.length !== 3) throw new Error("admin config needs exactly 3 signers");
  for (const s of signers) if (!isMeAddress(s)) throw new Error(`signer "${s}" is not an ME address (me1..., 20-byte account)`);
  if (new Set(signers).size !== 3) throw new Error("the 3 signers must be 3 different keys");
  if (threshold !== 2) throw new Error("threshold must be 2 (2 of 3)");
  if (!Number.isInteger(max_voting_period_secs) || max_voting_period_secs < 60 || max_voting_period_secs > 30 * 86_400) {
    throw new Error("max_voting_period_secs must be 60 s to 30 days");
  }
  for (const [name, addr] of Object.entries(roles)) {
    if (!addr) continue;
    if (signers.includes(addr)) throw new Error(`the ${name} (${addr}) is also a multisig signer; each signer must be a separate key`);
  }
}

/** cw3-fixed-multisig's InstantiateMsg (contracts/cw3-fixed-multisig/src/msg.rs at v1.1.2). */
export function multisigInstantiate(admin) {
  return {
    voters: admin.signers.map((addr) => ({ addr, weight: 1 })),
    threshold: { absolute_count: { weight: admin.threshold } },
    max_voting_period: { time: admin.max_voting_period_secs },
  };
}

export function readMultisigWasm(path) {
  const wasm = readFileSync(path);
  const sha = createHash("sha256").update(wasm).digest("hex");
  if (sha !== MULTISIG_SHA256) {
    throw new Error(`${path} has sha256 ${sha}, not the recorded ${MULTISIG_SHA256}; rebuild with scripts/build-multisig.sh`);
  }
  return wasm;
}

/** A Rillo ExecuteMsg wrapped as a CosmosMsg for a multisig proposal. */
export const rilloCall = (contract, msg) => ({
  wasm: { execute: { contract_addr: contract, msg: Buffer.from(JSON.stringify(msg)).toString("base64"), funds: [] } },
});

/** The wasm attribute `key` from a tx's events. */
export function attrOf(events, key) {
  for (const e of events ?? []) {
    if (e.type !== "wasm") continue;
    for (const a of e.attributes) if (a.key === key) return a.value;
  }
  return undefined;
}

/**
 * Moves both of Rillo's admin powers from the deployer to the multisig, in order:
 *   1. deployer: Rillo propose_admin { admin: multisig };
 *   2. signer a: multisig propose [Rillo accept_admin] (its own yes vote counts);
 *   3. signer b: multisig vote yes on that proposal (2 of 2 needed: passed);
 *   4. signer a: multisig execute: Rillo's admin is now the multisig;
 *   5. deployer: MsgUpdateAdmin, the wasm admin (migrate) to the multisig.
 * `exec(who, contract, msg, memo)` sends a wasm execute as "deployer", "a" or "b" and
 * returns the tx result; `updateAdmin(memo)` sends step 5. Throws if a step fails or the
 * proposal id is missing, so a half-done handover never reports success.
 */
export async function handOver({ rillo, multisig, exec, updateAdmin }) {
  await exec("deployer", rillo, { propose_admin: { admin: multisig } }, "rillo deploy: propose multisig as admin");
  const prop = await exec(
    "a",
    multisig,
    { propose: { title: "Accept Rillo admin", description: `accept_admin on ${rillo}`, msgs: [rilloCall(rillo, { accept_admin: {} })], latest: null } },
    "rillo deploy: multisig proposes accepting admin",
  );
  const id = Number(attrOf(prop.events, "proposal_id"));
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("the multisig's propose returned no proposal_id");
  await exec("b", multisig, { vote: { proposal_id: id, vote: "yes" } }, "rillo deploy: second signer votes yes");
  await exec("a", multisig, { execute: { proposal_id: id } }, "rillo deploy: multisig executes accept_admin");
  await updateAdmin("rillo deploy: wasm admin to multisig");
  return id;
}

/**
 * Moves Rillo to new code through the multisig, the only wasm admin:
 *   1. signer a: multisig propose [WasmMsg::Migrate { rillo, new_code_id, msg: {} }];
 *   2. signer b: vote yes (2 of 2 needed: passed);
 *   3. signer a: execute: the chain runs Rillo's `migrate`, which refuses foreign state,
 *      downgrades and anything older than 0.3.0 (contract.rs).
 * `exec(who, contract, msg, memo)` as in handOver. Returns { id, executed } (the execute tx).
 */
export async function migrateThroughMultisig({ rillo, multisig, newCodeId, exec }) {
  if (!Number.isSafeInteger(newCodeId) || newCodeId < 1) throw new Error(`bad code id ${newCodeId}`);
  const call = { wasm: { migrate: { contract_addr: rillo, new_code_id: newCodeId, msg: Buffer.from("{}").toString("base64") } } };
  const prop = await exec(
    "a",
    multisig,
    { propose: { title: `Migrate Rillo to code ${newCodeId}`, description: `migrate ${rillo} to code ${newCodeId}`, msgs: [call], latest: null } },
    "rillo deploy: multisig proposes migrate",
  );
  const id = Number(attrOf(prop.events, "proposal_id"));
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("the multisig's propose returned no proposal_id");
  await exec("b", multisig, { vote: { proposal_id: id, vote: "yes" } }, "rillo deploy: second signer votes yes on migrate");
  const executed = await exec("a", multisig, { execute: { proposal_id: id } }, "rillo deploy: multisig executes migrate");
  return { id, executed };
}

/**
 * rillo_credit.wasm 0.4.8 (code 198) with optimizer 0.16.1 (DEPLOY.md §1); --verify checks the chain's copy.
 * 0.3.0 was 4b6ea16d... (code 110), 0.3.1 ae589717... (code 111), 0.4.0 8123f5bb... (code 113),
 * 0.4.1 c8649669... (code 114), 0.4.2 6c9f27b3... (code 120), 0.4.3 d7d8561a... (code 129), 0.4.4 6456bbd4... (code 130), 0.4.5 b2649d74... (code 131),
 * 0.4.6 46286419... (code 132), 0.4.7 007fa657... (code 187).
 */
export const RILLO_SHA256 = "fb0ddaaadd82b8fc1b1da0b192bb0ebf497074ed7a4e39682bbb581c4df1e780";

/** The sha256 (hex) of the code a contract runs, read from chain. */
async function codeSha(client, codeId) {
  const d = await client.getCodeDetails(codeId);
  return String(d.checksum).toLowerCase();
}

/**
 * Reads both admins of `rillo` from chain and checks them against the multisig and the
 * configured signers. Returns {problems, ...}; empty problems means the deployer has no
 * power left. Checks (audit C1, C2, C2b):
 *   - Rillo's config.admin and its wasm admin are the multisig;
 *   - the multisig runs the pinned cw3-fixed-multisig code and has no wasm admin;
 *   - it is absolute_count 2 of 3, with exactly the three configured signers, each weight 1;
 *   - Rillo runs `rilloSha256` (the recorded build), when given.
 */
export async function verifyAdmins(client, rillo, multisig, admin, { rilloSha256 } = {}) {
  const problems = [];
  if (!Array.isArray(admin?.signers) || admin.signers.length !== 3) {
    problems.push("no list of the 3 configured signers to check the multisig's voters against");
  }
  const cfg = await client.queryContractSmart(rillo, { config: {} });
  if (cfg.admin !== multisig) problems.push(`Rillo's admin is ${cfg.admin}, not the multisig ${multisig}`);
  const info = await client.getContract(rillo);
  if (info.admin !== multisig) problems.push(`Rillo's wasm admin (migrate) is ${info.admin ?? "none"}, not the multisig ${multisig}`);
  if (rilloSha256) {
    const got = await codeSha(client, info.codeId);
    if (got !== rilloSha256) problems.push(`Rillo runs code ${info.codeId} with sha256 ${got}, not the recorded ${rilloSha256}`);
  }
  const ms = await client.getContract(multisig);
  if (ms.admin) problems.push(`the multisig itself has a wasm admin (${ms.admin}); it must have none`);
  const msSha = await codeSha(client, ms.codeId);
  if (msSha !== MULTISIG_SHA256) problems.push(`the multisig runs code ${ms.codeId} with sha256 ${msSha}, not cw3-fixed-multisig v1.1.2 (${MULTISIG_SHA256})`);
  const th = await client.queryContractSmart(multisig, { threshold: {} });
  const need = th.absolute_count?.weight;
  const total = th.absolute_count?.total_weight;
  if (need !== 2 || total !== 3) problems.push(`the multisig is ${need}-of-${total}, not 2-of-3`);
  const vs = await client.queryContractSmart(multisig, { list_voters: { limit: 30 } });
  const heavy = vs.voters.filter((v) => v.weight !== 1);
  if (vs.voters.length !== 3 || heavy.length) {
    problems.push(`the multisig's voters must be 3, each of weight 1; it has ${vs.voters.map((v) => `${v.addr} (weight ${v.weight})`).join(", ")}`);
  }
  const voters = vs.voters.map((v) => v.addr).sort();
  if (admin?.signers && JSON.stringify(voters) !== JSON.stringify([...admin.signers].sort())) {
    problems.push(`the multisig's voters (${voters.join(", ")}) are not the configured signers`);
  }
  return { problems, admin: cfg.admin, wasmAdmin: info.admin, need, total, voters };
}
