# Rillo

Rillo is a credit layer for verified humans and their AI agents on ME Network
(Meta Earth). Entry for the HARBOR hackathon, On-chain Finance and Trading track.
Target: first prize. Every judging criterion should land at 9+ out of 10.

## Hackathon facts

- Submissions close 2026-12-21 15:59 UTC. Review 2026-12-24. Demo Day 2027-01-15.
- Judging weights: Technical 30, ME application 25, Product value 20, Innovation 15, UX 10.
- Submission needs: project description, repo, 3 to 5 minute English demo video,
  an experience link, and run records on ME Network.

## Working rules (non-negotiable)

1. **Research before building.** Never assume how ME Network behaves. Check ME-specific
   behaviour against the me-hub source (github.com/openmetaearth/me-hub) or ME's official
   docs, and cite the file or page. If something can't be verified, say so plainly and
   stop; don't guess.
2. **Verify every version pin, command and config** against current official sources and
   against what the tool actually produces. Test it before relying on it.
3. **Security first.** Pick the most security-conservative correct option, not the most
   convenient one. Never log or persist personal data from ME's authorization API
   (name, phone, email); keep only the ME ID.
4. **Commits are authored as Eddy** (`Eddy <108327203+UEddy@users.noreply.github.com>`).
   No Co-Authored-By lines, no "Generated with" lines, and no Claude attribution anywhere:
   commits, PRs, README, UI or videos.
5. **Zero spend.** Free tiers only. Flag anything that would cost money before doing it.
6. **Eddy makes the decisions.** Recommend and explain trade-offs; don't lock in choices
   for him.
7. Label every shell command block with the machine it runs on.
8. Run `cargo test` before every commit. Keep the tests green and add tests for every
   new rule.
9. **Anyone can try Rillo in under two minutes with no signup.** A judge with no wallet
   and no ME ID must reach a live, useful view of Rillo from the experience link in
   under two minutes: read-only onchain data first, the ME Pass mini-app for ME ID
   holders second. Any change that breaks this path is a regression.
10. **Every URL must be confirmed.** Any URL or hostname reported to Eddy or put in the repo
    must be confirmed against ME's official domains or source:
    - mec.me and its subdomains,
    - the me-docs and me-hub repos,
    - code served by ME's own apps (explorer, bridge, faucet page, Meta Earth Wallet).

    Say where it was confirmed. Mark anything else **unverified** and never present it as
    fact. A URL that appears in ME's docs but doesn't resolve stays unverified.

## Verified facts (from the me-hub source; re-verify if the chain upgrades)

- ME Hub: Cosmos SDK v0.47.13 (ME fork), wasmd v0.43.0, wasmvm v1.4.1. Address prefix `me`.
  Mainnet chain id `me-chain` (me-docs for-developers.md:61). Testnet chain id
  `mechain_400-1`, LCD `beta-hub-1317.explorer-testnet.me`.
- Chain capabilities: iterator, staking, stargate, cosmwasm_1_1 to cosmwasm_1_4.
  Stay on cosmwasm-std 1.5 (no 2.x).
- Build with `cosmwasm/optimizer:0.16.1` (Rust 1.81). Newer Rust emits Wasm features this
  VM rejects. Dependencies are pinned to rust-version 1.81
  (`CARGO_RESOLVER_INCOMPATIBLE_RUST_VERSIONS=fallback cargo generate-lockfile`).
