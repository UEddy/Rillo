# Rillo's agents

Three programs work on the Rillo contract. Only one of them uses AI, and even that one
uses it for words, never for decisions.

| Agent | What it does | AI? |
|---|---|---|
| **Underwriter** (`underwriter/`) | Reads every borrower's record and loans, and lowers a cap when hard rules say so | **Partly.** Fixed rules decide. A language model, if one is configured, only writes the one-line reason, and a validator checks it |
| **Keeper** (`keeper/`) | Repays loans from their owners' vaults in the auto-repay window, and marks loans past their grace period as defaulted | **No.** Fixed rules that mirror the contract's own conditions |
| **MCP server** (`mcp/`) | Gives any AI agent its Rillo credit line as five tools | **No.** It is the bridge an AI uses; the AI is whatever client calls it (Claude, for example) |

All three run on ME testnet (`mechain_400-1`) only. They refuse any other chain at
startup.

## Set up

On your computer (Node 22 or newer), from the repository root:

```bash
cd agents
npm ci
npm test
```

`npm test` runs every rule, the reason validator, redaction, and a full simulated run of
all three agents against a mock LCD. No network or key is needed.

## Keys

Each agent has its own key, and each holds testnet MEC only (for fees, plus the agent's
own repayments). Never reuse a wallet you use for anything else, and never an ME Pass
phrase.

| Agent | Interactive (a terminal) | Unattended (Actions, an MCP client) | Startup check |
|---|---|---|---|
| Underwriter | hidden prompt | `RILLO_UNDERWRITER_MNEMONIC` | must equal the contract's `underwriter` and must not also be its admin, or it refuses to run |
| Keeper | hidden prompt | `RILLO_KEEPER_MNEMONIC` | must not be the contract's underwriter or admin |
| MCP server | none: stdin carries the protocol | `RILLO_AGENT_MNEMONIC` | must not be the line's owner, nor hold the owner's ME ID |

The rules (`lib/keys.mjs`, `lib/redact.mjs`):
- **Where keys come from.** Never from argv or from a file in the repository.
- **Generic variables refused.** If `MNEMONIC`, `SEED`, `SEED_PHRASE` or `PRIVATE_KEY` is
  set, the agent stops.
- **Read once.** The role's variable is read once and deleted from the process
  environment.
- **Redaction.** Every log line passes through the redactor first. It hides the loaded
  phrase in any spacing, anything shaped like a 12 to 24-word seed phrase, and anything
  shaped like a 64-hex private key. Addresses and transaction hashes stay readable.
- **Bad keys.** A malformed phrase is reported as "not a valid seed phrase", never echoed
  back.

`test/safety.test.mjs` tests each of these.

## The underwriter

On your computer:

```bash
node underwriter/run.mjs --check --contract me1...    # read-only, live testnet: what it would do; no key
node underwriter/run.mjs --dry-run --contract me1...  # with the key: decisions and reasons, sends nothing
node underwriter/run.mjs --contract me1...            # the same, then each SetCap (simulated first)
```

It finds every ME ID that has borrowed through `Loans`; the contract has no query that
lists every record. For each ME ID it reads `Credit`, `LoansByDid` and `AgentLinesByDid`,
plus the last `set_cap` for that ME ID from the chain's transaction search.

**The rules** (`underwriter/rules.mjs`, one test each in `test/rules.test.mjs`). The
windows equal one loan term: 14 days on the real settings, 600 s on the demo copy.

| Rule | Fires when | Caps the limit at |
|---|---|---|
| Repeated late repayments | 2 or more of the last 5 repaid loans were late (a loan repaid after a default always counts as late) | 50% of the ladder limit |
| Loan burst | 3 or more loans opened within one loan term | 50% |
| Agent line strain | a live agent line is 80% or more used, and within one term at least two agent loans were opened, the latest larger than the one before | 75% |
| Overdue loan | a loan is past due and unpaid now | 50% |

