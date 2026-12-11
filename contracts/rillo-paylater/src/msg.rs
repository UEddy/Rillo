use cosmwasm_schema::{cw_serde, QueryResponses};
use cosmwasm_std::Uint128;

#[cw_serde]
pub struct InstantiateMsg {
    /// Defaults to the sender.
    pub owner: Option<String>,
    pub rillo: String,
    pub denom: String,
    pub seller: String,
    pub term_secs: u64,
    pub min_tier: u8,
    pub limit_share_bps: u16,
    pub max_order: Uint128,
}

#[cw_serde]
pub enum ExecuteMsg {
    /// Buy now, pay later: the shop pays the seller `amount` and the sender owes it back.
    Checkout { reference: String, amount: Uint128 },
    /// Pay an order back, exactly its amount. Anyone may pay.
    Pay { order_id: u64 },
    /// Add to the shop's float.
    Fund {},
    /// The owner takes float back.
    Withdraw { amount: Uint128 },
}

#[cw_serde]
#[derive(QueryResponses)]
pub enum QueryMsg {
    #[returns(crate::state::Config)]
    Config {},
    /// What the shop would say to this address now, and how much it would front.
    #[returns(QuoteResponse)]
    Quote { address: String },
    #[returns(crate::state::Order)]
    Order { id: u64 },
    #[returns(OrdersResponse)]
    OrdersByDid {
        did: String,
        start_after: Option<u64>,
        limit: Option<u32>,
    },
    #[returns(FloatResponse)]
    Float {},
}

#[cw_serde]
pub struct QuoteResponse {
    pub eligible: bool,
    /// Why not, in words; None when eligible.
    pub reason: Option<String>,
    pub did: Option<String>,
    pub rillo_tier: Option<u8>,
    pub rillo_score: Option<u32>,
    pub rillo_frozen: Option<bool>,
    pub rillo_available: Option<Uint128>,
    /// The most one order can be now (zero when not eligible).
    pub max_amount: Uint128,
    pub open_order: Option<u64>,
}

#[cw_serde]
pub struct OrdersResponse {
    pub orders: Vec<crate::state::Order>,
}

#[cw_serde]
pub struct FloatResponse {
    pub denom: String,
    pub balance: Uint128,
    /// Fronted and not yet paid back.
    pub owed: Uint128,
}
