// Redaction for every log line the agents write (CLAUDE.md rule 3, agents/README.md "Keys").
//
// Three layers, applied to every string before it reaches stdout, stderr or a file:
// 1. Exact secrets registered at runtime (the seed phrase or key each agent loaded),
//    in their original form and with whitespace collapsed.
// 2. Anything shaped like a seed phrase: 12, 15, 18, 21 or 24 lowercase words of
//    3 to 8 letters in a row (BIP39 words are 3 to 8 letters).
// 3. Anything shaped like a raw private key: 64 hex characters, with or without 0x.
//
// Addresses (me1...), contract addresses, tx hashes (64 hex, uppercase in Cosmos)
// and ME IDs are public on-chain data and stay readable, except that a 64-hex run
// is redacted whatever its case if it was registered as a secret. Tx hashes are
// printed uppercase by CosmJS and the chain, and a private key is lowercase hex,
// so layer 3 matches lowercase hex only.

const secrets = new Set();

/** Register a secret so that every later log line hides it. */
export function registerSecret(s) {
  if (typeof s !== "string") return;
  const t = s.trim();
  if (t.length < 8) return;
  secrets.add(t);
  secrets.add(t.split(/\s+/).join(" "));
}

/** Forget all registered secrets (tests only). */
export function clearSecrets() {
  secrets.clear();
}

const SEED_RE = /\b(?:[a-z]{3,8}[ \t\n,]+){11,23}[a-z]{3,8}\b/g;
const HEX_KEY_RE = /\b(?:0x)?[0-9a-f]{64}\b/g;

function wordCount(s) {
  return s.trim().split(/[\s,]+/).length;
}

export function redact(input) {
  let s = typeof input === "string" ? input : String(input);
  for (const sec of secrets) {
    if (sec && s.includes(sec)) s = s.split(sec).join("[redacted secret]");
  }
  s = s.replace(SEED_RE, (m) => ([12, 15, 18, 21, 24].includes(wordCount(m)) || wordCount(m) > 12 ? "[redacted seed phrase]" : m));
  s = s.replace(HEX_KEY_RE, "[redacted key]");
  return s;
}

function fmt(args) {
  return args
    .map((a) => {
      if (a instanceof Error) return a.stack ?? a.message;
      if (typeof a === "string") return a;
      try {
        return JSON.stringify(a, (_, v) => (typeof v === "bigint" ? v.toString() : v));
      } catch {
        return String(a);
      }
    })
    .join(" ");
}

/**
 * A logger that redacts. `out` defaults to stdout for the CLI agents; the MCP
 * server passes stderr, because stdout carries the protocol there.
 */
export function makeLog(out = process.stdout) {
  const write = (args) => out.write(redact(fmt(args)) + "\n");
  return {
    info: (...a) => write(a),
    warn: (...a) => write(["warning:", ...a]),
    error: (...a) => write(["error:", ...a]),
  };
}

/** Route uncaught errors through the redactor too, so a crash can't print a key. */
export function guardProcess(log) {
  const die = (e) => {
    log.error(e);
    process.exit(1);
  };
  process.on("uncaughtException", die);
  process.on("unhandledRejection", die);
}
