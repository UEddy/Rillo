# Deploying Rillo to ME Hub testnet

## Target (checked against the live node, 2026-11-27)

| | |
|---|---|
| Chain ID | `mechain_400-1` |
| LCD | https://beta-hub-1317.explorer-testnet.me |
| RPC | https://beta-hub-26657.explorer-testnet.me |
| Explorer | https://www.explorer-testnet.me (all three hosts: me-docs `docs/development-guides/for-developers.md`, lines 46 to 50) |
| Node | `med` v2.0.20 (me-hub `d5d0e10c`, applied at height 5,730,420 on 2026-12-08; v2.0.19 at 5,590,100 on 2026-11-30; no upgrade pending in `/cosmos/upgrade/v1beta1/current_plan` or `/metaearth/wupgrade/pending` on 2026-12-11): wasmd v0.43.0, wasmvm v1.4.1, cosmos-sdk v0.47.13, ethermint v0.22.0 |
| Address prefix | `me` |
| Fee denom | `umec` (MEC has 8 decimals) |
| Minimum gas price | `0.02umec` |
| Code upload | `Everybody` (no governance step) |
| Instantiate | `Everybody` |

Recent `MsgStoreCode` txs on this chain used 6M to 30M gas. At 0.02umec per
gas that is at most 0.006 MEC per upload.

## 1. Build and check

```sh
# machine: any Linux box with Docker and Rust 1.81 + 1.83 (CI does the same)
cargo test --locked          # 192 tests (177 Rillo, 15 shop), incl. 2 property tests x 512 sequences

scripts/build-multisig.sh    # cw3-fixed-multisig v1.1.2 -> artifacts/cw3_fixed_multisig.wasm

docker run --rm -v "$(pwd)":/code \
  --mount type=volume,source=registry_cache,target=/usr/local/cargo/registry \
  cosmwasm/optimizer:0.16.1@sha256:b9c92b2900b7ebaab3499203615c1b8589592bc557355ed3432e48851ffde69e

cargo +1.83.0 install cosmwasm-check --version 1.4.1 --locked
cosmwasm-check --available-capabilities \
  iterator,staking,stargate,cosmwasm_1_1,cosmwasm_1_2,cosmwasm_1_3,cosmwasm_1_4 \
  artifacts/rillo_credit.wasm artifacts/cw3_fixed_multisig.wasm
```

- Keep optimizer 0.16.1 (Rust 1.81). Newer Rust emits Wasm features that
  wasmvm 1.4 rejects.
- cosmwasm-check 1.4.1 matches the chain's VM. It does not build with Rust
  1.81: its locked `bnum 0.8.0` needs Rust 1.83.
- If the optimizer cannot reach crates.io from behind a TLS-intercepting
  proxy, add `--network host`, mount the proxy CA and set
  `CARGO_HTTP_CAINFO` and `HTTPS_PROXY` on the `docker run`
  (`DOCKER_EXTRA` for `build-multisig.sh`).

