//! Contract 0.4.4 (judge round 12, and Eddy's choice of 2026-12-11). Four rules:
//! 1. A promotion must be one the score can use: an on-time repayment raises the tier only if the
//!    score after it meets the new tier's floor (`TIER_MIN_SCORE`), otherwise `promotion = score`.
//!    In 0.4.3 a record held down by its score kept climbing, and its limit later jumped several
//!    tiers at once when the score recovered.
//! 2. The commitment bonus waits while a loan of the ME ID is past due + grace (`PastGrace`), like
//!    Borrow does. In 0.4.3 it still lifted tier 0 to 1 then.
//! 3. A repayment after due + grace books a default (Eddy): +1 default, which stays, and the tier
//!    back to 0, the same as if the keeper had marked it first and it was repaid after. Not frozen,
//!    since nothing is owed. In 0.4.3 it counted only as late, so the result depended on who acted
//!    first. Money the borrower put in the vault before then still counts as late.
//! 4. So the vault can't be the way round rule 3: no vault deposits while a loan is past grace.
//!
//! SECURITY.md "Version 0.4.4".

use cosmwasm_std::Uint128;

use crate::error::ContractError;
use crate::msg::ExecuteMsg;
use crate::state::{CreditRecord, RECORDS};
use crate::tests::{attr, ladder, DAY, T};

const TERM: u64 = 14 * DAY;
const GRACE: u64 = 7 * DAY;

fn t() -> T {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t
}

fn edit(t: &mut T, f: impl FnOnce(&mut CreditRecord)) {
    RECORDS
        .update(
            &mut t.deps.storage,
            "did:me:alice",
            |r| -> cosmwasm_std::StdResult<_> {
                let mut r: CreditRecord = r.unwrap();
                f(&mut r);
                Ok(r)
            },
        )
        .unwrap();
}

/// A record with history and no loans open: tier, on-time and late counts, defaults.
fn record(tier: u8, on_time: u32, late: u32, defaults: u32) -> T {
    let mut t = t();
    let id = t.borrow("alice", 1_000_000).unwrap();
    t.repay_all("alice", id);
    edit(&mut t, |r| {
        r.tier = tier;
        r.repaid_on_time = on_time;
        r.repaid_late = late;
        r.defaults = defaults;
        r.last_promoted_at = None;
    });
    t
}

/// One loan of 90% of the usable limit (the fee must fit too), held a week, repaid on time.
fn qualifying_loan(t: &mut T) -> cosmwasm_std::Response {
    let limit = t.credit("did:me:alice").limit.u128();
    let id = t.borrow("alice", limit * 9 / 10).unwrap();
    t.advance(7 * DAY);
    t.repay_all("alice", id)
}

fn deposit(t: &mut T) {
    t.deps.querier.deposits.insert(
        7,
        r#"{"FixedDeposit":{"id":"7","account":"alice","principal":{"denom":"umec","amount":"5000000"},"interest":{"denom":"umec","amount":"410"},"start_time":"2026-12-10T23:13:53Z","end_time":"2027-12-11T23:13:53Z","term":"1","rate":"0.3"}}"#.into(),
    );
}

#[test]
fn a_promotion_the_score_cannot_use_is_refused() {
    // the judge's case: tier 2, score 300 (2 defaults, 3 late), one qualifying loan
    let mut t = record(2, 5, 3, 2);
    assert_eq!(t.credit("did:me:alice").score.score, 300);
    let r = qualifying_loan(&mut t);
    assert_eq!(attr(&r, "on_time"), "true");
    assert_eq!(attr(&r, "promotion"), "score");
    assert_eq!(attr(&r, "tier"), "2", "no tier 3 at score 300");
    assert_eq!(t.credit("did:me:alice").limit, ladder()[1]);

    // tier 1 at score 300: no tier 2 until the score reaches 400
    let mut t = record(1, 5, 3, 2);
    assert_eq!(attr(&qualifying_loan(&mut t), "promotion"), "score");
    assert_eq!(t.credit("did:me:alice").record.tier, 1);
}

