#[cfg(not(feature = "library"))]
use cosmwasm_std::entry_point;
use cosmwasm_std::{
    to_json_binary, Addr, BankMsg, Binary, Coin, Deps, DepsMut, Env, MessageInfo, Order as Sort,
    Response, StdResult, Uint128,
};
use cw2::set_contract_version;
use cw_storage_plus::Bound;
use cw_utils::{must_pay, nonpayable};
use rillo_credit::msg::{CreditResponse, QueryMsg as RilloQuery};

use crate::error::ContractError;
use crate::msg::{
    ExecuteMsg, FloatResponse, InstantiateMsg, OrdersResponse, QueryMsg, QuoteResponse,
};
use crate::state::{Config, Order, CONFIG, NEXT_ORDER, OPEN_BY_DID, ORDERS, ORDERS_BY_DID, OWED};

const CONTRACT_NAME: &str = "crates.io:rillo-paylater";
const CONTRACT_VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_TERM_SECS: u64 = 365 * 24 * 3600;
const MAX_REFERENCE: usize = 64;
const DEFAULT_PAGE: u32 = 10;
const MAX_PAGE: u32 = 30;

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn instantiate(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    msg: InstantiateMsg,
) -> Result<Response, ContractError> {
    nonpayable(&info)?;
    let bad = |s: &str| ContractError::InvalidConfig(s.to_string());
    let owner = match msg.owner {
        Some(o) => deps.api.addr_validate(&o)?,
        None => info.sender,
    };
    let rillo = deps.api.addr_validate(&msg.rillo)?;
    let seller = deps.api.addr_validate(&msg.seller)?;
    if rillo == env.contract.address || seller == env.contract.address || seller == rillo {
        return Err(bad(
            "rillo, seller and this contract must be three different addresses",
        ));
    }
    // It must really be a Rillo contract, lending the same denom: the limits it reports are
    // amounts of that denom.
    let rc: rillo_credit::state::Config = deps
        .querier
        .query_wasm_smart(&rillo, &RilloQuery::Config {})
        .map_err(|_| bad("rillo does not answer Rillo's config query"))?;
    if rc.denom != msg.denom {
        return Err(bad("denom must be the one Rillo lends"));
    }
    if msg.term_secs == 0 || msg.term_secs > MAX_TERM_SECS {
        return Err(bad("term_secs must be 1 second to 365 days"));
    }
    if msg.limit_share_bps == 0 || msg.limit_share_bps > 10_000 {
        return Err(bad("limit_share_bps must be 1 to 10000"));
    }
    if msg.max_order.is_zero() {
        return Err(bad("max_order must be more than zero"));
    }
    if msg.min_tier as usize >= rc.limit_ladder.len() {
        return Err(bad("min_tier must be one of Rillo's tiers"));
    }
    let cfg = Config {
        owner,
        rillo,
        denom: msg.denom,
        seller,
        term_secs: msg.term_secs,
        min_tier: msg.min_tier,
        limit_share_bps: msg.limit_share_bps,
        max_order: msg.max_order,
    };
    CONFIG.save(deps.storage, &cfg)?;
    NEXT_ORDER.save(deps.storage, &1)?;
    OWED.save(deps.storage, &Uint128::zero())?;
    set_contract_version(deps.storage, CONTRACT_NAME, CONTRACT_VERSION)?;
    Ok(Response::new()
        .add_attribute("action", "instantiate")
        .add_attribute("rillo", cfg.rillo)
        .add_attribute("seller", cfg.seller))
}

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn execute(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    msg: ExecuteMsg,
) -> Result<Response, ContractError> {
    match msg {
        ExecuteMsg::Checkout { reference, amount } => checkout(deps, env, info, reference, amount),
        ExecuteMsg::Pay { order_id } => pay(deps, env, info, order_id),
        ExecuteMsg::Fund {} => {
            let cfg = CONFIG.load(deps.storage)?;
            let amount = must_pay(&info, &cfg.denom)?;
            Ok(Response::new()
                .add_attribute("action", "fund")
                .add_attribute("amount", amount))
        }
        ExecuteMsg::Withdraw { amount } => {
            nonpayable(&info)?;
            let cfg = CONFIG.load(deps.storage)?;
            if info.sender != cfg.owner {
                return Err(ContractError::Unauthorized {});
            }
            if amount.is_zero() {
                return Err(ContractError::ZeroAmount {});
            }
            let have = float(deps.as_ref(), &env, &cfg)?;
            if amount > have {
                return Err(ContractError::FloatTooLow { have, need: amount });
            }
            Ok(Response::new()
                .add_message(BankMsg::Send {
                    to_address: cfg.owner.to_string(),
                    amount: vec![Coin::new(amount.u128(), cfg.denom)],
                })
                .add_attribute("action", "withdraw")
                .add_attribute("amount", amount))
        }
    }
}

