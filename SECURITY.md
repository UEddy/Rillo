# Rillo credit contract: security review

Scope: `contracts/rillo-credit` (CosmWasm, cosmwasm-std 1.5, for ME Hub: wasmd v0.43,
wasmvm 1.4.1), from main at `348c5a4` to version 0.2.0 on branch `harden-contract`
(reviewed 2026-12-01), then 0.3.0 on branch `agent-accept-multisig`: the agent's accept
step and the 2-of-3 multisig admin (reviewed 2026-12-03, §Version 0.3.0), and on through 0.4.8
(§Version 0.3.1 to §Version 0.4.8).
**The contract is unaudited by any third party.** Nothing here is a substitute for a
professional audit before mainnet money.

## How it was reviewed

1. **Attack list (F).** One test per attack class: shares, rounding, dust, denoms, casts,
   chain answers, identity, farming, agent lines, timing, griefing, keys, reentrancy,
   migrate, queries. Each asserts the safe behaviour, so it fails while the hole is open.
   File: `src/tests_attacks.rs`.
2. **First hostile review (A).** A separate AI agent, not a human or third-party auditor, read the code cold, with a hostile
   brief: steal funds, freeze funds, mint unearned credit, bypass KYC, break accounting.
   It wrote each exploit as a failing test and did not see the fixes being written.
   File: `src/tests_audit.rs`.
3. **Second hostile review (B).** A fresh AI agent attacked the code after the first round
   of fixes, focused on the new accounting and on access control. File:
   `src/tests_audit2.rs`.
   A third fresh agent (C) attacked only 0.3.0's accept step and admin handover, including
   the deploy scripts. Files: `src/tests_audit3.rs`, `deploy/audit3.test.mjs`,
   `agents/test/audit3.test.mjs`.
4. **Invariants after every message.** The test harness (`src/tests.rs`,
   `check_invariant`) follows a simulated bank and checks ten invariants after every
   message in every test:
   - **I1, real money:** contract balance = idle + vaults + protocol fees (+ donations),
     and no foreign denom.
   - **I2, lender money:** senior + first-loss assets = idle + lent.
   - **I3, shares:** each layer's total shares = the sum of its holders' shares.
   - **I4, vaults:** pool vault total = the sum of all vaults.
   - **I5 and I6, debt:**
     - lent = active principal outstanding;
     - each record's outstanding = what its loans owe;
     - active and unresolved counts match its loans;
     - unrecovered loss ≤ defaulted principal.
   - **I7, credit:**
     - score is 300 to 850;
     - limit ≤ the ladder at the tier, so the underwriter can only lower it;
     - frozen means limit 0 at tier 0.
   - **I8, agent lines:** a line's outstanding = principal owed on that agent's loans.
   - **I9, no value from nowhere:** lenders' withdrawals + their assets ≤ deposits +
     lender fees.
   - **I10, holders:** no holder's claim exceeds its layer.
5. **Property tests.** `src/tests_props.rs` runs random sequences of every action
   (deposit, withdraw, borrow, repay, vault, auto-repay, default, agent lines, caps,
   pause, write-off, fee claim, donation, an ME ID moving). There are 512 sequences per
   property by default, and 10,000 were run for this report. The sequences are up to 80
   steps long, and they include defaults, recoveries and write-offs. Every invariant is
   checked at every step, plus these step rules:
   - pause stops only new borrowing;
   - first-loss pays before senior;
   - a vault pays only its own ME ID's loans;
   - a freeze ends only by repaying that ME ID's defaulted debt.
6. **Lifecycle tests.** `src/tests_lifecycle.rs` drives three full stories through the
   public messages only:
   - a borrower: commitment bonus, promotion brakes, vault, default, ME ID moved
     mid-loan, recovery, climbing again;
   - an agent line, from open to reuse;
   - the admin side, with a loss that reaches senior and a write-off.

7. **Internal reviews.** From 0.4.1 on, each version fixes issues found in internal reviews of the whole
   project. Every fix has a test that failed first.

Fix commits on `harden-contract`: **`860c6e7`** (round 1: F and A) and **`ee86817`**
(round 2: B).

## Findings

Severity:
- **High:** funds can be taken or KYC bypassed.
- **Medium:** funds frozen, unearned credit, or a cheap denial of service.
- **Low:** limited griefing or an admin footgun.
- **Info:** hardening.

