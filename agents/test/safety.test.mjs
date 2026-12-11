// Keys and logs: redaction, where keys may come from, units and the fee floor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { redact, registerSecret, clearSecrets, makeLog } from "../lib/redact.mjs";
import { loadKey, ENV } from "../lib/keys.mjs";
import { feeFor, MIN_FEE_UMEC, cleanChainError } from "../lib/chain.mjs";
import { parse, show, feeOf, duration } from "../lib/units.mjs";

// A throwaway BIP39 phrase (all-"abandon" test vector); it holds nothing anywhere.
const PHRASE = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const ADDR = "me1pyf505zafcp6qyg9tdn5xyxyhqgsjxzpft6nlz";
const TX = "79AEE9C05920A15A8F1C2B3D4E5F60718293A4B5C6D7E8F90A1B2C3D4E5F6071";

test("a registered secret is hidden in every form", () => {
  clearSecrets();
  registerSecret(`  ${PHRASE.replace(/ /g, "   ")}  `);
  assert.equal(redact(`key: ${PHRASE}`), "key: [redacted secret]");
  assert.ok(!redact(`x ${PHRASE.replace(/ /g, "   ")} y`).includes("abandon about"));
  clearSecrets();
});

test("an unregistered seed phrase is still hidden by its shape (12 and 24 words)", () => {
  clearSecrets();
  assert.equal(redact(`phrase: ${PHRASE}`), "phrase: [redacted seed phrase]");
  // safety first: a lowercase word right before the phrase is swallowed with it
  assert.equal(redact(`oops ${PHRASE}`), "[redacted seed phrase]");
  const p24 = Array(23).fill("zoo").concat("wrong").join(" ");
  assert.equal(redact(p24), "[redacted seed phrase]");
});

test("a raw private key is hidden; addresses, tx hashes and ordinary text are not", () => {
  const hex = "a".repeat(64);
  assert.equal(redact(`priv ${hex}`), "priv [redacted key]");
  assert.equal(redact(`priv 0x${hex}`), "priv [redacted key]");
  const line = `sent ${TX} from ${ADDR}: auto-repay loan 7 from its vault`;
  assert.equal(redact(line), line);
  const prose = "the keeper found two loans in the window and one loan past its grace";
  assert.equal(redact(prose), prose);
});

test("the logger redacts what it writes, errors included", () => {
  clearSecrets();
  const out = [];
  const log = makeLog({ write: (s) => out.push(s) });
  registerSecret(PHRASE);
  log.info("loaded", { phrase: PHRASE });
  log.error(new Error(`bad key ${PHRASE}`));
  assert.ok(out.every((s) => !s.includes("abandon")), out.join(""));
  clearSecrets();
});

test("keys: the role's variable is read once and removed; the phrase is never echoed", async () => {
  clearSecrets();
  const env = { [ENV.keeper]: PHRASE };
  const { address } = await loadKey("keeper", { interactive: false, env });
  assert.match(address, /^me1/);
  assert.equal(env[ENV.keeper], undefined, "deleted from the environment");
  assert.equal(redact(PHRASE), "[redacted secret]", "registered with the redactor");
  await assert.rejects(loadKey("keeper", { interactive: false, env: { [ENV.keeper]: "not a phrase at all" } }), (e) => !e.message.includes("not a phrase") && /not a valid seed phrase/.test(e.message));
  await assert.rejects(loadKey("keeper", { interactive: false, env: {} }), /RILLO_KEEPER_MNEMONIC is not set/);
  // a rejected secret is described by its shape only, never its content
  const shapes = [
    [`"${PHRASE}"`, /quote mark/],
    [`mnemonic: ${PHRASE}`, /JSON or a key: value/],
    ["me1vme9jyxeafgqksryhs0z7kqrm4l6ev3plnrcse", /an address/],
    ["0x" + "ab".repeat(32), /hex private key/],
    [Array(23).fill("abandon").join(" "), /has 23 words/],
    [PHRASE.replace(/^\S+/, "Zebra"), /capitals/],
  ];
  for (const [bad, why] of shapes) {
    clearSecrets();
    await assert.rejects(loadKey("keeper", { interactive: false, env: { [ENV.keeper]: bad } }), (e) => {
      assert.match(e.message, why);
      assert.match(e.message, /set RILLO_KEEPER_MNEMONIC to the 12 or 24 words alone/);
      for (const w of ["abandon", "about", "Zebra", "vme9jy", "abab"]) assert.ok(!e.message.includes(w), `nothing of the secret: ${w}`);
      return true;
    });
  }
  await assert.rejects(loadKey("keeper", { env: { MNEMONIC: PHRASE } }), /MNEMONIC is set/);
  const prompted = await loadKey("agent", { env: {}, prompt: async () => PHRASE });
  assert.equal(prompted.address, address, "same phrase, same address, from the prompt");
  clearSecrets();
});

test("fee floor: never below 10000 umec, else gas x price rounded up", () => {
  const price = { amount: "0.02", denom: "umec" };
  assert.equal(feeFor(200_000, price).amount[0].amount, String(MIN_FEE_UMEC));
  assert.equal(feeFor(500_001, price).amount[0].amount, "10001");
  assert.equal(feeFor(1_000_000, price).amount[0].amount, "20000");
  assert.equal(feeFor(100, { amount: "0.5", denom: "uusdt" }).amount[0].amount, "50", "the floor is ME's umec floor only");
});

test("units: base and display never mix", () => {
  assert.equal(parse("0.05", "umec"), 5_000_000n);
  assert.equal(parse("150", "uusdt"), 150_000_000n);
  assert.throws(() => parse("0.000000001", "umec"), /more than 8 decimals/);
  assert.throws(() => parse("-1", "umec"));
  assert.throws(() => parse("1e3", "umec"));
  assert.equal(show(5_050_000n, "umec"), "0.0505 MEC");
  assert.equal(show(150_000_000n, "uusdt"), "150 USDT");
  assert.equal(feeOf(5_000_000n, 100), 50_000n);
  assert.equal(duration(1_209_600), "14 days");
  assert.equal(duration(600), "10 minutes");
});

test("chain errors come back in the contract's own words", () => {
  const e = new Error("Query failed with (6): rpc error: code = Unknown desc = failed to execute message; message index: 0: credit is frozen for this ME ID until defaulted debt is repaid: execute wasm contract failed [CosmWasm/wasmd@v0.43.0/x/wasm/keeper/keeper.go:409] With gas wanted: '0' and gas used: '1': unknown request");
  assert.equal(cleanChainError(e), "credit is frozen for this ME ID until defaulted debt is repaid");
});
