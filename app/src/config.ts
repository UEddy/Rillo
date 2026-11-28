// Every network setting the app uses, in one place.
//
// RILLO_CONTRACT is the one setting to change after Eddy deploys the demo copy
// (`node deploy/deploy.mjs deploy/instantiate.demo.json` prints it). It can also
// be set at build time with VITE_RILLO_CONTRACT. While it is empty the app runs
// on the typed mock and labels every mock figure.
//
// Every URL below is confirmed against ME's own sources (CLAUDE.md rule 10):
// - LCD and RPC: me-docs docs/development-guides/for-developers.md
// - testnet explorer: the faucet page's test_explorer_url and the Meta Earth
//   Wallet extension's config; link formats from the extension's own code
//   (/<lang>/transactions/<hash>?netType=hub, /<lang>/accountDetails/<address>)
// - faucet: me-docs node.md and testnet-node-setup-guide.md

export const RILLO_CONTRACT: string = (import.meta.env.VITE_RILLO_CONTRACT as string | undefined) ?? "";

export const CHAIN_ID = "mechain_400-1";
export const LCD = "https://beta-hub-1317.explorer-testnet.me";
export const RPC = "https://beta-hub-26657.explorer-testnet.me";
export const EXPLORER = "https://www.explorer-testnet.me";
export const FAUCET = "https://www.mec.me/en-US/faucet";
export const WALLET_STORE =
  "https://chromewebstore.google.com/detail/meta-earth-wallet/baokghoddjopfpobfonciijjedpfbnfc";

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
