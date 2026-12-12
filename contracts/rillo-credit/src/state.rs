use cosmwasm_schema::cw_serde;
use cosmwasm_std::{Addr, Timestamp, Uint128};
use cw_storage_plus::{Item, Map};

#[cw_serde]
pub struct Config {
    pub admin: Addr,
    /// The bank denom lent and repaid (USDT on ME Hub is `uusdt`).
    pub denom: String,
    /// The underwriting agent. It can only lower a borrower's ceiling.
    pub underwriter: Addr,
    /// Receives the protocol share of fees.
    pub treasury: Addr,
    /// Minimum ME ID verification level to borrow or open agent lines.
    pub min_kyc_level: u8,
    pub loan_term_secs: u64,
    pub grace_secs: u64,
    /// How long before the due time the repayment agent may pull from a vault.
    pub autorepay_window_secs: u64,
    /// Flat fee per loan, in basis points of principal.
    pub fee_bps: u16,
    /// Share of each fee kept by Rillo, in basis points.
    pub protocol_fee_bps: u16,
    /// Fee weight of first-loss capital relative to senior (10_000 = equal).
    pub junior_weight_bps: u32,
    /// First-loss capital must be at least this share of the pool.
    pub min_junior_ratio_bps: u16,
    /// Credit limits by tier, ascending. Everyone starts at tier 0.
    pub limit_ladder: Vec<Uint128>,
    /// A repaid loan counts toward promotion only if it used at least this
    /// share of the limit at the time (stops dust-loan farming).
    pub min_utilization_bps: u16,
    /// A repayment counts toward promotion only if the loan was outstanding
    /// at least this long. Faster repayments are still on time and still
    /// raise the score; they just do not change the tier.
    pub min_promotion_age_secs: u64,
    /// At most one promotion per this period (measured from the last one).
    pub promotion_cooldown_secs: u64,
    pub max_active_loans: u32,
    pub max_agent_lines: u32,
    /// How long an offered agent line waits for the agent to accept it.
    pub line_offer_secs: u64,
    /// ME fixed deposit that unlocks the commitment bonus (start at tier 1).
    pub commitment_denom: String,
    pub commitment_min_amount: Uint128,
    pub paused: bool,
}

#[cw_serde]
#[derive(Default)]
pub struct Tranche {
    pub total_shares: Uint128,
    pub total_assets: Uint128,
    /// Losses taken and not yet recovered.
    pub unrecovered_loss: Uint128,
}

#[cw_serde]
#[derive(Default)]
pub struct Pool {
    /// USDT sitting in the contract, available to lend or withdraw.
    pub idle: Uint128,
    /// Principal currently out on active loans.
    pub lent: Uint128,
    /// Protocol fees owed to the treasury.
    pub protocol_fees: Uint128,
    /// Total held in repayment vaults (not pool money).
    pub vaults: Uint128,
}

#[cw_serde]
#[derive(Default)]
pub struct CreditRecord {
    pub did: String,
    pub first_seen: Timestamp,
    pub loans_taken: u32,
    pub active_loans: u32,
    pub repaid_on_time: u32,
    pub repaid_late: u32,
    /// Permanent count of defaults. Never decreases.
    pub defaults: u32,
    /// Defaulted loans with debt still unpaid. Credit is frozen while > 0.
    pub unresolved_defaults: u32,
    pub total_borrowed: Uint128,
    pub total_repaid: Uint128,
    /// Principal plus fee still owed across active and defaulted loans.
    pub outstanding: Uint128,
    pub tier: u8,
    /// When the tier last went up (loan promotion or commitment bonus).
    pub last_promoted_at: Option<Timestamp>,
    /// Underwriter-set ceiling (can only lower the ladder limit).
    pub cap: Option<Uint128>,
    pub commitment_verified: bool,
    pub last_activity: Timestamp,
}

/// 0.4.6: which fixed deposit backs a commitment bonus, and until when ME holds it.
#[cw_serde]
pub struct Commitment {
    /// 0 for a commitment verified before 0.4.6, which never stored its deposit
    pub fixed_deposit_id: u64,
    pub locked_until: Timestamp,
}

#[cw_serde]
pub enum LoanStatus {
    Active,
    Repaid,
    Defaulted,
    /// Defaulted, then repaid in full later.
    Recovered,
}

