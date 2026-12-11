# Growth: a bigger pool, a second promotion, gas paid by Rillo (mechain_400-1)

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Borrower: [me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6](https://www.explorer-testnet.me/en-US/accountDetails/me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6?netType=hub), ME ID 2612107060538
Gas sponsor (the deployer key): [me1dydk7m4gu29sejwdul98qtsxwtdux5ttngtekp](https://www.explorer-testnet.me/en-US/accountDetails/me1dydk7m4gu29sejwdul98qtsxwtdux5ttngtekp?netType=hub)
Finished: 2026-12-11T04:05:33.459Z

Run by `node demo/growth.mjs`. The gas grant is the Cosmos SDK's x/feegrant: an `AllowedMsgAllowance` (only
`/cosmwasm.wasm.v1.MsgExecuteContract`) over a `BasicAllowance` (spend limit and expiry). The borrower's
transactions name the sponsor in `fee.granter`; ME Hub's ante handler charges the granter
(me-hub `app/ante/fee_deduct.go`, `UseGrantedFees`). x/feegrant can't limit an allowance to one contract, so the
spend limit and the expiry are the bounds.

| # | Step | Result | Tx |
|---|------|--------|----|
| 1 | Deployer sends the lender 0.9 MEC | sent | [EBC23A9453...](https://www.explorer-testnet.me/en-US/transactions/EBC23A94538E7B5ABF704D0C26338E4CF6F68926550EFFC81ABACBF6B9DAD6C4?netType=hub) |
| 2 | Lender deposits 0.15 MEC in first-loss | 13958326586810 shares | [97DCEAAAAD...](https://www.explorer-testnet.me/en-US/transactions/97DCEAAAAD17DA0A4E34877D81C9333BBB46DE291D04C8CB3FDE08F4C5760324?netType=hub) |
| 3 | Lender deposits 0.7 MEC in senior | 68334510639095 shares | [435F910F2B...](https://www.explorer-testnet.me/en-US/transactions/435F910F2BF507BEFBB5BD395A54E2BA6B802BEFD5C64DB1E7AA60EA49057324?netType=hub) |
| 4 | Rillo's sponsor grants the borrower gas: up to 0.01 MEC, contract calls only, for 7 days | allowance until 2026-12-18T04:04:02.000Z | [BCE5C40ED5...](https://www.explorer-testnet.me/en-US/transactions/BCE5C40ED5E3E9DDB3D74385EDBD59C04581F863B5E5ABA718843AAC35B69A0B?netType=hub) |
| 5 | Borrower borrows 0.25 MEC (half the 0.5 MEC limit); gas paid by the sponsor | loan #8; the borrower's balance rose by exactly 0.25 MEC | [6A9B040ED3...](https://www.explorer-testnet.me/en-US/transactions/6A9B040ED3A497E9EDC149E580D6B0BDE1D0098F20BC5D08AE5522F58DF971E5?netType=hub) |
| 6 | Borrower repays 0.2525 MEC on time; gas paid by the sponsor | promotion=promoted, tier 2; the borrower's balance fell by exactly 0.2525 MEC | [A8B23A93E4...](https://www.explorer-testnet.me/en-US/transactions/A8B23A93E4CF5409CCF00A382C6AFF0AE3FE8B3942CFDE2CF7AF43B4E65BECFB?netType=hub) |

Before: tier 1, limit 0.5 MEC, score 400. After: tier 2, limit 1 MEC, score 425.
The borrower's balance changed by -0.0025 MEC over the loan: the 1% fee and nothing else, since the sponsor paid the gas.
Allowance left afterwards (read from `/cosmos/feegrant/v1beta1/allowance/<sponsor>/<borrower>`, 2026-12-11): 980000 umec of 1000000, so the two transactions' gas, 0.0002 MEC, came out of the grant.
