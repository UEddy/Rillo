// deploy/multisig.mjs: the 2-of-3 admin's settings, messages and the post-handover proof.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkAdminConfig, multisigInstantiate, rilloCall, attrOf, verifyAdmins, readMultisigWasm, isContractAddress, handOver, migrateThroughMultisig, MULTISIG_SHA256, RILLO_SHA256 } from "./multisig.mjs";
import { readFileSync } from "node:fs";

const RILLO_SHA = "5c".repeat(32);

const S = ["me1az7pv0yzamscwveg3375433kmvaxm6cphnqxsw", "me145egs342rzej5v6czcm52yw2cyrrcuzt2nupfe", "me1gyjzh8aw2madfeh80hlr8jcc68plckplhfy6lc"];
const DEPLOYER = "me1pyf505zafcp6qyg9tdn5xyxyhqgsjxzpft6nlz";
const UNDERWRITER = "me1h46k0aa5j90ttfd9rpdhfz0v50m76889hzyc8p";
const KEEPER = "me1qz4gjsjjtdmre0njujs0h7asy7usnhvz3neh96";
const AGENT = "me16nctck3fmcrt2y8e4fpg78hdh2fxqy44f8td6k";
const TREASURY = "me1vmafl8f3s6uuzwnxkqz0eza47v6ecn0t6nw3af";
const RILLO = "me19e7jcqaf2pawye0v7k6n26y955ee8gszn5jp89yewfj6rgj6alrqmamavf";
const MS = "me177zu8nsatqxg7gkpmw9pfncjdrjyy70lt4rpxcwmh7h3n693z4uqd4lkmn";
const ADMIN = { signers: S, threshold: 2, max_voting_period_secs: 3600 };
const ROLES = { deployer: DEPLOYER, underwriter: UNDERWRITER, treasury: TREASURY, keeper: KEEPER, agent: AGENT };

test("a 2-of-3 with separate keys passes", () => {
  assert.equal(checkAdminConfig(ADMIN, ROLES), undefined);
});

test("both admin files name their copy's signers; a blank one is refused", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));
  const inst = read("instantiate.demo.json");
  const demo = read("admin.demo.json");
  assert.equal(demo.threshold, 2);
  // the demo copy's keys are separate testnet keys: every role check passes
  assert.doesNotThrow(() => checkAdminConfig(demo, { underwriter: inst.underwriter, treasury: inst.treasury, keeper: demo.keeper, agent: demo.agent }));
  // the real-terms copy (DEPLOY.md §7): same signers, its own multisig, its own config's roles
  const real = read("admin.testnet.json");
  const instReal = read("instantiate.testnet.json");
  assert.equal(real.threshold, 2);
  assert.doesNotThrow(() => checkAdminConfig(real, { underwriter: instReal.underwriter, treasury: instReal.treasury, keeper: real.keeper, agent: real.agent }));
  const blank = { ...real, signers: ["", "", ""], keeper: "", agent: "" };
  assert.throws(() => checkAdminConfig(blank, {}), /not an ME address/);
  assert.doesNotThrow(() => checkAdminConfig({ ...blank, signers: S }, ROLES));
});

test("wrong signer count, malformed or repeated signers are refused", () => {
  assert.throws(() => checkAdminConfig({ ...ADMIN, signers: S.slice(0, 2) }, ROLES), /exactly 3/);
  assert.throws(() => checkAdminConfig({ ...ADMIN, signers: [...S, DEPLOYER] }, ROLES), /exactly 3/);
  assert.throws(() => checkAdminConfig({ ...ADMIN, signers: [S[0], S[1], S[1]] }, ROLES), /3 different/);
  assert.throws(() => checkAdminConfig({ ...ADMIN, signers: [S[0], S[1], S[2].slice(0, -1) + "q"] }, ROLES), /not an ME address/);
  assert.throws(() => checkAdminConfig({ ...ADMIN, signers: [S[0], S[1], RILLO] }, ROLES), /not an ME address/);
  assert.throws(() => checkAdminConfig(undefined, ROLES), /exactly 3/);
});

test("any threshold but 2 is refused", () => {
  for (const t of [1, 3, "2", 0]) assert.throws(() => checkAdminConfig({ ...ADMIN, threshold: t }, ROLES), /threshold must be 2/, String(t));
});

test("the voting period is bounded", () => {
  for (const v of [0, 59, 30 * 86_400 + 1, 1.5, "3600"]) assert.throws(() => checkAdminConfig({ ...ADMIN, max_voting_period_secs: v }, ROLES), /60 s to 30 days/, String(v));
  assert.doesNotThrow(() => checkAdminConfig({ ...ADMIN, max_voting_period_secs: 60 }, ROLES));
});

