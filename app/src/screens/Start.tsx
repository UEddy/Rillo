import { FAUCET, WALLET_STORE } from "../config";
import { href } from "../lib/hooks";

/** The no-ME-ID path. Steps match ME's faucet page (CLAUDE.md, open questions 1 and 2). */
export function Start() {
  return (
    <>
      <section class="section">
        <h1>Get a testnet ME ID</h1>
        <p class="lede">
          You don't need one to look around: scores, the pool and the recorded run all work without a wallet. To borrow or lend on testnet,
          you need desktop Chrome for the wallet extension (it comes from the Chrome Web Store), an address with a testnet ME ID, and some free test MEC.
          The steps take about five minutes; ME then sends the MEC, which can take up to two hours.
        </p>
      </section>

      <section class="section" aria-labelledby="h-steps">
        <h2 id="h-steps">Steps</h2>
        <ol class="steps">
          <li>
            <strong>Get an address.</strong> Install the{" "}
            <a href={WALLET_STORE} target="_blank" rel="noopener">
              Meta Earth Wallet
            </a>{" "}
            browser extension, create a wallet, and switch it to <strong>Testnet</strong> in its settings. Copy your address; it starts with{" "}
            <span class="mono">me1</span>.
          </li>
          <li>
            <strong>Get the ME ID.</strong> Open{" "}
            <a href={FAUCET} target="_blank" rel="noopener">
              ME's faucet page
            </a>
            , choose the <strong>Testnet ME ID</strong> tab, paste your address and apply for <strong>Advanced Verification</strong>. Rillo needs
            the advanced level. This is a test ID: ME's page says it doesn't involve real identity checks.
          </li>
          <li>
            <strong>Get test MEC.</strong> On the same page, choose the <strong>Faucet</strong> tab, paste the same address, and enter the code
            sent to your email. You get 2 MEC, once a day per address. ME says it arrives within 2 hours.
          </li>
          <li>
            <strong>Check it worked.</strong> <a href={href({ name: "score" })}>Look up your address</a>. When it shows a score and “Advanced,
            can borrow”, you're ready to <a href={href({ name: "borrow" })}>borrow</a>.
          </li>
        </ol>
      </section>

      <section class="section" aria-labelledby="h-safe">
        <h2 id="h-safe">Keep it separate</h2>
        <p>
          Use a fresh wallet for testnet. Never type the recovery phrase of a wallet that holds real money into a test setup. Test MEC has no
          value and can't be moved to mainnet.
        </p>
      </section>
    </>
  );
}
