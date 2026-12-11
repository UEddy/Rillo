# A default on one wallet freezes the whole ME ID (mechain_400-1)

Rillo: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub), code 114 (0.4.1)
ME ID 2612107060538: main account [me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6](https://www.explorer-testnet.me/en-US/accountDetails/me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6?netType=hub); linked EVM sub-account [me1ca92l7k03cmqnw4u00ksq2hl2zgc828pgywwph](https://www.explorer-testnet.me/en-US/accountDetails/me1ca92l7k03cmqnw4u00ksq2hl2zgc828pgywwph?netType=hub), signing as eth_secp256k1; AI agent [me15703aqlkxhv93uacfez403hwzpn5y2883aaplt](https://www.explorer-testnet.me/en-US/accountDetails/me15703aqlkxhv93uacfez403hwzpn5y2883aaplt?netType=hub) with an open line
Keeper agent: [me1vme9jyxeafgqksryhs0z7kqrm4l6ev3plnrcse](https://www.explorer-testnet.me/en-US/accountDetails/me1vme9jyxeafgqksryhs0z7kqrm4l6ev3plnrcse?netType=hub)
Finished: 2026-12-11T13:58:22.533Z

Run by `node demo/freeze.mjs`. Rillo keys credit by ME ID, not by wallet, so a default can't be left behind on
a wallet the person stops using. One wallet defaults; the person's other wallet and their AI agent are refused
until it is repaid, and then the record climbs back under the same rules as any other. Refused steps were
simulated first, then sent so the refusal is on chain. The demo copy's 10-minute term and 5-minute grace apply.

| # | Step | Signed by | Result | Tx |
|---|------|-----------|--------|----|
| 1 | The linked EVM wallet borrows, and doesn't pay it back | sub (eth_secp256k1) | loan 14: 0.05 MEC on ME ID 2612107060538 | [3E2B70EAA6...](https://www.explorer-testnet.me/en-US/transactions/3E2B70EAA6CBD8C70FFF2CF6BE4BA551181DDCB41903F2F52A233BE44524A3B9?netType=hub) |
| 2 | Past due and grace, the keeper agent marks it defaulted | keeper (secp256k1) | loan 14 defaulted; first-loss layer absorbs 0.05 MEC; the ME ID's tier is reset to 0 and its credit frozen | [8991F21983...](https://www.explorer-testnet.me/en-US/transactions/8991F219830A80796E86B46C2455AAE0D1279272907541E03CBBDB6274BC35CE?netType=hub) |
| 3 | The main wallet, which never missed a payment here, tries to borrow | main (secp256k1) | refused: credit is frozen for this ME ID until defaulted debt is repaid | [593ABC440B...](https://www.explorer-testnet.me/en-US/transactions/593ABC440B328421619965E6837ADFE46DFE4B303045C48B35A7AB4A023EABAE?netType=hub) |
| 4 | The ME ID's AI agent tries to borrow on its line | agent (secp256k1) | refused: credit is frozen for this ME ID until defaulted debt is repaid | [09BA1183E2...](https://www.explorer-testnet.me/en-US/transactions/09BA1183E27E9FC7ED3C21CCEE77DBD4ED6D21B1D591C2B2621825890F1534E0?netType=hub) |
| 5 | The EVM wallet repays the defaulted loan | sub (eth_secp256k1) | 0.0505 MEC; loan 14 recovered, the pool gets its money back | [26681F157B...](https://www.explorer-testnet.me/en-US/transactions/26681F157BF8A84A1EFB9A3EFC744D0ADFF17F0EB857A74E06A96A7C44F67747?netType=hub) |
| 6 | Climbing back, loan 1 of 2: the main wallet borrows half its tier-0 limit | main (secp256k1) | loan 15: 0.1 MEC | [72A26D99C1...](https://www.explorer-testnet.me/en-US/transactions/72A26D99C1BA7F1D68C462993F7833D0BA7254AC83AA4D58499BAC2D26D002B1?netType=hub) |
| 7 | Climbing back, loan 1 of 2: repaid on time | main (secp256k1) | 0.101 MEC; on time: true, promotion: promoted, tier 1, score 300 | [62D5666FD9...](https://www.explorer-testnet.me/en-US/transactions/62D5666FD925F4FF038253FF905280DEE3E57D3F6924CCE1D448E38F362A9D6E?netType=hub) |
| 8 | Climbing back, loan 2 of 2: the main wallet borrows half its tier-1 limit | main (secp256k1) | loan 16: 0.25 MEC | [6DA072BC4A...](https://www.explorer-testnet.me/en-US/transactions/6DA072BC4AFE38087009272F5A79EBDEF95F858D0CDDE311A902C7539D034136?netType=hub) |
| 9 | Climbing back, loan 2 of 2: repaid on time | main (secp256k1) | 0.2525 MEC; on time: true, promotion: promoted, tier 2, score 300 | [D8BD10677C...](https://www.explorer-testnet.me/en-US/transactions/D8BD10677C443B55FEC3935340E747499D9727A2C753F4487B89AF2D4A02159C?netType=hub) |

ME ID 2612107060538 before: tier 0, score 365, 1 default(s). After: tier 2, score 300, 2 default(s), none unpaid. The default stays on the record and keeps weighing on the score; repaying it only lifts the freeze.
