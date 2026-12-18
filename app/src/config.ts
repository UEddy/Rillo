// Every network setting the app uses, in one place.
//
// DEPLOYED_CONTRACT below is the one setting to change after Eddy deploys the
// demo copy (`node deploy/deploy.mjs deploy/instantiate.demo.json` prints it).
// While it is empty the app runs on the typed mock and labels every mock figure.
//
// Every URL below is confirmed against ME's own sources (CLAUDE.md rule 10):
// - LCD and RPC: me-docs docs/development-guides/for-developers.md
// - testnet explorer: the faucet page's test_explorer_url and the Meta Earth
//   Wallet extension's config; link formats from the extension's own code
//   (/<lang>/transactions/<hash>?netType=hub, /<lang>/accountDetails/<address>)
// - faucet: me-docs node.md and testnet-node-setup-guide.md

/** The demo copy's address. Paste it here after deploying (the one setting). */
const DEPLOYED_CONTRACT = "me170zs9ujpen38ht74f3f2rwh8d9ssz2gzw88xzwl46rjkq6438ejqnn92cu";
// VITE_RILLO_CONTRACT overrides it for local testing only.
export const RILLO_CONTRACT: string = (import.meta.env.VITE_RILLO_CONTRACT as string | undefined) || DEPLOYED_CONTRACT;
/**
 * The recorded run's borrower on the demo copy (demo/runs/<contract>.md), so "Try" shows at once
 * instead of after the run's transactions load. Empty for any other contract.
 */
export const RUN_BORROWER = RILLO_CONTRACT === DEPLOYED_CONTRACT ? "me1fpcsz0ldu7wy3wqf2jk5u6hzsatrqrqrmkaus6" : "";
/** The first record the landing page opens: a new ME ID that climbed tier 0 to 3 with three on-time loans (demo/climb.mjs). */
export const CLIMB_BORROWER = RILLO_CONTRACT === DEPLOYED_CONTRACT ? "me1gsajfkrm52esqky8n38rf5le5kj8puzsaklt73" : "";
/**
 * A sample shop's pay-later contract that decides with this contract's records (contracts/rillo-paylater,
 * demo/runs/<contract>.paylater.md): the Score screen asks it, live, what it would front. Empty for any other contract.
 */
export const PAYLATER_SHOP = RILLO_CONTRACT === DEPLOYED_CONTRACT ? "me1q8afd22a4xc8cquen7zlzpuy8tqw0h63d0r38j45w5q5yl5wd09s3gtnmp" : "";
/** The recorded run's lender (steps 9 and 10), for Lend's read-only "Look without a wallet". */
export const RUN_LENDER = RILLO_CONTRACT === DEPLOYED_CONTRACT ? "me1pvkzqy7h2c35ttpj077qlsfszym2mx70tq9ey5" : "";

export const CHAIN_ID = "mechain_400-1";
export const LCD = "https://beta-hub-1317.explorer-testnet.me";
export const RPC = "https://beta-hub-26657.explorer-testnet.me";
export const EXPLORER = "https://www.explorer-testnet.me";
export const FAUCET = "https://www.mec.me/en-US/faucet";
export const WALLET_STORE =
  "https://chromewebstore.google.com/detail/meta-earth-wallet/baokghoddjopfpobfonciijjedpfbnfc";

/** ME Network's site, for the footer credit (resolves to /en-US, checked 2026-11-29). */
export const ME_SITE = "https://www.mec.me/en-US";
/** Rillo's source. Eddy's own repository (not an ME URL); private until he makes it public. */
export const REPO = "https://github.com/UEddy/Rillo";

export const DENOM = "umec";
export const DECIMALS = 8;
export const SYMBOL = "MEC";
export const BECH32_PREFIX = "me";
/** me-hub rejects any tx paying less than this (app/ante/fee_deduct.go:27). */
export const MIN_FEE_UMEC = 10_000n;
export const GAS_PRICE_UMEC = 0.02;

export const txLink = (hash: string) => `${EXPLORER}/en-US/transactions/${hash}?netType=hub`;
export const accountLink = (addr: string) => `${EXPLORER}/en-US/accountDetails/${addr}`;

/** Mock when no contract is set, or when the URL asks for it (?mock=1). */
export function isMock(): boolean {
  if (!RILLO_CONTRACT) return true;
  try {
    return new URLSearchParams(window.location.search).get("mock") === "1";
  } catch {
    return false;
  }
}
