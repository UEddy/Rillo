// The product as it's designed to run on mainnet. The landing page describes this,
// not the shortened demo copy. Every value comes from the contract's own defaults
// (contracts/rillo-credit/src/tests.rs, init_msg and ladder: denom uusdt, 6 decimals)
// and matches deploy/instantiate.testnet.json, which uses the same numbers in MEC.

export const TERMS = {
  asset: "USDT",
  /** Mainnet plan (Eddy, 2026-12-17): pools in USDT and USDC, the same terms in each. Both are ME Hub bank
   * denoms its bridge registers with 6 decimals (me-hub x/gravity/keeper/genesis.go: uusdt, uusdc). One pool lends
   * one denom (the contract's `denom`), so each currency is its own pool. */
  mainnetAssets: ["USDT", "USDC"],
  /** limit_ladder: 5, 20, 50, 150 USDT */
  limits: [5, 20, 50, 150],
  /** fee_bps 100 */
  feePct: 1,
  /** loan_term_secs 14 days */
  termDays: 14,
  /** grace_secs 7 days */
  graceDays: 7,
  /** min_promotion_age_secs 7 days */
  holdDays: 7,
  /** promotion_cooldown_secs 7 days */
  cooldownDays: 7,
  /** min_utilization_bps 5000 */
  minUsePct: 50,
  /** protocol_fee_bps 1000: Rillo's share of each fee */
  protocolPct: 10,
  /** junior_weight_bps 30000: first-loss earns this many times senior's fee share per unit */
  firstLossWeight: 3,
  /** min_junior_ratio_bps 1000: new loans stop below this first-loss share */
  minFirstLossPct: 10,
} as const;

/** About 26% a year: 365 / 14 × 1%, as the submission states it. */
export const APR_PCT = Math.round((365 / TERMS.termDays) * TERMS.feePct);

/**
 * What lenders earn and what the pool can carry on the real terms (README, "The arithmetic").
 * poolSize in USDT, firstLossPct of the pool (at least minFirstLossPct), usePct of the pool lent out.
 * Before losses. First-loss's fee share is weight·f / (weight·f + (1 − f)) (pool.rs: fees split by
 * weighted assets); lenders keep (100 − protocolPct)% of each 1% fee, every term.
 */
export function economics(poolSize: number, firstLossPct: number, usePct: number) {
  const f = firstLossPct / 100;
  const u = usePct / 100;
  const termsPerYear = 365 / TERMS.termDays;
  const keptPerTerm = (TERMS.feePct / 100) * (1 - TERMS.protocolPct / 100); // 0.9% of money lent
  const yearlyOnLent = keptPerTerm * termsPerYear; // about 23%
  const w = TERMS.firstLossWeight;
  const flShare = (w * f) / (w * f + (1 - f));
  const firstLossApy = f > 0 ? (yearlyOnLent * u * flShare) / f : 0;
  const seniorApy = f < 1 ? (yearlyOnLent * u * (1 - flShare)) / (1 - f) : 0;
  const firstLoss = poolSize * f;
  // a loss L leaves first-loss at (F − L)/(P − L): no pause while F ≥ minShare·P + (1 − minShare)·L
  const m = TERMS.minFirstLossPct / 100;
  const absorbable = Math.max(0, (firstLoss - m * poolSize) / (1 - m));
  return {
    yearlyOnLentPct: yearlyOnLent * 100,
    firstLossApyPct: firstLossApy * 100,
    seniorApyPct: seniorApy * 100,
    /** Lenders stay whole while defaults per term stay under this many per 100 loans of equal size. */
    breakEvenLoansPerDefault: 1 / keptPerTerm,
    firstLoss,
    /** Losses first-loss can take before new loans pause, in USDT. */
    absorbable,
    /** How many full tier-0 defaults that is. */
    tier0Defaults: Math.floor(absorbable / TERMS.limits[0] + 1e-9),
  };
}
