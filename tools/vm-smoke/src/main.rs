//! Smoke test: instantiate and execute the built wasm files (Rillo, its admin multisig and
//! the sample pay-later shop) inside cosmwasm-vm 1.4.1,
//! the same VM as ME Hub (wasmvm v1.4.1). cosmwasm-check only validates a wasm
//! statically; this runs it, so allocator and memory bugs show up before a chain does.
//!
//!   cargo +1.83.0 run --release -- ../../artifacts

use cosmwasm_std::testing::{mock_env, mock_info};
use cosmwasm_std::{coins, Binary, ContractResult, Empty, QueryRequest, Response, SystemError, SystemResult};
use cosmwasm_vm::testing::{
    execute, instantiate, mock_instance_with_options, query, MockApi, MockInstanceOptions,
    MockQuerier, MockStorage,
};
use cosmwasm_vm::{capabilities_from_csv, Backend, BackendResult, GasInfo, Instance, InstanceOptions, Querier};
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

/// ME Hub's Stargate allow-list as med v2.0.20 has it (me-hub d5d0e10c app/keepers/wasm_me_query.go):
/// the Did query and FixedDepositForSctPrompt; the old FixedDeposit path is refused, as the chain
/// refuses it. "alice" holds an advanced ME ID and SctPrompt deposit 4; "bob" owns deposit 1.
struct MeHubV2020 {
    base: MockQuerier,
}

fn field1_and_id(b: &[u8]) -> (String, u64) {
    let (mut i, mut s, mut id) = (0, String::new(), 0u64);
    let varint = |i: &mut usize| {
        let (mut v, mut sh) = (0u64, 0);
        loop {
            let x = b[*i];
            *i += 1;
            v |= ((x & 0x7f) as u64) << sh;
            if x < 0x80 {
                return v;
            }
            sh += 7;
        }
    };
    while i < b.len() {
        match varint(&mut i) {
            0x0a => {
                let n = varint(&mut i) as usize;
                s = String::from_utf8(b[i..i + n].to_vec()).unwrap();
                i += n;
            }
            0x10 => id = varint(&mut i),
            t => panic!("unexpected tag {t}"),
        }
    }
    (s, id)
}

