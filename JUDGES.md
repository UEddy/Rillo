# Rillo in ten minutes

A tour for HARBOR judges, one stop per judging criterion. Nothing here needs a wallet, an ME ID or a key.

**One line.** Credit that belongs to a verified person's ME ID, not to a wallet: repay on time and the
limit grows; default and every wallet of that ME ID is frozen. The person can pass part of the credit to an
AI agent, and any ME app can read the record.

## The first two minutes

1. **Open https://tryrillo.vercel.app/** (mirror: https://ueddy.github.io/Rillo/). It reads ME Hub testnet
   from your browser. There is no backend and no signup.
2. **A clean climb.** [`?v=score&a=me1gsajfkrm52esqky8n38rf5le5kj8puzsaklt73`](https://tryrillo.vercel.app/?v=score&a=me1gsajfkrm52esqky8n38rf5le5kj8puzsaklt73):
   a new ME ID that went from tier 0 to the top tier with three on-time loans
   ([record](demo/runs/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu.climb.md)).
3. **Every transaction.** [`?v=run`](https://tryrillo.vercel.app/?v=run) rebuilds the whole demo from the
   chain: the lifecycle, a late payment, a default, ten upgrades through the multisig, ME's own wallet, a
   pay-later shop and an AI agent.
4. **A comeback.** [The first demo borrower](https://tryrillo.vercel.app/?v=score&a=me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6)
   defaulted on purpose, was frozen, repaid and is climbing back: its page says "Rebuilding after a default".
5. **Check it all, no keys:** `cd deploy && npm ci && npm run judge`.

**Why two counts.** The Run page counts the demo copy's own contract transactions, live, so it grows whenever an
agent acts. `npm run judge` counts every transaction the records and docs link to, which also takes in code uploads,
gas money, the multisigs, the shop and the real-terms copy. The two numbers differ by design.

The demo copy runs shortened terms (0.2 to 2 MEC, 10-minute loans) so a whole cycle fits in minutes. The
product's terms are 5 to 150 USDT over 14 days; a second copy runs them on testnet in MEC, with a 14-day loan on it
([record](demo/runs/me10wy9fm5n283kn87q2dyg7vv9yl6rn57zw0hz3z80q64l2wyssm3srgtqfd.terms.md)).

## Minute 2 to 4: check it yourself (Technical, 30)

```bash
cd deploy && npm ci && npm run judge
```

It needs no key. Against testnet, it checks:

- **Admins.** Both admin powers of each copy (demo and real terms) are a 2-of-3 multisig, with three voters of
  weight 1; the real-terms copy runs `deploy/instantiate.testnet.json`'s terms.
- **Code.** Every code id in DEPLOY.md's checksum table has that table's sha256 on chain (codes 109 to 114,
  120, 129 to 132, 187 and 198). The shop runs code 112 with no admin.
- **Transactions.** Every recorded transaction exists, at its recorded height, with its recorded outcome.
  A step recorded as refused failed on chain, with the chain's own words.
- **Claims.** Every figure a record states is on its transaction: amounts, loan ids, tiers, scores, promotions,
  on time or late, which layer took a loss, signers and their key types.
- **CI.** `.github/workflows/onchain.yml` runs the same check on every push. `contract.yml` rebuilds the wasm
  and fails unless it equals the hash deployed as code 198.

<details>
<summary>Everything the check compares, rule by rule</summary>

- Each recorded step sends the message its name says (a "borrow" step sends `borrow`).
- Each figure its result states is on that transaction: "0.05 MEC" as 5000000; the loan, order and proposal
  ids; the promotion, tier and score as the contract's own event attributes; "late" or "on time" as the repay's
  `on_time`; which layer took a loss as `first_loss_absorbed` / `senior_absorbed`.
- A "refused: …" reason is the chain's own words (`raw_log`). "Gas paid by the sponsor" needs an x/feegrant
  granter on the tx.
- Each Markdown record links exactly the steps of its JSON twin. Each "Signed by" role is the address that
  signed, with the key type it names. Each address in a header is the record's own for that role, and an
  ME ID beside it is ME's answer for that address.
- Any line that calls a loan late or on time agrees with that repay's `on_time`.
- "Before/after: tier, limit, score, defaults, MEC available" lines match the JSON's readings, and the limit
  matches the ladder for that tier and score. Per-ME-ID lines in two-borrower records match figure by figure.
- "Default booked" appears exactly where the tx says `default_booked`. A MarkDefault the vault covered
  (`instead_of: default`) must be called closed, not a default.
- A step title's MEC amounts are on the tx; "(limit X MEC)" is a limit the named tier can have; "for 7 days"
  on a fee grant is the grant's expiry.
- A record's "code N (x.y.z)" is the code Rillo ran at its last step and that code's version in DEPLOY.md.
- Commitments: "fixed deposit N", "renewal", "counts until" and "locked until" match the tx and ME's event.
- Across all transactions: every contract call goes to one of the two Rillo copies, the shop or a Rillo multisig, and the EVM
  wallet's steps were signed by the very address ME lists as the borrower's `sub_account`.

It doesn't check prose outside those shapes, such as a count in a sentence or the wording of a reason. For
those, the JSON records and the chain are the source.
</details>

| What | Where |
|---|---|
| Contract (CosmWasm, cosmwasm-std 1.5 for the chain's wasmvm 1.4.1) | `contracts/rillo-credit/src/` |
| 192 Rust tests: a mock ME Hub answering the exact Stargate queries, a simulated bank, every invariant after every message, random action sequences (proptest), the real cw3 multisig in cw-multi-test | `cargo test --locked` |
| The built wasm run in the chain's own VM (cosmwasm-vm 1.4.1) | `tools/vm-smoke`, in CI |
| Every security finding with the test that failed first, and every accepted limit | [SECURITY.md](SECURITY.md) |
| Ten migrations through the multisig, same address and state, from 0.3.0 to 0.4.8 (each listed in SECURITY.md) | `demo/runs/*.migrate*.md` |

Three hostile reviews were done by separate AI agents, and later internal reviews found the issues 0.4.1 to
0.4.8 fixed (SECURITY.md names each). There has been no third-party audit.

## Minute 4 to 6: why it needs ME (ME application, 25)

Rillo can only exist on ME, because the thing it lends against is the ME ID.

- **The contract asks ME itself.** It makes ME's Stargate query `/metaearth.did.Query/Did` on every
  borrow, not a backend: the ME ID must be active, at KYC level 2, and bound to this very address (an
  address ME has re-bound away from doesn't count; SECURITY.md A7). Credit is keyed by the ME ID, so a
  new wallet starts nowhere.
- **ME fixed deposits as commitment.** It reads `/metaearth.wstaking.Query/FixedDepositForSctPrompt`
  (falling back to `FixedDeposit` for mainnet's version), checks that the deposit is the sender's own
  (ME's query ignores the address), and that it stays locked one more loan term.
  This found a real chain change: testnet's med v2.0.20 swapped the query, and 0.3.1 handles both.
  It is not a lien: Rillo can't hold ME's deposit. So since 0.4.6 the +30 counts only while the deposit is locked
  and lapses on its own when it unlocks; a new locked deposit renews it. Only the first commitment lifts tier 0 to 1,
  once (`demo/runs/<contract>.renew.md`).
- **ME sub-accounts (0.4.0).** An ME ID's EVM wallet (x/kyc `MsgCreateSubAccount`) can link itself.
  Rillo asks ME on every use whether the main account still lists it. On chain, it was signed as
  eth_secp256k1 (`demo/runs/*.link.md`). 0.4.1 refuses an owner's own sub-account as its "agent",
  linked or not (`demo/runs/*.agentline.md`). A second plain key the owner makes is still accepted: nothing on ME Hub ties it to the person (SECURITY.md Known limit 15).
- **Gas paid for the user.** Rillo's sponsor key (on testnet, the deployer) paid a borrower's gas
  through the standard Cosmos x/feegrant module that ME Hub runs, limited to contract calls
  (`demo/runs/*.growth.md`). ME Hub also pays 40% of a single contract call's fee to the contract's creator
  (me-hub `app/ante/fee_deduct.go`).
- **ME's own wallet and app.** Three loans were borrowed and repaid in Meta Earth Wallet, six signed
  transactions (`demo/runs/wallet-e2e.md`), and
  the ME Pass mini-app build is in `app/MINIAPP.md`.
- **Why not the Region query.** A contract can make exactly three ME queries (me-hub
  `app/keepers/wasm_me_query.go`). Region describes ME's staking regions and says nothing about whether
  a person repays. Pricing credit by region would make terms depend on where someone lives, so Rillo
  prices only on the record.

Every ME behaviour above cites the me-hub file it was read from.

## Minute 6 to 8: does anyone need it (Product value, 20)

- **The gap.** DeFi lending is overcollateralised because wallets are disposable. ME IDs are not, so
  small, uncollateralised, growing limits become possible: 5 / 20 / 50 / 150 USDT on the real terms.
- **The business already exists off chain.** Klarna set aside 0.65% of GMV for credit losses in Q4 2025, and
  Affirm's recent Pay in 4 vintages lose under 1% of GMV. Rillo's pool keeps 0.9% per term, and the ME ID does
  the job their credit bureaus do (README, "The same kind of credit already makes money off chain").
- **It is what Track 1 asks for:** "Credit Assessment and On-Chain Credit Applications".
- **The numbers work, and the README shows them** ("Who it is for"): about 23% a year to lenders at
  full use, with the first-loss / senior split and how many defaults the pool can carry. The Pool
  screen's calculator recomputes them, and the app tests them against the README.
- **Other apps can build on the record.** `contracts/rillo-paylater` is a separate shop contract that
  asks Rillo before it fronts money. It is live as code 112 and was deployed before 0.4.0, yet it
  served the linked wallet unchanged.
- **Anti-abuse is built in.** The promotion rules (README, "Credit limits and promotion") stop someone climbing tiers with quick dust loans
  and then defaulting at the top. A default freezes every wallet of the ME ID, and its AI agent, live on chain
  (`demo/runs/*.freeze.md`); repaying lifts the freeze, and the record has to climb back.

## Minute 8 to 9: what is new (Innovation, 15)

- Credit keyed by identity, not by address, and enforced inside the contract by the chain's own
  identity query rather than an off-chain oracle or attestor.
- **Agent credit with consent on both sides.** A person offers an AI agent a capped, revocable line,
  and it goes live only when the agent's key accepts it. The debt stays on the person's ME ID. The MCP
  server (`agents/mcp`) gives the agent its line as tools and refuses over-limit borrows before they
  reach the chain. Try it with no key: `agents/README.md`, "Look at a live line with no key"; it reports the demo
  agent's open line (0.1 MEC available).
- **One person, many wallets, one record.** ME sub-accounts are honoured without trusting stored state.
- An underwriting agent whose rules decide and whose model only words the reason; a validator rejects
  any number that wasn't in its input. Two such reasons are on chain, and an AI model ran the agent's line through
  the MCP server: `demo/runs/*.ai.md` (including a repayment that came late, and what it cost) and `*.ai-open.md`
  (a shopping list and no amounts: the model chose what fit and skipped the rest).

## Minute 9 to 10: how it feels (UX, 10)

- The landing page tells the story (before, the ME ID arrives, after) and states the real terms; the
  demo's shortened terms get one line there, and their details are on the Run page and in the FAQ.
- Real URLs for every screen, plain-language refusals ("this address has no ME ID"), live updates
  every 30 s, and a bech32 check before a mistyped address reaches the chain.
- No axe violations (WCAG 2.2 AA and best practice) on any screen, light and dark, at 360 and 1280 px,
  and no sideways scroll on a phone (`app/scripts/a11y.mjs`).

## What isn't done

- **Mainnet.** No public mainnet endpoint is published: me-docs' mainnet node guide lists only `localhost` and placeholder seed nodes. The real terms
  are set for mainnet's `uusdt`.
- **ME Pass.** The mini-app is built and tested; it is waiting for ME's review and a phone test.
- **Scheduled agents.** `agents.yml` is on since 2026-12-11; its first run (https://github.com/UEddy/Rillo/actions/runs/48847943538) was started from the Actions page, and the
  first one GitHub's scheduler started on its own (https://github.com/UEddy/Rillo/actions/runs/48872748531, 2026-12-11 20:49) lowered a cap on a loan past due
  (`.agents.md`).
  GitHub starts scheduled workflows when it can: from Dec 2 to Dec 11 it started the then-hourly schedule 19 times
  (all skipped while it was off), and after the 20:49 run it started none of the hourly ones for over ten hours. The
  schedule asks for every 15 minutes since the merge to main (2026-12-12 07:29 UTC), and by 10:45 UTC GitHub had
  started none of those slots; so every push to main now runs a sweep as well (`agents.yml`). Still, treat
  it as a sweep that can be hours late, not a timer. Anyone can send MarkDefault, and the contract doesn't wait for
  it: past grace the ME ID can't borrow, promote, add to or take from its vault, and its record shows nothing
  available (SECURITY.md Known limit 19).
- **The demo has three borrowers.** Testnet ME IDs are issued by ME's faucet page one at a time, by hand, so the
  runs use three ME IDs (the second from `.overdue.md` on, the third only in `.climb.md`), not a crowd.
