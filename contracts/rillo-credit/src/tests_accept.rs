//! The agent line accept step (SECURITY.md F-14). An owner's line starts as an offer;
//! only the named agent can make it live; squatting is impossible. Every path.

use cosmwasm_std::{Timestamp, Uint128};

use crate::error::ContractError;
use crate::msg::{AgentLinesResponse, ExecuteMsg, LineOffersResponse, QueryMsg};
use crate::state::AgentLine;
use crate::tests::{attr, DAY, T};

fn t() -> T {
    let mut t = T::new();
    t.auto_accept = false;
    t.fund_pool(900_000_000, 100_000_000);
    t
}

fn offer(
    t: &mut T,
    owner: &str,
    agent: &str,
    cap: u128,
) -> Result<cosmwasm_std::Response, ContractError> {
    t.exec(
        owner,
        0,
        ExecuteMsg::OpenAgentLine {
            agent: agent.into(),
            cap: Uint128::new(cap),
            expires_at: None,
        },
    )
}

fn accept(t: &mut T, agent: &str, did: &str) -> Result<cosmwasm_std::Response, ContractError> {
    t.exec(agent, 0, ExecuteMsg::AcceptAgentLine { did: did.into() })
}

fn borrow(t: &mut T, agent: &str, amount: u128) -> Result<cosmwasm_std::Response, ContractError> {
    t.exec(
        agent,
        0,
        ExecuteMsg::AgentBorrow {
            amount: Uint128::new(amount),
        },
    )
}

fn offers_to(t: &T, agent: &str) -> Vec<String> {
    t.q::<LineOffersResponse>(QueryMsg::AgentLineOffers {
        start_after: None,
        agent: agent.into(),
    })
    .offers
    .into_iter()
    .map(|o| o.did)
    .collect()
}

/// F-14. A stranger's offer to someone else's agent must not block the real owner,
/// and must never become a line the agent didn't accept.
#[test]
fn squatting_an_agent_address_is_impossible() {
    let mut t = t();
    // bob squats alice's agent address with a 1-unit line
    offer(&mut t, "bob", "alices_bot", 1).unwrap();
    // the squat can't be used: the agent never accepted it
    assert!(borrow(&mut t, "alices_bot", 1).is_err());
    // alice can still offer her agent a line
    offer(&mut t, "alice", "alices_bot", 3_000_000).unwrap();
    // nobody but the agent can activate either offer
    for who in ["bob", "alice", "mallory"] {
        let r = t.exec(
            who,
            0,
            ExecuteMsg::AcceptAgentLine {
                did: "did:me:alice".into(),
            },
        );
        assert!(r.is_err(), "{who} activated a line for the agent");
        let r = t.exec(
            who,
            0,
            ExecuteMsg::AcceptAgentLine {
                did: "did:me:bob".into(),
            },
        );
        assert!(r.is_err(), "{who} activated a line for the agent");
    }
    // the agent picks alice's offer and borrows on it
    accept(&mut t, "alices_bot", "did:me:alice").unwrap();
    borrow(&mut t, "alices_bot", 1_000_000).unwrap();
    assert_eq!(
        t.credit("did:me:alice").record.outstanding,
        Uint128::new(1_010_000)
    );
    assert!(t.credit("did:me:bob").record.outstanding.is_zero());
    // bob's offer is still there but can't take the agent over while alice's line is live
    assert_eq!(
        accept(&mut t, "alices_bot", "did:me:bob").unwrap_err(),
        ContractError::LineExists {}
    );
    // and the agent can turn it down for good
    t.exec(
        "alices_bot",
        0,
        ExecuteMsg::RejectAgentLine {
            did: "did:me:bob".into(),
        },
    )
    .unwrap();
    assert_eq!(offers_to(&t, "alices_bot"), Vec::<String>::new());
}