| ID | Sev. | Finding | Proof test | Status |
|---|---|---|---|---|
| A7 | **High** | **Old key keeps the ME ID after ME re-binds it.** me-hub's kyc `Remove` only deactivates the DidInfo; `Approve` writes the new address but never deletes the old address->did entry (`x/kyc/keeper/msg_server.go:33-112, 205-250`; `x/did/keeper/grpc_query.go:28-38`). So the Did query on the old address returns the re-activated ME ID, with `address` = the new one. The contract ignored `address`: the old key could drain the vault, borrow onto the owner's ME ID, verify a commitment and keep using its agent lines. | `a7_old_address_cannot_drain_vault_after_me_id_rebind`, `a7b_old_address_cannot_borrow_or_run_agent_lines_after_me_id_rebind` | Fixed `860c6e7`: the ME ID counts only if `info.address` equals the queried address (`meid.rs parse_did_response`). The app and agents check the same. |
| A1 / F-01 | **High** | **A newcomer can take a recovery.** Recovered principal went to whoever held the hit layer at repayment time. After a wipe, a 1-unit deposit minted as many shares as all old holders combined; a defaulter could recapture its own repayment through a helper wallet. | `a1_recovery_after_first_loss_wipe_is_not_stolen_by_a_one_unit_deposit`, `a1b_defaulter_cannot_recapture_its_own_recovery_payment`, `a_late_depositor_cannot_capture_a_recovery` | Fixed `860c6e7`: a layer with unrecovered losses takes no deposits (`TrancheImpaired`). |
| B1 | **High** | **Round 1's write-off re-opened A1.** The blanket `WriteOffLosses` cleared every unrecovered loss; a dust deposit then took ~99% of a later recovery, and senior's recovery went to first-loss. | `b1a_write_off_does_not_reopen_recovery_capture`, `b1b_write_off_recovery_reaches_senior` | Fixed `ee86817`: per-loan `WriteOff { loan_id }`; money repaid on a written-off loan is income split by both layers' assets (`pool.rs apply_income`), so a dust deposit gets dust. |
| A13 | Medium | **Repeated first-loss wipes overflowed the share math** (`multiply_ratio` panic), so first-loss could never be refilled and all lending stopped. | `a13_repeated_first_loss_wipes_cannot_brick_deposits` | Fixed `860c6e7`: no deposits into an impaired layer; share math is checked (error, never panic). See Known limits. |
| A2 | Medium | **A just-in-time deposit takes the fee.** A huge first-loss deposit right before a repayment took 41,538 of a 48,000 fee. | `a2_just_in_time_deposit_does_not_capture_the_fee` | Fixed `860c6e7`: a deposit is locked for one loan term (`UNLOCKS_AT`). |
| A3 | Medium | **Exit at full value ahead of a visible default.** During grace, an informed lender left at par and pushed the loss onto those who stayed. | `a3_lender_cannot_exit_at_par_ahead_of_a_visible_default` | Fixed `860c6e7`: an exit is priced with overdue principal written down, first-loss first (`overdue_principal`, `ACTIVE_BY_DUE`). |
| A4 | Medium | **A senior deposit halts lending.** A big senior deposit pushed first-loss below its minimum share: no loans, first-loss locked in. | `a4_senior_deposit_cannot_halt_lending_and_lock_first_loss` | Fixed `860c6e7`: senior deposits that would break the ratio are refused (`WouldThinFirstLoss`). |
| B2 | Medium | **A4's fix still let a whale lock first-loss in.** Depositing to exactly the minimum was allowed, and then every first-loss exit was refused. | `b2_senior_deposit_to_the_exact_minimum_does_not_lock_first_loss_in` | Fixed `ee86817`: a first-loss exit only has to cover its minimum of the money lent out (`pool.rs junior_covers`), not of the pool. New loans still need the pool-wide ratio. |
| A5 | Medium | **Free score farming.** Loans under 100 units paid no fee, and each on-time repayment added +25: 500 to 800 for free. | `a5_dust_loans_cannot_farm_the_score_for_free`, `dust_loans_still_pay_a_fee` | Fixed `860c6e7`: the fee rounds up, so every loan pays at least 1 unit (`loan_fee`). Only loans using at least `min_utilization_bps` of the limit earn the +25. |
| F-07 | Medium | **Promotion while frozen.** An on-time repayment of a second loan raised the tier while a default was unpaid. | `no_promotion_while_frozen` | Fixed `860c6e7`: `promotion_check` returns `frozen`. |
| A12 | Low | **A default stamped while the vault could pay.** A griefer could record a default even though the borrower's vault held enough to pay the loan. | `a12_mark_default_uses_a_funded_vault_first` | Fixed `860c6e7`: MarkDefault spends the vault first and defaults only the rest. |
| B3 | Low | **A12 bypassed by spending the vault on another loan first.** A griefer auto-repaid a later loan to empty the vault, then defaulted the overdue one. | `b3_stranger_cannot_reorder_vault_spending_to_force_a_default` | Fixed `ee86817`: AutoRepay refuses while a same-ME-ID loan is past grace (`EarlierLoanFirst`). |
| A10 / F-08 | Low | **Agent address squatting.** Anyone with an ME ID could bind someone's agent address to their own line. | `a10_agent_address_cannot_be_squatted`, `an_agent_can_leave_a_line_it_never_asked_for` | Fixed `860c6e7`: the agent may revoke its own line. |
| C1 | **High** | **The handover check passed a single-key "2-of-3".** cw3-fixed-multisig accepts unequal weights: voters weighted 2/1/0 read back as `absolute_count` 2 of total 3 with the right three addresses, so `verifyAdmins` certified it, yet signer 1 alone passes every proposal. | `c1_unequal_weights_let_one_signer_act_so_verify_requires_weight_one`, `C1: verifyAdmins refuses a multisig whose voters don't all weigh 1` | Fixed: `verifyAdmins` requires exactly 3 voters, each of weight 1 (the demo runner too). |
| C2 | **High** | **The handover check never looked at the multisig's code.** A contract that only answers `threshold` and `list_voters` like a 2-of-3 but obeys the deployer passed, and `MULTISIG_CODE_ID` skipped even the local hash check. | `c2_a_fake_multisig_that_answers_like_cw3_runs_other_code_so_verify_pins_the_code`, `C2: verifyAdmins refuses a multisig whose onchain code is not the pinned cw3` | Fixed: the multisig's onchain code checksum must equal the pinned cw3-fixed-multisig v1.1.2 hash, and Rillo's must equal the recorded 0.3.0 build; a given `CODE_ID`/`MULTISIG_CODE_ID` is checked before use. |
| C2b | Low | `--verify` without the signers' file accepted any three voters. | `C2b: verify without the signer list does not certify arbitrary voters` | Fixed: the file is required and checked. |
| C3 | Low | **An address ME re-bound away from an ME ID kept control of its agent lines** (it could revoke them or rewrite cap and expiry): the owner shortcut skipped the onchain check. | `c3_the_old_address_keeps_control_of_its_lines_after_an_me_id_rebind` | Fixed: the owner side is whoever holds the line's ME ID now, checked on chain every time (`load_line_for`). |
| C4 | Low | **Lapsed strangers' offers could hide a real offer** from `AgentLineOffers` (first 100 by ME ID, lapsed included), so the MCP tool reported "no open offer". | `c4_strangers_offers_hide_the_real_owners_offer_from_the_agent` | Fixed: the list skips lapsed offers and takes `start_after`; the new `AgentLineOffer { did, agent }` reads one offer directly, and the MCP tool uses it. |
| C5 | Info | SECURITY.md said acceptance needs the owner "not frozen", but accept didn't check it (borrowing was refused anyway). | `c5_an_owner_frozen_by_an_unpaid_default_can_have_an_offer_accepted` | Fixed: accept refuses while the owner's ME ID is frozen (`Frozen`). |
| C6 | Low | **The multisig build was pinned only at deploy time.** The build script printed the hash without comparing it; CI never ran the deploy tests; the optimizer was pinned by tag only. | `C6: the multisig build script and CI check the recorded sha256` | Fixed: the script fails on any other hash, CI has a `deploy` job running `npm test`, and the optimizer is pinned by digest. |
| C7 | Low | **The agent could accept a stranger's offer.** `rillo_accept_line` without `did` took the only waiting offer whoever made it, and the demo's accept step could be blocked by one stranger's offer. | `C7a: a stranger's offer does not block the demo's accept step`, `C7b: rillo_accept_line without did does not accept a stranger's offer` | Fixed: `did` is required (the owner the agent works for); the demo passes the borrower's ME ID. |
| F-14 | Low | **Squatting race (left open by A10's fix).** A stranger could open a line to someone's agent address first; the real owner's `OpenAgentLine` was then refused (`LineExists`) until the agent revoked it, and the line was live without the agent agreeing. | `squatting_an_agent_address_is_impossible` (failed first on 0.2.0: the owner's offer was refused) | Fixed in 0.3.0: `OpenAgentLine` is only an offer; a line exists only after the agent address itself sends `AcceptAgentLine` (§Version 0.3.0). |
| F-09 | Low | **A moved ME ID loses control of its agent lines** (only the old address could revoke them). | `a_moved_me_id_keeps_control_of_its_agent_lines` | Fixed `860c6e7`: whoever holds the ME ID now may update or revoke, and takes the line over. |
| A11 | Low | **The commitment bonus accepted a deposit unlocking 1 s later.** | `a11_commitment_needs_a_deposit_that_stays_locked` | Fixed `860c6e7`: the deposit must stay locked at least one more loan term. |
| A6 / F-03 | Low | **Coins sent with AutoRepay, MarkDefault or ClaimProtocolFees were stranded.** | `a6_nonpayable_actions_reject_attached_funds`, `messages_that_take_no_funds_refuse_them` | Fixed `860c6e7`: these messages refuse funds. |
| A8 / F-05 | Low | **Unbounded durations.** A huge `grace_secs` etc. made `due + grace` overflow and panic. | `a8_config_rejects_time_values_that_panic`, `absurd_durations_are_refused` | Fixed `860c6e7`: term, grace and window are capped at 10 years. |
| F-06 | Low | **The auto-repay window could pre-empt promotion.** A stranger could auto-repay early and deny the step up. | `the_auto_repay_window_cannot_pre_empt_promotion` | Fixed `860c6e7`: `autorepay_window_secs ≤ loan_term_secs − min_promotion_age_secs`. |
| F-10 | Low | **Admin and underwriter could be the same key.** | `admin_and_underwriter_must_differ` | Fixed `860c6e7`: enforced in config, ProposeAdmin and AcceptAdmin. |
| F-12 | Low | **Treasury (or admin or underwriter) could be the contract**, so fees would sit uncounted. | `the_treasury_cannot_be_the_contract` | Fixed `860c6e7` |
| F-13 / B5 | Low | **Migrate checked nothing.** 0.1.x state also lacks the new indexes. | `migrate_refuses_foreign_state_and_downgrades`, `b5_migrate_refuses_state_without_the_new_indexes` | Fixed `860c6e7` and `ee86817`: migrate refuses foreign contract state, a downgrade, and state older than 0.2.0 (raised to 0.3.0 in 0.3.0, Known limit 12). Only the wasm admin can call migrate; wasmd enforces that. |
| B4 | Low | **The admin could re-lock deposits** by raising `loan_term_secs`, because the lock was computed from the current config. | `b4_config_change_cannot_relock_deposits` | Fixed `ee86817`: the unlock time is fixed at deposit. |
| A9 | Info | **An unknown numeric KYC level ("9") counted as verified.** | `a9_unknown_numeric_kyc_level_is_not_treated_as_verified`, `bad_chain_answers_never_grant_credit` | Fixed `860c6e7`: only me-hub's enum values 0 to 5 are accepted (`proto/metaearth/did/did.proto:16-21`). Anything else fails closed. |
| F-11 | Info | **SetCap with an empty reason produced an empty attribute**, which wasmd rejects. | `set_cap_needs_a_reason` | Fixed `860c6e7`: `EmptyReason` error. |
| F-04 | Info | **An oversized deposit panicked in the share math** instead of returning an error. | `huge_amounts_error_cleanly_instead_of_panicking` | Fixed `860c6e7`: checked math. The query overflow first suspected is not reachable. |
| B7 | Info | **A late loan inside its due second escaped the exit haircut.** | `b7_late_loan_in_its_due_second_is_counted` | Fixed `ee86817`: exact timestamps. |
| B6 | Low | **More than 200 overdue loans** make an exit price all lent principal as at risk. | `b6_many_overdue_loans_err_against_the_leaver_not_the_stayers` | Known limit (below). |

**Checked and found safe.** Each has a passing test, and the harness invariants run on
every message:
- donations and first-depositor inflation (virtual shares, books never read the bank
  balance);
- round trips never profit;
- repayment is exact, principal first;
- zero amounts are refused;
- wrong denom and multiple coins are refused;
- malformed, empty, failed and unknown chain answers never grant credit;
- level below 2 and inactive ME IDs are refused;
- one ME ID on two addresses shares one limit;
- the cooldown can't be beaten through demotion;
- revoked or expired lines with debt stay owed and bound;
- back-to-back agent borrows respect the cap;
- auto-repay and default open exactly on their boundaries;
- a vault pays only its own ME ID's loans;
- two-step admin can't be hijacked;
- the underwriter can't act as admin and can only lower;
- only bank sends, no submessages or replies, so no reentrancy;
- state is saved before any send;
- pause blocks only new borrowing;
- queries carry no personal data (only ME IDs and onchain amounts; nothing from ME's
  identity service beyond the ME ID).

## Version 0.3.0: agent consent and the multisig admin

### Agent lines need the agent's acceptance (closes F-14)

- `OpenAgentLine` from the owner's ME ID stores a **pending offer** under (ME ID, agent).
  Offers from different owners to the same agent sit side by side, so a squatter's offer
  blocks nobody.
- Only the agent address itself can turn an offer into a line: `AcceptAgentLine { did }`
  from `info.sender == offer.agent`. Until then nothing can borrow on it.
- At acceptance the contract checks again:
  - the offer isn't past `accept_by` (`OfferExpired`); the deadline is set at offer time to
    `line_offer_secs` later, a config value of 1 s to 10 years (7 days with the real
    settings, 600 s in the demo copy);
  - the line's own expiry hasn't passed;
  - the offering owner still holds the ME ID and is still verified, and the ME ID is not
    frozen by an unpaid default (C5);
  - the agent has no other live line, or its old line is revoked with nothing owed;
  - the owner's live lines are still under `max_agent_lines`.
- The agent can `RejectAgentLine`; the ME ID's current holder can `CancelAgentLine`.
  Re-offering to an agent that already holds a live line from the same ME ID is refused.
- Tests: `tests_accept.rs` (14). The invariant harness checks after every message that
  every offer is stored under its own key and indexed both ways, and that no ME ID holds
  more live lines than the cap. The
  property test's action set includes accept, accept by a stranger, reject, cancel and
  expiry (time steps past `accept_by`).

### Both admin powers are held by a 2-of-3 multisig

- The multisig is CosmWasm's own `cw3-fixed-multisig` from cw-plus tag `v1.1.2`, built
  unmodified source with a lockfile that moves cosmwasm-std 1.4.0 to 1.5.11 (DEPLOY.md §1;
  1.4.0 frees memory with the wrong size and aborts on the chain's VM), sha256 `abd1ee3b...`. Three signers
  of weight 1, threshold `absolute_count: 2`. It has no wasm admin, so its code and voters
  can't be changed. Built by a script that fails unless the result has the recorded hash.
- Rillo's own `admin` (pause, config, write-offs, cap overrides) moves through Rillo's
  two-step handover: the deployer proposes, and the multisig accepts in a proposal that
  two signers pass. The wasm admin (`migrate`) moves by `MsgUpdateAdmin`.
- `deploy.mjs` ends by reading both admins back from chain and fails unless both are the
  multisig, the multisig runs the pinned cw3-fixed-multisig code and has no admin, it is
  2 of 3, and its voters are exactly the configured signers, each of weight 1; Rillo must
  run the recorded build (`deploy/multisig.mjs verifyAdmins`, audit C1/C2;
  `node deploy.mjs --verify <rillo> <admin.json>` re-runs it with no keys). It refuses a signer that is also the deployer, underwriter, keeper,
  agent, treasury or another signer.
- Proofs, against the real cw3-fixed-multisig code in cw-multi-test 0.20.1
  (`tests_multisig.rs`):
  - `handover_moves_both_admins_to_the_multisig`
  - `an_admin_action_through_the_multisig_works`
  - `a_single_signer_cannot_act_alone` (one signer's proposal can't execute)
  - `the_deployer_has_no_power_after_handover` (pause, config, write-off, migrate,
    update the wasm admin, propose a new admin: all refused)
  - `migrate_only_by_the_multisig`
  - `before_handover_the_multisig_has_no_power`
- **Honest limit: on testnet one party holds all three signer keys** (the demo copy's
  throwaway testnet keys). That shows
  the mechanism works (no single key acts, the deployer keeps nothing), not that the
  powers are split between people. On mainnet the three keys would go to separate people
  or separate devices.

## Version 0.3.1: ME Hub changed which fixed-deposit query contracts may call

**Found on chain, not by an auditor.** The first live `verify_commitment` (2026-12-10) was refused
for every deposit id, the borrower's own included, with `DepositNotEligible`. The cause was the
chain, not the contract's checks. The testnet node runs med v2.0.20 (me-hub `d5d0e10c`, read from
`/cosmos/base/tendermint/v1beta1/node_info`). That version took
`/metaearth.wstaking.Query/FixedDeposit` off the contract allow-list
(`app/keepers/wasm_me_query.go`) and put `/metaearth.wstaking.Query/FixedDepositForSctPrompt`
in its place. The new query takes the same request and returns the same response, but it
answers only for deposits made with the new `MsgDoFixedDepositForSctPrompt`
(`x/wstaking/keeper/query_fixed_deposit.go`). Mainnet's `1e9eff8` still has only the old
query. The unit tests passed throughout because the mock ME Hub answered the old path.

- **Fix (0.3.1, `meid.rs query_fixed_deposit`).** The contract asks `FixedDepositForSctPrompt`
  first and falls back to `FixedDeposit`, so one build works on both chains. Every check on
  the answer stays in the contract, whichever path answered. That covers the owner (ME's query
  still ignores the address), the denom, the amount and the remaining lock time.
- **Tests that failed first.** The mock ME Hub now plays either chain (`MeHub.v2_0_20`):
  - `commitment_reads_the_sct_prompt_query_on_v2_0_20`
  - `commitment_on_v2_0_20_still_checks_the_owner`
  - `commitment_on_v2_0_20_refuses_a_deposit_made_without_the_sct_prompt_tx`

  `tools/vm-smoke` now runs the same checks on the built wasm, in cosmwasm-vm 1.4.1, against a
  querier with v2.0.20's allow-list. The 0.3.0 wasm fails there exactly as it did on chain.
- **On chain.** The demo copy moved from code 110 (0.3.0) to code 111 (0.3.1) through its
  2-of-3 multisig (`deploy/migrate.mjs`, record `demo/runs/<contract>.migrate.md`). Then
  `demo/commitment.mjs` made an ME fixed deposit with the new message and had someone else's
  deposit refused as not owned ("fixed deposit does not belong to the sender"). Last, it
  verified the borrower's own deposit for the +30 bonus (record
  `demo/runs/<contract>.commitment.md`).
- **Lesson kept.** Every ME-specific call is now tested against the node's actual version,
  and each ME fact the docs rely on names the me-hub commit it was read from (DEPLOY.md, "Target").

## Version 0.4.0: linked wallets (an ME ID's EVM sub-account)

**Why.** ME lets an ME ID's main account bind one EVM wallet as its sub-account
(`MsgCreateSubAccount`, me-hub `x/kyc/keeper/msg_server_sub_account.go`, unchanged from `1e9eff8` to
v2.0.20). ME requires the main account's key to be secp256k1 and the sub-account to be the
eth_secp256k1 address of that same key, one per ME ID. ME's Did query doesn't resolve a sub-account
("DID not found"), so up to 0.3.1 Rillo treated the person's EVM wallet as a stranger.

**The rule.** The EVM wallet sends `link_wallet { main }`. Rillo stores the link only if all hold:
- the sender has no ME ID of its own, by the same Did check as everywhere else (`WalletHasMeId`);
- `main` is not the sender, and ME's Did answer for `main` passes every existing check, A7 included
  (the answer must name `main` itself);
- that answer lists the sender as `sub_account` (`NotSubAccount` otherwise);
- the ME ID is active and at the minimum KYC level.

**Checked again on every use, not trusted from storage.** `resolve_identity` (`meid.rs`) asks ME
about the address first. Only if ME says it has no ME ID does Rillo look at a stored link, and then
it asks ME about the main account again and requires the same `sub_account` answer. So a link stops
counting at once, with nothing to clean up, when ME lists another wallet or none, when ME moves the
ME ID to a new address (A7), or when the ME ID goes inactive. A wallet that later gets its own ME ID
is judged by that one. Every place that resolves an address (borrowing, the commitment bonus, the vault, agent lines,
`credit_by_address`) now goes through this one function; repaying was always open to anyone.

**What it can't do.** Loans, limits, freezes and vaults stay keyed by ME ID, so a second wallet
shares the one record: it can't add a limit or escape a default. An owner can't make its own linked
wallet its AI agent (`SelfAgent`, as for the main address); 0.4.1 extends this to the sub-account
before it links (below). Only the linked wallet can `unlink_wallet`.
Neither message takes funds.

- **Tests** (`tests_link.rs`, each broken once on purpose by removing its rule; all were caught):
  `a_linked_wallet_borrows_on_the_same_record`, `a_default_on_one_wallet_freezes_the_other`,
  `only_the_wallet_me_lists_can_link`, `linking_needs_an_active_me_id_at_the_contract_level`,
  `a_link_me_no_longer_backs_stops_counting` (ME drops the sub-account; ME re-binds the main),
  `an_inactive_me_id_stops_the_linked_wallet_too`, `an_owner_cannot_make_its_own_linked_wallet_its_agent`,
  `the_linked_wallet_repays_and_uses_the_me_ids_vault`, `unlinking_ends_the_link`,
  `link_and_unlink_take_no_funds`, `migrates_from_0_3_1`. The proptest sequences gained link, linked-borrow
  and ME-drops-the-sub-account actions, with the invariant that a linked borrow succeeds only with a stored
  link that ME still lists, and lands on the main account's ME ID. `tools/vm-smoke` runs the link checks
  on the built wasm in cosmwasm-vm 1.4.1.
- **On chain.** The demo copy moved from code 111 to code 113 through its multisig
  (`demo/runs/<contract>.migrate-0.4.0.md`). `demo/link.mjs` then ran the whole path with the EVM wallet
  signing as eth_secp256k1 (`deploy/ethsign.mjs`), including both refusals (`demo/runs/<contract>.link.md`).
- **Limits.**
  - The stored link stays after ME stops backing it. It is inert, and the wallet can remove it.
  - The cross-wallet freeze after a default is proved by test, not on chain (DEMO.md).
  - The two hostile reviews above predate 0.4.0; it has not had one of its own.

## Version 0.4.1: an owner's own sub-account can't be its agent, linked or not

**Finding (internal review of 0.4.0, 2026-12-11).** 0.4.0 refused `SelfAgent` by resolving the agent
address through `resolve_identity`. That only knows the EVM sub-account once it has linked itself. So an
owner could offer a line to its own sub-account *before* linking it, accept it with that wallet (whose
key the owner holds), and present the person's own borrowing as an "agent's". The debt still landed on
the owner's ME ID, so no money was at risk; what broke was the meaning of an agent line, which the
underwriter and other apps read as a second party acting for the person.

**Fix.** A new `same_person(owner, wallet)` in `contract.rs` is true when `wallet` is the `sub_account`
ME lists for the owner's ME ID (linked to Rillo or not), or when Rillo resolves `wallet` to the same ME
ID. It is checked at all three points: the offer (`open_agent_line`), the acceptance
(`accept_agent_line`, for a wallet ME starts listing after the offer) and every agent borrow (for a
line that was live before ME listed the wallet). Each refuses with `SelfAgent`.

- **Tests** (`tests_link.rs`; all three failed against 0.4.0's check and pass now; restoring the old
  check makes them fail again): `an_owner_cannot_offer_a_line_to_its_me_sub_account_before_it_links`,
  `a_wallet_me_lists_after_the_offer_cannot_accept_it`,
  `a_live_line_stops_once_me_lists_the_agent_as_the_owners_sub_account`.
- **On chain.** The demo copy moved from code 113 to code 114 through its multisig
  (`demo/runs/<contract>.migrate-0.4.1.md`). `demo/agentline.mjs` then had the EVM wallet unlink, the main
  account offer it a line and be refused ("an agent cannot be its owner"), the wallet relink, and the demo
  agent accept a real line that stays open (`demo/runs/<contract>.agentline.md`).

## Version 0.4.2: no new loan while one is past grace, marked or not

**Finding (internal review, 2026-12-11).** A default exists on chain only once
someone sends `MarkDefault` (anyone may, and the keeper agent does). Until then the ME ID's record has
`unresolved_defaults = 0`, so `open_loan` didn't freeze it: a borrower whose loan was past due and grace
could keep borrowing, on its own wallet, a linked wallet or an agent line, up to its limit, until a keeper
caught up. `AutoRepay` already refused in that state (A12, `defaultable_sibling`); borrowing didn't.

**Fix.** `open_loan` now walks the ME ID's loans newest first (stopping once it has seen all its active
ones) and refuses with `PastGrace { id }` if any active loan is past `due_at + grace_secs`. Every borrow
path goes through `open_loan`: the owner's, a linked wallet's and an agent's. Inside grace a borrower can
still borrow; once the loan is marked, the usual `Frozen` takes over. Because no loan can be opened while
an older one is past grace, the walk covers only loans opened within one term + grace of the oldest
active one.

- **Tests** (`tests_overdue.rs`; both failed against 0.4.1, one with a successful borrow, one with
  `TooManyLoans` instead of the new refusal): `a_loan_past_grace_blocks_new_borrowing_before_anyone_marks_it`,
  `the_block_covers_a_linked_wallet_and_an_agent`. The agents' mock chain (`agents/test/mock-chain.mjs`)
  applies the same rule.
- **On chain.** The demo copy moved from code 114 to code 120 through its multisig
  (`demo/runs/<contract>.migrate-0.4.2.md`). The refusal was sent live after 0.4.3 by a second ME ID
  (`demo/runs/<contract>.overdue.md`, §Version 0.4.3).

## Version 0.4.3: the score caps the tier; a loan past grace shows to readers and blocks promotion

**Findings (internal review, 2026-12-11).**
1. The score moved nothing: the demo ME ID sat at the 300 floor (2 defaults, 3 late) and kept tier 2's
   limit, and the pay-later shop would still front it money.
2. 0.4.2's block was invisible to readers: the credit query still showed free credit for an ME ID that
   couldn't borrow, so the shop (which reads `available`) kept quoting it.
3. A promotion could still be earned while another loan of the ME ID was past grace: a dust loan left
   overdue, and a second loan of half the limit repaid on time, raised the tier.

**Fixes.**
1. `score.rs` `TIER_MIN_SCORE = [0, 300, 400]` (Eddy's rule): the limit is read from the record's tier
   held down to the highest tier the score allows (`effective_tier`). Tier 2 and up need 400. Tier 1 needs
   300, which is also the scale's floor, so every record keeps tier 1; the cut that bites is tier 2's. The
   tier itself still moves only on repayment history, and an underwriter cap still applies below it.
2. The credit query reports `available = 0` while any active loan of the ME ID is past due + grace
   (`past_grace_loan`, the same walk as 0.4.2's). The response keeps its keys: `cw_serde` types deny
   unknown fields, so a new key would break every deployed reader built against the old type (the shop,
   code 112). A test pins the keys.
3. `apply_payment` reports `promotion = overdue` instead of promoting while another loan is past grace.
   The repaid loan is still Active in storage at that point and isn't past grace, so the walk covers one
   loan more than the record counts; a test fails if it doesn't.

- **Tests** (`tests_score_tier.rs`; each failed with its rule turned off): `the_floors_are_the_ones_eddy_chose`,
  `a_score_below_400_holds_a_tier_two_record_at_tier_one_s_limit`, `the_record_at_the_score_floor_keeps_only_tier_one`,
  `the_credit_query_shows_nothing_available_while_a_loan_is_past_grace`, `no_promotion_while_another_loan_is_past_grace`,
  `the_credit_response_keeps_the_shape_deployed_apps_parse`; and in the shop's tests, against the real Rillo,
  `a_loan_past_grace_stops_the_shop_before_anyone_marks_it`. The agents' mock chain applies all three; the
  MCP server names a loan past grace as the reason an agent's line shows nothing available.
- **On chain.** The demo copy moved from code 120 to code 129 through its multisig
  (`demo/runs/<contract>.migrate-0.4.3.md`). The run's first borrower (tier 2, score 300) now has tier 1's
  limit. A second person with a new testnet ME ID let a loan run past grace, unmarked: the credit query
  showed nothing available, Rillo refused a borrow (`PastGrace`), the unchanged shop refused a checkout, and
  an on-time repayment reported `promotion = overdue` (`demo/runs/<contract>.overdue.md`).

## Version 0.4.4: a promotion needs the score; a repayment after grace is a default

**Findings (internal review, 2026-12-11).**
1. A promotion ignored the score. Since 0.4.3 the score caps the limit, but the tier still rose: a record at
   score 300 could climb to tier 3 and hold it, waiting to be released the moment its score reached 400.
2. The commitment bonus ignored past grace. A borrower with a loan past due + grace could still verify a
   fixed deposit and take the tier-0 to tier-1 lift.
3. A repayment after due + grace counted only as late: one tier down. Whoever acted first decided the
   outcome. If the borrower repaid before a keeper sent `MarkDefault`, the default was never booked.
   The same was true of a vault top-up after grace, which `MarkDefault` would then settle as a late
   payment.

**Fixes.**
1. `promotion_check` refuses a promotion the score can't use (`effective_tier(tier + 1, score) <= tier`) and
   reports `promotion = score`. The promotion comes on the repayment that reaches the floor, as long as the
   other rules hold then.
2. `VerifyCommitment` refuses while any loan of the ME ID is past grace (`PastGrace`, the same walk as 0.4.2's).
3. A borrower's repayment that closes a loan after due + grace books a default: `defaults` +1 (permanent),
   tier back to 0, and the repayment carries `default_booked = true`. It is not frozen, because nothing is
   left unpaid. Eddy chose this, 2026-12-11. `FundVault` refuses while a loan is past grace, so the vault
   isn't a way round it. Vault payments made by `AutoRepay` inside the window, or by `MarkDefault` itself,
   are unchanged.

- **Tests** (`tests_after_grace.rs`; each failed with its rule turned off, except the second, which guards the
  timing): `a_promotion_the_score_cannot_use_is_refused`, `the_promotion_comes_on_the_repayment_that_reaches_the_floor`,
  `the_commitment_bonus_waits_while_a_loan_is_past_grace`, `a_repayment_after_grace_books_a_default_whoever_acts_first`,
  `the_vault_is_no_way_round_it`. Two audit tests that funded a vault after grace now fund it inside grace.
  The agents' mock chain applies all three rules.
- **On chain.** The demo copy moved from code 129 to code 130 through its multisig
  (`demo/runs/<contract>.migrate-0.4.4.md`). The two borrowers then ran the new rules live
  (`demo/runs/<contract>.aftergrace.md`):
  - The first borrower (tier 2, score 300) repaid a qualifying loan on time and got `promotion: score`.
  - The second borrower's small loan ran past grace. The vault top-up was refused, and the repayment
    reported `default_booked: true`.

## Version 0.4.5: vault money stays put once grace is over

**Findings (internal review, 2026-12-12).**
1. A borrower could withdraw its vault while a loan was past grace. MarkDefault spends the vault before booking a
   loss, so taking the money out first moved that loss onto first-loss lenders.
2. Known limit 19 said AutoRepay refuses past grace, but it refused only when a *different* loan of the ME ID was
   past grace (`defaultable_sibling` skips the loan itself). The reviewer's case: fund the vault in the last second of
   grace, then call AutoRepay an hour after grace. The loan closed late.
3. The credit query's `next_tier_limit` was the ladder entry above the tier held. For a record its score holds
   down (tier 2, score 300) that is 2 MEC, which the record can't reach before 1 MEC.

**Fixes.** The rule is now one sentence: the vault money that counts is what was there when grace ended.
1. `WithdrawVault` refuses while any loan of the ME ID is past due + grace (`PastGrace`).
2. `AutoRepay` refuses a loan past its own grace (`PastGrace`). Past grace, a loan is closed only by the borrower's
   own repayment, which books a default (0.4.4), or by `MarkDefault`, which spends the vault first. If the vault
   covers the loan, it closes late (`instead_of: default`). The money was in the contract before grace ended, the
   same as a repayment inside grace. Nothing can be added (0.4.4) or taken out (0.4.5) after that, so the outcome
   no longer depends on who acts first.
3. `next_tier_limit` is the ladder entry above the tier the score allows (`effective_tier`). The response keeps
   its keys.

The `PastGrace` message no longer says "before borrowing again", since it now also refuses vault and AutoRepay
calls. The keeper sends `MarkDefault`, never AutoRepay, for a loan past grace.

- **Tests** (`tests_after_grace.rs`; each failed on 0.4.4): `vault_money_stays_put_while_a_loan_is_past_grace`,
  `auto_repay_leaves_a_loan_past_its_own_grace_to_mark_default`, `the_next_tier_limit_is_the_next_one_the_record_can_reach`.
  Also the keeper's plan test, past grace with vault money.
- **On chain.** The demo copy moved from code 130 to code 131 through its multisig
  (`demo/runs/<contract>.migrate-0.4.5.md`). The second borrower filled its vault just before grace ended. Afterwards
  a withdrawal and an AutoRepay were both refused, and the keeper's MarkDefault closed the loan late from the vault,
  with no default (`demo/runs/<contract>.vault.md`).

## Version 0.4.6: a commitment counts while its deposit is locked

**Finding (internal review, 2026-12-12).** The commitment bonus was a one-time snapshot. Rillo
read the ME fixed deposit once, set `commitment_verified` for good and added +30 to the score. After one term the
borrower could take the deposit back, and the +30 stayed. It was never a lien, and it can't be one: the deposit belongs to
the borrower's account and only that account acts on it, so Rillo can't hold or seize it. The honest fix is to stop
counting money that is no longer locked.

**Fix (Eddy's choice, 2026-12-12: "+30 only while locked").**
1. `VerifyCommitment` stores the deposit's id and its `end_time` per ME ID (`COMMITMENTS`). The +30 counts while
   `locked_until` is ahead of the block time. When it passes, the bonus lapses on its own, with no transaction: the
   credit record's `commitment_verified` is computed from the stored date every time it is read.
2. The first commitment of an ME ID still lifts tier 0 to 1, once, and starts the promotion cooldown. A later one
   is a renewal (`renewal: true`): it brings the +30 back and changes no tier. So letting a deposit lapse and
   committing again can't climb a tier, and a renewal never restores a tier lost since.
3. One commitment counts at a time. `VerifyCommitment` refuses while one still counts ("a commitment already counts
   for this ME ID until its deposit unlocks"), so two deposits can't stack.
4. `migrate` from anything before 0.4.6 dates every existing commitment as lapsed at the migration block
   (`commitments_dated` attribute). Nobody's old snapshot keeps counting; it renews with a new locked deposit.
5. A new `commitment { did }` query shows the deposit and the date. The credit query keeps its keys: the deployed
   pay-later shop denies unknown fields.

- **Tests** (`tests_commitment.rs`; four failed on 0.4.5): `the_bonus_counts_only_while_the_deposit_is_locked`,
  `a_lapsed_commitment_renews_with_a_new_locked_deposit_without_a_second_step`,
  `a_commitment_that_still_counts_cant_be_stacked`, `a_renewal_never_lifts_a_tier_lost_since`,
  `migrate_dates_a_commitment_from_before_0_4_6_as_lapsed`.
- **On chain.** The demo copy moved from code 131 to code 132 through its multisig, dating the one older commitment
  as lapsed (`demo/runs/<contract>.migrate-0.4.6.md`, `commitments_dated: 1`). Then a first commitment, a refused
  second one while it was locked, and a renewal that left the tier alone (`demo/runs/<contract>.renew.md`).

## Version 0.4.7: a failed ME ID lookup is not called "no ME ID"

**Finding (internal review, 2026-12-17).** `query_identity` (`meid.rs`) turned every failed Did query into
`NoMeId`: an outage, an unsupported query or a module error all read "this address has no ME ID". That was safe,
because every failure refused, but the message was wrong, and an app reading the record couldn't tell a person
without an ME ID from a lookup that didn't work.

**Fix.** me-hub's Did query answers an address with no ME ID with x/did's `ErrDidNotFound`
(`x/did/keeper/grpc_query.go`, codespace `did`, code 111), and wasmd 0.43 hands a contract a failed query as its
codespace and code only (`redactError`, `x/wasm/keeper/msg_dispatcher.go`). So a contract sees exactly
`codespace: did, code: 111`, which is deterministic. 0.4.7 maps only that answer to `NoMeId`. Any other failure
(another code, another module, a system error) is `MeIdLookupFailed`, which refuses too. A linked wallet still
resolves: ME answers "DID not found" for a sub-account, so the link lookup that follows `NoMeId` runs as before.

- **Test** (`tests_attacks.rs`, failed on 0.4.6): `a_failed_lookup_is_not_reported_as_no_me_id`. The mock ME Hub now
  answers an unknown address with the chain's exact text, and `bad_chain_answers_never_grant_credit` still holds.
- **On chain.** The demo copy moved from code 132 to code 187 through its multisig
  (`demo/runs/<contract>.migrate-0.4.7.md`). Read back from 0.4.7: an address with no ME ID still gets "this
  address has no ME ID", and the main wallet and the linked EVM wallet still resolve to the same record.

## Version 0.4.8: `link_wallet` names a failed lookup too

**Finding (internal review, 2026-12-17; Known limit 21 until this version).** 0.4.7 told a failed lookup from
"no ME ID" everywhere but one call. `link_wallet` first asks ME whether the sending wallet holds an ME ID of its
own, and only "DID not found" lets it go on. Any other answer was refused, which is the safe side, but the refusal
read "this wallet holds its own ME ID" even when the lookup itself had failed.

**Fix.** `exec_link_wallet` (`contract.rs`) now refuses a wallet ME answers for with `WalletHasMeId`, as before, and
passes any other failure through as it came, so a lookup that failed reads `MeIdLookupFailed`. Nothing else
changed: nothing is linked on a failed lookup, and no credit moves.

- **Test** (`tests_attacks.rs`, failed on 0.4.7): `link_wallet_reports_a_failed_lookup_as_such`. A system error,
  another code and another module's code 111 each refuse as `MeIdLookupFailed` and store no link; a wallet with an
  ME ID of its own is still refused as `WalletHasMeId`.
- **On chain.** The demo copy moved from code 187 to code 198 through its multisig
  (`demo/runs/<contract>.migrate-0.4.8.md`). The real-terms copy (`deploy/instantiate.testnet.json`) runs code 198
  from its deploy (`demo/runs/<contract>.terms.md`).

## The sample pay-later shop (contracts/rillo-paylater 0.1.0)

Not part of Rillo. It is a sample integration that shows another app deciding with a Rillo record:
a shop's buy-now-pay-later checkout. The shop pays the seller from its own float at checkout, and
the buyer owes the shop. It holds no Rillo power and sends Rillo nothing; it makes two queries.

- **What it trusts.** Rillo's `config` (at instantiate) and `credit_by_address` (at every checkout
  and quote). The second resolves the buyer's ME ID on chain with Rillo's own checks, including
  A7 (an old address's stale Did entry doesn't count), so the shop keys everything by the ME ID
  Rillo returns, never by the address.
- **What it enforces, each with a test that fails when the rule is removed** (all 7 were broken
  once on purpose):
  - an address with no ME ID, a frozen record (an unpaid Rillo default) or a tier below
    `min_tier` gets no order. A frozen record is refused even by a shop that takes tier 0;
  - an order is at most `limit_share_bps` of the credit Rillo has free (`available`, so money
    owed to Rillo lowers it) and at most `max_order`;
  - one open order per ME ID, whichever of its addresses asks; past the term it is reported
    as overdue;
  - `Pay` takes exactly the amount owed (anyone may pay, as on Rillo); `Withdraw` is the owner's
    and only up to the float; `Checkout` takes no funds;
  - instantiate refuses an address that doesn't answer Rillo's config query, a denom other
    than the one Rillo lends (the limits are amounts of it) and a `min_tier` outside Rillo's ladder.
- **Tests.** 15, in cw-multi-test next to the real Rillo contract and a mock ME Hub. Every
  Rillo record in them is built only through Rillo's messages: borrow, repay, default.
  After every shop call they check that the float plus what buyers owe equals what the owner
  put in less what it took out. `the_shop_only_reads_rillo` checks that a checkout and a
  payment leave the Rillo record and Rillo's balance as they were. `tools/vm-smoke` runs the
  built wasm in cosmwasm-vm 1.4.1 on the Rillo wasm's own answers.
- **On chain.** Code 112, no wasm admin (it can't be migrated). `demo/paylater.mjs` ran it
  against the demo copy (record `demo/runs/<contract>.paylater.md`). It read the buyer's Rillo
  record before and after, and the record didn't change.
- **Limits, accepted for a sample.**
  - The owner is one key (the deployer key here); a real shop would hold it in a multisig.
  - A buyer who never pays only loses pay later at this shop. Nothing reports it to Rillo, by
    design: Rillo takes no records from other contracts, so no contract can mark a person down.
  - When Rillo's query fails, wasmd hides Rillo's reason from the calling contract (the shop sees
    "Querier contract error: codespace: wasm, code: 9"), so the shop can only say that Rillo had no
    record. For an address with no ME ID that is the reason; the app words it so.
  - The two hostile reviews above predate it; it has not had one of its own.

## Known limits (accepted, with reasoning)

1. **Admin trust.** The admin can:
   - pause new loans;
   - change config, including `grace_secs` and `autorepay_window_secs` for loans already
     open, and `min_junior_ratio_bps` up to 10,000, which locks first-loss exits while
     anything is lent;
   - set caps that only lower limits;
   - write loans off.

   The wasm admin can migrate. Mitigations: since 0.3.0 both powers are held by a 2-of-3
   multisig (§Version 0.3.0), plus the two-step handover, separate keys (DEPLOY.md §2) and
   validated config bounds. Any two signers together still have all these powers.
2. **Impaired layers wait for recovery or a write-off.** A layer with unrecovered losses
   takes no new deposits. This is the A1 fix, and it is the conservative choice. If the
   borrower never repays, only the admin's `WriteOff` reopens the layer.
3. **Repeated full wipes.** Shares are never reset when a layer's assets reach zero. After
   about four full first-loss wipes, each followed by a write-off and a re-deposit, the
   share count can exceed what a new deposit can be priced against. Deposits then return
   an error (never a panic), and the fix is a migration. That takes four total losses of
   the first-loss layer.
4. **B6, mass overdue loans.** Past 200 overdue loans, an exit prices all lent principal
   as at risk:
   - it errs against the leaver, never against the lenders who stay;
   - it lasts only through the grace period;
   - it needs about eleven advanced ME IDs, which it freezes.

   This keeps a withdrawal's gas bounded.
5. **The deposit lock covers all of a lender's shares in a layer** and restarts with each
   top-up. Lenders who want staggered unlocks can use separate addresses.
6. **Exits during an overdue period are marked down.** If the overdue loan is later
   repaid, the lenders who stayed get the difference. That is the leaver's choice.
7. **Pending offers count toward the owner's line cap.** An owner's unexpired offers plus
   live lines are capped at `max_agent_lines`, so offers can't grow storage without bound.
   An owner can only fill its own cap; a stranger's offers never count against anyone
   else's. An offer the agent ignores lapses after `line_offer_secs` (or the owner cancels it).
8. **Revoked lines stay in `LINES_BY_DID`.** This only makes the owner's own
   `OpenAgentLine` cost more gas.
9. **Dust.** Rounding can leave a few units in an emptied layer; the next depositor gets
   them.
10. **Rounding direction.** Fees round up (at most 1 unit per loan). Shares and
    withdrawals round down, in the pool's favour.
11. **Unknown KYC levels fail closed.** A future ME level above 5 needs a contract
    upgrade.
12. **No path from 0.1.x or 0.2.x.** Migrating from anything older than 0.3.0 is refused; nothing was deployed from them.
13. **Deposits made in Meta Earth Wallet don't count on v2.0.20.** Wallet 3.5.10 (its code, read)
    sends only `MsgDoFixedDeposit`. On med v2.0.20 no contract can read such a deposit, and the LCD
    answers `fixed deposit not found ... for sct prompt` for it (deposit 18 on testnet). The fix
    belongs to ME, not to Rillo. Until then, the web app checks each deposit against
    `fixed_deposit_for_sct_prompt/<id>` before offering it, says why an old-style one can't be used,
    and names ME's command for the new kind (`med tx wstaking deposit-fixed-for-sct-prompt`, me-hub
    v2.0.20 `x/wstaking/client/cli/tx_do_fixed_deposit.go`). That command wasn't run here;
    `demo/commitment.mjs` sends the same message.
14. **Under the real settings, testnet's fixed deposits are too short for the commitment bonus.** The
    bonus needs a deposit that stays locked at least one more loan term (A11): 14 days with
    `instantiate.testnet.json`. ME counts a deposit's term in days (`TermToDuration`, me-hub
    `x/wstaking/keeper/msg_server_fixed_deposit.go`), and testnet offers one term only, 1 day in region
    `me_earth` (`/metaearth/wstaking/fixed_deposit_cfg`, read 2026-12-11). So on testnet the bonus works
    only on the demo copy (600 s term). Which terms mainnet regions offer wasn't read (no public mainnet
    endpoint is published). A separate, shorter lock setting would make the bonus easier
    to reach but weaker as a signal, so the rule stays tied to the loan term.
15. **Rillo can't tell who holds an agent's key.** Since 0.4.1 an owner can't give a line to any wallet
    ME ties to its own ME ID: the main account, the `sub_account` ME lists (linked or not), or any address
    Rillo resolves to that ME ID. A second plain key the owner makes for themselves is still accepted:
    ME has no record tying it to the person, so no contract on ME Hub can see the tie. No money is at
    risk. An agent borrows only on its owner's record, inside the line's cap and the owner's own limit,
    and every agent loan is the owner's debt. What it limits is what an agent loan proves: that the owner
    gave that key a line, not that a separate party used it. Apps reading agent lines (the underwriter
    included) should read them that way.
16. **The gas grant covers contract calls to any contract.** The sponsor's grant is an x/feegrant
    `AllowedMsgAllowance` for `MsgExecuteContract`. The Cosmos SDK's `AllowedMsgAllowance` (x/feegrant `filtered_fee.go`) checks message type URLs only, so a
    borrower could spend it on another contract's calls. It is bounded by its spend cap and expiry (0.01
    MEC and 7 days in `demo/growth.mjs`) and by the sponsor choosing whom to grant. Limiting it to Rillo
    would need a custom allowance type; whether ME Hub's app registers any beyond the SDK's three wasn't
    checked.
17. **`repaid_on_time` counts scoring repayments only.** A loan repaid on time that used less than
    `min_utilization_bps` (50%) of its limit closes as on time, without a late mark. The repayment's
    `on_time` attribute says `true`, but the record's `repaid_on_time` count doesn't grow, because only a
    loan of real size earns the score (README "How it works"). This is the anti-farming rule, not a
    bug.
18. **The demo copy's live state moves.** The demo borrower's tier and score on the live Run and Score
    pages are what the chain says now, after every recorded run, including a late AI repayment and a
    default on purpose (`demo/runs/<contract>.ai.md`, `.freeze.md`). Each record's own figures are checked
    against the transaction that made them (`npm run judge`), not against today's state.
19. **A default is booked only when someone marks it, or the borrower repays it late.** CosmWasm has no
    timers, so a loan past due and grace stays `active` until a `MarkDefault` (anyone may send it; the keeper
    agent does from `agents.yml`, on since 2026-12-11: every 15 minutes when GitHub's scheduler keeps time, which it
    often doesn't, and on every push to main) or, since 0.4.4, the borrower's repayment, which books the default itself. Money already in the
    vault when grace ended still settles the loan late when MarkDefault spends it, and since 0.4.5 it can't be
    taken back out, so racing the keeper gains nothing. Until then the loss isn't on the pool's books and the record isn't frozen. What
    still holds without a keeper: since 0.4.2 the ME ID can't borrow again (`PastGrace`), since 0.4.3 the
    credit query shows it no free credit and its tier can't rise, since 0.4.4 it can't verify a commitment or fund its vault, since 0.4.5 it can't withdraw the vault and
    `AutoRepay` refuses that loan (before 0.4.5 it refused only for another loan past grace), and a lender's exit prices overdue principal as written down (A3), so leavers don't push the
    unbooked loss onto stayers. A pool with no keeper at all reports its first-loss layer as healthier
    than it is until someone marks the loan.
20. **A commitment shows locked money; it doesn't secure the loan.** The ME fixed deposit stays the borrower's,
    and Rillo can't hold or take it. Since 0.4.6 its +30 counts only while ME keeps the deposit locked, so it
    measures money set aside now, not a promise. A borrower who defaults keeps the deposit; what the default costs
    is the record (Version 0.4.6). Once a default is repaid, a first commitment can lift tier 0 to 1 just as one
    qualifying on-time loan can; while the default is unpaid it can't (`unresolved_defaults` must be 0). The minimum
    deposit is a config value in MEC (`commitment_min_amount`, 1 MEC in `instantiate.testnet.json`), because ME's fixed
    deposits hold MEC only, while limits are in the lent denom.
21. **Fixed in 0.4.8: while ME's ID lookup was failing, `link_wallet` gave the wrong reason.** A wallet may link
    only if ME answers that it has no ME ID (`codespace: did, code: 111`). Any other answer was refused, which is the
    safe side, but the refusal read "this wallet holds its own ME ID" even when the lookup itself failed. Found
    2026-12-17 when the chain-VM smoke test (`tools/vm-smoke`) met 0.4.7; 0.4.8 refuses a failed lookup as
    `MeIdLookupFailed` (§Version 0.4.8). Kept here, numbered, because earlier reviews cite it.

## Not verified

- **The unit tests use a mock chain.** The Did and fixed-deposit answer shapes come from
  me-hub's source and the live LCD. The re-bind behaviour (A7) was read in me-hub `1e9eff8` and
  has not been triggered on chain. These paths have run as real transactions on testnet
  (DEMO.md, `demo/runs/`):
  - the deploy and the multisig handover;
  - the 26-step lifecycle (25 sent);
  - three wallet-signed loans, borrowed and repaid (six transactions);
  - the 0.3.1, 0.4.0, 0.4.1, 0.4.2, 0.4.3, 0.4.4, 0.4.5, 0.4.6, 0.4.7 and 0.4.8 migrations;
  - a loan on the product's own terms (14-day term, 5 MEC tier-0 limit) on a copy deployed with
    `deploy/instantiate.testnet.json`, borrowed and repaid early (`demo/runs/<contract>.terms.md`);
  - a first commitment, a refused second one while it is locked, and a renewal of a lapsed one (0.4.6);
  - vault money past grace: a refused withdrawal and AutoRepay, and MarkDefault settling the loan late from the
    vault (0.4.5);
  - a promotion refused for the score, a vault top-up refused past grace and a repayment after grace
    booked as a default (0.4.4);
  - a loan left past grace, unmarked, by a second ME ID: the credit query's zero, `PastGrace`, the shop's
    refusal and `promotion: overdue` (0.4.3);
  - the commitment bonus with a refused foreign deposit;
  - gas paid through an x/feegrant allowance;
  - the pay-later shop reading Rillo, including its refusals;
  - a linked eth_secp256k1 sub-account borrowing, and refused as its owner's agent (0.4.1);
  - an agent line offered, accepted and borrowed on by an AI model through the MCP server;
  - a default on the linked wallet freezing the main wallet and the agent, then recovered.

  The mock missed one chain change, med v2.0.20's new fixed-deposit query, until the live run
  (0.3.1 above).
- **Mainnet is untested.** Nothing runs there. Its fixed-deposit path, the old
  `FixedDeposit` query, is covered by the tests and by the fallback, not by a live transaction.
- **Left as Info (third audit):** an empty `treasury` defaults to the deployer, which then
  still receives protocol fees after the handover (income, not control; set a treasury key
  to avoid it); Rillo's pending admin isn't queryable, so a later stale `ProposeAdmin` by
  the multisig wouldn't show in `--verify` (it needs 2 of 3 to create).
- **Gas costs** of the overdue scan and of `defaultable_sibling` on chain.
- **Not reviewed:** the wasmd and me-hub code paths beyond those cited, and the
  optimizer's build reproducibility across machines (the CI artifact is the reference).
