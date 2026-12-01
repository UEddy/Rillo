//! Senior / first-loss pool accounting.
//!
//! Invariant (checked in tests): senior.total_assets + junior.total_assets
//! == pool.idle + pool.lent. Vault balances and protocol fees are tracked
//! separately and never count as lender money.

use cosmwasm_std::{StdError, StdResult, Uint128, Uint256};

use crate::state::{Config, Pool, Tranche};

/// Virtual offsets protect the first depositor from share-inflation attacks.
pub const VIRTUAL_SHARES: u128 = 1_000_000;
pub const VIRTUAL_ASSETS: u128 = 1;

/// Shares for a deposit, rounded down (in the pool's favour). Checked: a deposit too
/// large for the share math is an error, never a panic.
pub fn shares_for_deposit(t: &Tranche, amount: Uint128) -> StdResult<Uint128> {
    amount
        .checked_multiply_ratio(
            t.total_shares.checked_add(Uint128::new(VIRTUAL_SHARES))?,
            t.total_assets.checked_add(Uint128::new(VIRTUAL_ASSETS))?,
        )
        .map_err(|e| StdError::generic_err(format!("deposit too large for the share math: {e}")))
}

pub fn assets_for_shares(t: &Tranche, shares: Uint128) -> Uint128 {
    shares.multiply_ratio(
        t.total_assets + Uint128::new(VIRTUAL_ASSETS),
        t.total_shares + Uint128::new(VIRTUAL_SHARES),
    )
}

/// junior / (senior + junior) >= min ratio. An empty pool passes. This gates new
/// loans (with senior deposits refused when they would break it).
pub fn junior_ratio_ok(senior: &Tranche, junior: &Tranche, min_bps: u16) -> bool {
    let total = senior.total_assets + junior.total_assets;
    if total.is_zero() {
        return true;
    }
    Uint256::from(junior.total_assets) * Uint256::from(10_000u128)
        >= Uint256::from(total) * Uint256::from(min_bps as u128)
}

/// First-loss covers at least `min_bps` of the principal lent out:
/// junior * 10_000 >= lent * min_bps. This gates first-loss withdrawals: measured
/// against money at risk, not the pool's size, so idle senior cash (which risks
/// nothing) can't lock first-loss lenders in.
pub fn junior_covers(junior_assets: Uint128, lent: Uint128, min_bps: u16) -> bool {
    junior_assets.full_mul(10_000u128) >= lent.full_mul(min_bps as u128)
}

/// Split a fee between treasury, senior and junior. Junior capital earns
/// `junior_weight_bps / 10_000` times what senior capital earns per unit.
/// Returns (protocol, senior, junior).
pub fn split_fee(
    cfg: &Config,
    senior: &Tranche,
    junior: &Tranche,
    fee: Uint128,
) -> (Uint128, Uint128, Uint128) {
    let protocol = fee.multiply_ratio(cfg.protocol_fee_bps as u128, 10_000u128);
    let rest = fee - protocol;
    let s_w = Uint256::from(senior.total_assets) * Uint256::from(10_000u128);
    let j_w = Uint256::from(junior.total_assets) * Uint256::from(cfg.junior_weight_bps as u128);
    let total_w = s_w + j_w;
    if total_w.is_zero() {
        // nobody to pay: treasury keeps it
        return (fee, Uint128::zero(), Uint128::zero());
    }
    let to_senior_256 = Uint256::from(rest) * s_w / total_w;
    let to_senior = Uint128::try_from(to_senior_256).unwrap_or(rest);
    let to_junior = rest - to_senior;
    (protocol, to_senior, to_junior)
}

/// Apply a fee: credit tranches and treasury. Cash goes to idle for the
/// lender part, protocol part is tracked separately.
pub fn apply_fee(
    cfg: &Config,
    pool: &mut Pool,
    senior: &mut Tranche,
    junior: &mut Tranche,
    fee: Uint128,
) {
    if fee.is_zero() {
        return;
    }
    let (p, s, j) = split_fee(cfg, senior, junior, fee);
    pool.protocol_fees += p;
    pool.idle += s + j;
    senior.total_assets += s;
    junior.total_assets += j;
}

/// Write off principal: first-loss absorbs first, then senior.
/// Returns (junior_loss, senior_loss).
pub fn apply_loss(
    pool: &mut Pool,
    senior: &mut Tranche,
    junior: &mut Tranche,
    loss: Uint128,
) -> (Uint128, Uint128) {
    pool.lent = pool.lent.saturating_sub(loss);
    let j = loss.min(junior.total_assets);
    junior.total_assets -= j;
    junior.unrecovered_loss += j;
    let s = (loss - j).min(senior.total_assets);
    senior.total_assets -= s;
    senior.unrecovered_loss += s;
    (j, s)
}

/// Money that comes back on a loan already written off: income for the lenders, shared
/// like the lenders' part of a fee (first-loss weighted), with no protocol cut. The
/// split follows each layer's assets, so a dust deposit into an emptied layer gets a
/// dust share.
pub fn apply_income(
    cfg: &Config,
    pool: &mut Pool,
    senior: &mut Tranche,
    junior: &mut Tranche,
    amount: Uint128,
) {
    if amount.is_zero() {
        return;
    }
    pool.idle += amount;
    let s_w = Uint256::from(senior.total_assets) * Uint256::from(10_000u128);
    let j_w = Uint256::from(junior.total_assets) * Uint256::from(cfg.junior_weight_bps as u128);
    let total_w = s_w + j_w;
    let to_senior = if total_w.is_zero() {
        // nobody holds anything: it stays with the senior layer's (empty) books
        amount
    } else {
        Uint128::try_from(Uint256::from(amount) * s_w / total_w).unwrap_or(amount)
    };
    senior.total_assets += to_senior;
    junior.total_assets += amount - to_senior;
}