#[test]
fn a_pending_line_cannot_borrow_and_is_not_a_line() {
    let mut t = t();
    let r = offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    assert_eq!(attr(&r, "action"), "rillo/offer_agent_line");
    assert_eq!(
        borrow(&mut t, "bot", 1).unwrap_err(),
        ContractError::LineNotFound {}
    );
    assert!(cosmwasm_std::from_json::<AgentLine>(
        crate::contract::query(
            t.deps.as_ref(),
            t.env.clone(),
            QueryMsg::AgentLine {
                agent: "bot".into()
            }
        )
        .unwrap_or_default()
    )
    .is_err());
    let l: AgentLinesResponse = t.q(QueryMsg::AgentLinesByDid {
        did: "did:me:alice".into(),
    });
    assert!(l.lines.is_empty());
    assert_eq!(l.offers.len(), 1);
    assert_eq!(
        l.offers[0].accept_by,
        t.env.block.time.plus_seconds(7 * DAY)
    );
    assert_eq!(offers_to(&t, "bot"), vec!["did:me:alice".to_string()]);
}

#[test]
fn accepting_makes_the_line_live_on_the_offered_terms() {
    let mut t = t();
    let exp = t.env.block.time.plus_seconds(30 * DAY);
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "bot".into(),
            cap: Uint128::new(3_000_000),
            expires_at: Some(exp),
        },
    )
    .unwrap();
    t.advance(DAY);
    let r = accept(&mut t, "bot", "did:me:alice").unwrap();
    assert_eq!(attr(&r, "action"), "rillo/accept_agent_line");
    let line: AgentLine = t.q(QueryMsg::AgentLine {
        agent: "bot".into(),
    });
    assert_eq!(
        (
            line.cap,
            line.expires_at,
            line.owner.as_str(),
            line.opened_at
        ),
        (
            Uint128::new(3_000_000),
            Some(exp),
            "alice",
            t.env.block.time
        )
    );
    assert!(offers_to(&t, "bot").is_empty(), "the offer is used up");
    assert_eq!(
        accept(&mut t, "bot", "did:me:alice").unwrap_err(),
        ContractError::LineNotFound {}
    );
    borrow(&mut t, "bot", 2_000_000).unwrap();
}

#[test]
fn the_agent_can_reject_and_only_the_agent() {
    let mut t = t();
    offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    for who in ["alice", "mallory"] {
        let r = t.exec(
            who,
            0,
            ExecuteMsg::RejectAgentLine {
                did: "did:me:alice".into(),
            },
        );
        assert_eq!(r.unwrap_err(), ContractError::LineNotFound {}, "{who}");
    }
    t.exec(
        "bot",
        0,
        ExecuteMsg::RejectAgentLine {
            did: "did:me:alice".into(),
        },
    )
    .unwrap();
    assert_eq!(
        accept(&mut t, "bot", "did:me:alice").unwrap_err(),
        ContractError::LineNotFound {}
    );
    // the owner may offer again; the agent decides again
    offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    accept(&mut t, "bot", "did:me:alice").unwrap();
}

#[test]
fn the_owner_can_cancel_and_only_the_owner() {
    let mut t = t();
    offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    // bob cancels "his" offer to bot: he has none, and can't reach alice's
    assert_eq!(
        t.exec(
            "bob",
            0,
            ExecuteMsg::CancelAgentLine {
                agent: "bot".into()
            }
        )
        .unwrap_err(),
        ContractError::LineNotFound {}
    );
    assert_eq!(
        t.exec(
            "nobody",
            0,
            ExecuteMsg::CancelAgentLine {
                agent: "bot".into()
            }
        )
        .unwrap_err(),
        ContractError::Unauthorized {}
    );
    assert_eq!(
        t.exec(
            "bot",
            0,
            ExecuteMsg::CancelAgentLine {
                agent: "bot".into()
            }
        )
        .unwrap_err(),
        ContractError::Unauthorized {}
    );
    t.exec(
        "alice",
        0,
        ExecuteMsg::CancelAgentLine {
            agent: "bot".into(),
        },
    )
    .unwrap();
    assert_eq!(
        accept(&mut t, "bot", "did:me:alice").unwrap_err(),
        ContractError::LineNotFound {}
    );
}

