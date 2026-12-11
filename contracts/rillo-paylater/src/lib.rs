//! A sample integration: a shop's pay-later checkout on ME Hub that lets Rillo decide.
//!
//! The shop pays the seller at checkout from its own float, and the buyer pays the shop back
//! within `term_secs`. Before it fronts anything it reads the buyer's Rillo record with one
//! `credit_by_address` query, so the decision follows the buyer's ME ID, not the wallet:
//! - no ME ID, or a Rillo record with an unpaid default (`frozen`), means no;
//! - the Rillo tier must be at least `min_tier`;
//! - an order can be at most `limit_share_bps` of the credit Rillo has free, and at most `max_order`;
//! - one open order per ME ID here, whichever of its addresses asks.
//!
//! It only reads Rillo: nothing it does changes a Rillo record.

pub mod contract;
pub mod error;
pub mod msg;
pub mod state;

#[cfg(test)]
mod tests;

pub use crate::error::ContractError;
