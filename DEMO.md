# Rillo testnet demo run

The live demo runs on ME Hub testnet (`mechain_400-1`) against a **separate demo
copy** of the contract (`deploy/instantiate.demo.json`, label `rillo-credit-v0.3-demo`).
The demo copy uses 10-minute loans and 60-second promotion rules, so the whole lifecycle
fits in about 25 minutes. The submission states the real settings
(`deploy/instantiate.testnet.json`): a 14-day term, a 7-day grace period and a 1% fee per
loan, which is about 26% a year on the 14-day term.

| | Demo copy | Real settings |
|---|---|---|
| Loan term | 600 s | 1,209,600 s (14 days) |
| Grace period | 300 s | 604,800 s (7 days) |
| Auto-repay window | 120 s before due | 172,800 s (2 days) |
| Minimum loan age for promotion | 60 s | 604,800 s (7 days) |
| Promotion cooldown | 60 s | 604,800 s (7 days) |
| Fee per loan | 1% (100 bps) | 1% (100 bps) |
| Credit limits by tier | 0.2 / 0.5 / 1 / 2 MEC | 5 / 20 / 50 / 150 (USDT for mainnet; MEC in this testnet config, as testnet has no USDT) |
| Commitment minimum | 0.04 MEC | 1 MEC |
| Everything else | same | same |

Both configs pass the contract's `validate_config`, checked by the test
`shipped_configs_pass_validation`. The test `demo_lifecycle_runs_with_demo_timings`
replays this exact plan, amounts and timings, and checks every window edge to the
second.

## The recorded run

The demo copy `me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu` ran the whole plan on 2026-12-10, from 21:51 to 22:17 UTC. Every hash and
explorer link is in [`demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.md). The web app's Run screen rebuilds the
same list straight from the chain, from the transaction memos, refused steps included. On 2026-12-18 it showed 157 transactions in fourteen
sections: the deploy hand-over (4), the lifecycle (25), the clean climb (6, `demo/runs/<contract>.climb.md`), the wallet-signed web-app transactions (6), the ten upgrades (30), the
fixed deposit (3), the growth run (6, `demo/runs/<contract>.growth.md`), the sample shop's pay-later run
(9, `demo/runs/<contract>.paylater.md`), the linked wallet (21: 10 in `demo/runs/<contract>.link.md`, 3 in `demo/runs/<contract>.agentline.md`,
8 in `demo/runs/<contract>.freeze.md`), the loan past grace (9, `demo/runs/<contract>.overdue.md`), the after-grace run (6, `demo/runs/<contract>.aftergrace.md`), the vault run
(5, `demo/runs/<contract>.vault.md`), the commitment renewal (6, `demo/runs/<contract>.renew.md`) and the agents (21: 3 in `demo/runs/<contract>.agents.md`, two of them from GitHub Actions, the line offer and acceptance in `.agentline.md`, 10 in `.ai.md`, 5 in `.ai-open.md`, the
keeper's default in `.freeze.md`). The agents' section
keeps growing while they run on their own, so the total on the page is higher later. The same borrower then
borrowed and repaid in the web app with ME's Meta Earth Wallet:
[`demo/runs/wallet-e2e.md`](demo/runs/wallet-e2e.md).

Short records follow the run on the same contract. The Run screen shows all of them, after the
lifecycle steps.

- **The upgrade** ([`….migrate.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.migrate.md)):
  - testnet moved to med v2.0.20, which changed which fixed-deposit query a contract may call;
  - two of the three signers moved the live copy to 0.3.1 (`node deploy/migrate.mjs`);
  - the deployer only paid for the upload.
