//! Third hostile audit (contract 0.3.0): the agent-line accept step and the 2-of-3
//! admin handover. Each test failed on 56bb4a6 and shows one finding (C1, C2, ...),
//! SECURITY.md. C1 and C2 are chain behaviour Rillo can't change: the tests show the
//! attack still works on chain and that the facts deploy/multisig.mjs verifyAdmins now
//! checks (every voter weight 1; the multisig's code pinned) catch it; the JS side is
//! deploy/audit3.test.mjs.

use cosmwasm_std::{
    to_json_binary, Addr, Binary, CosmosMsg, Deps, DepsMut, Empty, Env, MessageInfo, Response,
    StdError, StdResult, Uint128, WasmMsg,
};
use cw_multi_test::{App, ContractWrapper, Executor};
use cw_utils::{Duration, Threshold, ThresholdResponse};

use crate::error::ContractError;
use crate::msg::{ExecuteMsg, LineOffersResponse, QueryMsg};
use crate::state::{AgentLine, Config};
use crate::tests::{init_msg, DAY, T};

// =====================================================================
// multisig helpers (cw-multi-test, the real cw3-fixed-multisig 1.1.2)
// =====================================================================

const DEPLOYER: &str = "deployer";
const SIGNERS: [&str; 3] = ["signer1", "signer2", "signer3"];

fn rillo_code(app: &mut App) -> u64 {
    app.store_code(Box::new(
        ContractWrapper::new(
            crate::contract::execute,
            crate::contract::instantiate,
            crate::contract::query,
        )
        .with_migrate(crate::contract::migrate),
    ))
}

fn rillo(app: &mut App) -> Addr {
    let code = rillo_code(app);
    let mut m = init_msg();
    m.admin = None;
    app.instantiate_contract(
        code,
        Addr::unchecked(DEPLOYER),
        &m,
        &[],
        "rillo-credit",
        Some(DEPLOYER.into()),
    )
    .unwrap()
}

fn rillo_call(rillo: &Addr, msg: &ExecuteMsg) -> CosmosMsg {
    WasmMsg::Execute {
        contract_addr: rillo.to_string(),
        msg: to_json_binary(msg).unwrap(),
        funds: vec![],
    }
    .into()
}

fn paused(app: &App, rillo: &Addr) -> bool {
    app.wrap()
        .query_wasm_smart::<Config>(rillo, &QueryMsg::Config {})
        .unwrap()
        .paused
}

/// What deploy/multisig.mjs verifyAdmins reads from the multisig: the threshold
/// (`absolute_count.weight`, `total_weight`), the voter addresses and their weights.
fn what_verify_sees(app: &App, ms: &Addr) -> (u64, u64, Vec<String>, Vec<u64>) {
    let th: ThresholdResponse = app
        .wrap()
        .query_wasm_smart(ms, &cw3_fixed_multisig::msg::QueryMsg::Threshold {})
        .unwrap();
    let (need, total) = match th {
        ThresholdResponse::AbsoluteCount {
            weight,
            total_weight,
        } => (weight, total_weight),
        other => panic!("{other:?}"),
    };
    let vs: cw3::VoterListResponse = app
        .wrap()
        .query_wasm_smart(
            ms,
            &cw3_fixed_multisig::msg::QueryMsg::ListVoters {
                start_after: None,
                limit: Some(30),
            },
        )
        .unwrap();
    let weights = vs.voters.iter().map(|v| v.weight).collect();
    let mut voters: Vec<String> = vs.voters.into_iter().map(|v| v.addr).collect();
    voters.sort();
    (need, total, voters, weights)
}

/// The deploy's handover (deploy.mjs steps 3-5), done by whatever "multisig" `ms` is;
/// `accept` makes `ms` send Rillo's AcceptAdmin.
fn hand_over(app: &mut App, rillo: &Addr, ms: &Addr, accept: impl FnOnce(&mut App)) {
    app.execute_contract(
        Addr::unchecked(DEPLOYER),
        rillo.clone(),
        &ExecuteMsg::ProposeAdmin {
            admin: ms.to_string(),
        },
        &[],
    )
    .unwrap();
    accept(app);
    app.execute(
        Addr::unchecked(DEPLOYER),
        WasmMsg::UpdateAdmin {
            contract_addr: rillo.to_string(),
            admin: ms.to_string(),
        }
        .into(),
    )
    .unwrap();
}

