//! The independent audit's exploits (SECURITY.md, A1 to A13), kept as regression
//! tests. Each was written by the auditor to fail on the code it read, and now
//! asserts the fixed behaviour.

use std::panic::{catch_unwind, AssertUnwindSafe};

use cosmwasm_std::Uint128;

use crate::error::ContractError;
use crate::msg::{ConfigUpdate, ExecuteMsg, LenderResponse, QueryMsg, TrancheKind};
use crate::tests::{init_msg, sent, DAY, T};

fn lender(t: &T, who: &str) -> LenderResponse {
    t.q(QueryMsg::Lender {
        address: who.into(),
    })
}

fn withdraw_all_junior(t: &mut T, who: &str) -> Result<u128, ContractError> {
    let shares = lender(t, who).first_loss_shares;
    let r = t.exec(
        who,
        0,
        ExecuteMsg::Withdraw {
            tranche: TrancheKind::FirstLoss,
            shares,
        },
    )?;
    Ok(sent(&r).iter().map(|(_, a)| a).sum())
}

/// A1a. A 1-unit deposit into a wiped first-loss layer can't take the recovery.
#[test]
fn a1_recovery_after_first_loss_wipe_is_not_stolen_by_a_one_unit_deposit() {
    let mut m = init_msg();
    m.limit_ladder = vec![Uint128::new(10_000_000), Uint128::new(20_000_000)];
    let mut t = T::with_config(m);
    t.fund_pool(27_000_000, 3_000_000);
    let id = t.borrow("alice", 9_900_000).unwrap();
    t.advance(22 * DAY);
    t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    assert_eq!(t.pool().first_loss.total_assets, Uint128::zero());
    let e = t.exec(
        "mallory",
        1,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::FirstLoss,
        },
    );
    assert_eq!(e.unwrap_err(), ContractError::TrancheImpaired {});
    t.repay_all("alice", id);
    let victim = lender(&t, "lender_j").first_loss_value.u128();
    assert!(
        victim >= 3_000_000,
        "the lender who took the loss gets the recovery: {victim}"
    );
}

/// A1b. A defaulter can't recapture its own recovery payment through a helper wallet.
#[test]
fn a1b_defaulter_cannot_recapture_its_own_recovery_payment() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 4_000_000).unwrap();
    t.advance(22 * DAY);
    t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    let e = t.exec(
        "alice_alt",
        9_600_000_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::FirstLoss,
        },
    );
    assert_eq!(e.unwrap_err(), ContractError::TrancheImpaired {});
    t.repay_all("alice", id);
    assert!(!t.credit("did:me:alice").frozen);
    assert!(lender(&t, "lender_j").first_loss_value >= Uint128::new(100_000_000));
}

/// A13. Repeated wipes can't make first-loss deposits overflow and panic: while a
/// layer is impaired it takes no deposits, so its shares can't be multiplied.
#[test]
fn a13_repeated_first_loss_wipes_cannot_brick_deposits() {
    let mut t = T::new();
    t.human("hank", "did:me:hank", 2);
    t.human("ivy", "did:me:ivy", 2);
    t.exec(
        "lender_s",
        44_100_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::Senior,
        },
    )
    .unwrap();
    t.exec(
        "wiper",
        4_900_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::FirstLoss,
        },
    )
    .unwrap();
    let ids: Vec<u64> = ["alice", "bob", "hank", "ivy"]
        .iter()
        .map(|w| t.borrow(w, 4_950_000).unwrap())
        .collect();
    t.advance(22 * DAY);
    for (i, id) in ids.iter().enumerate() {
        if i > 0 {
            let e = t.exec(
                "wiper",
                4_900_000,
                ExecuteMsg::Deposit {
                    tranche: TrancheKind::FirstLoss,
                },
            );
            assert_eq!(e.unwrap_err(), ContractError::TrancheImpaired {});
        }
        t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: *id })
            .unwrap();
    }
    // the admin writes the four loans off; the layer takes deposits again, without a panic
    for id in &ids {
        t.exec("admin", 0, ExecuteMsg::WriteOff { loan_id: *id })
            .unwrap();
    }
    let r = catch_unwind(AssertUnwindSafe(|| {
        t.exec(
            "lender_j",
            100_000_000,
            ExecuteMsg::Deposit {
                tranche: TrancheKind::FirstLoss,
            },
        )
    }));
    assert!(
        matches!(r, Ok(Ok(_))),
        "first-loss deposit after a write-off: {r:?}"
    );
    assert!(t.pool().new_loans_open);
}

