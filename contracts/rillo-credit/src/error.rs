use cosmwasm_std::{OverflowError, StdError, Uint128};
use cw_utils::PaymentError;
use thiserror::Error;

#[derive(Error, Debug, PartialEq)]
pub enum ContractError {
    #[error("{0}")]
    Std(#[from] StdError),

    #[error("{0}")]
    Overflow(#[from] OverflowError),

    #[error("{0}")]
    Payment(#[from] PaymentError),

    #[error("unauthorized")]
    Unauthorized {},

    #[error("this address has no ME ID")]
    NoMeId {},

    #[error(
        "ME's ID lookup failed ({reason}), so the ME ID can't be confirmed right now; try again"
    )]
    MeIdLookupFailed { reason: String },

    #[error("ME ID is not active")]
    MeIdInactive {},

    #[error("ME does not list this wallet as the sub-account of that address's ME ID")]
    NotSubAccount {},

    #[error("this wallet holds its own ME ID; only a wallet without one can be linked")]
    WalletHasMeId {},

    #[error("ME ID verification level {have} is below the required level {need}")]
    KycTooLow { have: u8, need: u8 },

    #[error("borrowing is paused")]
    Paused {},

    #[error("credit is frozen for this ME ID until defaulted debt is repaid")]
    Frozen {},

    #[error("loan {id} of this ME ID is past due and grace")]
    PastGrace { id: u64 },

    #[error("amount must be greater than zero")]
    ZeroAmount {},

    #[error("requested {requested} exceeds available credit {available}")]
    OverLimit {
        requested: Uint128,
        available: Uint128,
    },

    #[error("too many active loans for this ME ID (max {max})")]
    TooManyLoans { max: u32 },

    #[error("pool has {idle} idle liquidity, {requested} requested")]
    InsufficientLiquidity { idle: Uint128, requested: Uint128 },

    #[error("first-loss layer is below the minimum ratio; new loans are paused")]
    JuniorTooThin {},

    #[error("withdrawal would leave the first-loss layer below the minimum ratio")]
    JuniorLocked {},

    #[error("not enough shares")]
    InsufficientShares {},

    #[error("loan {id} not found")]
    LoanNotFound { id: u64 },

    #[error("loan is not active")]
    LoanNotActive {},

    #[error("loan is not past its grace period yet")]
    NotDefaultable {},

    #[error("agent line not found")]
    LineNotFound {},

    #[error("this line offer has expired; the owner can offer it again")]
    OfferExpired {},

    #[error("agent line is revoked or expired")]
    LineInactive {},

    #[error("this address already has an agent line")]
    LineExists {},

    #[error("too many agent lines for this ME ID (max {max})")]
    TooManyLines { max: u32 },

    #[error("an agent cannot be its owner")]
    SelfAgent {},

    #[error("vault balance is empty")]
    VaultEmpty {},

    #[error("auto-repay is only allowed within the repayment window")]
    OutsideRepayWindow {},

    #[error("fixed deposit does not belong to the sender")]
    DepositNotOwned {},

    #[error("fixed deposit is expired or too small")]
    DepositNotEligible {},

    #[error("a commitment already counts for this ME ID until its deposit unlocks")]
    BoostUsed {},

    #[error("invalid config: {reason}")]
    InvalidConfig { reason: String },

    #[error("this layer has unrecovered losses; deposits reopen once they are recovered")]
    TrancheImpaired {},

    #[error("deposit is locked for one loan term after the last deposit, until {until_secs}")]
    DepositLocked { until_secs: u64 },

    #[error("this senior deposit would take the first-loss layer below its minimum ratio")]
    WouldThinFirstLoss {},

    #[error("loan {id} of the same ME ID is past its grace period: it gets the vault first")]
    EarlierLoanFirst { id: u64 },

    #[error("a cap change needs a reason")]
    EmptyReason {},

    #[error("cannot migrate: {reason}")]
    InvalidMigration { reason: String },

    #[error("ME chain response could not be read: {reason}")]
    BadChainResponse { reason: String },
}
