//! Property tests: random sequences of every action, many seeds. After every step
//! the harness checks the global invariants (tests.rs `check_invariant`); this file
//! adds the step-by-step rules:
//! - pause stops only new borrowing;
//! - first-loss absorbs a loss before senior pays any of it;
//! - a vault pays only its own ME ID's loans, and never more than it holds;
//! - a freeze ends only when that ME ID's defaulted debt is repaid;
//! - the underwriter's cap never lifts a limit above the ladder (in check_invariant);
//! - score always 300..=850 (in check_invariant);
//! - a linked wallet borrows only while it is linked and ME lists it as the ME ID's
//!   sub-account, and its loans land on that ME ID's record.
//!
//! PROPTEST_CASES raises the number of seeds (default 512 per property here).

use std::collections::BTreeMap;

use cosmwasm_std::{Addr, Uint128};
use proptest::prelude::*;

use crate::error::ContractError;
use crate::msg::{ExecuteMsg, QueryMsg, TrancheKind};
use crate::state::{LoanStatus, LINES, OFFERS, VAULTS, WALLET_LINKS};
use crate::tests::{attr, DAY, T};

const HUMANS: [&str; 3] = ["alice", "bob", "carol"];
const DIDS: [&str; 3] = ["did:me:alice", "did:me:bob", "did:me:carol"];
const LENDERS: [&str; 5] = ["lender1", "lender2", "lender3", "lender_s", "lender_j"];
const AGENTS: [&str; 2] = ["bot1", "bot2"];

#[derive(Debug, Clone)]
enum Act {
    Deposit {
        who: usize,
        junior: bool,
        amount: u128,
    },
    Withdraw {
        who: usize,
        junior: bool,
        pct: u8,
    },
    Borrow {
        who: usize,
        amount: u128,
    },
    Repay {
        loan: usize,
        payer: usize,
        amount: u128,
    },
    RepayAll {
        loan: usize,
    },
    FundVault {
        who: usize,
        amount: u128,
    },
    WithdrawVault {
        who: usize,
        amount: u128,
    },
    AutoRepay {
        loan: usize,
    },
    MarkDefault {
        loan: usize,
    },
    OpenLine {
        owner: usize,
        agent: usize,
        cap: u128,
    },
    AgentBorrow {
        agent: usize,
        amount: u128,
    },
    Revoke {
        by_agent: bool,
        agent: usize,
        owner: usize,
    },
    /// The agent accepts the offer from an owner's ME ID.
    Accept {
        agent: usize,
        owner: usize,
    },
    /// Someone who is not the agent tries to accept an offer to it (always refused).
    AcceptByStranger {
        stranger: usize,
        agent: usize,
        owner: usize,
    },
    Reject {
        agent: usize,
        owner: usize,
    },
    Cancel {
        owner: usize,
        agent: usize,
    },
    SetCap {
        did: usize,
        cap: Option<u128>,
    },
    Pause(bool),
    /// A level-1 ME ID tries to borrow (always refused).
    BorrowUnverified(u128),
    WriteOff {
        loan: usize,
    },
    Claim,
    Donate(u128),
    /// ME moves alice's ME ID to a new address (once).
    MoveAlice,
    /// bob's EVM sub-account links itself to bob's ME ID
    LinkBob,
    /// bob's EVM sub-account borrows
    LinkedBorrow(u128),
    /// ME drops or restores bob's sub-account binding
    ToggleBobSub,
    Advance(u64),
}

