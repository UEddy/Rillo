use cosmwasm_std::{
    entry_point, to_json_binary, Addr, BankMsg, Binary, Coin, Decimal, Deps, DepsMut, Env,
    MessageInfo, Order, Response, StdError, StdResult, Storage, Timestamp, Uint128, Uint256,
};
use cw_storage_plus::Bound;
use cw_utils::must_pay;

use crate::error::ContractError;
use crate::meid::{
    query_fixed_deposit, query_identity, require_verified, resolve_identity, MeIdentity,
};
use crate::msg::{
    AgentLinesResponse, ConfigUpdate, CreditResponse, ExecuteMsg, InstantiateMsg, LenderResponse,
    LineOffersResponse, LoansResponse, PoolResponse, QueryMsg, TrancheKind,
};
use crate::pool::{
    apply_fee, apply_income, apply_loss, apply_recovery, assets_for_shares, junior_covers,
    junior_ratio_ok, shares_for_deposit, VIRTUAL_ASSETS, VIRTUAL_SHARES,
};
use crate::score::{available_credit, compute, credit_limit, effective_tier};
use crate::state::{
    AgentLine, Commitment, Config, CreditRecord, LineOffer, Loan, LoanStatus, Pool, Tranche,
    ACTIVE_BY_DUE, COMMITMENTS, CONFIG, JUNIOR, LINES, LINES_BY_DID, LOANS, LOANS_BY_DID, LOAN_SEQ,
    OFFERS, OFFERS_BY_AGENT, PENDING_ADMIN, POOL, RECORDS, SENIOR, SHARES, TRANCHE_JUNIOR,
    TRANCHE_SENIOR, UNLOCKS_AT, VAULTS, WALLET_LINKS,
};

const CONTRACT_NAME: &str = "crates.io:rillo-credit";
const CONTRACT_VERSION: &str = env!("CARGO_PKG_VERSION");
/// The oldest stored version migrate accepts: 0.2.0 added the overdue index and the
/// deposit locks; 0.3.0 made agent lines start as offers the agent must accept (lines
/// from earlier state were never accepted). Earlier state is refused.
const MIN_MIGRATE_FROM: (u64, u64, u64) = (0, 3, 0);
const MAX_REASON_LEN: usize = 280;
const DEFAULT_PAGE: u32 = 30;
const MAX_PAGE: u32 = 100;
/// How many offer entries one AgentLineOffers page may read, lapsed ones included.
const MAX_OFFER_SCAN: usize = 1_000;
/// Overdue loans summed at most per withdrawal; beyond this, every lent unit is
/// treated as at risk (keeps the gas of a withdrawal bounded).
const MAX_OVERDUE_SCAN: usize = 200;

// =====================================================================
// instantiate / migrate
// =====================================================================

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn instantiate(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    msg: InstantiateMsg,
) -> Result<Response, ContractError> {
    cw2::set_contract_version(deps.storage, CONTRACT_NAME, CONTRACT_VERSION)?;
    let admin = match msg.admin {
        Some(a) => deps.api.addr_validate(&a)?,
        None => info.sender,
    };
    let cfg = Config {
        admin,
        denom: msg.denom,
        underwriter: deps.api.addr_validate(&msg.underwriter)?,
        treasury: deps.api.addr_validate(&msg.treasury)?,
        min_kyc_level: msg.min_kyc_level,
        loan_term_secs: msg.loan_term_secs,
        grace_secs: msg.grace_secs,
        autorepay_window_secs: msg.autorepay_window_secs,
        fee_bps: msg.fee_bps,
        protocol_fee_bps: msg.protocol_fee_bps,
        junior_weight_bps: msg.junior_weight_bps,
        min_junior_ratio_bps: msg.min_junior_ratio_bps,
        limit_ladder: msg.limit_ladder,
        min_utilization_bps: msg.min_utilization_bps,
        min_promotion_age_secs: msg.min_promotion_age_secs,
        promotion_cooldown_secs: msg.promotion_cooldown_secs,
        max_active_loans: msg.max_active_loans,
        max_agent_lines: msg.max_agent_lines,
        line_offer_secs: msg.line_offer_secs,
        commitment_denom: msg.commitment_denom,
        commitment_min_amount: msg.commitment_min_amount,
        paused: false,
    };
    validate_config(&cfg)?;
    not_the_contract(&cfg, &env)?;
    CONFIG.save(deps.storage, &cfg)?;
    POOL.save(deps.storage, &Pool::default())?;
    SENIOR.save(deps.storage, &Tranche::default())?;
    JUNIOR.save(deps.storage, &Tranche::default())?;
    LOAN_SEQ.save(deps.storage, &0)?;
    Ok(Response::new()
        .add_attribute("action", "rillo/instantiate")
        .add_attribute("admin", cfg.admin)
        .add_attribute("denom", cfg.denom))
}

/// Only the wasm admin can call migrate (wasmd checks it before the contract runs).
/// The contract adds two checks of its own: the stored state must be Rillo's, and
/// the new code must not be older than the code that wrote it.
#[cfg_attr(not(feature = "library"), entry_point)]
pub fn migrate(
    deps: DepsMut,
    env: Env,
    _msg: cosmwasm_std::Empty,
) -> Result<Response, ContractError> {
    let stored = cw2::get_contract_version(deps.storage)?;
    if stored.contract != CONTRACT_NAME {
        return Err(ContractError::InvalidMigration {
            reason: format!("stored state belongs to {}", stored.contract),
        });
    }
    let (from, to) = (
        version_parts(&stored.version)?,
        version_parts(CONTRACT_VERSION)?,
    );
    if from < MIN_MIGRATE_FROM {
        return Err(ContractError::InvalidMigration {
            reason: format!(
                "state from {} predates 0.3 (indexes, accepted agent lines); deploy a fresh contract",
                stored.version
            ),
        });
    }
    if from > to {
        return Err(ContractError::InvalidMigration {
            reason: format!(
                "cannot downgrade from {} to {}",
                stored.version, CONTRACT_VERSION
            ),
        });
    }
    // 0.4.6: commitments verified before this version never stored their deposit, so they are
    // dated as lapsed now; the borrower renews the +30 by showing a locked deposit again
    let mut dated = 0u32;
    if from < (0, 4, 6) {
        let verified: Vec<String> = RECORDS
            .range(deps.storage, None, None, Order::Ascending)
            .filter_map(|r| r.ok())
            .filter(|(_, r)| r.commitment_verified)
            .map(|(did, _)| did)
            .collect();
        for did in verified {
            if !COMMITMENTS.has(deps.storage, &did) {
                COMMITMENTS.save(
                    deps.storage,
                    &did,
                    &Commitment {
                        fixed_deposit_id: 0,
                        locked_until: env.block.time,
                    },
                )?;
                dated += 1;
            }
        }
    }
    cw2::set_contract_version(deps.storage, CONTRACT_NAME, CONTRACT_VERSION)?;
    Ok(Response::new()
        .add_attribute("action", "rillo/migrate")
        .add_attribute("commitments_dated", dated.to_string())
        .add_attribute("from", stored.version)
        .add_attribute("to", CONTRACT_VERSION))
}

/// "1.2.3" -> (1, 2, 3); anything else is refused.
fn version_parts(v: &str) -> Result<(u64, u64, u64), ContractError> {
    let bad = || ContractError::InvalidMigration {
        reason: format!("unreadable version {v}"),
    };
    let mut it = v.split('.').map(|p| p.parse::<u64>().map_err(|_| bad()));
    let parts = (
        it.next().ok_or_else(bad)??,
        it.next().ok_or_else(bad)??,
        it.next().ok_or_else(bad)??,
    );
    if it.next().is_some() {
        return Err(bad());
    }
    Ok(parts)
}

fn invalid(reason: &str) -> ContractError {
    ContractError::InvalidConfig {
        reason: reason.to_string(),
    }
}

/// Upper bound for promotion_cooldown_secs: 365 days.
pub const MAX_COOLDOWN_SECS: u64 = 365 * 86_400;
/// Upper bound for the loan term, grace period and auto-repay window: 10 years.
/// Keeps `due + grace` far from any timestamp overflow.
pub const MAX_DURATION_SECS: u64 = 10 * 365 * 86_400;

/// Fees and treasury payouts must never be sent back into the contract, where they
/// would sit outside the books.
fn not_the_contract(c: &Config, env: &Env) -> Result<(), ContractError> {
    if c.treasury == env.contract.address
        || c.underwriter == env.contract.address
        || c.admin == env.contract.address
    {
        return Err(invalid(
            "admin, underwriter and treasury must not be the contract itself",
        ));
    }
    Ok(())
}

