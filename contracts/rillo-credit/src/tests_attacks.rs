//! One test per attack on the contract. Each asserts the safe behaviour, so it
//! fails while the hole is open. SECURITY.md maps each test to its finding.
//! The harness (tests.rs) also checks every invariant after every message.

use cosmwasm_std::testing::mock_info;
use cosmwasm_std::{
    coin, Binary, ContractResult, ReplyOn, SystemError, SystemResult, Timestamp, Uint128,
};

use crate::contract::{execute, migrate};
use crate::error::ContractError;
use crate::msg::{ConfigUpdate, ExecuteMsg, InstantiateMsg, LenderResponse, QueryMsg, TrancheKind};
use crate::state::LoanStatus;
use crate::tests::{attr, init_msg, lvl, sent, DAY, T, USDT};

fn with(f: impl FnOnce(&mut InstantiateMsg)) -> InstantiateMsg {
    let mut m = init_msg();
    f(&mut m);
    m
}

fn try_instantiate(m: InstantiateMsg) -> Result<cosmwasm_std::Response, ContractError> {
    let mut deps = cosmwasm_std::testing::mock_dependencies();
    let mut env = cosmwasm_std::testing::mock_env();
    env.block.time = Timestamp::from_seconds(1_800_000_000);
    crate::contract::instantiate(deps.as_mut(), env, mock_info("deployer", &[]), m)
}

fn deposit(
    t: &mut T,
    who: &str,
    amount: u128,
    tranche: TrancheKind,
) -> Result<cosmwasm_std::Response, ContractError> {
    t.exec(who, amount, ExecuteMsg::Deposit { tranche })
}

fn lender(t: &T, who: &str) -> LenderResponse {
    t.q(QueryMsg::Lender {
        address: who.into(),
    })
}

// ------------------------------------------------------------ shares and donations

/// A bank transfer straight to the contract changes nothing the contract counts:
/// share prices come from accounting, never from the bank balance.
#[test]
fn donation_cannot_inflate_shares_against_the_next_depositor() {
    let mut t = T::new();
    deposit(&mut t, "attacker", 1, TrancheKind::Senior).unwrap();
    t.donate(1_000_000_000_000);
    let r = deposit(&mut t, "victim", 1_000_000, TrancheKind::Senior).unwrap();
    assert!(attr(&r, "shares").parse::<u128>().unwrap() > 0);
    let v = lender(&t, "victim");
    assert!(
        v.senior_value >= Uint128::new(999_999) && v.senior_value <= Uint128::new(1_000_000),
        "victim keeps its deposit: {v:?}"
    );
    // the attacker's 1 unit buys at most 1 unit back
    let a = lender(&t, "attacker");
    assert!(a.senior_value <= Uint128::new(1));
}

/// The first depositor can't make the next deposit round to zero shares either.
#[test]
fn first_depositor_dust_cannot_zero_out_the_next_deposit() {
    let mut t = T::new();
    deposit(&mut t, "attacker", 1, TrancheKind::FirstLoss).unwrap();
    for amount in [1u128, 2, 999, 1_000_000] {
        let r = deposit(&mut t, "victim", amount, TrancheKind::FirstLoss).unwrap();
        assert!(
            attr(&r, "shares").parse::<u128>().unwrap() >= amount * 999_000,
            "{amount}"
        );
    }
}

/// A round trip through the pool never comes back larger.
#[test]
fn deposit_then_withdraw_never_returns_more() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    for amount in [1u128, 3, 7, 1_000_001] {
        let r = deposit(&mut t, "rt", amount, TrancheKind::FirstLoss).unwrap();
        let shares: u128 = attr(&r, "shares").parse().unwrap();
        t.advance(14 * DAY); // the deposit's lock
        let w = t
            .exec(
                "rt",
                0,
                ExecuteMsg::Withdraw {
                    tranche: TrancheKind::FirstLoss,
                    shares: Uint128::new(shares),
                },
            )
            .unwrap();
        assert!(sent(&w)[0].1 <= amount, "{amount}");
    }
}

/// F-01. After a default, a newcomer must not be able to buy into the hit layer
/// cheaply and then take the recovery that belongs to the lenders who took the loss.
#[test]
fn a_late_depositor_cannot_capture_a_recovery() {
    let mut t = T::new();
    t.fund_pool(27_000_000, 3_000_000);
    let id = t.borrow("alice", 4_900_000).unwrap();
    t.advance(21 * DAY + 1);
    t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    let p = t.pool();
    assert_eq!(
        p.first_loss.total_assets,
        Uint128::zero(),
        "first-loss wiped"
    );
    assert!(p.first_loss.unrecovered_loss > Uint128::zero());
    // the sandwich: deposit right before the borrower's repayment lands
    let r = deposit(&mut t, "sandwich", 1_000, TrancheKind::FirstLoss);
    assert_eq!(
        r.unwrap_err(),
        ContractError::TrancheImpaired {},
        "deposits into an impaired layer are refused"
    );
    // the recovery goes to the lenders who took the loss
    t.repay_all("alice", id);
    let j = lender(&t, "lender_j");
    assert!(
        j.first_loss_value >= Uint128::new(3_000_000),
        "first-loss lenders are made whole: {j:?}"
    );
    // and the layer opens again once nothing is unrecovered
    assert!(deposit(&mut t, "sandwich", 1_000, TrancheKind::FirstLoss).is_ok());
}

