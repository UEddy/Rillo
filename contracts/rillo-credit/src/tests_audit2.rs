//! The second independent audit (SECURITY.md, B1 to B7), run against the first round
//! of fixes, kept as regression tests. Each B test failed on the code it read and now
//! asserts the fixed behaviour. The C tests are the auditor's safe-path checks.

use cosmwasm_std::{Order, Timestamp, Uint128};

use crate::contract::migrate;
use crate::error::ContractError;
use crate::msg::{ConfigUpdate, ExecuteMsg, LenderResponse, QueryMsg, TrancheKind};
use crate::state::{LoanStatus, ACTIVE_BY_DUE, LOANS};
use crate::tests::{attr, init_msg, sent, DAY, T};

fn lender(t: &T, who: &str) -> LenderResponse {
    t.q(QueryMsg::Lender {
        address: who.into(),
    })
}

fn withdraw(
    t: &mut T,
    who: &str,
    tranche: TrancheKind,
    shares: Uint128,
) -> Result<u128, ContractError> {
    let r = t.exec(who, 0, ExecuteMsg::Withdraw { tranche, shares })?;
    Ok(sent(&r).iter().map(|(_, a)| a).sum())
}

/// 10/20 USDT ladder; alice borrows 9.9 USDT and defaults: first-loss (3 USDT) is
/// wiped and senior takes 6.9 USDT.
fn wiped_pool() -> (T, u64) {
    let mut m = init_msg();
    m.limit_ladder = vec![Uint128::new(10_000_000), Uint128::new(20_000_000)];
    let mut t = T::with_config(m);
    t.fund_pool(27_000_000, 3_000_000);
    let id = t.borrow("alice", 9_900_000).unwrap();
    t.advance(22 * DAY);
    t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    assert!(t.pool().first_loss.total_assets.is_zero());
    (t, id)
}

/// B1a. After a write-off, a 100-unit deposit into the emptied first-loss layer gets
/// only a dust share of a later recovery (shared by assets, as income).
#[test]
fn b1a_write_off_does_not_reopen_recovery_capture() {
    let (mut t, id) = wiped_pool();
    t.exec("admin", 0, ExecuteMsg::WriteOff { loan_id: id })
        .unwrap();
    t.exec(
        "alice_alt",
        100,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::FirstLoss,
        },
    )
    .unwrap();
    t.repay_all("alice", id);
    assert!(!t.credit("did:me:alice").frozen);
    t.advance(14 * DAY);
    let shares = lender(&t, "alice_alt").first_loss_shares;
    let out = withdraw(&mut t, "alice_alt", TrancheKind::FirstLoss, shares).unwrap();
    assert!(
        out <= 100 + 1_000,
        "a 100-unit deposit after the write-off took {out} of the recovery"
    );
}

/// B1b. After a write-off, a full recovery goes mostly back to senior, which took
/// most of the loss, not all to first-loss.
#[test]
fn b1b_write_off_recovery_reaches_senior() {
    let (mut t, id) = wiped_pool();
    assert_eq!(t.pool().senior.total_assets.u128(), 27_000_000 - 6_900_000);
    t.exec("admin", 0, ExecuteMsg::WriteOff { loan_id: id })
        .unwrap();
    t.repay_all("alice", id);
    assert!(
        t.pool().senior.total_assets.u128() >= 27_000_000,
        "senior: {}",
        t.pool().senior.total_assets
    );
}

/// B2. A senior deposit up to exactly the first-loss minimum no longer locks
/// first-loss lenders in: their exits are measured against money lent out.
#[test]
fn b2_senior_deposit_to_the_exact_minimum_does_not_lock_first_loss_in() {
    let mut t = T::new();
    t.fund_pool(800_000_000, 200_000_000);
    t.advance(14 * DAY);
    t.borrow("alice", 1_000_000).unwrap();
    t.exec(
        "mallory",
        1_000_000_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::Senior,
        },
    )
    .unwrap();
    assert!(t.pool().new_loans_open);
    let one_pct = lender(&t, "lender_j")
        .first_loss_shares
        .multiply_ratio(1u128, 100u128);
    assert!(withdraw(&mut t, "lender_j", TrancheKind::FirstLoss, one_pct).is_ok());
}