pub fn validate_config(c: &Config) -> Result<(), ContractError> {
    if c.denom.is_empty() {
        return Err(invalid("denom is empty"));
    }
    if c.min_kyc_level == 0 || c.min_kyc_level > 5 {
        return Err(invalid("min_kyc_level must be 1 to 5"));
    }
    if c.loan_term_secs == 0 || c.loan_term_secs > MAX_DURATION_SECS {
        return Err(invalid("loan_term_secs must be 1 to 315360000 (10 years)"));
    }
    if c.grace_secs > MAX_DURATION_SECS || c.autorepay_window_secs > MAX_DURATION_SECS {
        return Err(invalid(
            "grace_secs and autorepay_window_secs must be at most 10 years",
        ));
    }
    if c.underwriter == c.admin {
        return Err(invalid(
            "the underwriter must be a separate key from the admin",
        ));
    }
    if c.fee_bps == 0 || c.fee_bps > 5_000 {
        return Err(invalid("fee_bps must be 1 to 5000"));
    }
    if c.protocol_fee_bps > 5_000 {
        return Err(invalid("protocol_fee_bps must be <= 5000"));
    }
    if c.junior_weight_bps < 10_000 || c.junior_weight_bps > 100_000 {
        return Err(invalid("junior_weight_bps must be 10000 to 100000"));
    }
    if c.min_junior_ratio_bps > 10_000 {
        return Err(invalid("min_junior_ratio_bps must be <= 10000"));
    }
    if c.min_utilization_bps > 10_000 {
        return Err(invalid("min_utilization_bps must be <= 10000"));
    }
    if c.limit_ladder.is_empty() || c.limit_ladder.len() > 32 {
        return Err(invalid("limit_ladder must have 1 to 32 tiers"));
    }
    if c.limit_ladder[0].is_zero() || c.limit_ladder.windows(2).any(|w| w[0] >= w[1]) {
        return Err(invalid(
            "limit_ladder must be non-zero and strictly ascending",
        ));
    }
    // Both promotion brakes must be on: 0 would let a same-block repayment
    // promote again (bust-out farming).
    if c.min_promotion_age_secs == 0 || c.min_promotion_age_secs > c.loan_term_secs {
        return Err(invalid(
            "min_promotion_age_secs must be 1 to loan_term_secs",
        ));
    }
    // Anyone may call AutoRepay inside the window, so the window must open only once
    // a loan is old enough to count toward promotion; otherwise a stranger could
    // repay it early from the owner's vault and deny the step up.
    if c.autorepay_window_secs > c.loan_term_secs - c.min_promotion_age_secs {
        return Err(invalid(
            "autorepay_window_secs must be at most loan_term_secs - min_promotion_age_secs",
        ));
    }
    if c.promotion_cooldown_secs == 0 || c.promotion_cooldown_secs > MAX_COOLDOWN_SECS {
        return Err(invalid(
            "promotion_cooldown_secs must be 1 to 31536000 (365 days)",
        ));
    }
    if c.max_active_loans == 0 || c.max_active_loans > 20 {
        return Err(invalid("max_active_loans must be 1 to 20"));
    }
    if c.max_agent_lines > 20 {
        return Err(invalid("max_agent_lines must be <= 20"));
    }
    if c.line_offer_secs == 0 || c.line_offer_secs > MAX_DURATION_SECS {
        return Err(invalid("line_offer_secs must be 1 to 315360000 (10 years)"));
    }
    Ok(())
}

// =====================================================================
// execute
// =====================================================================

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn execute(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    msg: ExecuteMsg,
) -> Result<Response, ContractError> {
    match msg {
        ExecuteMsg::Deposit { tranche } => exec_deposit(deps, env, info, tranche),
        ExecuteMsg::Withdraw { tranche, shares } => exec_withdraw(deps, env, info, tranche, shares),
        ExecuteMsg::Borrow { amount } => exec_borrow(deps, env, info, amount),
        ExecuteMsg::Repay { loan_id } => exec_repay(deps, env, info, loan_id),
        ExecuteMsg::VerifyCommitment { fixed_deposit_id } => {
            exec_verify_commitment(deps, env, info, fixed_deposit_id)
        }
        ExecuteMsg::OpenAgentLine {
            agent,
            cap,
            expires_at,
        } => exec_open_line(deps, env, info, agent, cap, expires_at),
        ExecuteMsg::UpdateAgentLine {
            agent,
            cap,
            expires_at,
        } => exec_update_line(deps, env, info, agent, cap, expires_at),
        ExecuteMsg::RevokeAgentLine { agent } => exec_revoke_line(deps, info, agent),
        ExecuteMsg::AcceptAgentLine { did } => exec_accept_line(deps, env, info, did),
        ExecuteMsg::RejectAgentLine { did } => exec_reject_line(deps, info, did),
        ExecuteMsg::CancelAgentLine { agent } => exec_cancel_line(deps, info, agent),
        ExecuteMsg::FundVault {} => exec_fund_vault(deps, env, info),
        ExecuteMsg::WithdrawVault { amount } => exec_withdraw_vault(deps, env, info, amount),
        ExecuteMsg::LinkWallet { main } => exec_link_wallet(deps, info, main),
        ExecuteMsg::UnlinkWallet {} => exec_unlink_wallet(deps, info),
        ExecuteMsg::AgentBorrow { amount } => exec_agent_borrow(deps, env, info, amount),
        ExecuteMsg::AutoRepay { loan_id } => exec_auto_repay(deps, env, info, loan_id),
        ExecuteMsg::MarkDefault { loan_id } => exec_mark_default(deps, env, info, loan_id),
        ExecuteMsg::SetCap { did, cap, reason } => exec_set_cap(deps, env, info, did, cap, reason),
        ExecuteMsg::UpdateConfig { config } => exec_update_config(deps, env, info, config),
        ExecuteMsg::SetPaused { paused } => exec_set_paused(deps, info, paused),
        ExecuteMsg::ProposeAdmin { admin } => exec_propose_admin(deps, info, admin),
        ExecuteMsg::AcceptAdmin {} => exec_accept_admin(deps, info),
        ExecuteMsg::ClaimProtocolFees {} => exec_claim_fees(deps, info),
        ExecuteMsg::WriteOff { loan_id } => exec_write_off(deps, info, loan_id),
    }
}

fn no_funds(info: &MessageInfo) -> Result<(), ContractError> {
    cw_utils::nonpayable(info)?;
    Ok(())
}

fn send(to: &Addr, denom: &str, amount: Uint128) -> BankMsg {
    BankMsg::Send {
        to_address: to.to_string(),
        amount: vec![Coin {
            denom: denom.to_string(),
            amount,
        }],
    }
}

fn load_record(store: &dyn Storage, did: &str, now: Timestamp) -> StdResult<CreditRecord> {
    let mut rec = RECORDS
        .may_load(store, did)?
        .unwrap_or_else(|| CreditRecord {
            did: did.to_string(),
            first_seen: now,
            last_activity: now,
            ..Default::default()
        });
    // 0.4.6: the commitment bonus counts while ME still holds the deposit (Eddy, 2026-12-12)
    rec.commitment_verified = commitment_counts(store, did, now)?;
    Ok(rec)
}

/// True while the fixed deposit behind this ME ID's commitment is still locked.
fn commitment_counts(store: &dyn Storage, did: &str, now: Timestamp) -> StdResult<bool> {
    Ok(COMMITMENTS
        .may_load(store, did)?
        .is_some_and(|c| c.locked_until > now))
}

fn tranche_item(
    t: &TrancheKind,
) -> (
    u8,
    &'static cw_storage_plus::Item<'static, Tranche>,
    &'static str,
) {
    match t {
        TrancheKind::Senior => (TRANCHE_SENIOR, &SENIOR, "senior"),
        TrancheKind::FirstLoss => (TRANCHE_JUNIOR, &JUNIOR, "first_loss"),
    }
}

// ----- lenders -----

fn exec_deposit(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    tranche: TrancheKind,
) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    let amount = must_pay(&info, &cfg.denom)?;
    let (key, item, name) = tranche_item(&tranche);
    let mut t = item.load(deps.storage)?;
    // While a layer carries unrecovered losses, its share price leaves out the money
    // a defaulted borrower may still repay. A newcomer buying in at that price would
    // take part of the recovery that belongs to the lenders who took the loss (and
    // could sandwich the borrower's repayment to do it). So the layer takes no new
    // money until its losses are recovered.
    if !t.unrecovered_loss.is_zero() {
        return Err(ContractError::TrancheImpaired {});
    }
    // Senior money can't crowd the first-loss layer below its minimum share of the
    // pool: that would stop all lending, at no cost to the depositor. (Before any
    // first-loss capital exists, lending is closed anyway.)
    if matches!(tranche, TrancheKind::Senior) {
        let junior = JUNIOR.load(deps.storage)?;
        let after = Tranche {
            total_assets: t.total_assets.checked_add(amount)?,
            ..t.clone()
        };
        if !junior.total_assets.is_zero()
            && !junior_ratio_ok(&after, &junior, cfg.min_junior_ratio_bps)
        {
            return Err(ContractError::WouldThinFirstLoss {});
        }
    }
    let shares = shares_for_deposit(&t, amount)?;
    if shares.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    t.total_shares = t.total_shares.checked_add(shares)?;
    t.total_assets = t.total_assets.checked_add(amount)?;
    item.save(deps.storage, &t)?;
    SHARES.update(deps.storage, (key, &info.sender), |s| -> StdResult<_> {
        Ok(s.unwrap_or_default() + shares)
    })?;
    // the lender's shares in this layer stay in for one loan term from now; the
    // unlock time is fixed here, so a later config change can't move it
    UNLOCKS_AT.save(
        deps.storage,
        (key, &info.sender),
        &env.block.time.plus_seconds(cfg.loan_term_secs),
    )?;
    let mut pool = POOL.load(deps.storage)?;
    pool.idle += amount;
    POOL.save(deps.storage, &pool)?;
    Ok(Response::new()
        .add_attribute("action", "rillo/deposit")
        .add_attribute("tranche", name)
        .add_attribute("lender", info.sender)
        .add_attribute("amount", amount)
        .add_attribute("shares", shares))
}

/// Principal on active loans already past due (now > due_at, to the nanosecond): at
/// risk of default. Past MAX_OVERDUE_SCAN loans, all lent principal counts as at
/// risk: that errs against the leaver, never against the lenders who stay.
fn overdue_principal(store: &dyn Storage, now: Timestamp, lent: Uint128) -> StdResult<Uint128> {
    let mut sum = Uint128::zero();
    // the index is keyed by whole seconds: include the current second, then compare exactly
    let keys = ACTIVE_BY_DUE.keys(
        store,
        None,
        Some(Bound::exclusive((now.seconds() + 1, 0u64))),
        Order::Ascending,
    );
    for (n, k) in keys.enumerate() {
        if n >= MAX_OVERDUE_SCAN {
            return Ok(lent);
        }
        let (_, id) = k?;
        let loan = LOANS.load(store, id)?;
        if now > loan.due_at {
            sum += loan.principal_outstanding();
        }
    }
    Ok(sum.min(lent))
}

