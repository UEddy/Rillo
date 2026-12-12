# A commitment counts while its deposit is locked (mechain_400-1)

Rillo: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub), code 132 (0.4.6)
Second borrower: [me1wg7g4kckvn6zd2rnqteln2rxstg704cdcrhx2g](https://www.explorer-testnet.me/en-US/accountDetails/me1wg7g4kckvn6zd2rnqteln2rxstg704cdcrhx2g?netType=hub), ME ID 2612117228666, never committed before this run
First borrower: [me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6](https://www.explorer-testnet.me/en-US/accountDetails/me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6?netType=hub), ME ID 2612107060538, committed once on 0.3.1
Finished: 2026-12-12T10:30:55.424Z

Run by `node demo/renew.mjs`. Since contract 0.4.6 the commitment's +30 counts only while its ME fixed deposit is
locked. The first commitment of an ME ID also lifts tier 0 to 1, once. When the deposit unlocks the +30 lapses, and a
new locked deposit brings it back (a renewal) without a second step up. One commitment counts at a time. The upgrade
dated every older commitment as lapsed at the migration, so the first borrower's from 0.3.1 no longer counts until it
renews. Refused steps were simulated first, then sent so the refusal is on chain.

| # | Step | Signed by | Result | Tx |
|---|------|-----------|--------|----|
| 1 | The deployer sends the first borrower the rest of its deposit money | deployer (secp256k1) | 0.02714088 MEC | [617B39608E...](https://www.explorer-testnet.me/en-US/transactions/617B39608EEA2248CB6301C9ABD701FCABB1674870C1A18E1B8CDDD1003BDA25?netType=hub) |
| 2 | The second borrower locks 0.04 MEC in an ME fixed deposit (1 day) | borrower2 (secp256k1) | fixed deposit 26: 0.04 MEC locked until 2026-12-13T10:30:25.521474242Z | [99211A060B...](https://www.explorer-testnet.me/en-US/transactions/99211A060B27F6679B6192CE06D3BC5883C31870F70DC5ECEF450C7ABBD91D7D?netType=hub) |
| 3 | It proves fixed deposit 26: a first commitment | borrower2 (secp256k1) | counts until 2026-12-13T10:30:25Z; renewal: false, tier 1, score 370 | [6B995CE446...](https://www.explorer-testnet.me/en-US/transactions/6B995CE446AE4C5830CC6794E0E4DEAF8E22C467A9A4B15AE91D8CB19E3F187A?netType=hub) |
| 4 | While that deposit is locked, it sends VerifyCommitment again | borrower2 (secp256k1) | refused: a commitment already counts for this ME ID until its deposit unlocks | [749301189D...](https://www.explorer-testnet.me/en-US/transactions/749301189D3255164B5FB68B2E0E0A21FFA6B1A06F8F3D57C1D316FC60CC0770?netType=hub) |
| 5 | The first borrower, whose old commitment lapsed, locks 0.04 MEC in a new fixed deposit (1 day) | borrower (secp256k1) | fixed deposit 27: 0.04 MEC locked until 2026-12-13T10:30:40.360618366Z | [FECD9276F7...](https://www.explorer-testnet.me/en-US/transactions/FECD9276F71B7735B20FDE9B87C1F0D8DED8F2EC140E04D04D476115D00E52CF?netType=hub) |
| 6 | It proves fixed deposit 27: a renewal | borrower (secp256k1) | counts until 2026-12-13T10:30:40Z; renewal: true, tier 2, score 300 | [72EB1D85A5...](https://www.explorer-testnet.me/en-US/transactions/72EB1D85A52A80B3A8791C44EF64B4FAD2955F03FF09E24706D5CDB0F8E781EF?netType=hub) |

Read from the chain (the credit and commitment queries) before and after the run:

- ME ID 2612117228666: tier 0, score 340 (commitment +0), limit 0.1 MEC, 1 default(s), 2 late at the start; tier 1, score 370 (commitment +30), limit 0.1 MEC, 1 default(s), 2 late at the end.
- ME ID 2612107060538: tier 2, score 300 (commitment +0), limit 0.5 MEC, 2 default(s), 3 late at the start; tier 2, score 300 (commitment +30), limit 0.5 MEC, 2 default(s), 3 late at the end.
- Commitments held: ME ID 2612117228666 none at the start, deposit 26, counts until 2026-12-13T10:30:25Z at the end; ME ID 2612107060538 deposit none recorded, counts until 2026-12-12T10:29:51Z at the start, deposit 27, counts until 2026-12-13T10:30:40Z at the end.

The deposits run for one day, ME's shortest term in the region. After that the +30 lapses on its own, with no transaction:
the credit query reads it from the stored date.
