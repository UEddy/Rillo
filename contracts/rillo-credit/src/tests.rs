//! Lifecycle tests against a mock ME Hub that answers the whitelisted
//! Stargate queries the same way the real chain does (proto JSON).

use std::collections::{BTreeMap, HashMap, HashSet};

use cosmwasm_std::testing::{mock_env, mock_info, MockApi, MockQuerier, MockStorage};
use cosmwasm_std::{
    coins, from_json, Addr, BankMsg, Coin, ContractResult, CosmosMsg, Empty, Env, Order, OwnedDeps,
    Querier, QuerierResult, QueryRequest, Response, SystemError, SystemResult, Timestamp, Uint128,
};

use crate::contract::{execute, instantiate, query};
use crate::error::ContractError;
use crate::meid::{
    DID_NOT_FOUND, DID_QUERY_PATH, FIXED_DEPOSIT_QUERY_PATH, FIXED_DEPOSIT_SCT_QUERY_PATH,
};
use crate::msg::{
    AgentLinesResponse, ConfigUpdate, CreditResponse, ExecuteMsg, InstantiateMsg, LenderResponse,
    LoansResponse, PoolResponse, QueryMsg, TrancheKind,
};
use crate::pool::assets_for_shares;
use crate::score::{compute, credit_limit};
use crate::state::{
    Loan, LoanStatus, CONFIG, JUNIOR, LINES, LOANS, OFFERS, OFFERS_BY_AGENT, POOL, RECORDS, SENIOR,
    SHARES, TRANCHE_JUNIOR, TRANCHE_SENIOR, VAULTS,
};

pub(crate) const USDT: &str = "uusdt";
pub(crate) const DAY: u64 = 86_400;

// ---------------------------------------------------------------- mock ME Hub

#[derive(Default)]
pub(crate) struct MeHub {
    base: MockQuerier,
    /// address -> (did, status, kyc level name)
    pub(crate) dids: HashMap<String, (String, String, String)>,
    /// id -> proto JSON of FixedDeposit
    pub(crate) deposits: HashMap<u64, String>,
    /// address -> raw Did query answer, overriding `dids` (malformed-response tests)
    pub(crate) raw_did: HashMap<String, SystemResult<ContractResult<cosmwasm_std::Binary>>>,
    /// queried address -> the `info.address` the chain reports (after ME re-binds an
    /// ME ID, the old address still resolves, but names the new address)
    pub(crate) rebound: HashMap<String, String>,
    /// Answer like med v2.0.20 (ME Hub testnet since 2026-12, me-hub d5d0e10c): contracts may
    /// no longer call `/metaearth.wstaking.Query/FixedDeposit`; they call
    /// `/metaearth.wstaking.Query/FixedDepositForSctPrompt`, which answers only for deposits made
    /// with `MsgDoFixedDepositForSctPrompt` (ids in `sct_indexed`). Off: mainnet's 1e9eff8.
    pub(crate) v2_0_20: bool,
    pub(crate) sct_indexed: HashSet<u64>,
    /// main address -> the EVM sub-account ME lists for its ME ID (DidInfo.sub_account)
    pub(crate) subs: HashMap<String, String>,
}

pub(crate) fn read_varint(b: &[u8], i: &mut usize) -> u64 {
    let (mut v, mut shift) = (0u64, 0);
    loop {
        let byte = b[*i];
        *i += 1;
        v |= ((byte & 0x7f) as u64) << shift;
        if byte < 0x80 {
            return v;
        }
        shift += 7;
    }
}

/// Decode `string address = 1; uint64 id = 2;`
pub(crate) fn decode(b: &[u8]) -> (String, u64) {
    let (mut i, mut addr, mut id) = (0, String::new(), 0);
    while i < b.len() {
        let tag = read_varint(b, &mut i);
        match tag {
            0x0a => {
                let len = read_varint(b, &mut i) as usize;
                addr = String::from_utf8(b[i..i + len].to_vec()).unwrap();
                i += len;
            }
            0x10 => id = read_varint(b, &mut i),
            _ => panic!("unexpected tag"),
        }
    }
    (addr, id)
}

impl Querier for MeHub {
    fn raw_query(&self, bin: &[u8]) -> QuerierResult {
        let req: QueryRequest<Empty> = match from_json(bin) {
            Ok(r) => r,
            Err(e) => {
                return SystemResult::Err(SystemError::InvalidRequest {
                    error: e.to_string(),
                    request: bin.into(),
                })
            }
        };
        match req {
            QueryRequest::Stargate { path, data } if path == DID_QUERY_PATH => {
                let (addr, _) = decode(data.as_slice());
                if let Some(r) = self.raw_did.get(&addr) {
                    return r.clone();
                }
                let shown = self
                    .rebound
                    .get(&addr)
                    .cloned()
                    .unwrap_or_else(|| addr.clone());
                let sub = self.subs.get(&addr).cloned().unwrap_or_default();
                match self.dids.get(&addr) {
                    Some((did, status, lvl)) => SystemResult::Ok(ContractResult::Ok(
                        format!(
                            r#"{{"info":{{"did":"{did}","address":"{shown}","pubkey":"","status":"{status}","regionId":"","kycLevel":"{lvl}","sub_account":"{sub}"}}}}"#
                        )
                        .into_bytes()
                        .into(),
                    )),
                    // the real chain fails with x/did's ErrDidNotFound, which wasmd 0.43 hands a
                    // contract as its codespace and code only
                    None => SystemResult::Ok(ContractResult::Err(DID_NOT_FOUND.into())),
                }
            }
            QueryRequest::Stargate { path, data }
                if path == FIXED_DEPOSIT_SCT_QUERY_PATH && self.v2_0_20 =>
            {
                let (_, id) = decode(data.as_slice());
                match self.deposits.get(&id) {
                    Some(j) if self.sct_indexed.contains(&id) => {
                        SystemResult::Ok(ContractResult::Ok(j.clone().into_bytes().into()))
                    }
                    // x/wstaking/keeper/query_fixed_deposit.go FixedDepositForSctPrompt
                    _ => SystemResult::Ok(ContractResult::Err(
                        "can not found doFixedDeposit for sct prompt".into(),
                    )),
                }
            }
            QueryRequest::Stargate { path, data }
                if path == FIXED_DEPOSIT_QUERY_PATH && !self.v2_0_20 =>
            {
                let (_, id) = decode(data.as_slice());
                match self.deposits.get(&id) {
                    Some(j) => SystemResult::Ok(ContractResult::Ok(j.clone().into_bytes().into())),
                    None => SystemResult::Ok(ContractResult::Err("no fixed deposit".into())),
                }
            }
            QueryRequest::Stargate { path, .. } => {
                SystemResult::Err(SystemError::UnsupportedRequest { kind: path })
            }
            _ => self.base.raw_query(bin),
        }
    }
}

pub(crate) type Deps = OwnedDeps<MockStorage, MockApi, MeHub>;

/// The test chain: the contract, a mock ME Hub, and a simulated bank that follows
/// every coin in and out, so the accounting can be checked against real money.
pub(crate) struct T {
    pub(crate) deps: Deps,
    pub(crate) env: Env,
    pub(crate) denom: String,
    /// The contract's bank balance in the pool denom, as the chain would hold it.
    pub(crate) balance: u128,
    /// Coins of other denoms the contract holds (only donations may put any here).
    pub(crate) other: BTreeMap<String, u128>,
    /// Sent straight to the contract with a bank transfer, never through execute.
    pub(crate) donated: u128,
    /// Per lender: total deposited and total withdrawn, in the pool denom.
    pub(crate) deposited: BTreeMap<String, u128>,
    pub(crate) withdrawn: BTreeMap<String, u128>,
    /// Protocol fees paid out to the treasury so far.
    pub(crate) claimed: u128,
    /// Set false to run a step without the invariant check (never in a test's end state).
    pub(crate) checks: bool,
    /// After a successful OpenAgentLine offer, the named agent accepts it at once (as in
    /// the demo), and an error from that accept is returned. The accept-step tests and
    /// the property tests turn this off and drive every step themselves.
    pub(crate) auto_accept: bool,
}

pub(crate) fn lvl(n: u8) -> String {
    [
        "KYC_LEVEL_NONE",
        "KYC_LEVEL_ONE",
        "KYC_LEVEL_TWO",
        "KYC_LEVEL_THREE",
        "KYC_LEVEL_FOUR",
        "KYC_LEVEL_FIVE",
    ][n as usize]
        .into()
}

pub(crate) fn ladder() -> Vec<Uint128> {
    // 5, 20, 50, 150 USDT (6 decimals)
    vec![5_000_000u128, 20_000_000, 50_000_000, 150_000_000]
        .into_iter()
        .map(Uint128::new)
        .collect()
}