fn exec_withdraw(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    tranche: TrancheKind,
    shares: Uint128,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    if shares.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    let cfg = CONFIG.load(deps.storage)?;
    let (key, item, name) = tranche_item(&tranche);
    let held = SHARES
        .may_load(deps.storage, (key, &info.sender))?
        .unwrap_or_default();
    if shares > held {
        return Err(ContractError::InsufficientShares {});
    }
    // a deposit stays in for one loan term, so nobody can deposit just before a
    // repayment and leave with its fee
    if let Some(until) = UNLOCKS_AT.may_load(deps.storage, (key, &info.sender))? {
        if env.block.time < until {
            return Err(ContractError::DepositLocked {
                until_secs: until.seconds(),
            });
        }
    }
    let mut t = item.load(deps.storage)?;
    let mut pool = POOL.load(deps.storage)?;
    // Price the exit as if overdue principal were already lost (first-loss first,
    // then senior), so a lender who sees a default coming can't leave at full value
    // and push the loss onto those who stay. What the leaver leaves behind stays
    // with the layer.
    let overdue = overdue_principal(deps.storage, env.block.time, pool.lent)?;
    let junior_now = JUNIOR.load(deps.storage)?;
    let junior_hit = overdue.min(junior_now.total_assets);
    let hit = match tranche {
        TrancheKind::FirstLoss => junior_hit,
        TrancheKind::Senior => overdue - junior_hit,
    };
    let marked = Tranche {
        total_assets: t.total_assets.saturating_sub(hit),
        ..t.clone()
    };
    let assets = assets_for_shares(&marked, shares).min(marked.total_assets);
    if assets.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    if assets > pool.idle {
        return Err(ContractError::InsufficientLiquidity {
            idle: pool.idle,
            requested: assets,
        });
    }
    t.total_shares -= shares;
    t.total_assets -= assets;
    // A first-loss exit must leave the minimum cover of the money lent out. (Measured
    // against money at risk, not the pool's size: a stranger's idle senior deposit
    // can't lock first-loss lenders in. If the exit takes the layer below its share
    // of the pool, new loans pause until it's refilled; that's the leaver's choice.)
    if matches!(tranche, TrancheKind::FirstLoss)
        && !junior_covers(t.total_assets, pool.lent, cfg.min_junior_ratio_bps)
    {
        return Err(ContractError::JuniorLocked {});
    }
    item.save(deps.storage, &t)?;
    SHARES.save(deps.storage, (key, &info.sender), &(held - shares))?;
    pool.idle -= assets;
    POOL.save(deps.storage, &pool)?;
    Ok(Response::new()
        .add_message(send(&info.sender, &cfg.denom, assets))
        .add_attribute("action", "rillo/withdraw")
        .add_attribute("tranche", name)
        .add_attribute("lender", info.sender)
        .add_attribute("shares", shares)
        .add_attribute("amount", assets))
}

// ----- borrowing -----

struct BorrowCtx<'a> {
    did: &'a str,
    owner: Addr,
    recipient: Addr,
    agent: Option<Addr>,
}

fn open_loan(
    deps: DepsMut,
    env: &Env,
    cfg: &Config,
    ctx: BorrowCtx,
    amount: Uint128,
) -> Result<(Loan, CreditRecord), ContractError> {
    if cfg.paused {
        return Err(ContractError::Paused {});
    }
    if amount.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    let now = env.block.time;
    let mut rec = load_record(deps.storage, ctx.did, now)?;
    if rec.unresolved_defaults > 0 {
        return Err(ContractError::Frozen {});
    }
    // a default exists only once someone marks it; until then a loan past due + grace still
    // stops the ME ID from borrowing more (0.4.2, SECURITY.md "Version 0.4.2")
    if let Some(id) = past_grace_loan(deps.storage, cfg, ctx.did, rec.active_loans, now)? {
        return Err(ContractError::PastGrace { id });
    }
    if rec.active_loans >= cfg.max_active_loans {
        return Err(ContractError::TooManyLoans {
            max: cfg.max_active_loans,
        });
    }
    let fee = loan_fee(amount, cfg.fee_bps)?;
    let limit = credit_limit(cfg, &rec);
    let available = available_credit(cfg, &rec);
    // the limit covers what the borrower will owe, fee included
    if amount + fee > available {
        return Err(ContractError::OverLimit {
            requested: amount + fee,
            available,
        });
    }
    let senior = SENIOR.load(deps.storage)?;
    let junior = JUNIOR.load(deps.storage)?;
    if !junior_ratio_ok(&senior, &junior, cfg.min_junior_ratio_bps)
        || (cfg.min_junior_ratio_bps > 0 && junior.total_assets.is_zero())
    {
        return Err(ContractError::JuniorTooThin {});
    }
    let mut pool = POOL.load(deps.storage)?;
    if amount > pool.idle {
        return Err(ContractError::InsufficientLiquidity {
            idle: pool.idle,
            requested: amount,
        });
    }
    pool.idle -= amount;
    pool.lent += amount;
    POOL.save(deps.storage, &pool)?;

    let id = LOAN_SEQ.load(deps.storage)? + 1;
    LOAN_SEQ.save(deps.storage, &id)?;
    let loan = Loan {
        id,
        did: ctx.did.to_string(),
        owner: ctx.owner,
        recipient: ctx.recipient,
        agent: ctx.agent,
        principal: amount,
        fee,
        repaid: Uint128::zero(),
        opened_at: now,
        due_at: now.plus_seconds(cfg.loan_term_secs),
        closed_at: None,
        status: LoanStatus::Active,
        limit_at_open: limit,
        written_off: false,
    };
    LOANS.save(deps.storage, id, &loan)?;
    LOANS_BY_DID.save(deps.storage, (ctx.did, id), &())?;
    ACTIVE_BY_DUE.save(deps.storage, (loan.due_at.seconds(), id), &())?;

    rec.loans_taken += 1;
    rec.active_loans += 1;
    rec.total_borrowed += amount;
    rec.outstanding += amount + fee;
    rec.last_activity = now;
    RECORDS.save(deps.storage, ctx.did, &rec)?;
    Ok((loan, rec))
}

/// The fee on a loan, rounded up: every loan pays at least one unit, so dust loans
/// can't use the pool for free.
pub fn loan_fee(amount: Uint128, fee_bps: u16) -> Result<Uint128, ContractError> {
    let num = amount.full_mul(fee_bps as u128) + Uint256::from(9_999u128);
    Ok(Uint128::try_from(num / Uint256::from(10_000u128)).map_err(StdError::from)?)
}

fn loan_response(action: &str, cfg: &Config, loan: &Loan) -> Response {
    Response::new()
        .add_message(send(&loan.recipient, &cfg.denom, loan.principal))
        .add_attribute("action", action)
        .add_attribute("loan_id", loan.id.to_string())
        .add_attribute("did", &loan.did)
        .add_attribute("owner", &loan.owner)
        .add_attribute("recipient", &loan.recipient)
        .add_attribute("principal", loan.principal)
        .add_attribute("fee", loan.fee)
        .add_attribute("due_at", loan.due_at.seconds().to_string())
}

fn exec_borrow(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    amount: Uint128,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let cfg = CONFIG.load(deps.storage)?;
    let id = require_verified(deps.storage, &deps.querier, &info.sender, cfg.min_kyc_level)?;
    let (loan, _) = open_loan(
        deps,
        &env,
        &cfg,
        BorrowCtx {
            did: &id.did,
            owner: info.sender.clone(),
            recipient: info.sender,
            agent: None,
        },
        amount,
    )?;
    Ok(loan_response("rillo/borrow", &cfg, &loan))
}

fn exec_agent_borrow(
    mut deps: DepsMut,
    env: Env,
    info: MessageInfo,
    amount: Uint128,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let cfg = CONFIG.load(deps.storage)?;
    let mut line = LINES
        .may_load(deps.storage, &info.sender)?
        .ok_or(ContractError::LineNotFound {})?;
    if line.revoked || line.expires_at.is_some_and(|e| env.block.time >= e) {
        return Err(ContractError::LineInactive {});
    }
    // the owner must still be a verified human holding the same ME ID
    let owner_id = require_verified(deps.storage, &deps.querier, &line.owner, cfg.min_kyc_level)?;
    if owner_id.did != line.did {
        return Err(ContractError::LineInactive {});
    }
    // ME may since have bound the agent to the owner's own ME ID
    if same_person(deps.as_ref(), &owner_id, &info.sender) {
        return Err(ContractError::SelfAgent {});
    }
    let line_room = line.cap.saturating_sub(line.outstanding);
    if amount > line_room {
        return Err(ContractError::OverLimit {
            requested: amount,
            available: line_room,
        });
    }
    let (loan, _) = open_loan(
        deps.branch(),
        &env,
        &cfg,
        BorrowCtx {
            did: &line.did,
            owner: line.owner.clone(),
            recipient: info.sender.clone(),
            agent: Some(info.sender.clone()),
        },
        amount,
    )?;
    line.outstanding += amount;
    LINES.save(deps.storage, &info.sender, &line)?;
    Ok(loan_response("rillo/agent_borrow", &cfg, &loan).add_attribute("agent", info.sender))
}

// ----- repayment -----

