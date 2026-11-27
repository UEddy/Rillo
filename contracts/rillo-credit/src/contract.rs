use cosmwasm_std::{
    entry_point, to_json_binary, Addr, BankMsg, Binary, Coin, Decimal, Deps, DepsMut, Env,
    MessageInfo, Order, Response, StdResult, Storage, Timestamp, Uint128,
};
use cw_storage_plus::Bound;
use cw_utils::must_pay;

use crate::error::ContractError;
use crate::meid::{query_fixed_deposit, query_identity, require_verified};
use crate::msg::{
    AgentLinesResponse, ConfigUpdate, CreditResponse, ExecuteMsg, InstantiateMsg, LenderResponse,
    LoansResponse, PoolResponse, QueryMsg, TrancheKind,
};
use crate::pool::{
    apply_fee, apply_loss, apply_recovery, assets_for_shares, junior_ratio_ok, shares_for_deposit,
    VIRTUAL_ASSETS, VIRTUAL_SHARES,
};
use crate::score::{available_credit, compute, credit_limit};
use crate::state::{
    AgentLine, Config, CreditRecord, Loan, LoanStatus, Pool, Tranche, CONFIG, JUNIOR, LINES,
    LINES_BY_DID, LOANS, LOANS_BY_DID, LOAN_SEQ, PENDING_ADMIN, POOL, RECORDS, SENIOR, SHARES,
    TRANCHE_JUNIOR, TRANCHE_SENIOR, VAULTS,
};

const CONTRACT_NAME: &str = "crates.io:rillo-credit";
const CONTRACT_VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_REASON_LEN: usize = 280;
const DEFAULT_PAGE: u32 = 30;
const MAX_PAGE: u32 = 100;

// =====================================================================
// instantiate / migrate
// =====================================================================

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn instantiate(
    deps: DepsMut,
    _env: Env,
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
        commitment_denom: msg.commitment_denom,
        commitment_min_amount: msg.commitment_min_amount,
        paused: false,
    };
    validate_config(&cfg)?;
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

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn migrate(deps: DepsMut, _env: Env, _msg: cosmwasm_std::Empty) -> Result<Response, ContractError> {
    cw2::set_contract_version(deps.storage, CONTRACT_NAME, CONTRACT_VERSION)?;
    Ok(Response::new().add_attribute("action", "rillo/migrate"))
}

fn invalid(reason: &str) -> ContractError {
    ContractError::InvalidConfig { reason: reason.to_string() }
}

/// Upper bound for promotion_cooldown_secs: 365 days.
pub const MAX_COOLDOWN_SECS: u64 = 365 * 86_400;