- CI validates with `cosmwasm-check 1.4.1` (the chain's exact VM) built on Rust 1.83
  (its locked deps need 1.83; current stable fails to link it). The optimizer stays on
  1.81. The wasm ships as the `rillo-credit-wasm` artifact.
- Contracts can make exactly three Stargate queries (app/keepers/wasm_me_query.go):
  `/metaearth.did.Query/Did`, `/metaearth.wstaking.Query/Region`, and a fixed-deposit query.
  The fixed-deposit query depends on the version:
  - mainnet `1e9eff8` has `/metaearth.wstaking.Query/FixedDeposit`;
  - med v2.0.20 (testnet, `d5d0e10c`) replaced it with
    `/metaearth.wstaking.Query/FixedDepositForSctPrompt`, which answers only for deposits made
    with `MsgDoFixedDepositForSctPrompt` (`term` is field 3 there; it is 4 in `MsgDoFixedDeposit`).

  Contract 0.3.1 asks the new path first, then the old one (SECURITY.md 0.3.1).
  Meta Earth Wallet 3.5.10 sends only `MsgDoFixedDeposit`, so its deposits can't be read on v2.0.20
  (SECURITY.md Known limit 13). The CLI for the new kind is `med tx wstaking deposit-fixed-for-sct-prompt`.
  Testnet upgrades: v2.0.19 at height 5,590,100 (2026-11-30), v2.0.20 at 5,730,420 (2026-12-08). v2.0.20
  also adds `x/wupgrade` (time-based upgrades, pending plan at `/metaearth/wupgrade/pending`). Nothing else
  Rillo uses changed between v2.0.18 and v2.0.20 (did, kyc, ante, fees, wasm and the SDK are untouched;
  the ethermint fork moved to `e99aa438e131`). Requests are protobuf; responses are proto
  JSON with original field names (`kycLevel`, `status`, `sub_account`), enums as names,
  and 64-bit integers as strings.
- A contract sees the Did query's answer for an address with no ME ID as exactly `codespace: did, code: 111`
  (x/did `ErrDidNotFound`, redacted by wasmd 0.43 `redactError`). Contract 0.4.7 maps only that to `NoMeId`; any other
  failure is `MeIdLookupFailed` (SECURITY.md "Version 0.4.7"; verified live on code 187).
- The Did query resolves an address to its ME ID. ME can move an ME ID to a new address,
  and sub-accounts do not resolve through this query. So credit is keyed by ME ID, never
  by address.
- **Sub-accounts** (`x/kyc/keeper/msg_server_sub_account.go`, same in `1e9eff8` and v2.0.20):
  `MsgCreateSubAccount{creator=1, sub_account=2, sub_account_pubkey=3}`; the creator needs an active
  ME ID and a secp256k1 account key; the sub-account is the eth_secp256k1 address of the same key
  (keccak256 of the uncompressed pubkey), pubkey as Any-JSON `/ethermint.crypto.v1.ethsecp256k1.PubKey`;
  one per ME ID. DidInfo field 7 `sub_account` names it; the Did query on it says "DID not found".
  Eth-signed Cosmos txs work on testnet (64-byte r||s over keccak256(signBytes), SIGN_MODE_DIRECT);
  CosmJS can't decode that account type, so `deploy/ethsign.mjs` reads it from the LCD.
  Contract 0.4.0 lets that wallet `link_wallet` and share the record (SECURITY.md "Version 0.4.0"); 0.4.1 refuses an
  owner's own sub-account as its agent, linked or not (`same_person`, SECURITY.md "Version 0.4.1").
- KYC level 2 or higher is advanced verification. `regionId` on DidInfo is unused.
- The FixedDeposit query looks up by id only and ignores the address, so the contract
  must check `account == sender`. A fixed deposit can't be withdrawn before `end_time`.
- No ME ID precompile exists on the EVM side, so Rillo is a CosmWasm contract.
- USDT on ME Hub (mainnet) is the bank denom `uusdt`.
- Key types: med defaults to coin type 60 / eth_secp256k1 (`SetBip44CoinType`), but the
  ante handler falls back to the standard SDK check, so a plain secp256k1 coin-type-118
  key signs fine. The deployer is a dedicated key, never an ME Pass wallet phrase.

## Testnet (verified live, see DEPLOY.md)

- `mechain_400-1`, med v2.0.20 (me-hub tag `v2.0.20`, commit `d5d0e10c`, read from node_info
  2026-12-10; it was v2.0.18 at the first checks). RPC `https://beta-hub-26657.explorer-testnet.me`.
- Fixed deposits on testnet: region `me_earth` offers a 1-day term at 30% (minimum 0.01 MEC).
  The LCD reads one at `/metaearth/wstaking/fixed_deposit_for_sct_prompt/<id>`.
- Code upload and instantiate permissions: Everybody. Min gas price `0.02umec`.
- No USDT on testnet: only `umec` (8 decimals) and one IBC denom. Testnet config lends umec.
- LCD `GET /metaearth/did/did?address=` mirrors the Did query the contract uses.

## Decisions (Eddy)

- **The live demo runs on testnet, against a separate demo copy of the contract.**
  That copy is `deploy/instantiate.demo.json` (label `rillo-credit-v0.3-demo`):
  - it lends umec,
  - credit limits are 0.2 / 0.5 / 1 / 2 MEC,
  - the term is 600 s, the grace period 300 s and the auto-repay window 120 s.

  `demo/run.mjs` runs the lifecycle and prints the run records (DEMO.md).
- **The demo copy runs on throwaway testnet keys** (Eddy, 2026-12-10): ten fresh secp256k1
  keys (deployer, 3 signers, underwriter, keeper, agent, lender, borrower, treasury), made and
  used in the working session, which also records the demo video. Their public addresses are in
  `deploy/instantiate.demo.json` and `deploy/admin.demo.json`; the seed phrases are never
  committed and are kept outside the repo (Eddy holds a copy). Testnet only: never reuse them
  on mainnet. Eddy still claims faucet MEC and the borrower's testnet ME ID by hand (email code
  and captcha).
- **The submission states the real settings:** a 14-day term and a 7-day grace period
  (`deploy/instantiate.testnet.json`). The demo copy is described as a shortened copy,
  never as the product's terms.

- **Seven separate keys** (deployer, three multisig signers, underwriter, keeper, test agent).
  `deploy.mjs` refuses an empty, malformed or admin-equal underwriter (`deploy/roles.mjs`) and any
  signer that is another signer or another role (`deploy/multisig.mjs`); DEPLOY.md §2 has the
  checklist.
- **Admin is a 2-of-3 multisig, on testnet too** (contract 0.3.0). CosmWasm's own
  cw3-fixed-multisig from cw-plus tag v1.1.2 (std 1.4; v2.0.0 needs std 2.x), built unmodified by
  `scripts/build-multisig.sh` (lockfile only: cosmwasm-std 1.4.0 → 1.5.11, since 1.4.0's
  release_buffer bug aborts on chain; testnet code 108 is that broken build, never use it), run in
  cosmwasm-vm 1.4.1 by `tools/vm-smoke` in CI, no wasm
  admin. Both powers move to it: Rillo's admin (deployer proposes, the multisig accepts in a
  proposal) and the wasm admin (MsgUpdateAdmin). `deploy.mjs` ends by reading both back and fails
  unless both are the multisig, the multisig runs the pinned cw3 code, and its 3 voters each weigh 1
  (third audit C1/C2); `deploy.mjs --verify <rillo> <admin.json>` re-checks with no keys. In the demo
  every admin action is propose, vote, execute, plus one refused single-signer execute. On
  testnet one party holds all three signer keys (stated in SECURITY.md); mainnet would split them.
- **Agent lines need the agent's acceptance** (contract 0.3.0, closes SECURITY.md F-14).
  `OpenAgentLine` is an offer; only the agent address can `AcceptAgentLine` within
  `line_offer_secs` (7 days real, 600 s demo). The agent can reject, the owner can cancel. The MCP
  tool `rillo_accept_line` accepts with the agent key and requires the owner's ME ID (`did`), so a
  stranger's offer is never picked (third audit C7).
- **The landing page states the underwriter's rule in plain words with no amounts.** The onchain
  reason, with the demo's MEC amounts, appears on the run page only.