- **The commitment bonus** ([`….commitment.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.commitment.md),
  `node demo/commitment.mjs <contract>`):
  - the borrower locks 0.05 MEC in an ME Hub fixed deposit for a day;
  - Rillo refuses another person's deposit, because ME's query ignores the address, so Rillo checks the owner itself;
  - Rillo verifies the borrower's own deposit: +30 to the score. On 0.3.1 it counted for good; since 0.4.6 it counts
    only while the deposit is locked, and this one lapsed at the upgrade (the renewal record below).
- **The growth run** ([`….growth.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.growth.md),
  `node demo/growth.mjs <contract>`):
  - a lender adds 0.15 MEC first-loss, then 0.7 MEC senior (first-loss first, so the ratio holds);
  - Rillo's sponsor key (the deployer key, in this demo) grants the borrower gas with x/feegrant: an `AllowedMsgAllowance` for
    `MsgExecuteContract` only, over a 0.01 MEC, 7-day `BasicAllowance`;
  - the borrower borrows 0.25 MEC and repays 0.2525 MEC on time, both with `fee.granter` = sponsor. Their
    balance moved by the 1% fee only; the gas (two fee-floor txs, 0.0002 MEC) came out of the allowance;
  - the repayment reports `promotion=promoted`: tier 2, a 1 MEC limit, score 425.

- **Another app on the same record** ([`….paylater.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.paylater.md),
  `node demo/paylater.mjs <contract> <seller address>`):
  - a sample shop uploads its own pay-later contract (`contracts/rillo-paylater`, code 112) and opens it against
    this Rillo copy: tier 1 and up, at most half the free Rillo credit and 0.1 MEC, 180 s to pay (short, to
    show an overdue order). It funds a 0.15 MEC float;
  - refused: 0.11 MEC (over the cap), and 0.01 MEC from an address with no ME ID;
  - the tier-2 buyer checks out 0.03 MEC; the shop pays the seller at once;
  - refused: a second order while the first is open, and again once it is overdue;
  - the buyer pays it back, late; the ME ID can buy again;
  - the buyer's Rillo record is read before and after, and is unchanged: the shop only reads it.
- **The 0.4.0 upgrade** ([`….migrate-0.4.0.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.migrate-0.4.0.md)):
  the same three multisig steps moved the copy from code 111 to code 113 (linked wallets).
- **The 0.4.1 upgrade** ([`….migrate-0.4.1.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.migrate-0.4.1.md)):
  code 113 to code 114. A review found that 0.4.0 refused an owner's own wallet as its agent only
  once that wallet had linked itself; 0.4.1 also refuses the sub-account ME lists before it links (SECURITY.md).
- **The 0.4.2 upgrade** ([`….migrate-0.4.2.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.migrate-0.4.2.md)):
  code 114 to code 120. A default exists only once a keeper marks it; 0.4.2 stops new borrowing on an ME ID as soon
  as one of its loans is past due and grace, marked or not (SECURITY.md "Version 0.4.2").
- **The 0.4.3 upgrade** ([`….migrate-0.4.3.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.migrate-0.4.3.md)): code 120 to code 129. Tier 2 and
  up need a score of 400, so the run's borrower (tier 2, score 300) now has tier 1's limit; the credit query shows no
  free credit while a loan is past grace; no promotion meanwhile (SECURITY.md "Version 0.4.3").
- **The 0.4.4 upgrade** ([`….migrate-0.4.4.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.migrate-0.4.4.md)): code 129 to code 130. A
  promotion needs a score that can use it; the commitment bonus and the vault wait while a loan is past grace; a
  repayment after due and grace books a default (SECURITY.md "Version 0.4.4").
- **The 0.4.5 upgrade** ([`….migrate-0.4.5.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.migrate-0.4.5.md)): code 130 to code 131. Past
  grace the vault can't be withdrawn and AutoRepay leaves the loan to MarkDefault, which spends the vault first; the
  credit query's next tier limit is one the record can reach (SECURITY.md "Version 0.4.5").
- **The 0.4.6 upgrade** ([`….migrate-0.4.6.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.migrate-0.4.6.md)): code 131 to code 132. A
  commitment's +30 counts only while its ME fixed deposit is locked; a new locked deposit renews it without a second
  step up; the upgrade dated the one older commitment as lapsed (`commitments_dated: 1`) (SECURITY.md "Version 0.4.6").
