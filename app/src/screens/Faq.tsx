import { TERMS } from "../contract/terms";
import { href } from "../lib/hooks";

// Real settings: deploy/instantiate.testnet.json. The live demo copy is shortened
// (deploy/instantiate.demo.json) and the answers say so where it matters.
export function FaqList() {
  return (
    <dl class="faq">
      <div>
        <dt>What is Rillo?</dt>
        <dd>A lending pool on ME Network. It lends small amounts to people with a verified ME ID, and to AI agents they vouch for. Your repayment record sets your limit.</dd>
      </div>
      <div>
        <dt>Why does it need an ME ID?</dt>
        <dd>One person, one record. The contract checks the ME ID on chain, so a fresh wallet can't walk away from a default, and the score follows the person.</dd>
      </div>
      <div>
        <dt>How does my limit grow?</dt>
        <dd>
          Four tiers: 5, 20, 50 and 150 USDT. You move up one when you repay on time a loan that used half your limit or more and stayed open 7
          days, at least 7 days after your last step up, with no other loan past its grace period. Tiers 2 and 3 also need a score of 400:
          below that your limit stays at tier 1's. A late payment drops a tier; a default sends you back to tier 0, and so does repaying after
          the 7 days' grace. A locked ME fixed deposit adds 30 to the score while ME holds it. The live testnet demo
          lends test MEC instead: 0.2, 0.5, 1 and 2 MEC, with minutes in place of days, so a whole run fits in half an hour.
        </dd>
      </div>
      <div>
        <dt>What does a loan cost?</dt>
        <dd>1% of the amount, due with it after 14 days. That's about 26% a year. Each transaction also pays ME Network's own fee, about 0.0001 to 0.0003 MEC.</dd>
      </div>
      <div>
        <dt>Who pays if a loan isn't repaid?</dt>
        <dd>
          First-loss lenders, up to everything in their layer. Senior lenders lose money only when a default is bigger than that whole layer.
          For taking the hit first, first-loss earns three times senior's share of fees. <a href={href({ name: "pool" })}>See the pool</a>
        </dd>
      </div>
      <div>
        <dt>What's an agent line?</dt>
        <dd>A cap you set for an AI agent to borrow on your behalf, closed whenever you like. The agent receives the money; the debt stays on your ME ID.</dd>
      </div>
      <div>
        <dt>Testnet or mainnet?</dt>
        <dd>
          Testnet only for now, on ME Hub's mechain_400-1, lending test MEC: it's free from ME's faucet and has no value. On mainnet, Rillo
          plans pools in {TERMS.mainnetAssets.join(" and ")}, both tokens ME Hub's bridge already registers; it isn't deployed there yet.{" "}
          <a href={href({ name: "start" })}>Get a testnet ME ID</a>
        </dd>
      </div>
      <div>
        <dt>Is it safe?</dt>
        <dd>
          Rillo is unaudited, so use test MEC only. It never asks for your recovery phrase. Every action is signed in your own wallet, after
          Rillo shows what the contract will do.
        </dd>
      </div>
    </dl>
  );
}

export function Faq() {
  return (
    <div class="page">
      <div class="wrap">
        <h1>Questions</h1>
        <div style={{ marginTop: 40 }}>
          <FaqList />
        </div>
      </div>
    </div>
  );
}
