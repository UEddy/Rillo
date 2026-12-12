# Rillo migrated through its multisig on mechain_400-1

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Multisig (both admins): [me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt](https://www.explorer-testnet.me/en-US/accountDetails/me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt?netType=hub)
Finished: 2026-12-12T06:58:13.513Z

Code 130 (0.4.4) -> code 131 (0.4.5, sha256 `b2649d74edafa81ca92a82a9c8bc1af3ad6da3fba68343738a691015345bda2e`). Run by `node deploy/migrate.mjs`.

| # | Step | Result | Tx |
|---|------|--------|----|
| 1 | Deployer uploads rillo-credit 0.4.5 (code 131) | code 131, sha256 b2649d74… | [CFD5CB11AA...](https://www.explorer-testnet.me/en-US/transactions/CFD5CB11AA7547838B42F9AAD7F92E1A6C16DAABAA21A1B235F5623259BF768B?netType=hub) |
| 2 | Signer 1 proposes the migrate in the multisig | proposal 10 | [4643E8E3AF...](https://www.explorer-testnet.me/en-US/transactions/4643E8E3AFA07A222314FFA9AD80B68922388D4F91D2D6BB225F8B72A3769C22?netType=hub) |
| 3 | Signer 2 votes yes: 2 of 3, passed | passed | [092B9DE2AB...](https://www.explorer-testnet.me/en-US/transactions/092B9DE2AB430CE800340A961FDCFEF550804C304DBA2A99CC22831678E65C47?netType=hub) |
| 4 | The multisig executes: Rillo runs the new code | migrated 0.4.4 -> 0.4.5 | [822D711189...](https://www.explorer-testnet.me/en-US/transactions/822D711189ADF6DF2B0346C88CB862E91D69F99B6C6DBC15CE090BF879C116BD?netType=hub) |

Read back from chain: Rillo runs the new code; its admin and its wasm admin are still the 2-of-3 multisig.
