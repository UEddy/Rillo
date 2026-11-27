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
  Testnet chain id `mechain_400-1`, LCD `beta-hub-1317.explorer-testnet.me`.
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

1. **Testnet MEC.** How does a new address get testnet MEC? ME's June 2026 press release
   (Chainwire, via The Block) mentions a developer faucet; ME's docs list it as in
   development. Find the real faucet or other route.
2. **Testnet ME IDs.** Can a new testnet address get an ME ID at KYC level 2 or higher?
   If not, testnet can only cover upload, instantiate, queries, deposits and rejected
   borrows, and the full lifecycle must run on mainnet.
3. **Mainnet upload permission.** Is `code_upload_access` on mainnet (`mechain_100-1`)
   Everybody, an allow-list, or governance only? If restricted, what's the route
   (Open Platform developer registration, a proposal, something else)?
4. **Mainnet endpoint.** A working mainnet RPC/LCD. It isn't in the docs or the Cosmos
   chain registry. Candidates: the mainnet explorer, the ME Pass app's or the bridge's
   network calls, the Open Platform docs.
5. **Mainnet cost.** Gas in MEC for upload, instantiate and a full demo run, plus the
   smallest USDT pool seed that still demonstrates first-loss absorbing a default.
   Eddy decides whether to spend it (zero-spend rule).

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