struct PaymentOutcome {
    applied: Uint128,
    refund: Uint128,
    closed: bool,
    on_time: bool,
    /// What happened to the tier on an on-time close ("none" otherwise).
    promotion: &'static str,
    /// 0.4.4: the borrower closed the loan after due + grace, so it counts as a default.
    default_booked: bool,
}

/// The loan used at least `min_utilization_bps` of the limit it was opened under.
fn used_enough(cfg: &Config, loan: &Loan) -> bool {
    loan.principal.full_mul(10_000u128)
        >= loan.limit_at_open.full_mul(cfg.min_utilization_bps as u128)
}

/// Why an on-time repayment did or did not raise the tier.
fn promotion_check(cfg: &Config, rec: &CreditRecord, loan: &Loan, now: Timestamp) -> &'static str {
    // a frozen ME ID stays at tier 0 until every default is repaid
    if rec.unresolved_defaults > 0 {
        return "frozen";
    }
    let top = (cfg.limit_ladder.len() - 1) as u8;
    if rec.tier >= top {
        return "top_tier";
    }
    if !used_enough(cfg, loan) {
        return "low_utilization";
    }
    if now < loan.opened_at.plus_seconds(cfg.min_promotion_age_secs) {
        return "too_young";
    }
    if let Some(last) = rec.last_promoted_at {
        if now < last.plus_seconds(cfg.promotion_cooldown_secs) {
            return "cooldown";
        }
    }
    // 0.4.4: the new tier must be one the score can use (score.rs TIER_MIN_SCORE), or a record
    // held down by its score would keep climbing and its limit later jump several tiers at once
    if effective_tier(rec.tier + 1, compute(rec).score) <= rec.tier {
        return "score";
    }
    "promoted"
}

/// Apply `amount` to a loan. Principal is paid first, then the fee.
/// `by_borrower`: a Repay. The vault's payments (AutoRepay, MarkDefault) pass false: money put in
/// the vault before the end of grace counts as late, and none can be put in after (0.4.4).
fn apply_payment(
    store: &mut dyn Storage,
    cfg: &Config,
    now: Timestamp,
    loan: &mut Loan,
    amount: Uint128,
    by_borrower: bool,
) -> Result<PaymentOutcome, ContractError> {
    if !matches!(loan.status, LoanStatus::Active | LoanStatus::Defaulted) {
        return Err(ContractError::LoanNotActive {});
    }
    let owed = loan.owed();
    let pay = amount.min(owed);
    let refund = amount - pay;
    let principal_part = pay.min(loan.principal_outstanding());
    let fee_part = pay - principal_part;
    loan.repaid += pay;

    let mut pool = POOL.load(store)?;
    let mut senior = SENIOR.load(store)?;
    let mut junior = JUNIOR.load(store)?;
    let was_defaulted = loan.status == LoanStatus::Defaulted;
    if was_defaulted && loan.written_off {
        apply_income(cfg, &mut pool, &mut senior, &mut junior, principal_part);
    } else if was_defaulted {
        apply_recovery(&mut pool, &mut senior, &mut junior, principal_part);
    } else {
        pool.lent -= principal_part;
        pool.idle += principal_part;
    }
    apply_fee(cfg, &mut pool, &mut senior, &mut junior, fee_part);
    POOL.save(store, &pool)?;
    SENIOR.save(store, &senior)?;
    JUNIOR.save(store, &junior)?;

    if let Some(agent) = &loan.agent {
        if let Some(mut line) = LINES.may_load(store, agent)? {
            if line.did == loan.did {
                line.outstanding = line.outstanding.saturating_sub(principal_part);
                LINES.save(store, agent, &line)?;
            }
        }
    }

    let mut rec = load_record(store, &loan.did, now)?;
    rec.total_repaid += pay;
    rec.outstanding = rec.outstanding.saturating_sub(pay);
    rec.last_activity = now;

    let closed = loan.owed().is_zero();
    let on_time = now <= loan.due_at;
    // wasmd rejects empty attribute values, so "none" when nothing applies
    let mut promotion = "none";
    let mut default_booked = false;
    if closed {
        loan.closed_at = Some(now);
        if was_defaulted {
            loan.status = LoanStatus::Recovered;
            rec.unresolved_defaults = rec.unresolved_defaults.saturating_sub(1);
        } else {
            loan.status = LoanStatus::Repaid;
            rec.active_loans = rec.active_loans.saturating_sub(1);
            ACTIVE_BY_DUE.remove(store, (loan.due_at.seconds(), loan.id));
            if on_time {
                // The score's on-time bonus needs a loan of real size: a dust loan
                // repaid on time would otherwise add +25 for one unit of fee. The
                // tier needs more still (promotion_check).
                if used_enough(cfg, loan) {
                    rec.repaid_on_time += 1;
                }
                promotion = promotion_check(cfg, &rec, loan, now);
                // 0.4.3: no promotion while another loan of this ME ID is past due + grace.
                // This loan is still Active in storage (saved below) and isn't past grace
                // (it's on time), so the walk covers one loan more than the record counts.
                if promotion == "promoted"
                    && past_grace_loan(store, cfg, &loan.did, rec.active_loans + 1, now)?.is_some()
                {
                    promotion = "overdue";
                }
                if promotion == "promoted" {
                    rec.tier += 1;
                    rec.last_promoted_at = Some(now);
                }
            } else if by_borrower && now > loan.due_at.plus_seconds(cfg.grace_secs) {
                // 0.4.4 (Eddy): repaid after due + grace is a default, the same record as if the
                // keeper had marked it first and it was repaid after, whoever acts first. Nothing
                // is owed, so nothing is frozen.
                rec.defaults += 1;
                rec.tier = 0;
                default_booked = true;
            } else {
                rec.repaid_late += 1;
                rec.tier = rec.tier.saturating_sub(1);
            }
        }
    }
    RECORDS.save(store, &loan.did, &rec)?;
    LOANS.save(store, loan.id, loan)?;
    Ok(PaymentOutcome {
        applied: pay,
        refund,
        closed,
        on_time,
        promotion,
        default_booked,
    })
}

fn payment_attrs(
    resp: Response,
    loan: &Loan,
    out: &PaymentOutcome,
    store: &dyn Storage,
) -> StdResult<Response> {
    let rec = RECORDS.load(store, &loan.did)?;
    // only when it happens, so every other repayment keeps the attributes it always had
    let resp = if out.default_booked {
        resp.add_attribute("default_booked", "true")
    } else {
        resp
    };
    Ok(resp
        .add_attribute("loan_id", loan.id.to_string())
        .add_attribute("did", &loan.did)
        .add_attribute("paid", out.applied)
        .add_attribute("remaining", loan.owed())
        .add_attribute("closed", out.closed.to_string())
        .add_attribute("on_time", (out.closed && out.on_time).to_string())
        .add_attribute("status", format!("{:?}", loan.status).to_lowercase())
        .add_attribute("promotion", out.promotion)
        .add_attribute("tier", rec.tier.to_string())
        .add_attribute("score", compute(&rec).score.to_string()))
}

fn exec_repay(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    loan_id: u64,
) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    let amount = must_pay(&info, &cfg.denom)?;
    let mut loan = LOANS
        .may_load(deps.storage, loan_id)?
        .ok_or(ContractError::LoanNotFound { id: loan_id })?;
    let out = apply_payment(deps.storage, &cfg, env.block.time, &mut loan, amount, true)?;
    let mut resp = Response::new()
        .add_attribute("action", "rillo/repay")
        .add_attribute("payer", &info.sender);
    if !out.refund.is_zero() {
        resp = resp
            .add_message(send(&info.sender, &cfg.denom, out.refund))
            .add_attribute("refund", out.refund);
    }
    Ok(payment_attrs(resp, &loan, &out, deps.storage)?)
}

/// The newest active loan of `did` that is past due + grace, if any. Walks the ME ID's loans
/// newest first and stops once it has seen all `active` of them. No loan can be opened while an
/// older one is past grace, so only loans opened inside one term + grace of the oldest active one
/// are walked.
fn past_grace_loan(
    store: &dyn Storage,
    cfg: &Config,
    did: &str,
    active: u32,
    now: Timestamp,
) -> StdResult<Option<u64>> {
    if active == 0 {
        return Ok(None);
    }
    let mut seen = 0u32;
    for k in LOANS_BY_DID
        .prefix(did)
        .keys(store, None, None, Order::Descending)
    {
        let id = k?;
        let loan = LOANS.load(store, id)?;
        if loan.status != LoanStatus::Active {
            continue;
        }
        if now > loan.due_at.plus_seconds(cfg.grace_secs) {
            return Ok(Some(id));
        }
        seen += 1;
        if seen >= active {
            break;
        }
    }
    Ok(None)
}

fn defaultable_sibling(
    store: &dyn Storage,
    cfg: &Config,
    loan: &Loan,
    now: Timestamp,
) -> StdResult<Option<u64>> {
    for k in LOANS_BY_DID
        .prefix(&loan.did)
        .keys(store, None, None, Order::Descending)
    {
        let id = k?;
        if id == loan.id {
            continue;
        }
        let other = LOANS.load(store, id)?;
        if other.status == LoanStatus::Active && now > other.due_at.plus_seconds(cfg.grace_secs) {
            return Ok(Some(id));
        }
    }
    Ok(None)
}