The lowest cap wins. Caps are rounded down to 0.01 of the display unit. "The ladder limit" is the limit of the tier the
score allows (score.rs `effective_tier`, 0.4.3), so a record the score holds below its tier is judged on the limit it can use.

**What it can't do, by construction:**
- **It never raises a limit.** It proposes a cap only if it is strictly below the
  borrower's current limit (a sweep test checks every tier).
- **It clears only its own caps.** It clears a cap only if the last `set_cap` for that ME
  ID was sent by this underwriter, once that cap has held a full loan term and no rule fires at
  that pass. It judges the record as it is at each pass; it doesn't replay the moments in between.
  An overdue loan is a rule firing, so a cap is never cleared while the ME ID owes overdue money.
  It never clears a cap the admin set, or one whose setter it can't confirm.
- **It leaves frozen ME IDs alone.** An unpaid default already holds a frozen limit at 0.

The contract enforces its own ceiling on top: SetCap can't lift a limit above the ladder.

**The reason** (`underwriter/reason.mjs`). It goes on chain with SetCap, 280 characters at
most (the contract keeps 280). It is written in one of two ways:
1. **A model, if configured** (agents/RESEARCH.md). It gets only plain facts such as
   "agent line used: 0.045 of 0.05 MEC (90%)". It never gets the ME ID or an address.
2. **A template** built from the same facts.

The validator rejects any answer that:
- contains a number, or a number word, not found in those facts;
- runs past 280 characters, or onto a second line;
- contains an address.

A rejected answer gets one retry, then the template is used. The template passes the
validator by construction (tested).

Model settings (all optional):
- `RILLO_MODEL_PROVIDER`: `gemini`, `groq` or `openrouter`;
- `RILLO_MODEL`: the model id;
- `RILLO_MODEL_API_KEY`: a secret, registered with the redactor;
- `RILLO_MODEL_BASE_URL`: any other OpenAI-compatible endpoint;
- `--no-model`: forces the template.

## The keeper (not AI)

On your computer:

```bash
node keeper/run.mjs --check --contract me1...    # read-only, live testnet; no key
node keeper/run.mjs --dry-run --contract me1...  # with the key: plans and simulates, sends nothing
node keeper/run.mjs --contract me1...            # one pass
node keeper/run.mjs --contract me1... --loop 30  # a pass every 30 s, until stopped
node keeper/run.mjs --contract me1... --loan 7   # act on loan 7 only
```

**Rules** (`keeper/plan.mjs`). They use the contract's exact conditions, tested at their
boundaries:
- **AutoRepay** an active loan once `now + autorepay_window >= due` and until `due + grace`, if
  its owner's vault holds money. A vault's money goes to its ME ID's loans in due-date order.
- **MarkDefault** an active loan once `now > due + grace` (since contract 0.4.5, AutoRepay refuses
  a loan past its own grace). The contract spends the vault first: if it covers the loan, the
  loan closes late and nobody loses anything; otherwise the rest is the default. The money that
  counts is what was in the vault when grace ended, since nothing can be added or taken out after.

**Never the same transaction twice; safe to run concurrently** (`keeper/journal.mjs`):
- **Re-read before acting.** Each loan is read again just before acting; if it changed,
  the action is skipped.
- **Simulated first.** The contract refuses a repeat, so a repeat stops before broadcast.
- **The journal.** Every send is recorded by action key and tx hash. A done key is never
  re-sent. A pending key is looked up on chain before anything else happens.
- **Concurrency.** A lock file keeps one keeper per machine (a crashed run's lock expires
  after 10 minutes). In GitHub Actions, the workflow's `concurrency` group allows one run
  at a time. Two keepers on different machines with different keys can't both succeed on
  chain: the second fails the contract's own checks (`test/run.test.mjs` runs exactly
  that).
- **Fees.** Every fee is at least 10,000 umec, the chain's floor (`lib/chain.mjs`
  `feeFor`, tested).

## The MCP server

It gives an AI agent its line as five tools. A line starts as the owner's offer and goes
live only when the agent itself accepts it (contract 0.3.0, SECURITY.md F-14), so the agent
key accepts its own line with `rillo_accept_line` before it can borrow.

