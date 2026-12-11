# Rillo migrated through its multisig on mechain_400-1

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Multisig (both admins): [me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt](https://www.explorer-testnet.me/en-US/accountDetails/me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt?netType=hub)
Finished: 2026-12-11T09:46:00.250Z

Code 113 (0.4.0) -> code 114 (0.4.1, sha256 `c864966983a0f2f6ba00697de7ff7df17be451af8732e4cb27942928e96f93d2`). Run by `node deploy/migrate.mjs`.

| # | Step | Result | Tx |
|---|------|--------|----|
| 1 | Deployer uploads rillo-credit 0.4.1 (code 114) | code 114, sha256 c8649669… | [8C98BCE533...](https://www.explorer-testnet.me/en-US/transactions/8C98BCE5338D7797BA81B2451B771BCDD96B705E99482305A73DA4F24C413011?netType=hub) |
| 2 | Signer 1 proposes the migrate in the multisig | proposal 6 | [A7581C8DC9...](https://www.explorer-testnet.me/en-US/transactions/A7581C8DC957741FE7E3FCE87D6E0A4CE96F0EBEB62E4DEF23515889377F47AB?netType=hub) |
| 3 | Signer 2 votes yes: 2 of 3, passed | passed | [4147EFB4FF...](https://www.explorer-testnet.me/en-US/transactions/4147EFB4FFE706B3ED120F67A5B98F1DAB0E89AD76EE4266AC63215B85B2E664?netType=hub) |
| 4 | The multisig executes: Rillo runs the new code | migrated 0.4.0 -> 0.4.1 | [9C005B6FE0...](https://www.explorer-testnet.me/en-US/transactions/9C005B6FE0B1E2C191D7794AB1DD2E8E5F5D9230140911A89E2C78BB33EF4FDC?netType=hub) |

Read back from chain: Rillo runs the new code; its admin and its wasm admin are still the 2-of-3 multisig.
