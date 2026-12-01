# Rillo credit contract: security review

Scope: `contracts/rillo-credit` (CosmWasm, cosmwasm-std 1.5, for ME Hub: wasmd v0.43,
wasmvm 1.4.1), from main at `9b93f85` to version 0.2.0 on branch `harden-contract`.
Reviewed 2026-12-01. **The contract is unaudited by any third party.** Nothing here is a
substitute for a professional audit before mainnet money.

## How it was reviewed

1. **Attack list (F).** One test per attack class: shares, rounding, dust, denoms, casts,
   chain answers, identity, farming, agent lines, timing, griefing, keys, reentrancy,
   migrate, queries. Each asserts the safe behaviour, so it fails while the hole is open.
   File: `src/tests_attacks.rs`.
2. **First independent audit (A).** A separate agent read the code cold, with a hostile
   brief: steal funds, freeze funds, mint unearned credit, bypass KYC, break accounting.
   It wrote each exploit as a failing test and did not see the fixes being written.
   File: `src/tests_audit.rs`.
3. **Second independent audit (B).** A fresh agent attacked the code after the first round
   of fixes, focused on the new accounting and on access control. File:
   `src/tests_audit2.rs`.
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

Fix commits on `harden-contract`: **`6dae2dd`** (round 1: F and A) and **`fd2f4db`**
(round 2: B).

## Findings

Severity:
- **High:** funds can be taken or KYC bypassed.
- **Medium:** funds frozen, unearned credit, or a cheap denial of service.
- **Low:** limited griefing or an admin footgun.
- **Info:** hardening.