| Tool | Does |
|---|---|
| `rillo_line_status` | Shows the cap, what's outstanding, what's available now, the expiry, and whether the owner's ME ID is still verified (or frozen). Before the line is live, lists the offers waiting for this agent and their accept-by time |
| `rillo_accept_line` | Required `did` (the offering owner's ME ID, so a stranger's offer is never picked; SECURITY.md C7) and optional `preview`; accepts the offer with the agent's own key, simulated first |
| `rillo_borrow` | `amount` in display units (`"0.05"`), optional `preview` |
| `rillo_repay` | `loan_id`, `amount`, optional `preview`; repays from the agent's own balance, and only loans this agent took |
| `rillo_loans` | Lists this agent's loans on the line: borrowed, owed, due, status |

Safety, in the order a write meets it:
1. **Its own key only.** It signs with the agent's key, never the owner's (checked at
   startup), read from a private key file or a secret variable, never from a client's config.
2. **Refused before the chain.** It refuses anything over what the line can lend right
   now: the smallest of the line's room, the owner's available credit (the 1% fee
   included), the pool's idle cash, and an optional per-connection spend cap (one MCP client connection, one server process)
   (`--session-cap 0.1`, or `RILLO_SESSION_CAP`). It also refuses whenever something blocks the
   line: revoked, expired, owner frozen or no longer verified, too many active loans,
   paused, or pool closed.
3. **Simulated first.** Every write is simulated; one the contract would refuse is never
   sent.
4. **Plain results.** Every result says what happened in plain words: the amount, the
   fee, the loan id, the due time, what's left, and the explorer link.

It speaks MCP over stdio. stdout carries protocol messages only, and logs go to stderr,
redacted.

The read-only check, on your computer:

```bash
node mcp/server.mjs --check --contract me1... --agent me1...
```

### Look at a live line with no key (`--watch`)

Anyone can plug the demo agent's live line into any MCP client with no key. `--watch` loads no key
and registers only the two read tools (`rillo_line_status`, `rillo_loans`), so nothing can be signed.
On your computer, after `cd agents && npm ci`, add this entry to your client's MCP servers:

```json
"rillo-watch": {
  "command": "node",
  "args": [
    "/path/to/Rillo/agents/mcp/server.mjs",
    "--watch", "me15703aqlkxhv93uacfez403hwzpn5y2883aaplt",
    "--contract", "me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu"
  ]
}
```

(In Claude Code the same is one command, from the repository root:
`claude mcp add rillo-watch -- node agents/mcp/server.mjs --watch me15703aqlkxhv93uacfez403hwzpn5y2883aaplt --contract me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu`.)

Then ask your agent "What is my Rillo line's status?". The test `--watch: with no key, only the two read
tools exist` checks that the write tools are absent and can't be called.

### Set it up in any MCP client

The server speaks standard MCP over stdio, so any agent with an MCP client can use it:
Claude Code, Claude Desktop, Cursor, or your own (the recorded AI sessions,
`demo/ai-agent.mjs`, drive the same tools with a Gemini model). The setup is the same
everywhere, and no client's config ever holds the recovery phrase.

1. Put the agent's own testnet recovery phrase (a key made for the agent, never a wallet
   you hold money in) in a private file outside the repository. On your computer:

   ```bash
   mkdir -p ~/.rillo && chmod 700 ~/.rillo
   (umask 077 && nano ~/.rillo/agent-key)   # paste the 12 or 24 words, save
   chmod 600 ~/.rillo/agent-key
   ```

2. Add this entry to your client's MCP servers (`mcpServers` in Claude Code's `.mcp.json`,
   Claude Desktop's `claude_desktop_config.json`, Cursor's `mcp.json`, and so on), with the
   absolute path to `agents/mcp/server.mjs` in your copy:

   ```json
   "rillo": {
     "command": "node",
     "args": [
       "/path/to/Rillo/agents/mcp/server.mjs",
       "--contract", "me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu",
       "--key-file", "~/.rillo/agent-key",
       "--session-cap", "0.1"
     ]
   }
   ```

