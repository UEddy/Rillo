//! Admin powers held by a 2-of-3 multisig: CosmWasm's cw3-fixed-multisig 1.1.2 (the same
//! source as cw-plus tag v1.1.2, run unmodified) next to Rillo in cw-multi-test.
//! Both powers move to it: Rillo's contract admin (two-step: the deployer proposes, the
//! multisig accepts through a proposal) and the wasm admin that can migrate.

use std::collections::HashMap;

use cosmwasm_std::{
    to_json_binary, Addr, Api, Binary, BlockInfo, CosmosMsg, Empty, Querier, Storage, WasmMsg,
};
use cw3::Vote;
use cw_multi_test::{App, AppBuilder, ContractWrapper, Executor, Stargate};
use cw_utils::{Duration, Threshold};

use crate::meid::DID_QUERY_PATH;
use crate::msg::{ConfigUpdate, ExecuteMsg, QueryMsg};
use crate::state::Config;
use crate::tests::{decode, init_msg};

/// ME Hub's Did query, answered the way the chain does (proto JSON).
struct MeHub(HashMap<String, String>);

impl Stargate for MeHub {
    fn query(
        &self,
        _api: &dyn Api,
        _storage: &dyn Storage,
        _querier: &dyn Querier,
        _block: &BlockInfo,
        path: String,
        data: Binary,
    ) -> anyhow::Result<Binary> {
        anyhow::ensure!(path == DID_QUERY_PATH, "unexpected stargate query {path}");
        let (addr, _) = decode(data.as_slice());
        let did = self
            .0
            .get(&addr)
            .ok_or_else(|| anyhow::anyhow!(crate::meid::DID_NOT_FOUND))?;
        Ok(Binary::from(
            format!(r#"{{"info":{{"did":"{did}","address":"{addr}","pubkey":"","status":"DID_STATUS_ACTIVE","regionId":"","kycLevel":"KYC_LEVEL_TWO","sub_account":""}}}}"#)
                .into_bytes(),
        ))
    }
}

/// cw-multi-test's App with the ME Hub Stargate handler.
type MeApp = App<
    cw_multi_test::BankKeeper,
    cosmwasm_std::testing::MockApi,
    cosmwasm_std::testing::MockStorage,
    cw_multi_test::FailingModule<Empty, Empty, Empty>,
    cw_multi_test::WasmKeeper<Empty, Empty>,
    cw_multi_test::StakeKeeper,
    cw_multi_test::DistributionKeeper,
    cw_multi_test::IbcFailingModule,
    cw_multi_test::GovFailingModule,
    MeHub,
>;

struct Chain {
    app: MeApp,
    rillo: Addr,
    rillo_code: u64,
    multisig: Addr,
}

const DEPLOYER: &str = "deployer";
const SIGNERS: [&str; 3] = ["signer1", "signer2", "signer3"];

fn addr(s: &str) -> Addr {
    Addr::unchecked(s)
}

impl Chain {
    /// Rillo deployed with the deployer as both admins, and the multisig instantiated
    /// with no wasm admin of its own.
    fn new() -> Self {
        let dids = HashMap::from([("alice".to_string(), "did:me:alice".to_string())]);
        let mut app = AppBuilder::new()
            .with_stargate(MeHub(dids))
            .build(|_, _, _| {});
        let rillo_code = app.store_code(Box::new(
            ContractWrapper::new(
                crate::contract::execute,
                crate::contract::instantiate,
                crate::contract::query,
            )
            .with_migrate(crate::contract::migrate),
        ));
        let ms_code = app.store_code(Box::new(ContractWrapper::new(
            cw3_fixed_multisig::contract::execute,
            cw3_fixed_multisig::contract::instantiate,
            cw3_fixed_multisig::contract::query,
        )));
        let mut m = init_msg();
        m.admin = None; // the deployer
        let rillo = app
            .instantiate_contract(
                rillo_code,
                addr(DEPLOYER),
                &m,
                &[],
                "rillo-credit",
                Some(DEPLOYER.into()),
            )
            .unwrap();
        let ms = cw3_fixed_multisig::msg::InstantiateMsg {
            voters: SIGNERS
                .iter()
                .map(|s| cw3_fixed_multisig::msg::Voter {
                    addr: s.to_string(),
                    weight: 1,
                })
                .collect(),
            threshold: Threshold::AbsoluteCount { weight: 2 },
            max_voting_period: Duration::Time(3_600),
        };
        let multisig = app
            .instantiate_contract(ms_code, addr(DEPLOYER), &ms, &[], "rillo-admin-2of3", None)
            .unwrap();
        Chain {
            app,
            rillo,
            rillo_code,
            multisig,
        }
    }

