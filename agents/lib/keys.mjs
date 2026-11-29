// Where each agent's key comes from.
//
// - Interactive use: a hidden prompt (echo off), like deploy/ and demo/.
// - Unattended use: one environment variable per role, filled from a secret
//   (a GitHub Actions secret, or the `env` block of an MCP client's config):
//     RILLO_UNDERWRITER_MNEMONIC, RILLO_KEEPER_MNEMONIC, RILLO_AGENT_MNEMONIC
//   The variable is read once and deleted from process.env straight away, so no
//   child process, crash dump or debug print can see it later.
// - Never from argv, never from a file in the repository, never logged: the
//   phrase is registered with the redactor (lib/redact.mjs) before anything else.
//
// Each role has its own key. The agents check at startup that the key fits the
// role (underwriter = the contract's underwriter; keeper = neither underwriter nor
// admin; MCP = an agent address with a line, not the line's owner).

import { createInterface } from "node:readline";
import { walletFrom } from "./chain.mjs";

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
export async function loadKey(role, { interactive = true, env = process.env, prompt = promptHidden } = {}) {
  for (const k of ["MNEMONIC", "SEED", "SEED_PHRASE", "PRIVATE_KEY"]) {
    if (env[k]) throw new Error(`${k} is set in the environment; Rillo's agents read only their own role's variable (${ENV[role]}). Unset ${k} first.`);
  }
  const name = ENV[role];
  if (!name) throw new Error(`unknown role ${role}`);
  let phrase = env[name];
  if (phrase !== undefined) delete env[name];
  if (!phrase) {
    if (!interactive) throw new Error(`${name} is not set; unattended runs read the ${role} key from that secret`);
    phrase = await prompt(`${role} seed phrase (cosmos secp256k1, coin type 118; input hidden): `);
  }
  try {
    return await walletFrom(phrase);
  } catch {
    // never echo the phrase back, not even in an error
    throw new Error(`the ${role} key is not a valid seed phrase`);
  }
}
