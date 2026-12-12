# Vault money past grace stays put (mechain_400-1)

Rillo: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub), code 131 (0.4.5)
Second borrower: [me1wg7g4kckvn6zd2rnqteln2rxstg704cdcrhx2g](https://www.explorer-testnet.me/en-US/accountDetails/me1wg7g4kckvn6zd2rnqteln2rxstg704cdcrhx2g?netType=hub), ME ID 2612117228666, from the past-grace run
Keeper: [me1vme9jyxeafgqksryhs0z7kqrm4l6ev3plnrcse](https://www.explorer-testnet.me/en-US/accountDetails/me1vme9jyxeafgqksryhs0z7kqrm4l6ev3plnrcse?netType=hub)
Finished: 2026-12-12T07:15:02.744Z

Run by `node demo/vault.mjs`. In contract 0.4.5 the vault money that counts is what was there when grace ended. After
that nothing goes in (0.4.4) and nothing comes out, AutoRepay leaves the loan alone, and MarkDefault spends the vault
first: if it covers the loan, the loan closes late and nobody loses anything. Every step is sent by `demo/vault.mjs`, step 5 with the keeper's key (the
scheduled keeper would send the same message). Refused steps were simulated first, then
sent so the refusal is on chain. The demo copy's 10-minute term and 5-minute grace apply.

| # | Step | Signed by | Result | Tx |
|---|------|-----------|--------|----|
| 1 | The second ME ID borrows a small loan | borrower2 (secp256k1) | loan 24: 0.02 MEC | [CA61DFC6BA...](https://www.explorer-testnet.me/en-US/transactions/CA61DFC6BAC7F0B0ADF26BFF562A7CD2965BFC00D6D8EF9476AE5C1971C69DDA?netType=hub) |
| 2 | Inside grace, it puts everything it owes in its repayment vault | borrower2 (secp256k1) | 0.0202 MEC in the vault, balance 0.0202 MEC | [003B9AB5C3...](https://www.explorer-testnet.me/en-US/transactions/003B9AB5C30056FF89013E9C67CC7702164D44D61F6EE40FFA6A8095C339EB37?netType=hub) |
| 3 | Past grace, it tries to take part of the vault back | borrower2 (secp256k1) | refused: loan 24 of this ME ID is past due and grace: repay it first | [41441096CB...](https://www.explorer-testnet.me/en-US/transactions/41441096CB5EF599F21DE71C23FBE67BFBC8C4D395ABB165B537F97E668CB3C5?netType=hub) |
| 4 | Past grace, it sends AutoRepay on the loan | borrower2 (secp256k1) | refused: loan 24 of this ME ID is past due and grace: repay it first | [AB03656DD9...](https://www.explorer-testnet.me/en-US/transactions/AB03656DD9AD45EA7527B0FA23E1572063AB3380E7852C1C6211C73E7F9E6CE1?netType=hub) |
| 5 | The keeper sends MarkDefault: the vault pays first and covers the loan | keeper (secp256k1) | loan 24 closed from the vault instead of defaulting; on time: false, tier 0, score 340 | [19E0BAEB43...](https://www.explorer-testnet.me/en-US/transactions/19E0BAEB4324C2EACD7453C873A8660A38664E332C36C584A403644CE3B2BCE2?netType=hub) |

Read from the chain (the credit query) before and after the run:

- ME ID 2612117228666: tier 0, score 370, limit 0.1 MEC, 1 default(s), 1 late at the start; tier 0, score 340, limit 0.1 MEC, 1 default(s), 2 late at the end.
- ME ID 2612107060538, read only: tier 2, score 300, limit 0.5 MEC; next tier limit 1 MEC (tier 2's own limit, once the score reaches 400).