The config holds only the key file's path. The server refuses to start unless that file is
a regular file outside the repository (links are followed first), owned by you, closed to
other users (mode 600 or stricter), and small enough to hold only a phrase; the error names
the rule and never any of the file's content (`test/keyfile.test.mjs`). On Windows, file
modes don't apply, so keep the file in your own profile folder.

`--session-cap` is optional: a spend cap for one connection, below the line's own cap.

**From a secret variable instead.** Where the phrase comes from a secret store (GitHub
Actions, or a client that fills variables from your shell, like Claude Code's `${VAR}`
expansion in `.mcp.json`), set `RILLO_AGENT_MNEMONIC` (and `RILLO_CONTRACT`,
`RILLO_SESSION_CAP`) in the entry's `env` instead of the arguments. Never write the phrase
itself into a config file, and don't pass it with `claude mcp add --env`, which stores the
value as written. Giving both a key file and the variable is refused.

## Hosting

- **The recorded demo** runs the agents from `demo/run.mjs` at the right moments
  (DEMO.md), so it needs no hosting.
- **The real product's** schedule is `.github/workflows/agents.yml`: one keeper pass and
  one underwriter pass every 15 minutes (hourly until 2026-12-12) and on every push to main, as GitHub's scheduler allows (it can be hours late). It
  runs only while the repository variable `RILLO_AGENTS_ENABLED` is `true` (on since 2026-12-11). Costs and limits are in RESEARCH.md §2.
  Each key secret (`RILLO_KEEPER_MNEMONIC`, `RILLO_UNDERWRITER_MNEMONIC`) holds the seed
  words alone, separated by spaces: no quote marks, no JSON, not the address. If one
  doesn't parse, the run stops before signing anything and says which of those it looks
  like, without printing any of it (`shapeHint` in lib/keys.mjs).

## What isn't verified yet

- **One unattended run so far.** On the testnet demo copy, `demo/run.mjs` drove the agents
  for steps 15, 16, 17, 19 and 22 (demo/runs/<contract>.md), and the underwriter was later
  started by hand (demo/runs/<contract>.agents.md). `agents.yml` has been on since
  2026-12-11. Its first run (https://github.com/UEddy/Rillo/actions/runs/48847943538) found no loan for the keeper and cleared the
  0.5 MEC cap the underwriter had set after the AI run's late repayments (tx FC441B1C85FCD235DF4CCE575EFBDC48BF93FFBA6708A2DDEDA39D6987F501A5).
  The model's reason read "The cap is cleared to 0.5 MEC …": every figure was in its facts,
  but 0.5 MEC was the old cap. The validator only checked that numbers came from the facts;
  it now also checks each figure's role (`rolesFor`, `roleProblem`), and the Run page prints
  a correction beside that reason (`ERRATA` in app/src/contract/run.ts), since the chain keeps
  it as written. The first run GitHub's scheduler started on its own
  (https://github.com/UEddy/Rillo/actions/runs/48872748531, 2026-12-11 20:49) lowered a cap to 0.1 MEC on an
  ME ID whose loan was past due (tx 8946BE0D53FFE81465C1F7D1797CCF3195591343BCD34DED7920799DDBABA605); the keeper
  found nothing to mark, as grace hadn't run out. GitHub starts scheduled runs when it can (19 starts of this then-hourly
  workflow from Dec 2 to Dec 11), so a pass can be hours late. The MCP steps of the
  main run used a scripted MCP client; the AI sessions are in demo/runs/<contract>.ai.md.
- **Exact chain error text.** The live CosmJS client's simulation errors are parsed for
  the contract's own words (`cleanChainError`). The format is taken from wasmd's message
  layout and tested on a sample; a live refusal may read slightly differently.
- **Free model tiers:** see RESEARCH.md §1. Each one's card requirement must be checked at
  signup.
