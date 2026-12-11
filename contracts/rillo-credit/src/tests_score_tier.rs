//! Contract 0.4.3 (judge round 11). Three rules:
//! 1. The score caps the usable tier (score.rs `TIER_MIN_SCORE`): tier 2 and up need a score
//!    of 400, tier 1 needs 300. The tier itself still moves only on repayment history; the
//!    limit is the lower of the two. A record at the score floor can't keep a tier-2 limit.
//! 2. The credit query shows no available credit while a loan of the ME ID is past due and
//!    grace (marked or not), so an app reading the record (the pay-later shop) sees what
//!    `Borrow` would do (`PastGrace`, 0.4.2).
//! 3. No promotion while such a loan is open: an on-time repayment then reports
//!    `promotion = overdue`.
//!
//! SECURITY.md "Version 0.4.3".

use cosmwasm_std::{Timestamp, Uint128};

use crate::error::ContractError;
use crate::msg::ExecuteMsg;
use crate::score::{effective_tier, SCORE_MIN, TIER_MIN_SCORE};
use crate::state::{CreditRecord, RECORDS};
use crate::tests::{attr, ladder, DAY, T};

const TERM: u64 = 14 * DAY;
const GRACE: u64 = 7 * DAY;

fn t() -> T {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t
}

/// Give alice's record a tier and a history (no loans are open, so the counts the
/// invariants tie to loans stay true).
fn set(t: &mut T, tier: u8, on_time: u32, late: u32) {
    RECORDS
        .update(
            &mut t.deps.storage,
            "did:me:alice",
            |r| -> cosmwasm_std::StdResult<_> {
                let mut r: CreditRecord = r.unwrap();
                r.tier = tier;
                r.repaid_on_time = on_time;
                r.repaid_late = late;
                Ok(r)
            },
        )
        .unwrap();
}

fn with_record() -> T {
    let mut t = t();
    let id = t.borrow("alice", 1_000_000).unwrap();
    t.repay_all("alice", id);
    t
}

#[test]
fn the_floors_are_the_ones_eddy_chose() {
    assert_eq!(TIER_MIN_SCORE, [0, 300, 400]);
    // tier 1's floor is the scale's floor: no record can score below it, so only tier 2's cut binds
    assert!(
        TIER_MIN_SCORE[1] <= SCORE_MIN,
        "a tier-1 floor above the score's minimum would be a new rule"
    );
    let at = |tier, score| effective_tier(tier, score);
    assert_eq!(at(3, 850), 3);
    assert_eq!(at(3, 400), 3);
    assert_eq!(at(3, 399), 1);
    assert_eq!(at(2, 399), 1);
    assert_eq!(at(2, 300), 1);
    assert_eq!(at(1, 300), 1);
    assert_eq!(at(0, 850), 0, "the score never raises a tier");
    assert_eq!(
        at(2, 299),
        0,
        "below the scale's floor (unreachable) is tier 0"
    );
}

#[test]
fn a_score_below_400_holds_a_tier_two_record_at_tier_one_s_limit() {
    let mut t = with_record();
    // tier 2, 4 late repayments: 500 - 120 = 380
    set(&mut t, 2, 0, 4);
    let c = t.credit("did:me:alice");
    assert_eq!(c.score.score, 380);
    assert_eq!(c.record.tier, 2, "the tier is history and stays");
    assert_eq!(c.limit, ladder()[1], "the limit is tier 1's");
    assert_eq!(c.available, ladder()[1]);
    assert!(matches!(
        t.borrow("alice", ladder()[1].u128() + 1).unwrap_err(),
        ContractError::OverLimit { .. }
    ));
    // one fewer late repayment: 410, and tier 2's limit is back
    set(&mut t, 2, 0, 3);
    assert_eq!(t.credit("did:me:alice").score.score, 410);
    assert_eq!(t.credit("did:me:alice").limit, ladder()[2]);
    assert!(t.borrow("alice", ladder()[1].u128() + 1).is_ok());
}

#[test]
fn the_record_at_the_score_floor_keeps_only_tier_one() {
    // the demo ME ID's shape: tier 2, 2 defaults and 3 late, score 300
    let mut t = with_record();
    set(&mut t, 2, 5, 3);
    RECORDS
        .update(
            &mut t.deps.storage,
            "did:me:alice",
            |r| -> cosmwasm_std::StdResult<_> {
                let mut r = r.unwrap();
                r.defaults = 2;
                r.commitment_verified = true;
                Ok(r)
            },
        )
        .unwrap();
    let c = t.credit("did:me:alice");
    assert_eq!(c.score.score, 300);
    assert_eq!(c.limit, ladder()[1]);
    // an underwriter cap still applies below the score's tier
    t.exec(
        "underwriter",
        0,
        ExecuteMsg::SetCap {
            did: "did:me:alice".into(),
            cap: Some(Uint128::new(3_000_000)),
            reason: "test".into(),
        },
    )
    .unwrap();
    assert_eq!(t.credit("did:me:alice").limit, Uint128::new(3_000_000));
}

#[test]
fn the_credit_query_shows_nothing_available_while_a_loan_is_past_grace() {
    let mut t = t();
    let a = t.borrow("alice", 1_000_000).unwrap();
    t.advance(TERM + GRACE);
    assert!(
        !t.credit("did:me:alice").available.is_zero(),
        "inside grace it is still available"
    );
    t.advance(1);
    let c = t.credit("did:me:alice");
    assert!(
        c.available.is_zero(),
        "past grace, unmarked: nothing available"
    );
    assert!(!c.limit.is_zero(), "the limit itself is unchanged");
    assert!(!c.frozen, "not frozen: no default is booked yet");
    // repaid (late), it's available again
    t.repay_all("alice", a);
    assert!(!t.credit("did:me:alice").available.is_zero());
}

#[test]
fn no_promotion_while_another_loan_is_past_grace() {
    let mut t = t();
    // loan a: dust, left to go past grace
    let a = t.borrow("alice", 100_000).unwrap();
    // loan b: opened inside a's grace, big enough to count, repaid on time after a is past grace
    t.advance(TERM + 1);
    let b = t.borrow("alice", 4_000_000).unwrap();
    t.advance(GRACE + DAY);
    assert!(Timestamp::from_seconds(0) < t.env.block.time);
    let r = t.repay_all("alice", b);
    assert_eq!(attr(&r, "on_time"), "true");
    assert_eq!(attr(&r, "promotion"), "overdue");
    assert_eq!(t.credit("did:me:alice").record.tier, 0);
    // once a is repaid, the next qualifying loan promotes as usual
    t.repay_all("alice", a);
    let c = t.borrow("alice", 4_000_000).unwrap();
    t.advance(7 * DAY);
    let r = t.repay_all("alice", c);
    assert_eq!(attr(&r, "promotion"), "promoted");
}

#[test]
fn the_credit_response_keeps_the_shape_deployed_apps_parse() {
    // cw_serde denies unknown fields, so a field added here would break every deployed
    // reader built against the old type (the pay-later shop, code 112). 0.4.3 changes
    // only the values (limit, available), never the keys.
    let t = with_record();
    let v: serde_json::Value =
        serde_json::from_slice(&cosmwasm_std::to_json_vec(&t.credit("did:me:alice")).unwrap())
            .unwrap();
    let keys: Vec<&str> = v.as_object().unwrap().keys().map(|k| k.as_str()).collect();
    assert_eq!(
        keys,
        [
            "available",
            "did",
            "frozen",
            "limit",
            "next_promotion_after",
            "next_tier_limit",
            "record",
            "score"
        ]
    );
}