// ------------------------------------------------------------ rounding

/// F-02. Every loan pays a fee: a dust loan can't round its fee down to zero.
#[test]
fn dust_loans_still_pay_a_fee() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    for amount in [1u128, 50, 99, 101, 199] {
        let id = t.borrow("alice", amount).unwrap();
        let fee = t.loan(id).fee.u128();
        assert_eq!(
            fee,
            (amount * 100).div_ceil(10_000),
            "fee rounds up for {amount}"
        );
        assert!(fee >= 1);
        t.repay_all("alice", id);
    }
}

/// Repayment is exact: principal first, then the fee; overpayment comes back to the payer.
#[test]
fn repayment_never_rounds_in_the_payers_favour() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 3_333_333).unwrap();
    let owed = t.loan(id).owed().u128();
    t.exec("alice", 1, ExecuteMsg::Repay { loan_id: id })
        .unwrap();
    assert_eq!(t.loan(id).owed().u128(), owed - 1);
    let r = t
        .exec("alice", owed + 5, ExecuteMsg::Repay { loan_id: id })
        .unwrap();
    assert_eq!(sent(&r), vec![("alice".to_string(), 6)]);
    assert_eq!(t.loan(id).status, LoanStatus::Repaid);
}

// ------------------------------------------------------------ zero, dust, denoms, funds

#[test]
fn zero_amounts_are_refused_everywhere() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    assert_eq!(
        t.borrow("alice", 0).unwrap_err(),
        ContractError::ZeroAmount {}
    );
    let w = t.exec(
        "lender_s",
        0,
        ExecuteMsg::Withdraw {
            tranche: TrancheKind::Senior,
            shares: Uint128::zero(),
        },
    );
    assert_eq!(w.unwrap_err(), ContractError::ZeroAmount {});
    assert_eq!(
        t.exec(
            "alice",
            0,
            ExecuteMsg::WithdrawVault {
                amount: Uint128::zero()
            }
        )
        .unwrap_err(),
        ContractError::ZeroAmount {}
    );
    assert!(matches!(
        t.exec(
            "x",
            0,
            ExecuteMsg::Deposit {
                tranche: TrancheKind::Senior
            }
        )
        .unwrap_err(),
        ContractError::Payment(_)
    ));
    assert!(matches!(
        t.exec("alice", 0, ExecuteMsg::FundVault {}).unwrap_err(),
        ContractError::Payment(_)
    ));
    let id = t.borrow("alice", 1_000_000).unwrap();
    assert!(matches!(
        t.exec("alice", 0, ExecuteMsg::Repay { loan_id: id })
            .unwrap_err(),
        ContractError::Payment(_)
    ));
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "agent".into(),
            cap: Uint128::new(1_000),
            expires_at: None,
        },
    )
    .unwrap();
    assert_eq!(
        t.exec(
            "agent",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::zero()
            }
        )
        .unwrap_err(),
        ContractError::ZeroAmount {}
    );
    let z = t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "agent2".into(),
            cap: Uint128::zero(),
            expires_at: None,
        },
    );
    assert_eq!(z.unwrap_err(), ContractError::ZeroAmount {});
}

#[test]
fn wrong_denom_and_multiple_coins_are_refused() {
    let mut t = T::new();
    let two = vec![coin(5, USDT), coin(5, "umec")];
    for msg in [
        ExecuteMsg::Deposit {
            tranche: TrancheKind::Senior,
        },
        ExecuteMsg::FundVault {},
    ] {
        assert!(matches!(
            t.exec_coins("alice", two.clone(), msg.clone()).unwrap_err(),
            ContractError::Payment(_)
        ));
        assert!(matches!(
            t.exec_coins("alice", vec![coin(5, "umec")], msg)
                .unwrap_err(),
            ContractError::Payment(_)
        ));
    }
}

/// F-03. Messages that take no money refuse money, so nothing lands in the contract
/// uncounted (the harness checks the bank balance against the books).
#[test]
fn messages_that_take_no_funds_refuse_them() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 1_000_000).unwrap();
    t.exec("alice", 100_000, ExecuteMsg::FundVault {}).unwrap();
    t.advance(13 * DAY);
    let msgs = [
        ExecuteMsg::AutoRepay { loan_id: id },
        ExecuteMsg::MarkDefault { loan_id: id },
        ExecuteMsg::ClaimProtocolFees {},
        ExecuteMsg::Borrow {
            amount: Uint128::new(1),
        },
        ExecuteMsg::SetPaused { paused: false },
        ExecuteMsg::AcceptAdmin {},
    ];
    for m in msgs {
        let r = t.exec_coins("admin", vec![coin(7, USDT)], m.clone());
        assert!(
            matches!(r, Err(ContractError::Payment(_))),
            "{m:?} took funds: {r:?}"
        );
    }
}