#[test]
fn the_promotion_comes_on_the_repayment_that_reaches_the_floor() {
    // tier 1, score 375: this on-time repayment adds 25, so 400 and tier 2 is usable at once
    let mut t = record(1, 0, 4, 0);
    assert_eq!(t.credit("did:me:alice").score.score, 380);
    edit(&mut t, |r| r.repaid_late = 5); // 350
    edit(&mut t, |r| r.repaid_on_time = 1); // 375
    assert_eq!(t.credit("did:me:alice").score.score, 375);
    let r = qualifying_loan(&mut t);
    assert_eq!(attr(&r, "score"), "400");
    assert_eq!(attr(&r, "promotion"), "promoted");
    let c = t.credit("did:me:alice");
    assert_eq!(c.record.tier, 2);
    assert_eq!(
        c.limit,
        ladder()[2],
        "the new tier is usable the moment it is earned"
    );
}

#[test]
fn the_commitment_bonus_waits_while_a_loan_is_past_grace() {
    let mut t = t();
    deposit(&mut t);
    let a = t.borrow("alice", 1_000_000).unwrap();
    t.advance(TERM + GRACE + 1);
    assert!(matches!(
        t.exec("alice", 0, ExecuteMsg::VerifyCommitment { fixed_deposit_id: 7 })
            .unwrap_err(),
        ContractError::PastGrace { id } if id == a
    ));
    assert_eq!(t.credit("did:me:alice").record.tier, 0);
    // repaid (a default now, rule 3), the bonus can be claimed
    t.repay_all("alice", a);
    let r = t
        .exec(
            "alice",
            0,
            ExecuteMsg::VerifyCommitment {
                fixed_deposit_id: 7,
            },
        )
        .unwrap();
    assert_eq!(attr(&r, "tier"), "1");
}

#[test]
fn a_repayment_after_grace_books_a_default_whoever_acts_first() {
    // alice repays after grace; bob is marked by the keeper first, then repays
    let mut t = t();
    let a = t.borrow("alice", 1_000_000).unwrap();
    let b = t.borrow("bob", 1_000_000).unwrap();
    t.advance(TERM + GRACE + 1);
    let r = t.repay_all("alice", a);
    assert_eq!(attr(&r, "on_time"), "false");
    assert_eq!(attr(&r, "default_booked"), "true");
    assert_eq!(attr(&r, "tier"), "0");
    t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: b })
        .unwrap();
    t.repay_all("bob", b);
    let (ca, cb) = (t.credit("did:me:alice"), t.credit("did:me:bob"));
    assert_eq!(ca.record.defaults, 1);
    assert_eq!(ca.record.repaid_late, 0, "a default, not a late payment");
    assert_eq!(ca.record.unresolved_defaults, 0);
    assert!(!ca.frozen, "nothing is owed, so nothing is frozen");
    assert_eq!(
        (ca.record.defaults, ca.record.tier, ca.score.score),
        (cb.record.defaults, cb.record.tier, cb.score.score),
        "the same record either way"
    );
    // and a late repayment inside grace is still only late
    let c = t.borrow("alice", 1_000_000).unwrap();
    t.advance(TERM + GRACE);
    let r = t.repay_all("alice", c);
    assert_eq!(attr(&r, "on_time"), "false");
    assert!(r.attributes.iter().all(|a| a.key != "default_booked"));
    assert_eq!(t.credit("did:me:alice").record.repaid_late, 1);
}

