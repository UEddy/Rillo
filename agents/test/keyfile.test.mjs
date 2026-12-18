// The agent's key from a private file: the same setup for every MCP client, with no
// recovery phrase in any client's config (agents/README.md, "Any MCP client").
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, mkdirSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadKey, loadKeyFile, ENV } from "../lib/keys.mjs";
import { redact, clearSecrets } from "../lib/redact.mjs";

// The all-"abandon" BIP39 test vector; it holds nothing anywhere.
const PHRASE = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const posix = process.platform !== "win32";

function setup() {
  const home = mkdtempSync(join(tmpdir(), "rillo-keyfile-"));
  const repo = join(home, "repo");
  mkdirSync(repo);
  const write = (path, body = `${PHRASE}\n`, mode = 0o600) => {
    writeFileSync(path, body);
    chmodSync(path, mode);
    return path;
  };
  return { home, repo, write, done: () => rmSync(home, { recursive: true, force: true }) };
}

test("key file: a private file outside the repository loads, and its phrase is redacted", async () => {
  clearSecrets();
  const t = setup();
  const file = t.write(join(t.home, "agent-key"));
  const ADDR = (await loadKey("agent", { interactive: false, env: { [ENV.agent]: PHRASE } })).address;
  clearSecrets();
  const { address } = await loadKeyFile("agent", file, { repoRoot: t.repo });
  assert.equal(address, ADDR, "the same address as the same phrase from the variable");
  assert.equal(redact(PHRASE), "[redacted secret]", "registered with the redactor");
  // "~/" is expanded by the server itself: MCP clients pass arguments as written
  const viaHome = await loadKeyFile("agent", "~/agent-key", { home: t.home, repoRoot: t.repo });
  assert.equal(viaHome.address, ADDR);
  // loadKey takes it as an option, the way the MCP server passes --key-file
  const viaLoadKey = await loadKey("agent", { interactive: false, env: {}, keyFile: file, repoRoot: t.repo });
  assert.equal(viaLoadKey.address, ADDR);
  t.done();
  clearSecrets();
});

test("key file: refused when other users could read it, or another user owns it", { skip: !posix && "POSIX permissions only" }, async () => {
  const t = setup();
  for (const mode of [0o644, 0o640, 0o604, 0o660]) {
    const file = t.write(join(t.home, `key-${mode.toString(8)}`), undefined, mode);
    await assert.rejects(loadKeyFile("agent", file, { repoRoot: t.repo }), (e) => /other users/.test(e.message) && e.message.includes(`chmod 600 ${file}`));
  }
  const mine = t.write(join(t.home, "key-owned"));
  await assert.rejects(loadKeyFile("agent", mine, { repoRoot: t.repo, uid: (process.getuid?.() ?? 0) + 1 }), /not owned by the user running the server/);
  t.done();
});

test("key file: refused inside the repository, even through a link from outside", { skip: !posix && "symlinks need privileges on Windows" }, async () => {
  const t = setup();
  const inside = t.write(join(t.repo, "agent-key"));
  await assert.rejects(loadKeyFile("agent", inside, { repoRoot: t.repo }), /inside the repository/);
  const link = join(t.home, "link-to-repo-key");
  symlinkSync(inside, link);
  await assert.rejects(loadKeyFile("agent", link, { repoRoot: t.repo }), /inside the repository/);
  t.done();
});

test("key file: refused when relative, missing, a folder, or too big to be a phrase", async () => {
  const t = setup();
  await assert.rejects(loadKeyFile("agent", "agent-key", { repoRoot: t.repo }), /absolute path or one starting with ~\//);
  await assert.rejects(loadKeyFile("agent", join(t.home, "nope"), { repoRoot: t.repo }), /can't be read/);
  const dir = join(t.home, "a-folder");
  mkdirSync(dir, { mode: 0o700 });
  await assert.rejects(loadKeyFile("agent", dir, { repoRoot: t.repo }), /not a regular file/);
  const big = t.write(join(t.home, "big"), "x".repeat(5000));
  await assert.rejects(loadKeyFile("agent", big, { repoRoot: t.repo }), /too big/);
  t.done();
});

test("key file: a bad file is described by its shape only, never its content", async () => {
  clearSecrets();
  const t = setup();
  const bad = t.write(join(t.home, "bad"), `mnemonic: ${PHRASE}\n`);
  await assert.rejects(loadKeyFile("agent", bad, { repoRoot: t.repo }), (e) => {
    assert.match(e.message, /JSON or a key: value/);
    assert.match(e.message, /put the 12 or 24 words alone in the file/);
    for (const w of ["abandon", "about", "mnemonic"]) assert.ok(!e.message.includes(w), `nothing of the content: ${w}`);
    return true;
  });
  t.done();
  clearSecrets();
});

test("key file: refused when the role's variable is set too, so the key is never ambiguous", async () => {
  const t = setup();
  const file = t.write(join(t.home, "agent-key"));
  await assert.rejects(loadKey("agent", { interactive: false, env: { [ENV.agent]: PHRASE }, keyFile: file, repoRoot: t.repo }), /both a key file and RILLO_AGENT_MNEMONIC/);
  t.done();
});