// ------------------------------------------------------------ casts, overflow, panics

/// F-04. A deposit too large for the share math returns an error instead of
/// panicking, and the largest pool that fits still answers the pool query.
#[test]
fn huge_amounts_error_cleanly_instead_of_panicking() {
    let mut t = T::new();
    let e = deposit(&mut t, "whale", 10u128.pow(33), TrancheKind::Senior).unwrap_err();
    assert!(matches!(e, ContractError::Std(_)), "{e:?}");
    let big = 10u128.pow(32);
    deposit(&mut t, "whale", big, TrancheKind::Senior).unwrap();
    deposit(&mut t, "whale", big, TrancheKind::FirstLoss).unwrap();
    let p = t.pool();
    assert_eq!(p.first_loss_ratio_bps, 5_000);
    assert!(p.senior_share_price.starts_with('1'));
}

/// F-05. Durations are bounded, so `due + grace` can never overflow a timestamp.
#[test]
fn absurd_durations_are_refused() {
    for f in [
        (|m: &mut InstantiateMsg| m.loan_term_secs = u64::MAX) as fn(&mut InstantiateMsg),
        |m| m.grace_secs = u64::MAX,
        |m| m.autorepay_window_secs = u64::MAX,
        |m| m.grace_secs = 20 * 365 * DAY,
    ] {
        assert!(matches!(
            try_instantiate(with(f)).unwrap_err(),
            ContractError::InvalidConfig { .. }
        ));
    }
}

/// F-06. Anyone can call AutoRepay inside the window. The window must close before
/// a loan is old enough to count toward promotion, or a griefer could repay a
/// borrower's loan from their vault early and deny the step up.
#[test]
fn the_auto_repay_window_cannot_pre_empt_promotion() {
    let bad = with(|m| {
        m.loan_term_secs = 14 * DAY;
        m.min_promotion_age_secs = 7 * DAY;
        m.autorepay_window_secs = 8 * DAY;
    });
    assert!(matches!(
        try_instantiate(bad).unwrap_err(),
        ContractError::InvalidConfig { .. }
    ));
    // the shipped settings keep the window well after the promotion age
    let ok = init_msg();
    assert!(ok.loan_term_secs - ok.autorepay_window_secs >= ok.min_promotion_age_secs);
}

// ------------------------------------------------------------ the ME chain's answers

fn raw(t: &mut T, addr: &str, r: SystemResult<ContractResult<Binary>>) {
    t.deps.querier.raw_did.insert(addr.into(), r);
}

fn json(s: &str) -> SystemResult<ContractResult<Binary>> {
    SystemResult::Ok(ContractResult::Ok(Binary::from(s.as_bytes())))
}