- **Any MCP client is the documented setup** (Eddy, 2026-12-18): the agent's phrase sits in a private key file (`--key-file`, mode 600, outside the repo, owner-checked, `agents/lib/keys.mjs`), so every client's config holds only its path.
- **In-app loan reminder** (Eddy, 2026-12-18): ME Pass gives mini-apps no notifications (JSBridge guide 2026-05-10: no
  notify method; the Authorization API only logs in), so the owner sees one reminder when Rillo opens: frozen, past grace,
  late or due soon (a day before, or half the demo's term), the most urgent first (`app/src/contract/reminder.ts`,
  `npm run test:reminder`), on Borrow and on the mini-app's own record. The project summary PDF asks ME for a notification
  capability. The header has a Connect wallet button (it opens Borrow's connect panel; "Look without a wallet" stays).
- **The ME Pass mini-app follows option (c): the same address on both networks** (app/MINIAPP.md §5).
  It is read-only until ME confirms ME Pass signs on testnet.

- **Network and currency are stated up front** (Eddy, 2026-12-17). The landing page's first screen, the FAQ and the README
  say the live demo runs on ME testnet with free test MEC, and that mainnet will have pools in USDT and USDC (`uusdt`,
  `uusdc`: both registered with 6 decimals in me-hub `x/gravity/keeper/genesis.go`; mainnet `uusdc` supply not verified).
  One pool lends one denom, so USDC is a second pool with its own records. The hero's live-record button opens
  the clean climb (`CLIMB_BORROWER`, borrower3); `RUN_BORROWER` stays the lifecycle borrower.
- **The loan fee is 1% per loan** (`fee_bps` 100 in every config and the test defaults).
  The submission states it as about 26% a year on the real 14-day term (365/14 × 1%).
- **Tier promotion has two brakes against bust-out farming**, validated in
  `validate_config`. Both are 7 days (604800 s) in `instantiate.testnet.json` and 60 s in
  the demo copy:
  - `min_promotion_age_secs`: 1 to `loan_term_secs`,
  - `promotion_cooldown_secs`: 1 to 365 days.

## How promotion works

An on-time repayment always counts as on time. It adds +25 to the score (up to +300) only
if the loan used at least `min_utilization_bps` (50%) of its limit, so dust loans can't
farm the score. It raises the tier by one only if all of these hold (`promotion_check` in
`contract.rs`):
1. No defaulted loan of that ME ID is unpaid (otherwise `frozen`).
2. The tier is below the top.
3. The loan used at least `min_utilization_bps` (50%) of the limit at the time.
4. The loan was outstanding at least `min_promotion_age_secs`.
5. The last promotion was at least `promotion_cooldown_secs` ago (`last_promoted_at` on
   the credit record).
6. No other loan of that ME ID is past due + grace (0.4.3; otherwise `overdue`).
7. The score allows the new tier's limit (0.4.4; otherwise `score`): `effective_tier(tier + 1, score) > tier`.

More rules:
- **Attribute:** each repayment reports `promotion` = `promoted`, `too_young`, `cooldown`,
  `low_utilization`, `top_tier`, `frozen`, `overdue`, `score` or `none`. wasmd rejects empty attribute values, so it's
  never empty.
- **Query:** the `credit` query returns `next_promotion_after`.
- **Demotion:** a late repayment drops one tier, and a default resets the tier to 0.
- **Repaid after grace (0.4.4, Eddy 2026-12-11):** a borrower's repayment that closes a loan after due + grace books
  a default (+1 default, tier 0, not frozen, attribute `default_booked`=`true`). `FundVault` and `VerifyCommitment`
  refuse past grace (`PastGrace`); vault payments by AutoRepay or MarkDefault are unchanged (`tests_after_grace.rs`).
- **Vault money past grace (0.4.5):** what counts is what the vault held when grace ended. `WithdrawVault`
  refuses past grace, AutoRepay refuses a loan past its own grace (MarkDefault spends the vault first; if it covers the
  loan it closes late, `instead_of: default`), and the keeper sends MarkDefault then. `next_tier_limit` is the ladder
  entry above the tier the score allows.
- **The score caps the tier (0.4.3, Eddy 2026-12-11):** the limit is read from the tier held down to what the
  score allows: tier 2 and up need 400, tier 1 needs 300 (the scale's floor, so it never bites). Eddy, 2026-12-11: keep it that way;
  no real tier-1 floor (a default already resets the tier to 0 and freezes the ME ID, so a second cut would only double-count it).
- **Commitment bonus:** it lifts tier 0 to 1 once, and counts as a promotion for the
  cooldown. The fixed deposit must stay locked at least one more loan term.
- **Commitment while locked (0.4.6, Eddy 2026-12-12 "+30 only while locked"):** `COMMITMENTS` stores the
  deposit id and `locked_until` (its end_time) per ME ID; `commitment_verified` is computed from it on every read, so
  the +30 lapses on its own. A later commitment is a renewal (`renewal` attribute): +30 back, no tier change. One
  counts at a time (`BoostUsed`). Migrating from before 0.4.6 dates old commitments as lapsed (`commitments_dated`).
  Query `commitment { did }` (`tests_commitment.rs`).
- **Real settings:** reaching tier 3 takes at least three 7-day loans.
- **Tests:** `bust_out_farming_stays_at_tier_zero`,
  `bust_out_farming_cannot_pass_tier_one_within_the_cooldown`,
  `early_repayment_counts_on_time_and_raises_the_score_but_not_the_tier`,
  `promotion_works_once_both_rules_are_met`,
  `cooldown_blocks_a_second_promotion_inside_its_window`,
  `commitment_bonus_starts_the_cooldown`.

## Security (SECURITY.md, contract 0.3.0)

Three hostile reviews by separate AI agents plus an attack list, then internal reviews (0.4.1 to 0.4.7); every finding has a test that failed
first. Rules the code now enforces (don't undo them):
- The Did answer counts only if `info.address` equals the queried address: me-hub keeps an
  old address's entry after ME re-binds an ME ID (A7).
- No deposits into a layer with unrecovered losses (`TrancheImpaired`); the admin's
  per-loan `WriteOff` reopens it, and money repaid on a written-off loan is income split
  by assets (A1, B1).
- Deposits are locked one loan term, fixed at deposit (A2, B4). Exits are priced with
  overdue principal written down (A3). A first-loss exit must cover its minimum of the
  money lent out; new loans still need first-loss at its minimum share of the pool, and
  senior deposits that would break that are refused (A4, B2).
- The fee rounds up (at least 1 unit per loan). MarkDefault spends the vault first, and
  AutoRepay refuses while a same-ME-ID loan is past grace (A12, B3).
- Config: durations at most 10 years; `autorepay_window_secs <= loan_term_secs -
  min_promotion_age_secs`; admin, underwriter and treasury distinct from each other's
  roles and from the contract. Unknown KYC numbers fail closed.
- `migrate` refuses foreign state, downgrades and anything older than 0.3.0.
- Tests: `cargo test` runs 191 tests (176 in rillo-credit, 15 in rillo-paylater), including random action sequences
  (`PROPTEST_CASES` for more); the harness checks every invariant after every message.

## Open questions (answer from sources before building on them)

Researched 2026-11-27 against me-hub `1e9eff8` (mainnet's exact commit), me-docs
`8d61beb`, the live testnet LCD and ME's own web apps. Status, answer, source, confidence.

1. **Testnet MEC. ANSWERED (high).** ME's faucet at https://www.mec.me/en-US/faucet
   gives 2 MEC per address per day (resets 00:00 UTC). Claiming needs an email one-time
   code and a Cloudflare Turnstile check in a browser, and MEC arrives "within 2 hours".
   No ME ID is needed to claim.
   - Docs: me-docs `docs/development-guides/developer-guide/node-deployment/node.md:150`
     and `testnet-node-setup-guide.md:52` list the faucet URL.
   - Page rules: `GET https://mex0xzfdsaofficiagw1.meapi.live/faucet/web/page/content/list?pageName=Faucet&language=en_US`
     returns `faucet_desc_1` "Limited to one claim per address per day (Resets at UTC+0
     00:00)" and `faucet_desc_2` "You can claim 2 MEC test tokens each time".
   - Status: `.../faucet/web/comm/dict?dictType=faucet_status` returns `"fasle"`. The page
     JS treats `"true"` as maintenance (it opens the maintenance modal), so the faucet is
     open.
   - API: claim is `POST /faucet/coins/claim` with `{address, chain, email, signature,
     verifyCode}`, after `POST /faucet/coins/sendCode`.
   - On chain: payer `me179xwehdna9e3j0g70hphydk0ve08gfuz30kq53` (564 txs since 2026-11-13,
     every one a 2 MEC `MsgSend`, about 998,863 MEC left). A recipient with no ME ID
     (`me1znum89...`) was paid.
   - Eddy has to claim himself, in a browser.
2. **Testnet ME IDs. ANSWERED: yes, level 2 (high).** The same faucet page has a
   "Testnet ME ID" tab. It issues simulated ME IDs with no real identity check: "The
   Testnet ME ID is only used to simulate business logic verification ... and does not
   involve real legal identity verification".
   - Levels: an unverified address can apply straight for Real-Person (level 1) or
     Advanced (level 2). A level-1 address can apply for Advanced.
   - API: `POST /faucet/kyc/auth {address, authLevel: NORMAL_AUTH|ADVANCED_AUTH,
     signature, token}`, where the token is from Turnstile. Status is
     `GET /faucet/kyc/info?address=`.
   - On chain, ME's issuer then sends `kyc.MsgApprove` (level 1) and `kyc.MsgUpdate`
     (level 2). Example `me1dsyy...`: Approve at 03:11:52, Update to `KYC_LEVEL_TWO` at
     03:13:50, faucet 2 MEC at 03:14:00 (2026-11-27). Signer `me1ysp96...` is issuer DID
     `0000000000002` in `GET /metaearth/kyc/protocol`.
   - Of the last 40 faucet recipients, 10 hold `KYC_LEVEL_TWO`.
   - `/kyc/info` matched the chain for all 3 addresses checked (ADVANCED = level 2,
     NORMAL = level 1, UNVERIFIED = no DID).
   - Source: only KYC issuers can create DIDs. `x/did/keeper/msg_server.go:25-27`
     disables `MsgCreateDid`, and `x/kyc/keeper/msg_server.go:33-51` requires the signer's
     DID to be in the kyc service's issuer list. Sub-accounts are refused (`FAUCET30012`).
   - Consequence: the whole lifecycle, including borrows and a default, can run on testnet.
   - Unresolved oddity: 83 of the last 100 `MsgApprove`s name issuer `me1mhhv44t...`, which
     has no DID now, yet succeeded. The current source would reject that. It doesn't
     change the answer.
3. **Mainnet upload permission. ANSWERED: Everybody (medium; re-verify).**
   - Query: `GET /cosmwasm/wasm/v1/codes/params` →
     `{"code_upload_access":{"permission":"Everybody"},"instantiate_default_permission":"Everybody"}`.
     Mainnet has 5 codes, all from `me10q2px8...`.
   - The same node reports chain id **`me-chain`**, not `mechain_100-1`. This matches me-docs
     `docs/development-guides/for-developers.md:61` and the explorer bundle
     (`IBC_NET_TYPES={"me-chain":"ME HUB"}`). Fix this in Verified facts.
   - Other mainnet values from that node: `med v2.0.18-4-g1e9eff8a`, wasmd v0.43.0,
     wasmvm v1.4.1, min gas price `0.02umec`, `tx_size_cost_per_byte` 10 (testnet 100),
     uusdt supply 17,911,893,931.
   - **Caveat:** these were read through the explorer's backend proxy
     (`nexus.me-network.me/api/nexus/node/...`), which answers only with the explorer's
     Origin and a browser User-Agent. That is not a sanctioned developer route, so it was
     stopped. Re-check from an official endpoint before relying on it.
4. **Mainnet endpoint. STILL OPEN.**
   - No public mainnet RPC or LCD is published in me-docs (the mainnet guide has only
     `localhost` and the placeholder `"mainnet seed node addresses"`) or in me-hub.
   - ME's apps use their own backends: the explorer uses `nexus.me-network.me` (scan API
     with an LCD pass-through, gated by Origin) and `explorer.melare.cloud`. The bridge uses
     `bridge.mec.me/api` and ME Pass's `walletconapp.mec.me` (Nuxt runtime config in the
     page HTML). Both apps use `disable-devtool`, which sends automated browsers to
     `about:blank`.
   - Guessed hostnames (`rpc/lcd/api.mec.me`, `*.mechain.io`, `hub-26657.*`) do not
     resolve.
   - Routes left: run a mainnet full node (me-docs `mainnet-node-setup-guide.md`, but the
     seed peers aren't published), broadcast through ME Pass (the bridge signs there), or
     ask ME (devsupport@mec.me, listed on the faucet page). Not contacted, per instructions.
5. **Mainnet cost. ESTIMATED; exact figures need a simulation (medium).**
   - Fee rules: `max(0.02 umec × gas limit, 10,000 umec)` per tx, and 1 MEC = 10^8 umec.
     Sources: `app/ante/fee_deduct.go:27,333-362` and `app/params/config.go:16-18`; the
     floor is `minimumFee = 10000umec`. Cosmos txs skip the EVM feemarket price
     (`app/ante/handlers.go:88-123`).
   - Fee split: 10% / 20% / 30% / 40%, and the 40% on a single-message wasm execute goes
     to the contract's creator (`fee_deduct.go:198-262`). Rillo's own demo txs therefore
     refund 40% of their fees to the deployer.
   - Upload: gas ≈ (gzip bytes + 400) × tx_size_cost + 3 × wasm bytes + 75k. This fits
     three testnet `MsgStoreCode`s within 2% (`x/wasm/types/gas_register.go`
     CompileCost 3, no me-hub override). The 0.2.0 build is 466,035 B raw, and 156,589 B
     after a level-9 gzip. CosmJS uploads with a 1.1× gas margin.
     - Mainnet: about 3.35M gas, **about 0.00067 MEC**.
     - Testnet: about 18.9M gas, about 0.0038 MEC.
   - Instantiate and each execute: testnet gas is median 205k and 235k (max 424k and 946k).
     With CosmJS's 1.4× margin most land on the floor, so **about 0.0001 to 0.00027 MEC
     per tx**. The floor is enforced: none of 144 sampled testnet wasm txs paid less, and
     CosmJS "auto" fees fall below it, so `deploy/lib.mjs` applies the floor itself.
   - Full run (upload + instantiate + 16 executes): **about 0.0023 to 0.005 MEC**. The
     testnet demo run's budget at the 1% fee is in DEMO.md: 0.1557 MEC including the lent
     amounts, which is less than one faucet claim.
     The USD value isn't verified here.
   - Smallest USDT seed (uusdt has 6 decimals, `x/gravity/keeper/genesis.go:327-330`):
     **2 USDT** = first-loss 1 USDT + senior 1 USDT, with a 1 USDT loan and a tier-0 limit
     of at least 1.01 USDT (the 1% fee is included).
     - Borrowing needs first-loss > 0 and junior ratio ≥ `min_junior_ratio_bps`
       (`open_loan` in `contract.rs`).
     - `apply_loss` in `pool.rs` takes junior first, so the default shows
       `first_loss_absorbed=1000000, senior_absorbed=0`.
     - There's no minimum deposit.
     - If the borrower is Eddy's own ME ID, the defaulted 1 USDT stays with him. That ME
       ID is then frozen in this contract until repaid.
   - **Timing:** a default is only possible after `due + grace` (`exec_mark_default` in `contract.rs`),
     which is 21 days with the testnet config. A mainnet default before Dec 21 needs a
     short `loan_term_secs` / `grace_secs` at instantiate. Eddy decides that trade-off.
   - To replace these estimates with exact numbers, simulate on testnet with a funded key,
     or run a local single-node chain from me-hub's `scripts/start_localnode.sh`. The
     local chain wasn't run: blocked this session, pending Eddy's approval.

## Week 2 research: ME Pass mini-app (2026-11-27)

Sources:
- **ME's Open Platform docs**, the five articles at
  `https://mepassportal-open.mec.me/en-US/docs/article_1` to `article_5`:
  1. Open Platform Operating Guide, updated 2026-05-19
  2. Unified JSBridge Integration Guide, updated 2026-05-10
  3. Mini App Host Integration Guide, updated 2026-06-05
  4. Mini App Host Framework Overview, updated 2026-06-05
  5. Authorization API Documentation, updated 2026-08-01
- **me-hub `1e9eff8`**
- **the public testnet LCD**

1. **Can a mini-app run against testnet (`mechain_400-1`)? NOT VERIFIED; treat as
   mainnet-only until ME confirms.**
   - None of the five articles mentions testnet, a chain id or a network setting.
     `getUserInfo` returns only `address`, `authStatus` and similar fields (JSBridge
     §5.1), and no network.
   - The guide has a "UAT" environment ("the test domain environment used in this guide",
     Operating Guide §1.3; joint debugging in UAT, §3 stage 4). It doesn't say which chain
     UAT's ME Pass signs on. §5.1 names a UAT portal address, but that is **unverified**:
     Eddy found it doesn't exist, and it reset the connection twice from here.
   - Route: ask ME (devsupport@mec.me), or test on a phone with a UAT ME Pass build.
   - Until then, the judge path can't depend on the mini-app reaching the testnet demo
     copy.
2. **`sendAuthSign` with `MsgExecuteContract`: documented, but ME may have to enable it
   per project.**
   - JSBridge §5.14: `type: 'MsgSend' | 'MsgNewRecord' | 'MsgExecuteContract'`, with
     `contract`, `msg`, `funds`, `feePayer?`. The result is `authSignResult` and
     `txnData`.
   - Its documented use is "execute a contract for Swap order placement/cancellation".
     The fields are generic, so a Rillo `{borrow:{amount}}` fits. But Framework Overview
     §3.3 says "do not assume that signing ... capabilities can be enabled directly for
     every project".
   - Other rules: never auto-retry signing (Framework Overview §9.2); keep display
     amounts apart from base-unit amounts (§6.1).
   - **`feePayer` is undocumented**: it's a bare optional string. Whether ME Pass puts it
     in the SDK `fee.payer` or `fee.granter` is unverified.
   - Chain side (verified): the fee comes from the fee payer, which is the signer by
     default. A third party can pay only through x/feegrant: `fee.granter` plus a prior
     `MsgGrantAllowance` from that granter to the user (`app/ante/fee_deduct.go:135-179`,
     `UseGrantedFees`). A `fee.payer` other than the signer would have to co-sign, which
     ME Pass can't do for us.
   - Testnet proof: `MsgExecuteContract` txs with `fee.granter` set, an empty `payer`
     and a single signer succeed. Example: tx `79AEE9C05920A15A...` (2026-11-27), from
     another team's granter `me1r7ss...`, which also uses `AllowedMsgAllowance`.
   - "Gas paid by Rillo" therefore means two things:
     - Rillo's sponsor key sends each user an `AllowedMsgAllowance` (MsgExecuteContract
       only, with a spend cap and an expiry).
     - ME Pass sets `fee.granter` = sponsor. That second half is unverified.
   - Verified live on the demo copy (2026-12-11, `demo/growth.mjs`, `demo/runs/<contract>.growth.md`):
     the sponsor's `AllowedMsgAllowance` (MsgExecuteContract only, 0.01 MEC, 7 days) paid the gas of a
     borrow and a repay signed by the borrower with `fee.granter` set; the borrower paid only the 1% fee.
   - ME's DAO-only alternative is free-gas accounts (`MsgFreeGasAccount`,
     `x/dao/keeper/msg_server.go:57-63`), and ME's "gas subsidies for quality emerging
     apps" apply "in the early stage after launch" (Operating Guide §1.3). Neither works
     before listing.
