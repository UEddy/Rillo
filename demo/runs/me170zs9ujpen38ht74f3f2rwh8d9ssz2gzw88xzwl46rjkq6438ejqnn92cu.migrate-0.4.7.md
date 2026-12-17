# Rillo migrated through its multisig on mechain_400-1

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Multisig (both admins): [me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt](https://www.explorer-testnet.me/en-US/accountDetails/me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt?netType=hub)
Finished: 2026-12-17T21:37:55.272Z

Code 132 (0.4.6) -> code 187 (0.4.7, sha256 `007fa657d266197a02ae9453b7424198161c0f59e5693ff38fa05f005a56c99f`). Run by `node deploy/migrate.mjs`.

| # | Step | Result | Tx |
|---|------|--------|----|
| 1 | Deployer uploads rillo-credit 0.4.7 (code 187) | code 187, sha256 007fa657… | [ACC7DBC1DD...](https://www.explorer-testnet.me/en-US/transactions/ACC7DBC1DD252792FD9EE3C0A1415B4867CC85CBA20728CF054320402762B0BD?netType=hub) |
| 2 | Signer 1 proposes the migrate in the multisig | proposal 12 | [1AED933AE1...](https://www.explorer-testnet.me/en-US/transactions/1AED933AE1E74499C79D9E79BD1A1FD1AA68951E55EC17D53DFD0432FA5B66C8?netType=hub) |
| 3 | Signer 2 votes yes: 2 of 3, passed | passed | [9943092E90...](https://www.explorer-testnet.me/en-US/transactions/9943092E90F1D9149F753791EF6BDC26A1FA457043721B968F672D299FDBA0CC?netType=hub) |
| 4 | The multisig executes: Rillo runs the new code | migrated 0.4.6 -> 0.4.7 | [65F268F2B7...](https://www.explorer-testnet.me/en-US/transactions/65F268F2B72D8ACB4C61D2130B5AC992C864496539ACB55DC470417F977BD849?netType=hub) |

Read back from chain: Rillo runs the new code; its admin and its wasm admin are still the 2-of-3 multisig.
