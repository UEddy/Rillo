//! Full lifecycles through the public message API only. The harness checks every
//! invariant (bank balance, tranche sums, shares, vaults, debt, score, limits,
//! freeze, agent lines, no value from nowhere) after every message.

use cosmwasm_std::Uint128;

use crate::error::ContractError;
use crate::msg::{ConfigUpdate, ExecuteMsg, LenderResponse, QueryMsg, TrancheKind};
use crate::state::LoanStatus;
use crate::tests::{attr, sent, DAY, T};

fn lender(t: &T, who: &str) -> LenderResponse {
    t.q(QueryMsg::Lender {
        address: who.into(),
    })
}

fn deposit(t: &mut T, who: &str, amount: u128, tranche: TrancheKind) {
    t.exec(who, amount, ExecuteMsg::Deposit { tranche })
        .unwrap();
}

fn fixed_deposit(t: &mut T, id: u64, account: &str, end: &str) {
    t.deps.querier.deposits.insert(
        id,
        format!(
            r#"{{"FixedDeposit":{{"id":"{id}","account":"{account}","principal":{{"denom":"umec","amount":"5000000"}},"interest":{{"denom":"umec","amount":"0"}},"start_time":"2026-01-01T00:00:00Z","end_time":"{end}","term":"12","rate":"0.05"}}}}"#
        ),
    );
}

