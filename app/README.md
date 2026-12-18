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
- **While it's empty**, the app runs on a typed mock. A "Sample data" chip in the header says so on
  every screen, and nothing can be signed.
- **When it's set**, every figure is read live from the testnet LCD in the visitor's browser.
- `VITE_RILLO_CONTRACT=me1… npm run build` overrides it for local testing.

Every network URL in `src/config.ts` is confirmed against ME's own sources (CLAUDE.md rule 10),
and the file says where each was confirmed. `REPO` is Eddy's own repository, not an ME URL.

## The ME Pass mini-app

`npm run build:mepass` builds the same app as an ME Pass mini-app and packs
`release/rillo-mepass-<version>.zip` for ME's Open Platform (5 MB limit). It's read-only: the
visitor's own record from the address ME Pass shows, plus the pool and the run. Research, the
registration steps and what Eddy must do in ME Pass are in [MINIAPP.md](MINIAPP.md).

Tests: `npm run test:terms` (the Pool screen's real-terms calculator against the README's numbers),
`npm run test:reminder` (the in-app loan reminder picks the most urgent loan: frozen, past grace, late, due soon), `npm run test:format` (no amount formatter handed to `.map()` by reference: the index would land in its decimals),
`npm run test:mepass` (bridge and packer), then `node scripts/test-mepass-e2e.mjs` (the
package in Chromium from a file URL, with a fake ME Pass host).

## Screens and URLs

One static `index.html`. Every screen has a real URL: `./`, `?v=score&a=me1…`, `?v=pool`,
`?v=run`, `?v=borrow`, `?v=lend`, `?v=start`, `?v=faq`. Clicks are handled in the page with
`history.pushState`, so any static host works with no rewrites. `?mock=1` forces sample data, and
old `#/…` links still open.

Brand, palette, type and motion: [BRAND.md](BRAND.md).

## Where the data comes from

- **Contract reads:** `/cosmwasm/wasm/v1/contract/<addr>/smart/<query>` on the testnet
  LCD. The LCD sends `Access-Control-Allow-Origin: *` for GET, and for POST with
  `Content-Type` (checked on `/simulate`), so there's no backend.
- **ME IDs:** `/metaearth/did/did?address=`, the same lookup the contract makes.
- **The recorded run:** the contract's transactions filtered by the memo
  `rillo demo: <step>` that `demo/run.mjs` writes.
- **Last promotion, lender earnings:** event searches on `wasm.did` and `wasm.lender`.
- **Fixed deposits:** `/metaearth/wstaking/fixed_deposit_by_acct/<address>/NOT_EXPIRED`, then
  `/metaearth/wstaking/fixed_deposit_for_sct_prompt/<id>` for each one: on med v2.0.20 a contract can
  read only deposits that route finds (SECURITY.md, Known limit 13)
  (me-hub `proto/metaearth/wstaking/query.proto`).
- **Types:** `src/contract/types.ts` is generated from the contract's JSON schema
  (`npm run types`, after `cargo run --bin schema` in `contracts/rillo-credit`). The
  mock uses the same types.

## Signing

- **Meta Earth Wallet (`window.meWallet`), primary. Tested end to end on testnet.**
  - On 2026-12-10, ME's own extension (3.5.10) signed three borrows and three repays from this app
    against the live demo copy. The hashes and how it ran are in
    [`demo/runs/wallet-e2e.md`](../demo/runs/wallet-e2e.md).
  - The requests follow the extension's own validation: `requestTransaction` with
    `transactionType: "ContractExecution"`, string fields only, and `msg` and `funds` as JSON
    strings. `scripts/test-mewallet.mjs` replays those rules against the app's adapter.
  - The extension signs with secp256k1 (`SIGN_MODE_DIRECT`), sends the transaction through ME's
    backend, and answers `{ txHash }`. The app then waits for the block and shows the contract's
    result with an explorer link.
  - The extension doesn't tell pages which network it's on, so the app tells users to switch it to
    Testnet (click the avatar, then Switch Network).
  - Its import screen takes 12-word phrases only. A 24-word key can be imported as a private key
    with the Sha256 address type, which gives the same `me1…` address as CosmJS and Keplr.
- **Keplr, fallback.**
  - It suggests `mechain_400-1` with coin type 118 (plain secp256k1, which me-hub accepts).
  - It signs with `signDirect` and broadcasts through the LCD.
  - Not tested with a real Keplr install.