pub(crate) fn init_msg() -> InstantiateMsg {
    InstantiateMsg {
        admin: Some("admin".into()),
        denom: USDT.into(),
        underwriter: "underwriter".into(),
        treasury: "treasury".into(),
        min_kyc_level: 2,
        loan_term_secs: 14 * DAY,
        grace_secs: 7 * DAY,
        autorepay_window_secs: 2 * DAY,
        fee_bps: 100,
        protocol_fee_bps: 1_000,
        junior_weight_bps: 30_000,
        min_junior_ratio_bps: 1_000,
        limit_ladder: ladder(),
        min_utilization_bps: 5_000,
        min_promotion_age_secs: 7 * DAY,
        promotion_cooldown_secs: 7 * DAY,
        max_active_loans: 2,
        max_agent_lines: 3,
        line_offer_secs: 7 * DAY,
        commitment_denom: "umec".into(),
        commitment_min_amount: Uint128::new(1_000_000),
    }
}

impl T {
    pub(crate) fn new() -> Self {
        Self::with_config(init_msg())
    }

    pub(crate) fn with_config(msg: InstantiateMsg) -> Self {
        let denom = msg.denom.clone();
        let mut deps = OwnedDeps {
            storage: MockStorage::default(),
            api: MockApi::default(),
            querier: MeHub::default(),
            custom_query_type: std::marker::PhantomData,
        };
        let mut env = mock_env();
        env.block.time = Timestamp::from_seconds(1_800_000_000);
        instantiate(deps.as_mut(), env.clone(), mock_info("deployer", &[]), msg).unwrap();
        let mut t = T {
            deps,
            env,
            denom,
            balance: 0,
            other: BTreeMap::new(),
            donated: 0,
            deposited: BTreeMap::new(),
            withdrawn: BTreeMap::new(),
            claimed: 0,
            checks: true,
            auto_accept: true,
        };
        t.human("alice", "did:me:alice", 2);
        t.human("bob", "did:me:bob", 3);
        t.human("carol", "did:me:carol", 1);
        t
    }

    pub(crate) fn human(&mut self, addr: &str, did: &str, level: u8) {
        self.deps.querier.dids.insert(
            addr.into(),
            (did.into(), "DID_STATUS_ACTIVE".into(), lvl(level)),
        );
    }

    pub(crate) fn deactivate(&mut self, addr: &str) {
        self.deps.querier.dids.get_mut(addr).unwrap().1 = "DID_STATUS_INACTIVE".into();
    }

    pub(crate) fn advance(&mut self, secs: u64) {
        self.env.block.time = self.env.block.time.plus_seconds(secs);
    }

    pub(crate) fn exec(
        &mut self,
        sender: &str,
        funds: u128,
        msg: ExecuteMsg,
    ) -> Result<Response, ContractError> {
        let f = if funds > 0 {
            coins(funds, &self.denom)
        } else {
            vec![]
        };
        self.exec_coins(sender, f, msg)
    }

    /// Execute with any funds. On success the bank follows: funds in, BankMsg::Send out.
    /// On failure nothing moves (the chain reverts the whole tx).
    pub(crate) fn exec_coins(
        &mut self,
        sender: &str,
        funds: Vec<Coin>,
        msg: ExecuteMsg,
    ) -> Result<Response, ContractError> {
        let offer = match &msg {
            ExecuteMsg::OpenAgentLine { agent, .. } if self.auto_accept => Some(agent.clone()),
            _ => None,
        };
        let r = self.exec_raw(sender, funds, msg)?;
        if let Some(agent) = offer {
            let did = attr(&r, "did");
            self.exec_raw(&agent, vec![], ExecuteMsg::AcceptAgentLine { did })?;
        }
        Ok(r)
    }

    /// Execute exactly one message (no auto-accept).
    pub(crate) fn exec_raw(
        &mut self,
        sender: &str,
        funds: Vec<Coin>,
        msg: ExecuteMsg,
    ) -> Result<Response, ContractError> {
        let r = execute(
            self.deps.as_mut(),
            self.env.clone(),
            mock_info(sender, &funds),
            msg,
        );
        if let Ok(resp) = &r {
            for c in &funds {
                if c.denom == self.denom {
                    self.balance += c.amount.u128();
                } else {
                    *self.other.entry(c.denom.clone()).or_default() += c.amount.u128();
                }
            }
            assert!(
                resp.messages
                    .iter()
                    .all(|m| matches!(m.msg, CosmosMsg::Bank(BankMsg::Send { .. }))),
                "only bank sends"
            );
            for (to, amt) in sent(resp) {
                assert!(
                    self.balance >= amt,
                    "the contract would send {amt} with only {} on hand",
                    self.balance
                );
                self.balance -= amt;
                let action = resp
                    .attributes
                    .iter()
                    .find(|a| a.key == "action")
                    .map(|a| a.value.as_str());
                match action {
                    Some("rillo/withdraw") => *self.withdrawn.entry(to.clone()).or_default() += amt,
                    Some("rillo/claim_protocol_fees") => self.claimed += amt,
                    _ => {}
                }
            }
            if resp
                .attributes
                .iter()
                .any(|a| a.key == "action" && a.value == "rillo/deposit")
            {
                *self.deposited.entry(sender.to_string()).or_default() +=
                    funds.iter().map(|c| c.amount.u128()).sum::<u128>();
            }
        }
        if self.checks {
            self.check_invariant();
        }
        if let Ok(resp) = &r {
            // wasmd v0.43 rejects the whole tx on an empty attribute key or
            // value (x/wasm/keeper/events.go:52-60); the mock would not.
            for a in &resp.attributes {
                assert!(
                    !a.key.trim().is_empty() && !a.value.trim().is_empty(),
                    "empty attribute {a:?}"
                );
            }
        }
        r
    }

    /// A plain bank transfer to the contract: no execute, no accounting.
    pub(crate) fn donate(&mut self, amount: u128) {
        self.balance += amount;
        self.donated += amount;
    }

    pub(crate) fn q<R: serde::de::DeserializeOwned>(&self, msg: QueryMsg) -> R {
        from_json(query(self.deps.as_ref(), self.env.clone(), msg).unwrap()).unwrap()
    }

    pub(crate) fn pool(&self) -> PoolResponse {
        self.q(QueryMsg::Pool {})
    }

    pub(crate) fn credit(&self, did: &str) -> CreditResponse {
        self.q(QueryMsg::Credit { did: did.into() })
    }

    pub(crate) fn loan(&self, id: u64) -> Loan {
        self.q(QueryMsg::Loan { id })
    }

