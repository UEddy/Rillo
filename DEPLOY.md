# Deploying Rillo to ME Hub testnet

## Target (checked against the live node, 2026-11-27)

| | |
|---|---|
| Chain ID | `mechain_400-1` |
| LCD | https://beta-hub-1317.explorer-testnet.me |
| RPC | https://beta-hub-26657.explorer-testnet.me |
| Node | `med` v2.0.18: wasmd v0.43.0, wasmvm v1.4.1, cosmos-sdk v0.47.13, ethermint v0.22.0 |
| Address prefix | `me` |
| Fee denom | `umec` (MEC has 8 decimals) |
| Minimum gas price | `0.02umec` |
| Code upload | `Everybody` (no governance step) |
| Instantiate | `Everybody` |

Recent `MsgStoreCode` txs on this chain used 6M to 30M gas. At 0.02umec per
gas that is at most 0.006 MEC per upload.

## 1. Build and check

```sh
cargo test --locked          # 112 tests (SECURITY.md), incl. 2 property tests x 512 sequences

docker run --rm -v "$(pwd)":/code \
  --mount type=volume,source=registry_cache,target=/usr/local/cargo/registry \
  cosmwasm/optimizer:0.16.1

cargo +1.83.0 install cosmwasm-check --version 1.4.1 --locked
cosmwasm-check --available-capabilities \
  iterator,staking,stargate,cosmwasm_1_1,cosmwasm_1_2,cosmwasm_1_3,cosmwasm_1_4 \
  artifacts/rillo_credit.wasm
```

- Keep optimizer 0.16.1 (Rust 1.81). Newer Rust emits Wasm features that
  wasmvm 1.4 rejects.
- cosmwasm-check 1.4.1 matches the chain's VM. It does not build with Rust
  1.81: its locked `bnum 0.8.0` needs Rust 1.83.
- If the optimizer cannot reach crates.io from behind a TLS-intercepting
  proxy, add `--network host`, mount the proxy CA and set
  `CARGO_HTTP_CAINFO` and `HTTPS_PROXY` on the `docker run`.

Reference build, contract 0.2.0 (`artifacts/checksums.txt`, built 2026-12-01 with
`cosmwasm/optimizer:0.16.1` from commit `fd2f4db`):
`6071dbdde432ae48ed17f8d475a39ea0c8f64cfa1952d9b016fcfab5887cea6b  rillo_credit.wasm`
(466,035 bytes; 156,589 bytes after a level-9 gzip). It has every fix in SECURITY.md and
passes `cosmwasm-check 1.4.1` with the chain's capabilities. The CI job's
`rillo-credit-wasm` artifact should give the same hash; if it doesn't, use the CI one and
record it here. The 0.1 build (`5e62ad2a...`, 434,921 bytes) is superseded: don't deploy it.

Config rules the contract enforces at instantiate and on every config change
(`validate_config`, SECURITY.md):
- `loan_term_secs` 1 to 10 years; `grace_secs` and `autorepay_window_secs` at most 10 years;
- `autorepay_window_secs <= loan_term_secs - min_promotion_age_secs`;
- `underwriter` different from `admin`; none of admin, underwriter, treasury is the contract.

## 2. Keys: four, all separate

Rillo runs with four keys. Each is its own seed phrase, holds testnet MEC only, and
is never an ME Pass phrase or a wallet used for anything else.

| Key | Role | In the config | Needs an ME ID | Funds |
|---|---|---|---|---|
| Deployer | uploads, instantiates, and is the contract's `admin` (pause, migrate, SetCap override) | `admin`, left empty = the deployer | no | upload + instantiate fees |
| Underwriter agent | sends `set_cap` (agents/underwriter) | `underwriter`, **required** | no | fees |
| Keeper agent | sends `auto_repay` and `mark_default` (agents/keeper) | none: anyone may send these | no | fees |
| Test agent | the AI agent's line, used through the MCP server (agents/mcp) | none: the owner opens its line on chain | no | fees + its repayments |