Reference builds (`artifacts/checksums.txt`, each built on the date in its row with `cosmwasm/optimizer:0.16.1` pinned by digest;
both pass `cosmwasm-check 1.4.1` with the chain's capabilities):

| File | sha256 | Bytes | Source |
|---|---|---|---|
| `rillo_credit.wasm` 0.4.8 | `fb0ddaaadd82b8fc1b1da0b192bb0ebf497074ed7a4e39682bbb581c4df1e780` | 536,734 (174,709 gzip -9) | commit `dd50568`, 0.4.8: `link_wallet` refuses a failed lookup of the sending wallet as `MeIdLookupFailed`, not as "holds its own ME ID" (Known limit 21), testnet code 198, the demo copy and the real-terms copy (built 2026-12-18) |
| `rillo_credit.wasm` 0.4.7 | `007fa657d266197a02ae9453b7424198161c0f59e5693ff38fa05f005a56c99f` | 536,625 (174,011 gzip -9) | commit `ee2cca0`, 0.4.7: only ME's "DID not found" means no ME ID; any other failed lookup is refused as `MeIdLookupFailed`, not reported as no ME ID, testnet code 187 (built 2026-12-17) |
| `rillo_credit.wasm` 0.4.6 | `462864198ae2a56643d01560f325b56b6e304d115dd48310e6202abcb21049f1` | 534,138 (172,778 gzip -9) | commit `0dda0df`, 0.4.6: the commitment's +30 counts only while its ME fixed deposit is locked, a new locked deposit renews it without a second step up, one commitment at a time, older commitments dated as lapsed at the migration (Eddy's choice), testnet code 132 (built 2026-12-12) |
| `rillo_credit.wasm` 0.4.5 | `b2649d74edafa81ca92a82a9c8bc1af3ad6da3fba68343738a691015345bda2e` | 523,600 (170,647 gzip -9) | commit `dfe16f7`, 0.4.5: no vault withdrawal and no AutoRepay of a loan past its grace (MarkDefault spends the vault first), the credit query's next tier limit is one the score lets the record reach, testnet code 131 (built 2026-12-12) |
| `rillo_credit.wasm` 0.4.4 | `6456bbd4e974b9cc647d9344ffae94ea3d910848e3d3d0566d68388e3a8ce0fc` | 522,586 (170,694 gzip -9) | commit `805e6fa`, 0.4.4: a promotion needs the score for the new tier, no commitment bonus or vault deposit while a loan is past grace, a repayment after grace books a default (Eddy), testnet code 130 (built 2026-12-11) |
| `rillo_credit.wasm` 0.4.3 | `d7d8561a0f30cef7d461c61cf648d6e739e0c666e7e5264b5e81d5d1776d52f5` | 521,349 (170,325 gzip -9) | commit `1e66ca8`, 0.4.3: the score caps the tier (tier 2 and up need 400), the credit query shows nothing available while a loan is past grace, no promotion then, testnet code 129 (built 2026-12-11) |
| `rillo_credit.wasm` 0.4.2 | `6c9f27b3f881a0802fed88fabec0180b0fd285e23c59a444f43241cb4f305fda` | 520,211 (170,129 gzip -9) | commit `96ae49f`, 0.4.2: no new loan on an ME ID while one of its loans is past due and grace, marked or not, testnet code 120 (built 2026-12-11) |
| `rillo_credit.wasm` 0.4.1 | `c864966983a0f2f6ba00697de7ff7df17be451af8732e4cb27942928e96f93d2` | 518,077 (169,014 gzip -9) | commit `4177572`, 0.4.1: an owner's own ME sub-account can't be its agent, linked or not, testnet code 114 (built 2026-12-11) |
| `rillo_credit.wasm` 0.4.0 | `8123f5bb4572492ba1d1402c6fe5f7b9ee7c2acd7652f2c941e118b2eada44ea` | 517,757 (169,037 gzip -9) | commit `ba422b2`, 0.4.0: linked wallets (an ME ID's x/kyc EVM sub-account shares its record), testnet code 113 (built 2026-12-11) |
| `rillo_credit.wasm` 0.3.1 | `ae5897175678034b3ba30f01bc17848a8e1c27c6b01acc2d03befaea6069a22e` | 504,862 (164,721 gzip -9) | commit `d3a3f71`, 0.3.1: reads ME fixed deposits through med v2.0.20's `FixedDepositForSctPrompt`, code 111 (built 2026-12-10) |
| `rillo_credit.wasm` 0.3.0 | `4b6ea16d2e347a028fe56c3676f402f3d2cb15e78bf1f74bde87327d247e6401` | 504,342 (164,747 gzip -9) | superseded: its commitment check can't read a fixed deposit on testnet since med v2.0.20 (§6); was testnet code 110 |
| `rillo_paylater.wasm` 0.1.0 | `61d8a796e9580b8a8e9b831af3bd2c5a05b4b2b86407f7528357433878e4751e` | 266,073 (96,868 gzip -9) | commit `d3a3f71`, `contracts/rillo-paylater`: the sample shop that reads Rillo, testnet code 112, the live shop (built 2026-12-11) |
| `rillo_paylater.wasm` 0.1.0, rebuilt | `b05fe8341ba125e0970d004ea420a9e7dad4d9696b05b29f29434aa8af77fb47` | 266,501 (96,889 gzip -9) | this repo (`artifacts/rillo_paylater.wasm`): the same shop source, built against this Rillo's crate (two more query variants since 0.3.1, `linked_wallet` and `commitment`, and Rillo's own line numbers), so the bytes differ. Not uploaded: the live shop stays on code 112 and reads Rillo 0.4.8 unchanged |
| `cw3_fixed_multisig.wasm` v1.1.2 | `abd1ee3b8fd33e4b733841ce3f084f42d99284f32c60d92dbb5018924b512ec2` | 287,172 (101,988 gzip -9) | cw-plus tag `v1.1.2`, unmodified source, lockfile `scripts/cw-plus/v1.1.2.Cargo.lock` (built 2026-12-10) |