- **The 0.4.7 upgrade** ([`….migrate-0.4.7.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.migrate-0.4.7.md)): code 132 to code 187. Only ME's
  "DID not found" means an address has no ME ID; any other failed lookup is refused as `MeIdLookupFailed`
  (SECURITY.md "Version 0.4.7").
- **The 0.4.8 upgrade** ([`….migrate-0.4.8.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.migrate-0.4.8.md)): code 187 to code 198.
  `link_wallet` refuses a failed lookup of the sending wallet as `MeIdLookupFailed` too, not as "this wallet holds its
  own ME ID" (SECURITY.md "Version 0.4.8", formerly Known limit 21).
- **The product's own terms** ([`me10wy9f….terms.md`](demo/runs/me10wy9fm5n283kn87q2dyg7vv9yl6rn57zw0hz3z80q64l2wyssm3srgtqfd.terms.md)):
  not the demo copy. `CODE_ID=198 MULTISIG_CODE_ID=109 node deploy/deploy.mjs deploy/instantiate.testnet.json` deployed a second
  copy with the real settings and its own 2-of-3 multisig, then `node demo/terms.mjs <that contract>` (the borrower's
  and the lender's keys at hidden prompts) funded both layers and took a 0.5 MEC loan on the 14-day term, repaid early:
  on time, no step up (`promotion: low_utilization`).
- **A loan past grace, a second person** ([`….overdue.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.overdue.md)): `node demo/overdue.mjs <rillo>
  <shop>`. A new testnet ME ID reaches tier 1, leaves a small loan unpaid past due and grace, and is refused by Rillo
  and by the shop before anyone marks it; an on-time repayment meanwhile reports `promotion: overdue`.
- **After grace, on 0.4.4** ([`….aftergrace.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.aftergrace.md)): `node demo/aftergrace.mjs <rillo>`;
  both borrowers' keys and the deployer's at hidden prompts. The first borrower's qualifying on-time repayment reports
  `promotion: score`; the second borrower's loan runs past grace, a vault top-up is refused, and the repayment
  reports `default_booked: true`.
- **Vault money past grace, on 0.4.5** ([`….vault.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.vault.md)): `node demo/vault.mjs <rillo>`;
  the second borrower's and the keeper's keys at hidden prompts. The vault is filled just before grace ends; afterwards
  a withdrawal and an AutoRepay are refused, and MarkDefault closes the loan late from the vault (`instead_of: default`).
- **A commitment while its deposit is locked, on 0.4.6** ([`….renew.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.renew.md)): `node demo/renew.mjs <rillo>`;
  both borrowers' keys and the deployer's at hidden prompts. The second borrower commits for the first time and a
  second commitment is refused while the first is locked; the first borrower renews its lapsed one (`renewal: true`,
  tier unchanged).
- **A clean record climbs to the top tier, on 0.4.7** ([`….climb.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.climb.md)): `node demo/climb.mjs <rillo>`;
  the new borrower's key and the deployer's at hidden prompts (the deployer sends gas money only if the borrower is short).
  A third ME ID with no history borrows 60% of each limit, waits out the hold and the cooldown on chain time, and repays
  on time: every repayment reports `promotion: promoted`, tier 0 to 3, limit 0.2 to 2 MEC.
- **0.4.1 on chain, and a live agent line** ([`….agentline.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.agentline.md),
  `node demo/agentline.mjs <contract>`; the borrower's and agent's keys at hidden prompts):
  - the EVM wallet unlinks; the main account offers it an agent line and is refused ("an agent cannot be its owner");
  - the EVM wallet links again;
  - the main account offers the demo agent a 0.1 MEC line with no expiry, and the agent accepts with its own key;
  - the line stays open: the keyless MCP server (`--watch`) reports 0.1 MEC available to borrow.
- **An AI model runs the agent's line** ([`….ai.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.ai.md), `node demo/ai-agent.mjs <contract> <agent>`;
  the agent's and underwriter's keys at hidden prompts, the model key from the environment):
  - a Gemini model (free tier) gets the MCP server's tools and two tasks, buy twice on credit and pay it back, and
    chooses every call itself;
  - the underwriting agent lowers the owner's credit cap on the ME ID from 1 to 0.75 MEC (the agent's line is 80% used by
    two loans in one term; the line itself stays at 0.1 MEC), with a reason the
    model words and the validator checks, and clears it one quiet term later;
  - three sessions: one fully on time, one where ME's testnet gateway answered 403 and the model stopped rather than
    guess, and the late repayment that followed, which cost the borrower two tiers. The agents' LCD client now retries
    the gateway.