    /// Every invariant, checked against storage and the simulated bank after every message.
    pub(crate) fn check_invariant(&self) {
        let st = &self.deps.storage;
        let cfg = CONFIG.load(st).unwrap();
        let pool = POOL.load(st).unwrap();
        let senior = SENIOR.load(st).unwrap();
        let junior = JUNIOR.load(st).unwrap();
        // I1. Real money: the contract holds exactly what it owes, plus donations.
        assert_eq!(
            self.balance,
            pool.idle.u128() + pool.vaults.u128() + pool.protocol_fees.u128() + self.donated,
            "bank balance != idle + vaults + protocol fees + donations: {pool:?}"
        );
        assert!(
            self.other.values().all(|v| *v == 0),
            "the contract accepted a foreign denom: {:?}",
            self.other
        );
        // I2. Lender money: both layers together are exactly idle cash plus principal out.
        assert_eq!(
            senior.total_assets + junior.total_assets,
            pool.idle + pool.lent,
            "pool invariant broken: {pool:?}"
        );
        // I3. Shares: each layer's total is the sum of every holder's shares.
        for (key, t) in [(TRANCHE_SENIOR, &senior), (TRANCHE_JUNIOR, &junior)] {
            let sum: u128 = SHARES
                .range(st, None, None, Order::Ascending)
                .map(|r| r.unwrap())
                .filter(|((k, _), _)| *k == key)
                .map(|(_, v)| v.u128())
                .sum();
            assert_eq!(
                sum,
                t.total_shares.u128(),
                "tranche {key} shares don't add up"
            );
        }
        // I4. Vaults: the pool's vault total is the sum of every ME ID's vault.
        let vsum: u128 = VAULTS
            .range(st, None, None, Order::Ascending)
            .map(|r| r.unwrap().1.u128())
            .sum();
        assert_eq!(vsum, pool.vaults.u128(), "vault total drifted");
        // I5-I6. Debt: lent is the principal still out on active loans; each record's
        // outstanding is exactly what its active and defaulted loans still owe.
        let loans: Vec<Loan> = LOANS
            .range(st, None, None, Order::Ascending)
            .map(|r| r.unwrap().1)
            .collect();
        let lent: u128 = loans
            .iter()
            .filter(|l| l.status == LoanStatus::Active)
            .map(|l| l.principal_outstanding().u128())
            .sum();
        assert_eq!(
            lent,
            pool.lent.u128(),
            "pool.lent != active principal outstanding"
        );
        let defaulted_principal: u128 = loans
            .iter()
            .filter(|l| l.status == LoanStatus::Defaulted)
            .map(|l| l.principal_outstanding().u128())
            .sum();
        assert!(
            senior.unrecovered_loss.u128() + junior.unrecovered_loss.u128() <= defaulted_principal,
            "more loss on the books than defaulted principal still owed"
        );
        for r in RECORDS.range(st, None, None, Order::Ascending) {
            let (did, rec) = r.unwrap();
            let mine = loans.iter().filter(|l| l.did == did);
            let owed: u128 = mine
                .clone()
                .filter(|l| matches!(l.status, LoanStatus::Active | LoanStatus::Defaulted))
                .map(|l| l.owed().u128())
                .sum();
            assert_eq!(
                rec.outstanding.u128(),
                owed,
                "{did}: outstanding != what its loans owe"
            );
            assert_eq!(
                rec.active_loans as usize,
                mine.clone()
                    .filter(|l| l.status == LoanStatus::Active)
                    .count(),
                "{did}: active count"
            );
            assert_eq!(
                rec.unresolved_defaults as usize,
                mine.clone()
                    .filter(|l| l.status == LoanStatus::Defaulted)
                    .count(),
                "{did}: unresolved defaults"
            );
            // I7. Score range, ladder ceiling, freeze.
            let sc = compute(&rec).score;
            assert!((300..=850).contains(&sc), "{did}: score {sc}");
            let top = cfg.limit_ladder[(rec.tier as usize).min(cfg.limit_ladder.len() - 1)];
            let lim = credit_limit(&cfg, &rec);
            assert!(lim <= top, "{did}: limit above its tier");
            if rec.unresolved_defaults > 0 {
                assert!(lim.is_zero(), "{did}: frozen yet has a limit");
                assert_eq!(rec.tier, 0, "{did}: frozen above tier 0");
            }
            assert!((rec.tier as usize) < cfg.limit_ladder.len().max(rec.tier as usize + 1));
        }
        // I8. Agent lines: outstanding is the principal still owed on that agent's loans.
        for r in LINES.range(st, None, None, Order::Ascending) {
            let (agent, line) = r.unwrap();
            let out: u128 = loans
                .iter()
                .filter(|l| l.agent.as_ref() == Some(&agent) && l.did == line.did)
                .filter(|l| matches!(l.status, LoanStatus::Active | LoanStatus::Defaulted))
                .map(|l| l.principal_outstanding().u128())
                .sum();
            assert_eq!(
                line.outstanding.u128(),
                out,
                "line {agent}: outstanding drifted"
            );
        }
        // I11. Offers: both indexes agree, keys match the offer, and no ME ID holds more
        // live lines than the cap.
        let offers: Vec<((String, Addr), crate::state::LineOffer)> = OFFERS
            .range(st, None, None, Order::Ascending)
            .map(|r| r.unwrap())
            .collect();
        let by_agent: Vec<(Addr, String)> = OFFERS_BY_AGENT
            .keys(st, None, None, Order::Ascending)
            .map(|r| r.unwrap())
            .collect();
        assert_eq!(offers.len(), by_agent.len(), "offer indexes disagree");
        for ((did, agent), o) in &offers {
            assert_eq!(
                (&o.did, &o.agent),
                (did, agent),
                "offer stored under the wrong key"
            );
            assert!(
                by_agent.contains(&(agent.clone(), did.clone())),
                "offer missing from the agent index"
            );
        }
        let mut live: std::collections::BTreeMap<String, u32> = Default::default();
        for r in LINES.range(st, None, None, Order::Ascending) {
            let (_, l) = r.unwrap();
            if !l.revoked {
                *live.entry(l.did).or_default() += 1;
            }
        }
        assert!(
            live.values().all(|n| *n <= cfg.max_agent_lines),
            "an ME ID has more live lines than the cap"
        );
        // I9. No value from nowhere: what lenders took out plus what they still hold
        // never exceeds what they put in plus the fees lenders earned.
        let fees_paid: u128 = loans
            .iter()
            .map(|l| l.repaid.saturating_sub(l.principal).u128())
            .sum();
        let lender_fees = fees_paid.saturating_sub(pool.protocol_fees.u128() + self.claimed);
        let out: u128 = self.withdrawn.values().sum();
        let inn: u128 = self.deposited.values().sum();
        assert!(
            out + senior.total_assets.u128() + junior.total_assets.u128() <= inn + lender_fees,
            "lenders hold or took more than deposits plus fees: out {out} + assets vs in {inn} + fees {lender_fees}"
        );
        // I10. Each holder's claim is never worth more than the whole layer.
        for ((key, _), sh) in SHARES
            .range(st, None, None, Order::Ascending)
            .map(|r| r.unwrap())
        {
            let t = if key == TRANCHE_SENIOR {
                &senior
            } else {
                &junior
            };
            assert!(assets_for_shares(t, sh) <= t.total_assets + Uint128::one());
        }
    }

    pub(crate) fn fund_pool(&mut self, senior: u128, junior: u128) {
        self.exec(
            "lender_s",
            senior,
            ExecuteMsg::Deposit {
                tranche: TrancheKind::Senior,
            },
        )
        .unwrap();
        self.exec(
            "lender_j",
            junior,
            ExecuteMsg::Deposit {
                tranche: TrancheKind::FirstLoss,
            },
        )
        .unwrap();
    }

    pub(crate) fn borrow(&mut self, who: &str, amount: u128) -> Result<u64, ContractError> {
        let r = self.exec(
            who,
            0,
            ExecuteMsg::Borrow {
                amount: Uint128::new(amount),
            },
        )?;
        Ok(attr(&r, "loan_id").parse().unwrap())
    }

    pub(crate) fn repay_all(&mut self, payer: &str, id: u64) -> Response {
        let owed = self.loan(id).owed().u128();
        self.exec(payer, owed, ExecuteMsg::Repay { loan_id: id })
            .unwrap()
    }
}

pub(crate) fn attr(r: &Response, key: &str) -> String {
    r.attributes
        .iter()
        .find(|a| a.key == key)
        .unwrap_or_else(|| panic!("no attr {key}"))
        .value
        .clone()
}

pub(crate) fn sent(r: &Response) -> Vec<(String, u128)> {
    r.messages
        .iter()
        .filter_map(|m| match &m.msg {
            CosmosMsg::Bank(BankMsg::Send { to_address, amount }) => {
                Some((to_address.clone(), amount[0].amount.u128()))
            }
            _ => None,
        })
        .collect()
}

// ---------------------------------------------------------------- tests

#[test]
fn rejects_unsafe_configs() {
    let mut deps = OwnedDeps {
        storage: MockStorage::default(),
        api: MockApi::default(),
        querier: MeHub::default(),
        custom_query_type: std::marker::PhantomData,
    };
    let bad = |f: &dyn Fn(&mut InstantiateMsg)| {
        let mut m = init_msg();
        f(&mut m);
        m
    };
    let cases: Vec<InstantiateMsg> = vec![
        bad(&|m| m.min_kyc_level = 0),
        bad(&|m| m.fee_bps = 0),
        bad(&|m| m.fee_bps = 6_000),
        bad(&|m| m.junior_weight_bps = 5_000),
        bad(&|m| m.limit_ladder = vec![]),
        bad(&|m| m.limit_ladder = vec![Uint128::new(10), Uint128::new(10)]),
        bad(&|m| m.limit_ladder = vec![Uint128::zero(), Uint128::new(10)]),
        bad(&|m| m.loan_term_secs = 0),
        bad(&|m| m.min_promotion_age_secs = 0),
        bad(&|m| m.min_promotion_age_secs = m.loan_term_secs + 1),
        bad(&|m| m.promotion_cooldown_secs = 0),
        bad(&|m| m.promotion_cooldown_secs = 365 * DAY + 1),
    ];
    for m in cases {
        let e = instantiate(deps.as_mut(), mock_env(), mock_info("x", &[]), m).unwrap_err();
        assert!(matches!(e, ContractError::InvalidConfig { .. }));
    }
}

#[test]
fn only_verified_humans_can_borrow() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    assert_eq!(
        t.borrow("nobody", 1_000_000).unwrap_err(),
        ContractError::NoMeId {}
    );
    assert_eq!(
        t.borrow("carol", 1_000_000).unwrap_err(),
        ContractError::KycTooLow { have: 1, need: 2 }
    );
    t.deactivate("alice");
    assert_eq!(
        t.borrow("alice", 1_000_000).unwrap_err(),
        ContractError::MeIdInactive {}
    );
}