#[cw_serde]
pub struct Loan {
    pub id: u64,
    pub did: String,
    /// The verified human whose ME ID backs the loan.
    pub owner: Addr,
    /// Receives the funds: the owner, or their agent.
    pub recipient: Addr,
    pub agent: Option<Addr>,
    pub principal: Uint128,
    pub fee: Uint128,
    pub repaid: Uint128,
    pub opened_at: Timestamp,
    pub due_at: Timestamp,
    pub closed_at: Option<Timestamp>,
    pub status: LoanStatus,
    /// Limit at the time of borrowing (for the promotion rule).
    pub limit_at_open: Uint128,
    /// Written off by the admin after a default: its loss is no longer carried as
    /// unrecovered, and anything repaid later is income for the lenders.
    #[serde(default)]
    pub written_off: bool,
}

impl Loan {
    pub fn total_due(&self) -> Uint128 {
        self.principal + self.fee
    }
    pub fn owed(&self) -> Uint128 {
        self.total_due().saturating_sub(self.repaid)
    }
    pub fn principal_outstanding(&self) -> Uint128 {
        self.principal.saturating_sub(self.repaid)
    }
}

#[cw_serde]
pub struct AgentLine {
    pub agent: Addr,
    pub owner: Addr,
    pub did: String,
    pub cap: Uint128,
    pub outstanding: Uint128,
    pub expires_at: Option<Timestamp>,
    pub revoked: bool,
    pub opened_at: Timestamp,
}

pub const CONFIG: Item<Config> = Item::new("config");
pub const PENDING_ADMIN: Item<Addr> = Item::new("pending_admin");
pub const POOL: Item<Pool> = Item::new("pool");
pub const SENIOR: Item<Tranche> = Item::new("senior");
pub const JUNIOR: Item<Tranche> = Item::new("junior");
/// (tranche, lender) -> shares
pub const SHARES: Map<(u8, &Addr), Uint128> = Map::new("shares");
pub const RECORDS: Map<&str, CreditRecord> = Map::new("records");
pub const LOANS: Map<u64, Loan> = Map::new("loans");
pub const LOAN_SEQ: Item<u64> = Item::new("loan_seq");
/// (did, loan id) for listing a person's loans
pub const LOANS_BY_DID: Map<(&str, u64), ()> = Map::new("loans_by_did");
/// A line an owner has offered to an agent, waiting for the agent to accept it. Only
/// the named agent can accept, so an offer binds nobody: offers from several owners to
/// the same address can sit side by side, and the agent chooses.
#[cw_serde]
pub struct LineOffer {
    pub agent: Addr,
    pub owner: Addr,
    pub did: String,
    pub cap: Uint128,
    /// When the line itself would expire once live (None: no expiry).
    pub expires_at: Option<Timestamp>,
    pub offered_at: Timestamp,
    /// The agent must accept before this time.
    pub accept_by: Timestamp,
}

/// Live lines only: a line is here once its agent accepted it.
pub const LINES: Map<&Addr, AgentLine> = Map::new("lines");
/// (owner ME ID, agent) -> pending offer
pub const OFFERS: Map<(&str, &Addr), LineOffer> = Map::new("line_offers");
/// (agent, owner ME ID) for listing the offers made to an agent
pub const OFFERS_BY_AGENT: Map<(&Addr, &str), ()> = Map::new("line_offers_by_agent");
pub const LINES_BY_DID: Map<(&str, &Addr), ()> = Map::new("lines_by_did");
pub const VAULTS: Map<&str, Uint128> = Map::new("vaults");
/// 0.4.6: the ME fixed deposit behind an ME ID's commitment bonus. The +30 counts while
/// `locked_until` (the deposit's end_time) is ahead; the entry also marks that the one step up
/// from tier 0 has been used. Separate from `CreditRecord`, whose shape deployed readers parse.
pub const COMMITMENTS: Map<&str, Commitment> = Map::new("commitments");
/// Linked wallet -> the main account whose ME ID lists it as `sub_account` (contract 0.4.0).
pub const WALLET_LINKS: Map<&Addr, Addr> = Map::new("wallet_links");
/// Active loans by (due time in seconds, loan id), so overdue principal is found
/// without scanning every loan.
pub const ACTIVE_BY_DUE: Map<(u64, u64), ()> = Map::new("active_by_due");
/// (tranche, lender) -> when that lender's shares in that layer unlock: one loan
/// term after its last deposit, fixed when the deposit is made.
pub const UNLOCKS_AT: Map<(u8, &Addr), Timestamp> = Map::new("unlocks_at");

pub const TRANCHE_SENIOR: u8 = 0;
pub const TRANCHE_JUNIOR: u8 = 1;
