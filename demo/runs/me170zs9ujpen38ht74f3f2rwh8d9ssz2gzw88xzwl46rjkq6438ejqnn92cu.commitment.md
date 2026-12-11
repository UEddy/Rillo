# Commitment bonus on mechain_400-1

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Borrower: [me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6](https://www.explorer-testnet.me/en-US/accountDetails/me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6?netType=hub), ME ID 2612107060538 (KYC_LEVEL_TWO)
Finished: 2026-12-10T23:25:58.864Z

Run by `node demo/commitment.mjs`. The fixed deposit is ME Hub's own (x/wstaking `MsgDoFixedDepositForSctPrompt`);
Rillo 0.3.1 reads it through the chain's `/metaearth.wstaking.Query/FixedDepositForSctPrompt` Stargate query.

| # | Step | Result | Tx |
|---|------|--------|----|
| 1 | Borrower locks 0.05 MEC in an ME fixed deposit (1 day) | fixed deposit 19: 0.05 MEC locked until 2026-12-11T23:25:42.556035095Z | [C215F9A52C...](https://www.explorer-testnet.me/en-US/transactions/C215F9A52CF51BC9FA70509BFCCDFF4F573079728486FD37F4306A50B1832710?netType=hub) |
| 2 | Borrower names fixed deposit 17, owned by me1ule9a4as636cme7exz4y76m9c927gdxsvt75fc: refused | refused: fixed deposit 17 does not belong to the sender | [28D003F214...](https://www.explorer-testnet.me/en-US/transactions/28D003F2142BB4552651FDD702CCB0391C07A8AFBCC7B7C5E3A012EA5ABB49DA?netType=hub) |
| 3 | Borrower proves fixed deposit 19: Rillo reads it from ME Hub and adds the commitment bonus | commitment verified: tier 1, score 400 | [175DD11661...](https://www.explorer-testnet.me/en-US/transactions/175DD116610DFB9065D5818D068D1A0102FDDE98246EE537F44F39857083CD7E?netType=hub) |

Before: tier 1, score 370. After: tier 1, score 400 (commitment +30).
The tier stays at 1: the bonus lifts only tier 0 to 1, and this ME ID had already climbed past 0.
