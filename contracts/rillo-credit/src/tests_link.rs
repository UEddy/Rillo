//! Linked wallets (contract 0.4.0). ME lets an ME ID's main account bind one EVM wallet as its
//! sub-account (x/kyc MsgCreateSubAccount); the Did query doesn't resolve that wallet, so it
//! links itself with `LinkWallet`. Then both wallets share one credit record, and the link
//! counts only while ME still backs it.

use cosmwasm_std::{Addr, Uint128};

use crate::contract::migrate;
use crate::error::ContractError;
use crate::msg::{CreditResponse, ExecuteMsg, QueryMsg};
use crate::tests::{attr, DAY, T};

const ALICE_EVM: &str = "alice_evm";

/// A funded pool, and ME listing `alice_evm` as the sub-account of alice's ME ID.
fn t() -> T {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.deps.querier.subs.insert("alice".into(), ALICE_EVM.into());
    t
}

fn link(t: &mut T, wallet: &str, main: &str) -> Result<cosmwasm_std::Response, ContractError> {
    t.exec(wallet, 0, ExecuteMsg::LinkWallet { main: main.into() })
}

fn by_address(t: &T, address: &str) -> CreditResponse {
    t.q(QueryMsg::CreditByAddress {
        address: address.into(),
    })
}

#[test]
fn a_linked_wallet_borrows_on_the_same_record() {
    let mut t = t();
    // before linking, the wallet is a stranger to Rillo, as it is to the Did query
    assert_eq!(
        t.borrow(ALICE_EVM, 1_000_000).unwrap_err(),
        ContractError::NoMeId {}
    );
    let r = link(&mut t, ALICE_EVM, "alice").unwrap();
    assert_eq!(attr(&r, "did"), "did:me:alice");
    assert_eq!(
        t.q::<Option<Addr>>(QueryMsg::LinkedWallet {
            address: ALICE_EVM.into()
        }),
        Some(Addr::unchecked("alice"))
    );

    // one record, whichever wallet asks
    let id = t.borrow(ALICE_EVM, 1_000_000).unwrap();
    let loan = t.loan(id);
    assert_eq!(loan.did, "did:me:alice");
    assert_eq!(loan.owner, Addr::unchecked(ALICE_EVM));
    assert_eq!(by_address(&t, ALICE_EVM), by_address(&t, "alice"));
    assert_eq!(t.credit("did:me:alice").record.active_loans, 1);

    // the per-ME-ID loan cap counts both wallets (max_active_loans is 2 in the tests)
    t.borrow("alice", 1_000_000).unwrap();
    assert_eq!(
        t.borrow(ALICE_EVM, 1_000_000).unwrap_err(),
        ContractError::TooManyLoans { max: 2 }
    );
    // and the limit is shared: the linked wallet can't take a second tier-0 limit
    t.repay_all(ALICE_EVM, id);
    let available = by_address(&t, ALICE_EVM).available;
    let e = t.borrow(ALICE_EVM, available.u128() + 1).unwrap_err();
    assert!(
        matches!(e, ContractError::OverLimit { available: a, .. } if a == available),
        "{e:?}"
    );
}

#[test]
fn a_default_on_one_wallet_freezes_the_other() {
    let mut t = t();
    link(&mut t, ALICE_EVM, "alice").unwrap();
    let id = t.borrow("alice", 2_000_000).unwrap();
    t.advance(21 * DAY + 1);
    t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    assert_eq!(
        t.borrow(ALICE_EVM, 1_000_000).unwrap_err(),
        ContractError::Frozen {}
    );
    assert!(by_address(&t, ALICE_EVM).frozen);
}

#[test]
fn only_the_wallet_me_lists_can_link() {
    let mut t = t();
    // a wallet ME doesn't list under that ME ID
    assert_eq!(
        link(&mut t, "mallory", "alice").unwrap_err(),
        ContractError::NotSubAccount {}
    );
    // the right wallet, but naming someone else's ME ID
    assert_eq!(
        link(&mut t, ALICE_EVM, "bob").unwrap_err(),
        ContractError::NotSubAccount {}
    );
    // an address without an ME ID as `main`
    assert_eq!(
        link(&mut t, ALICE_EVM, "nobody").unwrap_err(),
        ContractError::NoMeId {}
    );
    // a main account linking to itself
    assert_eq!(
        link(&mut t, "alice", "alice").unwrap_err(),
        ContractError::NotSubAccount {}
    );
    // a wallet holding its own ME ID can't take on another's record
    t.deps.querier.subs.insert("alice".into(), "bob".into());
    assert_eq!(
        link(&mut t, "bob", "alice").unwrap_err(),
        ContractError::WalletHasMeId {}
    );
    // nothing was stored by any of these
    for w in ["mallory", ALICE_EVM, "alice", "bob"] {
        assert_eq!(
            t.q::<Option<Addr>>(QueryMsg::LinkedWallet { address: w.into() }),
            None,
            "{w}"
        );
    }
}