#[test]
fn bad_chain_answers_never_grant_credit() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let cases: Vec<(&str, SystemResult<ContractResult<Binary>>)> = vec![
        ("sys_err", SystemResult::Err(SystemError::Unknown {})),
        (
            "ctr_err",
            SystemResult::Ok(ContractResult::Err("rpc error".into())),
        ),
        ("empty", json("")),
        ("garbage", json("{not json")),
        ("no_info", json("{}")),
        (
            "no_level",
            json(r#"{"info":{"did":"did:x","status":"DID_STATUS_ACTIVE"}}"#),
        ),
        (
            "no_status",
            json(r#"{"info":{"did":"did:x","kycLevel":"KYC_LEVEL_TWO"}}"#),
        ),
        (
            "empty_did",
            json(r#"{"info":{"did":"","status":"DID_STATUS_ACTIVE","kycLevel":"KYC_LEVEL_TWO"}}"#),
        ),
        (
            "unknown_enum",
            json(
                r#"{"info":{"did":"did:x","status":"DID_STATUS_ACTIVE","kycLevel":"KYC_LEVEL_TEN"}}"#,
            ),
        ),
        (
            "unknown_number",
            json(r#"{"info":{"did":"did:x","status":"DID_STATUS_ACTIVE","kycLevel":"99"}}"#),
        ),
        (
            "negative",
            json(r#"{"info":{"did":"did:x","status":"DID_STATUS_ACTIVE","kycLevel":"-1"}}"#),
        ),
        (
            "status_typo",
            json(r#"{"info":{"did":"did:x","status":"ACTIVE","kycLevel":"KYC_LEVEL_TWO"}}"#),
        ),
        (
            "level_number",
            json(r#"{"info":{"did":"did:x","status":"DID_STATUS_ACTIVE","kycLevel":2}}"#),
        ),
    ];
    for (addr, r) in cases {
        raw(&mut t, addr, r);
        let e = t.borrow(addr, 1_000_000).unwrap_err();
        assert!(
            matches!(
                e,
                ContractError::NoMeId {}
                    | ContractError::MeIdLookupFailed { .. }
                    | ContractError::BadChainResponse { .. }
                    | ContractError::MeIdInactive {}
            ),
            "{addr}: {e:?}"
        );
    }
    // the numeric forms jsonpb uses for known values still work
    raw(
        &mut t,
        "numeric",
        json(r#"{"info":{"did":"did:n","address":"numeric","status":"1","kycLevel":"2"}}"#),
    );
    assert!(t.borrow("numeric", 1_000_000).is_ok());
}

#[test]
fn identity_rules_hold() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    assert_eq!(t.borrow("nobody", 1).unwrap_err(), ContractError::NoMeId {});
    assert_eq!(
        t.borrow("carol", 1).unwrap_err(),
        ContractError::KycTooLow { have: 1, need: 2 }
    );
    t.human("dave", "did:me:dave", 0);
    assert_eq!(
        t.borrow("dave", 1).unwrap_err(),
        ContractError::KycTooLow { have: 0, need: 2 }
    );
    t.deactivate("bob");
    assert_eq!(
        t.borrow("bob", 1).unwrap_err(),
        ContractError::MeIdInactive {}
    );
}

/// One ME ID on two addresses has one limit, not two.
#[test]
fn one_me_id_on_two_addresses_shares_one_limit() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.human("alice2", "did:me:alice", 2);
    t.borrow("alice", 4_000_000).unwrap();
    let e = t.borrow("alice2", 1_000_000).unwrap_err();
    assert!(matches!(e, ContractError::OverLimit { .. }), "{e:?}");
}

// ------------------------------------------------------------ credit farming

/// F-07. A frozen ME ID can't climb: an on-time repayment of another loan while a
/// default is unpaid must not raise the tier (the harness also asserts tier 0).
#[test]
fn no_promotion_while_frozen() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let bad = t.borrow("alice", 2_000_000).unwrap();
    t.advance(8 * DAY);
    let good = t.borrow("alice", 2_900_000).unwrap();
    t.advance(13 * DAY + 1); // bad: past due + grace; good: 13 days old, still on time
    t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: bad })
        .unwrap();
    let r = t.repay_all("alice", good);
    assert_eq!(attr(&r, "on_time"), "true");
    assert_ne!(attr(&r, "promotion"), "promoted");
    let c = t.credit("did:me:alice");
    assert!(c.frozen);
    assert_eq!(c.record.tier, 0);
}

/// Demotion then promotion can't beat the cooldown.
#[test]
fn a_late_repayment_does_not_reset_the_cooldown() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 4_000_000).unwrap();
    t.advance(7 * DAY);
    assert_eq!(attr(&t.repay_all("alice", id), "promotion"), "promoted");
    let id = t.borrow("alice", 10_000_000).unwrap();
    t.advance(15 * DAY);
    t.repay_all("alice", id); // late: back to tier 0
    let id = t.borrow("alice", 4_000_000).unwrap();
    t.advance(7 * DAY);
    // 29 days since the promotion: the cooldown is over, so this one may promote
    assert_eq!(attr(&t.repay_all("alice", id), "promotion"), "promoted");
    let id = t.borrow("alice", 15_000_000).unwrap();
    t.advance(7 * DAY - 1);
    // the tier-1 loan was outstanding long enough? no: 1 s short of 7 days
    assert_eq!(attr(&t.repay_all("alice", id), "promotion"), "too_young");
}

// ------------------------------------------------------------ agent lines

#[test]
fn revoked_or_expired_lines_with_debt_stay_owed_and_unusable() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let exp = t.env.block.time.plus_seconds(DAY);
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "agent".into(),
            cap: Uint128::new(3_000_000),
            expires_at: Some(exp),
        },
    )
    .unwrap();
    let r = t
        .exec(
            "agent",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(2_000_000),
            },
        )
        .unwrap();
    let id: u64 = attr(&r, "loan_id").parse().unwrap();
    t.exec(
        "alice",
        0,
        ExecuteMsg::RevokeAgentLine {
            agent: "agent".into(),
        },
    )
    .unwrap();
    assert_eq!(
        t.exec(
            "agent",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(1)
            }
        )
        .unwrap_err(),
        ContractError::LineInactive {}
    );
    // the address stays bound to alice's ME ID while debt is out
    t.human("eve", "did:me:eve", 2);
    let e = t.exec(
        "eve",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "agent".into(),
            cap: Uint128::new(1),
            expires_at: None,
        },
    );
    assert_eq!(e.unwrap_err(), ContractError::LineExists {});
    // the debt is alice's: it defaults onto her ME ID
    t.advance(22 * DAY);
    t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    assert!(t.credit("did:me:alice").frozen);
    assert!(!t.credit("did:me:eve").frozen);
}