A comment edit that adds or removes lines in a contract's source changes its wasm (the build keeps
panic locations for overflow checks), even though the code is the same. So a deployed code is
rebuilt from the commit that recorded it: code 111 and code 112 from `d3a3f71` (`git worktree add
/tmp/d3a3f71 d3a3f71`, then the optimizer there gives `ae589717…` and `61d8a796…`, checked
2026-12-11), code 113 from `ba422b2`, code 114 from `4177572`, code 120 from `96ae49f`, code 129 from `1e66ca8`,
code 130 from `805e6fa`, code 131 from `dfe16f7`, code 132 from `0dda0df`, code 187 from `ee2cca0` and code 198 from
`dd50568`.

The CI job's `rillo-credit-wasm` artifact should give the same hashes; if it doesn't, use
the CI one and record it here. 0.2.0 (`6071dbdd...`) and 0.1 (`5e62ad2a...`) are
superseded: don't deploy them, nor the first 0.3.0 build (`5c4e6a93...`, before the third
audit's fixes). `migrate` refuses anything older than 0.3.0.

**The multisig build.** `scripts/build-multisig.sh` clones cw-plus at tag `v1.1.2`, checks
the tag's commit and the tag's `Cargo.lock` hash, then swaps in
`scripts/cw-plus/v1.1.2.Cargo.lock`. No source file changes; the script fails if anything but
`Cargo.lock` differs. Our lockfile is the tag's after two commands:
`cargo +1.81.0 update -p cosmwasm-std --precise 1.5.11` (and the crates it pulls in), then
`cargo +1.81.0 update -p zeroize --precise 1.8.2` (1.9 needs Rust 1.85). Both versions are
the ones Rillo's own `Cargo.lock` uses.

