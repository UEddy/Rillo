//! The pay-later shop next to the real Rillo contract in cw-multi-test, with ME Hub's Did
//! query answered the way the chain answers it (proto JSON). Rillo records are built only
//! through Rillo's own messages: deposits, a borrow, a repayment, a default.

use std::collections::HashMap;

use cosmwasm_std::{coins, Addr, Api, Binary, BlockInfo, Empty, Querier, Storage, Uint128};
use cw_multi_test::{App, AppBuilder, AppResponse, ContractWrapper, Executor, Stargate};
use rillo_credit::meid::DID_QUERY_PATH;
use rillo_credit::msg::{
    CreditResponse, ExecuteMsg as RilloExec, InstantiateMsg as RilloInit, QueryMsg as RilloQuery,
    TrancheKind,
};

use crate::error::ContractError;
use crate::msg::{
    ExecuteMsg, FloatResponse, InstantiateMsg, OrdersResponse, QueryMsg, QuoteResponse,
};
use crate::state::Order;

const DENOM: &str = "umec";
const OWNER: &str = "shop";
const SELLER: &str = "seller";
const LENDER: &str = "lender";
// alice and alice2 are two addresses of one ME ID; bob has his own; carol has none.
const ALICE: &str = "alice";
const ALICE2: &str = "alice2";
const BOB: &str = "bob";
const CAROL: &str = "carol";
const TERM: u64 = 300;

/// ME Hub's Did query (`string address = 1`), answered in proto JSON as med does.
struct MeHub(HashMap<String, String>);

fn field1(b: &[u8]) -> String {
    // tag 0x0a, one-byte length: addresses here are short.
    assert_eq!(b[0], 0x0a);
    let n = b[1] as usize;
    String::from_utf8(b[2..2 + n].to_vec()).unwrap()
}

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
        let addr = field1(data.as_slice());
        let did = self
            .0
            .get(&addr)
            .ok_or_else(|| anyhow::anyhow!("did not found"))?;
        Ok(Binary::from(
            format!(r#"{{"info":{{"did":"{did}","address":"{addr}","pubkey":"","status":"DID_STATUS_ACTIVE","regionId":"","kycLevel":"KYC_LEVEL_TWO","sub_account":""}}}}"#)
                .into_bytes(),
        ))
    }
}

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

fn a(s: &str) -> Addr {
    Addr::unchecked(s)
}

/// Rillo with the demo copy's settings (deploy/instantiate.demo.json): umec, ladder
/// 0.2 / 0.5 / 1 / 2 MEC, a 600 s term and 300 s grace, 60 s promotion age and cooldown.
fn rillo_init() -> RilloInit {
    RilloInit {
        admin: Some("admin".into()),
        denom: DENOM.into(),
        underwriter: "underwriter".into(),
        treasury: "treasury".into(),
        min_kyc_level: 2,
        loan_term_secs: 600,
        grace_secs: 300,
        autorepay_window_secs: 120,
        fee_bps: 100,
        protocol_fee_bps: 1_000,
        junior_weight_bps: 30_000,
        min_junior_ratio_bps: 1_000,
        limit_ladder: [20_000_000u128, 50_000_000, 100_000_000, 200_000_000]
            .map(Uint128::new)
            .to_vec(),
        min_utilization_bps: 5_000,
        min_promotion_age_secs: 60,
        promotion_cooldown_secs: 60,
        max_active_loans: 2,
        max_agent_lines: 3,
        line_offer_secs: 600,
        commitment_denom: DENOM.into(),
        commitment_min_amount: Uint128::new(4_000_000),
    }
}

/// The shop's policy for the tests: tier 1 and up, half of Rillo's free credit, at most 0.3 MEC,
/// 300 s to pay.
fn shop_init(rillo: &Addr) -> InstantiateMsg {
    InstantiateMsg {
        owner: None,
        rillo: rillo.to_string(),
        denom: DENOM.into(),
        seller: SELLER.into(),
        term_secs: TERM,
        min_tier: 1,
        limit_share_bps: 5_000,
        max_order: Uint128::new(30_000_000),
    }
}