#[test]
fn no_loans_without_first_loss_capital() {
    let mut t = T::new();
    t.exec(
        "lender_s",
        1_000_000_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::Senior,
        },
    )
    .unwrap();
    assert_eq!(
        t.borrow("alice", 1_000_000).unwrap_err(),
        ContractError::JuniorTooThin {}
    );
    assert!(!t.pool().new_loans_open);
    t.exec(
        "lender_j",
        50_000_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::FirstLoss,
        },
    )
    .unwrap();
    // 50 / 1050 < 10%
    assert_eq!(
        t.borrow("alice", 1_000_000).unwrap_err(),
        ContractError::JuniorTooThin {}
    );
    t.exec(
        "lender_j",
        70_000_000,
        ExecuteMsg::Deposit {
            tranche: TrancheKind::FirstLoss,
        },
    )
    .unwrap();
    assert!(t.borrow("alice", 1_000_000).is_ok());
}

#[test]
fn full_happy_path_builds_credit() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);

    let c = t.credit("did:me:alice");
    assert_eq!(c.limit, Uint128::new(5_000_000));
    assert_eq!(c.score.score, 500);

    // limit covers principal + 1% fee: 4.96 + 0.0496 > 5
    let over = t.borrow("alice", 4_960_000).unwrap_err();
    assert!(matches!(over, ContractError::OverLimit { .. }));
    let id = t.borrow("alice", 4_800_000).unwrap();
    let l = t.loan(id);
    assert_eq!(l.fee, Uint128::new(48_000));
    assert_eq!(l.owner, Addr::unchecked("alice"));
    assert_eq!(t.pool().pool.lent, Uint128::new(4_800_000));

    // outstanding 10 days: past the 7-day minimum age, no promotion yet
    t.advance(10 * DAY);
    let r = t.repay_all("alice", id);
    assert_eq!(attr(&r, "on_time"), "true");
    assert_eq!(attr(&r, "promotion"), "promoted");
    assert_eq!(attr(&r, "tier"), "1");
    assert_eq!(attr(&r, "score"), "525");

    let c = t.credit("did:me:alice");
    assert_eq!(c.limit, Uint128::new(20_000_000));
    assert_eq!(c.record.repaid_on_time, 1);
    assert_eq!(c.record.outstanding, Uint128::zero());
    assert_eq!(c.next_tier_limit, Some(Uint128::new(50_000_000)));
    assert_eq!(
        c.next_promotion_after,
        Some(t.env.block.time.plus_seconds(7 * DAY))
    );

    // fee 48_000: 4_800 protocol, rest split senior 9000 : junior 3000 by weight
    let p = t.pool();
    assert_eq!(p.pool.protocol_fees, Uint128::new(4_800));
    assert_eq!(p.pool.lent, Uint128::zero());
    let earned_s = p.senior.total_assets.u128() - 900_000_000;
    let earned_j = p.first_loss.total_assets.u128() - 100_000_000;
    assert_eq!((earned_s, earned_j), (32_400, 10_800));
    assert!(
        earned_j * 9 > earned_s,
        "first-loss must earn more per dollar"
    );

    let r = t
        .exec("anyone", 0, ExecuteMsg::ClaimProtocolFees {})
        .unwrap();
    assert_eq!(sent(&r), vec![("treasury".to_string(), 4_800)]);

    // lenders exit with their yield, once their deposit's lock (one loan term) is over
    t.advance(14 * DAY);
    let lj: LenderResponse = t.q(QueryMsg::Lender {
        address: "lender_j".into(),
    });
    let r = t
        .exec(
            "lender_j",
            0,
            ExecuteMsg::Withdraw {
                tranche: TrancheKind::FirstLoss,
                shares: lj.first_loss_shares,
            },
        )
        .unwrap();
    assert!(sent(&r)[0].1 > 100_000_000);
}

#[test]
fn dust_loans_do_not_climb_the_ladder() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    for _ in 0..3 {
        let id = t.borrow("alice", 100_000).unwrap();
        t.repay_all("alice", id);
    }
    let c = t.credit("did:me:alice");
    // 2% of the limit: on time, but too small to count for the score or the tier
    assert_eq!(
        c.record.repaid_on_time, 0,
        "dust loans don't farm the score"
    );
    assert_eq!(c.score.score, 500);
    assert_eq!(c.record.tier, 0, "tiny loans must not unlock bigger limits");
}

#[test]
fn late_repayment_costs_a_tier_and_score() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 4_000_000).unwrap();
    t.advance(7 * DAY);
    t.repay_all("alice", id);
    assert_eq!(t.credit("did:me:alice").record.tier, 1);

    let id = t.borrow("alice", 15_000_000).unwrap();
    t.advance(15 * DAY);
    let r = t.repay_all("alice", id);
    assert_eq!(attr(&r, "on_time"), "false");
    let c = t.credit("did:me:alice");
    assert_eq!(c.record.repaid_late, 1);
    assert_eq!(c.record.tier, 0);
    assert_eq!(c.score.score, 500 + 25 - 30);
}

#[test]
fn default_hits_first_loss_freezes_the_me_id_and_survives_a_new_wallet() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 4_000_000).unwrap();
    // partial repayment of 1 USDT goes to principal first
    t.exec("alice", 1_000_000, ExecuteMsg::Repay { loan_id: id })
        .unwrap();

    t.advance(14 * DAY);
    assert_eq!(
        t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
            .unwrap_err(),
        ContractError::NotDefaultable {}
    );
    t.advance(7 * DAY + 1);
    let r = t
        .exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    assert_eq!(attr(&r, "loss"), "3000000");
    assert_eq!(attr(&r, "first_loss_absorbed"), "3000000");
    assert_eq!(attr(&r, "senior_absorbed"), "0");

    let p = t.pool();
    assert_eq!(
        p.senior.total_assets,
        Uint128::new(900_000_000),
        "senior untouched"
    );
    assert_eq!(p.first_loss.total_assets, Uint128::new(97_000_000));

    let c = t.credit("did:me:alice");
    assert!(c.frozen);
    assert_eq!(c.limit, Uint128::zero());
    assert_eq!(c.score.score, 300, "floored at the minimum");
    assert_eq!(
        t.borrow("alice", 1_000_000).unwrap_err(),
        ContractError::Frozen {}
    );

    // ME moves the same ME ID to a new wallet: the record follows the human
    t.human("alice_new_wallet", "did:me:alice", 2);
    assert_eq!(
        t.borrow("alice_new_wallet", 1_000_000).unwrap_err(),
        ContractError::Frozen {}
    );

    // recovery: repay everything late, refills losses, unfreezes, strike stays
    t.repay_all("alice_new_wallet", id);
    assert_eq!(t.loan(id).status, LoanStatus::Recovered);
    let c = t.credit("did:me:alice");
    assert!(!c.frozen);
    assert_eq!(c.record.defaults, 1, "the strike is permanent");
    assert_eq!(c.score.score, 500 - 150);
    let p = t.pool();
    assert!(p.first_loss.total_assets >= Uint128::new(100_000_000));
    assert_eq!(p.first_loss.unrecovered_loss, Uint128::zero());
}

#[test]
fn big_default_reaches_senior_and_recovery_refills_senior_first() {
    let mut t = T::new();
    // thin but valid first-loss: 10%
    t.fund_pool(27_000_000, 3_000_000);
    t.exec(
        "admin",
        0,
        ExecuteMsg::SetCap {
            did: "did:me:bob".into(),
            cap: None,
            reason: "test".into(),
        },
    )
    .unwrap();
    // bob reaches tier 2 (50 USDT limit) via the underwriter-free path: two good
    // loans, each outstanding 7 days and promoted 7 days apart
    let id = t.borrow("bob", 4_000_000).unwrap();
    t.advance(7 * DAY);
    t.repay_all("bob", id);
    let id = t.borrow("bob", 15_000_000).unwrap();
    t.advance(7 * DAY);
    t.repay_all("bob", id);
    assert_eq!(t.credit("did:me:bob").record.tier, 2);

    let id = t.borrow("bob", 10_000_000).unwrap();
    t.advance(22 * DAY);
    let r = t
        .exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    let jl: u128 = attr(&r, "first_loss_absorbed").parse().unwrap();
    let sl: u128 = attr(&r, "senior_absorbed").parse().unwrap();
    assert_eq!(jl + sl, 10_000_000);
    assert!(sl > 0);
    let p = t.pool();
    assert_eq!(p.first_loss.total_assets, Uint128::zero());
    assert_eq!(p.senior.unrecovered_loss, Uint128::new(sl));
    // first-loss is gone: no new loans
    assert!(!p.new_loans_open);

    // half the principal comes back: all of it refills senior first
    t.exec("bob", 5_000_000, ExecuteMsg::Repay { loan_id: id })
        .unwrap();
    let p = t.pool();
    assert_eq!(
        p.senior.unrecovered_loss,
        Uint128::new(sl.saturating_sub(5_000_000))
    );
}