| ID | Sev. | Finding | Proof test | Status |
|---|---|---|---|---|
| A7 | **High** | **Old key keeps the ME ID after ME re-binds it.** me-hub's kyc `Remove` only deactivates the DidInfo; `Approve` writes the new address but never deletes the old address->did entry (`x/kyc/keeper/msg_server.go:33-112, 205-250`; `x/did/keeper/grpc_query.go:28-38`). So the Did query on the old address returns the re-activated ME ID, with `address` = the new one. The contract ignored `address`: the old key could drain the vault, borrow onto the owner's ME ID, verify a commitment and keep using its agent lines. | `a7_old_address_cannot_drain_vault_after_me_id_rebind`, `a7b_old_address_cannot_borrow_or_run_agent_lines_after_me_id_rebind` | Fixed `6dae2dd`: the ME ID counts only if `info.address` equals the queried address (`meid.rs parse_did_response`). The app and agents check the same. |
| A1 / F-01 | **High** | **A newcomer can take a recovery.** Recovered principal went to whoever held the hit layer at repayment time. After a wipe, a 1-unit deposit minted as many shares as all old holders combined; a defaulter could recapture its own repayment through a helper wallet. | `a1_recovery_after_first_loss_wipe_is_not_stolen_by_a_one_unit_deposit`, `a1b_defaulter_cannot_recapture_its_own_recovery_payment`, `a_late_depositor_cannot_capture_a_recovery` | Fixed `6dae2dd`: a layer with unrecovered losses takes no deposits (`TrancheImpaired`). |
| B1 | **High** | **Round 1's write-off re-opened A1.** The blanket `WriteOffLosses` cleared every unrecovered loss; a dust deposit then took ~99% of a later recovery, and senior's recovery went to first-loss. | `b1a_write_off_does_not_reopen_recovery_capture`, `b1b_write_off_recovery_reaches_senior` | Fixed `fd2f4db`: per-loan `WriteOff { loan_id }`; money repaid on a written-off loan is income split by both layers' assets (`pool.rs apply_income`), so a dust deposit gets dust. |
| A13 | Medium | **Repeated first-loss wipes overflowed the share math** (`multiply_ratio` panic), so first-loss could never be refilled and all lending stopped. | `a13_repeated_first_loss_wipes_cannot_brick_deposits` | Fixed `6dae2dd`: no deposits into an impaired layer; share math is checked (error, never panic). See Known limits. |
| A2 | Medium | **A just-in-time deposit takes the fee.** A huge first-loss deposit right before a repayment took 41,538 of a 48,000 fee. | `a2_just_in_time_deposit_does_not_capture_the_fee` | Fixed `6dae2dd`: a deposit is locked for one loan term (`UNLOCKS_AT`). |
| A3 | Medium | **Exit at full value ahead of a visible default.** During grace, an informed lender left at par and pushed the loss onto those who stayed. | `a3_lender_cannot_exit_at_par_ahead_of_a_visible_default` | Fixed `6dae2dd`: an exit is priced with overdue principal written down, first-loss first (`overdue_principal`, `ACTIVE_BY_DUE`). |
| A4 | Medium | **A senior deposit halts lending.** A big senior deposit pushed first-loss below its minimum share: no loans, first-loss locked in. | `a4_senior_deposit_cannot_halt_lending_and_lock_first_loss` | Fixed `6dae2dd`: senior deposits that would break the ratio are refused (`WouldThinFirstLoss`). |
| B2 | Medium | **A4's fix still let a whale lock first-loss in.** Depositing to exactly the minimum was allowed, and then every first-loss exit was refused. | `b2_senior_deposit_to_the_exact_minimum_does_not_lock_first_loss_in` | Fixed `fd2f4db`: a first-loss exit only has to cover its minimum of the money lent out (`pool.rs junior_covers`), not of the pool. New loans still need the pool-wide ratio. |
| A5 | Medium | **Free score farming.** Loans under 100 units paid no fee, and each on-time repayment added +25: 500 to 800 for free. | `a5_dust_loans_cannot_farm_the_score_for_free`, `dust_loans_still_pay_a_fee` | Fixed `6dae2dd`: the fee rounds up, so every loan pays at least 1 unit (`loan_fee`). Only loans using at least `min_utilization_bps` of the limit earn the +25. |
| F-07 | Medium | **Promotion while frozen.** An on-time repayment of a second loan raised the tier while a default was unpaid. | `no_promotion_while_frozen` | Fixed `6dae2dd`: `promotion_check` returns `frozen`. |
| A12 | Low | **A default stamped while the vault could pay.** A griefer could record a default even though the borrower's vault held enough to pay the loan. | `a12_mark_default_uses_a_funded_vault_first` | Fixed `6dae2dd`: MarkDefault spends the vault first and defaults only the rest. |
| B3 | Low | **A12 bypassed by spending the vault on another loan first.** A griefer auto-repaid a later loan to empty the vault, then defaulted the overdue one. | `b3_stranger_cannot_reorder_vault_spending_to_force_a_default` | Fixed `fd2f4db`: AutoRepay refuses while a same-ME-ID loan is past grace (`EarlierLoanFirst`). |
| A10 / F-08 | Low | **Agent address squatting.** Anyone with an ME ID could bind someone's agent address to their own line. | `a10_agent_address_cannot_be_squatted`, `an_agent_can_leave_a_line_it_never_asked_for` | Fixed `6dae2dd`: the agent may revoke its own line. |
| F-09 | Low | **A moved ME ID loses control of its agent lines** (only the old address could revoke them). | `a_moved_me_id_keeps_control_of_its_agent_lines` | Fixed `6dae2dd`: whoever holds the ME ID now may update or revoke, and takes the line over. |
| A11 | Low | **The commitment bonus accepted a deposit unlocking 1 s later.** | `a11_commitment_needs_a_deposit_that_stays_locked` | Fixed `6dae2dd`: the deposit must stay locked at least one more loan term. |
| A6 / F-03 | Low | **Coins sent with AutoRepay, MarkDefault or ClaimProtocolFees were stranded.** | `a6_nonpayable_actions_reject_attached_funds`, `messages_that_take_no_funds_refuse_them` | Fixed `6dae2dd`: these messages refuse funds. |
| A8 / F-05 | Low | **Unbounded durations.** A huge `grace_secs` etc. made `due + grace` overflow and panic. | `a8_config_rejects_time_values_that_panic`, `absurd_durations_are_refused` | Fixed `6dae2dd`: term, grace and window are capped at 10 years. |
| F-06 | Low | **The auto-repay window could pre-empt promotion.** A stranger could auto-repay early and deny the step up. | `the_auto_repay_window_cannot_pre_empt_promotion` | Fixed `6dae2dd`: `autorepay_window_secs ≤ loan_term_secs − min_promotion_age_secs`. |
| F-10 | Low | **Admin and underwriter could be the same key.** | `admin_and_underwriter_must_differ` | Fixed `6dae2dd`: enforced in config, ProposeAdmin and AcceptAdmin. |
| F-12 | Low | **Treasury (or admin or underwriter) could be the contract**, so fees would sit uncounted. | `the_treasury_cannot_be_the_contract` | Fixed `6dae2dd` |
| F-13 / B5 | Low | **Migrate checked nothing.** 0.1.x state also lacks the new indexes. | `migrate_refuses_foreign_state_and_downgrades`, `b5_migrate_refuses_state_without_the_new_indexes` | Fixed `6dae2dd` and `fd2f4db`: migrate refuses foreign contract state, a downgrade, and state older than 0.2.0. Only the wasm admin can call migrate; wasmd enforces that. |
| B4 | Low | **The admin could re-lock deposits** by raising `loan_term_secs`, because the lock was computed from the current config. | `b4_config_change_cannot_relock_deposits` | Fixed `fd2f4db`: the unlock time is fixed at deposit. |
| A9 | Info | **An unknown numeric KYC level ("9") counted as verified.** | `a9_unknown_numeric_kyc_level_is_not_treated_as_verified`, `bad_chain_answers_never_grant_credit` | Fixed `6dae2dd`: only me-hub's enum values 0 to 5 are accepted (`proto/metaearth/did/did.proto:16-21`). Anything else fails closed. |
| F-11 | Info | **SetCap with an empty reason produced an empty attribute**, which wasmd rejects. | `set_cap_needs_a_reason` | Fixed `6dae2dd`: `EmptyReason` error. |
| F-04 | Info | **An oversized deposit panicked in the share math** instead of returning an error. | `huge_amounts_error_cleanly_instead_of_panicking` | Fixed `6dae2dd`: checked math. The query overflow first suspected is not reachable. |
| B7 | Info | **A late loan inside its due second escaped the exit haircut.** | `b7_late_loan_in_its_due_second_is_counted` | Fixed `fd2f4db`: exact timestamps. |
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
- queries carry no personal data (only ME IDs and on-chain amounts; nothing from ME's
  identity service beyond the ME ID).

