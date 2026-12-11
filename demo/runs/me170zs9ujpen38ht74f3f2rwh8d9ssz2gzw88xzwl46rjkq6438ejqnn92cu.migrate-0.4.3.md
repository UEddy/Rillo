# Rillo migrated through its multisig on mechain_400-1

Contract: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub)
Multisig (both admins): [me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt](https://www.explorer-testnet.me/en-US/accountDetails/me1j9l4pdzxc76luadt9wu7neywt4x22jadw75dczjd83ums35nejqsyweqzt?netType=hub)
Finished: 2026-12-11T18:50:08.400Z

Code 120 (0.4.2) -> code 129 (0.4.3, sha256 `d7d8561a0f30cef7d461c61cf648d6e739e0c666e7e5264b5e81d5d1776d52f5`). Run by `node deploy/migrate.mjs`.

| # | Step | Result | Tx |
|---|------|--------|----|
| 1 | Deployer uploads rillo-credit 0.4.3 (code 129) | code 129, sha256 d7d8561a… | [5868AFF302...](https://www.explorer-testnet.me/en-US/transactions/5868AFF3028D270D5D2F0E4D622A9487527F8E78E4F3A9F25C44F9EF03D99CDD?netType=hub) |
| 2 | Signer 1 proposes the migrate in the multisig | proposal 8 | [C8F89584F8...](https://www.explorer-testnet.me/en-US/transactions/C8F89584F8285B3B59F48885EDE6454E4C6AB1E3EFF30157B0DDF1A6DD8AB195?netType=hub) |
| 3 | Signer 2 votes yes: 2 of 3, passed | passed | [5A627B7FA2...](https://www.explorer-testnet.me/en-US/transactions/5A627B7FA212C15B002436A576647E5238698BB8EAA577EFA93DD0B07C4B8F39?netType=hub) |
| 4 | The multisig executes: Rillo runs the new code | migrated 0.4.2 -> 0.4.3 | [326DF74E50...](https://www.explorer-testnet.me/en-US/transactions/326DF74E50C16536248C665530DC55FB27B4F5C19517ADE88E95F53EA4A404F1?netType=hub) |

Read back from chain: Rillo runs the new code; its admin and its wasm admin are still the 2-of-3 multisig.