3. **A dev build runs before approval, for up to 10 "experience member" ME addresses.**
   - Operating Guide §5.3: "Experience member addresses: enter ME addresses, up to 10.
     After adding experience members, they can verify the mini-program in the
     development version or the version pending release." §5.4 repeats this.
   - Prerequisites:
     - ME Pass QR login and developer verification (§5.1-5.2, immediate to 1 business
       day),
     - an app record,
     - a public HTTPS callback address (§5.3),
     - a version, as a zip file or a service URL (§5.4).
   - Review takes "1~5 business days" (§5.5), and nothing can be added while a version
     is under review.
   - The docs don't say whether experience members need an ME ID. ME Pass 3.0 holds up
     to 9 addresses per mnemonic (§4.1).
   - Consequence: judges can open the mini-app before approval only if their addresses
     are added as experience members. To be live for everyone by Dec 21, submit for
     review by about Dec 12.
4. **Fastest no-signup judge route: a public read-only web page.**
   - The testnet LCD and RPC answer browsers directly: both send
     `Access-Control-Allow-Origin: *`, checked on `/cosmos/base/tendermint/...` and
     `/status`. So a static page can query the contract from the visitor's browser with
     no backend, wallet or key, through
     `/cosmwasm/wasm/v1/contract/<addr>/smart/<base64>`. It can show:
     - the pool (both layers and the first-loss ratio),
     - "score by address", via `credit_by_address`, which resolves the ME ID on chain,
     - the recorded run, from `demo/runs/<contract>.md` with explorer links.
   - Host it on a free tier, for example GitHub Pages (zero spend).
   - Next to it, a "Try in ME Pass" link opens the mini-app for ME ID holders.
   - No personal data: the page needs only onchain data. The mini-app should use
     `getUserInfo().address` and the onchain Did query, not the Authorization API, whose
     decrypted payload carries name, phone and email (Authorization API §7, rule 3).