#[test]
fn agent_lines_put_the_owner_on_the_hook() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    assert_eq!(
        t.exec(
            "alice",
            0,
            ExecuteMsg::OpenAgentLine {
                agent: "alice".into(),
                cap: Uint128::new(1),
                expires_at: None
            }
        )
        .unwrap_err(),
        ContractError::SelfAgent {}
    );
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "agent1".into(),
            cap: Uint128::new(2_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    // an agent can serve only one human
    assert_eq!(
        t.exec(
            "bob",
            0,
            ExecuteMsg::OpenAgentLine {
                agent: "agent1".into(),
                cap: Uint128::new(1),
                expires_at: None
            }
        )
        .unwrap_err(),
        ContractError::LineExists {}
    );
    // a random address cannot borrow on a line it doesn't have
    assert_eq!(
        t.exec(
            "agent2",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(1)
            }
        )
        .unwrap_err(),
        ContractError::LineNotFound {}
    );

    let r = t
        .exec(
            "agent1",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(1_500_000),
            },
        )
        .unwrap();
    assert_eq!(sent(&r), vec![("agent1".to_string(), 1_500_000)]);
    let id: u64 = attr(&r, "loan_id").parse().unwrap();
    let l = t.loan(id);
    assert_eq!(l.did, "did:me:alice");
    assert_eq!(l.agent, Some(Addr::unchecked("agent1")));
    // line cap
    assert!(matches!(
        t.exec(
            "agent1",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(600_000)
            }
        )
        .unwrap_err(),
        ContractError::OverLimit { .. }
    ));
    // agent debt uses the owner's limit
    assert_eq!(
        t.credit("did:me:alice").record.outstanding,
        Uint128::new(1_515_000)
    );

    // only the owner can change or revoke
    assert_eq!(
        t.exec(
            "bob",
            0,
            ExecuteMsg::RevokeAgentLine {
                agent: "agent1".into()
            }
        )
        .unwrap_err(),
        ContractError::Unauthorized {}
    );

    // owner's ME ID deactivated: agent is cut off immediately
    t.deactivate("alice");
    assert_eq!(
        t.exec(
            "agent1",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(100)
            }
        )
        .unwrap_err(),
        ContractError::MeIdInactive {}
    );
    t.human("alice", "did:me:alice", 2);

    // the agent repays its own loan, line frees up
    t.repay_all("agent1", id);
    let lines: AgentLinesResponse = t.q(QueryMsg::AgentLinesByDid {
        did: "did:me:alice".into(),
    });
    assert_eq!(lines.lines[0].outstanding, Uint128::zero());

    t.exec(
        "alice",
        0,
        ExecuteMsg::RevokeAgentLine {
            agent: "agent1".into(),
        },
    )
    .unwrap();
    assert_eq!(
        t.exec(
            "agent1",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(100)
            }
        )
        .unwrap_err(),
        ContractError::LineInactive {}
    );
}

#[test]
fn agent_default_freezes_its_owner() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "agent1".into(),
            cap: Uint128::new(3_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    let r = t
        .exec(
            "agent1",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(3_000_000),
            },
        )
        .unwrap();
    let id: u64 = attr(&r, "loan_id").parse().unwrap();
    t.advance(22 * DAY);
    t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: id })
        .unwrap();
    assert_eq!(
        t.borrow("alice", 100_000).unwrap_err(),
        ContractError::Frozen {}
    );
    // and the owner can't hand the agent a fresh line elsewhere to escape
    assert_eq!(
        t.exec(
            "agent1",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(1)
            }
        )
        .unwrap_err(),
        ContractError::OverLimit {
            requested: Uint128::new(1),
            available: Uint128::zero()
        }
    );
}

#[test]
fn expired_lines_stop_working() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let exp = t.env.block.time.plus_seconds(DAY);
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "agent1".into(),
            cap: Uint128::new(1_000_000),
            expires_at: Some(exp),
        },
    )
    .unwrap();
    t.advance(DAY);
    assert_eq!(
        t.exec(
            "agent1",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(1)
            }
        )
        .unwrap_err(),
        ContractError::LineInactive {}
    );
}

#[test]
fn vault_only_repays_its_owners_loans() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 4_000_000).unwrap();
    t.exec("alice", 10_000_000, ExecuteMsg::FundVault {})
        .unwrap();
    assert_eq!(
        t.q::<Uint128>(QueryMsg::Vault {
            did: "did:me:alice".into()
        }),
        Uint128::new(10_000_000)
    );

    // too early
    assert_eq!(
        t.exec("repay_agent", 0, ExecuteMsg::AutoRepay { loan_id: id })
            .unwrap_err(),
        ContractError::OutsideRepayWindow {}
    );
    t.advance(12 * DAY);
    let r = t
        .exec("repay_agent", 0, ExecuteMsg::AutoRepay { loan_id: id })
        .unwrap();
    assert!(r.messages.is_empty(), "auto-repay never sends money out");
    assert_eq!(attr(&r, "closed"), "true");
    assert_eq!(attr(&r, "on_time"), "true");
    assert_eq!(
        t.q::<Uint128>(QueryMsg::Vault {
            did: "did:me:alice".into()
        }),
        Uint128::new(5_960_000)
    );

    // bob cannot drain alice's vault, and bob's own vault is empty
    assert_eq!(
        t.exec(
            "bob",
            0,
            ExecuteMsg::WithdrawVault {
                amount: Uint128::new(1)
            }
        )
        .unwrap_err(),
        ContractError::VaultEmpty {}
    );
    let r = t
        .exec(
            "alice",
            0,
            ExecuteMsg::WithdrawVault {
                amount: Uint128::new(5_960_000),
            },
        )
        .unwrap();
    assert_eq!(sent(&r), vec![("alice".to_string(), 5_960_000)]);
}

#[test]
fn underwriter_can_only_tighten() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    assert_eq!(
        t.exec(
            "mallory",
            0,
            ExecuteMsg::SetCap {
                did: "did:me:alice".into(),
                cap: Some(Uint128::new(1)),
                reason: "x".into()
            }
        )
        .unwrap_err(),
        ContractError::Unauthorized {}
    );
    // trying to raise above the ladder has no effect
    let r = t
        .exec(
            "underwriter",
            0,
            ExecuteMsg::SetCap {
                did: "did:me:alice".into(),
                cap: Some(Uint128::new(1_000_000_000)),
                reason: "agent says yes".into(),
            },
        )
        .unwrap();
    assert_eq!(attr(&r, "effective_limit"), "5000000");
    // lowering works and is recorded with the agent's reason
    let r = t
        .exec(
            "underwriter",
            0,
            ExecuteMsg::SetCap {
                did: "did:me:alice".into(),
                cap: Some(Uint128::new(2_000_000)),
                reason: "spending spike".into(),
            },
        )
        .unwrap();
    assert_eq!(attr(&r, "reason"), "spending spike");
    assert_eq!(t.credit("did:me:alice").limit, Uint128::new(2_000_000));
    assert!(matches!(
        t.borrow("alice", 2_000_000).unwrap_err(),
        ContractError::OverLimit { .. }
    ));
}

/// med v2.0.20 (testnet): only deposits made with MsgDoFixedDepositForSctPrompt can be read by a
/// contract, through FixedDepositForSctPrompt. The old path is off the allow-list there.
fn on_v2_0_20(t: &mut T) {
    t.deps.querier.v2_0_20 = true;
    let fd = |acct: &str| {
        format!(
            r#"{{"FixedDeposit":{{"id":"1","account":"{acct}","principal":{{"denom":"umec","amount":"5000000"}},"interest":{{"denom":"umec","amount":"410"}},"start_time":"2026-12-10T23:13:53.860614236Z","end_time":"2027-12-11T23:13:53.860614236Z","term":"1","rate":"0.300000000000000000"}}}}"#
        )
    };
    t.deps.querier.deposits.insert(1, fd("bob"));
    t.deps.querier.deposits.insert(4, fd("alice"));
    t.deps.querier.deposits.insert(5, fd("alice"));
    t.deps.querier.sct_indexed.extend([1, 4]);
}

#[test]
fn commitment_reads_the_sct_prompt_query_on_v2_0_20() {
    let mut t = T::new();
    on_v2_0_20(&mut t);
    let r = t
        .exec(
            "alice",
            0,
            ExecuteMsg::VerifyCommitment {
                fixed_deposit_id: 4,
            },
        )
        .unwrap();
    assert_eq!(attr(&r, "tier"), "1");
    assert_eq!(attr(&r, "score"), "530");
}

#[test]
fn commitment_on_v2_0_20_still_checks_the_owner() {
    let mut t = T::new();
    on_v2_0_20(&mut t);
    assert_eq!(
        t.exec(
            "alice",
            0,
            ExecuteMsg::VerifyCommitment {
                fixed_deposit_id: 1
            }
        )
        .unwrap_err(),
        ContractError::DepositNotOwned {}
    );
}