/// One person, start to finish: commitment bonus, promotion with both brakes, the
/// vault and auto-repay, a default that freezes the ME ID, ME moving the ME ID to a
/// new address mid-loan, recovery from the new address, and climbing again.
#[test]
fn a_borrower_climbs_defaults_moves_recovers_and_climbs_again() {
    let mut t = T::new();
    deposit(&mut t, "senior_a", 800_000_000, TrancheKind::Senior);
    deposit(&mut t, "junior_a", 150_000_000, TrancheKind::FirstLoss);
    deposit(&mut t, "junior_b", 50_000_000, TrancheKind::FirstLoss);

    // commitment bonus: a fixed deposit alice owns, locked a year -> tier 1, cooldown starts
    fixed_deposit(&mut t, 1, "alice", "2028-01-01T00:00:00Z");
    let r = t
        .exec(
            "alice",
            0,
            ExecuteMsg::VerifyCommitment {
                fixed_deposit_id: 1,
            },
        )
        .unwrap();
    assert_eq!(attr(&r, "tier"), "1");
    assert_eq!(t.credit("did:me:alice").limit, Uint128::new(20_000_000));

    // a big loan repaid after 3 days: on time, +25, but too young and inside the cooldown
    let id = t.borrow("alice", 15_000_000).unwrap();
    t.advance(3 * DAY);
    let r = t.repay_all("alice", id);
    assert_eq!(
        (attr(&r, "on_time").as_str(), attr(&r, "promotion").as_str()),
        ("true", "too_young")
    );
    assert_eq!(t.credit("did:me:alice").score.score, 500 + 30 + 25);

    // held 7 days and 10 days after the bonus: promoted to tier 2
    let id = t.borrow("alice", 15_000_000).unwrap();
    t.advance(7 * DAY);
    let r = t.repay_all("alice", id);
    assert_eq!(attr(&r, "promotion"), "promoted");
    assert_eq!(t.credit("did:me:alice").record.tier, 2);
    let c = t.credit("did:me:alice");
    assert_eq!(
        c.next_promotion_after,
        Some(t.env.block.time.plus_seconds(7 * DAY))
    );

    // the vault pays a loan inside the auto-repay window; anyone may trigger it
    let id = t.borrow("alice", 30_000_000).unwrap();
    t.exec("alice", 31_000_000, ExecuteMsg::FundVault {})
        .unwrap();
    t.advance(12 * DAY);
    let r = t
        .exec("keeper", 0, ExecuteMsg::AutoRepay { loan_id: id })
        .unwrap();
    assert_eq!(attr(&r, "closed"), "true");
    assert_eq!(
        attr(&r, "promotion"),
        "promoted",
        "held 12 days, 12 days after the last step"
    );
    assert_eq!(t.credit("did:me:alice").record.tier, 3);
    let left: Uint128 = t.q(QueryMsg::Vault {
        did: "did:me:alice".into(),
    });
    assert_eq!(left, Uint128::new(31_000_000 - 30_300_000));
    t.exec("alice", 0, ExecuteMsg::WithdrawVault { amount: left })
        .unwrap();

    // a loan goes bad; ME moves the ME ID to a new address while it's out
    let id = t.borrow("alice", 100_000_000).unwrap();
    t.exec("alice", 10_000_000, ExecuteMsg::Repay { loan_id: id })
        .unwrap();
    t.human("alice_phone2", "did:me:alice", 2);
    t.deps
        .querier
        .rebound
        .insert("alice".into(), "alice_phone2".into());
    assert_eq!(
        t.borrow("alice", 1_000_000).unwrap_err(),
        ContractError::NoMeId {}
    );
    t.advance(21 * DAY + 1);
    let r = t
        .exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    assert_eq!(attr(&r, "loss"), "90000000");
    let c = t.credit("did:me:alice");
    assert!(c.frozen);
    assert_eq!((c.record.tier, c.limit), (0, Uint128::zero()));
    assert_eq!(
        t.borrow("alice_phone2", 1_000_000).unwrap_err(),
        ContractError::Frozen {}
    );

    // lenders under loss: first-loss took it; deposits into it wait for the recovery
    let p = t.pool();
    assert_eq!(p.first_loss.unrecovered_loss, Uint128::new(90_000_000));
    assert_eq!(p.senior.unrecovered_loss, Uint128::zero());
    let e = t.exec(
        "newcomer",
        1_000_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::FirstLoss,
        },
    );
    assert_eq!(e.unwrap_err(), ContractError::TrancheImpaired {});
    // a first-loss lender leaves at the marked-down value: 50/200 of what's left
    let jb = lender(&t, "junior_b");
    let before = jb.first_loss_value.u128();
    let w = t
        .exec(
            "junior_b",
            0,
            ExecuteMsg::Withdraw {
                tranche: TrancheKind::FirstLoss,
                shares: jb.first_loss_shares,
            },
        )
        .unwrap();
    assert_eq!(sent(&w)[0].1, before);
    assert!(
        before < 50_000_000,
        "junior_b bears its share of the loss: {before}"
    );

    // the new address repays the defaulted loan in full: recovered, unfrozen, strike stays
    t.repay_all("alice_phone2", id);
    assert_eq!(t.loan(id).status, LoanStatus::Recovered);
    let c = t.credit("did:me:alice");
    assert!(!c.frozen);
    assert_eq!((c.record.defaults, c.record.tier), (1, 0));
    assert_eq!(t.pool().first_loss.unrecovered_loss, Uint128::zero());
    // the recovery went to the first-loss lender who stayed
    assert!(lender(&t, "junior_a").first_loss_value > Uint128::new(150_000_000 - 1));
    // the layer takes deposits again
    deposit(&mut t, "newcomer", 1_000_000, TrancheKind::FirstLoss);

    // climbing again from tier 0, from the new address
    t.advance(7 * DAY);
    let id = t.borrow("alice_phone2", 2_500_000).unwrap();
    t.advance(7 * DAY);
    assert_eq!(
        attr(&t.repay_all("alice_phone2", id), "promotion"),
        "promoted"
    );
    assert_eq!(t.credit("did:me:alice").record.tier, 1);
}

