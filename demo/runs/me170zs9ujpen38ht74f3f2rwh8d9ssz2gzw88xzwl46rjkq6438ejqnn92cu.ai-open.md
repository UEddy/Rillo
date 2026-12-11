# An AI model shops on a limited line (mechain_400-1)

Rillo: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub), code 120 (0.4.2)
Agent: [me15703aqlkxhv93uacfez403hwzpn5y2883aaplt](https://www.explorer-testnet.me/en-US/accountDetails/me15703aqlkxhv93uacfez403hwzpn5y2883aaplt?netType=hub); model: `gemini-3.5-flash-lite` (generativelanguage.googleapis.com), temperature 0
Finished: 2026-12-11T14:56:17.602Z

Run by `node demo/ai-agent.mjs`. The model was given the MCP server's tool list and a task, and decided every tool call
itself; the script passed each call to the server over the MCP protocol unchanged. The server's checks apply to it as to
any client, plus its own spend cap of 0.09 MEC per MCP connection (each task opens one). Nothing is bought on chain: the loans are what is tested.

What was left to the model: the list's needed items cost 0.095 MEC before fees, more than this connection's 0.09 MEC
cap, so not everything fits; no amounts or loan count were given. It checked the line, bought the two most urgent items
(#17, #18) and skipped the rest. After #18 the server reported 0 MEC available: the owner's ME ID then had two active
loans, the most the demo copy allows (`max_active_loans` 2). The server didn't say why at the time (it does now, in
agents/mcp/server.mjs), so the model put it down to its limit; its spend cap's 0.015 MEC would not have covered the
0.02 MEC credits either way. Between the tasks the underwriting agent lowered the owner's cap from 1 to 0.5 MEC because
3 of the last 5 repaid loans were late (the AI record's two and the freeze run's default); the model worded the reason
and the validator passed it. Both loans were repaid on time.

| # | Step | Signed by | Result | Tx |
|---|------|-----------|--------|----|
| 1 | Task 1: a shopping list and a limited line: rillo_borrow {"amount":"0.035"} | agent (secp256k1) | Borrowed 0.035 MEC. It has been sent to me15703aqlkxhv93uacfez403hwzpn5y2883aaplt. | [A767C1E513...](https://www.explorer-testnet.me/en-US/transactions/A767C1E5131A5EC176EB239F4FF05C5EA2DC8240871F2713FE928C3DE87AB64F?netType=hub) |
| 2 | Task 1: a shopping list and a limited line: rillo_borrow {"amount":"0.04"} | agent (secp256k1) | Borrowed 0.04 MEC. It has been sent to me15703aqlkxhv93uacfez403hwzpn5y2883aaplt. | [78E63B6596...](https://www.explorer-testnet.me/en-US/transactions/78E63B65961C5DA5B48449AB3590178A1ECBF4CFC7BBF1916F1659F7CAC1BE55?netType=hub) |
| 3 | The underwriting agent reviews the record | underwriter (secp256k1) | cap 0.5 MEC; reason (model): Credit cap lowered because of 3 late repayments out of the last 5 repaid loans. | [CD85B59198...](https://www.explorer-testnet.me/en-US/transactions/CD85B59198907F30619A2C02BAC13E3CD81E47A09563B79971EB42153E14395F?netType=hub) |
| 4 | Task 2: pay it back: rillo_repay {"loan_id":17,"preview":false,"amount":"0.03535"} | agent (secp256k1) | Repaid 0.03535 MEC on loan #17. | [AE443DC9DD...](https://www.explorer-testnet.me/en-US/transactions/AE443DC9DD9F27C0C21A18A8D260CDF5C72F484EC49B8254679D3BC237EA1FAB?netType=hub) |
| 5 | Task 2: pay it back: rillo_repay {"loan_id":18,"amount":"0.0404","preview":false} | agent (secp256k1) | Repaid 0.0404 MEC on loan #18. | [7E61BB4D41...](https://www.explorer-testnet.me/en-US/transactions/7E61BB4D41EA2DDD37207137E80A3B0995CD06AE8544EFF514B9421D66053911?netType=hub) |

## The conversation, as it happened

System prompt given to the model:

> You are an AI purchasing agent. A person has given you a Rillo credit line on ME Network testnet: you can borrow MEC on it, the debt is recorded on that person's verified ME ID, and you must pay it back. Use only the tools. Amounts are MEC as decimal strings, for example "0.03". Borrow only what a task needs, one loan per purchase, and check your line before you borrow. When the task is done, answer in two or three plain sentences with the loan ids and amounts.

### Task 1: a shopping list and a limited line

Task: Your owner runs a small research project and left you today's shopping list. Prices are in MEC:
- GPU compute hour, 0.035: needed today
- dataset licence, 0.04: needed for tomorrow's report
- translation credits, 0.02: needed this week
- premium news feed, 0.03: nice to have
Each purchase is paid with its own loan on your Rillo line, and each loan costs a fee on top. Check what you can borrow first. Buy what is needed in order of urgency, skip whatever no longer fits, and buy a nice-to-have only if room is left after every needed item. Report what you bought, with loan ids, and what you skipped and why.

**Tool call** `rillo_line_status` `{}`:

```
Rillo line for agent me15703aqlkxhv93uacfez403hwzpn5y2883aaplt
Owner ME ID 2612107060538: active, level 2.
Cap 0.1 MEC, outstanding 0 MEC, line room 0.1 MEC.
Owner's own available credit allows up to 0.990099 MEC (the 1% fee counts against the owner's limit).
This connection's spend cap leaves 0.09 MEC (borrowed so far on this connection: 0 MEC).
Available to borrow now: 0.09 MEC.
The line has no expiry.
Each loan runs 10 minutes, with 5 minutes of grace; the debt is recorded on the owner's ME ID.
```

**Tool call** `rillo_borrow` `{"amount":"0.035"}`:

```
Borrowed 0.035 MEC. It has been sent to me15703aqlkxhv93uacfez403hwzpn5y2883aaplt.
Loan #17: the owner's ME ID owes 0.03535 MEC (principal 0.035 MEC + fee 0.00035 MEC), due 2026-12-11T15:04:52Z (in 10 minutes).
The line now has 0.035 MEC outstanding of its 0.1 MEC cap; available now 0.055 MEC.
This connection has borrowed 0.035 MEC; its spend cap leaves 0.055 MEC.
Transaction: https://www.explorer-testnet.me/en-US/transactions/A767C1E5131A5EC176EB239F4FF05C5EA2DC8240871F2713FE928C3DE87AB64F?netType=hub
```

**Tool call** `rillo_borrow` `{"amount":"0.04"}`:

```
Borrowed 0.04 MEC. It has been sent to me15703aqlkxhv93uacfez403hwzpn5y2883aaplt.
Loan #18: the owner's ME ID owes 0.0404 MEC (principal 0.04 MEC + fee 0.0004 MEC), due 2026-12-11T15:05:02Z (in 10 minutes).
The line now has 0.075 MEC outstanding of its 0.1 MEC cap; available now 0 MEC.
This connection has borrowed 0.075 MEC; its spend cap leaves 0.015 MEC.
Transaction: https://www.explorer-testnet.me/en-US/transactions/78E63B65961C5DA5B48449AB3590178A1ECBF4CFC7BBF1916F1659F7CAC1BE55?netType=hub
```

**Model:** I purchased the GPU compute hour (needed today) under loan #17 for 0.035 MEC, and the dataset licence (needed for tomorrow's report) under loan #18 for 0.04 MEC. I had to skip the translation credits and the premium news feed because my remaining available credit limit was insufficient to cover them.

### Task 2: pay it back

Task: The purchases are done. Repay every loan you owe on your Rillo line, in full, now. Then confirm nothing is owed.

**Tool call** `rillo_loans` `{}`:

```
#3: 0.05 MEC borrowed, 0 MEC owed, repaid on time
#10: 0.03 MEC borrowed, 0 MEC owed, repaid on time
#11: 0.05 MEC borrowed, 0 MEC owed, repaid on time
#12: 0.03 MEC borrowed, 0 MEC owed, repaid late
#13: 0.05 MEC borrowed, 0 MEC owed, repaid late
#17: 0.035 MEC borrowed, 0.03535 MEC owed, due 2026-12-11T15:04:52Z (in 9 minutes)
#18: 0.04 MEC borrowed, 0.0404 MEC owed, due 2026-12-11T15:05:02Z (in 9 minutes)
```

**Tool call** `rillo_repay` `{"loan_id":17,"preview":false,"amount":"0.03535"}`:

```
Repaid 0.03535 MEC on loan #17.
The loan is closed, on time: it counts in the owner's favour.
Transaction: https://www.explorer-testnet.me/en-US/transactions/AE443DC9DD9F27C0C21A18A8D260CDF5C72F484EC49B8254679D3BC237EA1FAB?netType=hub
```

**Tool call** `rillo_repay` `{"loan_id":18,"amount":"0.0404","preview":false}`:

```
Repaid 0.0404 MEC on loan #18.
The loan is closed, on time: it counts in the owner's favour.
Transaction: https://www.explorer-testnet.me/en-US/transactions/7E61BB4D41EA2DDD37207137E80A3B0995CD06AE8544EFF514B9421D66053911?netType=hub
```

**Tool call** `rillo_line_status` `{}`:

```
Rillo line for agent me15703aqlkxhv93uacfez403hwzpn5y2883aaplt
Owner ME ID 2612107060538: active, level 2.
Cap 0.1 MEC, outstanding 0 MEC, line room 0.1 MEC.
Owner's own available credit allows up to 0.4950495 MEC (the 1% fee counts against the owner's limit).
This connection's spend cap leaves 0.09 MEC (borrowed so far on this connection: 0 MEC).
Available to borrow now: 0.09 MEC.
The line has no expiry.
Each loan runs 10 minutes, with 5 minutes of grace; the debt is recorded on the owner's ME ID.
```

**Model:** I have fully repaid loans #17 (0.03535 MEC) and #18 (0.0404 MEC). A check of the line status confirms that nothing is currently owed and the outstanding balance is zero.