fn act() -> impl Strategy<Value = Act> {
    let amt = prop_oneof![1u128..200, 1_000u128..5_000_000, 5_000_000u128..60_000_000];
    prop_oneof![
        1 => (0..5usize, any::<bool>(), amt.clone()).prop_map(|(who, junior, amount)| Act::Deposit { who, junior, amount }),
        2 => (0..5usize, any::<bool>(), 1u8..=100).prop_map(|(who, junior, pct)| Act::Withdraw { who, junior, pct }),
        3 => (0..3usize, amt.clone()).prop_map(|(who, amount)| Act::Borrow { who, amount }),
        1 => (0..12usize, 0..3usize, amt.clone()).prop_map(|(loan, payer, amount)| Act::Repay { loan, payer, amount }),
        2 => (0..12usize).prop_map(|loan| Act::RepayAll { loan }),
        1 => (0..3usize, amt.clone()).prop_map(|(who, amount)| Act::FundVault { who, amount }),
        1 => (0..3usize, amt.clone()).prop_map(|(who, amount)| Act::WithdrawVault { who, amount }),
        1 => (0..12usize).prop_map(|loan| Act::AutoRepay { loan }),
        2 => (0..12usize).prop_map(|loan| Act::MarkDefault { loan }),
        1 => (0..3usize, 0..2usize, amt.clone()).prop_map(|(owner, agent, cap)| Act::OpenLine { owner, agent, cap }),
        3 => (0..2usize, amt.clone()).prop_map(|(agent, amount)| Act::AgentBorrow { agent, amount }),
        1 => (any::<bool>(), 0..2usize, 0..3usize).prop_map(|(by_agent, agent, owner)| Act::Revoke { by_agent, agent, owner }),
        4 => (0..2usize, 0..3usize).prop_map(|(agent, owner)| Act::Accept { agent, owner }),
        1 => (0..3usize, 0..2usize, 0..3usize).prop_map(|(stranger, agent, owner)| Act::AcceptByStranger { stranger, agent, owner }),
        1 => (0..2usize, 0..3usize).prop_map(|(agent, owner)| Act::Reject { agent, owner }),
        1 => (0..3usize, 0..2usize).prop_map(|(owner, agent)| Act::Cancel { owner, agent }),
        1 => (0..3usize, proptest::option::of(0u128..60_000_000)).prop_map(|(did, cap)| Act::SetCap { did, cap }),
        1 => prop_oneof![1 => Just(true), 3 => Just(false)].prop_map(Act::Pause),
        1 => (1u128..5_000_000).prop_map(Act::BorrowUnverified),
        1 => (0..12usize).prop_map(|loan| Act::WriteOff { loan }),
        1 => Just(Act::Claim),
        1 => (1u128..10_000_000).prop_map(Act::Donate),
        1 => Just(Act::MoveAlice),
        1 => Just(Act::LinkBob),
        2 => amt.clone().prop_map(Act::LinkedBorrow),
        1 => Just(Act::ToggleBobSub),
        4 => prop_oneof![1u64..3_600, DAY..3 * DAY, 7 * DAY..15 * DAY, 20 * DAY..30 * DAY].prop_map(Act::Advance),
    ]
}

struct Sim {
    t: T,
    moved: bool,
}

impl Sim {
    fn new() -> Self {
        let mut t = T::new();
        t.human("carol", "did:me:carol", 2);
        // every offer, accept, reject and cancel is a step of its own here
        t.auto_accept = false;
        t.human("dave", "did:me:dave", 1);
        t.deps.querier.subs.insert("bob".into(), "bob_evm".into());
        t.fund_pool(300_000_000, 60_000_000);
        Sim { t, moved: false }
    }