#[test]
fn commitment_on_v2_0_20_refuses_a_deposit_made_without_the_sct_prompt_tx() {
    let mut t = T::new();
    on_v2_0_20(&mut t);
    assert_eq!(
        t.exec(
            "alice",
            0,
            ExecuteMsg::VerifyCommitment {
                fixed_deposit_id: 5
            }
        )
        .unwrap_err(),
        ContractError::DepositNotEligible {}
    );
}

#[test]
fn commitment_requires_owning_a_locked_deposit() {
    let mut t = T::new();
    let end_future = "2027-12-01T00:00:00Z";
    let fd = |acct: &str, amt: u64, end: &str| {
        format!(
            r#"{{"FixedDeposit":{{"id":"1","account":"{acct}","principal":{{"denom":"umec","amount":"{amt}"}},"interest":{{"denom":"umec","amount":"0"}},"start_time":"2026-01-01T00:00:00Z","end_time":"{end}","term":"12","rate":"0.05"}}}}"#
        )
    };
    t.deps
        .querier
        .deposits
        .insert(1, fd("bob", 5_000_000, end_future));
    t.deps
        .querier
        .deposits
        .insert(2, fd("alice", 500, end_future));
    t.deps
        .querier
        .deposits
        .insert(3, fd("alice", 5_000_000, "2020-01-01T00:00:00Z"));
    t.deps
        .querier
        .deposits
        .insert(4, fd("alice", 5_000_000, end_future));

    assert_eq!(
        t.exec(
            "alice",
            0,
            ExecuteMsg::VerifyCommitment {
                fixed_deposit_id: 1
            }
        )
        .unwrap_err(),
        ContractError::DepositNotOwned {}
    );
    assert_eq!(
        t.exec(
            "alice",
            0,
            ExecuteMsg::VerifyCommitment {
                fixed_deposit_id: 2
            }
        )
        .unwrap_err(),
        ContractError::DepositNotEligible {}
    );
    assert_eq!(
        t.exec(
            "alice",
            0,
            ExecuteMsg::VerifyCommitment {
                fixed_deposit_id: 3
            }
        )
        .unwrap_err(),
        ContractError::DepositNotEligible {}
    );
    assert_eq!(
        t.exec(
            "alice",
            0,
            ExecuteMsg::VerifyCommitment {
                fixed_deposit_id: 99
            }
        )
        .unwrap_err(),
        ContractError::DepositNotEligible {}
    );
    let r = t
        .exec(
            "alice",
            0,
            ExecuteMsg::VerifyCommitment {
                fixed_deposit_id: 4,
            },
        )
        .unwrap();
    assert_eq!(attr(&r, "tier"), "1");
    assert_eq!(attr(&r, "score"), "530");
    assert_eq!(
        t.exec(
            "alice",
            0,
            ExecuteMsg::VerifyCommitment {
                fixed_deposit_id: 4
            }
        )
        .unwrap_err(),
        ContractError::BoostUsed {}
    );
}

#[test]
fn first_loss_cannot_run_while_loans_are_out() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.advance(14 * DAY); // past the deposits' lock
    let id = t.borrow("alice", 4_000_000).unwrap();
    let lj: LenderResponse = t.q(QueryMsg::Lender {
        address: "lender_j".into(),
    });
    assert_eq!(
        t.exec(
            "lender_j",
            0,
            ExecuteMsg::Withdraw {
                tranche: TrancheKind::FirstLoss,
                shares: lj.first_loss_shares
            }
        )
        .unwrap_err(),
        ContractError::JuniorLocked {}
    );
    // senior can still leave (it only raises the first-loss ratio)
    let ls: LenderResponse = t.q(QueryMsg::Lender {
        address: "lender_s".into(),
    });
    t.exec(
        "lender_s",
        0,
        ExecuteMsg::Withdraw {
            tranche: TrancheKind::Senior,
            shares: ls.senior_shares.multiply_ratio(1u128, 2u128),
        },
    )
    .unwrap();
    t.repay_all("alice", id);
    t.exec(
        "lender_j",
        0,
        ExecuteMsg::Withdraw {
            tranche: TrancheKind::FirstLoss,
            shares: lj.first_loss_shares,
        },
    )
    .unwrap();
}

#[test]
fn withdrawals_are_capped_by_idle_cash() {
    let mut t = T::new();
    t.fund_pool(9_000_000, 1_000_000);
    t.advance(14 * DAY); // past the deposits' lock
    t.borrow("alice", 4_000_000).unwrap();
    let ls: LenderResponse = t.q(QueryMsg::Lender {
        address: "lender_s".into(),
    });
    assert!(matches!(
        t.exec(
            "lender_s",
            0,
            ExecuteMsg::Withdraw {
                tranche: TrancheKind::Senior,
                shares: ls.senior_shares
            }
        )
        .unwrap_err(),
        ContractError::InsufficientLiquidity { .. }
    ));
    assert_eq!(
        t.exec(
            "mallory",
            0,
            ExecuteMsg::Withdraw {
                tranche: TrancheKind::Senior,
                shares: Uint128::new(1)
            }
        )
        .unwrap_err(),
        ContractError::InsufficientShares {}
    );
}

#[test]
fn overpayment_is_refunded_and_anyone_can_repay() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 1_000_000).unwrap();
    let r = t
        .exec("friend", 5_000_000, ExecuteMsg::Repay { loan_id: id })
        .unwrap();
    assert_eq!(sent(&r), vec![("friend".to_string(), 3_990_000)]);
    assert_eq!(t.loan(id).status, LoanStatus::Repaid);
    assert_eq!(
        t.exec("friend", 1, ExecuteMsg::Repay { loan_id: id })
            .unwrap_err(),
        ContractError::LoanNotActive {}
    );
}

#[test]
fn wrong_denom_and_stray_funds_are_rejected() {
    let mut t = T::new();
    let r = execute(
        t.deps.as_mut(),
        t.env.clone(),
        mock_info("x", &coins(5, "umec")),
        ExecuteMsg::Deposit {
            tranche: TrancheKind::Senior,
        },
    );
    assert!(matches!(r.unwrap_err(), ContractError::Payment(_)));
    t.fund_pool(900_000_000, 100_000_000);
    let r = execute(
        t.deps.as_mut(),
        t.env.clone(),
        mock_info("alice", &coins(5, USDT)),
        ExecuteMsg::Borrow {
            amount: Uint128::new(1),
        },
    );
    assert!(matches!(r.unwrap_err(), ContractError::Payment(_)));
}

#[test]
fn pause_stops_borrowing_but_never_exits() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 1_000_000).unwrap();
    assert_eq!(
        t.exec("alice", 0, ExecuteMsg::SetPaused { paused: true })
            .unwrap_err(),
        ContractError::Unauthorized {}
    );
    t.exec("admin", 0, ExecuteMsg::SetPaused { paused: true })
        .unwrap();
    assert_eq!(
        t.borrow("bob", 1_000_000).unwrap_err(),
        ContractError::Paused {}
    );
    t.repay_all("alice", id);
    t.advance(14 * DAY); // past the deposit's lock
    let ls: LenderResponse = t.q(QueryMsg::Lender {
        address: "lender_s".into(),
    });
    t.exec(
        "lender_s",
        0,
        ExecuteMsg::Withdraw {
            tranche: TrancheKind::Senior,
            shares: ls.senior_shares,
        },
    )
    .unwrap();
}

#[test]
fn max_active_loans_enforced() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    t.borrow("alice", 1_000_000).unwrap();
    t.borrow("alice", 1_000_000).unwrap();
    assert_eq!(
        t.borrow("alice", 1_000_000).unwrap_err(),
        ContractError::TooManyLoans { max: 2 }
    );
}

#[test]
fn admin_handover_is_two_step_and_config_is_validated() {
    let mut t = T::new();
    t.exec(
        "admin",
        0,
        ExecuteMsg::ProposeAdmin {
            admin: "new_admin".into(),
        },
    )
    .unwrap();
    assert_eq!(
        t.exec("mallory", 0, ExecuteMsg::AcceptAdmin {})
            .unwrap_err(),
        ContractError::Unauthorized {}
    );
    t.exec("new_admin", 0, ExecuteMsg::AcceptAdmin {}).unwrap();
    let bad = ConfigUpdate {
        fee_bps: Some(9_999),
        ..Default::default()
    };
    assert!(matches!(
        t.exec("new_admin", 0, ExecuteMsg::UpdateConfig { config: bad })
            .unwrap_err(),
        ContractError::InvalidConfig { .. }
    ));
    assert_eq!(
        t.exec(
            "admin",
            0,
            ExecuteMsg::UpdateConfig {
                config: ConfigUpdate::default()
            }
        )
        .unwrap_err(),
        ContractError::Unauthorized {}
    );
}