## Research: ME Pass mini-app, round 2 (2026-11-30)

Full answers with citations are in app/MINIAPP.md. In short:
- **What ME's portal code shows** (the docs say less):
  - a version is one `.zip` of at most 5,242,880 B (10 MB for official accounts), stored by ME;
  - launch type FILE or SERVER;
  - up to 10 experience-member addresses, defaulting to the developer's own.
- **What it changes:** GitHub Pages isn't needed for the mini-app.
- **`getUserInfo` is in the standard set** "available to every mini app" (JSBridge §3). Signing may
  need ME to enable it (Integration Guide §3.3). There's no message-signing method, so option (b)
  isn't possible.
- **Addresses are chain-independent** (`app/params/config.go:20`, prefix constant `me`). An ME Pass
  address is the same `me1…` on testnet, where it can be given a testnet ME ID on ME's faucet page.
- **The testnet LCD answers any origin** (`*`, including `null`/`file://`), and Chromium fetches it
  from a file page.
- **Unverified until Eddy's phone test:**
  - ME Pass's own WebView rules (CSP, allow-list, how the zip is served);
  - which network `getUserInfo`'s address belongs to.
- **ME Pass's code can't be read:** it's app-store only, and the ME Pass extension is withdrawn.

## Research: how users sign on testnet (2026-11-27)