    fn human(&self, i: usize) -> &'static str {
        if i == 0 && self.moved {
            "alice_new"
        } else {
            HUMANS[i]
        }
    }

    fn loan_ids(&self) -> u64 {
        self.t
            .q::<crate::msg::LoansResponse>(QueryMsg::Loans {
                start_after: None,
                limit: Some(100),
            })
            .loans
            .len() as u64
    }

    /// An ME ID with a pending offer to this agent (picked by `i`), or DIDS[i] if none.
    fn offered_did(&self, agent: usize, i: usize) -> String {
        let a = Addr::unchecked(AGENTS[agent]);
        let dids: Vec<String> = DIDS
            .iter()
            .filter(|d| OFFERS.has(&self.t.deps.storage, (**d, &a)))
            .map(|d| d.to_string())
            .collect();
        if dids.is_empty() {
            DIDS[i].to_string()
        } else {
            dids[i % dids.len()].clone()
        }
    }

    fn vaults(&self) -> BTreeMap<String, Uint128> {
        VAULTS
            .range(
                &self.t.deps.storage,
                None,
                None,
                cosmwasm_std::Order::Ascending,
            )
            .map(|r| r.unwrap())
            .collect()
    }

    fn frozen(&self) -> Vec<bool> {
        DIDS.iter().map(|d| self.t.credit(d).frozen).collect()
    }

    fn step(&mut self, a: &Act) {
        let paused_before = self.t.q::<crate::state::Config>(QueryMsg::Config {}).paused;
        let frozen_before = self.frozen();
        let vaults_before = self.vaults();
        let n = self.loan_ids();
        let live_before: Vec<bool> = AGENTS
            .iter()
            .map(|a| {
                LINES
                    .may_load(&self.t.deps.storage, &Addr::unchecked(*a))
                    .unwrap()
                    .is_some_and(|l| !l.revoked)
            })
            .collect();
        let pick = |i: usize| -> Option<u64> { (n > 0).then(|| (i as u64 % n) + 1) };
        let tranche = |j: bool| {
            if j {
                TrancheKind::FirstLoss
            } else {
                TrancheKind::Senior
            }
        };

        let (borrowing, repaid_did, res): (
            bool,
            Option<String>,
            Result<cosmwasm_std::Response, ContractError>,
        ) = match a.clone() {
            Act::Deposit {
                who,
                junior,
                amount,
            } => (
                false,
                None,
                self.t.exec(
                    LENDERS[who],
                    amount,
                    ExecuteMsg::Deposit {
                        tranche: tranche(junior),
                    },
                ),
            ),
            Act::Withdraw { who, junior, pct } => {
                let l: crate::msg::LenderResponse = self.t.q(QueryMsg::Lender {
                    address: LENDERS[who].into(),
                });
                let held = if junior {
                    l.first_loss_shares
                } else {
                    l.senior_shares
                };
                let shares = held.multiply_ratio(pct as u128, 100u128);
                (
                    false,
                    None,
                    self.t.exec(
                        LENDERS[who],
                        0,
                        ExecuteMsg::Withdraw {
                            tranche: tranche(junior),
                            shares,
                        },
                    ),
                )
            }
            Act::Borrow { who, amount } => (
                true,
                None,
                self.t.exec(
                    self.human(who),
                    0,
                    ExecuteMsg::Borrow {
                        amount: Uint128::new(amount),
                    },
                ),
            ),
            Act::Repay {
                loan,
                payer,
                amount,
            } => match pick(loan) {
                Some(id) => {
                    let did = self.t.loan(id).did;
                    (
                        false,
                        Some(did),
                        self.t
                            .exec(LENDERS[payer], amount, ExecuteMsg::Repay { loan_id: id }),
                    )
                }
                None => return,
            },
            Act::RepayAll { loan } => match pick(loan) {
                Some(id) => {
                    let l = self.t.loan(id);
                    let owed = l.owed().u128();
                    if owed == 0 {
                        return;
                    }
                    (
                        false,
                        Some(l.did),
                        self.t
                            .exec("payer", owed, ExecuteMsg::Repay { loan_id: id }),
                    )
                }
                None => return,
            },
            Act::FundVault { who, amount } => (
                false,
                None,
                self.t
                    .exec(self.human(who), amount, ExecuteMsg::FundVault {}),
            ),
            Act::WithdrawVault { who, amount } => (
                false,
                None,
                self.t.exec(
                    self.human(who),
                    0,
                    ExecuteMsg::WithdrawVault {
                        amount: Uint128::new(amount),
                    },
                ),
            ),
            Act::AutoRepay { loan } => match pick(loan) {
                Some(id) => {
                    let did = self.t.loan(id).did;
                    (
                        false,
                        Some(did),
                        self.t
                            .exec("keeper", 0, ExecuteMsg::AutoRepay { loan_id: id }),
                    )
                }
                None => return,
            },
            Act::MarkDefault { loan } => match pick(loan) {
                Some(id) => (
                    false,
                    None,
                    self.t
                        .exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id }),
                ),
                None => return,
            },
            Act::OpenLine { owner, agent, cap } => (
                false,
                None,
                self.t.exec(
                    self.human(owner),
                    0,
                    ExecuteMsg::OpenAgentLine {
                        agent: AGENTS[agent].into(),
                        cap: Uint128::new(cap),
                        expires_at: None,
                    },
                ),
            ),
            Act::Accept { agent, owner } => {
                // usually one of the offers actually made to this agent
                let did = self.offered_did(agent, owner);
                let had_offer = OFFERS.has(
                    &self.t.deps.storage,
                    (did.as_str(), &Addr::unchecked(AGENTS[agent])),
                );
                let r = self.t.exec(
                    AGENTS[agent],
                    0,
                    ExecuteMsg::AcceptAgentLine { did: did.clone() },
                );
                // a line goes live only from an offer the agent itself accepts
                if r.is_ok() {
                    assert!(had_offer, "accepted without an offer");
                    let l = LINES
                        .load(&self.t.deps.storage, &Addr::unchecked(AGENTS[agent]))
                        .unwrap();
                    assert_eq!(l.did, did);
                }
                (false, None, r)
            }
            Act::AcceptByStranger {
                stranger,
                agent,
                owner,
            } => {
                let who = self.human(stranger);
                let line_before = LINES
                    .may_load(&self.t.deps.storage, &Addr::unchecked(AGENTS[agent]))
                    .unwrap();
                let r = self.t.exec(
                    who,
                    0,
                    ExecuteMsg::AcceptAgentLine {
                        did: DIDS[owner].into(),
                    },
                );
                // the stranger can only ever accept offers made to itself: never the agent's
                let line_after = LINES
                    .may_load(&self.t.deps.storage, &Addr::unchecked(AGENTS[agent]))
                    .unwrap();
                assert_eq!(
                    line_before, line_after,
                    "a stranger changed {}'s line",
                    AGENTS[agent]
                );
                (false, None, r)
            }
            Act::Reject { agent, owner } => {
                let did = self.offered_did(agent, owner);
                (
                    false,
                    None,
                    self.t
                        .exec(AGENTS[agent], 0, ExecuteMsg::RejectAgentLine { did }),
                )
            }
            Act::Cancel { owner, agent } => (
                false,
                None,
                self.t.exec(
                    self.human(owner),
                    0,
                    ExecuteMsg::CancelAgentLine {
                        agent: AGENTS[agent].into(),
                    },
                ),
            ),
            Act::AgentBorrow { agent, amount } => (
                true,
                None,
                self.t.exec(
                    AGENTS[agent],
                    0,
                    ExecuteMsg::AgentBorrow {
                        amount: Uint128::new(amount),
                    },
                ),
            ),
            Act::Revoke {
                by_agent,
                agent,
                owner,
            } => {
                let who = if by_agent {
                    AGENTS[agent]
                } else {
                    self.human(owner)
                };
                (
                    false,
                    None,
                    self.t.exec(
                        who,
                        0,
                        ExecuteMsg::RevokeAgentLine {
                            agent: AGENTS[agent].into(),
                        },
                    ),
                )
            }
            Act::SetCap { did, cap } => (
                false,
                None,
                self.t.exec(
                    "underwriter",
                    0,
                    ExecuteMsg::SetCap {
                        did: DIDS[did].into(),
                        cap: cap.map(Uint128::new),
                        reason: "rule".into(),
                    },
                ),
            ),
            Act::BorrowUnverified(x) => {
                let r = self.t.exec(
                    "dave",
                    0,
                    ExecuteMsg::Borrow {
                        amount: Uint128::new(x),
                    },
                );
                assert!(r.is_err(), "a level-1 ME ID borrowed");
                return;
            }
            Act::Pause(p) => (
                false,
                None,
                self.t.exec("admin", 0, ExecuteMsg::SetPaused { paused: p }),
            ),
            Act::WriteOff { loan } => match pick(loan) {
                Some(id) => (
                    false,
                    None,
                    self.t
                        .exec("admin", 0, ExecuteMsg::WriteOff { loan_id: id }),
                ),
                None => return,
            },
            Act::Claim => (
                false,
                None,
                self.t.exec("anyone", 0, ExecuteMsg::ClaimProtocolFees {}),
            ),
            Act::Donate(x) => {
                self.t.donate(x);
                self.t.check_invariant();
                return;
            }
            Act::MoveAlice => {
                if !self.moved {
                    self.t.human("alice_new", "did:me:alice", 2);
                    self.t
                        .deps
                        .querier
                        .rebound
                        .insert("alice".into(), "alice_new".into());
                    self.moved = true;
                }
                return;
            }
            Act::Advance(s) => {
                self.t.advance(s);
                return;
            }
            Act::LinkBob => (
                false,
                None,
                self.t
                    .exec("bob_evm", 0, ExecuteMsg::LinkWallet { main: "bob".into() }),
            ),
            Act::LinkedBorrow(amount) => (
                true,
                None,
                self.t.exec(
                    "bob_evm",
                    0,
                    ExecuteMsg::Borrow {
                        amount: Uint128::new(amount),
                    },
                ),
            ),
            Act::ToggleBobSub => {
                let subs = &mut self.t.deps.querier.subs;
                if subs.remove("bob").is_none() {
                    subs.insert("bob".into(), "bob_evm".into());
                }
                return;
            }
        };

        // a linked wallet borrows only on a link ME backs, and onto that ME ID's record
        if let (Act::LinkedBorrow(_), Ok(r)) = (a, &res) {
            let linked = WALLET_LINKS
                .may_load(&self.t.deps.storage, &Addr::unchecked("bob_evm"))
                .unwrap();
            assert_eq!(linked, Some(Addr::unchecked("bob")), "borrowed unlinked");
            assert_eq!(
                self.t.deps.querier.subs.get("bob").map(String::as_str),
                Some("bob_evm"),
                "borrowed on a link ME dropped"
            );
            let id: u64 = attr(r, "loan_id").parse().unwrap();
            assert_eq!(self.t.loan(id).did, "did:me:bob");
        }

        // only an accepted, live line can borrow
        if let (Act::AgentBorrow { agent, .. }, Ok(_)) = (a, &res) {
            assert!(
                live_before[*agent],
                "{} borrowed without a live, accepted line",
                AGENTS[*agent]
            );
        }
        // pause stops only new borrowing
        if let Err(ContractError::Paused {}) = &res {
            assert!(borrowing, "{a:?} refused as paused");
        }
        if paused_before && borrowing {
            assert!(res.is_err(), "{a:?} went through while paused");
        }
        if let Ok(r) = &res {
            // first-loss before senior
            if r.attributes
                .iter()
                .any(|x| x.key == "action" && x.value == "rillo/default")
            {
                let sl: u128 = attr(r, "senior_absorbed").parse().unwrap();
                if sl > 0 {
                    assert!(
                        self.t.pool().first_loss.total_assets.is_zero(),
                        "senior paid while first-loss had assets"
                    );
                }
            }
            // a vault pays only its own ME ID's loans, never more than it held
            let after = self.vaults();
            for (did, before) in &vaults_before {
                let now = after.get(did).copied().unwrap_or_default();
                if now < *before {
                    let action = r
                        .attributes
                        .iter()
                        .find(|x| x.key == "action")
                        .map(|x| x.value.clone())
                        .unwrap_or_default();
                    let paid_did = r
                        .attributes
                        .iter()
                        .find(|x| x.key == "did")
                        .map(|x| x.value.clone());
                    let own = paid_did.as_deref() == Some(did.as_str());
                    assert!(own, "{action} took from {did}'s vault for {paid_did:?}");
                }
            }
        }
        // a freeze ends only by repaying that ME ID's defaulted debt
        let frozen_after = self.frozen();
        for i in 0..3 {
            if frozen_before[i] && !frozen_after[i] {
                assert!(
                    res.is_ok() && repaid_did.as_deref() == Some(DIDS[i]),
                    "{} unfroze on {a:?}",
                    DIDS[i]
                );
            }
        }
    }
}