fn exec_auto_repay(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    loan_id: u64,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let cfg = CONFIG.load(deps.storage)?;
    let mut loan = LOANS
        .may_load(deps.storage, loan_id)?
        .ok_or(ContractError::LoanNotFound { id: loan_id })?;
    let now = env.block.time;
    match loan.status {
        LoanStatus::Active => {
            if now.plus_seconds(cfg.autorepay_window_secs) < loan.due_at {
                return Err(ContractError::OutsideRepayWindow {});
            }
            // 0.4.5: past its own grace a loan is MarkDefault's (which spends the vault first) or
            // the borrower's own repayment's (a default, 0.4.4); AutoRepay no longer closes it
            if now > loan.due_at.plus_seconds(cfg.grace_secs) {
                return Err(ContractError::PastGrace { id: loan.id });
            }
        }
        LoanStatus::Defaulted => {}
        _ => return Err(ContractError::LoanNotActive {}),
    }
    // A loan of the same ME ID that is past its grace period gets the vault first:
    // otherwise anyone could spend the vault on a later loan and then stamp a default
    // on the overdue one the vault would have covered.
    if let Some(id) = defaultable_sibling(deps.storage, &cfg, &loan, now)? {
        return Err(ContractError::EarlierLoanFirst { id });
    }
    let bal = VAULTS
        .may_load(deps.storage, &loan.did)?
        .unwrap_or_default();
    if bal.is_zero() {
        return Err(ContractError::VaultEmpty {});
    }
    let pay = bal.min(loan.owed());
    VAULTS.save(deps.storage, &loan.did, &(bal - pay))?;
    let mut pool = POOL.load(deps.storage)?;
    pool.vaults -= pay;
    POOL.save(deps.storage, &pool)?;
    let out = apply_payment(deps.storage, &cfg, now, &mut loan, pay, false)?;
    let resp = Response::new().add_attribute("action", "rillo/auto_repay");
    Ok(payment_attrs(resp, &loan, &out, deps.storage)?)
}

fn exec_mark_default(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    loan_id: u64,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let cfg = CONFIG.load(deps.storage)?;
    let mut loan = LOANS
        .may_load(deps.storage, loan_id)?
        .ok_or(ContractError::LoanNotFound { id: loan_id })?;
    if loan.status != LoanStatus::Active {
        return Err(ContractError::LoanNotActive {});
    }
    let now = env.block.time;
    if now <= loan.due_at.plus_seconds(cfg.grace_secs) {
        return Err(ContractError::NotDefaultable {});
    }
    // The borrower's own vault pays first: a default is recorded only for what it
    // can't cover, so nobody can race the keeper to stamp a default on a borrower
    // whose money is already in the contract.
    let bal = VAULTS
        .may_load(deps.storage, &loan.did)?
        .unwrap_or_default();
    let mut vault_paid = Uint128::zero();
    if !bal.is_zero() {
        let pay = bal.min(loan.owed());
        VAULTS.save(deps.storage, &loan.did, &(bal - pay))?;
        let mut pool = POOL.load(deps.storage)?;
        pool.vaults -= pay;
        POOL.save(deps.storage, &pool)?;
        let out = apply_payment(deps.storage, &cfg, now, &mut loan, pay, false)?;
        vault_paid = out.applied;
        if out.closed {
            let resp = Response::new()
                .add_attribute("action", "rillo/auto_repay")
                .add_attribute("instead_of", "default");
            return Ok(payment_attrs(resp, &loan, &out, deps.storage)?);
        }
    }
    let loss = loan.principal_outstanding();
    let mut pool = POOL.load(deps.storage)?;
    let mut senior = SENIOR.load(deps.storage)?;
    let mut junior = JUNIOR.load(deps.storage)?;
    let (jl, sl) = apply_loss(&mut pool, &mut senior, &mut junior, loss);
    POOL.save(deps.storage, &pool)?;
    SENIOR.save(deps.storage, &senior)?;
    JUNIOR.save(deps.storage, &junior)?;

    loan.status = LoanStatus::Defaulted;
    LOANS.save(deps.storage, loan.id, &loan)?;
    ACTIVE_BY_DUE.remove(deps.storage, (loan.due_at.seconds(), loan.id));

    let mut rec = load_record(deps.storage, &loan.did, now)?;
    rec.active_loans = rec.active_loans.saturating_sub(1);
    rec.defaults += 1;
    rec.unresolved_defaults += 1;
    rec.tier = 0;
    rec.last_activity = now;
    RECORDS.save(deps.storage, &loan.did, &rec)?;

    Ok(Response::new()
        .add_attribute("action", "rillo/default")
        .add_attribute("loan_id", loan.id.to_string())
        .add_attribute("did", &loan.did)
        .add_attribute("loss", loss)
        .add_attribute("first_loss_absorbed", jl)
        .add_attribute("senior_absorbed", sl)
        .add_attribute("vault_paid", vault_paid)
        .add_attribute("score", compute(&rec).score.to_string()))
}

// ----- commitment (ME fixed deposit) -----

fn exec_verify_commitment(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    fixed_deposit_id: u64,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let cfg = CONFIG.load(deps.storage)?;
    let id = require_verified(deps.storage, &deps.querier, &info.sender, cfg.min_kyc_level)?;
    let now = env.block.time;
    let mut rec = load_record(deps.storage, &id.did, now)?;
    // 0.4.6: one commitment counts at a time; once its deposit unlocks, a new one renews the bonus
    if rec.commitment_verified {
        return Err(ContractError::BoostUsed {});
    }
    let renewal = COMMITMENTS.has(deps.storage, &id.did);
    // 0.4.4: the bonus is a promotion, so it waits while a loan is past due + grace, like Borrow
    if let Some(loan) = past_grace_loan(deps.storage, &cfg, &id.did, rec.active_loans, now)? {
        return Err(ContractError::PastGrace { id: loan });
    }
    let fd = query_fixed_deposit(&deps.querier, &info.sender, fixed_deposit_id)?;
    // ME's FixedDeposit query looks up by id only and ignores the address,
    // so ownership must be checked here.
    if fd.account != info.sender.as_str() {
        return Err(ContractError::DepositNotOwned {});
    }
    // the deposit must stay locked at least one more loan term: one about to unlock
    // shows no commitment
    if fd.end < now.plus_seconds(cfg.loan_term_secs)
        || fd.principal.denom != cfg.commitment_denom
        || fd.principal.amount < cfg.commitment_min_amount
    {
        return Err(ContractError::DepositNotEligible {});
    }
    COMMITMENTS.save(
        deps.storage,
        &id.did,
        &Commitment {
            fixed_deposit_id,
            locked_until: fd.end,
        },
    )?;
    rec.commitment_verified = true;
    // the step up from tier 0 comes with the first commitment only; a renewal brings back the +30
    if !renewal && rec.tier == 0 && cfg.limit_ladder.len() > 1 && rec.unresolved_defaults == 0 {
        rec.tier = 1;
        // starts the cooldown, so the commitment bonus cannot be stacked with
        // an immediate loan promotion
        rec.last_promoted_at = Some(now);
    }
    rec.last_activity = now;
    RECORDS.save(deps.storage, &id.did, &rec)?;
    Ok(Response::new()
        .add_attribute("action", "rillo/verify_commitment")
        .add_attribute("did", id.did)
        .add_attribute("fixed_deposit_id", fixed_deposit_id.to_string())
        .add_attribute("locked_until", fd.end.seconds().to_string())
        .add_attribute("renewal", renewal.to_string())
        .add_attribute("tier", rec.tier.to_string())
        .add_attribute("score", compute(&rec).score.to_string()))
}

// ----- agent lines -----

/// True when `wallet` belongs to the same ME ID as `owner`: the sub-account ME lists for that ME
/// ID (linked to Rillo or not), or any address Rillo resolves to it (its main account, a link).
fn same_person(deps: Deps, owner: &MeIdentity, wallet: &Addr) -> bool {
    (!owner.sub_account.is_empty() && wallet.as_str() == owner.sub_account)
        || resolve_identity(deps.storage, &deps.querier, wallet).is_ok_and(|a| a.did == owner.did)
}

fn exec_open_line(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    agent: String,
    cap: Uint128,
    expires_at: Option<Timestamp>,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let cfg = CONFIG.load(deps.storage)?;
    let owner_id = require_verified(deps.storage, &deps.querier, &info.sender, cfg.min_kyc_level)?;
    let agent = deps.api.addr_validate(&agent)?;
    if agent == info.sender || agent == env.contract.address {
        return Err(ContractError::SelfAgent {});
    }
    // nor a wallet of the same ME ID (its main account, or its sub-account, linked or not)
    if same_person(deps.as_ref(), &owner_id, &agent) {
        return Err(ContractError::SelfAgent {});
    }
    if cap.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    if expires_at.is_some_and(|e| e <= env.block.time) {
        return Err(ContractError::LineInactive {});
    }
    // already this ME ID's live agent: change it with UpdateAgentLine instead
    if let Some(old) = LINES.may_load(deps.storage, &agent)? {
        if old.did == owner_id.did && (!old.revoked || !old.outstanding.is_zero()) {
            return Err(ContractError::LineExists {});
        }
    }
    // Live lines plus live offers count toward the cap, so one ME ID can't spray
    // offers. Replacing this ME ID's own offer to the same agent doesn't add one.
    let used = live_lines(deps.storage, &owner_id.did)?
        + live_offers(deps.storage, &owner_id.did, env.block.time, Some(&agent))?;
    if used >= cfg.max_agent_lines {
        return Err(ContractError::TooManyLines {
            max: cfg.max_agent_lines,
        });
    }
    // An offer binds nobody: it sits in its own (ME ID, agent) slot, next to any other
    // owner's offer to the same address, until the named agent accepts it.
    let offer = LineOffer {
        agent: agent.clone(),
        owner: info.sender.clone(),
        did: owner_id.did.clone(),
        cap,
        expires_at,
        offered_at: env.block.time,
        accept_by: env.block.time.plus_seconds(cfg.line_offer_secs),
    };
    OFFERS.save(deps.storage, (&owner_id.did, &agent), &offer)?;
    OFFERS_BY_AGENT.save(deps.storage, (&agent, &owner_id.did), &())?;
    Ok(Response::new()
        .add_attribute("action", "rillo/offer_agent_line")
        .add_attribute("did", owner_id.did)
        .add_attribute("owner", info.sender)
        .add_attribute("agent", agent)
        .add_attribute("cap", cap)
        .add_attribute("accept_by", offer.accept_by.seconds().to_string()))
}