/// A2. A deposit made just before a repayment can't leave with the fee.
#[test]
fn a2_just_in_time_deposit_does_not_capture_the_fee() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 4_800_000).unwrap();
    t.advance(10 * DAY);
    t.exec(
        "jit",
        10_000_000_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::FirstLoss,
        },
    )
    .unwrap();
    t.repay_all("alice", id);
    assert!(matches!(
        withdraw_all_junior(&mut t, "jit").unwrap_err(),
        ContractError::DepositLocked { .. }
    ));
}

/// A3. A lender can't leave at full value ahead of a default everyone can see coming.
#[test]
fn a3_lender_cannot_exit_at_par_ahead_of_a_visible_default() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.exec(
        "lender_j2",
        100_000_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::FirstLoss,
        },
    )
    .unwrap();
    let id = t.borrow("alice", 4_900_000).unwrap();
    t.advance(15 * DAY);
    let out = withdraw_all_junior(&mut t, "lender_j").unwrap();
    t.advance(7 * DAY);
    t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    let stayer = lender(&t, "lender_j2").first_loss_value.u128();
    assert!(
        out <= 100_000_000 - 2_450_000 + 1_000,
        "early leaver got {out}; stayer now worth {stayer}"
    );
    assert!(
        stayer + 1_000 >= 100_000_000 - 2_450_000,
        "the stayer takes only its share of the loss: {stayer}"
    );
}

/// A4. A big senior deposit can't halt lending or lock first-loss lenders in.
#[test]
fn a4_senior_deposit_cannot_halt_lending_and_lock_first_loss() {
    let mut t = T::new();
    // 20% first-loss, so a 1% first-loss withdrawal is fine absent the griefer (at
    // exactly the 10% minimum it is refused by design, griefer or not)
    t.fund_pool(800_000_000, 200_000_000);
    t.advance(14 * DAY);
    t.borrow("alice", 1_000_000).unwrap();
    let dep = t.exec(
        "mallory",
        10_000_000_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::Senior,
        },
    );
    assert_eq!(dep.unwrap_err(), ContractError::WouldThinFirstLoss {});
    assert!(t.borrow("bob", 1_000_000).is_ok());
    let lj = lender(&t, "lender_j");
    let w = t.exec(
        "lender_j",
        0,
        ExecuteMsg::Withdraw {
            tranche: TrancheKind::FirstLoss,
            shares: lj.first_loss_shares.multiply_ratio(1u128, 100u128),
        },
    );
    assert!(w.is_ok(), "{w:?}");
}

/// A5. Dust loans can't push the public score up.
#[test]
fn a5_dust_loans_cannot_farm_the_score_for_free() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let mut fees = 0u128;
    for _ in 0..12 {
        let id = t.borrow("alice", 99).unwrap();
        fees += t.loan(id).fee.u128();
        t.repay_all("alice", id);
    }
    let score = t.credit("did:me:alice").score.score;
    assert!(
        score <= 525 && fees > 0,
        "score {score} after 12 dust loans, total fees paid {fees}"
    );
}

/// A6. Coins attached to messages that take none are refused.
#[test]
fn a6_nonpayable_actions_reject_attached_funds() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 1_000_000).unwrap();
    t.repay_all("alice", id);
    let claim = t.exec("anyone", 5_000_000, ExecuteMsg::ClaimProtocolFees {});
    let id2 = t.borrow("bob", 1_000_000).unwrap();
    t.advance(22 * DAY);
    let mark = t.exec(
        "keeper",
        5_000_000,
        ExecuteMsg::MarkDefault { loan_id: id2 },
    );
    assert!(claim.is_err() && mark.is_err());
}

fn rebound_alice() -> T {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.human("alice_new", "did:me:alice", 2);
    t.deps
        .querier
        .rebound
        .insert("alice".into(), "alice_new".into());
    t
}

/// A7a. After ME re-binds an ME ID, the old key can't drain its vault.
#[test]
fn a7_old_address_cannot_drain_vault_after_me_id_rebind() {
    let mut t = rebound_alice();
    t.exec("alice_new", 10_000_000, ExecuteMsg::FundVault {})
        .unwrap();
    let r = t.exec(
        "alice",
        0,
        ExecuteMsg::WithdrawVault {
            amount: Uint128::new(10_000_000),
        },
    );
    assert_eq!(r.unwrap_err(), ContractError::NoMeId {});
    // the new holder can
    t.exec(
        "alice_new",
        0,
        ExecuteMsg::WithdrawVault {
            amount: Uint128::new(10_000_000),
        },
    )
    .unwrap();
}

