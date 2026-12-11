# Rillo migrated through its multisig on mechain_400-1

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Multisig (both admins): [me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt](https://www.explorer-testnet.me/en-US/accountDetails/me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt?netType=hub)
Finished: 2026-12-10T23:24:56.083Z

Code 110 (0.3.0) -> code 111 (0.3.1, sha256 `ae5897175678034b3ba30f01bc17848a8e1c27c6b01acc2d03befaea6069a22e`). Run by `node deploy/migrate.mjs`.

| # | Step | Result | Tx |
|---|------|--------|----|
| 1 | Deployer uploads rillo-credit 0.3.1 (code 111) | code 111, sha256 ae589717… | [337984637F...](https://www.explorer-testnet.me/en-US/transactions/337984637F5530DC7070569F3429531D2C8CB64669C3C2E0D06E7FFB0B6895F0?netType=hub) |
| 2 | Signer 1 proposes the migrate in the multisig | proposal 4 | [6A516BA304...](https://www.explorer-testnet.me/en-US/transactions/6A516BA3045485C857A1F59C946282F83233603E46D3E434AB194EC162A20E39?netType=hub) |
| 3 | Signer 2 votes yes: 2 of 3, passed | passed | [5E9F2C15E5...](https://www.explorer-testnet.me/en-US/transactions/5E9F2C15E56F7C86C4E3AF70D0F7AF016F9DA5392E9604008D0D265AF6302078?netType=hub) |
| 4 | The multisig executes: Rillo runs the new code | migrated 0.3.0 -> 0.3.1 | [5D03047815...](https://www.explorer-testnet.me/en-US/transactions/5D03047815190A984DEB5D32258F439A71245BE0289CC2DD12C5C28DD59DD635?netType=hub) |

Read back from chain: Rillo runs the new code; its admin and its wasm admin are still the 2-of-3 multisig.