/// Live (accepted, not revoked) lines of an ME ID.
fn live_lines(store: &dyn Storage, did: &str) -> StdResult<u32> {
    let mut n = 0;
    for k in LINES_BY_DID
        .prefix(did)
        .keys(store, None, None, Order::Ascending)
    {
        if LINES.may_load(store, &k?)?.is_some_and(|l| !l.revoked) {
            n += 1;
        }
    }
    Ok(n)
}

/// Offers of an ME ID still open for acceptance, leaving out the one to `skip`.
fn live_offers(
    store: &dyn Storage,
    did: &str,
    now: Timestamp,
    skip: Option<&Addr>,
) -> StdResult<u32> {
    let mut n = 0;
    for r in OFFERS
        .prefix(did)
        .range(store, None, None, Order::Ascending)
    {
        let (agent, o) = r?;
        if Some(&agent) != skip && now < o.accept_by {
            n += 1;
        }
    }
    Ok(n)
}

fn drop_offer(store: &mut dyn Storage, did: &str, agent: &Addr) {
    OFFERS.remove(store, (did, agent));
    OFFERS_BY_AGENT.remove(store, (agent, did));
}

/// The named agent accepts an owner's offer: only then does the line exist and can
/// it borrow. The agent says which ME ID's offer it takes, so another owner's offer
/// to the same address can't be slipped in.
fn exec_accept_line(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    did: String,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let cfg = CONFIG.load(deps.storage)?;
    let agent = info.sender.clone();
    let offer = OFFERS
        .may_load(deps.storage, (&did, &agent))?
        .ok_or(ContractError::LineNotFound {})?;
    let now = env.block.time;
    if now >= offer.accept_by {
        return Err(ContractError::OfferExpired {});
    }
    if offer.expires_at.is_some_and(|e| e <= now) {
        return Err(ContractError::LineInactive {});
    }
    // the offer stands only while its owner still holds that ME ID, verified
    let owner_id = require_verified(deps.storage, &deps.querier, &offer.owner, cfg.min_kyc_level)?;
    if owner_id.did != offer.did {
        return Err(ContractError::LineInactive {});
    }
    // ME may since have bound the agent to the owner's own ME ID
    if same_person(deps.as_ref(), &owner_id, &agent) {
        return Err(ContractError::SelfAgent {});
    }
    // and while that ME ID isn't frozen by an unpaid default
    if load_record(deps.storage, &did, now)?.unresolved_defaults > 0 {
        return Err(ContractError::Frozen {});
    }
    // an address serves one owner at a time; it frees up once revoked and settled
    if let Some(old) = LINES.may_load(deps.storage, &agent)? {
        if !old.revoked || !old.outstanding.is_zero() {
            return Err(ContractError::LineExists {});
        }
        LINES_BY_DID.remove(deps.storage, (&old.did, &agent));
    }
    if live_lines(deps.storage, &did)? >= cfg.max_agent_lines {
        return Err(ContractError::TooManyLines {
            max: cfg.max_agent_lines,
        });
    }
    let line = AgentLine {
        agent: agent.clone(),
        owner: offer.owner.clone(),
        did: did.clone(),
        cap: offer.cap,
        outstanding: Uint128::zero(),
        expires_at: offer.expires_at,
        revoked: false,
        opened_at: now,
    };
    LINES.save(deps.storage, &agent, &line)?;
    LINES_BY_DID.save(deps.storage, (&did, &agent), &())?;
    drop_offer(deps.storage, &did, &agent);
    Ok(Response::new()
        .add_attribute("action", "rillo/accept_agent_line")
        .add_attribute("did", did)
        .add_attribute("owner", offer.owner)
        .add_attribute("agent", agent)
        .add_attribute("cap", offer.cap))
}

/// The named agent turns an offer down.
fn exec_reject_line(
    deps: DepsMut,
    info: MessageInfo,
    did: String,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    if !OFFERS.has(deps.storage, (&did, &info.sender)) {
        return Err(ContractError::LineNotFound {});
    }
    drop_offer(deps.storage, &did, &info.sender);
    Ok(Response::new()
        .add_attribute("action", "rillo/reject_agent_line")
        .add_attribute("did", did)
        .add_attribute("agent", info.sender))
}

/// The owner withdraws its offer. "The owner" is whoever holds the offer's ME ID now,
/// so a moved ME ID keeps control; the offer's slot is found through that ME ID.
fn exec_cancel_line(
    deps: DepsMut,
    info: MessageInfo,
    agent: String,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let agent = deps.api.addr_validate(&agent)?;
    let id = resolve_identity(deps.storage, &deps.querier, &info.sender)
        .map_err(|_| ContractError::Unauthorized {})?;
    if !OFFERS.has(deps.storage, (&id.did, &agent)) {
        return Err(ContractError::LineNotFound {});
    }
    drop_offer(deps.storage, &id.did, &agent);
    Ok(Response::new()
        .add_attribute("action", "rillo/cancel_agent_line")
        .add_attribute("did", id.did)
        .add_attribute("agent", agent))
}

/// Who may act on a line: its owner; whoever holds the line's ME ID now (ME can move
/// an ME ID to a new address, and the line belongs to the ME ID); and, when
/// `agent_may` is set, the agent itself, which may always leave a line.
/// Returns the line and whether the sender holds its ME ID.
fn load_line_for(
    deps: &DepsMut,
    info: &MessageInfo,
    agent: &str,
    agent_may: bool,
) -> Result<(Addr, AgentLine, bool), ContractError> {
    let agent = deps.api.addr_validate(agent)?;
    let line = LINES
        .may_load(deps.storage, &agent)?
        .ok_or(ContractError::LineNotFound {})?;
    if agent_may && info.sender == agent {
        return Ok((agent, line, false));
    }
    // the owner side: whoever holds the line's ME ID now, checked on chain every time,
    // so an address ME has re-bound away from the ME ID loses control (audit C3)
    match resolve_identity(deps.storage, &deps.querier, &info.sender) {
        Ok(id) if id.did == line.did => Ok((agent, line, true)),
        _ => Err(ContractError::Unauthorized {}),
    }
}

fn exec_update_line(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    agent: String,
    cap: Uint128,
    expires_at: Option<Timestamp>,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let (agent, mut line, _) = load_line_for(&deps, &info, &agent, false)?;
    if line.revoked {
        return Err(ContractError::LineInactive {});
    }
    if expires_at.is_some_and(|e| e <= env.block.time) {
        return Err(ContractError::LineInactive {});
    }
    line.cap = cap;
    line.expires_at = expires_at;
    // after ME moves the ME ID, the new address takes the line over, so the agent
    // borrows against the address that holds the ME ID today
    line.owner = info.sender.clone();
    LINES.save(deps.storage, &agent, &line)?;
    Ok(Response::new()
        .add_attribute("action", "rillo/update_agent_line")
        .add_attribute("agent", agent)
        .add_attribute("cap", cap))
}

fn exec_revoke_line(
    deps: DepsMut,
    info: MessageInfo,
    agent: String,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let (agent, mut line, _) = load_line_for(&deps, &info, &agent, true)?;
    line.revoked = true;
    LINES.save(deps.storage, &agent, &line)?;
    Ok(Response::new()
        .add_attribute("action", "rillo/revoke_agent_line")
        .add_attribute("agent", agent)
        .add_attribute("outstanding", line.outstanding))
}

// ----- repayment vault -----

fn exec_fund_vault(deps: DepsMut, env: Env, info: MessageInfo) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    let amount = must_pay(&info, &cfg.denom)?;
    let id = require_verified(deps.storage, &deps.querier, &info.sender, cfg.min_kyc_level)?;
    // 0.4.4: past grace, the vault takes nothing more. Money put in then would let MarkDefault
    // settle the loan from the vault as merely late, round the default a Repay would book.
    let rec = load_record(deps.storage, &id.did, env.block.time)?;
    if let Some(loan) = past_grace_loan(
        deps.storage,
        &cfg,
        &id.did,
        rec.active_loans,
        env.block.time,
    )? {
        return Err(ContractError::PastGrace { id: loan });
    }
    let bal = VAULTS.may_load(deps.storage, &id.did)?.unwrap_or_default() + amount;
    VAULTS.save(deps.storage, &id.did, &bal)?;
    let mut pool = POOL.load(deps.storage)?;
    pool.vaults += amount;
    POOL.save(deps.storage, &pool)?;
    Ok(Response::new()
        .add_attribute("action", "rillo/fund_vault")
        .add_attribute("did", id.did)
        .add_attribute("amount", amount)
        .add_attribute("balance", bal))
}