#[test]
fn any_app_can_read_a_score_by_address() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 4_000_000).unwrap();
    t.repay_all("alice", id);
    let c: CreditResponse = t.q(QueryMsg::CreditByAddress {
        address: "alice".into(),
    });
    assert_eq!(c.did, "did:me:alice");
    assert_eq!(c.score.score, 525);
    let loans: LoansResponse = t.q(QueryMsg::LoansByDid {
        did: "did:me:alice".into(),
        start_after: None,
        limit: None,
    });
    assert_eq!(loans.loans.len(), 1);
    assert!(query(
        t.deps.as_ref(),
        t.env.clone(),
        QueryMsg::CreditByAddress {
            address: "nobody".into()
        }
    )
    .is_err());
}

// ---------------------------------------------------------------- shipped configs

/// The instantiate files deploy.mjs sends, with the addresses it fills in.
fn shipped_config(json: &str) -> InstantiateMsg {
    let mut m: InstantiateMsg = from_json(json.as_bytes()).unwrap();
    m.admin = Some("deployer".into());
    m.underwriter = "underwriter".into();
    m.treasury = "treasury".into();
    m
}

const DEMO_JSON: &str = include_str!("../../../deploy/instantiate.demo.json");
const TESTNET_JSON: &str = include_str!("../../../deploy/instantiate.testnet.json");

#[test]
fn shipped_configs_pass_validation() {
    for json in [DEMO_JSON, TESTNET_JSON] {
        let m = shipped_config(json);
        let mut deps = OwnedDeps {
            storage: MockStorage::default(),
            api: MockApi::default(),
            querier: MeHub::default(),
            custom_query_type: std::marker::PhantomData,
        };
        instantiate(deps.as_mut(), mock_env(), mock_info("deployer", &[]), m).unwrap();
    }
    let demo = shipped_config(DEMO_JSON);
    assert_eq!(
        (
            demo.loan_term_secs,
            demo.grace_secs,
            demo.autorepay_window_secs
        ),
        (600, 300, 120)
    );
    assert_eq!(
        demo.limit_ladder,
        [20_000_000u128, 50_000_000, 100_000_000, 200_000_000].map(Uint128::new)
    );
    assert_eq!(
        (
            demo.fee_bps,
            demo.min_promotion_age_secs,
            demo.promotion_cooldown_secs
        ),
        (100, 60, 60)
    );
    let real = shipped_config(TESTNET_JSON);
    assert_eq!((real.loan_term_secs, real.grace_secs), (14 * DAY, 7 * DAY));
    assert_eq!(
        (
            real.fee_bps,
            real.min_promotion_age_secs,
            real.promotion_cooldown_secs
        ),
        (100, 7 * DAY, 7 * DAY)
    );
}

/// The exact plan demo/run.mjs sends, with its amounts and its timing.
/// If this test changes, update demo/run.mjs and DEMO.md together.
/// Times are seconds after the first borrow (t = 0).
#[test]
fn demo_lifecycle_runs_with_demo_timings() {
    let mut t = T::with_config(shipped_config(DEMO_JSON));
    let me = "did:me:alice";

    // 0. the admin pauses, a borrow is refused, the admin unpauses. On testnet the
    //    admin is the 2-of-3 multisig, so each is a proposal, a vote and an execute,
    //    and a single signer's execute is refused (tests_multisig.rs runs that path
    //    with the real cw3-fixed-multisig); here the admin acts directly.
    t.exec("deployer", 0, ExecuteMsg::SetPaused { paused: true })
        .unwrap();
    assert_eq!(
        t.borrow("alice", 1_000_000).unwrap_err(),
        ContractError::Paused {}
    );
    t.exec("deployer", 0, ExecuteMsg::SetPaused { paused: false })
        .unwrap();

    // 1. lender funds both layers: 0.05 MEC each
    t.fund_pool(5_000_000, 5_000_000);

    // 2. on-time loan at exactly half the tier-0 limit (the utilization threshold),
    //    held for the 60 s minimum age before repaying
    let a1 = t.borrow("alice", 10_000_000).unwrap();
    assert_eq!(t.loan(a1).fee, Uint128::new(100_000), "1% fee");
    t.advance(60); // t = 60
    let r = t.repay_all("alice", a1);
    assert_eq!(attr(&r, "promotion"), "promoted");
    let c = t.credit(me);
    assert_eq!(
        (c.record.tier, c.limit),
        (1, Uint128::new(50_000_000)),
        "tier 0 -> 1"
    );

    // 3. late loan, 4. agent line + agent loan, 5. vault for auto-repay (all at t = 60)
    let l2 = t.borrow("alice", 5_000_000).unwrap();
    t.exec(
        "alice",
        0,
        ExecuteMsg::OpenAgentLine {
            agent: "agentbot".into(),
            cap: Uint128::new(5_000_000),
            expires_at: None,
        },
    )
    .unwrap();
    let r = t
        .exec(
            "agentbot",
            0,
            ExecuteMsg::AgentBorrow {
                amount: Uint128::new(5_000_000),
            },
        )
        .unwrap();
    let l3: u64 = attr(&r, "loan_id").parse().unwrap();
    assert_eq!(t.loan(l3).owner, Addr::unchecked("alice"));
    t.exec("alice", 5_050_000, ExecuteMsg::FundVault {})
        .unwrap();

    // auto-repay opens 120 s before the due time (660), not a second earlier
    t.advance(479); // t = 539
    assert_eq!(
        t.exec("keeper", 0, ExecuteMsg::AutoRepay { loan_id: l3 })
            .unwrap_err(),
        ContractError::OutsideRepayWindow {}
    );
    t.advance(1); // t = 540
    let r = t
        .exec("keeper", 0, ExecuteMsg::AutoRepay { loan_id: l3 })
        .unwrap();
    assert_eq!(
        (attr(&r, "status").as_str(), attr(&r, "on_time").as_str()),
        ("repaid", "true")
    );
    assert_eq!(
        attr(&r, "promotion"),
        "low_utilization",
        "small agent loan does not promote"
    );
    assert_eq!(t.credit(me).record.tier, 1);

    // 6. the loan that will default, opened at t = 540 (only one other loan is active)
    let l4 = t.borrow("alice", 5_000_000).unwrap();

    // 3b. late repayment: after the due time (660), inside grace (960)
    t.advance(121); // t = 661
    let r = t.repay_all("alice", l2);
    assert_eq!(attr(&r, "on_time"), "false");
    let c = t.credit(me);
    assert_eq!(
        (c.record.repaid_late, c.record.tier),
        (1, 0),
        "late costs a tier"
    );

    // 6b. default only after due + grace: l4 is due at 1140, defaultable after 1440
    t.advance(779); // t = 1440
    assert_eq!(
        t.exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: l4 })
            .unwrap_err(),
        ContractError::NotDefaultable {}
    );
    t.advance(1); // t = 1441
    let r = t
        .exec("keeper", 0, ExecuteMsg::MarkDefault { loan_id: l4 })
        .unwrap();
    assert_eq!(attr(&r, "first_loss_absorbed"), "5000000");
    assert_eq!(attr(&r, "senior_absorbed"), "0");
    let p = t.pool();
    assert!(
        p.senior.total_assets >= Uint128::new(5_000_000),
        "senior untouched"
    );
    // the fee income left in first-loss is far below 10% of the pool, so new
    // loans pause for everyone until first-loss is refilled
    assert!(p.first_loss.total_assets < Uint128::new(1_000_000));
    assert!(!p.new_loans_open);

    // frozen for this wallet and for any wallet holding the same ME ID
    assert!(t.credit(me).frozen);
    assert_eq!(
        t.borrow("alice", 1_000_000).unwrap_err(),
        ContractError::Frozen {}
    );
    t.human("alice_second_wallet", me, 2);
    assert_eq!(
        t.borrow("alice_second_wallet", 1_000_000).unwrap_err(),
        ContractError::Frozen {}
    );

    // 7. recovery unfreezes at tier 0; the strike stays
    t.repay_all("alice", l4);
    assert_eq!(t.loan(l4).status, LoanStatus::Recovered);
    let c = t.credit(me);
    assert!(!c.frozen);
    assert_eq!(
        (c.record.tier, c.limit, c.record.defaults),
        (0, Uint128::new(20_000_000), 1)
    );
    let p = t.pool();
    assert_eq!(p.first_loss.unrecovered_loss, Uint128::zero());
    assert!(
        p.new_loans_open,
        "recovery refills first-loss and reopens lending"
    );
}

// ---------------------------------------------------------------- promotion rules

/// Config where only the cooldown can stop a promotion: loans age in 1 day,
/// promotions are 7 days apart.
fn cooldown_config() -> InstantiateMsg {
    let mut m = init_msg();
    m.min_promotion_age_secs = DAY;
    m.promotion_cooldown_secs = 7 * DAY;
    m
}