impl Querier for MeHubV2020 {
    fn query_raw(&self, request: &[u8], gas_limit: u64) -> BackendResult<SystemResult<ContractResult<Binary>>> {
        let answer = |r: SystemResult<ContractResult<Binary>>| (Ok(r), GasInfo::with_externally_used(1_000));
        let Ok(QueryRequest::<Empty>::Stargate { path, data }) = cosmwasm_std::from_slice(request) else {
            return self.base.query_raw(request, gas_limit);
        };
        let ok = |j: String| answer(SystemResult::Ok(ContractResult::Ok(j.into_bytes().into())));
        match path.as_str() {
            "/metaearth.did.Query/Did" => {
                let (addr, _) = field1_and_id(data.as_slice());
                if addr != "alice" {
                    // exactly what a contract sees on chain for an address with no ME ID: x/did ErrDidNotFound
                    // (codespace did, code 111), redacted by wasmd 0.43 (SECURITY.md "Version 0.4.7", verified live on code 187)
                    return answer(SystemResult::Ok(ContractResult::Err("codespace: did, code: 111".into())));
                }
                ok(r#"{"info":{"did":"2612107060538","address":"alice","pubkey":"","status":"DID_STATUS_ACTIVE","regionId":"me_earth","kycLevel":"KYC_LEVEL_TWO","sub_account":"alice_evm"}}"#.into())
            }
            "/metaearth.wstaking.Query/FixedDepositForSctPrompt" => {
                let (_, id) = field1_and_id(data.as_slice());
                let owner = match id {
                    4 => "alice",
                    1 => "bob",
                    _ => return answer(SystemResult::Ok(ContractResult::Err("can not found doFixedDeposit for sct prompt".into()))),
                };
                ok(format!(r#"{{"FixedDeposit":{{"id":"{id}","account":"{owner}","principal":{{"denom":"umec","amount":"5000000"}},"interest":{{"denom":"umec","amount":"410"}},"start_time":"2026-12-10T23:13:53.860614236Z","end_time":"2027-12-11T23:13:53.860614236Z","term":"1","rate":"0.300000000000000000"}}}}"#))
            }
            _ => answer(SystemResult::Err(SystemError::UnsupportedRequest { kind: format!("'{path}' path is not allowed from the contract") })),
        }
    }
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

    // Rillo against med v2.0.20's allow-list: the Did query, then the fixed deposit through
    // FixedDepositForSctPrompt (the old FixedDeposit path is refused, as on testnet)
    let wasm = std::fs::read(dir.join("rillo_credit.wasm")).unwrap();
    let backend = Backend { api: MockApi::default(), storage: MockStorage::default(), querier: MeHubV2020 { base: MockQuerier::new(&[]) } };
    let mut me = Instance::from_code(&wasm, backend, InstanceOptions { gas_limit: 500_000_000_000, print_debug: false }, None).unwrap();
    let mut cfg2: serde_json::Value = serde_json::from_str(include_str!("../../../deploy/instantiate.demo.json")).unwrap();
    cfg2["admin"] = json!(a("admin"));
    cfg2["underwriter"] = json!(a("underwriter"));
    cfg2["treasury"] = json!(a("treasury"));
    ok("rillo (v2.0.20) instantiate", instantiate(&mut me, mock_env(), mock_info(&a("deployer"), &[]), cfg2));
    match execute::<_, _, _, _, Empty>(&mut me, mock_env(), mock_info(&a("alice"), &[]), json!({"verify_commitment": {"fixed_deposit_id": 1}})) {
        ContractResult::Err(e) if e.contains("does not belong to the sender") => println!("ok    rillo (v2.0.20) refuses bob's deposit for alice"),
        r => panic!("someone else's deposit: expected a refusal, got {r:?}"),
    }
    ok("rillo (v2.0.20) verify_commitment through FixedDepositForSctPrompt", execute(&mut me, mock_env(), mock_info(&a("alice"), &[]), json!({"verify_commitment": {"fixed_deposit_id": 4}})));
    let c: serde_json::Value = serde_json::from_slice(&query(&mut me, mock_env(), json!({"credit_by_address": {"address": a("alice")}})).unwrap()).unwrap();
    assert_eq!(c["record"]["commitment_verified"], json!(true), "{c}");
    assert_eq!(c["record"]["tier"], json!(1), "{c}");
    println!("ok    rillo (v2.0.20) credit: tier 1, commitment verified, score {}", c["score"]["score"]);

    // Linked wallets (0.4.0): ME lists alice_evm as the sub-account of alice's ME ID; the Did
    // query alone doesn't resolve it. After link_wallet it reads and borrows on alice's record.
    match execute::<_, _, _, _, Empty>(&mut me, mock_env(), mock_info(&a("mallory"), &[]), json!({"link_wallet": {"main": a("alice")}})) {
        ContractResult::Err(e) if e.contains("sub-account") => println!("ok    rillo (v2.0.20) refuses a wallet ME doesn't list"),
        r => panic!("unlisted wallet: expected a refusal, got {r:?}"),
    }
    ok("rillo (v2.0.20) link_wallet alice_evm -> alice", execute(&mut me, mock_env(), mock_info(&a("alice_evm"), &[]), json!({"link_wallet": {"main": a("alice")}})));
    let linked = query(&mut me, mock_env(), json!({"credit_by_address": {"address": a("alice_evm")}})).unwrap();
    let main_rec = query(&mut me, mock_env(), json!({"credit_by_address": {"address": a("alice")}})).unwrap();
    assert_eq!(linked, main_rec, "the linked wallet must read alice's record");
    println!("ok    rillo (v2.0.20) the linked wallet reads alice's record");

    // The pay-later shop: its Rillo queries are answered with the Rillo wasm's own answers
    // from the run above (config, and alice's record after the commitment: tier 1).
    let rillo_config = query(&mut me, mock_env(), json!({"config": {}})).unwrap();
    let alice_credit = query(&mut me, mock_env(), json!({"credit_by_address": {"address": a("alice")}})).unwrap();
    let mut shop_querier: MockQuerier<Empty> = MockQuerier::new(&[(&mock_env().contract.address.to_string(), &coins(100_000_000, "umec"))]);
    shop_querier.update_wasm(move |q| match q {
        cosmwasm_std::WasmQuery::Smart { contract_addr, msg } if contract_addr == "rillo" => {
            let m: serde_json::Value = serde_json::from_slice(msg).unwrap();
            if m.get("config").is_some() {
                SystemResult::Ok(ContractResult::Ok(rillo_config.clone()))
            } else if m["credit_by_address"]["address"] == json!("alice") {
                SystemResult::Ok(ContractResult::Ok(alice_credit.clone()))
            } else {
                SystemResult::Ok(ContractResult::Err("this address has no ME ID".into()))
            }
        }
        _ => SystemResult::Err(SystemError::NoSuchContract { addr: "?".into() }),
    });
    let wasm = std::fs::read(dir.join("rillo_paylater.wasm")).unwrap();
    let backend = Backend { api: MockApi::default(), storage: MockStorage::default(), querier: shop_querier };
    let mut shop = Instance::from_code(&wasm, backend, InstanceOptions { gas_limit: 500_000_000_000, print_debug: false }, None).unwrap();
    let init = json!({"owner": null, "rillo": a("rillo"), "denom": "umec", "seller": a("seller"), "term_secs": 600,
        "min_tier": 1, "limit_share_bps": 5000, "max_order": "30000000"});
    ok("paylater instantiate (reads Rillo's config)", instantiate(&mut shop, mock_env(), mock_info(&a("shop"), &[]), init));
    let qt: serde_json::Value = serde_json::from_slice(&query(&mut shop, mock_env(), json!({"quote": {"address": a("alice")}})).unwrap()).unwrap();
    assert_eq!(qt["eligible"], json!(true), "{qt}");
    assert_eq!(qt["max_amount"], json!("25000000"), "{qt}");
    println!("ok    paylater quote for alice: tier {}, up to {}", qt["rillo_tier"], qt["max_amount"]);
    ok("paylater checkout (alice, 0.01 MEC)", execute(&mut shop, mock_env(), mock_info(&a("alice"), &[]), json!({"checkout": {"reference": "smoke", "amount": "1000000"}})));
    match execute::<_, _, _, _, Empty>(&mut shop, mock_env(), mock_info(&a("carol"), &[]), json!({"checkout": {"reference": "smoke", "amount": "1"}})) {
        ContractResult::Err(e) if e.contains("no record") => println!("ok    paylater refuses an address with no ME ID"),
        r => panic!("no ME ID: expected a refusal, got {r:?}"),
    }
    println!("all wasm runs passed in cosmwasm-vm 1.4.1");
}