struct Chain {
    app: MeApp,
    rillo: Addr,
    shop: Addr,
    shop_code: u64,
    /// What the owner put in and took out, for the float check.
    funded: u128,
    withdrawn: u128,
}

impl Chain {
    fn new() -> Self {
        Self::with(|_| {})
    }

    fn with(edit: impl FnOnce(&mut InstantiateMsg)) -> Self {
        let dids = HashMap::from([
            (ALICE.to_string(), "2612107060538".to_string()),
            (ALICE2.to_string(), "2612107060538".to_string()),
            (BOB.to_string(), "2612107060999".to_string()),
        ]);
        let mut app = AppBuilder::new()
            .with_stargate(MeHub(dids))
            .build(|router, _, storage| {
                for (who, amt) in [
                    (LENDER, 10_000_000_000u128),
                    (OWNER, 1_000_000_000),
                    (ALICE, 1_000_000_000),
                    (ALICE2, 1_000_000_000),
                    (BOB, 1_000_000_000),
                    (CAROL, 1_000_000_000),
                    ("friend", 1_000_000_000),
                ] {
                    router
                        .bank
                        .init_balance(storage, &a(who), coins(amt, DENOM))
                        .unwrap();
                }
            });
        let rillo_code = app.store_code(Box::new(ContractWrapper::new(
            rillo_credit::contract::execute,
            rillo_credit::contract::instantiate,
            rillo_credit::contract::query,
        )));
        let shop_code = app.store_code(Box::new(ContractWrapper::new(
            crate::contract::execute,
            crate::contract::instantiate,
            crate::contract::query,
        )));
        let rillo = app
            .instantiate_contract(rillo_code, a("deployer"), &rillo_init(), &[], "rillo", None)
            .unwrap();
        for (tranche, amt) in [
            (TrancheKind::FirstLoss, 500_000_000u128),
            (TrancheKind::Senior, 1_500_000_000),
        ] {
            app.execute_contract(
                a(LENDER),
                rillo.clone(),
                &RilloExec::Deposit { tranche },
                &coins(amt, DENOM),
            )
            .unwrap();
        }
        let mut m = shop_init(&rillo);
        edit(&mut m);
        let shop = app
            .instantiate_contract(shop_code, a(OWNER), &m, &[], "rillo-paylater", None)
            .unwrap();
        let mut c = Chain {
            app,
            rillo,
            shop,
            shop_code,
            funded: 0,
            withdrawn: 0,
        };
        c.fund(200_000_000);
        c
    }

    fn advance(&mut self, secs: u64) {
        self.app.update_block(|b| {
            b.time = b.time.plus_seconds(secs);
            b.height += 1;
        });
    }

    fn balance(&self, who: &Addr) -> u128 {
        self.app
            .wrap()
            .query_balance(who, DENOM)
            .unwrap()
            .amount
            .u128()
    }

    fn fund(&mut self, amt: u128) {
        self.app
            .execute_contract(
                a(OWNER),
                self.shop.clone(),
                &ExecuteMsg::Fund {},
                &coins(amt, DENOM),
            )
            .unwrap();
        self.funded += amt;
    }

    fn credit(&self, who: &str) -> CreditResponse {
        self.app
            .wrap()
            .query_wasm_smart(
                &self.rillo,
                &RilloQuery::CreditByAddress {
                    address: who.into(),
                },
            )
            .unwrap()
    }

    fn rillo_exec(&mut self, who: &str, msg: &RilloExec, funds: u128) -> AppResponse {
        let f = if funds == 0 {
            vec![]
        } else {
            coins(funds, DENOM)
        };
        self.app
            .execute_contract(a(who), self.rillo.clone(), msg, &f)
            .unwrap()
    }