/// Bust-out farming: four fast borrow-and-repay rounds, then borrow the most
/// the ladder allows and walk away. With the real config the rounds never
/// leave tier 0, so the bust-out is capped at the tier-0 limit.
#[test]
fn bust_out_farming_stays_at_tier_zero() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    for round in 0..4 {
        let id = t.borrow("alice", 2_500_000).unwrap(); // 50% of the 5 USDT limit
        t.advance(DAY); // repaid a day later: well inside the 7-day minimum age
        let r = t.repay_all("alice", id);
        assert_eq!(attr(&r, "on_time"), "true", "round {round}");
        assert_eq!(attr(&r, "promotion"), "too_young", "round {round}");
    }
    let c = t.credit("did:me:alice");
    assert_eq!((c.record.tier, c.record.repaid_on_time), (0, 4));
    assert_eq!(c.limit, Uint128::new(5_000_000));
    // the top limit (150 USDT) is out of reach; the most at risk is tier 0's
    assert!(matches!(
        t.borrow("alice", 148_000_000).unwrap_err(),
        ContractError::OverLimit { .. }
    ));
    assert!(matches!(
        t.borrow("alice", 19_000_000).unwrap_err(),
        ContractError::OverLimit { .. }
    ));
    let id = t.borrow("alice", 4_950_000).unwrap();
    assert_eq!(t.loan(id).limit_at_open, Uint128::new(5_000_000));
}

/// Same farming with loans that do meet the minimum age: the cooldown alone
/// holds the account at tier 1 for the whole window.
#[test]
fn bust_out_farming_cannot_pass_tier_one_within_the_cooldown() {
    let mut t = T::with_config(cooldown_config());
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 2_500_000).unwrap();
    t.advance(DAY);
    assert_eq!(attr(&t.repay_all("alice", id), "promotion"), "promoted");
    let promoted_at = t.env.block.time;
    for round in 1..4 {
        let id = t.borrow("alice", 10_000_000).unwrap(); // 50% of the 20 USDT limit
        t.advance(DAY);
        let r = t.repay_all("alice", id);
        assert_eq!(attr(&r, "promotion"), "cooldown", "round {round}");
    }
    let c = t.credit("did:me:alice");
    assert_eq!((c.record.tier, c.limit), (1, Uint128::new(20_000_000)));
    assert_eq!(
        c.next_promotion_after,
        Some(promoted_at.plus_seconds(7 * DAY))
    );
    assert!(matches!(
        t.borrow("alice", 148_000_000).unwrap_err(),
        ContractError::OverLimit { .. }
    ));
    assert!(matches!(
        t.borrow("alice", 49_000_000).unwrap_err(),
        ContractError::OverLimit { .. }
    ));
    assert!(t.borrow("alice", 19_800_000).is_ok());
}

/// Repaying before the minimum age is still on time and still raises the
/// score; only the tier stays put. One second short is too young.
#[test]
fn early_repayment_counts_on_time_and_raises_the_score_but_not_the_tier() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 2_500_000).unwrap();
    t.advance(7 * DAY - 1);
    let r = t.repay_all("alice", id);
    assert_eq!(attr(&r, "on_time"), "true");
    assert_eq!(attr(&r, "promotion"), "too_young");
    assert_eq!(attr(&r, "score"), "525");
    let c = t.credit("did:me:alice");
    assert_eq!(
        (c.record.repaid_on_time, c.record.tier, c.score.score),
        (1, 0, 525)
    );
    assert_eq!(
        (c.record.last_promoted_at, c.next_promotion_after),
        (None, None)
    );

    // same block as the borrow: also on time, also no tier change
    let id = t.borrow("alice", 2_500_000).unwrap();
    let r = t.repay_all("alice", id);
    assert_eq!(
        (attr(&r, "on_time").as_str(), attr(&r, "promotion").as_str()),
        ("true", "too_young")
    );
    assert_eq!(t.credit("did:me:alice").score.score, 550);
}

/// Exactly at the minimum age, and exactly when the cooldown ends, the tier goes up.
#[test]
fn promotion_works_once_both_rules_are_met() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 2_500_000).unwrap();
    t.advance(7 * DAY);
    let r = t.repay_all("alice", id);
    assert_eq!(
        (attr(&r, "promotion").as_str(), attr(&r, "tier").as_str()),
        ("promoted", "1")
    );
    let first = t.env.block.time;
    assert_eq!(
        t.credit("did:me:alice").record.last_promoted_at,
        Some(first)
    );

    // borrowed right after the promotion; 7 days later both rules are met again
    let id = t.borrow("alice", 10_000_000).unwrap();
    t.advance(7 * DAY);
    let r = t.repay_all("alice", id);
    assert_eq!(
        (attr(&r, "promotion").as_str(), attr(&r, "tier").as_str()),
        ("promoted", "2")
    );
    let c = t.credit("did:me:alice");
    assert_eq!(c.limit, Uint128::new(50_000_000));
    assert_eq!(c.record.last_promoted_at, Some(first.plus_seconds(7 * DAY)));
}

/// The cooldown blocks a second promotion inside its window, to the second.
#[test]
fn cooldown_blocks_a_second_promotion_inside_its_window() {
    let mut t = T::with_config(cooldown_config());
    t.fund_pool(900_000_000, 100_000_000);
    let id = t.borrow("alice", 2_500_000).unwrap();
    t.advance(DAY);
    t.repay_all("alice", id);
    let first = t.env.block.time;
    assert_eq!(t.credit("did:me:alice").record.tier, 1);

    // aged loan repaid 1 s before the cooldown ends: blocked
    let id = t.borrow("alice", 10_000_000).unwrap();
    t.advance(7 * DAY - 1);
    let r = t.repay_all("alice", id);
    assert_eq!(
        (attr(&r, "on_time").as_str(), attr(&r, "promotion").as_str()),
        ("true", "cooldown")
    );
    assert_eq!(t.credit("did:me:alice").record.tier, 1);

    // the next aged loan, repaid after the window: promoted
    let id = t.borrow("alice", 10_000_000).unwrap();
    t.advance(DAY);
    assert!(t.env.block.time >= first.plus_seconds(7 * DAY));
    let r = t.repay_all("alice", id);
    assert_eq!(
        (attr(&r, "promotion").as_str(), attr(&r, "tier").as_str()),
        ("promoted", "2")
    );
}

/// The commitment bonus counts as a promotion: it starts the cooldown, so it
/// can't be stacked with a loan promotion straight away.
#[test]
fn commitment_bonus_starts_the_cooldown() {
    let mut t = T::with_config(cooldown_config());
    t.fund_pool(900_000_000, 100_000_000);
    let end = "2027-06-01T00:00:00Z";
    t.deps.querier.deposits.insert(
        9,
        format!(r#"{{"FixedDeposit":{{"id":"9","account":"alice","principal":{{"denom":"umec","amount":"5000000"}},"interest":{{"denom":"umec","amount":"0"}},"start_time":"2026-01-01T00:00:00Z","end_time":"{end}","term":"12","rate":"0.05"}}}}"#),
    );
    t.exec(
        "alice",
        0,
        ExecuteMsg::VerifyCommitment {
            fixed_deposit_id: 9,
        },
    )
    .unwrap();
    let c = t.credit("did:me:alice");
    assert_eq!(c.record.tier, 1);
    assert_eq!(c.record.last_promoted_at, Some(t.env.block.time));

    let id = t.borrow("alice", 10_000_000).unwrap();
    t.advance(DAY);
    assert_eq!(attr(&t.repay_all("alice", id), "promotion"), "cooldown");
}

/// The fee is 1% of principal, rounded down, and the limit covers it.
#[test]
fn fees_are_one_percent() {
    let mut t = T::new();
    t.fund_pool(900_000_000, 100_000_000);
    // the fee rounds up, so every loan pays at least one unit
    for (principal, fee) in [
        (1u128, 1u128),
        (99, 1),
        (100, 1),
        (101, 2),
        (1_000_000, 10_000),
        (2_500_000, 25_000),
        (4_950_000, 49_500),
    ] {
        let id = t.borrow("alice", principal).unwrap();
        let l = t.loan(id);
        assert_eq!(
            (l.fee.u128(), l.total_due().u128()),
            (fee, principal + fee),
            "principal {principal}"
        );
        t.repay_all("alice", id);
    }
    // 4,950,495 + 49,505 = 5,000,000 fits the 5 USDT limit exactly; one more does not
    // (4,950,496 would owe a fee of 49,504.96, rounded up to 49,505)
    assert!(matches!(
        t.borrow("alice", 4_950_496).unwrap_err(),
        ContractError::OverLimit { .. }
    ));
    let id = t.borrow("alice", 4_950_495).unwrap();
    assert_eq!(t.loan(id).total_due(), Uint128::new(5_000_000));
}