#[test]
fn the_vault_is_no_way_round_it() {
    let mut t = t();
    let a = t.borrow("alice", 1_000_000).unwrap();
    // vault money put in before the end of grace still counts as late, as before
    t.advance(TERM + GRACE);
    t.exec("alice", 500_000, ExecuteMsg::FundVault {}).unwrap();
    t.advance(1);
    // after it, the vault takes nothing more until the loan is settled
    assert!(matches!(
        t.exec("alice", 2_000_000, ExecuteMsg::FundVault {})
            .unwrap_err(),
        ContractError::PastGrace { id } if id == a
    ));
    // the keeper marks it: the vault pays what it holds, the rest is a default
    let r = t
        .exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: a })
        .unwrap();
    assert_eq!(attr(&r, "vault_paid"), Uint128::new(500_000).to_string());
    assert_eq!(t.credit("did:me:alice").record.defaults, 1);
}

// ---------------------------------------------------------------- 0.4.5 (judge round 13)
//
// The money that counts is the money in the contract when grace ends. What the vault held then
// settles the loan as late, whoever applies it; nothing can take it back out, and past its own
// grace a loan is closed only by the borrower's repayment (a default, rule 3) or by MarkDefault,
// which spends the vault first.

#[test]
fn vault_money_stays_put_while_a_loan_is_past_grace() {
    let mut t = t();
    let a = t.borrow("alice", 1_000_000).unwrap();
    t.exec("alice", 600_000, ExecuteMsg::FundVault {}).unwrap();
    // inside grace the borrower may still take it back
    t.advance(TERM + GRACE);
    t.exec(
        "alice",
        0,
        ExecuteMsg::WithdrawVault {
            amount: Uint128::new(100_000),
        },
    )
    .unwrap();
    t.advance(1);
    // once grace is over it is the lenders' cover: MarkDefault spends it first
    assert!(matches!(
        t.exec("alice", 0, ExecuteMsg::WithdrawVault { amount: Uint128::new(500_000) })
            .unwrap_err(),
        ContractError::PastGrace { id } if id == a
    ));
    let r = t
        .exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: a })
        .unwrap();
    assert_eq!(attr(&r, "vault_paid"), Uint128::new(500_000).to_string());
}

#[test]
fn auto_repay_leaves_a_loan_past_its_own_grace_to_mark_default() {
    let mut t = t();
    let a = t.borrow("alice", 1_000_000).unwrap();
    t.exec("alice", 5_000_000, ExecuteMsg::FundVault {})
        .unwrap();
    // the judge's case: the vault was full before grace ended, AutoRepay is sent an hour after
    t.advance(TERM + GRACE + 3600);
    assert!(matches!(
        t.exec("alice", 0, ExecuteMsg::AutoRepay { loan_id: a })
            .unwrap_err(),
        ContractError::PastGrace { id } if id == a
    ));
    // MarkDefault applies the same money: it was there in time, so the loan closes late, not
    // defaulted, and the response says so
    let r = t
        .exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: a })
        .unwrap();
    assert_eq!(attr(&r, "instead_of"), "default");
    let c = t.credit("did:me:alice");
    assert_eq!((c.record.defaults, c.record.repaid_late), (0, 1));
    // inside grace AutoRepay still works, and counts late
    let b = t.borrow("alice", 1_000_000).unwrap();
    t.advance(TERM + GRACE);
    t.exec("anyone", 0, ExecuteMsg::AutoRepay { loan_id: b })
        .unwrap();
    assert_eq!(t.credit("did:me:alice").record.repaid_late, 2);
}

#[test]
fn the_next_tier_limit_is_the_next_one_the_record_can_reach() {
    // tier 2 held at tier 1's limit by a score of 300: the next limit it can reach is tier 2's,
    // when the score gets to 400, not tier 3's
    let t = record(2, 5, 3, 2);
    let c = t.credit("did:me:alice");
    assert_eq!(c.limit, ladder()[1]);
    assert_eq!(c.next_tier_limit, Some(ladder()[2]));
    // a record the score doesn't hold: the tier above, as before
    let t = record(1, 4, 0, 0);
    assert_eq!(t.credit("did:me:alice").next_tier_limit, Some(ladder()[2]));
}
