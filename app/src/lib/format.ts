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

/** 75 -> "1 minute 15 seconds"; 604800 -> "7 days". Whole units, at most two. */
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
  return parts.length ? parts.join(" ") : "0 seconds";
}

/** "in 4 minutes" / "3 days ago" */
export function relative(ms: number, now = Date.now()): string {
  const d = Math.round((ms - now) / 1000);
  if (Math.abs(d) < 5) return "just now";
  return d > 0 ? `in ${duration(d)}` : `${duration(-d)} ago`;
}

export const shortAddr = (a: string, head = 8, tail = 6) => (a.length > head + tail + 1 ? `${a.slice(0, head)}…${a.slice(-tail)}` : a);

export const pct = (bps: number) => `${(bps / 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;

export function isMeAddress(s: string): boolean {
  // 20-byte accounts are 41 chars (me1 + 38); 32-byte contracts are 61 chars.
  return /^me1[02-9ac-hj-np-z]{38}$/.test(s.trim()) || /^me1[02-9ac-hj-np-z]{58}$/.test(s.trim());
}
