//! ME Network native queries.
//!
//! ME Hub whitelists three Stargate queries for CosmWasm contracts (me-hub
//! app/keepers/wasm_me_query.go): /metaearth.did.Query/Did, /metaearth.wstaking.Query/Region
//! and one fixed-deposit query: /metaearth.wstaking.Query/FixedDeposit on mainnet (1e9eff8),
//! /metaearth.wstaking.Query/FixedDepositForSctPrompt on med v2.0.20 (testnet, d5d0e10c).
//! Rillo uses Did and the fixed-deposit query; `query_fixed_deposit` tries the newer path first.
//! Requests are protobuf-encoded; wasmd v0.43 returns the response as proto
//! JSON (original field names, enums as names, int64/uint64 as strings).

use cosmwasm_std::{Addr, Binary, Coin, QuerierWrapper, QueryRequest, Storage, Timestamp, Uint128};
use serde::Deserialize;

use crate::error::ContractError;
use crate::state::WALLET_LINKS;

pub const DID_QUERY_PATH: &str = "/metaearth.did.Query/Did";
pub const FIXED_DEPOSIT_QUERY_PATH: &str = "/metaearth.wstaking.Query/FixedDeposit";
/// The query med v2.0.20 lets contracts call instead (me-hub d5d0e10c app/keepers/wasm_me_query.go):
/// same request and response types, but it answers only for deposits made with
/// `MsgDoFixedDepositForSctPrompt` (x/wstaking/keeper/query_fixed_deposit.go).
pub const FIXED_DEPOSIT_SCT_QUERY_PATH: &str = "/metaearth.wstaking.Query/FixedDepositForSctPrompt";

/// A verified human as seen by ME Hub.
#[derive(Clone, Debug, PartialEq)]
pub struct MeIdentity {
    pub did: String,
    pub active: bool,
    pub kyc_level: u8,
    /// The EVM wallet ME binds to this ME ID (x/kyc `MsgCreateSubAccount`), or "".
    pub sub_account: String,
}

#[derive(Deserialize)]
struct DidResponse {
    info: DidInfoJson,
}

#[derive(Deserialize)]
struct DidInfoJson {
    did: String,
    /// The address the ME ID is bound to now. me-hub keeps an old address's
    /// address->did entry when ME re-binds the ME ID elsewhere (kyc Remove only
    /// deactivates; Approve writes the new address), so the Did query on the old
    /// address still returns the ME ID, with the new address here.
    address: String,
    status: String,
    #[serde(rename = "kycLevel")]
    kyc_level: String,
    /// me-hub proto/metaearth/did/did.proto DidInfo field 7: the one EVM (eth_secp256k1)
    /// address ME lets the holder bind, derived from the main account's own key
    /// (x/kyc/keeper/msg_server_sub_account.go). Absent on older answers.
    #[serde(default)]
    sub_account: String,
}

#[derive(Deserialize)]
struct FixedDepositResponse {
    #[serde(rename = "FixedDeposit")]
    fixed_deposit: FixedDepositJson,
}

#[derive(Deserialize)]
struct FixedDepositJson {
    account: String,
    principal: CoinJson,
    end_time: String,
}

#[derive(Deserialize)]
struct CoinJson {
    denom: String,
    amount: String,
}

/// A locked ME fixed deposit (principal cannot be withdrawn before `end`).
#[derive(Clone, Debug, PartialEq)]
pub struct FixedDeposit {
    pub account: String,
    pub principal: Coin,
    pub end: Timestamp,
}

// ---------- minimal protobuf encoding ----------

fn put_varint(buf: &mut Vec<u8>, mut v: u64) {
    while v >= 0x80 {
        buf.push((v as u8) | 0x80);
        v >>= 7;
    }
    buf.push(v as u8);
}

fn put_string(buf: &mut Vec<u8>, field: u32, s: &str) {
    if s.is_empty() {
        return;
    }
    put_varint(buf, ((field as u64) << 3) | 2);
    put_varint(buf, s.len() as u64);
    buf.extend_from_slice(s.as_bytes());
}

fn put_u64(buf: &mut Vec<u8>, field: u32, v: u64) {
    if v == 0 {
        return;
    }
    put_varint(buf, (field as u64) << 3);
    put_varint(buf, v);
}

pub fn encode_query_did(address: &str) -> Vec<u8> {
    let mut b = Vec::with_capacity(address.len() + 2);
    put_string(&mut b, 1, address);
    b
}