#[test]
fn an_offer_expires_and_can_be_renewed() {
    let mut t = t();
    offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    // at the deadline itself it's too late (accept_by is exclusive)
    t.advance(7 * DAY);
    assert_eq!(
        accept(&mut t, "bot", "did:me:alice").unwrap_err(),
        ContractError::OfferExpired {}
    );
    // an expired offer doesn't count toward the owner's line cap
    for a in ["bot2", "bot3", "bot4"] {
        offer(&mut t, "alice", a, 1).unwrap();
    }
    assert!(matches!(
        offer(&mut t, "alice", "bot5", 1).unwrap_err(),
        ContractError::TooManyLines { .. }
    ));
    // with three live offers, renewing a fourth is over the cap of 3
    assert!(matches!(
        offer(&mut t, "alice", "bot", 3_000_000).unwrap_err(),
        ContractError::TooManyLines { .. }
    ));
    // cancel one; renewing then replaces the expired offer, with a fresh deadline
    t.exec(
        "alice",
        0,
        ExecuteMsg::CancelAgentLine {
            agent: "bot4".into(),
        },
    )
    .unwrap();
    offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    accept(&mut t, "bot", "did:me:alice").unwrap();
}

#[test]
fn accept_just_before_the_deadline_works() {
    let mut t = t();
    offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    t.advance(7 * DAY - 1);
    accept(&mut t, "bot", "did:me:alice").unwrap();
}

#[test]
fn offers_and_live_lines_share_one_cap() {
    let mut t = t();
    offer(&mut t, "alice", "bot1", 1).unwrap();
    offer(&mut t, "alice", "bot2", 1).unwrap();
    accept(&mut t, "bot1", "did:me:alice").unwrap();
    offer(&mut t, "alice", "bot3", 1).unwrap();
    assert!(matches!(
        offer(&mut t, "alice", "bot4", 1).unwrap_err(),
        ContractError::TooManyLines { .. }
    ));
    // replacing an existing offer to the same agent is not a new one
    offer(&mut t, "alice", "bot2", 5).unwrap();
}

#[test]
fn an_offer_from_an_owner_who_lost_the_me_id_cannot_be_accepted() {
    let mut t = t();
    offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    // ME re-binds alice's ME ID to a new address
    t.human("alice_new", "did:me:alice", 2);
    t.deps
        .querier
        .rebound
        .insert("alice".into(), "alice_new".into());
    assert!(accept(&mut t, "bot", "did:me:alice").is_err());
    // the new holder controls the ME ID's offer: it can cancel and offer again
    t.exec(
        "alice_new",
        0,
        ExecuteMsg::CancelAgentLine {
            agent: "bot".into(),
        },
    )
    .unwrap();
    offer(&mut t, "alice_new", "bot", 3_000_000).unwrap();
    accept(&mut t, "bot", "did:me:alice").unwrap();
    let line: AgentLine = t.q(QueryMsg::AgentLine {
        agent: "bot".into(),
    });
    assert_eq!(line.owner.as_str(), "alice_new");
}

#[test]
fn an_unverified_or_frozen_owner_cannot_have_an_offer_accepted() {
    let mut t = t();
    offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    t.deactivate("alice");
    assert_eq!(
        accept(&mut t, "bot", "did:me:alice").unwrap_err(),
        ContractError::MeIdInactive {}
    );
    // level 1 can't offer at all
    assert!(offer(&mut t, "carol", "bot9", 1).is_err());
}