#[test]
fn linking_needs_an_active_me_id_at_the_contract_level() {
    let mut t = t();
    t.deps
        .querier
        .subs
        .insert("carol".into(), "carol_evm".into());
    assert_eq!(
        link(&mut t, "carol_evm", "carol").unwrap_err(),
        ContractError::KycTooLow { have: 1, need: 2 }
    );
    t.deactivate("alice");
    assert_eq!(
        link(&mut t, ALICE_EVM, "alice").unwrap_err(),
        ContractError::MeIdInactive {}
    );
}

/// The link is re-read from ME on every use: a link ME no longer backs counts for nothing.
#[test]
fn a_link_me_no_longer_backs_stops_counting() {
    let mut t = t();
    link(&mut t, ALICE_EVM, "alice").unwrap();
    t.borrow(ALICE_EVM, 1_000_000).unwrap();

    // ME drops the sub-account binding
    t.deps.querier.subs.remove("alice");
    assert_eq!(
        t.borrow(ALICE_EVM, 1_000_000).unwrap_err(),
        ContractError::NoMeId {}
    );

    // ME binds it again; then ME re-binds alice's ME ID to a new address (the old main
    // address now answers with the new one: audit A7), so the stored link is dead
    t.deps.querier.subs.insert("alice".into(), ALICE_EVM.into());
    t.borrow(ALICE_EVM, 1_000_000).unwrap();
    t.deps
        .querier
        .rebound
        .insert("alice".into(), "alice_new".into());
    assert_eq!(
        t.borrow(ALICE_EVM, 1_000_000).unwrap_err(),
        ContractError::NoMeId {}
    );
    assert_eq!(
        t.borrow("alice", 1_000_000).unwrap_err(),
        ContractError::NoMeId {}
    );
}

#[test]
fn an_inactive_me_id_stops_the_linked_wallet_too() {
    let mut t = t();
    link(&mut t, ALICE_EVM, "alice").unwrap();
    t.deactivate("alice");
    assert_eq!(
        t.borrow(ALICE_EVM, 1_000_000).unwrap_err(),
        ContractError::MeIdInactive {}
    );
}

#[test]
fn an_owner_cannot_make_its_own_linked_wallet_its_agent() {
    let mut t = t();
    link(&mut t, ALICE_EVM, "alice").unwrap();
    let offer = |t: &mut T, owner: &str, agent: &str| {
        t.exec(
            owner,
            0,
            ExecuteMsg::OpenAgentLine {
                agent: agent.into(),
                cap: Uint128::new(1_000_000),
                expires_at: None,
            },
        )
    };
    assert_eq!(
        offer(&mut t, "alice", ALICE_EVM).unwrap_err(),
        ContractError::SelfAgent {}
    );
    assert_eq!(
        offer(&mut t, ALICE_EVM, "alice").unwrap_err(),
        ContractError::SelfAgent {}
    );
    // the linked wallet can still give a real agent a line on the shared record
    offer(&mut t, ALICE_EVM, "alices_bot").unwrap();
    let r = t
        .exec(
            "alices_bot",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(500_000),
            },
        )
        .unwrap();
    assert_eq!(
        t.loan(attr(&r, "loan_id").parse().unwrap()).did,
        "did:me:alice"
    );
}

#[test]
fn the_linked_wallet_repays_and_uses_the_me_ids_vault() {
    let mut t = t();
    link(&mut t, ALICE_EVM, "alice").unwrap();
    let id = t.borrow("alice", 1_000_000).unwrap();
    t.repay_all(ALICE_EVM, id);
    t.exec(ALICE_EVM, 3_000_000, ExecuteMsg::FundVault {})
        .unwrap();
    assert_eq!(
        t.q::<Uint128>(QueryMsg::Vault {
            did: "did:me:alice".into()
        }),
        Uint128::new(3_000_000)
    );
    // the main account may take it back: it is the same ME ID's vault
    t.exec(
        "alice",
        0,
        ExecuteMsg::WithdrawVault {
            amount: Uint128::new(3_000_000),
        },
    )
    .unwrap();
}