/// Principal recovered on a defaulted loan: refill senior losses first,
/// then first-loss. Anything beyond both goes to junior as upside.
pub fn apply_recovery(
    pool: &mut Pool,
    senior: &mut Tranche,
    junior: &mut Tranche,
    amount: Uint128,
) {
    if amount.is_zero() {
        return;
    }
    pool.idle += amount;
    let s = amount.min(senior.unrecovered_loss);
    senior.unrecovered_loss -= s;
    senior.total_assets += s;
    let rest = amount - s;
    let j = rest.min(junior.unrecovered_loss);
    junior.unrecovered_loss -= j;
    junior.total_assets += rest;
}

#[cfg(test)]
mod tests {
    use super::*;
    use cosmwasm_std::Addr;

    fn cfg() -> Config {
        Config {
            admin: Addr::unchecked("a"),
            denom: "uusdt".into(),
            underwriter: Addr::unchecked("u"),
            treasury: Addr::unchecked("t"),
            min_kyc_level: 2,
            loan_term_secs: 1,
            grace_secs: 1,
            autorepay_window_secs: 1,
            fee_bps: 100,
            protocol_fee_bps: 1_000,
            junior_weight_bps: 30_000,
            min_junior_ratio_bps: 1_000,
            limit_ladder: vec![],
            min_utilization_bps: 5_000,
            min_promotion_age_secs: 1,
            promotion_cooldown_secs: 1,
            max_active_loans: 1,
            max_agent_lines: 1,
            line_offer_secs: 1,
            commitment_denom: "umec".into(),
            commitment_min_amount: Uint128::zero(),
            paused: false,
        }
    }

    fn t(assets: u128) -> Tranche {
        Tranche {
            total_shares: Uint128::new(assets * VIRTUAL_SHARES),
            total_assets: Uint128::new(assets),
            unrecovered_loss: Uint128::zero(),
        }
    }

    #[test]
    fn fee_split_weights_junior() {
        // senior 900, junior 100 at 3x weight: weights 9000 vs 3000
        let (p, s, j) = split_fee(&cfg(), &t(900), &t(100), Uint128::new(1_000));
        assert_eq!(p, Uint128::new(100));
        assert_eq!(s + j, Uint128::new(900));
        assert_eq!(s, Uint128::new(675));
        assert_eq!(j, Uint128::new(225));
    }

    #[test]
    fn loss_hits_junior_first_and_recovery_refills_senior_first() {
        let mut pool = Pool {
            idle: Uint128::zero(),
            lent: Uint128::new(1_000),
            ..Default::default()
        };
        let (mut s, mut j) = (t(900), t(100));
        let (jl, sl) = apply_loss(&mut pool, &mut s, &mut j, Uint128::new(150));
        assert_eq!((jl, sl), (Uint128::new(100), Uint128::new(50)));
        assert_eq!(j.total_assets, Uint128::zero());
        assert_eq!(s.total_assets, Uint128::new(850));
        apply_recovery(&mut pool, &mut s, &mut j, Uint128::new(80));
        assert_eq!(s.total_assets, Uint128::new(900));
        assert_eq!(j.total_assets, Uint128::new(30));
        assert_eq!(j.unrecovered_loss, Uint128::new(70));
    }

    #[test]
    fn inflation_attack_is_unprofitable() {
        // attacker deposits 1 unit, then "donates" is impossible here because
        // assets only change through accounting, but check rounding anyway
        let mut tr = Tranche::default();
        let sh = shares_for_deposit(&tr, Uint128::new(1)).unwrap();
        tr.total_shares += sh;
        tr.total_assets += Uint128::new(1);
        let victim = shares_for_deposit(&tr, Uint128::new(1_000_000)).unwrap();
        assert!(victim > Uint128::zero());
        tr.total_shares += victim;
        tr.total_assets += Uint128::new(1_000_000);
        let back = assets_for_shares(&tr, victim);
        assert!(back >= Uint128::new(999_999));
    }

    #[test]
    fn junior_ratio() {
        assert!(junior_ratio_ok(&t(900), &t(100), 1_000));
        assert!(!junior_ratio_ok(&t(901), &t(99), 1_000));
        assert!(junior_ratio_ok(
            &Tranche::default(),
            &Tranche::default(),
            1_000
        ));
    }

    #[test]
    fn junior_covers_money_lent_out() {
        assert!(junior_covers(Uint128::new(100), Uint128::new(1_000), 1_000));
        assert!(!junior_covers(Uint128::new(99), Uint128::new(1_000), 1_000));
        assert!(
            junior_covers(Uint128::zero(), Uint128::zero(), 1_000),
            "nothing lent, nothing to cover"
        );
    }

    #[test]
    fn income_follows_assets_so_dust_gets_dust() {
        let mut pool = Pool::default();
        let (mut s, mut j) = (
            t(20_000_000),
            Tranche {
                total_shares: Uint128::new(1),
                total_assets: Uint128::new(100),
                unrecovered_loss: Uint128::zero(),
            },
        );
        apply_income(&cfg(), &mut pool, &mut s, &mut j, Uint128::new(9_900_000));
        // 100 units at 3x weight against 20,000,000: about 149 of 9,900,000
        assert!(
            j.total_assets.u128() - 100 < 1_000,
            "the dust layer got {}",
            j.total_assets.u128() - 100
        );
        assert_eq!(pool.idle, Uint128::new(9_900_000));
    }
}