pub fn validate_config(c: &Config) -> Result<(), ContractError> {
    if c.denom.is_empty() {
        return Err(invalid("denom is empty"));
    }
    if c.min_kyc_level == 0 || c.min_kyc_level > 5 {
        return Err(invalid("min_kyc_level must be 1 to 5"));
    }
    if c.loan_term_secs == 0 {
        return Err(invalid("loan_term_secs must be > 0"));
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
        return Err(invalid("limit_ladder must be non-zero and strictly ascending"));
    }
    // Both promotion brakes must be on: 0 would let a same-block repayment
    // promote again (bust-out farming).
    if c.min_promotion_age_secs == 0 || c.min_promotion_age_secs > c.loan_term_secs {
        return Err(invalid("min_promotion_age_secs must be 1 to loan_term_secs"));
    }
    if c.promotion_cooldown_secs == 0 || c.promotion_cooldown_secs > MAX_COOLDOWN_SECS {
        return Err(invalid("promotion_cooldown_secs must be 1 to 31536000 (365 days)"));
    }
    if c.max_active_loans == 0 || c.max_active_loans > 20 {
        return Err(invalid("max_active_loans must be 1 to 20"));
    }
    if c.max_agent_lines > 20 {
        return Err(invalid("max_agent_lines must be <= 20"));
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
        ExecuteMsg::Deposit { tranche } => exec_deposit(deps, info, tranche),
        ExecuteMsg::Withdraw { tranche, shares } => exec_withdraw(deps, info, tranche, shares),
        ExecuteMsg::Borrow { amount } => exec_borrow(deps, env, info, amount),
        ExecuteMsg::Repay { loan_id } => exec_repay(deps, env, info, loan_id),
        ExecuteMsg::VerifyCommitment { fixed_deposit_id } => {
            exec_verify_commitment(deps, env, info, fixed_deposit_id)
        }
        ExecuteMsg::OpenAgentLine { agent, cap, expires_at } => {
            exec_open_line(deps, env, info, agent, cap, expires_at)
        }
        ExecuteMsg::UpdateAgentLine { agent, cap, expires_at } => {
            exec_update_line(deps, env, info, agent, cap, expires_at)
        }
        ExecuteMsg::RevokeAgentLine { agent } => exec_revoke_line(deps, info, agent),
        ExecuteMsg::FundVault {} => exec_fund_vault(deps, info),
        ExecuteMsg::WithdrawVault { amount } => exec_withdraw_vault(deps, info, amount),
        ExecuteMsg::AgentBorrow { amount } => exec_agent_borrow(deps, env, info, amount),
        ExecuteMsg::AutoRepay { loan_id } => exec_auto_repay(deps, env, loan_id),
        ExecuteMsg::MarkDefault { loan_id } => exec_mark_default(deps, env, loan_id),
        ExecuteMsg::SetCap { did, cap, reason } => exec_set_cap(deps, env, info, did, cap, reason),
        ExecuteMsg::UpdateConfig { config } => exec_update_config(deps, info, config),
        ExecuteMsg::SetPaused { paused } => exec_set_paused(deps, info, paused),
        ExecuteMsg::ProposeAdmin { admin } => exec_propose_admin(deps, info, admin),
        ExecuteMsg::AcceptAdmin {} => exec_accept_admin(deps, info),
        ExecuteMsg::ClaimProtocolFees {} => exec_claim_fees(deps),
    }
}

fn no_funds(info: &MessageInfo) -> Result<(), ContractError> {
    cw_utils::nonpayable(info)?;
    Ok(())
}

fn send(to: &Addr, denom: &str, amount: Uint128) -> BankMsg {
    BankMsg::Send {
        to_address: to.to_string(),
        amount: vec![Coin { denom: denom.to_string(), amount }],
    }
}

fn load_record(store: &dyn Storage, did: &str, now: Timestamp) -> StdResult<CreditRecord> {
    Ok(RECORDS.may_load(store, did)?.unwrap_or_else(|| CreditRecord {
        did: did.to_string(),
        first_seen: now,
        last_activity: now,
        ..Default::default()
    }))
}

fn tranche_item(t: &TrancheKind) -> (u8, &'static cw_storage_plus::Item<'static, Tranche>, &'static str) {
    match t {
        TrancheKind::Senior => (TRANCHE_SENIOR, &SENIOR, "senior"),
        TrancheKind::FirstLoss => (TRANCHE_JUNIOR, &JUNIOR, "first_loss"),
    }
}

// ----- lenders -----

fn exec_deposit(deps: DepsMut, info: MessageInfo, tranche: TrancheKind) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    let amount = must_pay(&info, &cfg.denom)?;
    let (key, item, name) = tranche_item(&tranche);
    let mut t = item.load(deps.storage)?;
    let shares = shares_for_deposit(&t, amount);
    if shares.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    t.total_shares += shares;
    t.total_assets += amount;
    item.save(deps.storage, &t)?;
    SHARES.update(deps.storage, (key, &info.sender), |s| -> StdResult<_> {
        Ok(s.unwrap_or_default() + shares)
    })?;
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

