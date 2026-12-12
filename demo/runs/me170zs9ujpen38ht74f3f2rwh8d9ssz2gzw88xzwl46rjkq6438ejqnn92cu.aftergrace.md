# A promotion needs the score; a repayment after grace is a default (mechain_400-1)

Rillo: [me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu](https://www.explorer-testnet.me/en-US/accountDetails/me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu?netType=hub), code 130 (0.4.4)
First borrower: [me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6](https://www.explorer-testnet.me/en-US/accountDetails/me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6?netType=hub), ME ID 2612107060538, the lifecycle's borrower
Second borrower: [me1wg7g4kckvn6zd2rnqteln2rxstg704cdcrhx2g](https://www.explorer-testnet.me/en-US/accountDetails/me1wg7g4kckvn6zd2rnqteln2rxstg704cdcrhx2g?netType=hub), ME ID 2612117228666, from the past-grace run
Finished: 2026-12-11T20:51:50.215Z

Run by `node demo/aftergrace.mjs`. Contract 0.4.4 raises a tier only if the score can use the new tier (tier 2 and up
need 400), so a record held down by its score stops climbing. A loan its borrower repays after due + grace books a
default, the same record as a keeper marking it first, and the repayment vault takes nothing while a loan is past
grace. Refused steps were simulated first, then sent so the refusal is on chain. The demo copy's 10-minute term and
5-minute grace apply.

| # | Step | Signed by | Result | Tx |
|---|------|-----------|--------|----|
| 1 | The deployer sends the first borrower gas money | deployer (secp256k1) | 0.01 MEC | [00B9094223...](https://www.explorer-testnet.me/en-US/transactions/00B9094223F0C5C5BC175F539DD280DD3FC8A77AE649E1C9D9849D3741955911?netType=hub) |
| 2 | The second ME ID borrows a small loan and leaves it unpaid | borrower2 (secp256k1) | loan 22: 0.02 MEC | [BE316C6943...](https://www.explorer-testnet.me/en-US/transactions/BE316C6943BBC917FF58257EE403ECCAC7193FC09736DE668F2CA4472EC64011?netType=hub) |
| 3 | The first borrower (tier 2, score 300) borrows half the limit the score allows | borrower (secp256k1) | loan 23: 0.25 MEC | [77C9DF2031...](https://www.explorer-testnet.me/en-US/transactions/77C9DF2031F0DAE3FB94057BFF1594B6BEE69B4141BD5D25AD5F5D2E124DCA09?netType=hub) |
| 4 | Repaid on time after the minimum age, with the score still under 400 | borrower (secp256k1) | loan 23: 0.2525 MEC; on time: true, promotion: score, tier 2, score 300 | [70F4AA1517...](https://www.explorer-testnet.me/en-US/transactions/70F4AA151737AC7290F6E5C5BF7C794971B2216F4B4C44A30771DA3BA6B08E76?netType=hub) |
| 5 | Past due + grace: the second ME ID tries to fill its repayment vault | borrower2 (secp256k1) | refused: loan 22 of this ME ID is past due and grace: repay it before borrowing again | [8C9D393C7F...](https://www.explorer-testnet.me/en-US/transactions/8C9D393C7FF361BF9A7D37671780DA02AA4A69AF355F4DFA48B0CF8906BD0839?netType=hub) |
| 6 | The second ME ID repays the small loan itself, late, after grace | borrower2 (secp256k1) | loan 22: 0.0202 MEC; on time: false, default booked, tier 0, score 370 | [2EA16BC316...](https://www.explorer-testnet.me/en-US/transactions/2EA16BC316D109A82F8A2604BE12259B7A549B6274E3A65EF591CE4F99D7B85A?netType=hub) |

Read from the chain (the credit query) before and after the run:

- ME ID 2612107060538: tier 2, score 300, limit 0.5 MEC, 2 default(s), frozen false at the start; tier 2, score 300, limit 0.5 MEC, 2 default(s), frozen false at the end.
- ME ID 2612117228666: tier 0, score 520, limit 0.2 MEC, 0 default(s), frozen false at the start; tier 0, score 370, limit 0.1 MEC, 1 default(s), frozen false at the end.

The second ME ID's limit of 0.1 MEC at the end is the underwriter's cap, not the ladder: the scheduled agents run
(GitHub Actions run 48872748531) lowered it at 20:49:33, while loan 22 was past due, two minutes before the repayment.
That transaction (8946BE0D53…) is not one of this run's; it is listed, with its link, in `.agents.md`.