/// B3. A stranger can't spend the vault on a later loan to force a default on the
/// overdue one: the overdue loan gets the vault first.
#[test]
fn b3_stranger_cannot_reorder_vault_spending_to_force_a_default() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let a = t.borrow("alice", 1_000_000).unwrap();
    t.advance(9 * DAY);
    let b = t.borrow("alice", 1_000_000).unwrap();
    // the vault is funded inside a's grace (0.4.4 refuses it after), then a goes past grace
    t.advance(12 * DAY);
    let owed_a = t.loan(a).owed().u128();
    t.exec("alice", owed_a, ExecuteMsg::FundVault {}).unwrap();
    t.advance(1);
    assert_eq!(
        t.exec("griefer", 0, ExecuteMsg::AutoRepay { loan_id: b })
            .unwrap_err(),
        ContractError::EarlierLoanFirst { id: a }
    );
    let r = t
        .exec("griefer", 0, ExecuteMsg::MarkDefault { loan_id: a })
        .unwrap();
    assert_eq!(attr(&r, "instead_of"), "default");
    assert_eq!(t.credit("did:me:alice").record.defaults, 0);
}

/// B4. A deposit's unlock time is fixed when it is made: a later config change
/// can't lock it again.
#[test]
fn b4_config_change_cannot_relock_deposits() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.advance(15 * DAY);
    let upd = ConfigUpdate {
        loan_term_secs: Some(10 * 365 * DAY),
        ..Default::default()
    };
    t.exec("admin", 0, ExecuteMsg::UpdateConfig { config: upd })
        .unwrap();
    let shares = lender(&t, "lender_s").senior_shares;
    assert!(withdraw(&mut t, "lender_s", TrancheKind::Senior, shares).is_ok());
}

/// B5. Migrate refuses state from 0.1.x, which has no overdue index or deposit
/// locks; such a contract must be redeployed.
#[test]
fn b5_migrate_refuses_state_without_the_new_indexes() {
    let mut t = T::new();
    cw2::set_contract_version(t.deps.as_mut().storage, "crates.io:rillo-credit", "0.1.0").unwrap();
    let e = migrate(t.deps.as_mut(), t.env.clone(), cosmwasm_std::Empty {});
    assert!(matches!(e, Err(ContractError::InvalidMigration { .. })));
}

/// B6 (known limit). More than 200 overdue loans make an exit price all lent principal
/// as at risk. This errs against the leaver, never the lenders who stay: the leaver
/// gets at most a fair share, and what it leaves behind stays in the layer.
#[test]
fn b6_many_overdue_loans_err_against_the_leaver_not_the_stayers() {
    let mut m = init_msg();
    m.max_active_loans = 20;
    let mut t = T::with_config(m);
    t.fund_pool(900_000_000, 200_000_000);
    t.checks = false; // speed: the harness rescans every loan per message
    let mut n = 0;
    'outer: for h in 0..11 {
        let who = format!("dust{h}");
        t.human(&who, &format!("did:me:{who}"), 2);
        for _ in 0..20 {
            t.borrow(&who, 1).unwrap();
            n += 1;
            if n == 201 {
                break 'outer;
            }
        }
    }
    t.advance(14 * DAY + 1);
    t.borrow("bob", 4_900_000).unwrap();
    t.checks = true;
    t.check_invariant();
    let l = lender(&t, "lender_j");
    let half = l.first_loss_shares.multiply_ratio(1u128, 2u128);
    let fair = l.first_loss_value.u128() / 2;
    let out = withdraw(&mut t, "lender_j", TrancheKind::FirstLoss, half).unwrap();
    assert!(out <= fair, "the leaver got more than its share");
}

/// B7. A late loan inside its due second is counted as overdue (exact timestamps).
#[test]
fn b7_late_loan_in_its_due_second_is_counted() {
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
    t.env.block.time = t.env.block.time.plus_nanos(100_000_000);
    let id = t.borrow("alice", 4_900_000).unwrap();
    let due = t.loan(id).due_at;
    t.env.block.time = Timestamp::from_nanos(due.nanos() + 800_000_000);
    assert!(t.env.block.time > due && t.env.block.time.seconds() == due.seconds());
    let shares = lender(&t, "lender_j").first_loss_shares;
    let out = withdraw(&mut t, "lender_j", TrancheKind::FirstLoss, shares).unwrap();
    assert!(
        out <= 100_000_000 - 2_450_000 + 1_000,
        "late loan not counted: left with {out}"
    );
}

// ----------------------------------------------------------------- safe paths

fn index_matches_active(t: &T) {
    let st = &t.deps.storage;
    let idx: Vec<(u64, u64)> = ACTIVE_BY_DUE
        .keys(st, None, None, Order::Ascending)
        .map(|k| k.unwrap())
        .collect();
    let mut act: Vec<(u64, u64)> = LOANS
        .range(st, None, None, Order::Ascending)
        .map(|r| r.unwrap().1)
        .filter(|l| l.status == LoanStatus::Active)
        .map(|l| (l.due_at.seconds(), l.id))
        .collect();
    act.sort();
    assert_eq!(idx, act, "ACTIVE_BY_DUE != active loans");
}