fn exec_withdraw_vault(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    amount: Uint128,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    if amount.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    let cfg = CONFIG.load(deps.storage)?;
    // the address holding an active ME ID may withdraw that ME ID's vault, at any level
    let id = resolve_identity(deps.storage, &deps.querier, &info.sender)?;
    if !id.active {
        return Err(ContractError::MeIdInactive {});
    }
    // 0.4.5: once a loan is past grace the vault is the lenders' cover, and MarkDefault spends it
    // first; taking it out then would move the loss onto first-loss lenders
    let rec = load_record(deps.storage, &id.did, env.block.time)?;
    if let Some(loan) = past_grace_loan(
        deps.storage,
        &cfg,
        &id.did,
        rec.active_loans,
        env.block.time,
    )? {
        return Err(ContractError::PastGrace { id: loan });
    }
    let bal = VAULTS.may_load(deps.storage, &id.did)?.unwrap_or_default();
    if amount > bal {
        return Err(ContractError::VaultEmpty {});
    }
    VAULTS.save(deps.storage, &id.did, &(bal - amount))?;
    let mut pool = POOL.load(deps.storage)?;
    pool.vaults -= amount;
    POOL.save(deps.storage, &pool)?;
    Ok(Response::new()
        .add_message(send(&info.sender, &cfg.denom, amount))
        .add_attribute("action", "rillo/withdraw_vault")
        .add_attribute("did", id.did)
        .add_attribute("amount", amount))
}

// ----- linked wallets (ME x/kyc sub-accounts) -----

/// The wallet ME binds to an ME ID as its sub-account links itself to that ME ID's record.
/// ME already guarantees the pairing: only the ME ID's main account can create a sub-account,
/// one per ME ID, and only for the EVM address of the main account's own key
/// (me-hub x/kyc/keeper/msg_server_sub_account.go). Here the contract checks ME's answer for
/// `main` names `main` itself (A7) and this sender as `sub_account`.
fn exec_link_wallet(
    deps: DepsMut,
    info: MessageInfo,
    main: String,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let cfg = CONFIG.load(deps.storage)?;
    let main = deps.api.addr_validate(&main)?;
    if main == info.sender {
        return Err(ContractError::NotSubAccount {});
    }
    // a wallet with an ME ID of its own already has a record; it can't take another's.
    // Only ME's "no ME ID" lets it go on; a lookup that failed refuses as a failed lookup (0.4.8).
    match query_identity(&deps.querier, &info.sender) {
        Err(ContractError::NoMeId {}) => {}
        Err(e) => return Err(e),
        Ok(_) => return Err(ContractError::WalletHasMeId {}),
    }
    let id = query_identity(&deps.querier, &main)?;
    if id.sub_account != info.sender.as_str() {
        return Err(ContractError::NotSubAccount {});
    }
    if !id.active {
        return Err(ContractError::MeIdInactive {});
    }
    if id.kyc_level < cfg.min_kyc_level {
        return Err(ContractError::KycTooLow {
            have: id.kyc_level,
            need: cfg.min_kyc_level,
        });
    }
    WALLET_LINKS.save(deps.storage, &info.sender, &main)?;
    Ok(Response::new()
        .add_attribute("action", "rillo/link_wallet")
        .add_attribute("wallet", info.sender)
        .add_attribute("main", main)
        .add_attribute("did", id.did))
}

fn exec_unlink_wallet(deps: DepsMut, info: MessageInfo) -> Result<Response, ContractError> {
    no_funds(&info)?;
    if !WALLET_LINKS.has(deps.storage, &info.sender) {
        return Err(ContractError::NotSubAccount {});
    }
    WALLET_LINKS.remove(deps.storage, &info.sender);
    Ok(Response::new()
        .add_attribute("action", "rillo/unlink_wallet")
        .add_attribute("wallet", info.sender))
}

// ----- underwriting agent -----

fn exec_set_cap(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    did: String,
    cap: Option<Uint128>,
    reason: String,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let cfg = CONFIG.load(deps.storage)?;
    if info.sender != cfg.underwriter && info.sender != cfg.admin {
        return Err(ContractError::Unauthorized {});
    }
    if did.is_empty() {
        return Err(ContractError::NoMeId {});
    }
    // the reason goes on chain with the change; wasmd rejects an empty attribute
    if reason.trim().is_empty() {
        return Err(ContractError::EmptyReason {});
    }
    let mut rec = load_record(deps.storage, &did, env.block.time)?;
    rec.cap = cap;
    RECORDS.save(deps.storage, &did, &rec)?;
    let reason: String = reason.chars().take(MAX_REASON_LEN).collect();
    Ok(Response::new()
        .add_attribute("action", "rillo/set_cap")
        .add_attribute("did", did)
        .add_attribute("cap", cap.map_or("none".to_string(), |c| c.to_string()))
        .add_attribute("effective_limit", credit_limit(&cfg, &rec))
        .add_attribute("by", info.sender)
        .add_attribute("reason", reason))
}

// ----- admin -----

fn only_admin(cfg: &Config, info: &MessageInfo) -> Result<(), ContractError> {
    if info.sender != cfg.admin {
        return Err(ContractError::Unauthorized {});
    }
    Ok(())
}

fn exec_update_config(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    u: ConfigUpdate,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let mut c = CONFIG.load(deps.storage)?;
    only_admin(&c, &info)?;
    if let Some(v) = u.underwriter {
        c.underwriter = deps.api.addr_validate(&v)?;
    }
    if let Some(v) = u.treasury {
        c.treasury = deps.api.addr_validate(&v)?;
    }
    if let Some(v) = u.min_kyc_level {
        c.min_kyc_level = v;
    }
    if let Some(v) = u.loan_term_secs {
        c.loan_term_secs = v;
    }
    if let Some(v) = u.grace_secs {
        c.grace_secs = v;
    }
    if let Some(v) = u.autorepay_window_secs {
        c.autorepay_window_secs = v;
    }
    if let Some(v) = u.fee_bps {
        c.fee_bps = v;
    }
    if let Some(v) = u.protocol_fee_bps {
        c.protocol_fee_bps = v;
    }
    if let Some(v) = u.junior_weight_bps {
        c.junior_weight_bps = v;
    }
    if let Some(v) = u.min_junior_ratio_bps {
        c.min_junior_ratio_bps = v;
    }
    if let Some(v) = u.limit_ladder {
        c.limit_ladder = v;
    }
    if let Some(v) = u.min_utilization_bps {
        c.min_utilization_bps = v;
    }
    if let Some(v) = u.min_promotion_age_secs {
        c.min_promotion_age_secs = v;
    }
    if let Some(v) = u.promotion_cooldown_secs {
        c.promotion_cooldown_secs = v;
    }
    if let Some(v) = u.max_active_loans {
        c.max_active_loans = v;
    }
    if let Some(v) = u.max_agent_lines {
        c.max_agent_lines = v;
    }
    if let Some(v) = u.line_offer_secs {
        c.line_offer_secs = v;
    }
    if let Some(v) = u.commitment_denom {
        c.commitment_denom = v;
    }
    if let Some(v) = u.commitment_min_amount {
        c.commitment_min_amount = v;
    }
    validate_config(&c)?;
    not_the_contract(&c, &env)?;
    CONFIG.save(deps.storage, &c)?;
    Ok(Response::new().add_attribute("action", "rillo/update_config"))
}

fn exec_set_paused(
    deps: DepsMut,
    info: MessageInfo,
    paused: bool,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let mut c = CONFIG.load(deps.storage)?;
    only_admin(&c, &info)?;
    c.paused = paused;
    CONFIG.save(deps.storage, &c)?;
    // pause only stops new borrowing: repay, withdraw and vault exits stay open
    Ok(Response::new()
        .add_attribute("action", "rillo/set_paused")
        .add_attribute("paused", paused.to_string()))
}

fn exec_propose_admin(
    deps: DepsMut,
    info: MessageInfo,
    admin: String,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let c = CONFIG.load(deps.storage)?;
    only_admin(&c, &info)?;
    let a = deps.api.addr_validate(&admin)?;
    if a == c.underwriter {
        return Err(invalid(
            "the underwriter must be a separate key from the admin",
        ));
    }
    PENDING_ADMIN.save(deps.storage, &a)?;
    Ok(Response::new()
        .add_attribute("action", "rillo/propose_admin")
        .add_attribute("pending", a))
}

fn exec_accept_admin(deps: DepsMut, info: MessageInfo) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let pending = PENDING_ADMIN
        .may_load(deps.storage)?
        .ok_or(ContractError::Unauthorized {})?;
    if pending != info.sender {
        return Err(ContractError::Unauthorized {});
    }
    let mut c = CONFIG.load(deps.storage)?;
    c.admin = pending;
    // the underwriter may have changed since the proposal
    validate_config(&c)?;
    CONFIG.save(deps.storage, &c)?;
    PENDING_ADMIN.remove(deps.storage);
    Ok(Response::new()
        .add_attribute("action", "rillo/accept_admin")
        .add_attribute("admin", c.admin))
}

/// Admin: write off one defaulted loan. While a layer carries unrecovered losses it
/// takes no deposits (exec_deposit), so a default nobody repays would close it for
/// good. Writing the loan off takes its remaining principal off the books as
/// unrecovered (first-loss's claim first, then senior's), so the layers can reopen.
/// The borrower still owes it and stays frozen until it is repaid; anything repaid
/// later is income, shared by both layers by assets (apply_income), so a deposit
/// made after the write-off can't buy the recovery cheaply.
fn exec_write_off(
    deps: DepsMut,
    info: MessageInfo,
    loan_id: u64,
) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let cfg = CONFIG.load(deps.storage)?;
    only_admin(&cfg, &info)?;
    let mut loan = LOANS
        .may_load(deps.storage, loan_id)?
        .ok_or(ContractError::LoanNotFound { id: loan_id })?;
    if loan.status != LoanStatus::Defaulted || loan.written_off {
        return Err(ContractError::LoanNotActive {});
    }
    let mut senior = SENIOR.load(deps.storage)?;
    let mut junior = JUNIOR.load(deps.storage)?;
    let amount = loan.principal_outstanding();
    let j = amount.min(junior.unrecovered_loss);
    junior.unrecovered_loss -= j;
    let s = (amount - j).min(senior.unrecovered_loss);
    senior.unrecovered_loss -= s;
    SENIOR.save(deps.storage, &senior)?;
    JUNIOR.save(deps.storage, &junior)?;
    loan.written_off = true;
    LOANS.save(deps.storage, loan.id, &loan)?;
    Ok(Response::new()
        .add_attribute("action", "rillo/write_off")
        .add_attribute("loan_id", loan.id.to_string())
        .add_attribute("did", &loan.did)
        .add_attribute("first_loss_written_off", j)
        .add_attribute("senior_written_off", s))
}

