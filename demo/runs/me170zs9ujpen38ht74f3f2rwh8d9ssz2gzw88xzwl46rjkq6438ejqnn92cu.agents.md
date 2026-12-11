# The agents, on their own runs (mechain_400-1)

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)

The scripted run (`demo/run.mjs`) drives the agents for its own steps. These runs came afterwards. Each agent was
started by hand from `agents/`, with its own throwaway testnet key, and did only what its rules allowed. Nothing runs
them on a schedule: `.github/workflows/agents.yml` exists but is off until the repo variable `RILLO_AGENTS_ENABLED`
is true, which needs a public repo and the keys stored as repository secrets.

| When (UTC) | Agent | What it did | Result | Tx |
|---|---|---|---|---|
| 2026-12-11 03:42:16 | Underwriter `me1awqtc9tju3lga57xv3cp9z0xxzx3zzvg343lj4` (`node underwriter/run.mjs --contract …`) | Cleared the 0.25 MEC cap it set in step 17: no late repayments, loan bursts or agent-line strain for one loan term (10 minutes on the demo copy) | `rillo/set_cap`, cap `none`, effective limit 0.5 MEC, reason on chain. Height 5,784,214 | [3EF3822D7A...](https://www.explorer-testnet.me/en-US/transactions/3EF3822D7AAE9DC0450770045A552E254FE952142B481765FE2ABF09DC116BE7?netType=hub) |
| 2026-12-11 | Keeper (`node keeper/run.mjs --check --contract …`) | Read the chain: 0 active loans, nothing to repay or mark defaulted | No transaction (nothing was due) | none |

The underwriter's reason was worded by its template; no model key was configured. A reason from a model goes through
the same validator, which rejects any number that isn't in the agent's input (agents/README.md).

The web app's Run screen lists these under "The agents, on their own runs", from the memo `rillo underwriter: <action>`.