fn exec_withdraw(
    deps: DepsMut,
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
    let held = SHARES.may_load(deps.storage, (key, &info.sender))?.unwrap_or_default();
    if shares > held {
        return Err(ContractError::InsufficientShares {});
    }
    let mut t = item.load(deps.storage)?;
    let assets = assets_for_shares(&t, shares).min(t.total_assets);
    if assets.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    let mut pool = POOL.load(deps.storage)?;
    if assets > pool.idle {
        return Err(ContractError::InsufficientLiquidity { idle: pool.idle, requested: assets });
    }
    t.total_shares -= shares;
    t.total_assets -= assets;
    if matches!(tranche, TrancheKind::FirstLoss) && !pool.lent.is_zero() {
        let senior = SENIOR.load(deps.storage)?;
        if !junior_ratio_ok(&senior, &t, cfg.min_junior_ratio_bps) {
            return Err(ContractError::JuniorLocked {});
        }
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
    if rec.active_loans >= cfg.max_active_loans {
        return Err(ContractError::TooManyLoans { max: cfg.max_active_loans });
    }
    let fee = amount.multiply_ratio(cfg.fee_bps as u128, 10_000u128);
    let limit = credit_limit(cfg, &rec);
    let available = available_credit(cfg, &rec);
    // the limit covers what the borrower will owe, fee included
    if amount + fee > available {
        return Err(ContractError::OverLimit { requested: amount + fee, available });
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
        return Err(ContractError::InsufficientLiquidity { idle: pool.idle, requested: amount });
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
    };
    LOANS.save(deps.storage, id, &loan)?;
    LOANS_BY_DID.save(deps.storage, (ctx.did, id), &())?;

    rec.loans_taken += 1;
    rec.active_loans += 1;
    rec.total_borrowed += amount;
    rec.outstanding += amount + fee;
    rec.last_activity = now;
    RECORDS.save(deps.storage, ctx.did, &rec)?;
    Ok((loan, rec))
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

fn exec_borrow(deps: DepsMut, env: Env, info: MessageInfo, amount: Uint128) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let cfg = CONFIG.load(deps.storage)?;
    let id = require_verified(&deps.querier, &info.sender, cfg.min_kyc_level)?;
    let (loan, _) = open_loan(
        deps,
        &env,
        &cfg,
        BorrowCtx { did: &id.did, owner: info.sender.clone(), recipient: info.sender, agent: None },
        amount,
    )?;
    Ok(loan_response("rillo/borrow", &cfg, &loan))
}

fn exec_agent_borrow(mut deps: DepsMut, env: Env, info: MessageInfo, amount: Uint128) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let cfg = CONFIG.load(deps.storage)?;
    let mut line = LINES.may_load(deps.storage, &info.sender)?.ok_or(ContractError::LineNotFound {})?;
    if line.revoked || line.expires_at.map_or(false, |e| env.block.time >= e) {
        return Err(ContractError::LineInactive {});
    }
    // the owner must still be a verified human holding the same ME ID
    let owner_id = require_verified(&deps.querier, &line.owner, cfg.min_kyc_level)?;
    if owner_id.did != line.did {
        return Err(ContractError::LineInactive {});
    }
    let line_room = line.cap.saturating_sub(line.outstanding);
    if amount > line_room {
        return Err(ContractError::OverLimit { requested: amount, available: line_room });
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
}

/// Why an on-time repayment did or did not raise the tier.
fn promotion_check(cfg: &Config, rec: &CreditRecord, loan: &Loan, now: Timestamp) -> &'static str {
    let top = (cfg.limit_ladder.len() - 1) as u8;
    if rec.tier >= top {
        return "top_tier";
    }
    let used_enough =
        loan.principal.full_mul(10_000u128) >= loan.limit_at_open.full_mul(cfg.min_utilization_bps as u128);
    if !used_enough {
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
    "promoted"
}

/// Apply `amount` to a loan. Principal is paid first, then the fee.
fn apply_payment(
    store: &mut dyn Storage,
    cfg: &Config,
    now: Timestamp,
    loan: &mut Loan,
    amount: Uint128,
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
    if was_defaulted {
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
    if closed {
        loan.closed_at = Some(now);
        if was_defaulted {
            loan.status = LoanStatus::Recovered;
            rec.unresolved_defaults = rec.unresolved_defaults.saturating_sub(1);
        } else {
            loan.status = LoanStatus::Repaid;
            rec.active_loans = rec.active_loans.saturating_sub(1);
            if on_time {
                // on time always counts for the score; the tier needs more
                rec.repaid_on_time += 1;
                promotion = promotion_check(cfg, &rec, loan, now);
                if promotion == "promoted" {
                    rec.tier += 1;
                    rec.last_promoted_at = Some(now);
                }
            } else {
                rec.repaid_late += 1;
                rec.tier = rec.tier.saturating_sub(1);
            }
        }
    }
    RECORDS.save(store, &loan.did, &rec)?;
    LOANS.save(store, loan.id, loan)?;
    Ok(PaymentOutcome { applied: pay, refund, closed, on_time, promotion })
}

fn payment_attrs(resp: Response, loan: &Loan, out: &PaymentOutcome, store: &dyn Storage) -> StdResult<Response> {
    let rec = RECORDS.load(store, &loan.did)?;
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

fn exec_repay(deps: DepsMut, env: Env, info: MessageInfo, loan_id: u64) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    let amount = must_pay(&info, &cfg.denom)?;
    let mut loan = LOANS.may_load(deps.storage, loan_id)?.ok_or(ContractError::LoanNotFound { id: loan_id })?;
    let out = apply_payment(deps.storage, &cfg, env.block.time, &mut loan, amount)?;
    let mut resp = Response::new().add_attribute("action", "rillo/repay").add_attribute("payer", &info.sender);
    if !out.refund.is_zero() {
        resp = resp.add_message(send(&info.sender, &cfg.denom, out.refund)).add_attribute("refund", out.refund);
    }
    Ok(payment_attrs(resp, &loan, &out, deps.storage)?)
}

fn exec_auto_repay(deps: DepsMut, env: Env, loan_id: u64) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    let mut loan = LOANS.may_load(deps.storage, loan_id)?.ok_or(ContractError::LoanNotFound { id: loan_id })?;
    let now = env.block.time;
    match loan.status {
        LoanStatus::Active => {
            if now.plus_seconds(cfg.autorepay_window_secs) < loan.due_at {
                return Err(ContractError::OutsideRepayWindow {});
            }
        }
        LoanStatus::Defaulted => {}
        _ => return Err(ContractError::LoanNotActive {}),
    }
    let bal = VAULTS.may_load(deps.storage, &loan.did)?.unwrap_or_default();
    if bal.is_zero() {
        return Err(ContractError::VaultEmpty {});
    }
    let pay = bal.min(loan.owed());
    VAULTS.save(deps.storage, &loan.did, &(bal - pay))?;
    let mut pool = POOL.load(deps.storage)?;
    pool.vaults -= pay;
    POOL.save(deps.storage, &pool)?;
    let out = apply_payment(deps.storage, &cfg, now, &mut loan, pay)?;
    let resp = Response::new().add_attribute("action", "rillo/auto_repay");
    Ok(payment_attrs(resp, &loan, &out, deps.storage)?)
}

fn exec_mark_default(deps: DepsMut, env: Env, loan_id: u64) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    let mut loan = LOANS.may_load(deps.storage, loan_id)?.ok_or(ContractError::LoanNotFound { id: loan_id })?;
    if loan.status != LoanStatus::Active {
        return Err(ContractError::LoanNotActive {});
    }
    let now = env.block.time;
    if now <= loan.due_at.plus_seconds(cfg.grace_secs) {
        return Err(ContractError::NotDefaultable {});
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
    let id = require_verified(&deps.querier, &info.sender, cfg.min_kyc_level)?;
    let now = env.block.time;
    let mut rec = load_record(deps.storage, &id.did, now)?;
    if rec.commitment_verified {
        return Err(ContractError::BoostUsed {});
    }
    let fd = query_fixed_deposit(&deps.querier, &info.sender, fixed_deposit_id)?;
    // ME's FixedDeposit query looks up by id only and ignores the address,
    // so ownership must be checked here.
    if fd.account != info.sender.as_str() {
        return Err(ContractError::DepositNotOwned {});
    }
    if fd.end <= now || fd.principal.denom != cfg.commitment_denom || fd.principal.amount < cfg.commitment_min_amount {
        return Err(ContractError::DepositNotEligible {});
    }
    rec.commitment_verified = true;
    if rec.tier == 0 && cfg.limit_ladder.len() > 1 && rec.unresolved_defaults == 0 {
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
        .add_attribute("tier", rec.tier.to_string())
        .add_attribute("score", compute(&rec).score.to_string()))
}

// ----- agent lines -----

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
    let owner_id = require_verified(&deps.querier, &info.sender, cfg.min_kyc_level)?;
    let agent = deps.api.addr_validate(&agent)?;
    if agent == info.sender || agent == env.contract.address {
        return Err(ContractError::SelfAgent {});
    }
    if cap.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    if expires_at.map_or(false, |e| e <= env.block.time) {
        return Err(ContractError::LineInactive {});
    }
    if let Some(old) = LINES.may_load(deps.storage, &agent)? {
        // an address can serve only one owner; it frees up once revoked and settled
        if !old.revoked || !old.outstanding.is_zero() {
            return Err(ContractError::LineExists {});
        }
        LINES_BY_DID.remove(deps.storage, (&old.did, &agent));
    }
    let active = LINES_BY_DID
        .prefix(&owner_id.did)
        .keys(deps.storage, None, None, Order::Ascending)
        .filter_map(|k| k.ok())
        .filter(|a| LINES.may_load(deps.storage, a).ok().flatten().map_or(false, |l| !l.revoked))
        .count() as u32;
    if active >= cfg.max_agent_lines {
        return Err(ContractError::TooManyLines { max: cfg.max_agent_lines });
    }
    let line = AgentLine {
        agent: agent.clone(),
        owner: info.sender.clone(),
        did: owner_id.did.clone(),
        cap,
        outstanding: Uint128::zero(),
        expires_at,
        revoked: false,
        opened_at: env.block.time,
    };
    LINES.save(deps.storage, &agent, &line)?;
    LINES_BY_DID.save(deps.storage, (&owner_id.did, &agent), &())?;
    Ok(Response::new()
        .add_attribute("action", "rillo/open_agent_line")
        .add_attribute("did", owner_id.did)
        .add_attribute("owner", info.sender)
        .add_attribute("agent", agent)
        .add_attribute("cap", cap))
}

