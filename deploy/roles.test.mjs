// deploy/roles.mjs: the underwriter is never empty, never malformed, never the admin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRoles, isMeAddress } from "./roles.mjs";

// Addresses from the app's typed mock (app/src/contract/mock.ts): valid me1 accounts.
const UNDERWRITER = "me1h46k0aa5j90ttfd9rpdhfz0v50m76889hzyc8p";
const DEPLOYER = "me1pyf505zafcp6qyg9tdn5xyxyhqgsjxzpft6nlz";

test("an empty underwriter is refused, in --check too", () => {
  assert.throws(() => checkRoles({ underwriter: "" }), /underwriter is empty/);
  assert.throws(() => checkRoles({}), /underwriter is empty/);
});

test("a malformed underwriter is refused", () => {
  for (const u of ["me1", "cosmos1h46k0aa5j90ttfd9rpdhfz0v50m76889hzyc8p", UNDERWRITER.toUpperCase(), ` ${UNDERWRITER}`, UNDERWRITER.slice(0, -1) + "q"])
    assert.throws(() => checkRoles({ underwriter: u }), /not an ME address/, u);
});

test("an underwriter equal to the admin or the deployer is refused", () => {
  assert.throws(() => checkRoles({ underwriter: DEPLOYER }, DEPLOYER), /also the admin/);
  assert.throws(() => checkRoles({ underwriter: UNDERWRITER, admin: UNDERWRITER }), /also the admin/);
});

test("a separate underwriter passes", () => {
  assert.equal(checkRoles({ underwriter: UNDERWRITER }), undefined);
  assert.equal(checkRoles({ underwriter: UNDERWRITER }, DEPLOYER), undefined);
  assert.equal(checkRoles({ underwriter: UNDERWRITER, admin: DEPLOYER, treasury: DEPLOYER }, DEPLOYER), undefined);
});

test("a malformed admin or treasury is refused", () => {
  assert.throws(() => checkRoles({ underwriter: UNDERWRITER, treasury: "me1nope" }), /treasury/);
  assert.throws(() => checkRoles({ underwriter: UNDERWRITER, admin: "x" }), /admin/);
});

test("both configs name their own underwriter; a config with none is refused", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));
  const demo = read("instantiate.demo.json");
  assert.equal(demo.admin, "", "admin stays empty: the deployer, until the handover");
  assert.equal(checkRoles(demo), undefined);
  assert.notEqual(demo.underwriter, demo.treasury);
  const real = read("instantiate.testnet.json");
  assert.equal(real.admin, "", "admin stays empty: the deployer, until the handover");
  assert.equal(checkRoles(real), undefined);
  assert.notEqual(real.underwriter, real.treasury);
  assert.throws(() => checkRoles({ ...real, underwriter: "" }), /underwriter is empty/);
});

test("isMeAddress", () => {
  assert.ok(isMeAddress(UNDERWRITER));
  assert.ok(!isMeAddress(null));
});
