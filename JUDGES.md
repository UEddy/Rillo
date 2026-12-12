# Rillo in ten minutes

A tour for HARBOR judges, one stop per judging criterion. Every claim points at a screen, a file or a
command you can run. Nothing here needs a wallet, an ME ID or a key.

**One line.** Credit that belongs to a verified person's ME ID, not to a wallet: repay on time and the
limit grows, default and every wallet of that ME ID is frozen. The person can pass part of the
credit to an AI agent, and any ME app can read the record.

## Minute 0 to 2: see it working

1. Open the experience link, https://tryrillo.vercel.app/ (Vercel; the same build is on GitHub Pages at https://ueddy.github.io/Rillo/, deployed from `main`), or run the app
   locally: `cd app && npm ci && npm run dev`.
   It reads ME Hub testnet straight from your browser; there is no backend.
2. **Run** (`?v=run`) lists every transaction (145 in thirteen sections on 2026-12-12; the agents' section grows when an agent acts), rebuilt live from the chain by their memos,
   refused ones included (the lifecycle is open; tap any other section to open it): deploy and hand-over, the 25-step lifecycle with a late payment and a default,
   three loans signed in ME's own Meta Earth Wallet (six transactions), eight multisig upgrades, an ME fixed deposit, a
   fee-granted loan, a pay-later shop, a linked EVM wallet, a second ME ID whose loan runs past grace, a repayment after
   grace booked as a default, vault money kept in place past grace, a commitment renewed, and the agents. The demo
   agent's 0.1 MEC line is still open.
3. **Score** for the demo borrower (`?v=score&a=me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6`) shows its
   record read two ways (by address and by ME ID alone), the conditions for its next step up, and what a separate
   shop contract would sell it on credit right now. Try its EVM wallet,
   `me1ca92l7k03cmqnw4u00ksq2hl2zgc828pgywwph`: ME's own Did query says "DID not found" for it, yet it has
   the same record, because it linked itself as the ME ID's sub-account.
4. **Borrow** and **Lend** have "Look without a wallet": each action is simulated on chain as the demo
   address, and nothing is signed.

## Minute 2 to 4: check it yourself (Technical, 30)

```bash
cd deploy && npm ci && npm run judge
```

This needs no key. It checks, against testnet: both admin powers are the 2-of-3 multisig; every code id
in DEPLOY.md's checksum table has that table's sha256 on chain (codes 109 to 114, 120 and 129 to 132); the shop runs code 112
with no admin; and every recorded transaction exists with its recorded outcome (the ones in the `demo/runs/*.json`
records also at their recorded height; the Markdown records hold links only). A step recorded as refused must have failed on chain.
Each recorded step must also send the message its name says (a "borrow" step sends `borrow`), and every
figure its result states must be on that transaction: "0.05 MEC" as 5000000, the loan, order and proposal ids,
the promotion, tier and score as the contract's own event attributes, "late" or "on time" as the repay's
`on_time`, which layer took a loss as `first_loss_absorbed` / `senior_absorbed`, and a record's after-snapshot
(and `record_after`'s tier) as its last repay reported. A "refused: …" reason must be the chain's own words
(`raw_log`), and "gas paid by the sponsor" needs an x/feegrant granter on the tx. Each Markdown record must link
exactly the steps of its JSON twin; each "Signed by" role (keeper, main, sub, agent, …) must be the address that
signed, with the key type it names; each address in a record's header (agent, keeper, gas sponsor, borrower, shop, …)
must be the record's own for that role, and an ME ID written beside one must be ME's answer for that address; a step
title or any other line, prose and transcripts included, that calls a loan the record repaid late or on time must agree
with that repay's `on_time`; "before/after: tier, (limit,) score, defaults(, MEC available)" lines must match the
JSON's reading, the limit also as the ladder gives it for that tier and score; a "- ME ID …: … at the start; … at the
end" line (records with two borrowers) must match that ME ID's readings figure by figure (tier, score, limit, defaults,
late, frozen, next tier limit), and each ME ID's end reading must match the last transaction that reported its tier and
score; "default booked" must appear exactly where the tx says `default_booked`; a tier, score or promotion stated for a
successful tx that reports none fails; a "tier N, score M" in a step title must be the tx's own or a reading the record
holds; a step's title is read too: an MEC amount in it must be on the tx, "half the 0.5 MEC limit" means the tx carries
half of a limit the ladder has, "(limit X MEC)" must be a limit the named tier can have, "for 7 days" on a fee grant
must be the grant's expiry, and a MarkDefault the vault covered (`instead_of: default`) must be called closed, not a
default (nor the reverse); the "code N (x.y.z)" in a record's header must be the code Rillo ran at its last step (the
contract's on-chain code history) and that code's version in DEPLOY.md; a stated allowance balance must equal the
grant less the sponsored fees; and for commitments (0.4.6), "fixed deposit N" must be the deposit the tx made or proved,
"renewal: true/false" the contract's `renewal`, "counts until …" its `locked_until`, "locked until …" the deposit's end
time in ME's own event, and a reading line's "(commitment +N)" the JSON reading's commitment bonus.
What it doesn't check is prose outside those shapes: a balance a transcript says is owed, a count such as "3 of the
last 5", a config value quoted in a sentence, the wording of a reason. For those the JSON records and the chain are
the source; the Run screen shows the chain's own values. Across all transactions: every contract call goes to this Rillo, the shop or the
admin multisig; every step that records its key type (secp256k1 or eth_secp256k1) was signed with that kind of key; and the EVM
wallet's steps were signed by the very address ME lists as the borrower's `sub_account`. CI (`.github/workflows/onchain.yml`)
runs the same check on every push (every run so far came from a push; it also asks GitHub for a daily run, which
GitHub's scheduler had not started once by 2026-12-12), and `contract.yml` rebuilds the wasm and fails unless it equals the hash
deployed as code 132.

| What | Where |
|---|---|
| Contract (CosmWasm, cosmwasm-std 1.5 for the chain's wasmvm 1.4.1) | `contracts/rillo-credit/src/` |
| 190 Rust tests: a mock ME Hub answering the exact Stargate queries, a simulated bank, every invariant after every message, random action sequences (proptest), the real cw3 multisig in cw-multi-test | `cargo test --locked` |
| The built wasm run in the chain's own VM (cosmwasm-vm 1.4.1) | `tools/vm-smoke`, in CI |
| Every security finding with the test that failed first, and every accepted limit | [SECURITY.md](SECURITY.md) |
| Migrations through the multisig, same address and state: 0.3.0 to 0.3.1 (ME changed a query), 0.3.1 to 0.4.0 (linked wallets), 0.4.0 to 0.4.1 (closed a gap an independent review found), 0.4.1 to 0.4.2 (no borrowing past grace, marked or not), 0.4.2 to 0.4.3 (the score caps the tier; past grace shows to readers and blocks promotion), 0.4.3 to 0.4.4 (a promotion needs the score; a repayment after grace is a default), 0.4.4 to 0.4.5 (vault money stays put once grace is over), 0.4.5 to 0.4.6 (a commitment counts only while its deposit is locked) | `demo/runs/*.migrate*.md` |

Three hostile reviews were done by separate AI agents, and later independent AI judge rounds found the issues 0.4.1 to
0.4.6 fixed (SECURITY.md names each). There has been no third-party audit.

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

Every ME behaviour cites the me-hub file it was read from (CLAUDE.md, "Verified facts").

## Minute 6 to 8: does anyone need it (Product value, 20)

- **The gap.** DeFi lending is overcollateralised because wallets are disposable. ME IDs are not, so
  small, uncollateralised, growing limits become possible: 5 / 20 / 50 / 150 USDT on the real terms.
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

- **Mainnet.** No public mainnet endpoint is published (CLAUDE.md open question 4). The real terms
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
- **The demo has two borrowers.** Testnet ME IDs are issued by ME's faucet page one at a time, by hand, so the
  runs use two ME IDs (the second from `.overdue.md` on), not a crowd.
