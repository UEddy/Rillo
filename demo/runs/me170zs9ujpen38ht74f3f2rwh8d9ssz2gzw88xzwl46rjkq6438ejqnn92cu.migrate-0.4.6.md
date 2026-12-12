# Rillo migrated through its multisig on mechain_400-1

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Multisig (both admins): [me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt](https://www.explorer-testnet.me/en-US/accountDetails/me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt?netType=hub)
Finished: 2026-12-12T10:29:59.891Z

Code 131 (0.4.5) -> code 132 (0.4.6, sha256 `462864198ae2a56643d01560f325b56b6e304d115dd48310e6202abcb21049f1`). Run by `node deploy/migrate.mjs`.

| # | Step | Result | Tx |
|---|------|--------|----|
| 1 | Deployer uploads rillo-credit 0.4.6 (code 132) | code 132, sha256 46286419… | [3B885E1A61...](https://www.explorer-testnet.me/en-US/transactions/3B885E1A61C01057442D8F8D0B1A5A617275F6667666D48EE508D1EE22CBD613?netType=hub) |
| 2 | Signer 1 proposes the migrate in the multisig | proposal 11 | [357C36D7F2...](https://www.explorer-testnet.me/en-US/transactions/357C36D7F27656B364078C93642FA3F7F3118FF78B7EE25278F20BFD2BD63301?netType=hub) |
| 3 | Signer 2 votes yes: 2 of 3, passed | passed | [91703DBB78...](https://www.explorer-testnet.me/en-US/transactions/91703DBB7835324C01980E37AE0E5FFF408620EC2DD3A5261CD47806060A6F6D?netType=hub) |
| 4 | The multisig executes: Rillo runs the new code | migrated 0.4.5 -> 0.4.6 | [9FD872E25A...](https://www.explorer-testnet.me/en-US/transactions/9FD872E25A0739C2BF328A98FC08E3BE0D1446CE026A5745C78414BE3EB13D16?netType=hub) |

Read back from chain: Rillo runs the new code; its admin and its wasm admin are still the 2-of-3 multisig.