/// Two borrows in a row can't exceed the cap; lowering the cap below what's out stops new loans.
#[test]
fn agent_caps_hold_across_back_to_back_borrows() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "agent".into(),
            cap: Uint128::new(3_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    t.exec(
        "agent",
        0,
        ExecuteMsg::AgentBorrow {
            amount: Uint128::new(2_000_000),
        },
    )
    .unwrap();
    let e = t
        .exec(
            "agent",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(1_000_001),
            },
        )
        .unwrap_err();
    assert!(matches!(e, ContractError::OverLimit { .. }));
    t.exec(
        "alice",
        0,
        ExecuteMsg::UpdateAgentLine {
            agent: "agent".into(),
            cap: Uint128::new(1_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    assert!(matches!(
        t.exec(
            "agent",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(1)
            }
        )
        .unwrap_err(),
        ContractError::OverLimit { .. }
    ));
}

/// F-08. A stranger can bind someone else's agent address to their own line. The
/// agent itself can leave a line that carries no debt, so it can't be squatted.
#[test]
fn an_agent_can_leave_a_line_it_never_asked_for() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.exec(
        "bob",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "alices_agent".into(),
            cap: Uint128::new(1),
            expires_at: None,
        },
    )
    .unwrap();
    let e = t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "alices_agent".into(),
            cap: Uint128::new(1_000_000),
            expires_at: None,
        },
    );
    assert_eq!(e.unwrap_err(), ContractError::LineExists {});
    t.exec(
        "alices_agent",
        0,
        ExecuteMsg::RevokeAgentLine {
            agent: "alices_agent".into(),
        },
    )
    .unwrap();
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "alices_agent".into(),
            cap: Uint128::new(1_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    // a stranger still can't revoke someone else's line
    assert_eq!(
        t.exec(
            "mallory",
            0,
            ExecuteMsg::RevokeAgentLine {
                agent: "alices_agent".into()
            }
        )
        .unwrap_err(),
        ContractError::Unauthorized {}
    );
    // and an agent can't touch its cap or expiry
    let u = t.exec(
        "alices_agent",
        0,
        ExecuteMsg::UpdateAgentLine {
            agent: "alices_agent".into(),
            cap: Uint128::new(9_000_000),
            expires_at: None,
        },
    );
    assert_eq!(u.unwrap_err(), ContractError::Unauthorized {});
}

/// F-09. When ME moves an ME ID to a new address, the new address controls that ME
/// ID's agent lines: it can revoke them and change their cap.
#[test]
fn a_moved_me_id_keeps_control_of_its_agent_lines() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "agent".into(),
            cap: Uint128::new(3_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    t.deps.querier.dids.remove("alice");
    t.human("alice_new", "did:me:alice", 2);
    t.exec(
        "alice_new",
        0,
        ExecuteMsg::UpdateAgentLine {
            agent: "agent".into(),
            cap: Uint128::new(1_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    t.exec(
        "alice_new",
        0,
        ExecuteMsg::RevokeAgentLine {
            agent: "agent".into(),
        },
    )
    .unwrap();
    // someone holding a different ME ID still can't
    t.exec(
        "alice_new",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "agent2".into(),
            cap: Uint128::new(1),
            expires_at: None,
        },
    )
    .unwrap();
    assert_eq!(
        t.exec(
            "bob",
            0,
            ExecuteMsg::RevokeAgentLine {
                agent: "agent2".into()
            }
        )
        .unwrap_err(),
        ContractError::Unauthorized {}
    );
}

// ------------------------------------------------------------ timing

#[test]
fn auto_repay_and_default_open_exactly_on_their_boundaries() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 1_000_000).unwrap();
    t.exec("alice", 5_000_000, ExecuteMsg::FundVault {})
        .unwrap();
    let due = t.loan(id).due_at;
    t.env.block.time = due.minus_seconds(2 * DAY + 1);
    assert_eq!(
        t.exec("anyone", 0, ExecuteMsg::AutoRepay { loan_id: id })
            .unwrap_err(),
        ContractError::OutsideRepayWindow {}
    );
    t.env.block.time = due.minus_seconds(2 * DAY);
    t.exec("anyone", 0, ExecuteMsg::AutoRepay { loan_id: id })
        .unwrap();
    assert_eq!(t.loan(id).status, LoanStatus::Repaid);
    // default: refused at due + grace, allowed one second later
    let id = t.borrow("alice", 1_000_000).unwrap();
    t.exec(
        "alice",
        0,
        ExecuteMsg::WithdrawVault {
            amount: t.q(QueryMsg::Vault {
                did: "did:me:alice".into(),
            }),
        },
    )
    .unwrap();
    let due = t.loan(id).due_at;
    t.env.block.time = due.plus_seconds(7 * DAY);
    assert_eq!(
        t.exec("k", 0, ExecuteMsg::MarkDefault { loan_id: id })
            .unwrap_err(),
        ContractError::NotDefaultable {}
    );
    t.env.block.time = due.plus_seconds(7 * DAY + 1);
    t.exec("k", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    assert_eq!(
        t.exec("k", 0, ExecuteMsg::MarkDefault { loan_id: id })
            .unwrap_err(),
        ContractError::LoanNotActive {}
    );
}

/// The vault pays only its owner's loans and never more than is owed.
#[test]
fn a_vault_cannot_be_drained_into_someone_elses_loan() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let bobs = t.borrow("bob", 1_000_000).unwrap();
    t.exec("alice", 9_000_000, ExecuteMsg::FundVault {})
        .unwrap();
    t.advance(13 * DAY);
    t.exec("anyone", 0, ExecuteMsg::AutoRepay { loan_id: bobs })
        .unwrap_err();
    let mine = t.borrow("alice", 1_000_000).unwrap();
    t.advance(13 * DAY);
    t.exec("anyone", 0, ExecuteMsg::AutoRepay { loan_id: mine })
        .unwrap();
    let left: Uint128 = t.q(QueryMsg::Vault {
        did: "did:me:alice".into(),
    });
    assert_eq!(left, Uint128::new(9_000_000 - 1_010_000));
}

