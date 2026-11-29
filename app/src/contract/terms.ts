// The product as it's designed to run on mainnet. The landing page describes this,
// not the shortened demo copy. Every value comes from the contract's own defaults
// (contracts/rillo-credit/src/tests.rs, init_msg and ladder: denom uusdt, 6 decimals)
// and matches deploy/instantiate.testnet.json, which uses the same numbers in MEC.

export const TERMS = {
  asset: "USDT",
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
