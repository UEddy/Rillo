# Rillo migrated through its multisig on mechain_400-1

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Multisig (both admins): [me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt](https://www.explorer-testnet.me/en-US/accountDetails/me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt?netType=hub)
Finished: 2026-12-18T19:18:19.236Z

Code 187 (0.4.7) -> code 198 (0.4.8, sha256 `fb0ddaaadd82b8fc1b1da0b192bb0ebf497074ed7a4e39682bbb581c4df1e780`). Run by `node deploy/migrate.mjs`.

| # | Step | Result | Tx |
|---|------|--------|----|
| 1 | Deployer uploads rillo-credit 0.4.8 (code 198) | code 198, sha256 fb0ddaaa… | [954FB79B14...](https://www.explorer-testnet.me/en-US/transactions/954FB79B142D5B8ADC9CA761DC3AEAE51F47A430082CE55796605FF3C8738E50?netType=hub) |
| 2 | Signer 1 proposes the migrate in the multisig | proposal 13 | [43F5B4577A...](https://www.explorer-testnet.me/en-US/transactions/43F5B4577A39FA00744581F53FD82190BBEA5658814859DE91785A3464B32FEB?netType=hub) |
| 3 | Signer 2 votes yes: 2 of 3, passed | passed | [5AE24DF02D...](https://www.explorer-testnet.me/en-US/transactions/5AE24DF02D4CD9758E92EB2467659E06B118F3577E6AE549AF76D98DD7D031E4?netType=hub) |
| 4 | The multisig executes: Rillo runs the new code | migrated 0.4.7 -> 0.4.8 | [F394EB698A...](https://www.explorer-testnet.me/en-US/transactions/F394EB698A7AE32D8649E5D5F77CD621B93828E3DEA9C8848D7B0132FA312C7C?netType=hub) |

Read back from chain: Rillo runs the new code; its admin and its wasm admin are still the 2-of-3 multisig.