The ME Pass mini-app is treated as mainnet-only.

Sources:
- **ME's faucet page code:** www.mec.me/en-US/faucet and its JS chunk.
- **ME's bridge page code:** bridge.mec.me.
- **The Meta Earth Wallet extension:** v3.5.10, downloaded from Google's extension update
  endpoint and read, not run.
- **The live testnet LCD.**
- **Keplr's docs:** docs.keplr.app/api/guide/suggest-chain and
  docs.keplr.app/api/multi-ecosystem-support/evm.
- **Leap's docs root:** docs.leapwallet.io.

The extension ID and download link are confirmed by ME's bridge code. The Keplr and Leap
URLs are **not ME URLs**: they loaded live from the vendors (HTTP 200) but aren't confirmed
by any ME source (rule 10). `nexus-beta.explorer-testnet.me` is confirmed by the
extension's own config.

1. **A testnet ME ID binds to whatever address is typed into the faucet; no wallet is
   connected (high).**
   - The form checks only that the address starts with `me`, is 41 characters and is
     alphanumeric (function `M` in the faucet chunk).
   - The `signature` field is the page RSA-encrypting `<address>_<timestamp>` with an
     embedded public key (function `B`). It's a request token, not a wallet signature.
   - On chain, the issuer's `MsgApprove` carries an empty pubkey (`"key": ""`).
   - So the holder keeps whichever key produced that address, in any wallet.
   - Of 60 recent testnet ME ID holders, 51 have never signed a tx. The 9 that have use
     both key types: 6 `/cosmos.crypto.secp256k1.PubKey` and 3
     `/ethermint.crypto.v1.ethsecp256k1.PubKey`.
   - All 9 sign with `SIGN_MODE_DIRECT`, and none use EIP-712 extensions.
   - Example: eth_secp256k1 account `me145dl2sphkuc...` ran successful
     `MsgExecuteContract` txs on 2026-11-23 to 25. So the chain accepts both key types
     for contract calls.
