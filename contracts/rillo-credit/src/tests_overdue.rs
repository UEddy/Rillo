//! Contract 0.4.2 (fourth review, judge round 9): a default exists on chain only once someone
//! marks it (`MarkDefault`). Until then the record isn't frozen, so before 0.4.2 a borrower whose
//! loan was past due and grace could keep borrowing until a keeper caught up. Now any loan of the
//! same ME ID that is past due + grace and still active refuses every new borrow on that ME ID:
//! the borrower's own, a linked wallet's and an agent's. SECURITY.md "Version 0.4.2".

use cosmwasm_std::Uint128;

use crate::error::ContractError;
use crate::msg::ExecuteMsg;
use crate::tests::{DAY, T};

const GRACE_END: u64 = 21 * DAY; // the test config: a 14-day term and 7 days' grace

fn t() -> T {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t
}

#[test]
fn a_loan_past_grace_blocks_new_borrowing_before_anyone_marks_it() {
    let mut t = t();
    let a = t.borrow("alice", 1_000_000).unwrap();
    // inside grace (past due, not yet defaultable), borrowing still works
    t.advance(GRACE_END);
    let b = t.borrow("alice", 1_000_000).unwrap();
    // one second later loan a is defaultable, unmarked: the record isn't frozen, yet borrowing stops
    t.advance(1);
    assert_eq!(t.credit("did:me:alice").record.unresolved_defaults, 0);
    assert_eq!(
        t.borrow("alice", 1_000_000).unwrap_err(),
        ContractError::PastGrace { id: a }
    );
    // repaying it (late) clears the block; loan b is still inside its own grace
    let owed = t.loan(a).owed().u128();
    t.exec("alice", owed, ExecuteMsg::Repay { loan_id: a })
        .unwrap();
    assert!(t.borrow("alice", 1_000_000).is_ok());
    let _ = b;
}

#[test]
fn the_block_covers_a_linked_wallet_and_an_agent() {
    let mut t = t();
    t.deps
        .querier
        .subs
        .insert("alice".into(), "alice_evm".into());
    t.exec(
        "alice_evm",
        0,
        ExecuteMsg::LinkWallet {
            main: "alice".into(),
        },
    )
    .unwrap();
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
    let a = t.borrow("alice_evm", 1_000_000).unwrap();
    t.advance(GRACE_END + 1);
    assert_eq!(
        t.borrow("alice", 1_000_000).unwrap_err(),
        ContractError::PastGrace { id: a }
    );
    assert_eq!(
        t.exec(
            "bot",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(1_000_000)
            }
        )
        .unwrap_err(),
        ContractError::PastGrace { id: a }
    );
    // someone else's ME ID is not affected
    assert!(t.borrow("bob", 1_000_000).is_ok());
    // once marked, the usual freeze takes over
    t.exec("griefer", 0, ExecuteMsg::MarkDefault { loan_id: a })
        .unwrap();
    assert_eq!(
        t.borrow("alice", 1_000_000).unwrap_err(),
        ContractError::Frozen {}
    );
}
