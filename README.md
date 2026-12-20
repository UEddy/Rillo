# Rillo

Rillo is a credit layer for verified humans and their AI agents on ME Network (Meta
Earth). It is a CosmWasm contract on ME Hub. Credit belongs to a person's ME ID, not to
a wallet address. Repaying on time unlocks larger limits, and a person can extend part
of their credit to an AI agent. The project is an entry for the HARBOR hackathon, On-chain
Finance and Trading track, and answers the track's call for "Credit Assessment and On-Chain Credit
Applications" with a "transparent and verifiable financial interaction process"
([HARBOR page](https://www.mec.me/en-US/hackathon/harbor)). Judges: start with [JUDGES.md](JUDGES.md).

**Try it, no wallet or signup:** https://tryrillo.vercel.app/ (reads the live testnet contract in your browser; the same build is mirrored at https://ueddy.github.io/Rillo/).

## Start here

| To | Go to |
|---|---|
| See it work with no wallet | https://tryrillo.vercel.app/: the Score screen reads a live record; Borrow and Lend have "Look without a wallet", which simulates each action on chain |
| Take the judges' tour, by criterion | [JUDGES.md](JUDGES.md) |
| Check every recorded transaction against the chain, with no key | `cd deploy && npm ci && npm run judge` |
| Run the tests | `cargo test --locked` (192), `cd agents && npm ci && npm test` (82) |
| Read the rules and their history | [How it works](#how-it-works) below; each change, the finding behind it and its test in [SECURITY.md](SECURITY.md) |
| See it on chain | the demo copy `me170zs9…n92cu` (terms in minutes, for recording) and the real-terms copy `me10wy9f…tqfd` (14-day term), both contract 0.4.8, code 198: [Live on ME Hub testnet](#live-on-me-hub-testnet) |

## Team

HARBOR teams have 2 to 5 members, and every member completes ME ID advanced verification.

| Name | ME ID |
|---|---|
| Eddy | 24656178984 |
| Sifon | 24656636217 |

## How it works

**Who can borrow.** Only an address with an active ME ID at KYC level 2 (advanced
verification) or higher. The contract asks ME Hub directly through the whitelisted
Stargate query `/metaearth.did.Query/Did`. Credit records are keyed by ME ID, so moving
to a new wallet doesn't reset a history or escape a default.

**One person, two wallets, one record.** ME lets an ME ID bind one EVM wallet as its
sub-account (x/kyc `MsgCreateSubAccount`), but ME's Did query doesn't resolve it. That wallet can
send `link_wallet`: Rillo asks ME which wallet the ME ID's main account lists, links only that one,
and asks again on every later use. A linked wallet borrows, repays and is frozen on the same record
as the main account. A wallet that holds its own ME ID can't link.

**Where the money comes from.** Lenders deposit into one of two layers:
- **First-loss.** It takes losses first. In return its capital earns 3× the fee share
  per unit that senior earns (`junior_weight_bps` 30000). New loans are only open while
  first-loss is at least 10% of the pool.
- **Senior.** It is protected by first-loss. Recoveries refill senior first.

Rillo keeps 10% of each fee (`protocol_fee_bps` 1000).

**What a loan costs.** A flat fee of 1% of principal per loan (`fee_bps` 100). The credit
limit covers principal plus fee. With the real 14-day term that's about 26% a year.

**Credit limits and promotion.** Everyone starts at tier 0. With the real settings the
four tiers are 5 / 20 / 50 / 150 USDT, the product's terms for mainnet (bank denom `uusdt`, not
deployed yet; a USDC pool, bank denom `uusdc`, would run on the same terms). Testnet has no USDT, so the real-settings testnet config uses the same numbers in MEC. An on-time
repayment always counts as on time (never late). It adds +25 to the score only if the loan
used at least 50% of its limit, so dust loans can't farm it. For apps reading the `credit`
query: `repaid_on_time` counts exactly those scoring repayments (on time and at least 50% of the
limit), not every on-time repayment. So the demo borrower's field reads less than the
number of loans its run records show repaid on time: several of them used less than half the limit on purpose. It raises the tier by one only if all of these hold:
1. **Utilization:** the loan used at least 50% of the limit at the time
   (`min_utilization_bps`). Dust loans don't count.
2. **Age:** the loan was outstanding at least `min_promotion_age_secs` (7 days). Repaying
   sooner is still on time and still raises the score, but leaves the tier alone.
3. **Cooldown:** the last promotion was at least `promotion_cooldown_secs` ago (7 days).
4. **Nothing overdue:** no other loan of the ME ID is past due and grace.
5. **The score allows it:** the new tier's limit is one the score can use, so tier 2 and up need a
   score of 400. The promotion comes on the repayment that reaches it.
6. **Not frozen:** no defaulted loan of the ME ID is unpaid. (And the tier isn't already the top one.)

Together these stop bust-out farming, where someone climbs every tier in minutes with
quick borrow-and-repay rounds and then defaults on the top limit. Reaching the top tier
takes at least three 7-day loans. Each repayment reports a `promotion` attribute:
`promoted`, `too_young`, `cooldown`, `low_utilization`, `top_tier`, `frozen`, `overdue`, `score` or `none`. The
`credit` query returns `next_promotion_after`. A late repayment costs one tier. A repayment after due and
grace is a default: +1 default, which is permanent, and the tier back to 0, whether or not a keeper
marked it first (`default_booked` on the repayment). Money already in the repayment vault when grace ends still
settles the loan as late, and from then on it can't be taken back out.

**The commitment bonus.** A borrower can show an ME fixed deposit (ME Hub's own savings product) that stays locked
at least one more loan term (14 days). It adds +30 to the score, and the first one also lifts tier 0 to 1, once,
which counts as a promotion for the cooldown. The +30 counts only while the deposit stays locked: when
it unlocks the +30 lapses on its own, and a new locked deposit renews it without another step up. One counts at a
time. Testnet's only fixed-deposit term is 1 day, so on testnet this works on the demo copy only (SECURITY.md Known
limit 14). The first step works after a repaid default too, as one qualifying on-time loan would: a default already
costs the tier, the score and the freeze until it is repaid, and nothing lifts a frozen record (SECURITY.md Known limit 20).

**The score.** A transparent 300-850 number computed only from the ME ID's onchain
record. It starts at 500:
- +25 per on-time repayment that used at least half the limit, up to +300,
- +30 for the commitment bonus, while its ME fixed deposit is locked,
- −30 per late repayment,
- −150 per default, which is permanent,
- −100 while a default is unpaid.

**The score caps the tier.** Tier 2 and up lend only at a score of 400 or more, so a
record with defaults and late payments keeps tier 1's limit whatever tier its history earned,
until on-time repayments lift the score again. (Tier 1 needs 300, the scale's floor.) The tier
the record shows stays the earned one; the limit is the lower of the two.

Any app can read it with `credit` (by ME ID) or `credit_by_address`. While a loan is past due
and grace, `available` reads 0 even before anyone marks the default, so an app that reads it
stops too (the pay-later shop does, unchanged).

**Agents.** A verified human can open capped, revocable credit lines for AI agent
addresses. The agent borrows and receives the funds. The debt sits on the owner's ME ID
and limit, and the line stops working the moment the owner's ME ID is no longer active.

**Repayment vault and keeper.** A borrower can prefund a vault. Anyone, typically a
repayment agent, can trigger `auto_repay` in the window before the due time. Vault money
can only repay the owner's loans or go back to the owner.

**Defaults.** After the due time plus a grace period, anyone can mark a loan defaulted.
First-loss absorbs the unpaid principal first, the ME ID is frozen for every wallet that
holds it, and the score drops. Repaying the debt later recovers the loan and unfreezes
the ME ID. The default stays on the record.

These are the rules of contract 0.4.8. Which version added each one, the finding behind it and the test that proves
it are in [SECURITY.md](SECURITY.md) (§Version 0.3.0 to §Version 0.4.8).

## Who it is for, and whether the numbers work

**The gap.** Onchain lending is overcollateralised because a wallet is disposable: a borrower
who defaults just starts again with a new address. An ME ID is not disposable. ME issues one per
verified person, and Rillo keys credit to it, so a default follows the person to every wallet
they hold. That makes small, uncollateralised loans possible:
- **People** with no onchain history start at a 5 USDT limit and build up to 150 USDT.
- **Their AI agents** get a slice of that credit through an agent line. The agent must accept
  the line, and the debt stays on the person's ME ID.
- **Other ME apps** can read the record. `credit_by_address` returns the score, the limit and the freeze
  with no key: one GET on the LCD, or `query_wasm_smart` from another contract with Rillo's own
  message types (crate `rillo-credit`, feature `library`). The Score screen shows both for the address
  you look up, under "Use this record in your own app". A sample shop does exactly that, live on testnet:
  its own pay-later contract asks Rillo about the buyer before it fronts the money (below, "Live on ME Hub testnet").

**Who lends.** This is the design intent; the demo pool is funded by one test key.
- **First-loss** suits a party that wants these borrowers to succeed and accepts the first
  losses for 3× the fee share: an ME ecosystem or community treasury, or an app whose users borrow.
- **Senior** suits stablecoin holders who want a protected yield.

**The arithmetic, with the real settings.** Anyone can recompute it:
- **Pool yield at full use.** Lenders keep 0.9% of each 14-day loan (1% fee, Rillo keeps a tenth).
  That's about 23% a year on money lent out (0.9% × 365/14).
- **The split, with first-loss at its 10% minimum.** First-loss has a 3× weight, so it takes
  3×10 / (3×10 + 90) = 25% of fees on 10% of the capital. That's about 59% a year for first-loss
  and about 20% for senior, before losses. Half the pool lent out halves both.
- **Losses the pool can carry.** Lenders stay whole while losses per term stay under the 0.9%
  income, about one full default in 110 loans. Senior loses nothing until first-loss is gone.
  That is a thin margin, and it is why limits start at 5 USDT and grow only with qualifying
  on-time repayment. A defaulted ME ID can't borrow again anywhere in Rillo until it repays, and
  money repaid after a default refills senior first.
- **What a bust-out costs, per verified person.** The fastest honest climb to the top limit is three
  qualifying loans of at least 7 days each: 2.5, 10 and 25 USDT (half of each limit), so about three weeks and
  0.375 USDT of fees (a fixed deposit can stand in for the first rung). Then one loan of about 148.5 USDT, the most a
  150 USDT limit covers with its fee, and a default. The prize is capped at that, per ME ID, by the ladder.
  The price is the ME ID itself: ME issues one per verified person, the default is permanent on the record,
  and the ME ID is frozen for every wallet it holds in Rillo and in every app that reads it (`frozen: true`
  and `available: 0` from `credit_by_address`; the sample shop refuses on exactly that). So Rillo's bet is
  that a verified identity is worth more to its holder than about 150 USDT. It fails if verified identities
  can be bought for less, so the ladder's top rung should rise only with evidence that they can't. The pool
  side is the next point: first-loss sized for the largest single loan.
- **Sizing the pool so one default doesn't pause it.** New loans stop when first-loss falls under
  10% of the pool. A loss L leaves first-loss F at (F − L)/(P − L), so absorbing L without a pause
  needs F ≥ 0.1·P + 0.9·L. Example: a 1,000 USDT pool absorbs one tier-0 default (about 5 USDT)
  with 104.5 USDT of first-loss, and ten with 145. The demo pool is far smaller, so one default
  pauses it (DEMO.md).

**The same kind of credit already makes money off chain.** Short, small, unsecured loans that
are repaid in weeks are a proven business, and the best lenders keep losses under 1% of what they lend:
- **Klarna** set aside 0.65% of GMV for credit losses in Q4 2025, on $38.7 billion of GMV and
  $1.082 billion of revenue in the quarter, with 118 million active consumers
  ([Klarna's Q4 2025 results](https://www.businesswire.com/news/home/20260219313357/en/Klarna-Accelerates-U.S.-Growth-and-Delivers-1bn-Revenue-Driven-by-Rapid-Banking-Service-Adoption/)).
- **Affirm** says its recent Pay in 4 vintages have losses below 1% of GMV, on $14.1 billion of GMV in
  its fiscal Q4 2026 ([PYMNTS, Aug 2026](https://www.pymnts.com/bnpl/2026/affirm-makes-smaller-purchases-bnpls-next-growth-test/)).

That is the range Rillo's pool is built for: lenders stay whole while losses stay under the 0.9% they
keep per term. Those lenders get there with a credit bureau, a bank account and their own underwriting,
none of which exists on chain. Rillo puts the ME ID in their place: one record per verified person that
a default can't escape, a ladder that starts at 5 USDT, and a score any app can check. So the first
pools should open where small loans are already repaid at those rates, and the limits should rise only
as Rillo's own record shows the same.

None of this is measured demand: Rillo has only run on testnet with test MEC.

## How Rillo makes money

**One source: a tenth of each loan fee.** When a loan is repaid, its 1% fee is split: 10% goes to
Rillo's protocol balance (`protocol_fee_bps` 1000, `split_fee` in `pool.rs`) and 90% to the lenders.
Anyone can send `ClaimProtocolFees`, and it always pays that balance to the treasury address, never
to the sender (`exec_claim_fees` in `contract.rs`). The treasury is set at instantiate, only the admin
can change it, and the contract refuses itself as the treasury.

**What that comes to.** 0.1% of principal per loan. On the real 14-day term that is about 2.6% a year
of the money lent out on average (0.1% × 365/14): for example, about 2,600 USDT a year while
100,000 USDT is lent out.

**What Rillo doesn't charge.** Reading a record is free: other apps and contracts query it with no key
and no fee. There's no deposit or withdrawal fee for lenders and no token.

**What it costs to run, and what offsets it.** Rillo pays the gas of its own agents (the keeper and the
underwriter) and can sponsor borrowers' gas through fee grants (`AllowedMsgAllowance`, contract calls only,
capped and expiring). ME Hub returns 40% of the fee of a single-message contract call to the contract's
creator (`app/ante/fee_deduct.go:198-262` in me-hub), so every borrow and repay pays some of that back.

**Who sets the rate.** The admin, a 2-of-3 multisig, can change `protocol_fee_bps` through `UpdateConfig`.
The code caps it at 50% of the fee (`validate_config`), so lenders always keep at least half.

None of this has been earned yet: testnet only, with test MEC.

## Settings

| | Real settings (`deploy/instantiate.testnet.json`) | Demo copy (`deploy/instantiate.demo.json`) |
|---|---|---|
| Loan term / grace | 14 days / 7 days | 600 s / 300 s |
| Auto-repay window | 2 days before due | 120 s before due |
| Promotion: minimum loan age / cooldown | 7 days / 7 days | 60 s / 60 s |
| Fee per loan | 1% | 1% |
| Limits by tier | 5 / 20 / 50 / 150 (USDT for mainnet; MEC in this testnet config) | 0.2 / 0.5 / 1 / 2 MEC |

The demo copy is a separate contract with shortened durations, so the whole lifecycle
can be shown on testnet in about 25 minutes. The product's terms are the real settings.

## Repository

- `contracts/rillo-credit/`: the contract.
  - `meid.rs`: ME ID and fixed-deposit queries.
  - `pool.rs`: senior and first-loss accounting.
  - `score.rs`: the score and limits.
  - `contract.rs`: messages and rules.
  - `tests.rs`: the harness: a mock ME Hub that answers the Stargate queries the way the
    chain does, a simulated bank, and every invariant checked after every message.
  - `tests_attacks.rs`, `tests_audit.rs`, `tests_audit2.rs`, `tests_audit3.rs`: one test per attack and per
    finding of the hostile reviews by separate AI agents (not a third-party audit; SECURITY.md). `tests_lifecycle.rs`: full lifecycles.
    `tests_props.rs`: random action sequences (proptest). `tests_accept.rs`: agent lines need the agent's acceptance.
    `tests_link.rs`: linked wallets (0.4.0, 0.4.1). `tests_overdue.rs`, `tests_score_tier.rs`, `tests_after_grace.rs`,
    `tests_commitment.rs`: the rules of 0.4.2 to 0.4.6. `tests_multisig.rs`: the real cw3 multisig admin in cw-multi-test.
- [SECURITY.md](SECURITY.md): every finding, its proof test, its fix, and the known limits.
  The contract is unaudited by any third party.
- `contracts/rillo-paylater/`: a sample shop's pay-later contract that decides with a Rillo record
  (one `credit_by_address` query, Rillo's own message types). Its 15 tests run it next to the real Rillo
  contract in cw-multi-test. SECURITY.md has its rules and limits.
- `deploy/`: upload and instantiate on testnet (`deploy.mjs <config.json>`), the two configs, upgrades through the
  multisig (`migrate.mjs`) and the keyless check of every record against the chain (`verify-runs.mjs`, `npm run judge`).
  See [DEPLOY.md](DEPLOY.md).
- `demo/run.mjs`: runs the full lifecycle against the demo copy and prints every tx with
  an explorer link. See [DEMO.md](DEMO.md). The other scripts in `demo/` each make one record in `demo/runs/`, and each
  record says what made it (a script, `deploy/migrate.mjs`, or the web app with Meta Earth Wallet). `demo/link.mjs` runs the linked-wallet record, with the
  EVM wallet signing through `deploy/ethsign.mjs` (eth_secp256k1 for Cosmos txs, tested against a me-hub vector).
- `agents/`: the underwriting agent, the keeper and the MCP server that gives an AI agent
  its Rillo line as tools. Only the underwriter uses a model, and only to word its
  onchain reason; rules decide. See [agents/README.md](agents/README.md).

## Build and test

```sh
cargo test --locked
docker run --rm -v "$(pwd)":/code \
  --mount type=volume,source=registry_cache,target=/usr/local/cargo/registry \
  cosmwasm/optimizer:0.16.1
```

ME Hub runs wasmd v0.43 and wasmvm v1.4.1, so the contract stays on cosmwasm-std 1.5 and
builds with optimizer 0.16.1 (Rust 1.81). CI checks the wasm with `cosmwasm-check 1.4.1`.

The agents (Node 22) test without a network or key:

```sh
cd agents && npm ci && npm test
```

## Live on ME Hub testnet

Two copies run on `mechain_400-1`. The demo copy has shortened terms (minutes, DEMO.md) so a whole lifecycle fits in
a recording; almost every record below ran on it. The real-terms copy runs `deploy/instantiate.testnet.json` as is:
14-day term, 7-day grace, 5 / 20 / 50 / 150 MEC.

| What | Address / code | |
|---|---|---|
| Rillo contract 0.4.8, demo copy | `me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu` (code 198; every earlier code is in DEPLOY.md's checksum table) | [explorer](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub) |
| Rillo contract 0.4.8, real-terms copy | `me10wy9fm5n283kn87q2dyg7vv9yl6rn57zw0hz3z80q64l2wyssm3srgtqfd` (code 198; its admin is a 2-of-3 multisig of its own, `me1llgd3pcfeu0d5720fdmzh80w35nhqtkp7ned5z3207tpyy2v5masvz0dee`, same signers) | [explorer](https://www.explorer-testnet.me/en-US/accountDetails/me10wy9fm5n283kn87q2dyg7vv9yl6rn57zw0hz3z80q64l2wyssm3srgtqfd?netType=hub) |
| Sample shop: pay-later contract that reads Rillo (`contracts/rillo-paylater`) | `me1q8afd22a4xc8cquen7zlzpuy8tqw0h63d0r38j45w5q5yl5wd09s3gtnmp` (code 112, no wasm admin) | [explorer](https://www.explorer-testnet.me/en-US/accountDetails/me1q8afd22a4xc8cquen7zlzpuy8tqw0h63d0r38j45w5q5yl5wd09s3gtnmp?netType=hub) |
| Admin: 2-of-3 multisig, cw3-fixed-multisig v1.1.2 | `me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt` (code 109) | [explorer](https://www.explorer-testnet.me/en-US/accountDetails/me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt?netType=hub) |

- **The product's own terms:** [`demo/runs/me10wy9f….terms.md`](demo/runs/me10wy9fm5n283kn87q2dyg7vv9yl6rn57zw0hz3z80q64l2wyssm3srgtqfd.terms.md).
  The real-terms copy's deploy and hand-over to its multisig, then a lender funds both layers and an advanced ME ID
  borrows 0.5 MEC at tier 0 (5 MEC limit) on the 14-day term, due 2027-01-01. Repaid early, it counts as on time and
  brings no step up: it used a tenth of the limit (`promotion: low_utilization`).
- **Run records:** [`demo/runs/me170zs9uj….md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.md). That's the full lifecycle, 25 of 26
  steps with tx hashes. Step 24 needs a second wallet that ME's Did query resolves to the same ME ID, which only ME
  can make; the linked-wallet record below shows a second wallet on the same record instead.
- **Wallet records:** [`demo/runs/wallet-e2e.md`](demo/runs/wallet-e2e.md) has three loans borrowed and repaid (six transactions)
  signed in the web app with ME's own Meta Earth Wallet.
- **ME fixed deposit, on chain:** [`demo/runs/me170zs9uj….commitment.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.commitment.md).
  The borrower locks MEC in an ME Hub fixed deposit, and Rillo refuses someone else's deposit.
  Then Rillo reads the borrower's own deposit through ME's Stargate query and adds the commitment
  bonus.
- **The agents on their own:** [`demo/runs/me170zs9uj….agents.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.agents.md).
  After the run, the underwriter was started by hand and cleared the cap it had set, writing its reason on
  chain. Since 2026-12-11 `agents.yml` runs them from GitHub Actions. Its first run ([48847943538](https://github.com/UEddy/Rillo/actions/runs/48847943538)) found no loan for
  the keeper and had the underwriter clear the 0.5 MEC cap the AI run's late history had set (tx `FC441B1C…`). The model's reason
  for it put 0.5 MEC in the wrong place; the Run page shows the correction beside it, and the reason checker now refuses a
  figure in the wrong role (agents/README.md). The first run GitHub's scheduler started on its own ([48872748531](https://github.com/UEddy/Rillo/actions/runs/48872748531),
  20:49) had the underwriter lower the second borrower's cap to 0.1 MEC while its loan was past due; the keeper found
  nothing to mark yet (grace hadn't run out).
- **A bigger pool, tier 2, gas paid by Rillo:** [`demo/runs/me170zs9uj….growth.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.growth.md).
  A lender adds 0.85 MEC (first-loss first). Rillo's sponsor key (the deployer key, in this demo) grants the borrower gas through x/feegrant
  (contract calls only, 0.01 MEC cap, 7 days). The borrower borrows half the 0.5 MEC limit and repays on time
  with `fee.granter` set, so the loan cost them the 1% fee and nothing else. That repayment promoted them to
  tier 2 (1 MEC limit, score 425 at the time; the later runs moved this record, SECURITY.md Known limit 18).
- **Another app on the same record:** [`demo/runs/me170zs9uj….paylater.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.paylater.md).
  A sample shop's pay-later contract (its own code, code 112) fronts a seller from its float and lets the buyer pay
  later. Before each order it makes one `credit_by_address` query: no ME ID, an unpaid Rillo default or a tier under 1
  means no, and an order is at most half the credit Rillo has free. On chain: the tier-2 buyer was offered up to
  0.1 MEC (the shop's cap), was refused 0.11 MEC, checked out 0.03 MEC (the seller was paid at once), was refused a
  second order while the first was open and again once it was overdue, then paid it back. An address with no ME ID
  was refused. The buyer's Rillo record was the same before and after: the shop only reads it. The Score screen asks
  the shop, live, what it would front the address you look up.
- **One person, two wallets, one record:** [`demo/runs/me170zs9uj….link.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.link.md).
  The borrower binds the EVM address of their own key as ME sub-account. Before it links, Rillo refuses it a
  loan (ME's Did query doesn't know it); a wallet ME doesn't list is refused the link. Then the EVM wallet, signing
  as eth_secp256k1, links itself, borrows 0.05 MEC on the ME ID's record, checks out at the pay-later shop (code 112,
  unchanged since before 0.4.0), pays and repays. While its order was open, the main wallet was refused a second one:
  same ME ID, same one open order.
- **Ten upgrades through the multisig,** 0.3.0 to 0.4.8, same address and state: `demo/runs/*.migrate*.md`, from
  [`….migrate.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.migrate.md) (0.3.1) to
  [`….migrate-0.4.8.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.migrate-0.4.8.md) (0.4.8). Each time
  the deployer only uploaded the code and two of the three signers moved the live copy. What each version changed, and
  why, is in SECURITY.md (§Version 0.3.1 to §Version 0.4.8).
- **A loan past grace, a second person:** [`….overdue.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.overdue.md). A new testnet ME ID from
  ME's faucet page reaches tier 1, then lets a small loan run past due and grace. Before anyone marks it, the credit
  query shows nothing available, Rillo refuses a borrow (`PastGrace`), the pay-later shop refuses a checkout with no
  change to the shop, and an on-time repayment of another loan earns no tier (`promotion: overdue`).
- **After grace, on 0.4.4:** [`….aftergrace.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.aftergrace.md). The first borrower (tier 2,
  score 300) repays a qualifying loan on time and the tier stays put (`promotion: score`). The second borrower's small
  loan runs past due and grace: a vault top-up is refused, and the repayment books a default (`default_booked: true`).
- **Vault money past grace, on 0.4.5:** [`….vault.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.vault.md). The second borrower fills its
  vault just before grace ends. Afterwards a withdrawal and an AutoRepay are refused, and the keeper's MarkDefault
  spends the vault first: it covers the loan, so the loan closes late and no default is booked.
- **A commitment while its deposit is locked, on 0.4.6:** [`….renew.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.renew.md). The second
  borrower commits for the first time (tier 0 to 1, +30), and a second commitment while that deposit is locked is
  refused. The first borrower's commitment from 0.3.1 lapsed at the upgrade; a new locked deposit renews the +30 and
  leaves the tier alone. Both deposits run one day; then the +30 lapses with no transaction.
- **A clean record climbs to the top tier, on 0.4.7:** [`….climb.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.climb.md). A third person's
  new advanced ME ID takes three loans, each using 60% of its limit, and repays each on time: tier 0 to 3, limit
  0.2 to 2 MEC, score 500 to 575, no defaults.
- **A live agent line:** [`….agentline.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.agentline.md). On 0.4.1 the
  borrower's main account is refused an agent line to its own unlinked EVM wallet; then it offers the demo agent a
  0.1 MEC line, the agent accepts with its own key, and the line stays open, so anyone can read it with the keyless
  MCP server (`--watch`, agents/README.md).
- **A default on one wallet freezes the whole ME ID:** [`….freeze.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.freeze.md).
  The linked EVM wallet borrows 0.05 MEC and doesn't repay. After due and grace, the keeper agent marks it defaulted
  and the first-loss layer takes the loss. Then the main wallet, which never missed a payment, and the person's AI
  agent are both refused on chain: "credit is frozen for this ME ID". The EVM wallet repays, the pool gets its money
  back, and the freeze lifts. Two loans of half the limit, repaid on time, take the record back from tier 0 to tier 2. The
  default stays on the record: the score went from 365 to 300.
- **An AI model runs the agent's line:** [`….ai.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.ai.md).
  A Gemini model (free tier), given only the MCP server's tools and a task, chose every call itself. It borrowed twice and
  repaid. The underwriting agent then lowered the owner's credit cap (1 to 0.75 MEC on the ME ID; the agent's own 0.1 MEC line
  wasn't changed), with a reason the model worded and the validator
  passed, and cleared it one quiet term later. In one session the repayment came late: ME's testnet gateway answered
  403 and the agents' LCD client gave up, and the late repayment cost the borrower two tiers, as it would anyone. The
  client now retries the gateway (`agents/lib/lcd.mjs`). The record keeps that session.
- **An AI model decides what to borrow for:** [`….ai-open.md`](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.ai-open.md).
  Given a shopping list with prices and priorities, and no amounts, the model checked its line, bought the two most urgent
  items, skipped what no longer fit, and repaid both on time. Between the tasks the underwriting agent lowered the owner's
  cap from 1 to 0.5 MEC: 3 of the ME ID's last 5 repaid loans were late.
- **Try it with no wallet:** the Borrow and Lend screens have "Look without a wallet". It opens the run's borrower
  or lender read-only, and each action is simulated on chain as that address, with nothing signed. The Score screen
  reads the record both by address and by ME ID alone, to show it lives under the ME ID. The Pool screen has a
  calculator for the real terms. The Run screen lists every
  transaction (157 in fourteen sections on 2026-12-18; the agents' section grows when an agent acts) (on a phone it opens on their index), and a mistyped address is caught by its bech32 checksum before the chain is asked.
- **Check everything, no keys:** `cd deploy && npm ci && npm run judge` re-reads every transaction in the run records and
  every explorer link in the docs (outcome, height, which contract it called and with which kind of key), the code hashes in DEPLOY.md and both admins (CI runs it on every push, `onchain.yml`).
- **Check the admins only:** `node deploy/deploy.mjs --verify me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu deploy/admin.demo.json`
  (the demo copy) or `node deploy/deploy.mjs --verify me10wy9fm5n283kn87q2dyg7vv9yl6rn57zw0hz3z80q64l2wyssm3srgtqfd deploy/admin.testnet.json` (the real-terms copy).
  It reads both admin powers back and checks the code hashes against the pinned builds.

## Status

**Network.** Everything live today is on ME Hub testnet and lends test MEC, which has no value. The mainnet plan is
pools in USDT and USDC: both are bank denoms ME Hub's bridge registers with 6 decimals (`uusdt`, `uusdc`; me-hub
`x/gravity/keeper/genesis.go`). A Rillo pool lends one denom, so each currency is its own pool.

Not audited by a third party. The real settings run on testnet (the real-terms copy); any mainnet deployment would
use tiny limits and a small pool.

**Judges:** [JUDGES.md](JUDGES.md) is a ten-minute tour by criterion, and `cd deploy && npm ci && npm run judge`
re-checks every recorded transaction, code hash and admin against the chain, with no key.