fn load_owned_line(deps: &DepsMut, info: &MessageInfo, agent: &str) -> Result<(Addr, AgentLine), ContractError> {
    let agent = deps.api.addr_validate(agent)?;
    let line = LINES.may_load(deps.storage, &agent)?.ok_or(ContractError::LineNotFound {})?;
    if line.owner != info.sender {
        return Err(ContractError::Unauthorized {});
    }
    Ok((agent, line))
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
    let (agent, mut line) = load_owned_line(&deps, &info, &agent)?;
    if line.revoked {
        return Err(ContractError::LineInactive {});
    }
    if expires_at.map_or(false, |e| e <= env.block.time) {
        return Err(ContractError::LineInactive {});
    }
    line.cap = cap;
    line.expires_at = expires_at;
    LINES.save(deps.storage, &agent, &line)?;
    Ok(Response::new()
        .add_attribute("action", "rillo/update_agent_line")
        .add_attribute("agent", agent)
        .add_attribute("cap", cap))
}

fn exec_revoke_line(deps: DepsMut, info: MessageInfo, agent: String) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let (agent, mut line) = load_owned_line(&deps, &info, &agent)?;
    line.revoked = true;
    LINES.save(deps.storage, &agent, &line)?;
    Ok(Response::new()
        .add_attribute("action", "rillo/revoke_agent_line")
        .add_attribute("agent", agent)
        .add_attribute("outstanding", line.outstanding))
}