Why the cosmwasm-std bump is required, not cosmetic. The tag locks cosmwasm-std 1.4.0, whose
`release_buffer` records a buffer's capacity as its length, so the contract frees memory with
the wrong size. Rust 1.78 and later ship dlmalloc 0.2.6, which asserts on that in release
builds. The first build (sha256 `68015cf2...`, uploaded to testnet as code 108, 2026-12-10)
aborted on instantiate with `assertion failed: psize <= size + max_overhead`. CosmWasm fixed
it in cosmwasm-std 1.5.4 ("Correctly deallocate vectors that were turned into a `Region` via
`release_buffer`", CosmWasm PR #2062, in its CHANGELOG). cw3-fixed-multisig asks for
cosmwasm-std `1.4.0`, i.e. `^1.4`, so 1.5.11 is in range. v1.1.2 needs at most
`cosmwasm_1_4` (the chain's level); v2.0.0 needs std 2.x and won't run here.
`deploy/multisig.mjs` refuses a multisig wasm whose sha256 is not the one above. **Never use
code 108.**

**Run both wasm files before a chain does.** `cosmwasm-check` only validates a wasm
statically, and it passed the broken build. `tools/vm-smoke` loads both files into
cosmwasm-vm 1.4.1 (the chain's wasmvm version) and runs the multisig's
instantiate/propose/vote/execute and Rillo's instantiate, deposits, admin handover and pause:

```
# machine: dev box or CI (Rust 1.83)
cd tools/vm-smoke && cargo +1.83.0 run --locked --release -- ../../artifacts
```

It aborts with the chain's exact message on code 108's bytes and passes on the build above.

Config rules the contract enforces at instantiate and on every config change
(`validate_config`, SECURITY.md):
- `loan_term_secs` 1 to 10 years; `grace_secs`, `autorepay_window_secs` and
  `line_offer_secs` at most 10 years (`line_offer_secs` at least 1);
- `autorepay_window_secs <= loan_term_secs - min_promotion_age_secs`;
- `underwriter` different from `admin`; none of admin, underwriter, treasury is the contract.

## 2. Keys: seven, all separate

Rillo runs with seven keys. Each is its own seed phrase, holds testnet MEC only, and
is never an ME Pass phrase or a wallet used for anything else.

| Key | Role | In the config | Needs an ME ID | Funds |
|---|---|---|---|---|
| Deployer | uploads and instantiates both contracts, then hands both admins to the multisig. **No power after the deploy.** | none (`admin` must be left empty) | no | uploads, instantiates, handover; tops up the signers |
| Signer A | multisig voter; proposes and executes | `admin.<name>.json` `signers` | no | ~0.01 MEC |
| Signer B | multisig voter; votes | `admin.<name>.json` `signers` | no | ~0.01 MEC |
| Signer C | multisig voter (spare: any 2 of 3 can act) | `admin.<name>.json` `signers` | no | ~0.01 MEC |
| Underwriter agent | sends `set_cap` (agents/underwriter) | `underwriter`, **required** | no | fees |
| Keeper agent | sends `auto_repay` and `mark_default` (agents/keeper) | `admin.<name>.json` `keeper` (role check only) | no | fees |
| Test agent | the AI agent; accepts its own line, then borrows through the MCP server (agents/mcp) | `admin.<name>.json` `agent` (role check only) | no | fees + its repayments |

The multisig (cw3-fixed-multisig, 2 of 3, weight 1 each) holds both admin powers:
Rillo's `admin` (pause, config changes, write-offs, cap overrides) and the wasm admin
(`migrate`). The longest a proposal stays open is `max_voting_period_secs` in
`deploy/admin.<name>.json`: 1 hour for the demo, 3 days for the real settings.

Checklist, before `deploy.mjs` runs for real:
- [ ] Seven seed phrases made, one per row above, each written down offline.
- [ ] The deployer funded from the faucet (2 MEC per address per day). The signers need
  only fees: `deploy.mjs` offers to send each signer holding under 0.01 MEC the
  difference from the deployer (a plain `MsgSend`), so they need no faucet claim.
  The agents are funded from the faucet or by a `MsgSend` from the deployer.
- [ ] `deploy/admin.<name>.json` has the three signer addresses, and the keeper's and
  test agent's addresses (used only to check that no key holds two roles).
- [ ] The underwriter agent's address is in the config's `"underwriter"`.
  `deploy.mjs` refuses an empty underwriter, a malformed one, and one equal to the
  admin (`deploy/roles.mjs`, tested in `deploy/roles.test.mjs`). It refuses any signer
  that is another signer, the deployer, the underwriter, the keeper, the agent or the
  treasury (`deploy/multisig.mjs`, tested in `deploy/multisig.test.mjs`). It checks this in
  `--check` too, before any key is asked for, and again once the deployer key is known.
- [ ] `node deploy.mjs <config> --check` passes.
- [ ] After the deploy: `node deploy.mjs --verify <rillo> admin.<name>.json` prints
  `verified`, and `node agents/underwriter/run.mjs --check --contract <addr>` and the
  same for the keeper pass.

**On testnet one party holds all three signer keys** (the demo copy uses throwaway testnet
keys whose addresses are in `instantiate.demo.json` and `admin.demo.json`). That proves the mechanism
(no single key can act, and the deployer has nothing left), not separation of people.
On mainnet the three signers would be separate people or separate devices.

### Key type

Use plain Cosmos `secp256k1` keys (HD path `m/44'/118'/0'/0/0`). The chain
accepts both `/cosmos.crypto.secp256k1.PubKey` and ethermint `ethsecp256k1`
accounts. The scripts sign with the former, so a MetaMask-style
(coin type 60) mnemonic gives a different address.

No key here needs an ME ID. Borrowers do (see step 4).

## 3. Deploy and hand over

```sh
# machine: Eddy's computer (the only place the seed phrases are typed)
cd deploy
npm ci
npm test                                          # role and multisig checks
node deploy.mjs instantiate.demo.json --check     # read-only preflight, no keys
node deploy.mjs instantiate.demo.json             # demo copy, label rillo-credit-v0.3-demo
node deploy.mjs --verify <rillo address> admin.demo.json
```

`instantiate.testnet.json` (label `rillo-credit-v0.3-testnet`) with `admin.testnet.json`
works the same way. Each config's admin file sits beside it: `instantiate.<name>.json`
uses `admin.<name>.json`.

`deploy.mjs` asks, at hidden prompts, for the deployer's phrase and then two signers'
phrases. It then sends, in this order (each tx link is printed):

1. **Fund the signers** (only if one holds under 0.01 MEC, and only after a yes):
   `MsgSend` deployer → signer.
2. **Upload the multisig** (`MsgStoreCode`; `MULTISIG_CODE_ID=<id>` skips it).
3. **Instantiate the multisig** with the three signers, threshold
   `{"absolute_count":{"weight":2}}`, `max_voting_period: {"time": <secs>}` and **no wasm
   admin**, so nobody can change the multisig's code. Label `rillo-admin-2of3-v0.3-<name>`.
4. **Upload Rillo** (`CODE_ID=<id>` skips it).
5. **Instantiate Rillo** with the deployer as `admin` and as wasm admin, for now.
6. **`propose_admin { admin: <multisig> }`** from the deployer (Rillo's two-step handover).
7. **Multisig `propose`**, from signer A: a proposal whose one message is Rillo's
   `accept_admin {}`. The proposer's yes vote counts, so it stands at 1 of 2.
8. **Multisig `vote` yes** from signer B: 2 of 2, the proposal passes.
9. **Multisig `execute`** from signer A: the multisig calls `accept_admin`, and Rillo's
   admin is now the multisig.
10. **`MsgUpdateAdmin`** from the deployer: the wasm admin (`migrate`) moves to the
    multisig.
11. **Verify** (`verifyAdmins` in `deploy/multisig.mjs`), read back from chain:
    - Rillo's `config.admin` is the multisig,
    - Rillo's wasm admin is the multisig,
    - Rillo's onchain code checksum is the wasm just uploaded,
    - the multisig's onchain code checksum is the pinned cw3-fixed-multisig v1.1.2 (a
      contract that only answers like a multisig is refused; SECURITY.md C2),
    - the multisig has no wasm admin,
    - it is `absolute_count` 2 of a total weight of 3,
    - its voters are exactly the three configured signers, **each of weight 1** (weights
      2/1/0 also read as "2 of 3" but let one key act alone; SECURITY.md C1).

    Any mismatch prints `NOT HANDED OVER` and exits 1. `--verify <rillo> admin.<name>.json`
    runs the same check later, read-only, with no keys; the signers' file is required, and
    Rillo's code must be the current recorded build above, 0.4.8 (`fb0ddaaa…`, `RILLO_SHA256` in
    `deploy/multisig.mjs`). A `CODE_ID` or `MULTISIG_CODE_ID` given to skip an upload is
    checked against the same hashes before anything is instantiated.

After step 11 the deployer can't pause, change config, write off or migrate:
`tests_multisig.rs` proves each of these against the real cw3-fixed-multisig code in
cw-multi-test.

Every tx pays at least 10,000 umec. me-hub rejects lower fees in CheckTx
(`app/ante/fee_deduct.go:27`), and CosmJS's own "auto" fee for a small wasm tx
comes out below that. The demo copy and its lifecycle runner, in which every admin action
is a multisig propose, vote and execute, are described in DEMO.md.

**Admin actions after the handover** (pause, config, write-off) are a multisig proposal:
signer A sends `{"propose":{"title":..,"description":..,"msgs":[<wasm execute on Rillo>],"latest":null}}`
to the multisig, signer B sends `{"vote":{"proposal_id":N,"vote":"yes"}}`, and either sends
`{"execute":{"proposal_id":N}}`. `demo/run.mjs` does exactly this; `rilloCall` in
`deploy/multisig.mjs` builds the wasm execute. A `migrate` is the same with a
`{"wasm":{"migrate":{"contract_addr":..,"new_code_id":..,"msg":..}}}` message.

`deploy/instantiate.testnet.json` holds the real settings. `admin` must be empty (the
deployer, until the handover) and empty `treasury` becomes the deployer; `underwriter`
must be filled in (§2; this file names the real-terms copy's, §7). Two values are different from the unit tests:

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
4. Agent lines: the owner (a KYC level 2+ address) sends
   `{"open_agent_line":{"agent":"me1...","cap":"...","expires_at":...}}`. That is only an
   offer: the line is Pending until the agent address itself sends
   `{"accept_agent_line":{"did":"<owner's ME ID>"}}` within `line_offer_secs`, through the
   MCP tool `rillo_accept_line`. The agent can `reject_agent_line` and the owner can
   `cancel_agent_line` while it is pending. Only an accepted line can borrow.

## 6. The deployed demo copy (2026-12-10)

`node deploy/deploy.mjs deploy/instantiate.demo.json` on `mechain_400-1` (med v2.0.20), with the
throwaway testnet keys:

| # | Step | Tx |
|---|---|---|
| 1 | Upload cw3-fixed-multisig (code 109, sha256 `abd1ee3b…`) | [F3D5F975…](https://www.explorer-testnet.me/en-US/transactions/F3D5F9751755403178ABCEA2A827666C8081B765984BAC4E52B62DD011CFFA09?netType=hub) |
| 2 | Instantiate the multisig `me1j9l4…weqzt` (no wasm admin) | [3B13CEB1…](https://www.explorer-testnet.me/en-US/transactions/3B13CEB17CA9C7134C20430A4791F51AB2BF6D4BCBECCD5A62B9EB9D1516287F?netType=hub) |
| 3 | Upload Rillo 0.3.0 (code 110, sha256 `4b6ea16d…`) | [93557544…](https://www.explorer-testnet.me/en-US/transactions/935575444B46324DAC0F4EA9DB348E0EBFB1A7D3FF8A016F3824CC4F6347A05E?netType=hub) |
| 4 | Instantiate Rillo `me170zs9…n92cu` | [766ABAE9…](https://www.explorer-testnet.me/en-US/transactions/766ABAE9083FDECA8C19490571CB3F95D81556C9862397D243D79C8E42714686?netType=hub) |
| 5 | Deployer proposes the multisig as Rillo's admin | [A5665E83…](https://www.explorer-testnet.me/en-US/transactions/A5665E837F9EB33BE562D6823F022966CD651C86F55A4E75BB30A7014AE39A95?netType=hub) |
| 6 | Signer 1 proposes, in the multisig, to accept | [B85D314A…](https://www.explorer-testnet.me/en-US/transactions/B85D314A476B4E65F2BD0FE3B2D21A3DE67DCECD567BD863B0BA693B979D237C?netType=hub) |
| 7 | Signer 2 votes yes | [59D49720…](https://www.explorer-testnet.me/en-US/transactions/59D49720008DBFB8643D8D7240D71DF8B1C30287765A905B417FE3C34989042A?netType=hub) |
| 8 | The multisig executes `accept_admin` | [2E81732C…](https://www.explorer-testnet.me/en-US/transactions/2E81732C8353731ABED3F7A00866AD8DAABDB8738F64F39691E2B05E4916ACBE?netType=hub) |
| 9 | Wasm admin moved to the multisig (`MsgUpdateAdmin`) | [D07F5B4F…](https://www.explorer-testnet.me/en-US/transactions/D07F5B4FB56A5BF881909F7ABA1AE2CE7533EC607AD83AB275CA8331FF1D7F57?netType=hub) |

The deploy ended by reading both admin powers back. They are the 2-of-3 multisig, which runs the
pinned code with three voters of weight 1. Anyone can repeat that check with no keys:
`node deploy/deploy.mjs --verify me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu deploy/admin.demo.json`.

**Code 108 is the first multisig upload**, made the same day from the build with cosmwasm-std
1.4.0. It aborts on instantiate (§1) and nothing uses it. `deploy.mjs` refuses it because its
hash isn't the pinned one.

### The move to 0.3.1 (2026-12-10)

0.3.0's commitment check could not read a fixed deposit on testnet. med v2.0.20 changed which
fixed-deposit query a contract may call (SECURITY.md, "Version 0.3.1"). The demo copy keeps its
address, its state and its run. `node deploy/migrate.mjs <rillo> deploy/admin.demo.json` moved
it to code 111 (0.3.1, sha256 `ae589717…`) through the multisig:
- the deployer uploads, and has no other power;
- signer 1 proposes the `WasmMsg::Migrate`, signer 2 votes yes, and signer 1 executes;
- the script reads back the code, the cw2 version and both admins.

| Step | Tx |
|---|---|
| Upload Rillo 0.3.1 (code 111) | [33798463…](https://www.explorer-testnet.me/en-US/transactions/337984637F5530DC7070569F3429531D2C8CB64669C3C2E0D06E7FFB0B6895F0?netType=hub) |
| Signer 1 proposes the migrate (proposal 4) | [6A516BA3…](https://www.explorer-testnet.me/en-US/transactions/6A516BA3045485C857A1F59C946282F83233603E46D3E434AB194EC162A20E39?netType=hub) |
| Signer 2 votes yes | [5E9F2C15…](https://www.explorer-testnet.me/en-US/transactions/5E9F2C15E56F7C86C4E3AF70D0F7AF016F9DA5392E9604008D0D265AF6302078?netType=hub) |
| The multisig executes: 0.3.0 -> 0.3.1 | [5D030478…](https://www.explorer-testnet.me/en-US/transactions/5D03047815190A984DEB5D32258F439A71245BE0289CC2DD12C5C28DD59DD635?netType=hub) |

`--verify` then expected 0.3.1's hash; it now expects 0.4.8's. `node deploy/migrate.mjs <rillo> <admin.json> --check` runs
the same preflight with no keys.


## 7. The real-terms copy (2026-12-18)

Every other record runs on the demo copy, whose clock is shortened to minutes. A second copy runs the product's own
settings: `CODE_ID=198 MULTISIG_CODE_ID=109 node deploy/deploy.mjs deploy/instantiate.testnet.json` (14-day term,
7-day grace, 5 / 20 / 50 / 150 MEC ladder, a step up only after 7 days), with the same three signers in a 2-of-3
multisig of its own.

| | Address |
|---|---|
| Rillo, real terms (code 198, 0.4.8) | `me10wy9fm5n283kn87q2dyg7vv9yl6rn57zw0hz3z80q64l2wyssm3srgtqfd` |
| Its admin and wasm admin, the 2-of-3 multisig (code 109) | `me1llgd3pcfeu0d5720fdmzh80w35nhqtkp7ned5z3207tpyy2v5masvz0dee` |

The deploy's ten transactions and the first loan on it, 0.5 MEC on the 14-day term repaid early, are in
`demo/runs/me10wy9fm5n283kn87q2dyg7vv9yl6rn57zw0hz3z80q64l2wyssm3srgtqfd.terms.md` (`node demo/terms.mjs`).
Check its admins with no keys:
`node deploy/deploy.mjs --verify me10wy9fm5n283kn87q2dyg7vv9yl6rn57zw0hz3z80q64l2wyssm3srgtqfd deploy/admin.testnet.json`.
`npm run judge` checks it as well.
