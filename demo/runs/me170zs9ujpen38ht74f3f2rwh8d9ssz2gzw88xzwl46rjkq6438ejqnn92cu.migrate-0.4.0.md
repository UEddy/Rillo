# Rillo migrated through its multisig on mechain_400-1

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Multisig (both admins): [me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt](https://www.explorer-testnet.me/en-US/accountDetails/me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt?netType=hub)
Finished: 2026-12-11T09:07:35.297Z

Code 111 (0.3.1) -> code 113 (0.4.0, sha256 `8123f5bb4572492ba1d1402c6fe5f7b9ee7c2acd7652f2c941e118b2eada44ea`). Run by `node deploy/migrate.mjs`.

| # | Step | Result | Tx |
|---|------|--------|----|
| 1 | Deployer uploads rillo-credit 0.4.0 (code 113) | code 113, sha256 8123f5bb… | [BA726546FC...](https://www.explorer-testnet.me/en-US/transactions/BA726546FCA5891ABF313C9A43ABBA8FB688180EFB06790AEBA20B665D5C1505?netType=hub) |
| 2 | Signer 1 proposes the migrate in the multisig | proposal 5 | [BA5F30E429...](https://www.explorer-testnet.me/en-US/transactions/BA5F30E429BD7495F2A03AE7E90587F61A1C528007ECE2008382D902BAC52172?netType=hub) |
| 3 | Signer 2 votes yes: 2 of 3, passed | passed | [987839F13F...](https://www.explorer-testnet.me/en-US/transactions/987839F13FE25FE02C2AABA8F10DA154AAA2CA385513F60C23B209909AB05CE2?netType=hub) |
| 4 | The multisig executes: Rillo runs the new code | migrated 0.3.1 -> 0.4.0 | [2D8E3FB595...](https://www.explorer-testnet.me/en-US/transactions/2D8E3FB59543995707848122AADD261F696712AB368B4ABB81CD1454C56DC141?netType=hub) |

Read back from chain: Rillo runs the new code; its admin and its wasm admin are still the 2-of-3 multisig.