#[test]
fn unlinking_ends_the_link() {
    let mut t = t();
    assert_eq!(
        t.exec(ALICE_EVM, 0, ExecuteMsg::UnlinkWallet {})
            .unwrap_err(),
        ContractError::NotSubAccount {}
    );
    link(&mut t, ALICE_EVM, "alice").unwrap();
    t.exec(ALICE_EVM, 0, ExecuteMsg::UnlinkWallet {}).unwrap();
    assert_eq!(
        t.borrow(ALICE_EVM, 1_000_000).unwrap_err(),
        ContractError::NoMeId {}
    );
    // and links again any time ME still backs it
    link(&mut t, ALICE_EVM, "alice").unwrap();
    t.borrow(ALICE_EVM, 1_000_000).unwrap();
}

#[test]
fn link_and_unlink_take_no_funds() {
    let mut t = t();
    assert!(t
        .exec(
            ALICE_EVM,
            1,
            ExecuteMsg::LinkWallet {
                main: "alice".into()
            }
        )
        .is_err());
    link(&mut t, ALICE_EVM, "alice").unwrap();
    assert!(t.exec(ALICE_EVM, 1, ExecuteMsg::UnlinkWallet {}).is_err());
}

#[test]
fn migrates_from_0_3_1() {
    let mut t = t();
    let env = t.env.clone();
    cw2::set_contract_version(t.deps.as_mut().storage, "crates.io:rillo-credit", "0.3.1").unwrap();
    let r = migrate(t.deps.as_mut(), env, cosmwasm_std::Empty {}).unwrap();
    assert_eq!(attr(&r, "to"), env!("CARGO_PKG_VERSION"));
    // existing state needs nothing: no wallet is linked until it links itself
    assert_eq!(
        t.q::<Option<Addr>>(QueryMsg::LinkedWallet {
            address: ALICE_EVM.into()
        }),
        None
    );
}

/// Judge 7: the SelfAgent rule leaned on a stored link, so an owner could offer a line to the
/// sub-account ME lists for its own ME ID before that wallet linked, or have it accept later.
/// An offer only: the harness would otherwise have the agent accept it at once.
fn offer_line(
    t: &mut T,
    owner: &str,
    agent: &str,
) -> Result<cosmwasm_std::Response, ContractError> {
    t.exec_raw(
        owner,
        vec![],
        ExecuteMsg::OpenAgentLine {
            agent: agent.into(),
            cap: Uint128::new(1_000_000),
            expires_at: None,
        },
    )
}

#[test]
fn an_owner_cannot_offer_a_line_to_its_me_sub_account_before_it_links() {
    let mut t = t();
    // ME lists alice_evm, but it hasn't linked itself to Rillo
    assert_eq!(
        offer_line(&mut t, "alice", ALICE_EVM).unwrap_err(),
        ContractError::SelfAgent {}
    );
}

#[test]
fn a_wallet_me_lists_after_the_offer_cannot_accept_it() {
    let mut t = t();
    t.deps.querier.subs.remove("alice");
    offer_line(&mut t, "alice", "alice_new_evm").unwrap();
    // ME now lists the would-be agent as alice's own sub-account
    t.deps
        .querier
        .subs
        .insert("alice".into(), "alice_new_evm".into());
    assert_eq!(
        t.exec(
            "alice_new_evm",
            0,
            ExecuteMsg::AcceptAgentLine {
                did: "did:me:alice".into()
            }
        )
        .unwrap_err(),
        ContractError::SelfAgent {}
    );
}

#[test]
fn a_live_line_stops_once_me_lists_the_agent_as_the_owners_sub_account() {
    let mut t = t();
    t.deps.querier.subs.remove("alice");
    offer_line(&mut t, "alice", "alices_bot").unwrap();
    t.exec(
        "alices_bot",
        0,
        ExecuteMsg::AcceptAgentLine {
            did: "did:me:alice".into(),
        },
    )
    .unwrap();
    t.deps
        .querier
        .subs
        .insert("alice".into(), "alices_bot".into());
    assert_eq!(
        t.exec(
            "alices_bot",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(500_000)
            }
        )
        .unwrap_err(),
        ContractError::SelfAgent {}
    );
}