    fn rillo_admin(&self) -> Addr {
        self.app
            .wrap()
            .query_wasm_smart::<Config>(&self.rillo, &QueryMsg::Config {})
            .unwrap()
            .admin
    }

    fn wasm_admin(&self) -> Option<Addr> {
        self.app.contract_data(&self.rillo).unwrap().admin
    }

    fn rillo_msg(&self, msg: &ExecuteMsg) -> CosmosMsg {
        WasmMsg::Execute {
            contract_addr: self.rillo.to_string(),
            msg: to_json_binary(msg).unwrap(),
            funds: vec![],
        }
        .into()
    }

    /// A signer proposes (its own yes counts); returns the proposal id.
    fn propose(&mut self, signer: &str, msgs: Vec<CosmosMsg>) -> anyhow::Result<u64> {
        let r = self.app.execute_contract(
            addr(signer),
            self.multisig.clone(),
            &cw3_fixed_multisig::msg::ExecuteMsg::Propose {
                title: "rillo admin".into(),
                description: "test".into(),
                msgs,
                latest: None,
            },
            &[],
        )?;
        let id = r
            .events
            .iter()
            .flat_map(|e| &e.attributes)
            .find(|a| a.key == "proposal_id")
            .map(|a| a.value.parse().unwrap())
            .unwrap();
        Ok(id)
    }

    fn vote(&mut self, signer: &str, id: u64) -> anyhow::Result<()> {
        self.app.execute_contract(
            addr(signer),
            self.multisig.clone(),
            &cw3_fixed_multisig::msg::ExecuteMsg::Vote {
                proposal_id: id,
                vote: Vote::Yes,
            },
            &[],
        )?;
        Ok(())
    }

    fn execute(&mut self, who: &str, id: u64) -> anyhow::Result<()> {
        self.app.execute_contract(
            addr(who),
            self.multisig.clone(),
            &cw3_fixed_multisig::msg::ExecuteMsg::Execute { proposal_id: id },
            &[],
        )?;
        Ok(())
    }

    /// Propose, a second signer's vote, execute: the 2-of-3 path.
    fn through_multisig(&mut self, msgs: Vec<CosmosMsg>) -> anyhow::Result<()> {
        let id = self.propose(SIGNERS[0], msgs)?;
        self.vote(SIGNERS[1], id)?;
        self.execute(SIGNERS[2], id)
    }

    /// The handover deploy.mjs performs: Rillo's admin (two-step) and the wasm admin.
    fn hand_over(&mut self) {
        let ms = self.multisig.to_string();
        self.app
            .execute_contract(
                addr(DEPLOYER),
                self.rillo.clone(),
                &ExecuteMsg::ProposeAdmin { admin: ms.clone() },
                &[],
            )
            .unwrap();
        let accept = self.rillo_msg(&ExecuteMsg::AcceptAdmin {});
        self.through_multisig(vec![accept]).unwrap();
        self.app
            .execute(
                addr(DEPLOYER),
                WasmMsg::UpdateAdmin {
                    contract_addr: self.rillo.to_string(),
                    admin: ms,
                }
                .into(),
            )
            .unwrap();
    }

