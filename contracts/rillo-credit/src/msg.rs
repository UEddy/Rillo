use cosmwasm_schema::{cw_serde, QueryResponses};
use cosmwasm_std::{Addr, Timestamp, Uint128};

use crate::score::ScoreBreakdown;
use crate::state::{AgentLine, Config, CreditRecord, LineOffer, Loan, Pool, Tranche};

#[cw_serde]
pub struct InstantiateMsg {
    pub admin: Option<String>,
    pub denom: String,
    pub underwriter: String,
    pub treasury: String,
    pub min_kyc_level: u8,
    pub loan_term_secs: u64,
    pub grace_secs: u64,
    pub autorepay_window_secs: u64,
    pub fee_bps: u16,
    pub protocol_fee_bps: u16,
    pub junior_weight_bps: u32,
    pub min_junior_ratio_bps: u16,
    pub limit_ladder: Vec<Uint128>,
    pub min_utilization_bps: u16,
    /// A repayment counts toward promotion only if the loan was outstanding
    /// at least this long.
    pub min_promotion_age_secs: u64,
    /// At most one promotion per this period.
    pub promotion_cooldown_secs: u64,
    pub max_active_loans: u32,
    pub max_agent_lines: u32,
    /// How long an offered agent line waits for the agent to accept it.
    pub line_offer_secs: u64,
    pub commitment_denom: String,
    pub commitment_min_amount: Uint128,
}

#[cw_serde]
pub enum TrancheKind {
    Senior,
    FirstLoss,
}

#[cw_serde]
pub enum ExecuteMsg {
    // ----- lenders -----
    /// Deposit USDT into the senior or first-loss layer.
    Deposit {
        tranche: TrancheKind,
    },
    /// Burn shares for USDT from idle liquidity.
    Withdraw {
        tranche: TrancheKind,
        shares: Uint128,
    },

    // ----- verified humans -----
    /// Borrow against your own ME ID. Funds go to you.
    Borrow {
        amount: Uint128,
    },
    /// Repay any loan (anyone may repay; excess is refunded).
    Repay {
        loan_id: u64,
    },
    /// Prove a locked ME fixed deposit you own; unlocks the commitment bonus.
    VerifyCommitment {
        fixed_deposit_id: u64,
    },
    /// Give an AI agent a capped, revocable credit line backed by your ME ID.
    OpenAgentLine {
        agent: String,
        cap: Uint128,
        expires_at: Option<Timestamp>,
    },
    UpdateAgentLine {
        agent: String,
        cap: Uint128,
        expires_at: Option<Timestamp>,
    },
    RevokeAgentLine {
        agent: String,
    },
    /// The agent accepts the pending offer from the ME ID `did`: the line goes live.
    AcceptAgentLine {
        did: String,
    },
    /// The agent turns down the pending offer from the ME ID `did`.
    RejectAgentLine {
        did: String,
    },
    /// The owner (whoever holds the ME ID now) withdraws its pending offer to `agent`.
    CancelAgentLine {
        agent: String,
    },
    /// Top up your repayment vault. Vault funds can only repay your loans
    /// or come back to you.
    FundVault {},
    WithdrawVault {
        amount: Uint128,
    },
    /// Sent by the EVM wallet ME binds to an ME ID (x/kyc sub-account): from then on this
    /// wallet borrows, repays and reads on that ME ID's one credit record. `main` is the
    /// ME ID's address. Checked on chain now and on every later use.
    LinkWallet {
        main: String,
    },
    /// The linked wallet removes its own link.
    UnlinkWallet {},

    // ----- agents -----
    /// An agent borrows on its line. Debt is recorded against the owner's ME ID.
    AgentBorrow {
        amount: Uint128,
    },
    /// The repayment agent pays a loan from its owner's vault near the due time.
    AutoRepay {
        loan_id: u64,
    },
    /// Anyone may mark a loan as defaulted after due + grace.
    MarkDefault {
        loan_id: u64,
    },

    // ----- underwriting agent -----
    /// Lower (or clear) a borrower's ceiling. Can never lift it above the
    /// ladder limit the contract computes.
    SetCap {
        did: String,
        cap: Option<Uint128>,
        reason: String,
    },

    // ----- admin -----
    UpdateConfig {
        config: ConfigUpdate,
    },
    SetPaused {
        paused: bool,
    },
    ProposeAdmin {
        admin: String,
    },
    AcceptAdmin {},
    ClaimProtocolFees {},
    /// Write off a defaulted loan's loss, so the layers it hit take deposits again.
    /// Anything repaid on it later is shared by both layers as income.
    WriteOff {
        loan_id: u64,
    },
}

