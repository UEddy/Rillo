//! Contract 0.4.6 (judge round 14, Eddy's choice of 2026-12-12): the commitment bonus lasts while ME
//! still holds the deposit.
//! 1. The +30 counts only until the fixed deposit's `end_time`. Rillo can't hold ME's deposit, so
//!    once the deposit can be withdrawn the bonus stops. In 0.4.5 it stayed on the record forever.
//! 2. The step from tier 0 to 1 the first commitment gave stays: it was earned, and it happens once.
//! 3. After the bonus lapses, a new locked deposit renews the +30 (no second step up, no new
//!    cooldown). While a commitment counts, a second one is refused.
//! 4. `migrate` from 0.4.5 dates every commitment verified before 0.4.6 as lapsed at the migration:
//!    0.4.5 never stored the deposit, so the bonus drops until the borrower shows a locked one again.
//!
//! SECURITY.md "Version 0.4.6".

use cosmwasm_std::{Timestamp, Uint128};

use crate::contract::migrate;
use crate::error::ContractError;
use crate::msg::{ExecuteMsg, QueryMsg};
use crate::state::{Commitment, CreditRecord, RECORDS};
use crate::tests::{DAY, T};

// the harness starts at 1_800_000_000 (2027-01-15T08:00:00Z); the term is 14 days
const ENDS: &str = "2027-03-01T00:00:00Z";
const ENDS_SECS: u64 = 1_803_859_200;
const LATER: &str = "2027-09-01T00:00:00Z";

fn deposit(t: &mut T, id: u64, owner: &str, end: &str) {
    t.deps.querier.deposits.insert(
        id,
        format!(r#"{{"FixedDeposit":{{"id":"{id}","account":"{owner}","principal":{{"denom":"umec","amount":"5000000"}},"interest":{{"denom":"umec","amount":"0"}},"start_time":"2027-01-01T00:00:00Z","end_time":"{end}","term":"12","rate":"0.05"}}}}"#),
    );
}

fn verify(t: &mut T, id: u64) -> Result<cosmwasm_std::Response, ContractError> {
    t.exec(
        "alice",
        0,
        ExecuteMsg::VerifyCommitment {
            fixed_deposit_id: id,
        },
    )
}

fn t() -> T {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t
}

#[test]
fn the_bonus_counts_only_while_the_deposit_is_locked() {
    let mut t = t();
    deposit(&mut t, 9, "alice", ENDS);
    verify(&mut t, 9).unwrap();
    let c = t.credit("did:me:alice");
    assert_eq!(
        (c.record.tier, c.score.commitment_bonus, c.score.score),
        (1, 30, 530)
    );
    assert!(c.record.commitment_verified);

    // the second before ME releases the deposit it still counts; from then on it doesn't
    t.env.block.time = Timestamp::from_seconds(ENDS_SECS - 1);
    assert_eq!(t.credit("did:me:alice").score.commitment_bonus, 30);
    t.env.block.time = Timestamp::from_seconds(ENDS_SECS);
    let c = t.credit("did:me:alice");
    assert_eq!((c.score.commitment_bonus, c.score.score), (0, 500));
    assert!(
        !c.record.commitment_verified,
        "the record says whether the bonus counts now"
    );
    // the step up it gave stays: it was earned once
    assert_eq!(c.record.tier, 1);
}

#[test]
fn a_lapsed_commitment_renews_with_a_new_locked_deposit_without_a_second_step() {
    let mut t = t();
    deposit(&mut t, 9, "alice", ENDS);
    verify(&mut t, 9).unwrap();
    let promoted = t.credit("did:me:alice").record.last_promoted_at;
    t.env.block.time = Timestamp::from_seconds(ENDS_SECS + DAY);

    // the old deposit has unlocked, so it can't renew anything
    assert_eq!(
        verify(&mut t, 9).unwrap_err(),
        ContractError::DepositNotEligible {}
    );
    deposit(&mut t, 10, "alice", LATER);
    verify(&mut t, 10).unwrap();
    let c = t.credit("did:me:alice");
    assert_eq!(
        (c.record.tier, c.score.commitment_bonus),
        (1, 30),
        "the +30 is back, the tier stays 1"
    );
    assert_eq!(
        c.record.last_promoted_at, promoted,
        "a renewal is not a promotion"
    );
    let held: Option<Commitment> = t.q(QueryMsg::Commitment {
        did: "did:me:alice".into(),
    });
    assert_eq!(
        held.map(|h| (h.fixed_deposit_id, h.locked_until)),
        Some((10, Timestamp::from_seconds(1_819_756_800)))
    );
}

#[test]
fn a_commitment_that_still_counts_cant_be_stacked() {
    let mut t = t();
    deposit(&mut t, 9, "alice", ENDS);
    deposit(&mut t, 10, "alice", LATER);
    verify(&mut t, 9).unwrap();
    assert_eq!(verify(&mut t, 10).unwrap_err(), ContractError::BoostUsed {});
    assert_eq!(t.credit("did:me:alice").score.commitment_bonus, 30);
}

#[test]
fn a_renewal_never_lifts_a_tier_lost_since() {
    let mut t = t();
    deposit(&mut t, 9, "alice", ENDS);
    verify(&mut t, 9).unwrap();
    // a late repayment costs the tier back to 0
    let id = t.borrow("alice", 10_000_000).unwrap();
    t.advance(15 * DAY);
    t.repay_all("alice", id);
    assert_eq!(t.credit("did:me:alice").record.tier, 0);
    t.env.block.time = Timestamp::from_seconds(ENDS_SECS + DAY);
    deposit(&mut t, 10, "alice", LATER);
    verify(&mut t, 10).unwrap();
    let c = t.credit("did:me:alice");
    assert_eq!(
        (c.record.tier, c.score.commitment_bonus),
        (0, 30),
        "the one step up was used"
    );
}

#[test]
fn migrate_dates_a_commitment_from_before_0_4_6_as_lapsed() {
    let mut t = t();
    // a record 0.4.5 wrote: verified, lifted to tier 1, no deposit stored
    RECORDS
        .save(
            t.deps.as_mut().storage,
            "did:me:alice",
            &CreditRecord {
                did: "did:me:alice".into(),
                tier: 1,
                commitment_verified: true,
                first_seen: t.env.block.time,
                last_activity: t.env.block.time,
                total_borrowed: Uint128::zero(),
                ..Default::default()
            },
        )
        .unwrap();
    cw2::set_contract_version(t.deps.as_mut().storage, "crates.io:rillo-credit", "0.4.5").unwrap();
    let r = migrate(t.deps.as_mut(), t.env.clone(), cosmwasm_std::Empty {}).unwrap();
    assert!(r
        .attributes
        .iter()
        .any(|a| a.key == "commitments_dated" && a.value == "1"));
    let c = t.credit("did:me:alice");
    assert_eq!((c.record.tier, c.score.commitment_bonus), (1, 0));
    // a locked deposit renews it, without a second step up
    deposit(&mut t, 10, "alice", LATER);
    verify(&mut t, 10).unwrap();
    let c = t.credit("did:me:alice");
    assert_eq!((c.record.tier, c.score.commitment_bonus), (1, 30));
}