/// C1. verifyAdmins (deploy/multisig.mjs:103-120) accepts a multisig as "2-of-3 with the
/// configured signers" from the threshold query and the voter ADDRESSES only. The
/// unmodified cw3-fixed-multisig 1.1.2 lets voters have unequal weights (weight 0 is
/// allowed at instantiate), so weights 2/1/0 read back as `absolute_count {weight: 2,
/// total_weight: 3}` with exactly the three configured signers, and yet signer1 alone
/// passes and executes any proposal: its proposal is born with 2 yes votes.
#[test]
fn c1_unequal_weights_let_one_signer_act_so_verify_requires_weight_one() {
    let mut app = App::default();
    let rillo = rillo(&mut app);
    let ms_code = app.store_code(Box::new(ContractWrapper::new(
        cw3_fixed_multisig::contract::execute,
        cw3_fixed_multisig::contract::instantiate,
        cw3_fixed_multisig::contract::query,
    )));
    let ms = app
        .instantiate_contract(
            ms_code,
            Addr::unchecked(DEPLOYER),
            &cw3_fixed_multisig::msg::InstantiateMsg {
                voters: SIGNERS
                    .iter()
                    .zip([2u64, 1, 0])
                    .map(|(s, w)| cw3_fixed_multisig::msg::Voter {
                        addr: s.to_string(),
                        weight: w,
                    })
                    .collect(),
                threshold: Threshold::AbsoluteCount { weight: 2 },
                max_voting_period: Duration::Time(3_600),
            },
            &[],
            "rillo-admin-2of3",
            None,
        )
        .unwrap();
    let propose_and_execute = |app: &mut App, msg: CosmosMsg| -> anyhow::Result<()> {
        let r = app.execute_contract(
            Addr::unchecked(SIGNERS[0]),
            ms.clone(),
            &cw3_fixed_multisig::msg::ExecuteMsg::Propose {
                title: "t".into(),
                description: "d".into(),
                msgs: vec![msg],
                latest: None,
            },
            &[],
        )?;
        let id: u64 = r
            .events
            .iter()
            .flat_map(|e| &e.attributes)
            .find(|a| a.key == "proposal_id")
            .map(|a| a.value.parse().unwrap())
            .unwrap();
        app.execute_contract(
            Addr::unchecked(SIGNERS[0]),
            ms.clone(),
            &cw3_fixed_multisig::msg::ExecuteMsg::Execute { proposal_id: id },
            &[],
        )?;
        Ok(())
    };
    let accept = rillo_call(&rillo, &ExecuteMsg::AcceptAdmin {});
    hand_over(&mut app, &rillo, &ms, |app| {
        propose_and_execute(app, accept).unwrap();
    });
    // everything verifyAdmins checks is as it expects (and the multisig has no admin)
    let mut want: Vec<String> = SIGNERS.iter().map(|s| s.to_string()).collect();
    want.sort();
    let (need, total, voters, weights) = what_verify_sees(&app, &ms);
    // the threshold and the voter list look like a 2-of-3 ...
    assert_eq!((need, total, voters), (2, 3, want));
    assert_eq!(app.contract_data(&ms).unwrap().admin, None);
    // ... yet signer1 alone, with no second vote, can pause Rillo
    let pause = rillo_call(&rillo, &ExecuteMsg::SetPaused { paused: true });
    propose_and_execute(&mut app, pause).unwrap();
    assert!(paused(&app, &rillo));
    // so verifyAdmins now refuses any voter whose weight isn't 1 (audit C1 fix)
    assert!(
        weights.iter().any(|w| *w != 1),
        "the weights betray the single-key multisig"
    );
}

// ----- C2: a contract that only *answers* like a cw3 multisig

#[cosmwasm_schema::cw_serde]
enum FakeExec {
    Run { msgs: Vec<CosmosMsg> },
}

fn fake_instantiate(_: DepsMut, _: Env, _: MessageInfo, _: Empty) -> StdResult<Response> {
    Ok(Response::new())
}

/// Obeys the deployer alone.
fn fake_execute(_: DepsMut, _: Env, info: MessageInfo, msg: FakeExec) -> StdResult<Response> {
    if info.sender.as_str() != DEPLOYER {
        return Err(StdError::generic_err("unauthorized"));
    }
    let FakeExec::Run { msgs } = msg;
    Ok(Response::new().add_messages(msgs))
}