2. **The Meta Earth Wallet extension can sign a testnet `MsgExecuteContract` (medium: read
   from its code, not tried end to end).**
   - ME's bridge links it as wallet "metaearth", with download link
     `chromewebstore.google.com/detail/meta-earth-wallet/baokghoddjopfpobfonciijjedpfbnfc`,
     and detects `window.meWallet`. The bridge itself only calls `connect`, `getAccount`,
     `disconnect` and `on`.
   - The extension (manifest "Meta Earth Wallet" 3.5.10) injects `window.meWallet` with
     `connect`, `disconnect`, `getAccount`, `estimateGasFee`, `getStakingDetail`,
     `requestTransaction`, and `on`/`off("accountsChanged")`.
   - Dapp transaction types it allows: Transfer, CrossChainExchange,
     CrossChainTransaction, ContractDeploy, **ContractExecution**, the staking types and
     ExtractRewards. A `ContractExecution` payload is `contractAddress`, `msg` (a JSON
     string), `funds` (a JSON string) and `memo`, and it's checked before the approval
     popup.
   - Network: a user switch (`localStorage.currentNetwork`, Mainnet or Testnet). The chain
     id is `me-chain` or `mechain_400-1`. Testnet calls go to
     `nexus-beta.explorer-testnet.me` (in the extension's config).
   - The extension signs itself, then submits through ME's backend (`PUT /tx/send`); it
     doesn't broadcast to an RPC.
   - Keys: BIP39 at `m/44'/118'/0'/0/<i>`, i.e. coin type 118, not 60. From each key it
     can make a sha256 address (secp256k1) or a keccak256 address (eth_secp256k1, signed
     with a keccak256 digest).
   - A dapp can't set a fee granter, so the user pays gas.
   - Untested: the exact JSON the injected API expects. The bridge calls it with
     `JSON.stringify({...})`.
3. **Keplr: yes, as a suggested custom chain; Leap: not documented (medium).**
   - Keplr documents `window.keplr.experimentalSuggestChain(chainInfo)`, with `chainId`,
     `rpc`, `rest`, `bip44.coinType`, `bech32Config`, `currencies`, `feeCurrencies`,
     `stakeCurrency` and optional `features`.
   - Its docs recommend coin type 118 and list `eth-address-gen` ("Ethereum-style address
     generation using coinType 60") and `eth-key-sign` ("Transaction signing with
     Keccak256 hashing").
   - The docs don't say which pubkey type Keplr reports for such chains. Keplr's raw
     source files returned 404, so the validation rules are unverified.
   - With coin type 118 and no eth features, Keplr produces plain secp256k1 keys, which
     me-hub accepts (point 1). Standard CosmJS then works unchanged.
   - Coin type 60 / eth_secp256k1 through Keplr needs the dapp to encode the
     `/ethermint.crypto.v1.ethsecp256k1.PubKey` type itself. That's untested.
   - Leap's docs say `window.leap` "mirrors prominent wallet standard Keplr's API", but
     no custom-chain or eth_secp256k1 page was found.

**Recommendation (Eddy decides).** For a testnet web app, the lowest-friction signing
route is:
- **Primary: the Meta Earth Wallet extension.** It's ME's own wallet, it has a testnet
  switch, and it supports `ContractExecution`, which also helps the "ME application"
  score.
- **Fallback: Keplr, through `experimentalSuggestChain`** with `chainId: mechain_400-1`,
  coin type 118 and bech32 prefix `me`.

Either way the user gets the testnet ME ID and MEC for that address from the faucet page
(email code + captcha, done by hand). Reading needs no wallet at all (rule 9).

Confidence:
- **Medium for the extension:** I read the code but haven't sent a tx.
- **Medium-high for Keplr with coin type 118:** the chain accepts secp256k1, and Keplr's
  suggest-chain is documented.

Before building on either: Eddy sends one `ContractExecution` / `MsgExecuteContract` on
testnet with each wallet. A third option, a browser-held burner key, has the least
friction but keeps a key in browser storage. It's for testnet only, and rule 3 argues
against it.

Mainnet means real money and an unaudited contract: tiny limits, a small pool, and a
separate admin key that can pause (pause blocks new loans only) and migrate.

## Plan

- Week 1 (to Dec 4): contract and tests (done), testnet deploy path (done, not yet
  deployed), answer the open questions, deploy to testnet, then mainnet if cleared.
- Week 2 (to Dec 11): ME Pass mini-app with gas paid by Rillo, underwriting and repayment
  agents, score lookup.
- Week 3 (to Dec 18): live run on the testnet demo copy with advanced testnet ME IDs,
  including a late payment and a default (`demo/run.mjs`, DEMO.md). Submit the mini-app
  version for review by about Dec 12 (review takes 1 to 5 business days).
- Dec 19 to 21: demo video (Remotion with an ElevenLabs voiceover) and submission.

## Layout

- `deploy/`: `deploy.mjs <config.json>` (multisig + Rillo upload and instantiate, admin
  handover, verify; `--verify <rillo>` read-only), `multisig.mjs` (admin checks, handover,
  verifyAdmins), `lib.mjs` (shared chain settings, hidden key prompt, fee floor),
  `instantiate.{demo,testnet}.json` and `admin.{demo,testnet}.json` (signers, threshold 2, voting
  period). `scripts/build-multisig.sh` builds the multisig wasm.
- `demo/run.mjs`: the testnet lifecycle runner; run records go to `demo/runs/`. `demo/link.mjs`: the
  linked-wallet run (0.4.0, code 113), signed as eth_secp256k1 through `deploy/ethsign.mjs`.
  `demo/agentline.mjs`: 0.4.1 on chain (code 114) and the demo agent's live 0.1 MEC line, left open for `--watch`.
  `demo/ai-agent.mjs`: a model (Gemini free tier, key as a proxy network secret, `NODE_USE_ENV_PROXY=1`) drives the agent
  through the MCP server; `demo/runs/<contract>.ai.md` puts three sessions of 2026-12-11 together, one with a late repay. `--open` gives the model a shopping list with priorities and no amounts (`.ai-open.md`).
  `demo/freeze.mjs`: the linked EVM wallet defaults, the keeper marks it, the main wallet and the agent are refused,
  repaying thaws it, and two qualifying loans climb back; resumable from its saved `.freeze.json`.
  `deploy/migrate.mjs` names its record after the version (`.migrate-0.4.0.md`, `.migrate-0.4.1.md`, `.migrate-0.4.2.md`, `.migrate-0.4.3.md`, `.migrate-0.4.4.md`, `.migrate-0.4.5.md`, `.migrate-0.4.6.md`, `.migrate-0.4.7.md`; 0.3.1's is `.migrate.md`).
  `demo/overdue.mjs`: a second ME ID (2612117228666, `me1wg7g4kckvn6zd2rnqteln2rxstg704cdcrhx2g`, key `borrower2` in the
  throwaway set) lets a loan run past grace on 0.4.3: no free credit, Rillo and the shop refuse, `promotion: overdue`.
  `demo/aftergrace.mjs`: 0.4.4 live: the first borrower's on-time repay reports `promotion: score`, the second's loan runs past grace,
  the vault is refused, the repay reports `default_booked`. `demo/vault.mjs`: 0.4.5 live: vault filled just before grace
  ends, then a refused withdrawal and AutoRepay, and the keeper's MarkDefault closes the loan late from the vault.
  `demo/renew.mjs`: 0.4.6 live: borrower2's first commitment (tier 0 to 1), a refused second one while it is locked,
  and borrower 1's renewal of the commitment the upgrade dated as lapsed (1-day deposits 26 and 27, to 2026-12-13).
  `demo/climb.mjs`: a third ME ID (2612174701863, `me1gsajfkrm52esqky8n38rf5le5kj8puzsaklt73`, key `borrower3`) with no
  history climbs tier 0 to 3 in three on-time loans at 60% of each limit on 0.4.7 (`.climb.md`, 2026-12-17; JUDGES.md step 2).
  `deploy/verify-runs.mjs` (`npm run judge`) re-checks every record and code hash with no key; the Run screen folds
  every section but the lifecycle.
- `app/`: the public web app (Vite, Preact, TypeScript; BRAND.md for the brand, Eddy's four design
  principles and the four motifs, DESIGN.md for the research, README.md for checks). Every
  illustration is built from `src/components/motifs.tsx` (step, person, ring, light). The landing
  page tells a story: Before (dark), the Shift (the ME ID arrives), After (light). Screens have real URLs (`?v=pool`, `?v=score&a=me1…`). The landing
  page states the product's real terms from `app/src/contract/terms.ts` (USDT 5/20/50/150, 1%, 14-day
  term, 7 days' grace, 7-day hold and cooldown, from the contract's defaults); the demo's shortened
  terms appear only on the run page and in the FAQ. It reads the
  testnet LCD in the browser (tx searches page through `pagedTxs` in `app/src/lib/lcd.ts`: the LCD returns at most 100 a page); the contract address is the one setting in `app/src/config.ts`
  (empty = labelled sample data). Hosting is Eddy's call: the experience link is https://tryrillo.vercel.app/
  (Vercel Hobby, set up by Eddy 2026-12-12); GitHub Pages mirrors it at https://ueddy.github.io/Rillo/ (needs a
  public repo on the free plan; `.github/workflows/app.yml` deploys only then).
- `app/MINIAPP.md` and `app/src/mepass/`: the ME Pass mini-app build of the same app
  (`npm run build:mepass` packs `app/release/rillo-mepass-<version>.zip`). It is read-only:
  `getUserInfo` gives the address and status (nothing else is kept), and the same address's testnet
  record is read from the LCD. It loads from a file URL too (classic script, inlined font).
- `agents/`: the underwriting agent (hard rules decide; a model only words the reason, and a
  validator rejects any number not in its input), the keeper (not AI: AutoRepay and
  MarkDefault, journalled, simulated first) and the MCP server (stdio, any MCP client, key from `--key-file`; `rillo_line_status`,
  `rillo_accept_line`, `rillo_borrow`, `rillo_repay`, `rillo_loans`; agent key only; refuses over-limit before the
  chain). One key per agent, testnet only; secrets from a hidden prompt, a role variable or (MCP) a private key file,
  redacted from every log. `npm test` runs a full simulated run against a mock LCD built on the
  app's typed mock; `--check` reads the live testnet LCD. RESEARCH.md: free model tiers,
  GitHub Actions, MCP SDK v2 (`@modelcontextprotocol/server` 2.4.0). `demo/run.mjs` runs the
  agents for steps 15, 16, 17, 19 and 22. `.github/workflows/agents.yml` runs while the repo
  variable `RILLO_AGENTS_ENABLED` is true (on since 2026-12-11; first run 48847943538, first scheduled run 48872748531, which lowered a cap). The underwriter's reason
  checker also checks each figure's role (`rolesFor`); `ERRATA` in app/src/contract/run.ts corrects a reason on chain.
- `contracts/rillo-paylater`: a sample shop's pay-later contract that decides with a Rillo record (one
  `credit_by_address` query; depends on `rillo-credit` with feature `library`). 15 cw-multi-test tests next to the
  real Rillo contract. Testnet code 112, shop `me1q8afd22a4xc8cquen7zlzpuy8tqw0h63d0r38j45w5q5yl5wd09s3gtnmp` (no wasm
  admin); `demo/paylater.mjs` runs it (record `demo/runs/<contract>.paylater.md`); the Score screen shows its live
  quote. `rillo-credit/src/lib.rs` allows the unused entry-point import in library builds. Deployed code rebuilds only
  from the commit that recorded it (panic locations are in the wasm): codes 111/112 from `71aed17`, code 113 (0.4.0,
  `8123f5bb…`) from `bc54aad`, code 114 (0.4.1, `c8649669…`) from `86655a9`, code 120 (0.4.2, `6c9f27b3…`) from the 0.4.2
  commit (`d32ecab`), code 129 (0.4.3, `d7d8561a…`) from `e4e3985`, code 130 (0.4.4, `6456bbd4…`) from `3de85d4`, code 131 (0.4.5, `b2649d74…`) from `cc49da1`, code 132 (0.4.6, `46286419…`) from `f757c90`, code 187 (0.4.7, `007fa657…`) from `3968ebb` (DEPLOY.md checksum table). 0.4.2 refuses any borrow on an
  ME ID with a loan past due + grace (`PastGrace`), marked or not (`tests_overdue.rs`). 0.4.3 (`tests_score_tier.rs`): the
  score caps the tier (`score.rs` `TIER_MIN_SCORE` [0, 300, 400], Eddy's rule), the credit query shows `available` 0
  while a loan is past grace (its keys never change: deployed readers deny unknown fields), and no promotion meanwhile
  (`promotion` = `overdue`).
- `contracts/rillo-credit`: the contract. `meid.rs` (ME queries), `pool.rs`
  (senior/first-loss accounting), `score.rs` (score and limits), `contract.rs`. Tests:
  `tests.rs` (harness: mock ME Hub, simulated bank, invariants), `tests_attacks.rs`,
  `tests_audit.rs`, `tests_audit2.rs`, `tests_audit3.rs`, `tests_lifecycle.rs`, `tests_props.rs` (proptest),
  `tests_accept.rs` (agent acceptance), `tests_link.rs` (linked wallets, 0.4.0/0.4.1), `tests_overdue.rs` (0.4.2),
  `tests_score_tier.rs` (0.4.3), `tests_after_grace.rs` (0.4.4/0.4.5), `tests_commitment.rs` (0.4.6), `tests_multisig.rs` (cw-multi-test 0.20.1 with the real
  cw3-fixed-multisig).
  SECURITY.md has every finding, its test and its fix.