#[test]
fn a_line_whose_expiry_passed_before_acceptance_is_refused() {
    let mut t = t();
    let exp = t.env.block.time.plus_seconds(DAY);
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "bot".into(),
            cap: Uint128::new(1),
            expires_at: Some(exp),
        },
    )
    .unwrap();
    t.advance(DAY);
    assert_eq!(
        accept(&mut t, "bot", "did:me:alice").unwrap_err(),
        ContractError::LineInactive {}
    );
}

/// Reuse: an agent address moves to a new owner only after its old line is revoked
/// and settled, and only by accepting the new owner's offer.
#[test]
fn reuse_needs_a_settled_line_and_a_fresh_acceptance() {
    let mut t = t();
    offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    accept(&mut t, "bot", "did:me:alice").unwrap();
    let r = borrow(&mut t, "bot", 1_000_000).unwrap();
    let id: u64 = attr(&r, "loan_id").parse().unwrap();
    // bob offers; the agent can't switch while alice's line is live or owes money
    offer(&mut t, "bob", "bot", 2_000_000).unwrap();
    assert_eq!(
        accept(&mut t, "bot", "did:me:bob").unwrap_err(),
        ContractError::LineExists {}
    );
    t.exec(
        "bot",
        0,
        ExecuteMsg::RevokeAgentLine {
            agent: "bot".into(),
        },
    )
    .unwrap();
    assert_eq!(
        accept(&mut t, "bot", "did:me:bob").unwrap_err(),
        ContractError::LineExists {}
    );
    t.repay_all("alice", id);
    accept(&mut t, "bot", "did:me:bob").unwrap();
    let line: AgentLine = t.q(QueryMsg::AgentLine {
        agent: "bot".into(),
    });
    assert_eq!(line.did, "did:me:bob");
    // alice's old line is gone from her list, bob's is in his
    let a: AgentLinesResponse = t.q(QueryMsg::AgentLinesByDid {
        did: "did:me:alice".into(),
    });
    let b: AgentLinesResponse = t.q(QueryMsg::AgentLinesByDid {
        did: "did:me:bob".into(),
    });
    assert!(a.lines.is_empty());
    assert_eq!(b.lines.len(), 1);
}

/// An owner can't re-offer to its own live agent (that would be UpdateAgentLine).
#[test]
fn re_offering_to_a_live_agent_of_the_same_me_id_is_refused() {
    let mut t = t();
    offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    accept(&mut t, "bot", "did:me:alice").unwrap();
    assert_eq!(
        offer(&mut t, "alice", "bot", 9_000_000).unwrap_err(),
        ContractError::LineExists {}
    );
}

#[test]
fn offers_take_no_funds_and_reject_self_and_contract_agents() {
    let mut t = t();
    assert_eq!(
        offer(&mut t, "alice", "alice", 1).unwrap_err(),
        ContractError::SelfAgent {}
    );
    let contract = t.env.contract.address.to_string();
    assert_eq!(
        offer(&mut t, "alice", &contract, 1).unwrap_err(),
        ContractError::SelfAgent {}
    );
    assert_eq!(
        offer(&mut t, "alice", "bot", 0).unwrap_err(),
        ContractError::ZeroAmount {}
    );
    offer(&mut t, "alice", "bot", 1).unwrap();
    for m in [
        ExecuteMsg::AcceptAgentLine {
            did: "did:me:alice".into(),
        },
        ExecuteMsg::RejectAgentLine {
            did: "did:me:alice".into(),
        },
    ] {
        let r = t.exec_coins("bot", vec![cosmwasm_std::coin(5, "uusdt")], m);
        assert!(matches!(r.unwrap_err(), ContractError::Payment(_)));
    }
    let r = t.exec_coins(
        "alice",
        vec![cosmwasm_std::coin(5, "uusdt")],
        ExecuteMsg::CancelAgentLine {
            agent: "bot".into(),
        },
    );
    assert!(matches!(r.unwrap_err(), ContractError::Payment(_)));
    let _ = Timestamp::from_seconds(0);
}
