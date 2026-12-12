# Signed in the app with Meta Earth Wallet (testnet, 2026-12-10)

ME's own browser wallet signed these from the Rillo web app (`app/`, Borrow screen) on
`mechain_400-1`. The contract is the demo copy `me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu`.
The signer is the demo borrower `me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6`, with testnet ME ID
`2612107060538` at KYC level 2. It is a throwaway testnet key.

How it ran:
- Meta Earth Wallet 3.5.10 (the Chrome Web Store build, unpacked), loaded in Chromium.
- The key was imported as a private key with the Sha256 address type, so it shows the same `me1…`
  address as CosmJS. The wallet takes 12-word phrases only; the demo keys have 24 words.
- The wallet was switched to Meta Earth Testnet (click the avatar, then Switch Network).
- In the app, each step was: Connect Meta Earth Wallet, approve, Check this loan / Check repaying,
  then Borrow / Repay in wallet. The wallet's own screen then showed the contract, the message and the
  memo; the "I have verified the accuracy of this transaction" box was ticked and Confirm pressed.
- The wallet signed with secp256k1 (`SIGN_MODE_DIRECT`) and sent the transaction through ME's backend
  (`nexus-beta.explorer-testnet.me`, `PUT /api/tx/send`). It returned `{"txHash": …}` to the app,
  which waited for the block and showed the result with an explorer link.

| Time (UTC) | Height | Memo | What the contract did | Tx |
|---|---|---|---|---|
| 22:29:51 | 5780406 | `rillo app: borrow` | loan #5 opened, 0.1 MEC | [55380851…](https://www.explorer-testnet.me/en-US/transactions/55380851EBCB77BFDE4FD5CD7214BE799B8CB75F2DDDC3249650EC0559298A8C?netType=hub) |
| 22:37:44 | 5780502 | `rillo app: repay` | loan #5 repaid on time, `promotion=promoted`, tier 0 → 1 | [CB735B12…](https://www.explorer-testnet.me/en-US/transactions/CB735B129DBE2E1117B3D3FE8792D9572DF63FC4968FB8455E1106AA6D3EEFD7?netType=hub) |
| 22:43:48 | 5780576 | `rillo app: borrow` | loan #6 opened, 0.1 MEC | [120374B7…](https://www.explorer-testnet.me/en-US/transactions/120374B75923CCB8D580B71194A1C8F4C2A7AD66D1DA358A0FC5D3DA172DAE74?netType=hub) |
| 22:45:06 | 5780592 | `rillo app: repay` | loan #6 repaid on time, `promotion=low_utilization` (under half the 0.25 MEC limit) | [B0BEF5D2…](https://www.explorer-testnet.me/en-US/transactions/B0BEF5D2E9085C04392C0EA8337F8FF1CB61F60EA0D4563858604A837B071633?netType=hub) |
| 22:46:30 | 5780609 | `rillo app: borrow` | loan #7 opened, 0.1 MEC | [A91357FE…](https://www.explorer-testnet.me/en-US/transactions/A91357FE93C36DA9C96520B51510484B293A2BC1971571AE21E70B2878F01903?netType=hub) |
| 22:47:24 | 5780620 | `rillo app: repay` | loan #7 repaid on time, `promotion=low_utilization` | [44E10C11…](https://www.explorer-testnet.me/en-US/transactions/44E10C11E4CA7133E8E4A4CA4667894ACB70EBB214D19A75A9B757C77C9A4ECA?netType=hub) |

What the chain can and cannot show. A transaction does not name the wallet that signed it, so the chain
alone can't prove these six came from Meta Earth Wallet rather than a script holding the same key. Two
things do differ from the scripted runs, and anyone can check them on the LCD: the memo is the app's
`rillo app: …`, and the fee is the wallet's own choice: 10,009 to 10,900 umec on about 451,000 to
455,000 gas. The repo's scripts pay 0.02 umec per unit of gas but never less than the 10,000 umec floor
(`feeFor` in `deploy/lib.mjs`), which at that gas is exactly 10,000. A script could copy both, so read them
as a fingerprint, not a proof. `npm run judge` checks these six against the
chain like every other record.

The app refused two requests before any signature, because the chain's simulation said no. It showed
the contract's own reason:
- 0.25 MEC: "requested 25250000 exceeds available credit 25000000". The underwriter's cap from
  the demo run holds this ME ID at 0.25 MEC, and the 1% fee is part of the limit.
- 0.2 MEC: "pool has 10315000 idle liquidity, 20000000 requested". Since then the app's "Up to …"
  hint also counts the pool's idle money.

App bugs this found, all fixed in the same change:
1. **The connect button stayed disabled.** The extension adds `window.meWallet` after the page's
   first render. The app now keeps looking for 5 s.
2. **The result vanished after a borrow or repay.** The account reload unmounted the panel that
   held the receipt. Now it keeps the receipt on screen.
3. **The Max hint ignored pool liquidity.**