    fn borrow(&mut self, who: &str, amt: u128) -> u64 {
        let r = self.rillo_exec(
            who,
            &RilloExec::Borrow {
                amount: Uint128::new(amt),
            },
            0,
        );
        attr(&r, "loan_id").parse().unwrap()
    }

    /// Repay a loan in full (principal plus the 1% fee, rounded up).
    fn repay(&mut self, who: &str, loan_id: u64, principal: u128) {
        let owed = principal + (principal * 100).div_ceil(10_000);
        self.rillo_exec(who, &RilloExec::Repay { loan_id }, owed);
    }

    /// Rillo's own route from tier 0 to tier 1: borrow at least half the limit, keep it past
    /// the promotion age, repay on time.
    fn promote(&mut self, who: &str) {
        let id = self.borrow(who, 15_000_000);
        self.advance(61);
        self.repay(who, id, 15_000_000);
        assert_eq!(self.credit(who).record.tier, 1);
    }

    /// Borrow and let the loan default (past due + grace, then MarkDefault).
    fn default(&mut self, who: &str) -> u64 {
        let id = self.borrow(who, 10_000_000);
        self.advance(901);
        self.rillo_exec("keeper", &RilloExec::MarkDefault { loan_id: id }, 0);
        assert!(self.credit(who).frozen);
        id
    }

    fn checkout(&mut self, who: &str, amt: u128) -> Result<AppResponse, ContractError> {
        let r = self.app.execute_contract(
            a(who),
            self.shop.clone(),
            &ExecuteMsg::Checkout {
                reference: "order-1".into(),
                amount: Uint128::new(amt),
            },
            &[],
        );
        self.check_float();
        r.map_err(|e| e.downcast().unwrap())
    }

    fn pay(&mut self, who: &str, order_id: u64, amt: u128) -> Result<AppResponse, ContractError> {
        let r = self.app.execute_contract(
            a(who),
            self.shop.clone(),
            &ExecuteMsg::Pay { order_id },
            &coins(amt, DENOM),
        );
        self.check_float();
        r.map_err(|e| e.downcast().unwrap())
    }

    fn quote(&self, who: &str) -> QuoteResponse {
        self.app
            .wrap()
            .query_wasm_smart(
                &self.shop,
                &QueryMsg::Quote {
                    address: who.into(),
                },
            )
            .unwrap()
    }

    fn order(&self, id: u64) -> Order {
        self.app
            .wrap()
            .query_wasm_smart(&self.shop, &QueryMsg::Order { id })
            .unwrap()
    }

    /// The float always equals what the owner put in, less what it took out, less what
    /// buyers still owe. Nothing else moves money in or out.
    fn check_float(&self) {
        let f: FloatResponse = self
            .app
            .wrap()
            .query_wasm_smart(&self.shop, &QueryMsg::Float {})
            .unwrap();
        assert_eq!(f.balance.u128(), self.balance(&self.shop));
        assert_eq!(
            f.balance.u128() + f.owed.u128(),
            self.funded - self.withdrawn,
            "float + owed must equal funded - withdrawn"
        );
    }
}

/// One change to the shop's instantiate message.
type InitEdit<'a> = &'a dyn Fn(&mut InstantiateMsg);

fn attr(r: &AppResponse, key: &str) -> String {
    r.events
        .iter()
        .flat_map(|e| e.attributes.iter())
        .find(|x| x.key == key)
        .unwrap_or_else(|| panic!("no attribute {key}"))
        .value
        .clone()
}

#[test]
fn an_address_with_no_me_id_is_refused() {
    let mut c = Chain::new();
    let e = c.checkout(CAROL, 1_000_000).unwrap_err();
    assert!(matches!(e, ContractError::NoRilloRecord(_)), "{e}");
    let q = c.quote(CAROL);
    assert!(!q.eligible);
    assert!(q.did.is_none());
    assert!(q.reason.unwrap().contains("no record"));
    assert_eq!(q.max_amount, Uint128::zero());
}

