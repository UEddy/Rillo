# 0.4.1 on chain, and a live agent line (mechain_400-1)

Rillo: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub), code 114 (0.4.1)
Main account: [me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6](https://www.explorer-testnet.me/en-US/accountDetails/me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6?netType=hub), ME ID 2612107060538; EVM sub-account [me1ca92l7k03cmqnw4u00ksq2hl2zgc828pgywwph](https://www.explorer-testnet.me/en-US/accountDetails/me1ca92l7k03cmqnw4u00ksq2hl2zgc828pgywwph?netType=hub)
Agent: [me15703aqlkxhv93uacfez403hwzpn5y2883aaplt](https://www.explorer-testnet.me/en-US/accountDetails/me15703aqlkxhv93uacfez403hwzpn5y2883aaplt?netType=hub)
Finished: 2026-12-11T09:47:40.698Z

Run by `node demo/agentline.mjs`. 0.4.0 refused an owner's own wallet as its agent only once the wallet had
linked itself; 0.4.1 also refuses the sub-account ME lists for the ME ID before it links (SECURITY.md, 0.4.1).
Then the demo agent gets a small line and keeps it, so anyone can read it with the keyless MCP server
(`node agents/mcp/server.mjs --watch me15703aqlkxhv93uacfez403hwzpn5y2883aaplt --contract me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu`).

| # | Step | Signed by | Result | Tx |
|---|------|-----------|--------|----|
| 1 | The EVM sub-account unlinks itself from Rillo | EVM sub-account (eth_secp256k1) | unlinked; ME still lists it as the ME ID's sub-account | [2256A2CF4D...](https://www.explorer-testnet.me/en-US/transactions/2256A2CF4D4B8FE84D9ABDDEB69313E3B994B3EAE3505062B3BD080B99C79470?netType=hub) |
| 2 | The main account offers its own unlinked EVM wallet an agent line | main (secp256k1) | refused: an agent cannot be its owner | [2B4FDDF0B9...](https://www.explorer-testnet.me/en-US/transactions/2B4FDDF0B9558B77FBB915E092EEF88BB02E5D5F4227E23FCB858FA069C8BCBB?netType=hub) |
| 3 | The EVM sub-account links itself again | EVM sub-account (eth_secp256k1) | linked to me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6, ME ID 2612107060538 | [08757487FD...](https://www.explorer-testnet.me/en-US/transactions/08757487FDE06417C36B08D6738791B3D170B4A2DEE53F1F08ED8AC6AEA3BC2A?netType=hub) |
| 4 | The main account offers the demo agent a line | main (secp256k1) | cap 0.1 MEC, no expiry; the agent must accept before 2026-12-11T09:57:28.000Z | [84FFB66F09...](https://www.explorer-testnet.me/en-US/transactions/84FFB66F0991D3D41D23B18960312C3129ECB8DBFA0B1A8684CD1EC5A81CBFAF?netType=hub) |
| 5 | The agent accepts with its own key | agent (secp256k1) | line live: cap 0.1 MEC on ME ID 2612107060538 | [26D738C4D0...](https://www.explorer-testnet.me/en-US/transactions/26D738C4D01C96F251023B6A47870FD4C09CF4E4B0A8C7F5ADC2A9E8E00C0B84?netType=hub) |

What the MCP server's `rillo_line_status` said right after, with no key loaded:

```
Rillo line for agent me15703aqlkxhv93uacfez403hwzpn5y2883aaplt
Owner ME ID 2612107060538: active, level 2.
Cap 0.1 MEC, outstanding 0 MEC, line room 0.1 MEC.
Owner's own available credit allows up to 0.990099 MEC (the 1% fee counts against the owner's limit).
Available to borrow now: 0.1 MEC.
The line has no expiry.
Each loan runs 10 minutes, with 5 minutes of grace; the debt is recorded on the owner's ME ID.
```