/// 512 sequences per property, or PROPTEST_CASES.
fn cases() -> u32 {
    std::env::var("PROPTEST_CASES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(512)
}

proptest! {
    #![proptest_config(ProptestConfig { cases: cases(), max_shrink_iters: 2_000, ..ProptestConfig::default() })]

    /// Random sequences of every action keep every invariant at every step.
    #[test]
    fn random_sequences_keep_every_invariant(acts in proptest::collection::vec(act(), 1..80)) {
        let mut s = Sim::new();
        for a in &acts {
            s.step(a);
        }
    }

    /// Lenders only: deposits, withdrawals and fees never let lenders take more
    /// than they put in plus the fees they earned (checked in check_invariant), and
    /// a lender who leaves all at once never gets more than its shares' value.
    #[test]
    fn lenders_never_withdraw_more_than_they_earned(acts in proptest::collection::vec(act(), 1..60)) {
        let mut s = Sim::new();
        for a in &acts {
            s.step(a);
        }
        s.t.advance(400 * DAY);
        for l in LENDERS.iter().chain(["lender_s", "lender_j"].iter()) {
            for junior in [false, true] {
                let lr: crate::msg::LenderResponse = s.t.q(QueryMsg::Lender { address: (*l).into() });
                let (shares, value) = if junior { (lr.first_loss_shares, lr.first_loss_value) } else { (lr.senior_shares, lr.senior_value) };
                if shares.is_zero() { continue; }
                let tr = if junior { TrancheKind::FirstLoss } else { TrancheKind::Senior };
                if let Ok(r) = s.t.exec(l, 0, ExecuteMsg::Withdraw { tranche: tr, shares }) {
                    let got: u128 = crate::tests::sent(&r).iter().map(|(_, a)| a).sum();
                    prop_assert!(got <= value.u128(), "{l} got {got} for shares worth {value}");
                }
            }
        }
        let _ = LoanStatus::Active;
    }
}
