# A loan past grace stops the ME ID before anyone marks it (mechain_400-1)

Rillo: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub), code 129 (0.4.3); pay-later shop [me1q8afd22a4xc8cquen7zlzpuy8tqw0h63d0r38j45w5q5yl5wd09s3gtnmp](https://www.explorer-testnet.me/en-US/accountDetails/me1q8afd22a4xc8cquen7zlzpuy8tqw0h63d0r38j45w5q5yl5wd09s3gtnmp?netType=hub), unchanged since it was deployed
Borrower: [me1wg7g4kckvn6zd2rnqteln2rxstg704cdcrhx2g](https://www.explorer-testnet.me/en-US/accountDetails/me1wg7g4kckvn6zd2rnqteln2rxstg704cdcrhx2g?netType=hub), a new testnet ME ID 2612117228666 (KYC_LEVEL_TWO) from ME's faucet page, with nothing borrowed before this run
Finished: 2026-12-11T19:11:51.289Z

Run by `node demo/overdue.mjs`. CosmWasm has no timers, so a loan past due and grace stays active until someone
sends MarkDefault. Since 0.4.2 the ME ID can't borrow meanwhile, and since 0.4.3 the credit query says so (nothing
available) and the tier can't rise. Refused steps were simulated first, then sent so the refusal is on chain. The
demo copy's 10-minute term and 5-minute grace apply.

| # | Step | Signed by | Result | Tx |
|---|------|-----------|--------|----|
| 1 | The deployer sends the new borrower gas money | deployer (secp256k1) | 0.05 MEC | [964281EE2D...](https://www.explorer-testnet.me/en-US/transactions/964281EE2DBF4726A090C971E72F605707673BA9B0AC2810E40D5B176BD0325B?netType=hub) |
| 2 | The new ME ID borrows half its tier-0 limit | borrower (secp256k1) | loan 19: 0.1 MEC | [62237D8EFE...](https://www.explorer-testnet.me/en-US/transactions/62237D8EFE96F397FA5ADE83722007CC5409CF6B31DFD542CEC6FFC129DC75E8?netType=hub) |
| 3 | Repaid on time after the minimum age | borrower (secp256k1) | 0.101 MEC; on time: true, promotion: promoted, tier 1, score 525 | [39DAC558B3...](https://www.explorer-testnet.me/en-US/transactions/39DAC558B31D39F64D2C7199264BF8AF41449380AB8796E8D0A2AC56CA6EA677?netType=hub) |
| 4 | A small loan, left unpaid | borrower (secp256k1) | loan 20: 0.01 MEC | [BEE3F2D09A...](https://www.explorer-testnet.me/en-US/transactions/BEE3F2D09AA93AE3F0F9201A19CE7D1AB1C68D2F152B6609D0766A19EE36D15E?netType=hub) |
| 5 | Inside the small loan's grace, it borrows half its tier-1 limit | borrower (secp256k1) | loan 21: 0.25 MEC | [A753B5D0AD...](https://www.explorer-testnet.me/en-US/transactions/A753B5D0AD3DB40FCD2FDF2F96D4D5D55E0ACB2DA20893FAB0AF81EAA5585195?netType=hub) |
| 6 | Past due + grace, unmarked: the borrower asks for another loan | borrower (secp256k1) | refused: loan 20 of this ME ID is past due and grace: repay it before borrowing again | [C8A4329307...](https://www.explorer-testnet.me/en-US/transactions/C8A432930730F372504107378A6A7DF9CE11A7F7CA5CD7AC6446BFAFE67FE836?netType=hub) |
| 7 | The same buyer checks out at the pay-later shop | borrower (secp256k1) | refused: Rillo shows no free credit for this ME ID right now | [BCFF54A095...](https://www.explorer-testnet.me/en-US/transactions/BCFF54A095799398B2BF387643C8A236E6AE8F84D04DB9D1597DD6D58A1DA44C?netType=hub) |
| 8 | The second loan is repaid on time | borrower (secp256k1) | loan 21: 0.2525 MEC; on time: true, promotion: overdue, tier 1 | [2A28235809...](https://www.explorer-testnet.me/en-US/transactions/2A28235809169FB006320A25B2A2959CCA50316A56F42177BAB4E1C3501FA692?netType=hub) |
| 9 | The small loan is repaid, late | borrower (secp256k1) | loan 20: 0.0101 MEC; on time: false, tier 0, score 520 | [68A7B2B95A...](https://www.explorer-testnet.me/en-US/transactions/68A7B2B95AFB3546375F9A52FE378598CCBF3F2EE60BDCC0B6EECDF127C45E6B?netType=hub) |

Read from the chain at 2026-12-11T19:11:18.000Z, past the small loan's due time + grace, before any step above refused anything:
the credit query for ME ID 2612117228666 showed a limit of 0.5 MEC, 0 available and frozen false; loan 20 was still active;
the shop's quote was eligible false ("Rillo shows no free credit for this ME ID right now"). At tier 1, before the small loan, the shop quoted up to 0.1 MEC.

ME ID 2612117228666 before: tier 0, score 500. After: tier 0, score 520, 0.2 MEC available.