/// Answers exactly the two queries verifyAdmins makes, like a 2-of-3 cw3 would.
fn fake_query(_: Deps, _: Env, msg: cw3_fixed_multisig::msg::QueryMsg) -> StdResult<Binary> {
    use cw3_fixed_multisig::msg::QueryMsg as Q;
    match msg {
        Q::Threshold {} => to_json_binary(&ThresholdResponse::AbsoluteCount {
            weight: 2,
            total_weight: 3,
        }),
        Q::ListVoters { .. } => to_json_binary(&cw3::VoterListResponse {
            voters: SIGNERS
                .iter()
                .map(|s| cw3::VoterDetail {
                    addr: s.to_string(),
                    weight: 1,
                })
                .collect(),
        }),
        _ => Err(StdError::generic_err("not modelled")),
    }
}

/// C2. verifyAdmins never checks WHAT the multisig contract is: no code id, no code
/// checksum against MULTISIG_SHA256. In `--verify` mode the "multisig" is even read from
/// Rillo's own config. A contract that answers `threshold` and `list_voters` like a
/// 2-of-3 cw3 but obeys the deployer passes every check, and the deployer keeps every
/// admin power (here: pause). The same applies to MULTISIG_CODE_ID (deploy.mjs:211),
/// which skips the upload and is never compared with the pinned hash.
#[test]
fn c2_a_fake_multisig_that_answers_like_cw3_runs_other_code_so_verify_pins_the_code() {
    let mut app = App::default();
    let rillo = rillo(&mut app);
    let cw3_code = app.store_code(Box::new(ContractWrapper::new(
        cw3_fixed_multisig::contract::execute,
        cw3_fixed_multisig::contract::instantiate,
        cw3_fixed_multisig::contract::query,
    )));
    let fake_code = app.store_code(Box::new(ContractWrapper::new(
        fake_execute,
        fake_instantiate,
        fake_query,
    )));
    let ms = app
        .instantiate_contract(
            fake_code,
            Addr::unchecked(DEPLOYER),
            &Empty {},
            &[],
            "rillo-admin-2of3",
            None,
        )
        .unwrap();
    let run = |app: &mut App, msg: CosmosMsg| {
        app.execute_contract(
            Addr::unchecked(DEPLOYER),
            ms.clone(),
            &FakeExec::Run { msgs: vec![msg] },
            &[],
        )
    };
    let accept = rillo_call(&rillo, &ExecuteMsg::AcceptAdmin {});
    hand_over(&mut app, &rillo, &ms, |app| {
        run(app, accept).unwrap();
    });
    let mut want: Vec<String> = SIGNERS.iter().map(|s| s.to_string()).collect();
    want.sort();
    assert_eq!(what_verify_sees(&app, &ms), (2, 3, want, vec![1, 1, 1]));
    assert_eq!(app.contract_data(&ms).unwrap().admin, None);
    // every answer looks right, yet the deployer alone pauses Rillo through it
    run(
        &mut app,
        rillo_call(&rillo, &ExecuteMsg::SetPaused { paused: true }),
    )
    .unwrap();
    assert!(paused(&app, &rillo));
    // only the code tells them apart: verifyAdmins now requires the multisig's on-chain
    // code checksum to be the pinned cw3-fixed-multisig v1.1.2 (audit C2 fix)
    assert_ne!(app.contract_data(&ms).unwrap().code_id, cw3_code);
}

// =====================================================================
// agent lines
// =====================================================================

fn t() -> T {
    let mut t = T::new();
    t.auto_accept = false;
    t.fund_pool(900_000_000, 100_000_000);
    t
}