// ------------------------------------------------------------ griefing

#[test]
fn many_small_loans_are_capped_and_each_pays_a_fee() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.borrow("alice", 1).unwrap();
    t.borrow("alice", 1).unwrap();
    assert_eq!(
        t.borrow("alice", 1).unwrap_err(),
        ContractError::TooManyLoans { max: 2 }
    );
    let fees: u128 = (1..=2).map(|i| t.loan(i).fee.u128()).sum();
    assert_eq!(fees, 2);
}

// ------------------------------------------------------------ keys and roles

/// F-10. The underwriter and admin are separate keys, enforced by the contract.
#[test]
fn admin_and_underwriter_must_differ() {
    assert!(matches!(
        try_instantiate(with(|m| m.underwriter = "admin".into())).unwrap_err(),
        ContractError::InvalidConfig { .. }
    ));
    let mut t = T::new();
    let e = t.exec(
        "admin",
        0,
        ExecuteMsg::UpdateConfig {
            config: ConfigUpdate {
                underwriter: Some("admin".into()),
                ..Default::default()
            },
        },
    );
    assert!(matches!(
        e.unwrap_err(),
        ContractError::InvalidConfig { .. }
    ));
    // handing admin to the underwriter is refused, when proposed and when accepted
    let e = t.exec(
        "admin",
        0,
        ExecuteMsg::ProposeAdmin {
            admin: "underwriter".into(),
        },
    );
    assert!(matches!(
        e.unwrap_err(),
        ContractError::InvalidConfig { .. }
    ));
    t.exec(
        "admin",
        0,
        ExecuteMsg::ProposeAdmin {
            admin: "next".into(),
        },
    )
    .unwrap();
    t.exec(
        "admin",
        0,
        ExecuteMsg::UpdateConfig {
            config: ConfigUpdate {
                underwriter: Some("next".into()),
                ..Default::default()
            },
        },
    )
    .unwrap();
    assert!(matches!(
        t.exec("next", 0, ExecuteMsg::AcceptAdmin {}).unwrap_err(),
        ContractError::InvalidConfig { .. }
    ));
}

#[test]
fn the_underwriter_cannot_act_as_admin() {
    let mut t = T::new();
    for m in [
        ExecuteMsg::SetPaused { paused: true },
        ExecuteMsg::ProposeAdmin {
            admin: "underwriter".into(),
        },
        ExecuteMsg::UpdateConfig {
            config: ConfigUpdate {
                fee_bps: Some(5_000),
                ..Default::default()
            },
        },
    ] {
        assert_eq!(
            t.exec("underwriter", 0, m).unwrap_err(),
            ContractError::Unauthorized {}
        );
    }
    // and it can only lower: a cap above the ladder changes nothing
    t.exec(
        "underwriter",
        0,
        ExecuteMsg::SetCap {
            did: "did:me:alice".into(),
            cap: Some(Uint128::new(u128::MAX)),
            reason: "x".into(),
        },
    )
    .unwrap();
    assert_eq!(t.credit("did:me:alice").limit, Uint128::new(5_000_000));
}

/// F-11. A SetCap with an empty reason is refused with a clear error, rather than
/// producing an empty event attribute that wasmd rejects.
#[test]
fn set_cap_needs_a_reason() {
    let mut t = T::new();
    for reason in ["", "   "] {
        let e = t.exec(
            "underwriter",
            0,
            ExecuteMsg::SetCap {
                did: "did:me:alice".into(),
                cap: None,
                reason: reason.into(),
            },
        );
        assert_eq!(e.unwrap_err(), ContractError::EmptyReason {});
    }
}

