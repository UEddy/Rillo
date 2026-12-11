# One person, two wallets, one record: a linked ME sub-account (mechain_400-1)

Rillo: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub), code 113 (0.4.0)
Main account: [me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6](https://www.explorer-testnet.me/en-US/accountDetails/me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6?netType=hub), ME ID 2612107060538
Its EVM sub-account: [me1ca92l7k03cmqnw4u00ksq2hl2zgc828pgywwph](https://www.explorer-testnet.me/en-US/accountDetails/me1ca92l7k03cmqnw4u00ksq2hl2zgc828pgywwph?netType=hub), signing as eth_secp256k1
Pay-later shop: [me1q8afd22a4xc8cquen7zlzpuy8tqw0h63d0r38j45w5q5yl5wd09s3gtnmp](https://www.explorer-testnet.me/en-US/accountDetails/me1q8afd22a4xc8cquen7zlzpuy8tqw0h63d0r38j45w5q5yl5wd09s3gtnmp?netType=hub), code 112
Finished: 2026-12-11T09:13:04.907Z

Run by `node demo/link.mjs`. ME lets an ME ID's main account bind the EVM address of its own key as its
sub-account (x/kyc `MsgCreateSubAccount`). ME's Did query doesn't resolve that address, so to Rillo it is a
stranger until it sends `link_wallet`. Rillo then checks ME's answer for the main account names this wallet as
`sub_account`, and checks it again on every later use. Steps marked sub-account are signed as eth_secp256k1
(`deploy/ethsign.mjs`). Refused steps were simulated first, then sent so they are on chain.

| # | Step | Signed by | Result | Tx |
|---|------|-----------|--------|----|
| 1 | The main account binds its EVM address as its ME sub-account (x/kyc MsgCreateSubAccount, done earlier) | main (secp256k1) | ME lists me1ca92l7k03cmqnw4u00ksq2hl2zgc828pgywwph under ME ID 2612107060538 | [38A5F62A15...](https://www.explorer-testnet.me/en-US/transactions/38A5F62A15AAB1328F8D9C04757A7DF4219D4B0374A437C1D4127B19A2299CA3?netType=hub) |
| 2 | The deployer sends the sub-account gas money | deployer (secp256k1) | 0.02 MEC | [CB2C3D373F...](https://www.explorer-testnet.me/en-US/transactions/CB2C3D373FDAA07036DCFA50F650DE3BA89455F50ADCCA558E0AD9EE68126E7F?netType=hub) |
| 3 | Before linking, the sub-account tries to borrow | sub (eth_secp256k1) | refused: this address has no ME ID | [68A1110F68...](https://www.explorer-testnet.me/en-US/transactions/68A1110F68812AC43A0D795AB9D3C43831136FA6DF1DBC27E861E386F033A9CD?netType=hub) |
| 4 | A wallet ME doesn't list tries to link to the same ME ID | deployer (secp256k1) | refused: ME does not list this wallet as the sub-account of that address's ME ID | [E4988FA242...](https://www.explorer-testnet.me/en-US/transactions/E4988FA242295A4B188381ED52F1AE195BE2614645764353CC5B784F2AD1827D?netType=hub) |
| 5 | The sub-account links itself to its ME ID | sub (eth_secp256k1) | linked to me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6, ME ID 2612107060538 | [0BC40733CB...](https://www.explorer-testnet.me/en-US/transactions/0BC40733CBC02E0FC04C46603A8FEDCE2D66131766DAFE034B038535CD0CDE34?netType=hub) |
| 6 | The sub-account borrows | sub (eth_secp256k1) | loan 9: 0.05 MEC on ME ID 2612107060538, sent to the sub-account | [7BF57BB797...](https://www.explorer-testnet.me/en-US/transactions/7BF57BB7977C35AC6E40D3664B0EEC30AFDEEC19A475C2CEE38032D76F0F3D82?netType=hub) |
| 7 | At the pay-later shop (code 112, unchanged since before 0.4.0), the sub-account checks out | sub (eth_secp256k1) | order 2: 0.01 MEC on ME ID 2612107060538; the seller is paid | [FAEFE1307D...](https://www.explorer-testnet.me/en-US/transactions/FAEFE1307DDDDA06D84F5F7A812F6B03E4DE260E730EAC6650F49678EB909D55?netType=hub) |
| 8 | The main account tries a second order at the shop | main (secp256k1) | refused: this ME ID already has open order 2 here; pay it first | [4A4403074C...](https://www.explorer-testnet.me/en-US/transactions/4A4403074C27051B34B58D4BF48CF5658DD82C21A37FBC79DBEC71A36FC2D117?netType=hub) |
| 9 | The sub-account pays the order back | sub (eth_secp256k1) | order 2 paid | [D0B4C491CC...](https://www.explorer-testnet.me/en-US/transactions/D0B4C491CC3E7ACE64306F0A77979BB25B88C7BA94F3CC7B1F6E72397812D391?netType=hub) |
| 10 | The sub-account repays the loan | sub (eth_secp256k1) | 0.0505 MEC; on time: true, promotion: low_utilization | [4F20FFE730...](https://www.explorer-testnet.me/en-US/transactions/4F20FFE730DAF701DCB9B2ED5134D3516617B2BE9832277BCB17ED80A890023C?netType=hub) |

ME ID 2612107060538's one record: loans 8 -> 9, on time 3 -> 3, score 425 -> 425. The loan was small on purpose (under half the limit), so it is on time but adds no score: the anti-farming rule counts only loans that use at least half the limit. The sub-account stays linked: `credit_by_address` for either address gives this record.
