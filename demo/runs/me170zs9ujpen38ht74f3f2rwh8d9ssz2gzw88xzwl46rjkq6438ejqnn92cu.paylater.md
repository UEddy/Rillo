# Another app on a Rillo record: a pay-later shop (mechain_400-1)

Rillo: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Shop: [me1q8afd22a4xc8cquen7zlzpuy8tqw0h63d0r38j45w5q5yl5wd09s3gtnmp](https://www.explorer-testnet.me/en-US/accountDetails/me1q8afd22a4xc8cquen7zlzpuy8tqw0h63d0r38j45w5q5yl5wd09s3gtnmp?netType=hub), code 112 (contracts/rillo-paylater, no wasm admin)
Buyer: [me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6](https://www.explorer-testnet.me/en-US/accountDetails/me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6?netType=hub), ME ID 2612107060538
Seller: [me1gn5wmez7qtjcjt86nfrljgfjhl0l8ephvnsd68](https://www.explorer-testnet.me/en-US/accountDetails/me1gn5wmez7qtjcjt86nfrljgfjhl0l8ephvnsd68?netType=hub)
Finished: 2026-12-11T06:35:08.576Z

Run by `node demo/paylater.mjs`. The shop fronts the seller from its own float and the buyer pays it back.
Before it says yes it reads the buyer's Rillo record with one `credit_by_address` query: no ME ID, an unpaid
default or a tier under 1 means no; an order is at most half the credit Rillo has free and at most
0.1 MEC; one open order per ME ID, whichever of its addresses asks. The 180 s term is
short so the run can show an overdue order. Refused steps were simulated first, then sent so they are on chain.

| # | Step | Result | Tx |
|---|------|--------|----|
| 1 | Upload the shop's wasm (code 112, sha256 61d8a796e958…) | checksum matches artifacts/rillo_paylater.wasm | [FB36ABA57F...](https://www.explorer-testnet.me/en-US/transactions/FB36ABA57FCB55E682E14B1723B16272872CE70BA887C4959C496E96B89DB2C9?netType=hub) |
| 2 | Open the shop: tier 1+, up to half of the free Rillo credit and at most 0.1 MEC, 180 s to pay | shop me1q8afd22a4xc8cquen7zlzpuy8tqw0h63d0r38j45w5q5yl5wd09s3gtnmp | [BEB2513078...](https://www.explorer-testnet.me/en-US/transactions/BEB2513078E148228978446FD337452F2CF9DBEA85B9DD6BB449B51EB7C545D9?netType=hub) |
| 3 | The shop puts 0.15 MEC in its float | funded | [B4642B53B0...](https://www.explorer-testnet.me/en-US/transactions/B4642B53B02761AF7B3586B9E095B439E6979E5088FDA6213742344AEA95EA13?netType=hub) |
| 4 | The buyer asks for 0.11 MEC: refused, over the limit | refused: order 11000000 is over this ME ID's pay-later limit here, 10000000 | [B861235122...](https://www.explorer-testnet.me/en-US/transactions/B861235122B442C6A98076F356BB5A8449F41337D663AAD34194D3A155598BB0?netType=hub) |
| 5 | An address with no ME ID asks for 0.01 MEC: refused | refused: Rillo has no record to go on for this address (no ME ID) | [DB7CD13A3C...](https://www.explorer-testnet.me/en-US/transactions/DB7CD13A3CFB8C451C88CB7BD509AFF75BA675031BE6F207CA8C5A634144B562?netType=hub) |
| 6 | The buyer checks out 0.03 MEC, pay later | order #1 for ME ID 2612107060538 (Rillo tier 2, score 425); the seller was paid 0.03 MEC at once | [E33B72EF2C...](https://www.explorer-testnet.me/en-US/transactions/E33B72EF2CC037406384C624DCFA8E807865A64149DA8BC9DD4AFD1E2258D34C?netType=hub) |
| 7 | The buyer asks for a second order: refused, one open order per ME ID | refused: this ME ID already has open order 1 here; pay it first | [4AA8857096...](https://www.explorer-testnet.me/en-US/transactions/4AA8857096FE4CE776A7CF2C7FD5E37633818B3091561D033AEC14BC5A6BA2FD?netType=hub) |
| 8 | Past the term, the buyer asks again: refused, the order is overdue | refused: this ME ID's order 1 here is overdue; pay it first | [F0F972EEEC...](https://www.explorer-testnet.me/en-US/transactions/F0F972EEECA670BD9717ECDA880752F3559E22206C5B358AFFB131064F561513?netType=hub) |
| 9 | The buyer pays order #1 back (0.03 MEC), after the term | paid, on_time=false | [CD8A5B530F...](https://www.explorer-testnet.me/en-US/transactions/CD8A5B530FF839E3A8D29628AFB0C9276E2075ECB2C00DAA20F5F63CD71D1434?netType=hub) |

The buyer's Rillo record was read before and after the run and did not change: the shop only reads it.
Quote after paying back: eligible true, up to 0.1 MEC.