#[test]
fn two_step_admin_cannot_be_hijacked() {
    let mut t = T::new();
    assert_eq!(
        t.exec("mallory", 0, ExecuteMsg::AcceptAdmin {})
            .unwrap_err(),
        ContractError::Unauthorized {}
    );
    assert_eq!(
        t.exec(
            "mallory",
            0,
            ExecuteMsg::ProposeAdmin {
                admin: "mallory".into()
            }
        )
        .unwrap_err(),
        ContractError::Unauthorized {}
    );
    t.exec(
        "admin",
        0,
        ExecuteMsg::ProposeAdmin {
            admin: "new_admin".into(),
        },
    )
    .unwrap();
    assert_eq!(
        t.exec("mallory", 0, ExecuteMsg::AcceptAdmin {})
            .unwrap_err(),
        ContractError::Unauthorized {}
    );
    // the pending admin has no power until it accepts
    assert_eq!(
        t.exec("new_admin", 0, ExecuteMsg::SetPaused { paused: true })
            .unwrap_err(),
        ContractError::Unauthorized {}
    );
    // the admin can re-point the proposal before it is accepted
    t.exec(
        "admin",
        0,
        ExecuteMsg::ProposeAdmin {
            admin: "newer_admin".into(),
        },
    )
    .unwrap();
    assert_eq!(
        t.exec("new_admin", 0, ExecuteMsg::AcceptAdmin {})
            .unwrap_err(),
        ContractError::Unauthorized {}
    );
    t.exec("newer_admin", 0, ExecuteMsg::AcceptAdmin {})
        .unwrap();
    assert_eq!(
        t.exec("admin", 0, ExecuteMsg::SetPaused { paused: true })
            .unwrap_err(),
        ContractError::Unauthorized {}
    );
    // the proposal is spent
    assert_eq!(
        t.exec("newer_admin", 0, ExecuteMsg::AcceptAdmin {})
            .unwrap_err(),
        ContractError::Unauthorized {}
    );
}

/// F-12. Fees go to a real treasury, never back into the contract where they'd sit uncounted.
#[test]
fn the_treasury_cannot_be_the_contract() {
    let contract = cosmwasm_std::testing::mock_env()
        .contract
        .address
        .to_string();
    assert!(matches!(
        try_instantiate(with(|m| m.treasury = contract.clone())).unwrap_err(),
        ContractError::InvalidConfig { .. }
    ));
    let mut t = T::new();
    let e = t.exec(
        "admin",
        0,
        ExecuteMsg::UpdateConfig {
            config: ConfigUpdate {
                treasury: Some(contract),
                ..Default::default()
            },
        },
    );
    assert!(matches!(
        e.unwrap_err(),
        ContractError::InvalidConfig { .. }
    ));
}

// ------------------------------------------------------------ external calls

/// Every message the contract emits is a plain bank send with no reply, so there is
/// no callback into the contract; state is saved before the send runs.
#[test]
fn no_submessages_no_replies_no_reentrancy() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 2_000_000).unwrap();
    let r = t
        .exec("alice", 5_000_000, ExecuteMsg::Repay { loan_id: id })
        .unwrap();
    for m in &r.messages {
        assert_eq!(m.reply_on, ReplyOn::Never);
        assert_eq!(m.id, 0);
    }
    t.advance(14 * DAY);
    let w = t
        .exec(
            "lender_s",
            0,
            ExecuteMsg::Withdraw {
                tranche: TrancheKind::Senior,
                shares: Uint128::new(1_000_000),
            },
        )
        .unwrap();
    assert!(w.messages.iter().all(|m| m.reply_on == ReplyOn::Never));
}

// ------------------------------------------------------------ migrate

/// F-13. Migrate (callable only by the wasm admin, enforced by wasmd) refuses a
/// different contract's state and a downgrade.
#[test]
fn migrate_refuses_foreign_state_and_downgrades() {
    let mut t = T::new();
    let env = t.env.clone();
    for (name, version) in [
        ("crates.io:other", "9.9.9"),
        ("crates.io:rillo-credit", "99.0.0"),
        ("crates.io:rillo-credit", "0.1.0"),
        ("crates.io:rillo-credit", "0.2.0"),
        ("crates.io:rillo-credit", "0.0.1"),
    ] {
        cw2::set_contract_version(t.deps.as_mut().storage, name, version).unwrap();
        let e = migrate(t.deps.as_mut(), env.clone(), cosmwasm_std::Empty {});
        assert!(
            matches!(e, Err(ContractError::InvalidMigration { .. })),
            "{name} {version}: {e:?}"
        );
    }
    // 0.1.x state lacks the overdue index and deposit locks (SECURITY.md B5); 0.2.x lines
    // were never accepted by their agents (F-14)
    cw2::set_contract_version(t.deps.as_mut().storage, "crates.io:rillo-credit", "0.3.0").unwrap();
    migrate(t.deps.as_mut(), env, cosmwasm_std::Empty {}).unwrap();
}

// ------------------------------------------------------------ pause

#[test]
fn pause_blocks_only_new_borrowing() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.advance(14 * DAY); // past the deposits' lock
    let id = t.borrow("alice", 2_000_000).unwrap();
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "agent".into(),
            cap: Uint128::new(1_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    t.exec("admin", 0, ExecuteMsg::SetPaused { paused: true })
        .unwrap();
    assert_eq!(
        t.borrow("bob", 1_000_000).unwrap_err(),
        ContractError::Paused {}
    );
    assert_eq!(
        t.exec(
            "agent",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(1)
            }
        )
        .unwrap_err(),
        ContractError::Paused {}
    );
    deposit(&mut t, "lender_j2", 1_000_000, TrancheKind::FirstLoss).unwrap();
    t.exec(
        "lender_s",
        0,
        ExecuteMsg::Withdraw {
            tranche: TrancheKind::Senior,
            shares: Uint128::new(1_000_000),
        },
    )
    .unwrap();
    t.exec("alice", 4_000_000, ExecuteMsg::FundVault {})
        .unwrap();
    t.exec(
        "alice",
        0,
        ExecuteMsg::WithdrawVault {
            amount: Uint128::new(1_000_000),
        },
    )
    .unwrap();
    t.advance(13 * DAY);
    t.exec("anyone", 0, ExecuteMsg::AutoRepay { loan_id: id })
        .unwrap();
    assert_eq!(t.loan(id).status, LoanStatus::Repaid);
    t.exec("anyone", 0, ExecuteMsg::ClaimProtocolFees {})
        .unwrap();
    t.exec(
        "alice",
        0,
        ExecuteMsg::RevokeAgentLine {
            agent: "agent".into(),
        },
    )
    .unwrap();
}