pub fn encode_query_fixed_deposit(address: &str, id: u64) -> Vec<u8> {
    let mut b = Vec::with_capacity(address.len() + 12);
    put_string(&mut b, 1, address);
    put_u64(&mut b, 2, id);
    b
}

fn kyc_level_from_name(name: &str) -> Result<u8, ContractError> {
    Ok(match name {
        "KYC_LEVEL_NONE" => 0,
        "KYC_LEVEL_ONE" => 1,
        "KYC_LEVEL_TWO" => 2,
        "KYC_LEVEL_THREE" => 3,
        "KYC_LEVEL_FOUR" => 4,
        "KYC_LEVEL_FIVE" => 5,
        // jsonpb may write a known value as its number. Anything else is a level this
        // contract doesn't know, so it fails closed instead of guessing what it means.
        "0" | "1" | "2" | "3" | "4" | "5" => name.parse::<u8>().unwrap_or(0),
        other => {
            return Err(ContractError::BadChainResponse {
                reason: format!("unknown kyc level {other}"),
            })
        }
    })
}

/// Reads the Did answer for `queried`. The ME ID counts only if ME says it is bound
/// to that same address now; an old address left behind by a re-bind gets NoMeId.
pub fn parse_did_response(bz: &[u8], queried: &str) -> Result<MeIdentity, ContractError> {
    let r: DidResponse =
        cosmwasm_std::from_json(bz).map_err(|e| ContractError::BadChainResponse {
            reason: e.to_string(),
        })?;
    if r.info.did.is_empty() || r.info.address != queried {
        return Err(ContractError::NoMeId {});
    }
    Ok(MeIdentity {
        did: r.info.did,
        active: r.info.status == "DID_STATUS_ACTIVE" || r.info.status == "1",
        kyc_level: kyc_level_from_name(&r.info.kyc_level)?,
        sub_account: r.info.sub_account,
    })
}

pub fn parse_fixed_deposit_response(bz: &[u8]) -> Result<FixedDeposit, ContractError> {
    let r: FixedDepositResponse =
        cosmwasm_std::from_json(bz).map_err(|e| ContractError::BadChainResponse {
            reason: e.to_string(),
        })?;
    let fd = r.fixed_deposit;
    let amount: u128 =
        fd.principal
            .amount
            .parse()
            .map_err(|_| ContractError::BadChainResponse {
                reason: "bad principal amount".into(),
            })?;
    Ok(FixedDeposit {
        account: fd.account,
        principal: Coin {
            denom: fd.principal.denom,
            amount: Uint128::new(amount),
        },
        end: parse_rfc3339(&fd.end_time)?,
    })
}

/// Resolve an address to its ME ID. ME's "DID not found" is `NoMeId`; any other failure is
/// `MeIdLookupFailed` (0.4.7). Both refuse: a lookup that didn't work never grants credit.
/// How a contract sees me-hub's `ErrDidNotFound` (x/did/types/errors.go: codespace `did`, code
/// 111), the Did query's answer for an address with no ME ID (x/did/keeper/grpc_query.go). wasmd
/// 0.43 hands a contract a failed query as its codespace and code only (`redactError` in
/// x/wasm/keeper/msg_dispatcher.go), so this exact text is deterministic.
pub const DID_NOT_FOUND: &str = "codespace: did, code: 111";

pub fn query_identity(querier: &QuerierWrapper, addr: &Addr) -> Result<MeIdentity, ContractError> {
    let req: QueryRequest<cosmwasm_std::Empty> = QueryRequest::Stargate {
        path: DID_QUERY_PATH.to_string(),
        data: Binary::from(encode_query_did(addr.as_str())),
    };
    let raw = cosmwasm_std::to_json_vec(&req)?;
    let bz = match querier.raw_query(&raw) {
        cosmwasm_std::SystemResult::Ok(cosmwasm_std::ContractResult::Ok(bz)) => bz,
        cosmwasm_std::SystemResult::Ok(cosmwasm_std::ContractResult::Err(e))
            if e == DID_NOT_FOUND =>
        {
            return Err(ContractError::NoMeId {})
        }
        cosmwasm_std::SystemResult::Ok(cosmwasm_std::ContractResult::Err(e)) => {
            return Err(ContractError::MeIdLookupFailed { reason: e })
        }
        cosmwasm_std::SystemResult::Err(e) => {
            return Err(ContractError::MeIdLookupFailed {
                reason: e.to_string(),
            })
        }
    };
    parse_did_response(bz.as_slice(), addr.as_str())
}