test("a signer that is any other role is refused", () => {
  for (const [name, addr] of Object.entries(ROLES)) {
    assert.throws(() => checkAdminConfig({ ...ADMIN, signers: [S[0], S[1], addr] }, ROLES), new RegExp(`the ${name} .* is also a multisig signer`), name);
  }
});

test("the instantiate message matches cw3-fixed-multisig v1.1.2", () => {
  assert.deepEqual(multisigInstantiate(ADMIN), {
    voters: S.map((addr) => ({ addr, weight: 1 })),
    threshold: { absolute_count: { weight: 2 } },
    max_voting_period: { time: 3600 },
  });
});

test("rilloCall wraps a Rillo message as a wasm execute", () => {
  const c = rilloCall(RILLO, { pause: {} });
  assert.equal(c.wasm.execute.contract_addr, RILLO);
  assert.deepEqual(JSON.parse(Buffer.from(c.wasm.execute.msg, "base64").toString()), { pause: {} });
  assert.deepEqual(c.wasm.execute.funds, []);
});

test("attrOf reads only wasm attributes", () => {
  const ev = [{ type: "message", attributes: [{ key: "proposal_id", value: "x" }] }, { type: "wasm", attributes: [{ key: "action", value: "propose" }, { key: "proposal_id", value: "7" }] }];
  assert.equal(attrOf(ev, "proposal_id"), "7");
  assert.equal(attrOf(ev, "missing"), undefined);
});

test("isContractAddress takes only 32-byte addresses", () => {
  assert.equal(isContractAddress(RILLO), true);
  assert.equal(isContractAddress(S[0]), false);
  assert.equal(isContractAddress(undefined), false);
});

test("the multisig wasm must match the recorded sha256", () => {
  const dir = mkdtempSync(join(tmpdir(), "rillo-ms-"));
  const f = join(dir, "x.wasm");
  writeFileSync(f, "not the multisig");
  assert.throws(() => readMultisigWasm(f), /not the recorded/);
});

function chain({ cfgAdmin = MS, wasmAdmin = MS, msAdmin = undefined, weight = 2, total = 3, voters = S, weights = [1, 1, 1], msSha = MULTISIG_SHA256, rilloSha = RILLO_SHA } = {}) {
  return {
    async queryContractSmart(addr, q) {
      if (addr === RILLO && q.config) return { admin: cfgAdmin };
      if (addr === MS && q.threshold) return { absolute_count: { weight, total_weight: total } };
      if (addr === MS && q.list_voters) return { voters: voters.map((addr, i) => ({ addr, weight: weights[i] ?? 1 })) };
      throw new Error("unexpected query");
    },
    async getContract(addr) {
      return { address: addr, codeId: addr === RILLO ? 3 : 7, admin: addr === RILLO ? wasmAdmin : msAdmin };
    },
    async getCodeDetails(id) {
      return { id, checksum: id === 7 ? msSha : rilloSha };
    },
  };
}

test("verifyAdmins passes only when both admins are the 2-of-3 multisig", async () => {
  assert.deepEqual((await verifyAdmins(chain(), RILLO, MS, ADMIN)).problems, []);
  assert.deepEqual((await verifyAdmins(chain(), RILLO, MS, ADMIN, { rilloSha256: RILLO_SHA })).problems, []);
});