#[test]
fn a_new_me_id_at_tier_zero_is_refused() {
    let mut c = Chain::new();
    let e = c.checkout(ALICE, 1_000_000).unwrap_err();
    assert_eq!(e, ContractError::TierTooLow { have: 0, need: 1 });
    let q = c.quote(ALICE);
    assert_eq!(q.did.as_deref(), Some("2612107060538"));
    assert_eq!(q.rillo_tier, Some(0));
    assert!(!q.eligible);
}

#[test]
fn a_promoted_buyer_checks_out_and_the_seller_is_paid_at_once() {
    let mut c = Chain::new();
    c.promote(ALICE);
    // Tier 1: limit 0.5 MEC, nothing owed, so half of it is 0.25 MEC (under the 0.3 cap).
    let q = c.quote(ALICE);
    assert!(q.eligible, "{:?}", q.reason);
    assert_eq!(q.rillo_available, Some(Uint128::new(50_000_000)));
    assert_eq!(q.max_amount, Uint128::new(25_000_000));

    let seller0 = c.balance(&a(SELLER));
    let r = c.checkout(ALICE, 20_000_000).unwrap();
    assert_eq!(c.balance(&a(SELLER)) - seller0, 20_000_000);
    assert_eq!(attr(&r, "did"), "2612107060538");
    assert_eq!(attr(&r, "rillo_tier"), "1");
    let o = c.order(1);
    assert_eq!(o.did, "2612107060538");
    assert_eq!(o.amount, Uint128::new(20_000_000));
    assert_eq!(o.due, c.app.block_info().time.plus_seconds(TERM));
    assert_eq!(c.quote(ALICE).open_order, Some(1));
}

#[test]
fn an_order_over_the_limit_is_refused() {
    let mut c = Chain::new();
    c.promote(ALICE);
    let e = c.checkout(ALICE, 25_000_001).unwrap_err();
    assert_eq!(
        e,
        ContractError::OverLimit {
            asked: Uint128::new(25_000_001),
            max: Uint128::new(25_000_000)
        }
    );
}

#[test]
fn the_shop_cap_applies_above_rillos_share() {
    // Tier 2 (1 MEC free): half is 0.5 MEC, but the shop never fronts more than 0.3.
    let mut c = Chain::new();
    c.promote(ALICE);
    c.advance(61);
    let id = c.borrow(ALICE, 30_000_000);
    c.advance(61);
    c.repay(ALICE, id, 30_000_000);
    assert_eq!(c.credit(ALICE).record.tier, 2);
    assert_eq!(c.quote(ALICE).max_amount, Uint128::new(30_000_000));
}

#[test]
fn money_owed_to_rillo_lowers_what_the_shop_fronts() {
    let mut c = Chain::new();
    c.promote(ALICE);
    c.borrow(ALICE, 30_000_000);
    // Free credit: 0.5 - 0.3 - 0.003 fee = 0.197 MEC; half of it.
    let free = c.credit(ALICE).available;
    assert_eq!(free, Uint128::new(19_700_000));
    assert_eq!(c.quote(ALICE).max_amount, Uint128::new(9_850_000));
    assert!(matches!(
        c.checkout(ALICE, 9_850_001).unwrap_err(),
        ContractError::OverLimit { .. }
    ));
    c.checkout(ALICE, 9_850_000).unwrap();
}

#[test]
fn a_loan_past_grace_stops_the_shop_before_anyone_marks_it() {
    // Rillo 0.4.3 shows nothing available while a loan is past due + grace; the shop
    // reads `available`, so it stops fronting money with no change to the shop.
    let mut c = Chain::with(|m| m.min_tier = 0);
    let loan = c.borrow(BOB, 1_000_000);
    c.advance(901);
    assert!(!c.credit(BOB).frozen, "unmarked: not frozen");
    assert!(c.credit(BOB).available.is_zero());
    assert_eq!(
        c.checkout(BOB, 100_000).unwrap_err(),
        ContractError::NoFreeCredit {}
    );
    assert!(!c.quote(BOB).eligible);
    c.repay(BOB, loan, 1_000_000);
    c.checkout(BOB, 100_000).unwrap();
}