fn offer(t: &mut T, owner: &str, agent: &str, cap: u128) -> Result<Response, ContractError> {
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

fn accept(t: &mut T, agent: &str, did: &str) -> Result<Response, ContractError> {
    t.exec(agent, 0, ExecuteMsg::AcceptAgentLine { did: did.into() })
}

/// C3. After ME re-binds an ME ID (typically because the old key is lost or stolen),
/// the OLD address keeps control of the lines it owned: load_line_for
/// (contract.rs:1257) accepts `line.owner == info.sender` without checking that the
/// sender still holds the ME ID. The former key can revoke the line for good (the new
/// holder can't un-revoke; a fresh offer and acceptance are needed) and can rewrite its
/// cap and expiry and take `owner` back from the new holder until the new holder acts.
#[test]
fn c3_the_old_address_keeps_control_of_its_lines_after_an_me_id_rebind() {
    let mut t = t();
    offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    accept(&mut t, "bot", "did:me:alice").unwrap();
    // ME re-binds alice's ME ID to alice_new
    t.human("alice_new", "did:me:alice", 2);
    t.deps
        .querier
        .rebound
        .insert("alice".into(), "alice_new".into());
    // the old key rewrites the line: owner stays the old address, cap changed
    let upd = t.exec(
        "alice",
        0,
        ExecuteMsg::UpdateAgentLine {
            agent: "bot".into(),
            cap: Uint128::new(1),
            expires_at: None,
        },
    );
    let rev = t.exec(
        "alice",
        0,
        ExecuteMsg::RevokeAgentLine {
            agent: "bot".into(),
        },
    );
    let line: AgentLine = t.q(QueryMsg::AgentLine {
        agent: "bot".into(),
    });
    assert!(
        upd.is_err() && rev.is_err() && !line.revoked,
        "C3: the address that no longer holds did:me:alice updated ({}) and revoked ({}) its line",
        upd.is_ok(),
        rev.is_ok()
    );
}

/// C4. AgentLineOffers (contract.rs:1662-1673) returns at most 100 offers, sorted by ME
/// ID, with no `start_after`; expired offers are never pruned and stay listed. Any 100
/// verified ME IDs (free on testnet) that offer to an agent push a real owner's offer
/// out of the list. The MCP server (agents/mcp/server.mjs:61,150) and the demo find
/// offers only through this query, so `rillo_accept_line` then reports "no open offer"
/// for an offer that exists.
#[test]
fn c4_strangers_offers_hide_the_real_owners_offer_from_the_agent() {
    let mut t = t();
    for i in 0..100 {
        let a = format!("stranger{i:03}");
        // "did:me:a000" < "did:me:alice"
        t.human(&a, &format!("did:me:a{i:03}"), 2);
        offer(&mut t, &a, "bot", 1).unwrap();
    }
    // the strangers' offers can even lapse: they stay in the index
    t.advance(8 * DAY);
    offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    let r: LineOffersResponse = t.q(QueryMsg::AgentLineOffers {
        start_after: None,
        agent: "bot".into(),
    });
    assert!(
        r.offers.iter().any(|o| o.did == "did:me:alice"),
        "C4: alice's live offer is missing from AgentLineOffers ({} expired strangers' offers shown)",
        r.offers.len()
    );
    // the lapsed offers are skipped, and one offer can be read directly
    assert_eq!(r.offers.len(), 1);
    let one: Option<crate::state::LineOffer> = t.q(QueryMsg::AgentLineOffer {
        did: "did:me:alice".into(),
        agent: "bot".into(),
    });
    assert_eq!(one.unwrap().cap, Uint128::new(3_000_000));
    let none: Option<crate::state::LineOffer> = t.q(QueryMsg::AgentLineOffer {
        did: "did:me:nobody".into(),
        agent: "bot".into(),
    });
    assert!(none.is_none());
}

/// C5 (Info). SECURITY.md (0.3.0, "At acceptance the contract checks again") says the
/// offering owner must be "still verified and not frozen". exec_accept_line
/// (contract.rs:1167-1171) checks the ME ID's status and level only; an owner frozen by
/// an unpaid default gets its offer accepted. Borrowing is still refused by open_loan,
/// so no money moves; the claim and the code disagree.
#[test]
fn c5_an_owner_frozen_by_an_unpaid_default_can_have_an_offer_accepted() {
    let mut t = t();
    let id = t.borrow("alice", 4_000_000).unwrap();
    t.advance(21 * DAY + 1);
    t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    assert!(t.credit("did:me:alice").frozen);
    offer(&mut t, "alice", "bot", 3_000_000).unwrap();
    let r = accept(&mut t, "bot", "did:me:alice");
    assert!(
        r.is_err(),
        "C5: a frozen owner's offer was accepted (SECURITY.md says it is refused)"
    );
}
