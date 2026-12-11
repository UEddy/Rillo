use cosmwasm_schema::cw_serde;
use cosmwasm_std::{Addr, Timestamp, Uint128};
use cw_storage_plus::{Item, Map};

#[cw_serde]
pub struct Config {
    /// The shop: funds the float and can take it back.
    pub owner: Addr,
    /// The Rillo contract whose records decide.
    pub rillo: Addr,
    /// Rillo's lending denom; the float and every order use it too.
    pub denom: String,
    /// Where the price goes at checkout.
    pub seller: Addr,
    /// How long a buyer has to pay an order back.
    pub term_secs: u64,
    /// Lowest Rillo tier this shop accepts.
    pub min_tier: u8,
    /// An order can be at most this share of the credit Rillo has free for the ME ID.
    pub limit_share_bps: u16,
    /// And never more than this.
    pub max_order: Uint128,
}

#[cw_serde]
pub struct Order {
    pub id: u64,
    /// The buyer's ME ID, from Rillo. Orders are keyed by it, not by the address.
    pub did: String,
    pub buyer: Addr,
    pub reference: String,
    pub amount: Uint128,
    pub created: Timestamp,
    pub due: Timestamp,
    pub paid_at: Option<Timestamp>,
    /// Rillo's view when the shop said yes.
    pub rillo_tier: u8,
    pub rillo_score: u32,
}

pub const CONFIG: Item<Config> = Item::new("config");
pub const NEXT_ORDER: Item<u64> = Item::new("next_order");
pub const ORDERS: Map<u64, Order> = Map::new("orders");
/// Fronted by the shop and not yet paid back.
pub const OWED: Item<Uint128> = Item::new("owed");
/// The one unpaid order of an ME ID.
pub const OPEN_BY_DID: Map<&str, u64> = Map::new("open_by_did");
pub const ORDERS_BY_DID: Map<(&str, u64), ()> = Map::new("orders_by_did");