/// An address's ME ID: its own, or, for a wallet linked with `LinkWallet`, the ME ID of the
/// main account it was linked to, but only while ME still names that main account as the
/// ME ID's address and this wallet as its `sub_account`. Both are re-read on every call, so
/// a link ME no longer backs stops counting at once. The Did query itself doesn't resolve a
/// sub-account (it answers "DID not found"), hence the stored hint.
pub fn resolve_identity(
    storage: &dyn Storage,
    querier: &QuerierWrapper,
    addr: &Addr,
) -> Result<MeIdentity, ContractError> {
    match query_identity(querier, addr) {
        Err(ContractError::NoMeId {}) => {}
        other => return other,
    }
    let main = WALLET_LINKS
        .may_load(storage, addr)?
        .ok_or(ContractError::NoMeId {})?;
    let id = query_identity(querier, &main)?;
    if id.sub_account != addr.as_str() {
        return Err(ContractError::NoMeId {});
    }
    Ok(id)
}

/// Require an active ME ID at or above `min_level` (an address's own, or a linked wallet's).
pub fn require_verified(
    storage: &dyn Storage,
    querier: &QuerierWrapper,
    addr: &Addr,
    min_level: u8,
) -> Result<MeIdentity, ContractError> {
    let id = resolve_identity(storage, querier, addr)?;
    if !id.active {
        return Err(ContractError::MeIdInactive {});
    }
    if id.kyc_level < min_level {
        return Err(ContractError::KycTooLow {
            have: id.kyc_level,
            need: min_level,
        });
    }
    Ok(id)
}

pub fn query_fixed_deposit(
    querier: &QuerierWrapper,
    addr: &Addr,
    id: u64,
) -> Result<FixedDeposit, ContractError> {
    // med v2.0.20 (testnet) answers only FixedDepositForSctPrompt; mainnet's 1e9eff8 only
    // FixedDeposit. Both take the same request and return the same response, so ask the
    // newer one first and fall back. Every check on the answer (owner, denom, amount,
    // lock time) is the caller's, whichever path answered.
    let data = Binary::from(encode_query_fixed_deposit(addr.as_str(), id));
    for path in [FIXED_DEPOSIT_SCT_QUERY_PATH, FIXED_DEPOSIT_QUERY_PATH] {
        let req: QueryRequest<cosmwasm_std::Empty> = QueryRequest::Stargate {
            path: path.to_string(),
            data: data.clone(),
        };
        let raw = cosmwasm_std::to_json_vec(&req)?;
        if let cosmwasm_std::SystemResult::Ok(cosmwasm_std::ContractResult::Ok(bz)) =
            querier.raw_query(&raw)
        {
            return parse_fixed_deposit_response(bz.as_slice());
        }
    }
    Err(ContractError::DepositNotEligible {})
}

// ---------- RFC 3339 (UTC) parsing, no chrono in wasm ----------

fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    // Howard Hinnant's algorithm
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m as i64 + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn num(s: &str, from: usize, to: usize) -> Result<u32, ContractError> {
    s.get(from..to)
        .and_then(|x| x.parse::<u32>().ok())
        .ok_or_else(|| ContractError::BadChainResponse {
            reason: format!("bad timestamp {s}"),
        })
}