- **An AI model decides what to borrow for** ([`….ai-open.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.ai-open.md),
  `node demo/ai-agent.mjs <contract> <agent> --open`): a shopping list with prices and priorities instead of amounts. The
  needed items don't all fit the connection's 0.09 MEC cap; the model bought the two most urgent (#17, #18), skipped the
  rest, and repaid both on time. The underwriting agent lowered the owner's cap from 1 to 0.5 MEC between the tasks.
- **A default on one wallet freezes the whole ME ID** ([`….freeze.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.freeze.md),
  `node demo/freeze.mjs <contract>`; the borrower's, keeper's and agent's keys at hidden prompts):
  - the linked EVM wallet borrows 0.05 MEC (loan 14) and doesn't repay;
  - after due + grace the keeper agent marks it defaulted; the first-loss layer absorbs 0.05 MEC;
  - refused on chain: the main wallet's borrow and the AI agent's borrow, "credit is frozen for this ME ID";
  - the EVM wallet repays 0.0505 MEC; the loan is `recovered` and the freeze lifts;
  - two loans of half the limit, held past the minimum age and repaid on time, promote tier 0 → 1 → 2. The default
    stays on the record (score 365 before, 300 after).
- **One person, two wallets, one record** ([`….link.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.link.md),
  `node demo/link.mjs <contract> <shop>`; the borrower's and the deployer's keys at hidden prompts):
  - the borrower's main account binds the EVM address of the same key as its ME sub-account (x/kyc
    `MsgCreateSubAccount`); ME's Did query answers "DID not found" for that address;
  - refused: the EVM wallet borrowing before it links ("this address has no ME ID"), and a wallet ME doesn't
    list linking to the borrower's ME ID;
  - the EVM wallet links itself, signing as eth_secp256k1; `credit_by_address` for it now returns the main
    account's record, field for field;
  - it borrows 0.05 MEC (loan 9, on ME ID 2612107060538), checks out 0.01 MEC at the pay-later shop, whose code
    predates 0.4.0, and the main wallet is refused a second order there: one ME ID, one open order;
  - it pays the order and repays the loan on time. The loan was under half the limit on purpose, so the score
    doesn't move (the anti-farming rule).

## What the run shows

`demo/run.mjs` sends 26 steps and prints every tx hash with an explorer link. Those
links are the run records for the submission.

**The admin is a 2-of-3 multisig** (DEPLOY.md §3). Every admin action in the run is a
proposal, a second signer's vote and an execute, each its own tx, and one shows that a
single signer can't act alone:

1. Signer 1 proposes pausing new loans. Its proposal counts as its own yes vote.
2. Signer 2 votes yes: 2 of 3, the proposal passes.
3. Signer 3 executes the passed proposal: the multisig pauses Rillo.
4. The borrower asks for a loan while paused and is refused (recorded as a failed tx).
5. Signer 1 proposes unpausing.
6. Signer 1 tries to execute that proposal alone and is refused: 1 vote of the 2 needed.
7. Signer 2 votes yes: the proposal passes.
8. Signer 3 executes: the multisig unpauses Rillo.

Then the credit story:

9. The lender deposits 0.05 MEC into the senior layer.
10. The lender deposits 0.05 MEC into the first-loss layer.
11. The borrower borrows 0.1 MEC at tier 0, where the limit is 0.2 MEC.
12. The borrower repays on time after holding the loan at least 60 s, and the tier goes
    from 0 to 1 (limit 0.5 MEC). The runner waits out the 60 s minimum loan age, and any
    cooldown left from an earlier run, before sending this repayment. It stops if the
    contract doesn't report `promotion=promoted`.
13. The borrower borrows 0.05 MEC, to be repaid late.
14. The borrower offers the agent a 0.05 MEC credit line. It is pending: nothing can borrow
    on it yet.
15. **The agent accepts the line itself, through the Rillo MCP server**
    (`rillo_accept_line`). Only the named agent address can do this, so nobody can tie an
    agent to a line it didn't agree to (SECURITY.md F-14).
16. The agent borrows 0.05 MEC on that line **through the Rillo MCP server**
    (`agents/mcp`). The debt is recorded on the borrower's ME ID.
17. **The underwriting agent** (`agents/underwriter`) sees three loans opened inside one
    600 s term. It lowers the borrower's cap from 0.5 to 0.25 MEC and writes its reason on
    chain, for example "Cap lowered to 0.25 MEC from 0.5 MEC: 3 loans opened in 10
    minutes."
18. The borrower tops up the repayment vault with what the agent loan owes (0.0505 MEC).
19. **The keeper agent** (`agents/keeper`) repays the agent loan from the vault. It waits
    until 120 s before the due time.
20. The borrower borrows 0.05 MEC and doesn't repay it.
21. The borrower repays the late loan after its due time, inside the 300 s grace. It
    counts as late, and the tier drops from 1 to 0.
22. **The keeper agent** marks the unpaid loan defaulted once its grace period ends.
    First-loss absorbs all 0.05 MEC, senior absorbs 0, and the ME ID is frozen.
23. The borrower asks for 0.01 MEC and is refused because the ME ID is frozen. The
    refusal is recorded on chain as a failed tx.
24. A second wallet holding the same ME ID is refused too. See the limitation below.
25. The borrower repays the defaulted debt. The loan is recovered, the ME ID is
    unfrozen, and the default stays on the record.
26. The borrower revokes the agent line, so the contract is ready for another run.

**Why the run has no write-off.** `WriteOff` is the other admin action. After a write-off,
money repaid on that loan is shared as income by both layers (SECURITY.md B1), so step 25
would no longer show "recovered". The run shows recovery instead, and the write-off
through the multisig is proven in `tests_multisig.rs`
(`an_admin_action_through_the_multisig_works`, `the_deployer_has_no_power_after_handover`).

Why these amounts:
- **On-time loan (0.1 MEC):** exactly 50% of the tier-0 limit. That is the smallest
  amount that earns a promotion (`min_utilization_bps` 5000, `promotion_check` in
  `contract.rs`). With the 1% fee it owes 0.101 MEC, inside the 0.2 MEC limit.
- **First-loss deposit (0.05 MEC):** covers the whole defaulted principal, so senior
  takes nothing.
- **The 0.25 MEC cap** (step 17) leaves room for everything after it: at most 0.101 MEC is
  owed at once from then on.
- **Liquidity:** at most 0.1 MEC is ever out at once, and at most 2 loans are active,
  which is the limit (`max_active_loans` 2). That is why 0.05 + 0.05 is enough pool.

## Before the run

**Keys.** Use nine separate testnet-only keys: plain Cosmos secp256k1, coin type 118.
Never use an ME Pass wallet phrase.

| Role | Needs | Why |
|---|---|---|
| lender | MEC | funds both layers |
| borrower | MEC + an **advanced** testnet ME ID (KYC level 2) | `min_kyc_level` 2 |
| agent | a little MEC for fees | the agent accepts its own line and signs its own borrow |
| keeper | a little MEC for fees | anyone may trigger auto-repay and default |
| underwriter | a little MEC for fees | must be the contract's `underwriter`: put its address in `deploy/instantiate.demo.json` before deploying. `deploy.mjs` refuses an empty or admin-equal underwriter (DEPLOY.md §2) |
| signer 1, 2, 3 | a little MEC for fees | the three keys of the 2-of-3 admin multisig, the same ones given to `deploy.mjs` (`deploy/admin.demo.json`) |
| second (optional) | the borrower's ME ID | see the limitation below |

The deployer is one more key. After the deploy it has no power over the contract
(DEPLOY.md §3), and the run never uses it. The runner checks that the contract's admin is
a 2-of-3 multisig whose voters are the three signers you give it.

**ME ID for the borrower.** Go to https://www.mec.me/en-US/faucet, open the
"Testnet ME ID" tab and apply for Advanced Verification for the borrower address. ME's
page says it "does not involve real legal identity verification". The address must be a
main account, not a sub-account (`FAUCET30012`). The runner checks the borrower's ME ID
first and stops with this link if it is missing or below level 2.

**MEC.** The faucet gives 2 MEC per address per day (resets 00:00 UTC). It needs an
email code and a captcha, and MEC arrives within 2 hours. The smallest balances the run
needs are the deepest point of each actor's cash flow, with 20,000 umec per tx for fees.
Real fees are 10,000 umec for these txs, because me-hub has a 10,000 umec fee floor
(`app/ante/fee_deduct.go:27`).

| Actor | Smallest balance | Txs |
|---|---|---|
| lender | 10,040,000 umec = 0.1004 MEC | 2 |
| borrower | 5,470,000 umec = 0.0547 MEC | 11 |
| agent | 40,000 umec = 0.0004 MEC | 2 |
| keeper | 40,000 umec = 0.0004 MEC | 2 |
| underwriter | 20,000 umec = 0.0002 MEC | 1 |
| signer 1 | 60,000 umec = 0.0006 MEC | 3 |
| signer 2 | 40,000 umec = 0.0004 MEC | 2 |
| signer 3 | 40,000 umec = 0.0004 MEC | 2 |
| second (if used) | 20,000 umec = 0.0002 MEC | 1 |
| **run total** | **15,770,000 umec = 0.1577 MEC** | 26 |
| deployer | about 0.01 MEC (estimate) | two uploads, two instantiates, the handover, and up to 0.03 MEC sent to the signers |

The borrower's 0.0547 MEC is the four 1% loan fees (0.0025 MEC), plus the 0.05 MEC it
puts in the vault (the agent keeps the 0.05 MEC it borrowed), plus tx fees. The runner
computes these figures from `fee_bps` in `instantiate.demo.json`, so `--dry-run` always
shows the current ones.

**One faucet claim (2 MEC) covers the run, about 12 times over.** Claim once for the
lender address. When the run starts, `run.mjs` offers to send each short actor exactly
its shortfall from the lender (it asks y/N first). Claim for the deployer separately (it
pays the deploy and tops up the signers; DEPLOY.md §2).

## Commands

Run these on Eddy's machine. Node 22, from the repo root:

```sh
cd deploy && npm ci && cd ..                      # once
cd agents && npm ci && cd ..                      # once: the run uses the agents' own code
node deploy/deploy.mjs deploy/instantiate.demo.json --check
node deploy/deploy.mjs deploy/instantiate.demo.json          # hidden prompts: deployer + 2 signers
node deploy/deploy.mjs --verify <contract> deploy/admin.demo.json
node demo/run.mjs <contract> --dry-run --lender me1.. --borrower me1.. --agent me1.. --keeper me1.. --underwriter me1.. \
  --signer1 me1.. --signer2 me1.. --signer3 me1..
node demo/run.mjs <contract>                                  # hidden prompt per actor
```

`--dry-run` takes addresses only and sends nothing. It:
- prints the plan,
- checks that the contract is the demo copy, and that its admin is a 2-of-3 multisig whose
  voters are the three signers,
- checks the borrower's ME ID and that it has no open history on this contract,
- checks that the agent has no open line,
- checks every balance against the table above.

A live run asks for each actor's seed phrase at a hidden prompt. It never reads keys
from argv or the environment, and refuses to start if `MNEMONIC` or similar is set. It
also asks you to confirm before the first tx. Each tx is simulated first. If the
simulation fails, nothing is sent. Refusals are checked against the expected contract
error before they are broadcast.

The run is saved to `demo/runs/<contract>.json` and `.md`, which hold addresses, ME IDs,
loan ids and tx links (no keys). If it stops, run the same command again and it resumes
at the next step.

The waits use chain time (blocks are about 5 s apart), with a 6 s margin past each
boundary. If a resume comes too late for a time-bound step, the runner stops instead of
sending a tx that would show something else. For example, past the grace period a
"late" repayment would no longer be in-grace.

## The agents in the run

Steps 15, 16, 17, 19 and 22 run the agents' own code (`agents/`), with this run's keys, so
the run records are the agents' transactions:
- **Steps 15 and 16, the MCP server.** The runner connects to the Rillo MCP server over the
  MCP protocol with the agent's key and calls `rillo_accept_line`, then `rillo_line_status`
  and `rillo_borrow`. The calls are scripted:
  the runner stands in for an AI client such as Claude. The server's checks, simulation
  and plain-words report are the real ones.
- **Step 17, the underwriter.** If `RILLO_MODEL_PROVIDER`, `RILLO_MODEL` and
  `RILLO_MODEL_API_KEY` are set, a model words the reason and the validator checks it.
  Otherwise the template writes it. The run summary says which.
- **Keeper scope (steps 19 and 22).** Each keeper step runs one keeper pass scoped to the
  step's loan (`--loan`).

  Why scope step 19: the borrower's late loan (step 13) falls due 12 s before the agent
  loan, so it is inside the auto-repay window too. An unscoped keeper pays vault money
  to loans in due-date order, and would spend the vault on the late loan. That loan
  would then be repaid on time, and step 21 couldn't show a late repayment.

  The scope keeps the story as scripted. The unscoped behaviour is tested in
  `agents/test/keeper.test.mjs`.
- **Each tx carries its step's memo** (`rillo demo: <step>`), so the app rebuilds the run
  from chain as before.
- **Re-runs.** The cap from step 17 stays on the borrower's record after the run. The
  dry run reports it. The underwriter clears its own cap one quiet loan term (600 s)
  later (`node agents/underwriter/run.mjs --contract <contract>`), or deploy a fresh
  demo copy.

## Limitation: a second wallet with the same ME ID

On testnet, Eddy can't put an existing ME ID on a second address himself:
- **Only ME can rebind.** The only way to bind a DID to an address is `kyc.MsgApprove`
  from a registered KYC issuer (`x/kyc/keeper/msg_server.go:33-78`). It refuses a DID
  that is still active (`:53-56`).
- **Deactivating is DAO-only.** Only the Global DAO can set a DID inactive
  (`x/did/keeper/msg_server.go:30-35`). `MsgCreateDid` is disabled (`:25-27`).
- **The faucet issues new ME IDs.** Its ME ID tab creates a new ME ID per address; it
  doesn't move one.
- **Sub-accounts don't help.** The holder can create a sub-account
  (`x/kyc/keeper/msg_server_sub_account.go`), but it must be an eth_secp256k1 key, and
  the Did query doesn't resolve sub-accounts (`x/did/keeper/grpc_query.go:17-39`). It
  would be refused for having no ME ID, not for being frozen.

**Since 0.4.0, a sub-account can link.** Rillo no longer depends on the Did query for it: the
EVM wallet sends `link_wallet`, Rillo checks that ME lists it as the ME ID's `sub_account`, and the
wallet then shares the record (`demo/runs/<contract>.link.md`). The live run shows the shared limit and
the shop's one-order rule across both wallets. The freeze after a default across both wallets ran live too
(`demo/runs/<contract>.freeze.md`; test `a_default_on_one_wallet_freezes_the_other`).

So step 24 only runs if the second wallet really resolves to the borrower's ME ID. The
runner checks this and otherwise skips the step with that reason. The behaviour itself
is covered by the contract tests: `default_hits_first_loss_freezes_the_me_id_and_survives_a_new_wallet`
and `demo_lifecycle_runs_with_demo_timings`. In the video, show the linked-wallet freeze
(`.freeze.md`): the same rule, live, with a wallet ME itself ties to the ME ID.

## Do the short terms change the logic?

No contract logic assumes days. The score and the tier change only on repayment and
default events (`score.rs`, `contract.rs` in `apply_payment`, `promotion_check` and
`exec_mark_default`). Every duration is a config value in seconds, validated in
`validate_config`. The demo copy only shortens those values.

1. **Promotion needs time, at both settings.** An on-time repayment promotes only if all
   of these hold:
   - the loan used at least 50% of the limit,
   - it was outstanding for at least `min_promotion_age_secs` (demo 60 s, real 7 days),
   - the last promotion was at least `promotion_cooldown_secs` ago (demo 60 s, real 7
     days),
   - no other loan of the ME ID is past due and grace (0.4.3), and no defaulted loan is unpaid,
   - the score allows the new tier's limit: tier 2 and up need 400 (0.4.4).

   Earlier repayments still count as on time and still raise the score, if the loan used
   at least half the limit; a smaller loan repaid on time adds nothing to the score. The
   repayment's `promotion` attribute says what happened: `promoted`, `too_young`,
   `cooldown`, `low_utilization`, `top_tier`, `frozen` (a defaulted loan is still
   unpaid), `overdue` (another loan is past grace), `score` (the score can't use the next tier) or `none`. This stops bust-out farming, where someone climbs
   all four tiers in minutes and then defaults on the top limit. With the real settings,
   reaching tier 3 takes at least three 7-day loans, about 21 days. The tests
   `bust_out_farming_stays_at_tier_zero` and
   `bust_out_farming_cannot_pass_tier_one_within_the_cooldown` cover both brakes.
2. **The fee is 1% per loan, whatever the term.** With the real 14-day term that's about
   26% a year (simple, 365/14 × 1%). The demo's 10-minute loans don't show a realistic
   rate.
3. **A default pauses all new loans until recovery.** It nearly empties first-loss,
   which drops below the 10% minimum ratio (asserted in the demo test). That holds at
   any term. With the small demo pool, one default pauses everyone. Size the real pool
   so one tier-0 default doesn't empty first-loss: first-loss ≥ 10% of the pool + 0.9 × the
   loss to absorb (README, "Who it is for").
4. **The windows are tight but workable.** In the demo:
   - auto-repay has 120 s (about 24 blocks),
   - the late repayment has 300 s (about 60 blocks),
   - the promotion repayment has to wait 60 s.

   The runner waits on chain time and refuses to act outside a window.
5. **The commitment bonus runs after the run** (`demo/commitment.mjs`, its own record). The demo
   minimum (0.04 MEC) is above ME's own fixed-deposit minimum of 0.01 MEC
   (me-hub `x/wstaking/keeper/msg_server_fixed_deposit.go`, `minDepositAmount`). A first commitment's step from tier 0
   to 1 counts as a promotion: it starts the cooldown, so it can't be stacked with an immediate loan promotion (test
   `commitment_bonus_starts_the_cooldown`). Since 0.4.6 the +30 lasts only while the deposit is locked; the testnet's
   1-day deposits outlast the demo's 600 s term, so `demo/renew.mjs` shows a renewal the same day.
