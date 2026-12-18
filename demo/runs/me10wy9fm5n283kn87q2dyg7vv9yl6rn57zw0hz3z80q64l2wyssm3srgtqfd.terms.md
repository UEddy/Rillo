# Rillo on its real terms: a 14-day loan (mechain_400-1)

Rillo: [me10wy9fm5n283kn87q2dyg7vv9yl6rn57zw0hz3z80q64l2wyssm3srgtqfd](https://www.explorer-testnet.me/en-US/accountDetails/me10wy9fm5n283kn87q2dyg7vv9yl6rn57zw0hz3z80q64l2wyssm3srgtqfd?netType=hub), code 198 (0.4.8), deployed with `deploy/instantiate.testnet.json`
Borrower: [me1gsajfkrm52esqky8n38rf5le5kj8puzsaklt73](https://www.explorer-testnet.me/en-US/accountDetails/me1gsajfkrm52esqky8n38rf5le5kj8puzsaklt73?netType=hub), ME ID 2612174701863, no loan on this contract before this run
Lender: [me1pvkzqy7h2c35ttpj077qlsfszym2mx70tq9ey5](https://www.explorer-testnet.me/en-US/accountDetails/me1pvkzqy7h2c35ttpj077qlsfszym2mx70tq9ey5?netType=hub)
Finished: 2026-12-18T19:22:42.939Z

Run by `node demo/terms.mjs`. Every other record runs on the demo copy, whose clock is shortened to minutes so a whole
lifecycle fits in a recording. This contract runs the product's own settings: a 14-day term, 7 days of grace, a
step up only after a loan is held 7 days, and limits of 5 MEC, 20 MEC, 50 MEC, 150 MEC. Its admin is a 2-of-3 multisig of its own
(`node deploy/deploy.mjs instantiate.testnet.json`, transactions below). The money is test MEC.

| # | Step | Signed by | Result | Tx |
|---|------|-----------|--------|----|
| 1 | The borrower's key sends the lender key the MEC it lends (both are this project's testnet keys) | borrower (secp256k1) | 1.1166 MEC | [EF5BE2CFA9...](https://www.explorer-testnet.me/en-US/transactions/EF5BE2CFA96F1AA21AF8AB5CBD3A0BC2498AEA4481D927EA05AEB59CEDBF58D9?netType=hub) |
| 2 | The lender deposits 0.3 MEC as first-loss | lender (secp256k1) | 0.3 MEC deposited | [F9DEFA298F...](https://www.explorer-testnet.me/en-US/transactions/F9DEFA298FD22908D90431A7EBE0E41D5500AA2C1DB089F4F41DE474FB2A902F?netType=hub) |
| 3 | The lender deposits 1 MEC as senior | lender (secp256k1) | 1 MEC deposited | [125F778143...](https://www.explorer-testnet.me/en-US/transactions/125F778143597AB4C44C623E7CB8198D9E57A2407F2D40FE8FC1C2BE70F2267A?netType=hub) |
| 4 | Tier 0: it borrows 0.5 MEC (limit 5 MEC) on the 14-day term | borrower (secp256k1) | loan 1: 0.5 MEC, fee 0.005 MEC, due_at 1798831348 | [1A169C65F6...](https://www.explorer-testnet.me/en-US/transactions/1A169C65F626F1D5829F0A9180D834C16BABAF62AD2E2B93E67D52C430BA0959?netType=hub) |
| 5 | It repays loan 1 early, well before it is due | borrower (secp256k1) | loan 1: 0.505 MEC; on time: true, promotion: low_utilization, tier 0, score 500 | [7A55D767ED...](https://www.explorer-testnet.me/en-US/transactions/7A55D767ED0568E6AA448A6847217D2EE69B3D4F24615D8818098F2472FB3123?netType=hub) |

Loan 1 was due 2027-01-01T19:22:28Z, 14 days after it opened, with grace to 2027-01-08T19:22:28Z.
Repaid early it counts as on time. It brings no step up, and the chain says why (`promotion: low_utilization`):
the loan used a tenth of the 5 MEC limit, and a step up needs a loan that used at least 50% of it, held 7 days.

How it was deployed (`node deploy/deploy.mjs instantiate.testnet.json`, reusing uploaded codes 198 and 109; admin multisig `me1llgd3pcfeu0d5720fdmzh80w35nhqtkp7ned5z3207tpyy2v5masvz0dee`):

| # | Step | Signed by | Tx |
|---|------|-----------|----|
| 1 | The deployer sends signer 1 its fee money | deployer (secp256k1) | [097AD2A9B3...](https://www.explorer-testnet.me/en-US/transactions/097AD2A9B377CB7057B1FEEDB73022CCCEA1646341C05B56864C3F6B1B4D3FFC?netType=hub) |
| 2 | The deployer sends signer 2 its fee money | deployer (secp256k1) | [1AE07551E9...](https://www.explorer-testnet.me/en-US/transactions/1AE07551E9648C4775163CA5089C4FBCD034B8D3AE990EC64ECEE1767A960D05?netType=hub) |
| 3 | The deployer sends signer 3 its fee money | deployer (secp256k1) | [8AF098DE59...](https://www.explorer-testnet.me/en-US/transactions/8AF098DE59A604E3EBFC228D47E6E7ACA461545051B1A9548C0AEB0F1D1C88A0?netType=hub) |
| 4 | The deployer instantiates the 2-of-3 multisig (code 109) | deployer (secp256k1) | [A5770809BA...](https://www.explorer-testnet.me/en-US/transactions/A5770809BAE58BACC3A4121B7EFCF0CBA24ADA96BF646187907889B02A6B3290?netType=hub) |
| 5 | The deployer instantiates Rillo (code 198) with the real terms | deployer (secp256k1) | [2EE8C0FAF8...](https://www.explorer-testnet.me/en-US/transactions/2EE8C0FAF828E74019C268AE0450B2FAB33D4B07DF046A7B2A331592D8511364?netType=hub) |
| 6 | The deployer proposes the multisig as Rillo's admin | deployer (secp256k1) | [2C96D93739...](https://www.explorer-testnet.me/en-US/transactions/2C96D937390D472588E1640F7CB5CC37190C0CCEC09BE1B234EF0CA249ED27BF?netType=hub) |
| 7 | Signer 1 proposes, in the multisig, that it accepts | signer1 (secp256k1) | [4499661D20...](https://www.explorer-testnet.me/en-US/transactions/4499661D203CDDB07A956C4916A789CA3C4991B495B9B9A7DF22E1E8762EDC63?netType=hub) |
| 8 | Signer 2 votes yes: 2 of 3 | signer2 (secp256k1) | [FF86CB2722...](https://www.explorer-testnet.me/en-US/transactions/FF86CB272282F35048AB710345EADD5460FD45F7F494B09C79C0FE6520273F54?netType=hub) |
| 9 | The multisig executes accept_admin: Rillo's admin is the multisig | signer1 (secp256k1) | [C03C9A6B51...](https://www.explorer-testnet.me/en-US/transactions/C03C9A6B515B002C036B498E5FCC1769F1651B5DA57D7A0B6E764DBABABAA979?netType=hub) |
| 10 | The deployer moves the wasm admin (migrate) to the multisig | deployer (secp256k1) | [D8E2DB6C7F...](https://www.explorer-testnet.me/en-US/transactions/D8E2DB6C7F4BCCC00F0630957A9B9B0079FEFB6BF3A870B8DA0C14598851A3C5?netType=hub) |

Read from the chain (the credit and pool queries) before and after the run:

- before: tier 0, limit 5 MEC, score 500, 0 defaults, 5 MEC available
- after: tier 0, limit 5 MEC, score 500, 0 defaults, 5 MEC available
- pool: 0 MEC idle and 0 MEC lent before; 1.3045 MEC idle, 0 MEC lent, first-loss 23.16% of the pool after
