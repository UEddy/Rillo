# Rillo migrated through its multisig on mechain_400-1

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Multisig (both admins): [me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt](https://www.explorer-testnet.me/en-US/accountDetails/me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt?netType=hub)
Finished: 2026-12-11T20:34:30.309Z

Code 129 (0.4.3) -> code 130 (0.4.4, sha256 `6456bbd4e974b9cc647d9344ffae94ea3d910848e3d3d0566d68388e3a8ce0fc`). Run by `node deploy/migrate.mjs`.

| # | Step | Result | Tx |
|---|------|--------|----|
| 1 | Deployer uploads rillo-credit 0.4.4 (code 130) | code 130, sha256 6456bbd4… | [7B45971D27...](https://www.explorer-testnet.me/en-US/transactions/7B45971D27B57622C9C1EC889D02619A963619B490D5124B4F2DF06B020CA8C1?netType=hub) |
| 2 | Signer 1 proposes the migrate in the multisig | proposal 9 | [2E6436574D...](https://www.explorer-testnet.me/en-US/transactions/2E6436574DE0AE3BFBDBEA86BDB208606C8A133E9B48C799EFBF11AE8EE49511?netType=hub) |
| 3 | Signer 2 votes yes: 2 of 3, passed | passed | [6BB04C80F9...](https://www.explorer-testnet.me/en-US/transactions/6BB04C80F9EA3CC979F4B07421804A7046BAD3AC2BBF84C93C3318CE1EED1A10?netType=hub) |
| 4 | The multisig executes: Rillo runs the new code | migrated 0.4.3 -> 0.4.4 | [B8EB9C1C39...](https://www.explorer-testnet.me/en-US/transactions/B8EB9C1C39FE134EF88EA164A9418AA0E18FF3F31A385320C578723C79639CB0?netType=hub) |

Read back from chain: Rillo runs the new code; its admin and its wasm admin are still the 2-of-3 multisig.