/// C1. The overdue index matches the active loans through every path.
#[test]
fn c1_overdue_index_tracks_every_path() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.env.block.time = t.env.block.time.plus_nanos(999_999_999);
    let a = t.borrow("alice", 1_000_000).unwrap();
    let b = t.borrow("bob", 2_000_000).unwrap();
    index_matches_active(&t);
    t.exec("alice", 300_000, ExecuteMsg::Repay { loan_id: a })
        .unwrap();
    index_matches_active(&t);
    t.exec(
        "bob",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "bot".into(),
            cap: Uint128::new(1_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    let r = t
        .exec(
            "bot",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(500_000),
            },
        )
        .unwrap();
    let c: u64 = attr(&r, "loan_id").parse().unwrap();
    t.exec("bob", 600_000, ExecuteMsg::FundVault {}).unwrap();
    t.advance(13 * DAY);
    t.exec("x", 0, ExecuteMsg::AutoRepay { loan_id: c })
        .unwrap();
    index_matches_active(&t);
    // funded before a's grace ends (0.4.4 refuses vault deposits after it)
    t.exec("alice", 2_000_000, ExecuteMsg::FundVault {})
        .unwrap();
    t.advance(9 * DAY);
    t.exec("x", 0, ExecuteMsg::MarkDefault { loan_id: a })
        .unwrap();
    index_matches_active(&t);
    t.exec("x", 0, ExecuteMsg::MarkDefault { loan_id: b })
        .unwrap();
    index_matches_active(&t);
    t.repay_all("bob", b);
    index_matches_active(&t);
    assert_eq!(
        ACTIVE_BY_DUE
            .keys(&t.deps.storage, None, None, Order::Ascending)
            .count(),
        0
    );
}

/// C2. After the new holder of a moved ME ID takes a line over, the old address and
/// strangers can neither change nor revoke it.
#[test]
fn c2_old_address_loses_the_line_after_takeover() {
    let mut t = T::new();
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "bot".into(),
            cap: Uint128::new(1_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    t.human("alice_new", "did:me:alice", 2);
    t.deps
        .querier
        .rebound
        .insert("alice".into(), "alice_new".into());
    t.exec(
        "alice_new",
        0,
        ExecuteMsg::UpdateAgentLine {
            agent: "bot".into(),
            cap: Uint128::new(1),
            expires_at: None,
        },
    )
    .unwrap();
    for who in ["alice", "bob", "stranger"] {
        let u = t.exec(
            who,
            0,
            ExecuteMsg::UpdateAgentLine {
                agent: "bot".into(),
                cap: Uint128::new(9_000_000),
                expires_at: None,
            },
        );
        let r = t.exec(
            who,
            0,
            ExecuteMsg::RevokeAgentLine {
                agent: "bot".into(),
            },
        );
        assert!(u.is_err() && r.is_err(), "{who}");
    }
}

/// C3. Paying the overdue loan yourself to dodge the haircut costs more than it saves.
#[test]
fn c3_paying_the_overdue_loan_to_dodge_the_haircut_does_not_pay() {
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
    let owed = t.loan(id).owed().u128();
    t.exec("lender_j", owed, ExecuteMsg::Repay { loan_id: id })
        .unwrap();
    let shares = lender(&t, "lender_j").first_loss_shares;
    let out = withdraw(&mut t, "lender_j", TrancheKind::FirstLoss, shares).unwrap();
    assert!((out as i128 - owed as i128) < (100_000_000 - 2_450_000) as i128);
}

/// C4. A stranger can't touch a lender's position.
#[test]
fn c4_strangers_cannot_touch_a_lenders_position() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.advance(15 * DAY);
    t.exec(
        "mallory",
        1_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::FirstLoss,
        },
    )
    .unwrap();
    let s = lender(&t, "lender_s").senior_shares;
    assert_eq!(
        withdraw(&mut t, "mallory", TrancheKind::Senior, s).unwrap_err(),
        ContractError::InsufficientShares {}
    );
    assert!(withdraw(&mut t, "lender_s", TrancheKind::Senior, s).is_ok());
}

/// C5. The books balance through a haircut exit, a write-off and a recovery.
#[test]
fn c5_books_balance_through_haircut_write_off_and_recovery() {
    let (mut t, id) = wiped_pool();
    t.exec("admin", 0, ExecuteMsg::WriteOff { loan_id: id })
        .unwrap();
    t.exec(
        "lender_j",
        1_000_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::FirstLoss,
        },
    )
    .unwrap();
    let half = lender(&t, "lender_s")
        .senior_shares
        .multiply_ratio(1u128, 2u128);
    t.exec(
        "lender_s",
        0,
        ExecuteMsg::Withdraw {
            tranche: TrancheKind::Senior,
            shares: half,
        },
    )
    .unwrap();
    t.repay_all("alice", id);
    t.exec("any", 0, ExecuteMsg::ClaimProtocolFees {}).unwrap();
}