// ----- repayment vault -----

fn exec_fund_vault(deps: DepsMut, info: MessageInfo) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    let amount = must_pay(&info, &cfg.denom)?;
    let id = require_verified(&deps.querier, &info.sender, cfg.min_kyc_level)?;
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

fn exec_withdraw_vault(deps: DepsMut, info: MessageInfo, amount: Uint128) -> Result<Response, ContractError> {
    no_funds(&info)?;
    if amount.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    let cfg = CONFIG.load(deps.storage)?;
    // any active ME ID may withdraw its own vault, regardless of level
    let id = query_identity(&deps.querier, &info.sender)?;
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

fn exec_update_config(deps: DepsMut, info: MessageInfo, u: ConfigUpdate) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let mut c = CONFIG.load(deps.storage)?;
    only_admin(&c, &info)?;
    if let Some(v) = u.underwriter { c.underwriter = deps.api.addr_validate(&v)?; }
    if let Some(v) = u.treasury { c.treasury = deps.api.addr_validate(&v)?; }
    if let Some(v) = u.min_kyc_level { c.min_kyc_level = v; }
    if let Some(v) = u.loan_term_secs { c.loan_term_secs = v; }
    if let Some(v) = u.grace_secs { c.grace_secs = v; }
    if let Some(v) = u.autorepay_window_secs { c.autorepay_window_secs = v; }
    if let Some(v) = u.fee_bps { c.fee_bps = v; }
    if let Some(v) = u.protocol_fee_bps { c.protocol_fee_bps = v; }
    if let Some(v) = u.junior_weight_bps { c.junior_weight_bps = v; }
    if let Some(v) = u.min_junior_ratio_bps { c.min_junior_ratio_bps = v; }
    if let Some(v) = u.limit_ladder { c.limit_ladder = v; }
    if let Some(v) = u.min_utilization_bps { c.min_utilization_bps = v; }
    if let Some(v) = u.min_promotion_age_secs { c.min_promotion_age_secs = v; }
    if let Some(v) = u.promotion_cooldown_secs { c.promotion_cooldown_secs = v; }
    if let Some(v) = u.max_active_loans { c.max_active_loans = v; }
    if let Some(v) = u.max_agent_lines { c.max_agent_lines = v; }
    if let Some(v) = u.commitment_denom { c.commitment_denom = v; }
    if let Some(v) = u.commitment_min_amount { c.commitment_min_amount = v; }
    validate_config(&c)?;
    CONFIG.save(deps.storage, &c)?;
    Ok(Response::new().add_attribute("action", "rillo/update_config"))
}

