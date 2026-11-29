# Rillo web app

The public product page: check any credit score, see the pool and who pays in a
default, follow the recorded run, and (with a wallet) borrow and lend on ME Hub
testnet. No signup. Design rationale is in [DESIGN.md](DESIGN.md).

## Run it

Run these on Eddy's machine or in CI. Node 22:

```sh
cd app
npm ci
npm run dev        # http://localhost:5173
npm run build      # type-check + production build into dist/
npm run preview    # serve dist/ on http://localhost:4173
```

## The one setting

`DEPLOYED_CONTRACT` in `src/config.ts` is the demo copy's address.
- **While it's empty**, the app runs on a typed mock. A banner on every page, the header
  status and a "Sample" tag on each screen say so, and nothing can be signed.
- **When it's set**, every figure is read live from the testnet LCD in the visitor's
  browser.
- `VITE_RILLO_CONTRACT=me1… npm run build` overrides it for local testing.

Every network URL in `src/config.ts` is confirmed against ME's own sources (CLAUDE.md
rule 10), and the file says where each was confirmed.

## Where the data comes from

- **Contract reads:** `/cosmwasm/wasm/v1/contract/<addr>/smart/<query>` on the testnet
  LCD. The LCD sends `Access-Control-Allow-Origin: *` for GET, and for POST with
  `Content-Type` (checked on `/simulate`), so there's no backend.
- **ME IDs:** `/metaearth/did/did?address=`, the same lookup the contract makes.
- **The recorded run:** the contract's transactions filtered by the memo
  `rillo demo: <step>` that `demo/run.mjs` writes.
- **Last promotion, lender earnings:** event searches on `wasm.did` and `wasm.lender`.
- **Fixed deposits:** `/metaearth/wstaking/fixed_deposit_by_acct/<address>/NOT_EXPIRED`
  (me-hub `proto/metaearth/wstaking/query.proto`).
- **Types:** `src/contract/types.ts` is generated from the contract's JSON schema
  (`npm run types`, after `cargo run --bin schema` in `contracts/rillo-credit`). The
  mock uses the same types.

## Signing

- **Meta Earth Wallet (`window.meWallet`), primary.** The requests follow the extension's
  own validation (version 3.5.10, read from its code): `requestTransaction` with
  `transactionType: "ContractExecution"`, string fields only, and `msg` and `funds` as
  JSON strings. `scripts/test-mewallet.mjs` replays those rules against the app's adapter.
  The extension doesn't tell pages which network it's on. So the app tells users to
  switch it to Testnet, and after sending it checks for the transaction on testnet.
- **Keplr, fallback.** It suggests `mechain_400-1` with coin type 118 (plain secp256k1,
  which me-hub accepts), signs with `signDirect`, and broadcasts through the LCD.
- **Before any signature**, the app encodes the exact `MsgExecuteContract`, simulates it
  against the chain, and shows what will happen from the contract's own response. A
  refusal shows the contract's reason and how to fix it. This was tested live against a
  testnet contract, both from an account with a public key and from one without.
- **Not yet tested end to end:** a real signature from either wallet. Nothing has been
  deployed.

## Quality checks and measured results

Measured 2026-11-28 on the mock build.

| Check | Budget | Result | Script |
|---|---|---|---|
| Initial JS (gzip) | ≤ 60 KB | 24.3 KB | `npm run build` |
| CSS (gzip) | ≤ 12 KB | 3.8 KB | `npm run build` |
| Fonts | ≤ 90 KB | 87 KB (two Latin WOFF2, preloaded) | |
| Wallet code | lazy | 5.1 KB gzip on Borrow and Lend; transaction encoding (16.9 KB) loads when the page is idle or on Check | |
| First paint and LCP, throttled phone | ≤ 2.0 s | LCP 1.71 to 1.75 s on home, pool, run, start and a tier-1 score; 1.99 to 2.00 s on the frozen score (more rows; the mock adds 120 ms per read). Borrow and Lend 1.68 to 1.73 s (their headings render from the main bundle) | `scripts/perf.mjs` |
| Layout shift (CLS) | 0 | 0 on every screen | `scripts/perf.mjs` |
| Long tasks | | under 50 ms total per screen | `scripts/perf.mjs` |
| axe-core 4.14 (WCAG 2.2 AA + best practice), light and dark, 360 and 1280 px | 0 | 0 violations | `scripts/a11y.mjs` |
| Keyboard | | skip link first, focus ring on every stop, focus moves to the new page's heading after navigation | manual + Playwright |
| Horizontal overflow at 360 px | none | none | `scripts/shots.mjs` |

The throttled profile is 4× CPU slowdown, DevTools "Fast 3G" (562.5 ms RTT,
1.44 Mbps), and 360×780 at DPR 2. Screenshots of every screen at 360 and 1280 px, light
and dark, come from `node scripts/shots.mjs` (output in `shots/`, not committed).

### Font fallback metrics

Measured in Chromium with canvas `measureText` at 100 px on the same sample sentence.

| Fallback face | size-adjust | ascent-override | descent-override |
|---|---|---|---|
| Instrument Sans vs Arial / Liberation Sans (metric-compatible) | 101.1% | 95.9% | 24.7% |
| Newsreader vs Times New Roman / Liberation Serif (metric-compatible) | 105.3% | 70.3% | 25.6% |

For Noto Serif (Android) these values are approximate: it isn't installed here to
measure.

## Hosting (zero spend; Eddy decides)

- **GitHub Pages** (`.github/workflows/app.yml`): builds on every change and deploys from
  `main` only when the repository is public. GitHub's plans page lists Pages for
  private repositories only under paid plans (Pro, Team). GitHub Free has "GitHub Pages
  in public repositories" (docs.github.com/en/get-started/learning-about-github/githubs-plans).
  The repository is private today, so the deploy job is skipped. No secrets are used.
- **Cloudflare Pages** (free plan: 500 builds a month, 20,000 files a site, per
  developers.cloudflare.com/pages/platform/limits/): connect the repository in
  Cloudflare's dashboard with these settings:
  - root `app`,
  - build `npm ci && npm run build`,
  - output `dist`.

  No secret goes in the repository. Cloudflare's docs pages that were read don't say
  whether a *private* GitHub repository can be connected on the free plan, so that is
  unverified.
- **Vercel Hobby:** its plan page doesn't state the commercial-use or private-repository
  terms, so it is unverified. Not recommended until those are checked.
