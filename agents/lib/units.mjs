// Amounts. The chain counts base units (umec, uusdt); people read display units
// (MEC, USDT). The two never mix: inputs are parsed to base units once, as bigint,
// and every number shown to a person is formatted from base units.

// Decimals: MEC has 8 (1 MEC = 10^8 umec, me-hub app/params/config.go:16-18);
// USDT on ME Hub is uusdt with 6 (x/gravity/keeper/genesis.go:327-330). CLAUDE.md, Verified facts.
export const DENOMS = {
  umec: { display: "MEC", decimals: 8 },
  uusdt: { display: "USDT", decimals: 6 },
};

export function unitOf(denom) {
  return DENOMS[denom] ?? { display: denom, decimals: 0 };
}

/** Base units (string | bigint) -> "0.05 MEC". Trailing zeros dropped, no rounding. */
export function show(base, denom) {
  const { display, decimals } = unitOf(denom);
  return `${plain(base, denom)} ${display}`;
}

/** Base units -> "0.05" (no unit). */
export function plain(base, denom) {
  const { decimals } = unitOf(denom);
  const v = BigInt(base);
  const neg = v < 0n;
  const a = neg ? -v : v;
  if (decimals === 0) return `${neg ? "-" : ""}${a}`;
  const d = 10n ** BigInt(decimals);
  const whole = a / d;
  const frac = (a % d).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

/**
 * "0.05" (display units) -> 5000000n (base units). Refuses anything that isn't a
 * plain positive decimal, or that has more decimals than the denom carries, so a
 * typo can never silently become a different amount.
 */
export function parse(display, denom) {
  const { decimals } = unitOf(denom);
  const s = String(display).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`"${display}" is not a plain amount like 0.05`);
  const [w, f = ""] = s.split(".");
  if (f.length > decimals) throw new Error(`"${display}" has more than ${decimals} decimals`);
  return BigInt(w) * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
}

/** The contract's fee: floor(amount x fee_bps / 10000) (Uint128::multiply_ratio, contract.rs open_loan). */
export function feeOf(amount, feeBps) {
  return (BigInt(amount) * BigInt(feeBps)) / 10_000n;
}

/** Seconds -> "10 minutes", "14 days", "1 hour" (whole units only; falls back to seconds). */
export function duration(secs) {
  const s = Number(secs);
  const units = [
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ];
  for (const [n, name] of units) if (s >= n && s % n === 0) return `${s / n} ${name}${s / n === 1 ? "" : "s"}`;
  return `${s} second${s === 1 ? "" : "s"}`;
}

/** cosmwasm Timestamp (nanoseconds as a string) -> whole seconds. */
export const secs = (ts) => Number(BigInt(ts) / 1_000_000_000n);