// ------------------------------------------------------------ queries

/// Queries answer only with on-chain data: ME IDs, amounts and addresses that are
/// already public. Nothing from ME's identity service beyond the ME ID is stored.
#[test]
fn queries_carry_no_personal_data() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.borrow("alice", 1_000_000).unwrap();
    let c = cosmwasm_std::to_json_string(&t.credit("did:me:alice")).unwrap();
    for needle in [
        "KYC",
        "kyc",
        "regionId",
        "pubkey",
        "sub_account",
        "\"address\"",
        "\"owner\"",
    ] {
        assert!(!c.contains(needle), "credit response leaks {needle}: {c}");
    }
    let _ = lvl(2);
}

/// Invalid inputs to the raw execute entry point fail cleanly.
#[test]
fn bad_addresses_fail_cleanly() {
    let mut t = T::new();
    let e = execute(
        t.deps.as_mut(),
        t.env.clone(),
        mock_info("alice", &[]),
        ExecuteMsg::OpenAgentLine {
            agent: "".into(),
            cap: Uint128::new(1),
            expires_at: None,
        },
    );
    assert!(e.is_err());
}

/// 0.4.7: only ME's "DID not found" means "no ME ID". wasmd 0.43 hands a contract a failed
/// query as its codespace and code only (`redactError`), and me-hub's Did query fails with
/// x/did's ErrDidNotFound (did/111) for an address with no ME ID. Any other failure is a lookup
/// that didn't work: it still refuses, but says so instead of calling the address unverified.
#[test]
fn a_failed_lookup_is_not_reported_as_no_me_id() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    // an address ME has never heard of: the mock answers as the chain does
    assert!(matches!(
        t.borrow("stranger", 1_000_000).unwrap_err(),
        ContractError::NoMeId {}
    ));
    let failures: Vec<(&str, SystemResult<ContractResult<Binary>>)> = vec![
        ("sys_err", SystemResult::Err(SystemError::Unknown {})),
        (
            "other_code",
            SystemResult::Ok(ContractResult::Err("codespace: sdk, code: 11".into())),
        ),
        (
            "other_module",
            SystemResult::Ok(ContractResult::Err("codespace: kyc, code: 111".into())),
        ),
    ];
    for (addr, r) in failures {
        raw(&mut t, addr, r);
        let e = t.borrow(addr, 1_000_000).unwrap_err();
        assert!(
            matches!(e, ContractError::MeIdLookupFailed { .. }),
            "{addr}: {e:?}"
        );
    }
}

/// 0.4.8 (Known limit 21): `link_wallet` asks ME about the sending wallet first, and only
/// "DID not found" lets it go on. A lookup that failed still refuses, and now says it failed
/// instead of claiming the wallet holds an ME ID of its own. A wallet ME does know is still
/// refused as holding one. Nothing is linked in any case.
#[test]
fn link_wallet_reports_a_failed_lookup_as_such() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.deps
        .querier
        .subs
        .insert("alice".into(), "wallet_x".into());
    let failures: Vec<SystemResult<ContractResult<Binary>>> = vec![
        SystemResult::Err(SystemError::Unknown {}),
        SystemResult::Ok(ContractResult::Err("codespace: sdk, code: 11".into())),
        SystemResult::Ok(ContractResult::Err("codespace: kyc, code: 111".into())),
    ];
    for r in failures {
        raw(&mut t, "wallet_x", r);
        let e = t
            .exec(
                "wallet_x",
                0,
                ExecuteMsg::LinkWallet {
                    main: "alice".into(),
                },
            )
            .unwrap_err();
        assert!(matches!(e, ContractError::MeIdLookupFailed { .. }), "{e:?}");
        assert_eq!(
            t.q::<Option<cosmwasm_std::Addr>>(QueryMsg::LinkedWallet {
                address: "wallet_x".into()
            }),
            None
        );
    }
    // a wallet ME answers for is still refused as holding its own ME ID
    t.deps.querier.subs.insert("alice".into(), "bob".into());
    assert_eq!(
        t.exec(
            "bob",
            0,
            ExecuteMsg::LinkWallet {
                main: "alice".into()
            }
        )
        .unwrap_err(),
        ContractError::WalletHasMeId {}
    );
}