/// An agent's line from opening to reuse: borrowing on the owner's ME ID, the owner's
/// vault paying the agent's loan, cap changes, revocation with debt out, the agent
/// leaving, ME moving the owner's ME ID, and the new holder taking the line over.
#[test]
fn an_agent_line_from_open_to_reuse() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "bot".into(),
            cap: Uint128::new(3_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    let r = t
        .exec(
            "bot",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(2_000_000),
            },
        )
        .unwrap();
    let id: u64 = attr(&r, "loan_id").parse().unwrap();
    assert_eq!(
        sent(&r),
        vec![("bot".to_string(), 2_000_000)],
        "the agent gets the money"
    );
    assert_eq!(
        t.credit("did:me:alice").record.outstanding,
        Uint128::new(2_020_000),
        "the owner owes it"
    );

    // the agent repays half; the owner's vault pays the rest in the window
    t.exec("bot", 1_000_000, ExecuteMsg::Repay { loan_id: id })
        .unwrap();
    let line: crate::state::AgentLine = t.q(QueryMsg::AgentLine {
        agent: "bot".into(),
    });
    assert_eq!(line.outstanding, Uint128::new(1_000_000));
    t.exec("alice", 1_020_000, ExecuteMsg::FundVault {})
        .unwrap();
    t.advance(12 * DAY);
    t.exec("anyone", 0, ExecuteMsg::AutoRepay { loan_id: id })
        .unwrap();
    assert_eq!(t.loan(id).status, LoanStatus::Repaid);

    // cap lowered below what's out: no new agent borrowing until it's paid down
    let r = t
        .exec(
            "bot",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(2_500_000),
            },
        )
        .unwrap();
    let id: u64 = attr(&r, "loan_id").parse().unwrap();
    t.exec(
        "alice",
        0,
        ExecuteMsg::UpdateAgentLine {
            agent: "bot".into(),
            cap: Uint128::new(1_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    assert!(matches!(
        t.exec(
            "bot",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(1)
            }
        )
        .unwrap_err(),
        ContractError::OverLimit { .. }
    ));

    // ME moves alice's ME ID: the bot's old line stops; the new holder takes it over
    t.human("alice_new", "did:me:alice", 2);
    t.deps
        .querier
        .rebound
        .insert("alice".into(), "alice_new".into());
    assert!(t
        .exec(
            "bot",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(1)
            }
        )
        .is_err());
    t.exec(
        "alice_new",
        0,
        ExecuteMsg::UpdateAgentLine {
            agent: "bot".into(),
            cap: Uint128::new(4_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    t.exec(
        "bot",
        0,
        ExecuteMsg::AgentBorrow {
            amount: Uint128::new(500_000),
        },
    )
    .unwrap();

    // revoked with debt out: the address stays bound until the debt is paid
    t.exec(
        "alice_new",
        0,
        ExecuteMsg::RevokeAgentLine {
            agent: "bot".into(),
        },
    )
    .unwrap();
    assert_eq!(
        t.exec(
            "bot",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(1)
            }
        )
        .unwrap_err(),
        ContractError::LineInactive {}
    );
    let e = t.exec(
        "bob",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "bot".into(),
            cap: Uint128::new(1),
            expires_at: None,
        },
    );
    assert_eq!(e.unwrap_err(), ContractError::LineExists {});
    t.repay_all("alice_new", id);
    let ids: Vec<u64> = t
        .q::<crate::msg::LoansResponse>(QueryMsg::LoansByDid {
            did: "did:me:alice".into(),
            start_after: None,
            limit: None,
        })
        .loans
        .into_iter()
        .filter(|l| l.status == LoanStatus::Active)
        .map(|l| l.id)
        .collect();
    for i in ids {
        t.repay_all("alice_new", i);
    }
    // settled: the address is free for another owner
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
    // and the agent can leave it
    t.exec(
        "bot",
        0,
        ExecuteMsg::RevokeAgentLine {
            agent: "bot".into(),
        },
    )
    .unwrap();
}

/// The admin's side: pause, a config change, two-step handover, protocol fees,
/// writing off a loss nobody will repay, and the senior layer under a big default.
#[test]
fn the_admin_side_and_a_loss_that_reaches_senior() {
    let mut t = T::new();
    t.fund_pool(27_000_000, 3_000_000);
    // bob climbs to tier 2 so one loan can exceed the first-loss layer
    let id = t.borrow("bob", 4_000_000).unwrap();
    t.advance(7 * DAY);
    t.repay_all("bob", id);
    let id = t.borrow("bob", 15_000_000).unwrap();
    t.advance(7 * DAY);
    t.repay_all("bob", id);
    assert_eq!(t.credit("did:me:bob").record.tier, 2);

    // pause: borrowing stops, nothing else does
    t.exec("admin", 0, ExecuteMsg::SetPaused { paused: true })
        .unwrap();
    assert_eq!(t.borrow("bob", 1).unwrap_err(), ContractError::Paused {});
    t.exec("admin", 0, ExecuteMsg::SetPaused { paused: false })
        .unwrap();

    // a 10 USDT default: 3.19 first-loss (all of it), the rest senior
    let id = t.borrow("bob", 10_000_000).unwrap();
    t.advance(22 * DAY);
    let r = t
        .exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    let (jl, sl): (u128, u128) = (
        attr(&r, "first_loss_absorbed").parse().unwrap(),
        attr(&r, "senior_absorbed").parse().unwrap(),
    );
    assert_eq!(jl + sl, 10_000_000);
    let p = t.pool();
    assert!(
        p.first_loss.total_assets.is_zero() && sl > 0,
        "first-loss is used up before senior pays"
    );
    assert!(!p.new_loans_open);
    // both layers are closed to deposits while the loss is unrecovered
    assert_eq!(
        t.exec(
            "x",
            1_000,
            ExecuteMsg::Deposit {
                tranche: TrancheKind::Senior
            }
        )
        .unwrap_err(),
        ContractError::TrancheImpaired {}
    );

    // the admin hands over in two steps; only the new admin can write the loss off
    t.exec(
        "admin",
        0,
        ExecuteMsg::ProposeAdmin {
            admin: "admin2".into(),
        },
    )
    .unwrap();
    assert_eq!(
        t.exec("admin2", 0, ExecuteMsg::WriteOff { loan_id: id })
            .unwrap_err(),
        ContractError::Unauthorized {}
    );
    t.exec("admin2", 0, ExecuteMsg::AcceptAdmin {}).unwrap();
    assert_eq!(
        t.exec("admin", 0, ExecuteMsg::WriteOff { loan_id: id })
            .unwrap_err(),
        ContractError::Unauthorized {}
    );
    let r = t
        .exec("admin2", 0, ExecuteMsg::WriteOff { loan_id: id })
        .unwrap();
    assert_eq!(attr(&r, "senior_written_off"), sl.to_string());
    // fresh first-loss capital reopens lending
    t.exec(
        "lender_j2",
        5_000_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::FirstLoss,
        },
    )
    .unwrap();
    assert!(t.pool().new_loans_open);
    // a late recovery after the write-off is income for both layers, split by their
    // assets: senior, which took most of the loss, gets most of it
    let (s0, j0) = (
        t.pool().senior.total_assets,
        t.pool().first_loss.total_assets,
    );
    t.exec("bob", 1_000_000, ExecuteMsg::Repay { loan_id: id })
        .unwrap();
    let (s1, j1) = (
        t.pool().senior.total_assets,
        t.pool().first_loss.total_assets,
    );
    assert_eq!((s1 - s0) + (j1 - j0), Uint128::new(1_000_000));
    assert!(s1 - s0 > j1 - j0, "senior gets the larger share");
    // written off twice: refused
    assert_eq!(
        t.exec("admin2", 0, ExecuteMsg::WriteOff { loan_id: id })
            .unwrap_err(),
        ContractError::LoanNotActive {}
    );

    // config changes are admin-only and validated; protocol fees always go to the treasury
    let e = t.exec(
        "admin2",
        0,
        ExecuteMsg::UpdateConfig {
            config: ConfigUpdate {
                fee_bps: Some(0),
                ..Default::default()
            },
        },
    );
    assert!(matches!(
        e.unwrap_err(),
        ContractError::InvalidConfig { .. }
    ));
    t.exec(
        "admin2",
        0,
        ExecuteMsg::UpdateConfig {
            config: ConfigUpdate {
                fee_bps: Some(200),
                ..Default::default()
            },
        },
    )
    .unwrap();
    let r = t
        .exec("anyone", 0, ExecuteMsg::ClaimProtocolFees {})
        .unwrap();
    assert_eq!(sent(&r)[0].0, "treasury");
    // senior lenders leave with what's left, after their lock
    let ls = lender(&t, "lender_s");
    t.exec(
        "lender_s",
        0,
        ExecuteMsg::Withdraw {
            tranche: TrancheKind::Senior,
            shares: ls.senior_shares.multiply_ratio(1u128, 2u128),
        },
    )
    .unwrap();
}
