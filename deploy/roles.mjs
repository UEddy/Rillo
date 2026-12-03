// The roles a deploy sets, checked before anything is signed.
//
// Rillo runs with seven separate keys (DEPLOY.md §2): the deployer (admin only
// until it hands both admins to the 2-of-3 multisig), the three multisig signers,
// the underwriter agent, the keeper agent and a test agent. The signers are
// checked in multisig.mjs (checkAdminConfig).
// The underwriter is never left to default: the underwriter agent refuses to run
// with a key that is also the admin (agents/underwriter/run.mjs), so a contract
// whose underwriter is the deployer could never be underwritten by the agent.
import { fromBech32 } from "@cosmjs/encoding";

/** A plain account address on ME Hub: bech32 with prefix "me" and a 20-byte hash. */
export function isMeAddress(a) {
  if (typeof a !== "string" || a !== a.trim() || a !== a.toLowerCase()) return false;
  try {
    const { prefix, data } = fromBech32(a);
    return prefix === "me" && data.length === 20;
  } catch {
    return false;
  }
}

/**
 * Checks the config's roles. Throws with a plain message; returns nothing.
 * `deployer` is passed once the key is loaded; without it only the config is checked.
 */
export function checkRoles(msg, deployer) {
  const u = msg.underwriter;
  if (!u) {
    throw new Error(
      'underwriter is empty. Put the underwriter agent\'s own address in the config ("underwriter": "me1..."). ' +
        "It must be a separate key from the deployer: the underwriter agent refuses to run with the admin's key.",
    );
  }
  if (!isMeAddress(u)) throw new Error(`underwriter "${u}" is not an ME address (me1..., 20-byte account)`);
  for (const k of ["admin", "treasury"]) {
    if (msg[k] && !isMeAddress(msg[k])) throw new Error(`${k} "${msg[k]}" is not an ME address (me1..., 20-byte account)`);
  }
  const admin = msg.admin || deployer;
  if (admin && u === admin) {
    throw new Error(`underwriter ${u} is also the admin. Use the underwriter agent's own key, separate from the deployer's.`);
  }
}
