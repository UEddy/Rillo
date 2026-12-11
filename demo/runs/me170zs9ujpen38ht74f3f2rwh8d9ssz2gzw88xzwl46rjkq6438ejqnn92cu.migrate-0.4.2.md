# Rillo migrated through its multisig on mechain_400-1

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Multisig (both admins): [me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt](https://www.explorer-testnet.me/en-US/accountDetails/me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt?netType=hub)
Finished: 2026-12-11T14:31:17.837Z

Code 114 (0.4.1) -> code 120 (0.4.2, sha256 `6c9f27b3f881a0802fed88fabec0180b0fd285e23c59a444f43241cb4f305fda`). Run by `node deploy/migrate.mjs`.

| # | Step | Result | Tx |
|---|------|--------|----|
| 1 | Deployer uploads rillo-credit 0.4.2 (code 120) | code 120, sha256 6c9f27b3… | [04E6B79BF2...](https://www.explorer-testnet.me/en-US/transactions/04E6B79BF249260E2C50FFAC70623857C8F0A63FF96184CEDE1439C54DF4C755?netType=hub) |
| 2 | Signer 1 proposes the migrate in the multisig | proposal 7 | [00EE919B30...](https://www.explorer-testnet.me/en-US/transactions/00EE919B30796067339B1948382D7DC841D17E8BB803CC00AE4E257150654582?netType=hub) |
| 3 | Signer 2 votes yes: 2 of 3, passed | passed | [7517C75053...](https://www.explorer-testnet.me/en-US/transactions/7517C750530ADFF51F1B848241A299D5FB885C3ADB9CEBD8305EC5EBA80557FF?netType=hub) |
| 4 | The multisig executes: Rillo runs the new code | migrated 0.4.1 -> 0.4.2 | [3865BA71F2...](https://www.explorer-testnet.me/en-US/transactions/3865BA71F280DD0B941826C6689487C90EBEA9C1B0823225AC8D4CCA6DF81236?netType=hub) |

Read back from chain: Rillo runs the new code; its admin and its wasm admin are still the 2-of-3 multisig.
