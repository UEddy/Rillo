//! Smoke test: instantiate and execute the built wasm files inside cosmwasm-vm 1.4.1,
//! the same VM as ME Hub (wasmvm v1.4.1). cosmwasm-check only validates a wasm
//! statically; this runs it, so allocator and memory bugs show up before a chain does.
//!
//!   cargo +1.83.0 run --release -- ../../artifacts

use cosmwasm_std::testing::{mock_env, mock_info};
use cosmwasm_std::{coins, ContractResult, Response};
use cosmwasm_vm::testing::{
    execute, instantiate, mock_instance_with_options, query, MockApi, MockInstanceOptions,
    MockQuerier, MockStorage,
};
use cosmwasm_vm::{capabilities_from_csv, Instance};
use serde_json::json;
use std::path::PathBuf;

type Inst = Instance<MockApi, MockStorage, MockQuerier>;

const CAPS: &str = "iterator,staking,stargate,cosmwasm_1_1,cosmwasm_1_2,cosmwasm_1_3,cosmwasm_1_4";

fn load(dir: &PathBuf, file: &str) -> Inst {
    let wasm = std::fs::read(dir.join(file)).unwrap_or_else(|e| panic!("{file}: {e}"));
    mock_instance_with_options(
        &wasm,
        MockInstanceOptions {
            available_capabilities: capabilities_from_csv(CAPS),
            gas_limit: 500_000_000_000,
            ..Default::default()
        },
    )
}

fn ok(what: &str, r: ContractResult<Response>) {
    match r {
        ContractResult::Ok(_) => println!("ok    {what}"),
        ContractResult::Err(e) => panic!("{what}: contract error: {e}"),
    }
}

fn main() {
    let dir = PathBuf::from(std::env::args().nth(1).unwrap_or("../../artifacts".into()));
    // the 1.4 MockApi accepts plain lowercase names as addresses
    let a = |s: &str| s.to_string();

    // the 2-of-3 admin: instantiate, propose (a second voter's yes), vote, execute
    let mut ms = load(&dir, "cw3_fixed_multisig.wasm");
    let voters: Vec<_> = ["signer1", "signer2", "signer3"].iter().map(|s| json!({"addr": a(s), "weight": 1})).collect();
    let init = json!({"voters": voters, "threshold": {"absolute_count": {"weight": 2}}, "max_voting_period": {"time": 3600}});
    ok("multisig instantiate", instantiate(&mut ms, mock_env(), mock_info(&a("deployer"), &[]), init));
    let send = json!({"bank": {"send": {"to_address": a("outsider"), "amount": coins(1, "umec")}}});
    let prop = json!({"propose": {"title": "t", "description": "d", "msgs": [send], "latest": null}});
    ok("multisig propose", execute(&mut ms, mock_env(), mock_info(&a("signer1"), &[]), prop));
    ok("multisig vote", execute(&mut ms, mock_env(), mock_info(&a("signer2"), &[]), json!({"vote": {"proposal_id": 1, "vote": "yes"}})));
    ok("multisig execute", execute(&mut ms, mock_env(), mock_info(&a("signer3"), &[]), json!({"execute": {"proposal_id": 1}})));
    let q = query(&mut ms, mock_env(), json!({"list_voters": {"limit": 30}})).unwrap();
    println!("ok    multisig list_voters ({} bytes)", q.len());

    // Rillo: instantiate with the demo config, then calls that need no ME ID answer
    let mut rillo = load(&dir, "rillo_credit.wasm");
    let mut cfg: serde_json::Value =
        serde_json::from_str(include_str!("../../../deploy/instantiate.demo.json")).unwrap();
    cfg["admin"] = json!(null);
    cfg["underwriter"] = json!(a("underwriter"));
    cfg["treasury"] = json!(a("treasury"));
    ok("rillo instantiate", instantiate(&mut rillo, mock_env(), mock_info(&a("deployer"), &[]), cfg));
    ok("rillo deposit first_loss", execute(&mut rillo, mock_env(), mock_info(&a("lender"), &coins(5_000_000, "umec")), json!({"deposit": {"tranche": "first_loss"}})));
    ok("rillo deposit senior", execute(&mut rillo, mock_env(), mock_info(&a("lender"), &coins(5_000_000, "umec")), json!({"deposit": {"tranche": "senior"}})));
    ok("rillo propose_admin", execute(&mut rillo, mock_env(), mock_info(&a("deployer"), &[]), json!({"propose_admin": {"admin": a("multisig")}})));
    ok("rillo accept_admin", execute(&mut rillo, mock_env(), mock_info(&a("multisig"), &[]), json!({"accept_admin": {}})));
    ok("rillo set_paused", execute(&mut rillo, mock_env(), mock_info(&a("multisig"), &[]), json!({"set_paused": {"paused": true}})));
    for qm in [json!({"config": {}}), json!({"pool": {}}), json!({"agent_line_offers": {"agent": a("bot")}})] {
        let r = query(&mut rillo, mock_env(), qm.clone()).unwrap();
        println!("ok    rillo query {} ({} bytes)", qm.as_object().unwrap().keys().next().unwrap(), r.len());
    }
    println!("all wasm runs passed in cosmwasm-vm 1.4.1");
}
