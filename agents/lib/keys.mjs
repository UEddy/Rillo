// Where each agent's key comes from.
//
// - Interactive use: a hidden prompt (echo off), like deploy/ and demo/.
// - Unattended use: one environment variable per role, filled from a secret
//   (a GitHub Actions secret, or the `env` block of an MCP client's config):
//     RILLO_UNDERWRITER_MNEMONIC, RILLO_KEEPER_MNEMONIC, RILLO_AGENT_MNEMONIC
//   The variable is read once and deleted from process.env straight away, so no
//   child process, crash dump or debug print can see it later.
// - The MCP agent, from any MCP client: a private key file (`--key-file` or
//   RILLO_AGENT_KEY_FILE), so a client's config holds only the file's path, never the
//   phrase. The file must be outside the repository, owned by the user running the
//   server and unreadable by anyone else (chmod 600), like an SSH key.
// - Never from argv, never from a file in the repository, never logged: the
//   phrase is registered with the redactor (lib/redact.mjs) before anything else.
//
// Each role has its own key. The agents check at startup that the key fits the
// role (underwriter = the contract's underwriter; keeper = neither underwriter nor
// admin; MCP = an agent address with a line, not the line's owner).

import { createInterface } from "node:readline";
import { openSync, fstatSync, readSync, closeSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { walletFrom } from "./chain.mjs";

/** The repository this code runs from: a key file may never live inside it. */
const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

export const ENV = {
  underwriter: "RILLO_UNDERWRITER_MNEMONIC",
  keeper: "RILLO_KEEPER_MNEMONIC",
  agent: "RILLO_AGENT_MNEMONIC",
};

/** Read one line from the terminal with echo off. */
export function promptHidden(question, { input = process.stdin, output = process.stderr } = {}) {
  if (!input.isTTY) throw new Error("the key prompt needs an interactive terminal; for unattended use set the role's secret variable");
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input, output, terminal: true });
    let muted = false;
    rl._writeToOutput = (s) => {
      if (!muted || s.includes("\n")) rl.output.write(muted ? "\n" : s);
    };
    rl.on("SIGINT", () => {
      rl.close();
      reject(new Error("cancelled"));
    });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
    muted = true;
  });
}

/**
 * Load the key for a role. `interactive: false` (the MCP server, Actions) reads
 * only the secret variable; otherwise the variable wins if set, else the prompt.
 */
export async function loadKey(role, { interactive = true, env = process.env, prompt = promptHidden, keyFile, repoRoot } = {}) {
  for (const k of ["MNEMONIC", "SEED", "SEED_PHRASE", "PRIVATE_KEY"]) {
    if (env[k]) throw new Error(`${k} is set in the environment; Rillo's agents read only their own role's variable (${ENV[role]}). Unset ${k} first.`);
  }
  const name = ENV[role];
  if (!name) throw new Error(`unknown role ${role}`);
  if (keyFile) {
    if (env[name]) {
      delete env[name];
      throw new Error(`both a key file and ${name} are set; give the ${role} key one way only`);
    }
    return loadKeyFile(role, keyFile, { repoRoot });
  }
  let phrase = env[name];
  if (phrase !== undefined) delete env[name];
  if (!phrase) {
    if (!interactive) throw new Error(`${name} is not set; unattended runs read the ${role} key from that secret`);
    phrase = await prompt(`${role} seed phrase (cosmos secp256k1, coin type 118; input hidden): `);
  }
  try {
    return await walletFrom(phrase);
  } catch {
    // never echo the phrase back, not even in an error: only its shape
    throw new Error(`the ${role} key is not a valid seed phrase (${shapeHint(phrase)}); set ${name} to the 12 or 24 words alone, separated by spaces`);
  }
}

/**
 * What a rejected secret looks like, without any of its content: Actions logs of a
 * public repository are public, so this names only the kind of mistake.
 */
export function shapeHint(phrase) {
  const s = String(phrase).trim();
  if (/^["'`]|["'`]$/.test(s)) return "it starts or ends with a quote mark";
  if (/[{}:]/.test(s)) return "it holds JSON or a key: value pair, not just the words";
  if (/^me1[0-9a-z]{38,}$/.test(s)) return "it is an address, not a seed phrase";
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(s)) return "it is a hex private key; the agents take a seed phrase";
  const words = s.split(/\s+/).filter(Boolean);
  if (![12, 15, 18, 21, 24].includes(words.length)) return `it has ${words.length} words; a seed phrase has 12, 15, 18, 21 or 24`;
  if (words.some((w) => !/^[a-z]+$/.test(w))) return "a word has capitals, digits or punctuation";
  return "a word is not in the BIP39 English list, or the checksum fails";
}

/**
 * Load a role's key from a private file. The path is not a secret, so it may sit in an
 * MCP client's config or arguments; the phrase stays in the file. Refused unless the
 * file is a regular file outside the repository (after following links), owned by
 * this user and closed to everyone else (POSIX mode 600 or stricter), and small
 * enough to be a phrase. Errors name the file and the rule, never the content.
 */
export async function loadKeyFile(role, file, { home = homedir(), repoRoot = REPO_ROOT, uid = process.getuid?.(), platform = process.platform } = {}) {
  let path = String(file ?? "");
  if (path === "~" || path.startsWith("~/")) path = join(home, path.slice(1));
  if (!isAbsolute(path)) throw new Error(`the ${role} key file needs an absolute path or one starting with ~/ (MCP clients start the server from different folders): ${file}`);
  let real;
  try {
    real = realpathSync(path);
  } catch {
    throw new Error(`the ${role} key file can't be read: ${path}`);
  }
  let root;
  try {
    root = realpathSync(repoRoot);
  } catch {
    root = repoRoot;
  }
  const rel = relative(root, real);
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) {
    throw new Error(`the ${role} key file is inside the repository (${path}); keep it outside, for example ~/.rillo/agent-key`);
  }
  // one open, then every check on that same file: nothing can swap it in between
  const fd = openSync(real, "r");
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error(`the ${role} key file is not a regular file: ${path}`);
    if (platform !== "win32") {
      if ((st.mode & 0o077) !== 0) throw new Error(`the ${role} key file can be read or changed by other users; run: chmod 600 ${path}`);
      if (uid !== undefined && st.uid !== uid) throw new Error(`the ${role} key file is not owned by the user running the server: ${path}`);
    }
    if (st.size > 1024) throw new Error(`the ${role} key file is too big to hold only a seed phrase: ${path}`);
    const buf = Buffer.alloc(st.size);
    const n = st.size ? readSync(fd, buf, 0, st.size, 0) : 0;
    const phrase = buf.subarray(0, n).toString("utf8");
    buf.fill(0);
    try {
      return await walletFrom(phrase);
    } catch {
      throw new Error(`the ${role} key file is not a valid seed phrase (${shapeHint(phrase)}); put the 12 or 24 words alone in the file`);
    }
  } finally {
    closeSync(fd);
  }
}
