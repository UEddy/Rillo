// Third hostile audit: the 2-of-3 admin handover's off-chain checks. Every test here
// FAILS on the current code and shows one finding (see contracts/rillo-credit/src/
// tests_audit3.rs for the on-chain side). Proofs only; nothing is fixed here.
//
//   cd deploy && node --test audit3.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyAdmins, MULTISIG_SHA256 } from "./multisig.mjs";

const S = ["me1az7pv0yzamscwveg3375433kmvaxm6cphnqxsw", "me145egs342rzej5v6czcm52yw2cyrrcuzt2nupfe", "me1gyjzh8aw2madfeh80hlr8jcc68plckplhfy6lc"];
const DEPLOYER = "me1pyf505zafcp6qyg9tdn5xyxyhqgsjxzpft6nlz";
const RILLO = "me19e7jcqaf2pawye0v7k6n26y955ee8gszn5jp89yewfj6rgj6alrqmamavf";
const MS = "me177zu8nsatqxg7gkpmw9pfncjdrjyy70lt4rpxcwmh7h3n693z4uqd4lkmn";
const ADMIN = { signers: S, threshold: 2, max_voting_period_secs: 3600 };

/**
 * A CosmWasmClient double answering what the real chain answers for a handed-over Rillo.
 * `weights`: the voters' weights as the real cw3-fixed-multisig 1.1.2 list_voters
 * returns them; `msCodeId` / `checksum`: the multisig's code as getContract /
 * getCodeDetails return it.
 */
function chain({ weights = [1, 1, 1], voters = S, msCodeId = 7, checksum = MULTISIG_SHA256 } = {}) {
  const total = weights.reduce((a, b) => a + b, 0);
  return {
    async queryContractSmart(addr, q) {
      if (addr === RILLO && q.config) return { admin: MS };
      if (addr === MS && q.threshold) return { absolute_count: { weight: 2, total_weight: total } };
      if (addr === MS && q.list_voters) return { voters: voters.map((a, i) => ({ addr: a, weight: weights[i] })) };
      throw new Error("unexpected query");
    },
    async getContract(addr) {
      return { address: addr, codeId: addr === MS ? msCodeId : 3, admin: addr === RILLO ? MS : undefined };
    },
    async getCodeDetails(id) {
      return { id, checksum: id === msCodeId ? checksum : "00".repeat(32) };
    },
  };
}

// C1. A real cw3-fixed-multisig 1.1.2 instantiated with weights 2/1/0 reads back as
// absolute_count {weight 2, total_weight 3} with the three configured signers, so
// verifyAdmins (multisig.mjs:103-120) passes it, but signer 1 alone passes every proposal
// (tests_audit3.rs c1_...). SECURITY.md promises "three signers of weight 1".
test("C1: verifyAdmins refuses a multisig whose voters don't all weigh 1", async () => {
  const { problems } = await verifyAdmins(chain({ weights: [2, 1, 0] }), RILLO, MS, ADMIN);
  assert.ok(problems.length > 0, "verifyAdmins certified a multisig in which signer 1 alone holds the threshold");
});

// C2. verifyAdmins never asks what code the multisig runs. Any contract answering the two
// queries like a 2-of-3 cw3 passes (tests_audit3.rs c2_... shows one that obeys the
// deployer alone). The pinned MULTISIG_SHA256 is checked only on the local file before
// upload (readMultisigWasm), not on chain, and not at all with MULTISIG_CODE_ID.
test("C2: verifyAdmins refuses a multisig whose on-chain code is not the pinned cw3", async () => {
  const fake = chain({ msCodeId: 99, checksum: "ab".repeat(32) });
  let askedForCode = false;
  const spy = { ...fake, getCodeDetails: async (id) => ((askedForCode = true), fake.getCodeDetails(id)) };
  const { problems } = await verifyAdmins(spy, RILLO, MS, ADMIN);
  assert.ok(askedForCode && problems.length > 0, "verifyAdmins passed a multisig without checking its code against MULTISIG_SHA256");
});

// C2b. `node deploy.mjs --verify <rillo>` with no admin file (allowed, deploy.mjs:72-80)
// skips the voter check entirely: a 2-of-3 whose voters are the deployer and two of its
// own keys prints "verified".
test("C2b: verify without the signer list does not certify arbitrary voters", async () => {
  const { problems } = await verifyAdmins(chain({ voters: [DEPLOYER, S[1], S[2]] }), RILLO, MS, null);
  assert.ok(problems.length > 0, "verifyAdmins with no admin config accepted any three voters (here the deployer)");
});

// C6. The multisig build is not pinned by anything that runs: build-multisig.sh only
// prints the sha256, it never compares it with MULTISIG_SHA256; CI (contract.yml) runs
// the script and uploads whatever it built, and never runs the deploy tests
// (roles.test.mjs, multisig.test.mjs) at all.
test("C6: the multisig build script and CI check the recorded sha256", () => {
  const sh = readFileSync(new URL("../scripts/build-multisig.sh", import.meta.url), "utf8");
  const ci = readFileSync(new URL("../.github/workflows/contract.yml", import.meta.url), "utf8");
  const scriptPins = sh.includes(MULTISIG_SHA256) || /MULTISIG_SHA256/.test(sh);
  const ciRunsDeployTests = /node --test|npm (run )?test/.test(ci) && /deploy/.test(ci);
  assert.ok(scriptPins, "scripts/build-multisig.sh never compares the built wasm with the recorded sha256");
  assert.ok(ciRunsDeployTests, ".github/workflows/contract.yml never runs deploy/*.test.mjs");
});