/// Parses `YYYY-MM-DDTHH:MM:SS[.fraction](Z|+HH:MM|-HH:MM)`.
pub fn parse_rfc3339(s: &str) -> Result<Timestamp, ContractError> {
    let bad = || ContractError::BadChainResponse {
        reason: format!("bad timestamp {s}"),
    };
    let b = s.as_bytes();
    if b.len() < 20
        || b[4] != b'-'
        || b[7] != b'-'
        || (b[10] != b'T' && b[10] != b't')
        || b[13] != b':'
        || b[16] != b':'
    {
        return Err(bad());
    }
    let (y, mo, d) = (num(s, 0, 4)?, num(s, 5, 7)?, num(s, 8, 10)?);
    let (h, mi, se) = (num(s, 11, 13)?, num(s, 14, 16)?, num(s, 17, 19)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || se > 60 {
        return Err(bad());
    }
    let mut i = 19;
    let mut nanos: u64 = 0;
    if b[i] == b'.' {
        i += 1;
        let start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        let frac = &s[start..i];
        if frac.is_empty() {
            return Err(bad());
        }
        let digits = &frac[..frac.len().min(9)];
        nanos = digits.parse::<u64>().map_err(|_| bad())? * 10u64.pow(9 - digits.len() as u32);
    }
    let offset_secs: i64 = match b.get(i) {
        Some(b'Z') | Some(b'z') if i + 1 == b.len() => 0,
        Some(sign @ (b'+' | b'-')) if i + 6 == b.len() && b[i + 3] == b':' => {
            let oh = num(s, i + 1, i + 3)? as i64;
            let om = num(s, i + 4, i + 6)? as i64;
            let v = oh * 3600 + om * 60;
            if *sign == b'+' {
                v
            } else {
                -v
            }
        }
        _ => return Err(bad()),
    };
    let days = days_from_civil(y as i64, mo, d);
    let secs = days * 86_400 + (h as i64) * 3600 + (mi as i64) * 60 + se as i64 - offset_secs;
    if secs < 0 {
        return Err(bad());
    }
    Ok(Timestamp::from_seconds(secs as u64).plus_nanos(nanos))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_query_did_like_protobuf() {
        // field 1, wire type 2 => 0x0a, then length, then bytes
        assert_eq!(encode_query_did("me1abc"), b"\x0a\x06me1abc".to_vec());
    }

    #[test]
    fn encodes_fixed_deposit_query() {
        assert_eq!(
            encode_query_fixed_deposit("me1a", 300),
            vec![0x0a, 4, b'm', b'e', b'1', b'a', 0x10, 0xac, 0x02]
        );
    }

    #[test]
    fn parses_did_json_from_chain() {
        let j = br#"{"info":{"did":"did:me:0x1234","address":"me1xyz","pubkey":"","status":"DID_STATUS_ACTIVE","regionId":"","kycLevel":"KYC_LEVEL_TWO","sub_account":""}}"#;
        let id = parse_did_response(j, "me1xyz").unwrap();
        assert_eq!(
            id,
            MeIdentity {
                did: "did:me:0x1234".into(),
                active: true,
                kyc_level: 2,
                sub_account: String::new(),
            }
        );
        // the same answer for another address: the ME ID now lives at me1xyz
        assert_eq!(
            parse_did_response(j, "me1old").unwrap_err(),
            ContractError::NoMeId {}
        );
    }

    #[test]
    fn parses_inactive_and_numeric_enums() {
        let j =
            br#"{"info":{"did":"x","address":"a","status":"DID_STATUS_INACTIVE","kycLevel":"3"}}"#;
        let id = parse_did_response(j, "a").unwrap();
        assert!(!id.active);
        assert_eq!(id.kyc_level, 3);
        // a level number this contract doesn't know fails closed
        let j = br#"{"info":{"did":"x","address":"a","status":"1","kycLevel":"7"}}"#;
        assert!(matches!(
            parse_did_response(j, "a"),
            Err(ContractError::BadChainResponse { .. })
        ));
    }

    #[test]
    fn empty_did_means_no_me_id() {
        let j = br#"{"info":{"did":"","address":"a","status":"DID_STATUS_INACTIVE","kycLevel":"KYC_LEVEL_NONE"}}"#;
        assert_eq!(
            parse_did_response(j, "a").unwrap_err(),
            ContractError::NoMeId {}
        );
    }

    #[test]
    fn parses_fixed_deposit_json() {
        let j = br#"{"FixedDeposit":{"id":"7","account":"me1a","principal":{"denom":"umec","amount":"5000000"},"interest":{"denom":"umec","amount":"1"},"start_time":"2026-01-01T00:00:00Z","end_time":"2027-01-01T00:00:00.5Z","term":"12","rate":"0.050000000000000000"}}"#;
        let fd = parse_fixed_deposit_response(j).unwrap();
        assert_eq!(fd.account, "me1a");
        assert_eq!(fd.principal.amount, Uint128::new(5_000_000));
        assert_eq!(
            fd.end,
            Timestamp::from_seconds(1_798_761_600).plus_nanos(500_000_000)
        );
    }

    #[test]
    fn rfc3339_offsets_and_errors() {
        assert_eq!(
            parse_rfc3339("1970-01-01T00:00:00Z").unwrap(),
            Timestamp::from_seconds(0)
        );
        assert_eq!(
            parse_rfc3339("2026-11-27T08:00:00+01:00").unwrap(),
            parse_rfc3339("2026-11-27T07:00:00Z").unwrap()
        );
        assert_eq!(
            parse_rfc3339("2024-02-29T12:00:00Z").unwrap(),
            Timestamp::from_seconds(1_709_208_000)
        );
        assert!(parse_rfc3339("2026-13-01T00:00:00Z").is_err());
        assert!(parse_rfc3339("2026-01-01 00:00:00Z").is_err());
        assert!(parse_rfc3339("2026-01-01T00:00:00").is_err());
    }
}