/// The buyer's Rillo record, through the same query any app can make.
fn rillo_record(deps: Deps, cfg: &Config, address: &Addr) -> Result<CreditResponse, ContractError> {
    deps.querier
        .query_wasm_smart(
            &cfg.rillo,
            &RilloQuery::CreditByAddress {
                address: address.to_string(),
            },
        )
        .map_err(|e| ContractError::NoRilloRecord(e.to_string()))
}

/// The shop's rules on top of the record. Returns the most one order can be now.
fn decide(
    deps: Deps,
    env: &Env,
    cfg: &Config,
    c: &CreditResponse,
) -> Result<Uint128, ContractError> {
    if c.frozen {
        return Err(ContractError::Frozen {});
    }
    if c.record.tier < cfg.min_tier {
        return Err(ContractError::TierTooLow {
            have: c.record.tier,
            need: cfg.min_tier,
        });
    }
    if let Some(id) = OPEN_BY_DID.may_load(deps.storage, &c.did)? {
        let o = ORDERS.load(deps.storage, id)?;
        return Err(if env.block.time > o.due {
            ContractError::OrderOverdue { id }
        } else {
            ContractError::OrderOpen { id }
        });
    }
    let max = c
        .available
        .multiply_ratio(cfg.limit_share_bps, 10_000u128)
        .min(cfg.max_order);
    if max.is_zero() {
        return Err(ContractError::NoFreeCredit {});
    }
    Ok(max)
}

fn float(deps: Deps, env: &Env, cfg: &Config) -> StdResult<Uint128> {
    Ok(deps
        .querier
        .query_balance(&env.contract.address, &cfg.denom)?
        .amount)
}

fn checkout(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    reference: String,
    amount: Uint128,
) -> Result<Response, ContractError> {
    nonpayable(&info)?;
    if reference.is_empty() || reference.chars().count() > MAX_REFERENCE {
        return Err(ContractError::BadReference {});
    }
    if amount.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    let cfg = CONFIG.load(deps.storage)?;
    let c = rillo_record(deps.as_ref(), &cfg, &info.sender)?;
    let max = decide(deps.as_ref(), &env, &cfg, &c)?;
    if amount > max {
        return Err(ContractError::OverLimit { asked: amount, max });
    }
    let have = float(deps.as_ref(), &env, &cfg)?;
    if amount > have {
        return Err(ContractError::FloatTooLow { have, need: amount });
    }

    let id = NEXT_ORDER.load(deps.storage)?;
    NEXT_ORDER.save(deps.storage, &(id + 1))?;
    let due = env.block.time.plus_seconds(cfg.term_secs);
    let order = Order {
        id,
        did: c.did.clone(),
        buyer: info.sender.clone(),
        reference,
        amount,
        created: env.block.time,
        due,
        paid_at: None,
        rillo_tier: c.record.tier,
        rillo_score: c.score.score,
    };
    ORDERS.save(deps.storage, id, &order)?;
    OPEN_BY_DID.save(deps.storage, &c.did, &id)?;
    ORDERS_BY_DID.save(deps.storage, (&c.did, id), &())?;
    OWED.update(deps.storage, |o| -> StdResult<_> { Ok(o + amount) })?;

    Ok(Response::new()
        .add_message(BankMsg::Send {
            to_address: cfg.seller.to_string(),
            amount: vec![Coin::new(amount.u128(), cfg.denom)],
        })
        .add_attribute("action", "checkout")
        .add_attribute("order_id", id.to_string())
        .add_attribute("did", c.did)
        .add_attribute("buyer", info.sender)
        .add_attribute("amount", amount)
        .add_attribute("max", max)
        .add_attribute("due", due.seconds().to_string())
        .add_attribute("rillo_tier", c.record.tier.to_string())
        .add_attribute("rillo_score", c.score.score.to_string()))
}