- **Before any signature**, the app encodes the exact `MsgExecuteContract` and simulates it against
  the chain. It shows what will happen from the contract's own response. A refusal shows the
  contract's reason and how to fix it. For example, the pool has too little free to lend, or the
  amount plus the fee is over the limit. Nothing is signed then.

## Quality checks and measured results

Measured 2026-11-29 on the mock build, after the round 4 landing page (the story and the motifs).

| Check | Budget | Result | Script |
|---|---|---|---|
| Initial JS (gzip) | ≤ 60 KB | 50.3 KB on 2026-12-11 (38.6 KB on 2026-11-29), including Borrow and Lend and the pay-later card | `npm run build` |
| Transaction encoding (gzip) | lazy | 16.9 KB, loaded when idle or on Check | |
| CSS (gzip) | ≤ 12 KB | 8.1 KB | `npm run build` |
| Fonts | ≤ 90 KB | 24.8 KB (Manrope, one Latin variable WOFF2, preloaded) | |
| LCP, throttled phone | ≤ 2.0 s | 1.69 to 1.99 s on most screens (landing 1.77 to 1.86 s); the score pages measure 2.02 to 2.07 s, just over | `scripts/perf.mjs` |
| Layout shift (CLS) | 0 | 0 on every screen (0.0001 to 0.0008 on some landing runs, as the font file lands) | `scripts/perf.mjs` |
| Frames, 4× CPU, 360 px | 60 fps | the Before on load, the Shift's sequence and scrolling the pool scene: median and p95 16.7 to 16.8 ms. The one long frame is the page booting, before anything moves; the After sections render on the first scroll, in the Shift's opening beat of silence (one 50 to 67 ms frame in some runs) | `scripts/fps.mjs` |
| axe-core 4.14 (WCAG 2.2 AA + best practice), light and dark, 360 and 1280 px, every screen | 0 | 0 violations | `scripts/a11y.mjs` |
| Horizontal overflow at 360 px | none | none | `scripts/shots.mjs` |

The throttled profile is 4× CPU slowdown, DevTools "Fast 3G" (562.5 ms RTT, 1.44 Mbps), and
360×780 at DPR 2. The sample data adds 120 ms to every read, to stand in for the network.

- **Screenshots:** `node scripts/shots.mjs`, plus `--dark`. Every screen at 360 and 1280 px.
- **Landing video:** `node scripts/video.mjs`, which writes `landing-1440.webm`,
  `landing-390.webm` and `landing-360.webm`: the Before held, the Shift played out, then each
  After section with a pause to read (about 29 s each).
- Both write to `shots/`, which isn't committed.

### Font fallback metrics

Measured in Chromium with canvas `measureText` at 100 px on the same sample sentence.

| Fallback face | size-adjust | ascent-override | descent-override |
|---|---|---|---|
| Manrope vs Arial / Liberation Sans (metric-compatible) | 102.7% | 104.2% | 29.2% |

## Hosting (zero spend; Eddy decides)

- **GitHub Pages** (`.github/workflows/app.yml`): builds on every change and deploys from
  `main` only when the repository is public. GitHub's plans page lists Pages for
  private repositories only under paid plans (Pro, Team). GitHub Free has "GitHub Pages
  in public repositories" (docs.github.com/en/get-started/learning-about-github/githubs-plans).
  Live at https://ueddy.github.io/Rillo/ since 2026-12-11 (the path is case-sensitive). Every push to
  `main` that touches `app/` redeploys it. No secrets are used.
- **Cloudflare Pages** (free plan: 500 builds a month, 20,000 files a site, per
  developers.cloudflare.com/pages/platform/limits/): connect the repository in
  Cloudflare's dashboard with these settings:
  - root `app`,
  - build `npm ci && npm run build`,
  - output `dist`.

  No secret goes in the repository. Cloudflare's docs pages that were read don't say
  whether a *private* GitHub repository can be connected on the free plan, so that is
  unverified.
- **Vercel Hobby:** the experience link. Live at https://tryrillo.vercel.app/ since 2026-12-12, set up by
  Eddy in Vercel's dashboard (same settings as above: root `app`, build `npm ci && npm run build`, output
  `dist`; no secrets). On 2026-12-12 it served the same build as GitHub Pages (identical asset hashes) and
  read the live testnet LCD in a browser. Whether it redeploys on every push depends on the project's Git
  settings in Vercel. Its plan page doesn't state the commercial-use terms, so those are unverified.
