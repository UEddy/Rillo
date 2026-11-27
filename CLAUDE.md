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
  `/metaearth.did.Query/Did`, `/metaearth.wstaking.Query/Region`,
  `/metaearth.wstaking.Query/FixedDeposit`. Requests are protobuf; responses are proto
  JSON with original field names (`kycLevel`, `status`, `sub_account`), enums as names,
  and 64-bit integers as strings.
- The Did query resolves an address to its ME ID. ME can move an ME ID to a new address,
  and sub-accounts do not resolve through this query. So credit is keyed by ME ID, never
  by address.
- KYC level 2 or higher is advanced verification. `regionId` on DidInfo is unused.
- The FixedDeposit query looks up by id only and ignores the address, so the contract
  must check `account == sender`. A fixed deposit can't be withdrawn before `end_time`.
- No ME ID precompile exists on the EVM side, so Rillo is a CosmWasm contract.
- USDT on ME Hub (mainnet) is the bank denom `uusdt`.
- Key types: med defaults to coin type 60 / eth_secp256k1 (`SetBip44CoinType`), but the
  ante handler falls back to the standard SDK check, so a plain secp256k1 coin-type-118
  key signs fine. The deployer is a dedicated key, never an ME Pass wallet phrase.

## Testnet (verified live, see DEPLOY.md)

- `mechain_400-1`, med v2.0.18. RPC `https://beta-hub-26657.explorer-testnet.me`.
- Code upload and instantiate permissions: Everybody. Min gas price `0.02umec`.
- No USDT on testnet: only `umec` (8 decimals) and one IBC denom. Testnet config lends umec.
- LCD `GET /metaearth/did/did?address=` mirrors the Did query the contract uses.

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
     CompileCost 3, no me-hub override). Rillo is 143,279 B gzipped and 430,374 B raw.
     - Mainnet: about 2.8M gas, **about 0.00073 MEC** with CosmJS's 1.3× margin.
     - Testnet: about 15.7M gas, about 0.0041 MEC.
   - Instantiate and each execute: testnet gas is median 205k and 235k (max 424k and 946k).
     Most fall under the floor, so **about 0.0001 to 0.00025 MEC per tx**.
   - Full run (upload + instantiate + about 16 executes): **about 0.0024 to 0.0048 MEC**.
     The USD value isn't verified here.
   - Smallest USDT seed (uusdt has 6 decimals, `x/gravity/keeper/genesis.go:327-330`):
     **2 USDT** = first-loss 1 USDT + senior 1 USDT, with a 1 USDT loan and a tier-0 limit
     of at least 1.03 USDT (fee is included).
     - Borrowing needs first-loss > 0 and junior ratio ≥ `min_junior_ratio_bps`
       (`contract.rs:310-318`).
     - `apply_loss` takes junior first (`pool.rs:78-89`), so the default shows
       `first_loss_absorbed=1000000, senior_absorbed=0`.
     - There's no minimum deposit.
     - If the borrower is Eddy's own ME ID, the defaulted 1 USDT stays with him. That ME
       ID is then frozen in this contract until repaid.
   - **Timing:** a default is only possible after `due + grace` (`contract.rs:558-560`),
     which is 21 days with the testnet config. A mainnet default before Dec 21 needs a
     short `loan_term_secs` / `grace_secs` at instantiate. Eddy decides that trade-off.
   - To replace these estimates with exact numbers, simulate on testnet with a funded key,
     or run a local single-node chain from me-hub's `scripts/start_localnode.sh`. The
     local chain wasn't run: blocked this session, pending Eddy's approval.

Mainnet means real money and an unaudited contract: tiny limits, a small pool, and a
separate admin key that can pause (pause blocks new loans only) and migrate.

## Plan

- Week 1 (to Dec 4): contract and tests (done), testnet deploy path (done, not yet
  deployed), answer the open questions, deploy to testnet, then mainnet if cleared.
- Week 2 (to Dec 11): ME Pass mini-app with gas paid by Rillo, underwriting and repayment
  agents, score lookup.
- Week 3 (to Dec 18): live run with real ME IDs, including a late payment and a default.
- Dec 19 to 21: demo video (Remotion with an ElevenLabs voiceover) and submission.

## Layout

- `contracts/rillo-credit`: the contract. `meid.rs` (ME queries), `pool.rs`
  (senior/first-loss accounting), `score.rs` (score and limits), `contract.rs`,
  `tests.rs` (lifecycle tests against a mock ME Hub).