fn exec_set_paused(deps: DepsMut, info: MessageInfo, paused: bool) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let mut c = CONFIG.load(deps.storage)?;
    only_admin(&c, &info)?;
    c.paused = paused;
    CONFIG.save(deps.storage, &c)?;
    // pause only stops new borrowing: repay, withdraw and vault exits stay open
    Ok(Response::new().add_attribute("action", "rillo/set_paused").add_attribute("paused", paused.to_string()))
}

fn exec_propose_admin(deps: DepsMut, info: MessageInfo, admin: String) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let c = CONFIG.load(deps.storage)?;
    only_admin(&c, &info)?;
    let a = deps.api.addr_validate(&admin)?;
    PENDING_ADMIN.save(deps.storage, &a)?;
    Ok(Response::new().add_attribute("action", "rillo/propose_admin").add_attribute("pending", a))
}

fn exec_accept_admin(deps: DepsMut, info: MessageInfo) -> Result<Response, ContractError> {
    no_funds(&info)?;
    let pending = PENDING_ADMIN.may_load(deps.storage)?.ok_or(ContractError::Unauthorized {})?;
    if pending != info.sender {
        return Err(ContractError::Unauthorized {});
    }
    let mut c = CONFIG.load(deps.storage)?;
    c.admin = pending;
    CONFIG.save(deps.storage, &c)?;
    PENDING_ADMIN.remove(deps.storage);
    Ok(Response::new().add_attribute("action", "rillo/accept_admin").add_attribute("admin", c.admin))
}