#[test]
fn a_frozen_me_id_is_refused_even_by_a_shop_that_takes_tier_zero() {
    let mut c = Chain::with(|m| m.min_tier = 0);
    let loan = c.default(BOB);
    let e = c.checkout(BOB, 1_000_000).unwrap_err();
    assert_eq!(e, ContractError::Frozen {});
    let q = c.quote(BOB);
    assert_eq!(q.rillo_frozen, Some(true));
    assert!(!q.eligible);

    // Paying the defaulted loan unfreezes the record, and the shop says yes again.
    c.repay(BOB, loan, 10_000_000);
    assert!(!c.credit(BOB).frozen);
    c.checkout(BOB, 1_000_000).unwrap();
}

#[test]
fn a_repaid_default_still_needs_the_tier_back() {
    let mut c = Chain::new();
    c.promote(BOB);
    c.advance(61);
    let loan = c.default(BOB);
    c.repay(BOB, loan, 10_000_000);
    // A default resets the tier to 0.
    assert_eq!(
        c.checkout(BOB, 1_000_000).unwrap_err(),
        ContractError::TierTooLow { have: 0, need: 1 }
    );
}

#[test]
fn another_address_of_the_same_me_id_cannot_open_a_second_order() {
    let mut c = Chain::new();
    c.promote(ALICE);
    c.checkout(ALICE, 20_000_000).unwrap();
    assert_eq!(
        c.checkout(ALICE2, 1_000_000).unwrap_err(),
        ContractError::OrderOpen { id: 1 }
    );
    c.advance(TERM + 1);
    assert_eq!(
        c.checkout(ALICE2, 1_000_000).unwrap_err(),
        ContractError::OrderOverdue { id: 1 }
    );
    let q = c.quote(ALICE2);
    assert_eq!(q.open_order, Some(1));
    assert!(q.reason.unwrap().contains("overdue"));
}

#[test]
fn paying_back_frees_the_me_id_and_records_on_time_or_late() {
    let mut c = Chain::new();
    c.promote(ALICE);
    c.checkout(ALICE, 20_000_000).unwrap();

    assert_eq!(
        c.pay(ALICE, 1, 19_999_999).unwrap_err(),
        ContractError::WrongAmount {
            id: 1,
            owed: Uint128::new(20_000_000),
            sent: Uint128::new(19_999_999)
        }
    );
    // Anyone may pay, as on Rillo.
    let r = c.pay("friend", 1, 20_000_000).unwrap();
    assert_eq!(attr(&r, "on_time"), "true");
    assert!(c.order(1).paid_at.is_some());
    assert_eq!(
        c.pay(ALICE, 1, 20_000_000).unwrap_err(),
        ContractError::AlreadyPaid { id: 1 }
    );

    // The other address of the same ME ID can buy now; this one is paid late.
    c.checkout(ALICE2, 5_000_000).unwrap();
    c.advance(TERM + 1);
    let r = c.pay(ALICE2, 2, 5_000_000).unwrap();
    assert_eq!(attr(&r, "on_time"), "false");

    let list: OrdersResponse = c
        .app
        .wrap()
        .query_wasm_smart(
            &c.shop,
            &QueryMsg::OrdersByDid {
                did: "2612107060538".into(),
                start_after: None,
                limit: None,
            },
        )
        .unwrap();
    assert_eq!(
        list.orders.iter().map(|o| o.id).collect::<Vec<_>>(),
        vec![1, 2]
    );
    assert_eq!(list.orders[1].buyer, a(ALICE2));
}

#[test]
fn the_shop_only_reads_rillo() {
    let mut c = Chain::new();
    c.promote(ALICE);
    let before = c.credit(ALICE);
    let rillo_balance = c.balance(&c.rillo.clone());
    c.checkout(ALICE, 20_000_000).unwrap();
    c.pay(ALICE, 1, 20_000_000).unwrap();
    assert_eq!(c.credit(ALICE), before);
    assert_eq!(c.balance(&c.rillo.clone()), rillo_balance);
}