fn pay(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    order_id: u64,
) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    let mut o = ORDERS.load(deps.storage, order_id)?;
    if o.paid_at.is_some() {
        return Err(ContractError::AlreadyPaid { id: order_id });
    }
    let sent = must_pay(&info, &cfg.denom)?;
    if sent != o.amount {
        return Err(ContractError::WrongAmount {
            id: order_id,
            owed: o.amount,
            sent,
        });
    }
    let late = env.block.time > o.due;
    o.paid_at = Some(env.block.time);
    ORDERS.save(deps.storage, order_id, &o)?;
    OPEN_BY_DID.remove(deps.storage, &o.did);
    OWED.update(deps.storage, |w| -> StdResult<_> {
        Ok(w.checked_sub(o.amount)?)
    })?;
    Ok(Response::new()
        .add_attribute("action", "pay")
        .add_attribute("order_id", order_id.to_string())
        .add_attribute("did", o.did)
        .add_attribute("amount", o.amount)
        .add_attribute("on_time", (!late).to_string()))
}

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn query(deps: Deps, env: Env, msg: QueryMsg) -> StdResult<Binary> {
    match msg {
        QueryMsg::Config {} => to_json_binary(&CONFIG.load(deps.storage)?),
        QueryMsg::Quote { address } => to_json_binary(&quote(deps, &env, &address)?),
        QueryMsg::Order { id } => to_json_binary(&ORDERS.load(deps.storage, id)?),
        QueryMsg::OrdersByDid {
            did,
            start_after,
            limit,
        } => {
            let limit = limit.unwrap_or(DEFAULT_PAGE).min(MAX_PAGE) as usize;
            let orders = ORDERS_BY_DID
                .prefix(&did)
                .keys(
                    deps.storage,
                    start_after.map(Bound::exclusive),
                    None,
                    Sort::Ascending,
                )
                .take(limit)
                .map(|id| ORDERS.load(deps.storage, id?))
                .collect::<StdResult<_>>()?;
            to_json_binary(&OrdersResponse { orders })
        }
        QueryMsg::Float {} => {
            let cfg = CONFIG.load(deps.storage)?;
            to_json_binary(&FloatResponse {
                balance: float(deps, &env, &cfg)?,
                owed: OWED.load(deps.storage)?,
                denom: cfg.denom,
            })
        }
    }
}

fn quote(deps: Deps, env: &Env, address: &str) -> StdResult<QuoteResponse> {
    let cfg = CONFIG.load(deps.storage)?;
    let addr = deps.api.addr_validate(address)?;
    let no = |reason: String| QuoteResponse {
        eligible: false,
        reason: Some(reason),
        did: None,
        rillo_tier: None,
        rillo_score: None,
        rillo_frozen: None,
        rillo_available: None,
        max_amount: Uint128::zero(),
        open_order: None,
    };
    let c = match rillo_record(deps, &cfg, &addr) {
        Ok(c) => c,
        Err(e) => return Ok(no(e.to_string())),
    };
    let open_order = OPEN_BY_DID.may_load(deps.storage, &c.did)?;
    let (eligible, reason, max_amount) = match decide(deps, env, &cfg, &c) {
        Ok(max) => {
            let float = float(deps, env, &cfg)?;
            if float.is_zero() {
                (
                    false,
                    Some("the shop's float is empty".to_string()),
                    Uint128::zero(),
                )
            } else {
                (true, None, max.min(float))
            }
        }
        Err(e) => (false, Some(e.to_string()), Uint128::zero()),
    };
    Ok(QuoteResponse {
        eligible,
        reason,
        did: Some(c.did),
        rillo_tier: Some(c.record.tier),
        rillo_score: Some(c.score.score),
        rillo_frozen: Some(c.frozen),
        rillo_available: Some(c.available),
        max_amount,
        open_order,
    })
}