test("verifyAdmins catches each way the deployer could keep power", async () => {
  const cases = [
    [{ cfgAdmin: DEPLOYER }, /Rillo's admin is me1pyf/],
    [{ wasmAdmin: DEPLOYER }, /wasm admin \(migrate\) is me1pyf/],
    [{ wasmAdmin: null }, /wasm admin \(migrate\) is none/],
    [{ msAdmin: DEPLOYER }, /multisig itself has a wasm admin/],
    [{ weight: 1 }, /1-of-3, not 2-of-3/],
    [{ total: 2, voters: S.slice(0, 2) }, /2-of-2/],
    [{ voters: [S[0], S[1], DEPLOYER] }, /not the configured signers/],
    [{ weights: [2, 1, 0] }, /each of weight 1/],
    [{ voters: [...S, DEPLOYER], weights: [1, 1, 1, 0] }, /must be 3/],
    [{ msSha: "ab".repeat(32) }, /not cw3-fixed-multisig v1\.1\.2/],
    [{ rilloSha: "cd".repeat(32) }, /not the recorded/],
  ];
  for (const [c, re] of cases) {
    const { problems } = await verifyAdmins(chain(c), RILLO, MS, ADMIN, { rilloSha256: RILLO_SHA });
    assert.ok(problems.some((p) => re.test(p)), `${JSON.stringify(c)}: ${problems.join("; ")}`);
  }
});

test("handOver sends the five steps in order, from the right keys", async () => {
  const log = [];
  const exec = async (who, contract, msg, memo) => {
    log.push([who, contract, Object.keys(msg)[0]]);
    if (msg.propose) {
      const inner = msg.propose.msgs[0].wasm.execute;
      assert.equal(inner.contract_addr, RILLO);
      assert.deepEqual(JSON.parse(Buffer.from(inner.msg, "base64").toString()), { accept_admin: {} });
      return { events: [{ type: "wasm", attributes: [{ key: "proposal_id", value: "4" }] }] };
    }
    if (msg.vote) assert.deepEqual(msg.vote, { proposal_id: 4, vote: "yes" });
    if (msg.execute) assert.deepEqual(msg.execute, { proposal_id: 4 });
    if (msg.propose_admin) assert.deepEqual(msg.propose_admin, { admin: MS });
    assert.ok(memo);
    return { events: [] };
  };
  const id = await handOver({ rillo: RILLO, multisig: MS, exec, updateAdmin: async () => log.push(["deployer", RILLO, "update_admin"]) });
  assert.equal(id, 4);
  assert.deepEqual(log, [
    ["deployer", RILLO, "propose_admin"],
    ["a", MS, "propose"],
    ["b", MS, "vote"],
    ["a", MS, "execute"],
    ["deployer", RILLO, "update_admin"],
  ]);
});

test("handOver stops if the proposal id is missing or a step fails", async () => {
  const noId = async () => ({ events: [] });
  let updated = false;
  await assert.rejects(handOver({ rillo: RILLO, multisig: MS, exec: noId, updateAdmin: async () => (updated = true) }), /no proposal_id/);
  const failVote = async (who, c, msg) => {
    if (msg.vote) throw new Error("chain refused");
    return { events: [{ type: "wasm", attributes: [{ key: "proposal_id", value: "1" }] }] };
  };
  await assert.rejects(handOver({ rillo: RILLO, multisig: MS, exec: failVote, updateAdmin: async () => (updated = true) }), /chain refused/);
  assert.equal(updated, false, "the wasm admin never moves after a failed step");
});

test("migrateThroughMultisig proposes a migrate to the new code, then vote and execute", async () => {
  const log = [];
  const exec = async (who, contract, msg) => {
    log.push([who, contract, Object.keys(msg)[0]]);
    if (msg.propose) {
      const m = msg.propose.msgs[0].wasm.migrate;
      assert.equal(m.contract_addr, RILLO);
      assert.equal(m.new_code_id, 111);
      assert.deepEqual(JSON.parse(Buffer.from(m.msg, "base64").toString()), {});
      return { events: [{ type: "wasm", attributes: [{ key: "proposal_id", value: "7" }] }] };
    }
    if (msg.vote) assert.deepEqual(msg.vote, { proposal_id: 7, vote: "yes" });
    if (msg.execute) assert.deepEqual(msg.execute, { proposal_id: 7 });
    return { events: [], hash: "X" };
  };
  const { id } = await migrateThroughMultisig({ rillo: RILLO, multisig: MS, newCodeId: 111, exec });
  assert.equal(id, 7);
  assert.deepEqual(log, [
    ["a", MS, "propose"],
    ["b", MS, "vote"],
    ["a", MS, "execute"],
  ]);
  await assert.rejects(migrateThroughMultisig({ rillo: RILLO, multisig: MS, newCodeId: 0, exec }), /bad code id/);
  await assert.rejects(migrateThroughMultisig({ rillo: RILLO, multisig: MS, newCodeId: 5, exec: async () => ({ events: [] }) }), /no proposal_id/);
});

test("verifyAdmins refuses without the configured signers", async () => {
  const { problems } = await verifyAdmins(chain(), RILLO, MS, null);
  assert.ok(problems.some((p) => /no list of the 3 configured signers/.test(p)));
});

test("the pinned hashes are the ones DEPLOY.md records", () => {
  const md = readFileSync(new URL("../DEPLOY.md", import.meta.url), "utf8");
  assert.match(MULTISIG_SHA256, /^[0-9a-f]{64}$/);
  assert.match(RILLO_SHA256, /^[0-9a-f]{64}$/);
  assert.ok(md.includes(MULTISIG_SHA256), "DEPLOY.md lacks the multisig hash");
  assert.ok(md.includes(RILLO_SHA256), "DEPLOY.md lacks the Rillo hash");
});