/// A7b. ...nor borrow, nor keep using agent lines it opened before.
#[test]
fn a7b_old_address_cannot_borrow_or_run_agent_lines_after_me_id_rebind() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "old_bot".into(),
            cap: Uint128::new(4_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    t.human("alice_new", "did:me:alice", 2);
    t.deps
        .querier
        .rebound
        .insert("alice".into(), "alice_new".into());
    assert_eq!(
        t.borrow("alice", 2_000_000).unwrap_err(),
        ContractError::NoMeId {}
    );
    let a = t.exec(
        "old_bot",
        0,
        ExecuteMsg::AgentBorrow {
            amount: Uint128::new(2_000_000),
        },
    );
    assert!(a.is_err(), "{a:?}");
    assert!(t.credit("did:me:alice").record.outstanding.is_zero());
    // the new holder takes the line over and its agent works again
    t.exec(
        "alice_new",
        0,
        ExecuteMsg::UpdateAgentLine {
            agent: "old_bot".into(),
            cap: Uint128::new(1_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    t.exec(
        "old_bot",
        0,
        ExecuteMsg::AgentBorrow {
            amount: Uint128::new(500_000),
        },
    )
    .unwrap();
}

/// A8. Time settings that would overflow a timestamp are refused.
#[test]
fn a8_config_rejects_time_values_that_panic() {
    let mut t = T::new();
    let upd = t.exec(
        "admin",
        0,
        ExecuteMsg::UpdateConfig {
            config: ConfigUpdate {
                grace_secs: Some(u64::MAX),
                ..Default::default()
            },
        },
    );
    assert!(matches!(
        upd.unwrap_err(),
        ContractError::InvalidConfig { .. }
    ));
}

/// A9. A KYC level number outside me-hub's enum fails closed.
#[test]
fn a9_unknown_numeric_kyc_level_is_not_treated_as_verified() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.deps.querier.dids.insert(
        "dave".into(),
        ("did:me:dave".into(), "DID_STATUS_ACTIVE".into(), "9".into()),
    );
    assert!(t.borrow("dave", 1_000_000).is_err());
}

/// A10. An agent address can't be squatted for good: the agent can leave.
#[test]
fn a10_agent_address_cannot_be_squatted() {
    let mut t = T::new();
    t.exec(
        "bob",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "alice_bot".into(),
            cap: Uint128::new(1),
            expires_at: None,
        },
    )
    .unwrap();
    t.exec(
        "alice_bot",
        0,
        ExecuteMsg::RevokeAgentLine {
            agent: "alice_bot".into(),
        },
    )
    .unwrap();
    let r = t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "alice_bot".into(),
            cap: Uint128::new(4_000_000),
            expires_at: None,
        },
    );
    assert!(r.is_ok(), "{r:?}");
}

/// A11. The commitment bonus needs a deposit locked at least one more loan term.
#[test]
fn a11_commitment_needs_a_deposit_that_stays_locked() {
    let mut t = T::new();
    // now is 2027-01-15T08:00:00Z (1_800_000_000): unlocking 1 s later, then 13 days later
    for end in ["2027-01-15T08:00:01Z", "2027-01-28T08:00:00Z"] {
        t.deps.querier.deposits.insert(7, format!(r#"{{"FixedDeposit":{{"id":"7","account":"alice","principal":{{"denom":"umec","amount":"1000000"}},"interest":{{"denom":"umec","amount":"0"}},"start_time":"2026-01-15T08:00:00Z","end_time":"{end}","term":"12","rate":"0.05"}}}}"#));
        let r = t.exec(
            "alice",
            0,
            ExecuteMsg::VerifyCommitment {
                fixed_deposit_id: 7,
            },
        );
        assert_eq!(
            r.unwrap_err(),
            ContractError::DepositNotEligible {},
            "{end}"
        );
    }
}

/// A12. MarkDefault spends a funded vault first; no strike when the vault covers it.
#[test]
fn a12_mark_default_uses_a_funded_vault_first() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 1_000_000).unwrap();
    t.exec("alice", 5_000_000, ExecuteMsg::FundVault {})
        .unwrap();
    t.advance(22 * DAY);
    t.exec("griefer", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    let c = t.credit("did:me:alice");
    assert_eq!(c.record.defaults, 0);
    assert_eq!(c.record.repaid_late, 1, "it was still late");
    // a vault too small to cover it: it pays what it can, the rest defaults
    let id = t.borrow("bob", 2_000_000).unwrap();
    t.exec("bob", 500_000, ExecuteMsg::FundVault {}).unwrap();
    t.advance(22 * DAY);
    let r = t
        .exec("griefer", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    assert_eq!(crate::tests::attr(&r, "vault_paid"), "500000");
    assert_eq!(crate::tests::attr(&r, "loss"), "1500000");
}
