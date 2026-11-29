import { FAUCET, WALLET_STORE } from "../config";
import { href } from "../lib/hooks";

/** The no-ME-ID path. Steps match ME's faucet page (CLAUDE.md, open questions 1 and 2). */
export function Start() {
  return (
    <div class="page">
      <div class="wrap">
        <h1>Get a testnet ME ID</h1>
        <p class="lead" style={{ marginTop: 12 }}>
          Five minutes of steps on desktop Chrome. ME then sends the test MEC within two hours.
        </p>
        <ol class="steps measure" style={{ marginTop: 48 }}>
          <li>
            <span>
              <b>Install ME's wallet</b>
              <a href={WALLET_STORE} target="_blank" rel="noopener">
                Meta Earth Wallet
              </a>{" "}
              from the Chrome Web Store. Create a wallet, switch it to Testnet, copy your me1 address.
            </span>
          </li>
          <li>
            <span>
              <b>Get the ME ID</b>
              On{" "}
              <a href={FAUCET} target="_blank" rel="noopener">
                ME's faucet page
              </a>
              , open the Testnet ME ID tab and apply for Advanced. It's a test ID with no real identity check.
            </span>
          </li>
          <li>
            <span>
              <b>Get test MEC</b>
              Same page, Faucet tab, same address, then the code from your email. 2 MEC a day.
            </span>
          </li>
          <li>
            <span>
              <b>Check it worked</b>
              <a href={href({ name: "score" })}>Look up your address</a>. Once it shows a score, you can{" "}
              <a href={href({ name: "borrow" })}>borrow</a>.
            </span>
          </li>
        </ol>
        <p class="small muted measure" style={{ marginTop: 32 }}>
          Use a fresh wallet for testnet. Test MEC has no value.
        </p>
      </div>
    </div>
  );
}
