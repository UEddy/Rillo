use cosmwasm_std::{StdError, Uint128};
use cw_utils::PaymentError;
use thiserror::Error;

#[derive(Error, Debug, PartialEq)]
pub enum ContractError {
    #[error("{0}")]
    Std(#[from] StdError),

    #[error("{0}")]
    Payment(#[from] PaymentError),

    #[error("unauthorized")]
    Unauthorized {},

    #[error("invalid config: {0}")]
    InvalidConfig(String),

    #[error("Rillo has no record to go on for this address: {0}")]
    NoRilloRecord(String),

    #[error(
        "Rillo shows an unpaid default for this ME ID, so pay later is off until it is repaid"
    )]
    Frozen {},

    #[error("Rillo tier {have} is below this shop's tier {need}")]
    TierTooLow { have: u8, need: u8 },

    #[error("order {asked} is over this ME ID's pay-later limit here, {max}")]
    OverLimit { asked: Uint128, max: Uint128 },

    #[error("this ME ID already has open order {id} here; pay it first")]
    OrderOpen { id: u64 },

    #[error("this ME ID's order {id} here is overdue; pay it first")]
    OrderOverdue { id: u64 },

    #[error("the shop's float has {have}, not enough for {need}")]
    FloatTooLow { have: Uint128, need: Uint128 },

    #[error("Rillo shows no free credit for this ME ID right now")]
    NoFreeCredit {},

    #[error("the order reference must be 1 to 64 characters")]
    BadReference {},

    #[error("amount must be more than zero")]
    ZeroAmount {},

    #[error("order {id} is already paid")]
    AlreadyPaid { id: u64 },

    #[error("order {id} is {owed}; pay exactly that, not {sent}")]
    WrongAmount {
        id: u64,
        owed: Uint128,
        sent: Uint128,
    },
}