fn exec_claim_fees(deps: DepsMut) -> Result<Response, ContractError> {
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
            let id = query_identity(&deps.querier, &addr)
                .map_err(|e| cosmwasm_std::StdError::generic_err(e.to_string()))?;
            to_json_binary(&credit_for(deps, &env, &id.did)?)
        }
        QueryMsg::Loan { id } => to_json_binary(&LOANS.load(deps.storage, id)?),
        QueryMsg::LoansByDid { did, start_after, limit } => {
            let limit = limit.unwrap_or(DEFAULT_PAGE).min(MAX_PAGE) as usize;
            let ids: Vec<u64> = LOANS_BY_DID
                .prefix(&did)
                .keys(deps.storage, start_after.map(Bound::exclusive), None, Order::Ascending)
                .take(limit)
                .collect::<StdResult<_>>()?;
            let loans = ids.into_iter().map(|i| LOANS.load(deps.storage, i)).collect::<StdResult<_>>()?;
            to_json_binary(&LoansResponse { loans })
        }
        QueryMsg::Loans { start_after, limit } => {
            let limit = limit.unwrap_or(DEFAULT_PAGE).min(MAX_PAGE) as usize;
            let loans = LOANS
                .range(deps.storage, start_after.map(Bound::exclusive), None, Order::Ascending)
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
            let lines = agents.iter().map(|a| LINES.load(deps.storage, a)).collect::<StdResult<_>>()?;
            to_json_binary(&AgentLinesResponse { lines })
        }
        QueryMsg::Lender { address } => {
            let a = deps.api.addr_validate(&address)?;
            let senior = SENIOR.load(deps.storage)?;
            let junior = JUNIOR.load(deps.storage)?;
            let ss = SHARES.may_load(deps.storage, (TRANCHE_SENIOR, &a))?.unwrap_or_default();
            let js = SHARES.may_load(deps.storage, (TRANCHE_JUNIOR, &a))?.unwrap_or_default();
            to_json_binary(&LenderResponse {
                address: a,
                senior_shares: ss,
                senior_value: assets_for_shares(&senior, ss),
                first_loss_shares: js,
                first_loss_value: assets_for_shares(&junior, js),
            })
        }
        QueryMsg::Vault { did } => to_json_binary(&VAULTS.may_load(deps.storage, &did)?.unwrap_or_default()),
    }
}

fn share_price(t: &Tranche) -> String {
    // value of 1 whole share unit expressed per 1e6 shares
    Decimal::from_ratio(
        (t.total_assets + Uint128::new(VIRTUAL_ASSETS)).u128() * VIRTUAL_SHARES,
        (t.total_shares + Uint128::new(VIRTUAL_SHARES)).u128(),
    )
    .to_string()
}

fn query_pool(deps: Deps) -> StdResult<PoolResponse> {
    let cfg = CONFIG.load(deps.storage)?;
    let pool = POOL.load(deps.storage)?;
    let senior = SENIOR.load(deps.storage)?;
    let junior = JUNIOR.load(deps.storage)?;
    let total = senior.total_assets + junior.total_assets;
    let ratio = if total.is_zero() { 0 } else { (junior.total_assets.u128() * 10_000 / total.u128()) as u64 };
    let open = !cfg.paused
        && junior_ratio_ok(&senior, &junior, cfg.min_junior_ratio_bps)
        && !(cfg.min_junior_ratio_bps > 0 && junior.total_assets.is_zero());
    Ok(PoolResponse {
        senior_share_price: share_price(&senior),
        first_loss_share_price: share_price(&junior),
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
    let next = if rec.unresolved_defaults == 0 {
        cfg.limit_ladder.get(rec.tier as usize + 1).copied()
    } else {
        None
    };
    Ok(CreditResponse {
        did: did.to_string(),
        score: compute(&rec),
        limit: credit_limit(&cfg, &rec),
        available: available_credit(&cfg, &rec),
        next_tier_limit: next,
        next_promotion_after: rec.last_promoted_at.map(|t| t.plus_seconds(cfg.promotion_cooldown_secs)),
        frozen: rec.unresolved_defaults > 0,
        record: rec,
    })
}