#[test]
fn an_empty_float_refuses_and_only_the_owner_withdraws() {
    let mut c = Chain::new();
    c.promote(ALICE);
    let e = c
        .app
        .execute_contract(
            a(ALICE),
            c.shop.clone(),
            &ExecuteMsg::Withdraw {
                amount: Uint128::new(1),
            },
            &[],
        )
        .unwrap_err();
    assert_eq!(
        e.downcast::<ContractError>().unwrap(),
        ContractError::Unauthorized {}
    );

    c.app
        .execute_contract(
            a(OWNER),
            c.shop.clone(),
            &ExecuteMsg::Withdraw {
                amount: Uint128::new(195_000_000),
            },
            &[],
        )
        .unwrap();
    c.withdrawn += 195_000_000;
    c.check_float();
    assert_eq!(
        c.checkout(ALICE, 6_000_000).unwrap_err(),
        ContractError::FloatTooLow {
            have: Uint128::new(5_000_000),
            need: Uint128::new(6_000_000)
        }
    );
    assert_eq!(c.quote(ALICE).max_amount, Uint128::new(5_000_000));
    c.checkout(ALICE, 5_000_000).unwrap();
    assert_eq!(c.quote(ALICE2).max_amount, Uint128::zero());
}

#[test]
fn bad_inputs_are_refused() {
    let mut c = Chain::new();
    c.promote(ALICE);
    assert_eq!(
        c.checkout(ALICE, 0).unwrap_err(),
        ContractError::ZeroAmount {}
    );
    for reference in [String::new(), "x".repeat(65)] {
        let e = c
            .app
            .execute_contract(
                a(ALICE),
                c.shop.clone(),
                &ExecuteMsg::Checkout {
                    reference,
                    amount: Uint128::new(1),
                },
                &[],
            )
            .unwrap_err();
        assert_eq!(
            e.downcast::<ContractError>().unwrap(),
            ContractError::BadReference {}
        );
    }
    // Checkout takes no money; Fund takes only the denom.
    let e = c
        .app
        .execute_contract(
            a(ALICE),
            c.shop.clone(),
            &ExecuteMsg::Checkout {
                reference: "x".into(),
                amount: Uint128::new(1),
            },
            &coins(1, DENOM),
        )
        .unwrap_err();
    assert!(matches!(
        e.downcast::<ContractError>().unwrap(),
        ContractError::Payment(_)
    ));
    assert!(c
        .app
        .execute_contract(a(ALICE), c.shop.clone(), &ExecuteMsg::Fund {}, &[])
        .is_err());
}

#[test]
fn instantiate_checks_the_rillo_contract_and_the_policy() {
    let mut c = Chain::new();
    let rillo = c.rillo.clone();
    let mut try_init = |edit: &dyn Fn(&mut InstantiateMsg)| {
        let mut m = shop_init(&rillo);
        edit(&mut m);
        c.app
            .instantiate_contract(c.shop_code, a(OWNER), &m, &[], "x", None)
            .map_err(|e| e.downcast::<ContractError>().unwrap().to_string())
    };
    let bad: [(InitEdit, &str); 7] = [
        (
            &|m| m.denom = "uusdt".into(),
            "denom must be the one Rillo lends",
        ),
        (&|m| m.rillo = SELLER.into(), "three different"),
        (&|m| m.rillo = "lender".into(), "does not answer"),
        (&|m| m.min_tier = 4, "one of Rillo's tiers"),
        (&|m| m.limit_share_bps = 0, "1 to 10000"),
        (&|m| m.term_secs = 0, "term_secs"),
        (&|m| m.max_order = Uint128::zero(), "max_order"),
    ];
    for (edit, want) in bad {
        let e = try_init(edit).unwrap_err();
        assert!(e.contains(want), "{e} should contain {want}");
    }
    assert!(try_init(&|m| m.min_tier = 3).is_ok());
}
