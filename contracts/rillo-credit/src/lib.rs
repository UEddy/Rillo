// Built as a library by apps that read Rillo (rillo-paylater), the entry-point import goes unused.
#![cfg_attr(feature = "library", allow(unused_imports))]

pub mod contract;
pub mod error;
pub mod meid;
pub mod msg;
pub mod pool;
pub mod score;
pub mod state;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_accept;
#[cfg(test)]
mod tests_after_grace;
#[cfg(test)]
mod tests_attacks;
#[cfg(test)]
mod tests_audit;
#[cfg(test)]
mod tests_audit2;
#[cfg(test)]
mod tests_audit3;
#[cfg(test)]
mod tests_commitment;
#[cfg(test)]
mod tests_lifecycle;
#[cfg(test)]
mod tests_link;
#[cfg(test)]
mod tests_multisig;
#[cfg(test)]
mod tests_overdue;
#[cfg(test)]
mod tests_props;
#[cfg(test)]
mod tests_score_tier;

pub use crate::error::ContractError;