    fn paused(&self) -> bool {
        self.app
            .wrap()
            .query_wasm_smart::<Config>(&self.rillo, &QueryMsg::Config {})
            .unwrap()
            .paused
    }
}

#[test]
fn handover_moves_both_admins_to_the_multisig() {
    let mut c = Chain::new();
    assert_eq!(
        (c.rillo_admin(), c.wasm_admin()),
        (addr(DEPLOYER), Some(addr(DEPLOYER)))
    );
    c.hand_over();
    assert_eq!(c.rillo_admin(), c.multisig);
    assert_eq!(c.wasm_admin(), Some(c.multisig.clone()));
    // the multisig itself has no wasm admin: nobody can swap its code
    assert_eq!(c.app.contract_data(&c.multisig).unwrap().admin, None);
}

#[test]
fn an_admin_action_through_the_multisig_works() {
    let mut c = Chain::new();
    c.hand_over();
    let pause = c.rillo_msg(&ExecuteMsg::SetPaused { paused: true });
    c.through_multisig(vec![pause]).unwrap();
    assert!(c.paused());
    let update = c.rillo_msg(&ExecuteMsg::UpdateConfig {
        config: ConfigUpdate {
            fee_bps: Some(200),
            ..Default::default()
        },
    });
    let unpause = c.rillo_msg(&ExecuteMsg::SetPaused { paused: false });
    c.through_multisig(vec![update, unpause]).unwrap();
    assert!(!c.paused());
}

#[test]
fn a_single_signer_cannot_act_alone() {
    let mut c = Chain::new();
    c.hand_over();
    let pause = c.rillo_msg(&ExecuteMsg::SetPaused { paused: true });
    let id = c.propose(SIGNERS[0], vec![pause]).unwrap();
    // one yes (the proposer's) of the two needed: execution is refused
    assert!(c.execute(SIGNERS[0], id).is_err());
    // voting again doesn't count twice
    assert!(c.vote(SIGNERS[0], id).is_err());
    assert!(c.execute(SIGNERS[0], id).is_err());
    assert!(!c.paused());
    // a signer calling Rillo directly is nobody to Rillo
    let r = c.app.execute_contract(
        addr(SIGNERS[0]),
        c.rillo.clone(),
        &ExecuteMsg::SetPaused { paused: true },
        &[],
    );
    assert!(r.is_err());
    // a stranger can't propose or vote
    let pause = c.rillo_msg(&ExecuteMsg::SetPaused { paused: true });
    assert!(c.propose("mallory", vec![pause]).is_err());
    assert!(c.vote("mallory", id).is_err());
    // the second signer's vote passes it; then anyone may execute
    c.vote(SIGNERS[1], id).unwrap();
    c.execute("anyone", id).unwrap();
    assert!(c.paused());
}

#[test]
fn the_deployer_has_no_power_after_handover() {
    let mut c = Chain::new();
    c.hand_over();
    let d = addr(DEPLOYER);
    for m in [
        ExecuteMsg::SetPaused { paused: true },
        ExecuteMsg::UpdateConfig {
            config: ConfigUpdate::default(),
        },
        ExecuteMsg::ProposeAdmin {
            admin: DEPLOYER.into(),
        },
        ExecuteMsg::WriteOff { loan_id: 1 },
    ] {
        assert!(
            c.app
                .execute_contract(d.clone(), c.rillo.clone(), &m, &[])
                .is_err(),
            "{m:?}"
        );
    }
    // nor over the code: no migrate, no taking the wasm admin back
    let migrate = WasmMsg::Migrate {
        contract_addr: c.rillo.to_string(),
        new_code_id: c.rillo_code,
        msg: to_json_binary(&Empty {}).unwrap(),
    };
    assert!(c.app.execute(d.clone(), migrate.into()).is_err());
    let back = WasmMsg::UpdateAdmin {
        contract_addr: c.rillo.to_string(),
        admin: DEPLOYER.into(),
    };
    assert!(c.app.execute(d.clone(), back.into()).is_err());
    let clear = WasmMsg::ClearAdmin {
        contract_addr: c.rillo.to_string(),
    };
    assert!(c.app.execute(d, clear.into()).is_err());
    assert_eq!(c.wasm_admin(), Some(c.multisig.clone()));
}

#[test]
fn migrate_only_by_the_multisig() {
    let mut c = Chain::new();
    c.hand_over();
    let migrate: CosmosMsg = WasmMsg::Migrate {
        contract_addr: c.rillo.to_string(),
        new_code_id: c.rillo_code,
        msg: to_json_binary(&Empty {}).unwrap(),
    }
    .into();
    // a signer alone, directly: refused by the chain (not the wasm admin)
    assert!(c.app.execute(addr(SIGNERS[0]), migrate.clone()).is_err());
    // one signer's proposal alone: refused
    let id = c.propose(SIGNERS[0], vec![migrate.clone()]).unwrap();
    assert!(c.execute(SIGNERS[0], id).is_err());
    // two of three: the migrate runs (Rillo's own checks pass: same contract, same version)
    c.vote(SIGNERS[2], id).unwrap();
    c.execute(SIGNERS[0], id).unwrap();
}

#[test]
fn before_handover_the_multisig_has_no_power() {
    let mut c = Chain::new();
    let pause = c.rillo_msg(&ExecuteMsg::SetPaused { paused: true });
    // passes the vote, but Rillo refuses it: the multisig isn't the admin yet
    let id = c.propose(SIGNERS[0], vec![pause]).unwrap();
    c.vote(SIGNERS[1], id).unwrap();
    assert!(c.execute(SIGNERS[2], id).is_err());
    // and AcceptAdmin without the deployer's proposal is refused too
    let accept = c.rillo_msg(&ExecuteMsg::AcceptAdmin {});
    assert!(c.through_multisig(vec![accept]).is_err());
}