Checklist, before `deploy.mjs` runs for real:
- [ ] Four seed phrases made, one per row above, each written down offline.
- [ ] Each address funded from the faucet (2 MEC per address per day).
- [ ] The underwriter agent's address is in the config's `"underwriter"`.
  `deploy.mjs` refuses an empty underwriter, a malformed one, and one equal to the
  admin (`deploy/roles.mjs`, tested in `deploy/roles.test.mjs`). It checks this in
  `--check` too, before any key is asked for.
- [ ] `node deploy.mjs <config> --check` passes.
- [ ] After instantiate: `node agents/underwriter/run.mjs --check --contract <addr>`
  and the same for the keeper. The underwriter's dry run then confirms its key
  equals the contract's `underwriter` and is not the admin.

### The deployer key

Use a plain Cosmos `secp256k1` key (HD path `m/44'/118'/0'/0/0`). The chain
accepts both `/cosmos.crypto.secp256k1.PubKey` and ethermint `ethsecp256k1`
accounts. The script signs with the former, so a MetaMask-style
(coin type 60) mnemonic gives a different address. Fund that `me1...`
address with testnet MEC before deploying.

No key here needs an ME ID. Borrowers do (see step 4).

## 3. Upload and instantiate

```sh
cd deploy
npm ci
node deploy.mjs instantiate.demo.json --check     # read-only preflight
node deploy.mjs instantiate.demo.json             # demo copy, label rillo-credit-v0.3-demo
node deploy.mjs instantiate.testnet.json          # real settings, label rillo-credit-v0.3-testnet
```

The config file is required, and each config gets its own contract label:
`rillo-credit-v0.3-<name>`. The seed phrase is read at a hidden prompt.

The script:
- checks the chain ID and VM version,
- uses the node's minimum gas price,
- simulates gas for each tx,
- sets the deployer as the wasm admin, so `migrate` works later,
- queries `config` on the new contract.

Every tx pays at least 10,000 umec. me-hub rejects lower fees in CheckTx
(`app/ante/fee_deduct.go:27`), and CosmJS's own "auto" fee for a small wasm tx
comes out below that. `CODE_ID=<id>` skips the upload. The demo copy and its
lifecycle runner are described in DEMO.md.

`deploy/instantiate.testnet.json` holds the real settings. Empty `admin` and
`treasury` become the deployer; `underwriter` must be filled in (§2). Two values
are different from the unit tests:

- **`denom` is `umec`.** The testnet has no USDT. Its bank supply holds only
  `umec` and one IBC token (`transfer/channel-1/urax`). Switch to the USDT
  denom on a network that has one.
- **The limit ladder is 5 / 20 / 50 / 150 MEC** (8 decimals:
  `500000000` ... `15000000000`). The commitment minimum is 1 MEC.

## 4. ME ID on testnet

The contract calls the Stargate query `/metaearth.did.Query/Did`. The same data
is at `GET /metaearth/did/did?address=<me1...>` on the LCD. A verified
testnet account returns:

```json
{"info":{"did":"2611264146169","address":"me1twwg...","pubkey":"...",
 "status":"DID_STATUS_ACTIVE","regionId":"me_earth",
 "kycLevel":"KYC_LEVEL_TWO","sub_account":""}}
```

This uses the same field names and enum strings as `meid::parse_did_response`.
An address with no ME ID gets `DID not found` (code 111). The contract treats
that as `NoMeId`. With `min_kyc_level: 2`, only `KYC_LEVEL_TWO` or higher can
borrow. Lenders and the underwriter need no ME ID.

## 5. First transactions after instantiate

Loans are blocked until first-loss capital is in the pool
(`no_loans_without_first_loss_capital`). Run them in this order:

1. `{"deposit":{"tranche":"first_loss"}}` with `umec` funds. Any address can
   send it.
2. `{"deposit":{"tranche":"senior"}}` from lenders.
3. `{"borrow":{"amount":"500000000"}}` from a KYC level 2+ address. This is
   tier 0 (5 MEC).