fn exec_claim_fees(deps: DepsMut, info: MessageInfo) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let cfg = CONFIG.load(deps.storage)?;
    let mut pool = POOL.load(deps.storage)?;
    let amount = pool.protocol_fees;
    if amount.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    pool.protocol_fees = Uint128::zero();
    POOL.save(deps.storage, &pool)?;
    Ok(Response::new()
        .add_message(send(&cfg.treasury, &cfg.denom, amount))
        .add_attribute("action", "rillo/claim_protocol_fees")
        .add_attribute("amount", amount))
}

// =====================================================================
// query
// =====================================================================

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn query(deps: Deps, env: Env, msg: QueryMsg) -> StdResult<Binary> {
    match msg {
        QueryMsg::Config {} => to_json_binary(&CONFIG.load(deps.storage)?),
        QueryMsg::Pool {} => to_json_binary(&query_pool(deps)?),
        QueryMsg::Credit { did } => to_json_binary(&credit_for(deps, &env, &did)?),
        QueryMsg::CreditByAddress { address } => {
            let addr = deps.api.addr_validate(&address)?;
            let id = resolve_identity(deps.storage, &deps.querier, &addr)
                .map_err(|e| cosmwasm_std::StdError::generic_err(e.to_string()))?;
            to_json_binary(&credit_for(deps, &env, &id.did)?)
        }
        QueryMsg::Loan { id } => to_json_binary(&LOANS.load(deps.storage, id)?),
        QueryMsg::LoansByDid {
            did,
            start_after,
            limit,
        } => {
            let limit = limit.unwrap_or(DEFAULT_PAGE).min(MAX_PAGE) as usize;
            let ids: Vec<u64> = LOANS_BY_DID
                .prefix(&did)
                .keys(
                    deps.storage,
                    start_after.map(Bound::exclusive),
                    None,
                    Order::Ascending,
                )
                .take(limit)
                .collect::<StdResult<_>>()?;
            let loans = ids
                .into_iter()
                .map(|i| LOANS.load(deps.storage, i))
                .collect::<StdResult<_>>()?;
            to_json_binary(&LoansResponse { loans })
        }
        QueryMsg::Loans { start_after, limit } => {
            let limit = limit.unwrap_or(DEFAULT_PAGE).min(MAX_PAGE) as usize;
            let loans = LOANS
                .range(
                    deps.storage,
                    start_after.map(Bound::exclusive),
                    None,
                    Order::Ascending,
                )
                .take(limit)
                .map(|r| r.map(|(_, l)| l))
                .collect::<StdResult<_>>()?;
            to_json_binary(&LoansResponse { loans })
        }
        QueryMsg::AgentLine { agent } => {
            let a = deps.api.addr_validate(&agent)?;
            to_json_binary(&LINES.load(deps.storage, &a)?)
        }
        QueryMsg::AgentLinesByDid { did } => {
            let agents: Vec<Addr> = LINES_BY_DID
                .prefix(&did)
                .keys(deps.storage, None, None, Order::Ascending)
                .take(MAX_PAGE as usize)
                .collect::<StdResult<_>>()?;
            let lines = agents
                .iter()
                .map(|a| LINES.load(deps.storage, a))
                .collect::<StdResult<_>>()?;
            let offers = OFFERS
                .prefix(&did)
                .range(deps.storage, None, None, Order::Ascending)
                .take(MAX_PAGE as usize)
                .map(|r| r.map(|(_, o)| o))
                .collect::<StdResult<_>>()?;
            to_json_binary(&AgentLinesResponse { lines, offers })
        }
        QueryMsg::AgentLineOffers { agent, start_after } => {
            // open offers only (lapsed ones are skipped), at most MAX_PAGE, scanning at
            // most MAX_OFFER_SCAN entries; page on with start_after = the last did seen.
            // AgentLineOffer { did, agent } reads one offer directly (audit C4).
            let a = deps.api.addr_validate(&agent)?;
            let start = start_after.as_deref().map(Bound::exclusive);
            let mut offers = vec![];
            for d in OFFERS_BY_AGENT
                .prefix(&a)
                .keys(deps.storage, start, None, Order::Ascending)
                .take(MAX_OFFER_SCAN)
            {
                let o = OFFERS.load(deps.storage, (&d?, &a))?;
                if env.block.time < o.accept_by {
                    offers.push(o);
                    if offers.len() >= MAX_PAGE as usize {
                        break;
                    }
                }
            }
            to_json_binary(&LineOffersResponse { offers })
        }
        QueryMsg::AgentLineOffer { did, agent } => {
            let a = deps.api.addr_validate(&agent)?;
            to_json_binary(&OFFERS.may_load(deps.storage, (&did, &a))?)
        }
        QueryMsg::Lender { address } => {
            let a = deps.api.addr_validate(&address)?;
            let senior = SENIOR.load(deps.storage)?;
            let junior = JUNIOR.load(deps.storage)?;
            let ss = SHARES
                .may_load(deps.storage, (TRANCHE_SENIOR, &a))?
                .unwrap_or_default();
            let js = SHARES
                .may_load(deps.storage, (TRANCHE_JUNIOR, &a))?
                .unwrap_or_default();
            let unlock = |k: u8| -> StdResult<Option<Timestamp>> {
                UNLOCKS_AT.may_load(deps.storage, (k, &a))
            };
            to_json_binary(&LenderResponse {
                senior_unlocks_at: unlock(TRANCHE_SENIOR)?,
                first_loss_unlocks_at: unlock(TRANCHE_JUNIOR)?,
                address: a,
                senior_shares: ss,
                senior_value: assets_for_shares(&senior, ss),
                first_loss_shares: js,
                first_loss_value: assets_for_shares(&junior, js),
            })
        }
        QueryMsg::Vault { did } => {
            to_json_binary(&VAULTS.may_load(deps.storage, &did)?.unwrap_or_default())
        }
        QueryMsg::LinkedWallet { address } => {
            let addr = deps.api.addr_validate(&address)?;
            to_json_binary(&WALLET_LINKS.may_load(deps.storage, &addr)?)
        }
        QueryMsg::Commitment { did } => to_json_binary(&COMMITMENTS.may_load(deps.storage, &did)?),
    }
}

fn share_price(t: &Tranche) -> StdResult<String> {
    // value of 1e6 shares (one deposited unit at launch), in units; checked math, so
    // a huge pool gives an error at worst, never a panic
    let per_share = Decimal::checked_from_ratio(
        t.total_assets.saturating_add(Uint128::new(VIRTUAL_ASSETS)),
        t.total_shares.saturating_add(Uint128::new(VIRTUAL_SHARES)),
    )
    .map_err(|e| StdError::generic_err(e.to_string()))?;
    Ok(per_share
        .checked_mul(Decimal::from_ratio(VIRTUAL_SHARES, 1u128))?
        .to_string())
}

fn query_pool(deps: Deps) -> StdResult<PoolResponse> {
    let cfg = CONFIG.load(deps.storage)?;
    let pool = POOL.load(deps.storage)?;
    let senior = SENIOR.load(deps.storage)?;
    let junior = JUNIOR.load(deps.storage)?;
    let total = senior.total_assets + junior.total_assets;
    let ratio = if total.is_zero() {
        0
    } else {
        // at most 10_000, so the cast is exact
        Uint128::try_from(junior.total_assets.full_mul(10_000u128) / Uint256::from(total))
            .map_or(10_000, |v| v.u128() as u64)
    };
    let open = !cfg.paused
        && junior_ratio_ok(&senior, &junior, cfg.min_junior_ratio_bps)
        && !(cfg.min_junior_ratio_bps > 0 && junior.total_assets.is_zero());
    Ok(PoolResponse {
        senior_share_price: share_price(&senior)?,
        first_loss_share_price: share_price(&junior)?,
        first_loss_ratio_bps: ratio,
        new_loans_open: open,
        pool,
        senior,
        first_loss: junior,
    })
}

fn credit_for(deps: Deps, env: &Env, did: &str) -> StdResult<CreditResponse> {
    let cfg = CONFIG.load(deps.storage)?;
    let rec = load_record(deps.storage, did, env.block.time)?;
    // 0.4.5: the next limit this record can reach. A record its score holds down reaches the
    // tier it already holds first (when the score allows it), not the one above.
    let next = if rec.unresolved_defaults == 0 {
        let usable = crate::score::effective_tier(rec.tier, compute(&rec).score);
        cfg.limit_ladder.get(usable as usize + 1).copied()
    } else {
        None
    };
    // 0.4.3: what Borrow would refuse (PastGrace) shows as nothing available, so an app
    // reading the record sees it; the response's shape stays the one deployed apps parse
    let past_grace = past_grace_loan(deps.storage, &cfg, did, rec.active_loans, env.block.time)?;
    Ok(CreditResponse {
        did: did.to_string(),
        score: compute(&rec),
        limit: credit_limit(&cfg, &rec),
        available: if past_grace.is_some() {
            Uint128::zero()
        } else {
            available_credit(&cfg, &rec)
        },
        next_tier_limit: next,
        next_promotion_after: rec
            .last_promoted_at
            .map(|t| t.plus_seconds(cfg.promotion_cooldown_secs)),
        frozen: rec.unresolved_defaults > 0,
        record: rec,
    })
}
