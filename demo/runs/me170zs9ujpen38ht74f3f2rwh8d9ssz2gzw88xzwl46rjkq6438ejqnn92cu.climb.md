# A clean record climbs to the top tier (mechain_400-1)

Rillo: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub), code 187 (0.4.7)
Borrower: [me1gsajfkrm52esqky8n38rf5le5kj8puzsaklt73](https://www.explorer-testnet.me/en-US/accountDetails/me1gsajfkrm52esqky8n38rf5le5kj8puzsaklt73?netType=hub), ME ID 2612174701863, no loan before this run
Finished: 2026-12-17T22:00:15.521Z

Run by `node demo/climb.mjs`. A new advanced ME ID starts at tier 0. Each step up takes one loan that used at least
half its limit, was held at least 60 s and was repaid on time, at least 60 s after the last step up. These are
the demo copy's shortened times; the product's are 7 days each, so the same climb takes at least three weeks there.

| # | Step | Signed by | Result | Tx |
|---|------|-----------|--------|----|
| 1 | Tier 0: it borrows 0.12 MEC (limit 0.2 MEC) | borrower (secp256k1) | loan 25: 0.12 MEC | [C8BF0B0BC7...](https://www.explorer-testnet.me/en-US/transactions/C8BF0B0BC7F3CEDCB5EE8BB63CC39EA6780A99E0F225487D59BB830C7790E186?netType=hub) |
| 2 | It repays loan 25 on time: tier 0 → 1 | borrower (secp256k1) | loan 25: 0.1212 MEC; on time: true, promotion: promoted, tier 1, score 525 | [1C39334551...](https://www.explorer-testnet.me/en-US/transactions/1C3933455134F361105E60BDEABA6CC65319684B21DCB417F03AC24339C4CB45?netType=hub) |
| 3 | Tier 1: it borrows 0.3 MEC (limit 0.5 MEC) | borrower (secp256k1) | loan 26: 0.3 MEC | [7A48CAE314...](https://www.explorer-testnet.me/en-US/transactions/7A48CAE31427FB267AF1E268DCF2F109393F8FD42B42D50BB575A8B05839B468?netType=hub) |
| 4 | It repays loan 26 on time: tier 1 → 2 | borrower (secp256k1) | loan 26: 0.303 MEC; on time: true, promotion: promoted, tier 2, score 550 | [7E12A7C98B...](https://www.explorer-testnet.me/en-US/transactions/7E12A7C98BD6C9B4709BDCE35F8332CDE3EA1F562D7B18611CAFFC980C823A45?netType=hub) |
| 5 | Tier 2: it borrows 0.6 MEC (limit 1 MEC) | borrower (secp256k1) | loan 27: 0.6 MEC | [1FD946064C...](https://www.explorer-testnet.me/en-US/transactions/1FD946064C745805CBE19B1801327BFE696B1456DFE8A29AF0818BAB268ADAFB?netType=hub) |
| 6 | It repays loan 27 on time: tier 2 → 3 | borrower (secp256k1) | loan 27: 0.606 MEC; on time: true, promotion: promoted, tier 3, score 575 | [300B8C9384...](https://www.explorer-testnet.me/en-US/transactions/300B8C93841E587B8A612ED19A0547FBE27351400DA6746692A2EE9BE1C19D76?netType=hub) |

Read from the chain (the credit query) before and after the run:

- before: tier 0, limit 0.2 MEC, score 500, 0 defaults, 0.2 MEC available
- after: tier 3, limit 2 MEC, score 575, 0 defaults, 2 MEC available