## Known limits (accepted, with reasoning)

1. **Admin trust.** The admin can:
   - pause new loans;
   - change config, including `grace_secs` and `autorepay_window_secs` for loans already
     open, and `min_junior_ratio_bps` up to 10,000, which locks first-loss exits while
     anything is lent;
   - set caps that only lower limits;
   - write loans off.

   The wasm admin can migrate. Mitigations: two-step handover, separate keys (DEPLOY.md
   §2), and validated config bounds. For real money, the admin should be a multisig; Eddy
   decides.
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
7. **Squatting race.** An agent can leave a line it never asked for. But a squatter can
   reopen one before the real owner does. The full fix is agent consent, a new message
   flow, and is listed for Eddy.
8. **Revoked lines stay in `LINES_BY_DID`.** This only makes the owner's own
   `OpenAgentLine` cost more gas.
9. **Dust.** Rounding can leave a few units in an emptied layer; the next depositor gets
   them.
10. **Rounding direction.** Fees round up (at most 1 unit per loan). Shares and
    withdrawals round down, in the pool's favour.
11. **Unknown KYC levels fail closed.** A future ME level above 5 needs a contract
    upgrade.
12. **No path from 0.1.x.** Migrating from 0.1.x is refused; nothing was deployed from it.

## Not verified

- **Mock chain only.** All tests run against a mock ME Hub. The Did and FixedDeposit
  answer shapes follow me-hub's source and the live testnet LCD's JSON, and the re-bind
  behaviour (A7) was read in me-hub `1e9eff8`. None of it has been run as a transaction
  on chain yet: the contract isn't deployed.
- **Gas costs** of the overdue scan and of `defaultable_sibling` on chain.
- **Not reviewed:** the wasmd and me-hub code paths beyond those cited, and the
  optimizer's build reproducibility across machines (the CI artifact is the reference).
