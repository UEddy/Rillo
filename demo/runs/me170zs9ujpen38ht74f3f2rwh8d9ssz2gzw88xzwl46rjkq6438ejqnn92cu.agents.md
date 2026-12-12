# The agents, on their own runs (mechain_400-1)

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)

The scripted run (`demo/run.mjs`) drives the agents for its own steps. These runs came afterwards. Each agent was
started from `agents/` with its own throwaway testnet key, and did only what its rules allowed. The first two rows were
started by hand. The last rows are GitHub Actions runs of `.github/workflows/agents.yml` (on since 2026-12-11): one
started from the Actions page, then the first one GitHub's scheduler started on its own. Nobody was at the keys for
that one. Its keys are repository secrets. Each run's log is public on the repository's Actions page under its run
number.

| When (UTC) | Agent | What it did | Result | Tx |
|---|---|---|---|---|
| 2026-12-11 03:42:16 | Underwriter `me1awqtc9tju3lga57xv3cp9z0xxzx3zzvg343lj4` (`node underwriter/run.mjs --contract …`) | Cleared the 0.25 MEC cap it set in step 17: no late repayments, loan bursts or agent-line strain for one loan term (10 minutes on the demo copy) | `rillo/set_cap`, cap `none`, effective limit 0.5 MEC, reason on chain. Height 5,784,214 | [3EF3822D7A...](https://www.explorer-testnet.me/en-US/transactions/3EF3822D7AAE9DC0450770045A552E254FE952142B481765FE2ABF09DC116BE7?netType=hub) |
| 2026-12-11 | Keeper (`node keeper/run.mjs --check --contract …`) | Read the chain: 0 active loans, nothing to repay or mark defaulted | No transaction (nothing was due) | none |
| 2026-12-11 18:30:45 | Underwriter, Actions run 48847943538 (started from the Actions page) | Cleared the 0.5 MEC cap on ME ID 2612107060538: no rule had fired for one loan term. The reason was worded by a Gemini model and passed the validator, but it calls 0.5 MEC the new limit; the Run screen corrects it (the limit went back to 1 MEC, on 0.4.2) | `rillo/set_cap`, cap `none`, effective limit 1 MEC. Height 5,795,041 | [FC441B1C85...](https://www.explorer-testnet.me/en-US/transactions/FC441B1C85FCD235DF4CCE575EFBDC48BF93FFBA6708A2DDEDA39D6987F501A5?netType=hub) |
| 2026-12-11 20:49:33 | Underwriter, Actions run 48872748531 (started by GitHub's scheduler) | Lowered ME ID 2612117228666's cap to 0.1 MEC: "Lowered the credit cap to 0.1 MEC because there is 1 loan past due and unpaid now" (loan 22 of `.aftergrace.md`, due 20:46:26). Worded by a Gemini model, checked by the validator. It left the other ME ID unchanged | `rillo/set_cap`, cap 0.1 MEC, effective limit 0.1 MEC. Height 5,796,732 | [8946BE0D53...](https://www.explorer-testnet.me/en-US/transactions/8946BE0D53FFE81465C1F7D1797CCF3195591343BCD34DED7920799DDBABA605?netType=hub) |
| 2026-12-11 20:49 | Keeper, the same scheduled run | Read the chain: 1 active loan (loan 22, past due, not yet past grace), 0 to act on | No transaction (grace ran until 20:51:26; the borrower repaid at 20:51:41, booking the default itself) | none |

The hand-started underwriter's reason was worded by its template; no model key was configured there. The Actions
runs use a Gemini free-tier key. A reason from a model goes through
the same validator, which rejects any number that isn't in the agent's input (agents/README.md).

The web app's Run screen lists these under "The agents, on their own runs", from the memo `rillo underwriter: <action>`.
