# Rillo demo run on mechain_400-1

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Started: 2026-12-10T21:50:59.335Z

| # | Step | Signer | Result | Tx |
|---|------|--------|--------|----|
| 1 | Admin signer 1 proposes pausing new loans (its proposal counts as its vote) | signer1 | proposal 2: 1 of 2 votes | [2BDDBD02F8...](https://www.explorer-testnet.me/en-US/transactions/2BDDBD02F8D621A761B6DC52A939D6CEA3DDB2F86D2C904EA6D368F857441665?netType=hub) |
| 2 | Admin signer 2 votes yes: 2 of 3, the proposal passes | signer2 | proposal 2: 2 of 2 votes, passed | [8301D875EA...](https://www.explorer-testnet.me/en-US/transactions/8301D875EACF13BC956F72DBDCC7BAEC7E178D9790144BC12638535A592B8838?netType=hub) |
| 3 | The passed proposal is executed: the multisig pauses Rillo | signer3 | Rillo paused by the multisig | [85A83DC84F...](https://www.explorer-testnet.me/en-US/transactions/85A83DC84F22C7B56B2987A9F1DA2DFCEC408950495170DF5FC8A9FA5EE21E62?netType=hub) |
| 4 | Borrower asks for a loan while paused: refused | borrower | refused: borrowing is paused | [0182087427...](https://www.explorer-testnet.me/en-US/transactions/01820874274DF6DBC77ADCCB1CFFBDD9A1B7B734139D32FB6AC4C35A955BB3C2?netType=hub) |
| 5 | Admin signer 1 proposes unpausing | signer1 | proposal 3: 1 of 2 votes | [2E38C2E574...](https://www.explorer-testnet.me/en-US/transactions/2E38C2E574BA7E1B5DFA651F6470A48B57C2AC27F2FA29488A2D4A3009D11711?netType=hub) |
| 6 | Signer 1 tries to execute its own proposal alone: refused (1 of 2 votes) | signer1 | refused: one signer can't execute alone | [FE26BE509C...](https://www.explorer-testnet.me/en-US/transactions/FE26BE509C8D325FB7DA52B38FB83AB510E0FD58916F918FEE4269FFAF2FD856?netType=hub) |
| 7 | Admin signer 2 votes yes: the proposal passes | signer2 | proposal 3: 2 of 2 votes, passed | [85A7B918D1...](https://www.explorer-testnet.me/en-US/transactions/85A7B918D12C6AD5E108909343EE9AD41301EC7574092A235213CEBBD20CF267?netType=hub) |
| 8 | Executed: the multisig unpauses Rillo | signer3 | Rillo unpaused by the multisig | [8C47712D2D...](https://www.explorer-testnet.me/en-US/transactions/8C47712D2D111EB7DD64020D5DFE783C1CB0D7A6B3FBDB908CD832BEECC7D860?netType=hub) |
| 9 | Lender deposits 0.05 MEC into the senior layer | lender | deposited | [96940FF6B2...](https://www.explorer-testnet.me/en-US/transactions/96940FF6B2380BD98510D15E57126530BF18F019AECBC94871C209B7EFB276A0?netType=hub) |
| 10 | Lender deposits 0.05 MEC into the first-loss layer | lender | deposited | [8DB801D3D3...](https://www.explorer-testnet.me/en-US/transactions/8DB801D3D3226789CB47C4A291FFDCA621FE393B3F2DBDC9CE37CB7A4F6F4122?netType=hub) |
| 11 | Borrower borrows 0.1 MEC at tier 0 (limit 0.2 MEC) | borrower | loan 1 | [04A9B4C0C3...](https://www.explorer-testnet.me/en-US/transactions/04A9B4C0C375EE34C8A90166EA509FE34C0224E5CA5A09A02774B0919DE171C6?netType=hub) |
| 12 | Borrower repays on time after holding the loan 60 s: tier 0 -> 1 (limit 0.5 MEC) | borrower | on time, promoted to tier 1 | [065FA77380...](https://www.explorer-testnet.me/en-US/transactions/065FA77380F4A6490FDE96D8A2A1C715B015A7A347A1EB242859D333A67975DF?netType=hub) |
| 13 | Borrower borrows 0.05 MEC (will repay late) | borrower | loan 2 | [D87F8D7617...](https://www.explorer-testnet.me/en-US/transactions/D87F8D7617BFC80964643B8E8FEFE35F6FDE6255D48B92CE3B45B53ADFA5045D?netType=hub) |
| 14 | Borrower offers the agent a 0.05 MEC credit line (pending until the agent accepts) | borrower | offered: pending until the agent accepts | [B3332166B8...](https://www.explorer-testnet.me/en-US/transactions/B3332166B8E6963BA5CC8B4AF6C6F531EB61BD65183558FBE467057C703FF8B8?netType=hub) |
| 15 | Agent accepts the line through the Rillo MCP server; only the named agent can | agent | accepted by the agent: line live | [7A37ECE7EE...](https://www.explorer-testnet.me/en-US/transactions/7A37ECE7EEB52A86BB3082ABA94A1313CE972CE64778058F1BAF8BFCF3CE4583?netType=hub) |
| 16 | Agent borrows 0.05 MEC through the Rillo MCP server; the debt sits on the borrower's ME ID | agent | loan 3 through MCP, on the borrower's ME ID | [0CDF5133F1...](https://www.explorer-testnet.me/en-US/transactions/0CDF5133F1333B38698D140057BDE6124EEC33BEDBD39E5FB44E1DE21CB9FA64?netType=hub) |
| 17 | Underwriting agent sees 3 loans opened inside one term and lowers the cap, with its reason on chain | underwriter | cap 0.25 MEC (template): "Cap lowered to 0.25 MEC from 0.5 MEC: 3 loans opened in 10 minutes." | [77B0A2657C...](https://www.explorer-testnet.me/en-US/transactions/77B0A2657C07C8FEA0646D7B3613B1B27C8E9E1468CB79483A8FE43467C5F5C4?netType=hub) |
| 18 | Borrower tops up the repayment vault with what the agent loan owes | borrower | vault +5050000 | [CB1F85CDB2...](https://www.explorer-testnet.me/en-US/transactions/CB1F85CDB205F9B6BC672495B13A7313E205B9CACDD76969232041C49B7F0A6C?netType=hub) |
| 19 | Keeper agent auto-repays the agent loan from the vault (window opens 120 s before due) | keeper | keeper agent: repaid from vault, on_time true | [B68037D1D2...](https://www.explorer-testnet.me/en-US/transactions/B68037D1D25C52F626FC199BB8785265D3E90493E5876010E1DCBF39C7E7E846?netType=hub) |
| 20 | Borrower borrows 0.05 MEC (will not repay) | borrower | loan 4 | [4E507A562D...](https://www.explorer-testnet.me/en-US/transactions/4E507A562D36E7DE2E4A7C832C8C489207D2E4ED4FBBCC76422502C25C60C074?netType=hub) |
| 21 | Borrower repays after due, inside the 300 s grace: late, tier 1 -> 0 | borrower | late (on_time false), tier 0 | [3A5563DDE6...](https://www.explorer-testnet.me/en-US/transactions/3A5563DDE6AF8F57DFFE23C37CAFAE2A2924701D03D0E8885031AEDC5A05CB8B?netType=hub) |
| 22 | Keeper agent marks the loan defaulted: first-loss absorbs it, ME ID frozen | keeper | pending | |
| 23 | Borrower asks for 0.01 MEC: refused (frozen) | borrower | pending | |
| 24 | Second wallet with the same ME ID asks: refused (frozen) | second | pending | |
| 25 | Borrower repays the defaulted debt: recovered, ME ID unfrozen | borrower | pending | |
| 26 | Borrower revokes the agent line (leaves the contract ready for a re-run) | borrower | pending | |
