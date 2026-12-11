//! The Rillo score: a transparent 300-850 number computed only from the
//! on-chain record of one ME ID. Any ME app can query it.

use cosmwasm_schema::cw_serde;
use cosmwasm_std::Uint128;

use crate::state::{Config, CreditRecord};

pub const SCORE_MIN: u32 = 300;
pub const SCORE_MAX: u32 = 850;
pub const SCORE_BASE: u32 = 500;

#[cw_serde]
pub struct ScoreBreakdown {
    pub score: u32,
    pub base: u32,
    pub on_time_bonus: u32,
    pub commitment_bonus: u32,
    pub late_penalty: u32,
    pub default_penalty: u32,
    pub unresolved_penalty: u32,
}

pub fn compute(r: &CreditRecord) -> ScoreBreakdown {
    let on_time_bonus = (r.repaid_on_time.saturating_mul(25)).min(300);
    let commitment_bonus = if r.commitment_verified { 30 } else { 0 };
    let late_penalty = r.repaid_late.saturating_mul(30);
    let default_penalty = r.defaults.saturating_mul(150);
    let unresolved_penalty = r.unresolved_defaults.saturating_mul(100);
    let up = SCORE_BASE + on_time_bonus + commitment_bonus;
    let down = late_penalty
        .saturating_add(default_penalty)
        .saturating_add(unresolved_penalty);
    let score = up.saturating_sub(down).clamp(SCORE_MIN, SCORE_MAX);
    ScoreBreakdown {
        score,
        base: SCORE_BASE,
        on_time_bonus,
        commitment_bonus,
        late_penalty,
        default_penalty,
        unresolved_penalty,
    }
}

/// The lowest score each tier may lend at: tier 1 needs 300, tier 2 and above 400
/// (Eddy, 2026-12-11). The tier moves only on repayment history (promotion_check); the
/// score caps the tier the limit is read from. 300 is also the scale's floor, so every
/// record qualifies for tier 1; the cut that bites is tier 2's.
pub const TIER_MIN_SCORE: [u32; 3] = [0, 300, 400];

/// The tier the limit is read from: the record's tier, held down to the highest tier
/// whose minimum score this score meets.
pub fn effective_tier(tier: u8, score: u32) -> u8 {
    let mut t = tier;
    while t > 0 && score < TIER_MIN_SCORE[(t as usize).min(TIER_MIN_SCORE.len() - 1)] {
        t -= 1;
    }
    t
}

/// The most this ME ID may owe right now, before subtracting what it owes.
pub fn credit_limit(cfg: &Config, r: &CreditRecord) -> Uint128 {
    if r.unresolved_defaults > 0 || cfg.limit_ladder.is_empty() {
        return Uint128::zero();
    }
    let tier = effective_tier(r.tier, compute(r).score);
    let idx = (tier as usize).min(cfg.limit_ladder.len() - 1);
    let ladder = cfg.limit_ladder[idx];
    match r.cap {
        Some(c) => ladder.min(c),
        None => ladder,
    }
}

pub fn available_credit(cfg: &Config, r: &CreditRecord) -> Uint128 {
    credit_limit(cfg, r).saturating_sub(r.outstanding)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn score_moves_with_behaviour() {
        let mut r = CreditRecord::default();
        assert_eq!(compute(&r).score, 500);
        r.repaid_on_time = 4;
        assert_eq!(compute(&r).score, 600);
        r.repaid_on_time = 100;
        assert_eq!(compute(&r).score, 800);
        r.commitment_verified = true;
        assert_eq!(compute(&r).score, 830);
        r.defaults = 1;
        r.unresolved_defaults = 1;
        assert_eq!(compute(&r).score, 580);
        r.defaults = 5;
        assert_eq!(compute(&r).score, SCORE_MIN);
    }
}