#[cw_serde]
#[derive(Default)]
pub struct ConfigUpdate {
    pub underwriter: Option<String>,
    pub treasury: Option<String>,
    pub min_kyc_level: Option<u8>,
    pub loan_term_secs: Option<u64>,
    pub grace_secs: Option<u64>,
    pub autorepay_window_secs: Option<u64>,
    pub fee_bps: Option<u16>,
    pub protocol_fee_bps: Option<u16>,
    pub junior_weight_bps: Option<u32>,
    pub min_junior_ratio_bps: Option<u16>,
    pub limit_ladder: Option<Vec<Uint128>>,
    pub min_utilization_bps: Option<u16>,
    pub min_promotion_age_secs: Option<u64>,
    pub promotion_cooldown_secs: Option<u64>,
    pub max_active_loans: Option<u32>,
    pub max_agent_lines: Option<u32>,
    pub line_offer_secs: Option<u64>,
    pub commitment_denom: Option<String>,
    pub commitment_min_amount: Option<Uint128>,
}

#[cw_serde]
#[derive(QueryResponses)]
pub enum QueryMsg {
    #[returns(Config)]
    Config {},
    #[returns(PoolResponse)]
    Pool {},
    /// Credit profile by ME ID.
    #[returns(CreditResponse)]
    Credit { did: String },
    /// Credit profile by address: resolves the ME ID on-chain first.
    #[returns(CreditResponse)]
    CreditByAddress { address: String },
    #[returns(Loan)]
    Loan { id: u64 },
    #[returns(LoansResponse)]
    LoansByDid {
        did: String,
        start_after: Option<u64>,
        limit: Option<u32>,
    },
    #[returns(LoansResponse)]
    Loans {
        start_after: Option<u64>,
        limit: Option<u32>,
    },
    #[returns(AgentLine)]
    AgentLine { agent: String },
    #[returns(AgentLinesResponse)]
    AgentLinesByDid { did: String },
    /// Open (not lapsed) offers made to an agent address, for the agent to accept or
    /// reject; ordered by ME ID, at most 100, page on with `start_after` (an ME ID).
    #[returns(LineOffersResponse)]
    AgentLineOffers {
        agent: String,
        start_after: Option<String>,
    },
    /// One offer, by the offering ME ID and the agent; null if there is none (it may
    /// have lapsed: compare `accept_by` with the block time).
    #[returns(Option<LineOffer>)]
    AgentLineOffer { did: String, agent: String },
    #[returns(LenderResponse)]
    Lender { address: String },
    #[returns(Uint128)]
    Vault { did: String },
    /// The main account a wallet is linked to (null if none). The link counts only while
    /// ME still lists the wallet as that ME ID's sub-account.
    #[returns(Option<Addr>)]
    LinkedWallet { address: String },
    /// 0.4.6: the fixed deposit behind this ME ID's commitment bonus and until when it counts
    /// (null if it never verified one).
    #[returns(Option<crate::state::Commitment>)]
    Commitment { did: String },
}

#[cw_serde]
pub struct PoolResponse {
    pub pool: Pool,
    pub senior: Tranche,
    pub first_loss: Tranche,
    pub senior_share_price: String,
    pub first_loss_share_price: String,
    pub first_loss_ratio_bps: u64,
    pub new_loans_open: bool,
}

#[cw_serde]
pub struct CreditResponse {
    pub did: String,
    pub record: CreditRecord,
    pub score: ScoreBreakdown,
    pub limit: Uint128,
    pub available: Uint128,
    pub next_tier_limit: Option<Uint128>,
    /// Earliest time the promotion cooldown allows the next promotion
    /// (None: no promotion yet, so no cooldown is running).
    pub next_promotion_after: Option<Timestamp>,
    pub frozen: bool,
}

#[cw_serde]
pub struct LoansResponse {
    pub loans: Vec<Loan>,
}

#[cw_serde]
pub struct AgentLinesResponse {
    pub lines: Vec<AgentLine>,
    /// Offers from this ME ID still waiting for their agent to accept.
    pub offers: Vec<LineOffer>,
}

#[cw_serde]
pub struct LineOffersResponse {
    pub offers: Vec<LineOffer>,
}

#[cw_serde]
pub struct LenderResponse {
    pub address: Addr,
    pub senior_shares: Uint128,
    pub senior_value: Uint128,
    pub first_loss_shares: Uint128,
    pub first_loss_value: Uint128,
    /// When this lender's senior shares can be withdrawn (one loan term after its
    /// last senior deposit); None if it never deposited.
    pub senior_unlocks_at: Option<Timestamp>,
    pub first_loss_unlocks_at: Option<Timestamp>,
}
