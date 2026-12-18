import { DECIMALS, SYMBOL } from "../config";

/** umec (string or bigint) -> "0.101" without float rounding. */
export function mecNumber(umec: string | bigint, maxFrac = 4): string {
  const v = typeof umec === "bigint" ? umec : BigInt(umec || "0");
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(DECIMALS);
  const whole = abs / base;
  let frac = (abs % base).toString().padStart(DECIMALS, "0").slice(0, maxFrac).replace(/0+$/, "");
  // never show a non-zero amount as 0
  if (whole === 0n && frac === "" && abs > 0n) frac = "0".repeat(maxFrac - 1) + "1";
  const w = whole.toLocaleString("en-US");
  return `${neg ? "−" : ""}${w}${frac ? "." + frac : ""}`;
}

export const mec = (umec: string | bigint, maxFrac = 4) => `${mecNumber(umec, maxFrac)} ${SYMBOL}`;

/** "0.15" (user input, MEC) -> umec bigint, or null if not a valid positive amount. */
export function parseMec(input: string): bigint | null {
  const t = input.trim().replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(t) || t === "" || t === ".") return null;
  const [w, f = ""] = t.split(".");
  if (f.length > DECIMALS) return null;
  const v = BigInt(w || "0") * 10n ** BigInt(DECIMALS) + BigInt((f + "0".repeat(DECIMALS)).slice(0, DECIMALS) || "0");
  return v;
}

/** cosmwasm Timestamp (nanoseconds as a string) -> ms since epoch. */
export const tsToMs = (ns: string) => Number(BigInt(ns) / 1_000_000n);

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
});
export const when = (ms: number) => dateFmt.format(new Date(ms));

/** 75 -> "1 minute and 15 seconds"; 604800 -> "7 days". Whole units, at most two. */
export function duration(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  const units: [number, string][] = [
    [86_400, "day"],
    [3_600, "hour"],
    [60, "minute"],
    [1, "second"],
  ];
  const parts: string[] = [];
  let rest = s;
  // above two minutes, seconds are noise: a statement shouldn't tick
  const coarse = s >= 120;
  for (const [size, name] of units) {
    if (coarse && size === 1) break;
    const n = Math.floor(rest / size);
    if (n > 0) {
      parts.push(`${n} ${name}${n === 1 ? "" : "s"}`);
      rest -= n * size;
    }
    if (parts.length === 2) break;
  }
  return parts.length ? parts.join(" and ") : "0 seconds";
}

/** "in 4 minutes" / "3 days ago" */
export function relative(ms: number, now = Date.now()): string {
  const d = Math.round((ms - now) / 1000);
  if (Math.abs(d) < 5) return "just now";
  return d > 0 ? `in ${duration(d)}` : `${duration(-d)} ago`;
}

export const shortAddr = (a: string, head = 8, tail = 6) => (a.length > head + tail + 1 ? `${a.slice(0, head)}…${a.slice(-tail)}` : a);

export const pct = (bps: number) => `${(bps / 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;

const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

/** BIP-173 checksum: a typo in any character is caught before the chain is asked. */
function bech32Valid(addr: string): boolean {
  const sep = addr.lastIndexOf("1");
  const hrp = addr.slice(0, sep);
  const values = [...hrp].map((c) => c.charCodeAt(0) >> 5);
  values.push(0, ...[...hrp].map((c) => c.charCodeAt(0) & 31));
  for (const c of addr.slice(sep + 1)) values.push(BECH32.indexOf(c));
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= G[i];
  }
  return chk === 1;
}

export function isMeAddress(s: string): boolean {
  const a = s.trim();
  // 20-byte accounts are 41 chars (me1 + 38); 32-byte contracts are 61 chars.
  return (/^me1[02-9ac-hj-np-z]{38}$/.test(a) || /^me1[02-9ac-hj-np-z]{58}$/.test(a)) && bech32Valid(a);
}
