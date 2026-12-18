# Rillo inside ME Pass: research and the mini-app build

Researched 2026-11-30 from ME's own sources only:
- **ME's Open Platform docs,** five articles at `https://mepassportal-open.mec.me/en-US/docs/article_1`
  to `article_5`. Each was read live; the update dates are unchanged since 2026-11-27:
  1. Operating Guide, updated 2026-05-19
  2. Unified JSBridge Integration Guide, updated 2026-05-10
  3. Mini App Host Framework Overview, updated 2026-06-05
  4. Mini App Host Integration Guide, updated 2026-06-05
  5. Authorization API, updated 2026-08-01

  Cited here by content. In the portal's page data, `article_3_title` reads "Mini App Host
  Integration Guide", but `article_3_content` is the Framework Overview ("1. Framework Definition").
  `article_4` is the reverse ("1. Integration Goals"). "Framework Overview §n" and "Integration
  Guide §n" below follow the content.
- **The Open Platform portal's own code** (`mepassportal-open.mec.me/_next/static/...`): the
  console's app, configuration and version forms, and its constants module.
- **me-hub** at `1e9eff8` (mainnet's commit).
- **The live testnet LCD.**

**What could not be read.** The ME Pass phone app's own code. ME's site links only to the App Store
and Google Play (`www.mec.me` bundle: `apps.apple.com/us/app/me-pass-meta-earth-wallet/id6475705957`,
`play.google.com/store/apps/details?id=com.xd.metapass`), so there's no ME-hosted package to read. The
"ME Pass" browser extension the same bundle links (`ifedpjnndppciiodbhmaohidoocmiomp`) is withdrawn:
its store page now reads "empty-title" and Google's update server returns nothing. Anything that only
the phone app decides is marked **unverified** below.

## 1. What a mini-app is technically

**An H5 page that ME Pass loads into its WebView.**
- **Docs.** "An H5 mini app framework that runs inside a host container", with "H5 as the page
  carrier, a host container as the runtime environment, and JSBridge as the capability channel"
  (Framework Overview §1). The hosts are iOS, Android and a Flutter WebView (§2.1).
- **Delivery, in the docs.** A version is either "file loading" (upload a zip) or "service loading"
  (enter a service address) (Operating Guide §5.4).
- **Delivery, in the portal's code (more precise than the docs).**
  - The app configuration has `launchType` FILE or SERVER (`cZ = {FILE, SERVER}`).
  - The version form has a single package field: a `.zip` upload (`accept: ".zip"`, `maxCount: 1`).
    It has no URL field, so where a SERVER-type app enters its address isn't visible
    (**unverified**).
  - **Size:** at most **5,242,880 bytes (5 MB)** for a developer account, 10 MB for an official one
    (constants `_d = 5242880`, `EN = 0xa00000`; the error text is "uploadVersionTip").
  - **Upload:** the portal renames the zip `<appCode>__V<version>__[debugger__]<time>.zip` and
    uploads it encrypted to ME's own file store (`/file/r2/uploadFileEncrypted`). ME hosts the
    files; we don't.
  - **Version number:** X.Y.Z, each part 1 to 9999, greater than the last; the note is at most
    200 characters (Operating Guide §5.4, matching the form's `maxLength: 200`).
- **Zip layout: undocumented.** The JSBridge guide's own methodId code reads the route from
  `location.href.split('.html#')`, which suggests ME's mini-apps are an `.html` file with hash routes.
  Rillo's zip puts `index.html` at the root and keeps every path relative.
- **HTTPS and domains.**
  - **The callback address** must be HTTPS, publicly reachable and at most 100 characters
    (Operating Guide §5.3; the form's `maxLength: 100`).
  - **Where it's used:** the callback is where the Authorization API delivers its `accessToken`
    (Authorization API §6). Rillo doesn't use that API (see §2).
  - **Doc versus code:** the docs say the callback can't be empty, but for a MINI_PROGRAM app the
    portal's code puts no required rule on it. Expect to give one anyway.
  - **No domain rules:** no rule about the mini-app's own domain appears in the docs or the portal.
- **GitHub Pages: not needed, and not the route the portal shows.**
  - With FILE loading, ME stores and serves the zip.
  - If a SERVER URL turns out to be accepted, a GitHub Pages URL is HTTPS and would qualify, but
    Pages needs a public repository on the free plan.

## 2. JSBridge calls that need no special approval

- **The standard set.** The guide lists 16 methods as "the following methods are standard JSBridge
  capabilities available to every mini app" (JSBridge §3). That set includes `getUserInfo`,
  `openLink`, `closeMiniApp`, `shareLink` and `sendAuthSign`.
- **The caveat for signing.** The Integration Guide separates "standard capabilities" from
  "conditionally supported capabilities" (§3.3). It says: "do not assume that signing,
  confirmation, special navigation, or customer-service handoff capabilities can be enabled
  directly for every project." Signing is therefore treated as needing ME's say-so.
- **What `getUserInfo` returns** (JSBridge §5.1):
  - `result`, `token`, `way` (`ANDROID` | `IOS`), `langH5`, **`address`** ("User's ME address"),
  - `nation?`, `authNation?`, **`authStatus?`** ("such as ADVANCED_AUTH"), `inviteCode?`, `level?`.
- **The status values.** The portal's own code lists three: `NO_AUTH`, `NORMAL_AUTH`, `ADVANCED_AUTH`.
  The testnet faucet's KYC form uses the same names, with ADVANCED = KYC level 2 (the faucet's `/faucet/kyc/info` matched the chain for each level checked).
- **Which network the address belongs to: not stated.** The result has no chain id or network
  field. Treat it as the user's mainnet address (§5).
- **The Authorization API is a different thing.** It's a server-to-server login whose payload
  carries personal data (Authorization API §7). Rillo never calls it. `getUserInfo` gives the
  address with no server and no secret key.

## 3. Can the page fetch the testnet LCD?

**From what can be checked, yes. ME Pass's own WebView rules are unverified.**
- **ME's docs.** None of the five articles mentions a Content Security Policy, a request
  allow-list or a network restriction for mini-app pages. The guide expects pages to call their own
  backends from the service layer (Framework Overview §4.7; Integration Guide §1).
- **The portal's code.** It has one domain allow-list (`mec.me`, `*.mec.me`, `meuat.xyz`,
  `*.meapi.world`, the app stores, ...). That list is the portal's own safe-navigation check for links
  in its pages, not a rule for mini-apps.
- **The LCD, checked live 2026-11-30.** It answers `Access-Control-Allow-Origin: *` for the
  `null`, `file://` and any https origin, on success, on error (400/500) and on the preflight.
- **Chromium, checked with Playwright.** A page loaded from `file://` (an opaque origin, the
  strictest way the zip could be served) fetched `blocks/latest` from the testnet LCD:
  `mechain_400-1`, height 5,591,617. The packaged mini-app read the live block the same way
  ("Testnet · block 5,591,745").
- **What a file page can't do.** Chromium blocks module scripts, `crossorigin` stylesheets and
  fonts from a `file://` page: the first package rendered nothing. The mini-app build therefore ships:
  - one classic deferred script,
  - plain stylesheet links,
  - the font inlined.

  The same zip works over https, a local server or a file URL (`vite.config.ts`).
- **Still unverified until a phone test:**
  - whether ME Pass adds a CSP or blocks outside hosts;
  - whether iOS's WKWebView, which is stricter with file URLs than Chromium, needs more.

## 4. Registration, review and testing before approval

**Steps** (Operating Guide §3 and §5; field rules from the portal's forms):

| # | Step | Who | Where |
|---|---|---|---|
| 1 | Install ME Pass and create or import a wallet. Use a dedicated development address (§5.2 note), never the deployer's phrase | **Eddy, on his phone** | ME Pass app |
| 2 | Log in to the portal: on the login page choose "Log in with ME Pass", scan the QR code with ME Pass and confirm (§5.1) | **Eddy, phone + browser** | `https://mepassportal-open.mec.me/en-US/login` |
| 3 | Developer verification: confirm the ME Pass identity and address, then fill the profile ("nickname / name, contact information, region"). Takes "immediate ~ 1 business day" (§3, §5.2) | **Eddy** (it's his personal data, given to ME, never to Rillo) | portal |
| 4 | Create the app: type Mini Program; name (unique), description, logo (512×512 PNG, JPG/PNG only, ≤ 2 MB); business type Finance; entity (≤ 60 characters); development capability; role; reason (≥ 10 characters) (§5.3) | Eddy | portal |
| 5 | Configuration: launch type FILE; theme; callback URL (HTTPS, ≤ 100 characters); experience members: up to 10 `me1` addresses, no duplicates, defaulting to the developer's own address (form code: `e.length >= 10`) | Eddy | portal |
| 6 | Development version: upload `release/rillo-mepass-<version>.zip` with a note. A development version doesn't go to review | Eddy | portal, Version Management |
| 7 | Test on the phone as an experience member: "they can verify the mini-program in the development version or the version pending release" (§5.3) | Eddy + up to 9 others | ME Pass app |
| 8 | Official version: submit for review with compliance materials (whitepaper, contract address, audit report, disclaimer; PDF recommended). "Expected to be reviewed within 1-5 business days". Nothing new can be added while a version is under review (§5.5) | Eddy | portal |

**Review criteria** (§5.5, "examples; subject to the platform actual rules"):
- the name, description and logo are compliant and non-infringing;
- the callback is reachable;
- the integration meets the docs, and the version content loads;
- the compliance materials are in.

**Answered by Eddy's own application (2026-12-11):** the app record itself goes to review first
("After submission, the app enters the review queue", §5.3), quoted at up to 5 business days, so the
development version can be uploaded only after that (by about 2026-12-18).

**Unverified:**
- whether experience members need an ME ID.

**Timing:**
- To be live for everyone by 2026-12-21, submit the official version by about **2026-12-12**.
- Experience members can test the development version before approval.
- Judges see it in ME Pass only if their addresses are among the 10 experience members, or after
  approval.

## 5. The mainnet/testnet mismatch, and the options

**Established facts:**
- **The address is the same string on both chains.** me-hub fixes the account prefix as a constant,
  `AccountAddressPrefix = "me"` (`app/params/config.go:20`), with no dependence on chain id, and a
  Cosmos address is a hash of the public key. So the key behind an ME Pass address controls the same
  `me1…` address on testnet.
- **The ME ID is chain state, not part of the address.** A mainnet ME ID doesn't exist on testnet.
- **A testnet ME ID binds to any address typed into ME's faucet page,** with no wallet signature
  (ME's faucet page code checks only the address's format, and ME's issuer binds the ME ID to that address). So a user can give their ME Pass address a
  testnet ME ID.
- **ME Pass's network for `getUserInfo` and `sendAuthSign` isn't documented** (§2). Rillo's
  contract is on testnet.

**Options:**
- **(a) Read-only mini-app.** Pool, recorded run and score lookup, all read from testnet.
  - Works with no unknowns beyond §3.
  - Shows nothing personal to the user.
- **(b) Link the ME Pass identity to a testnet address with a signed message.** Not possible from
  the docs: the JSBridge has no message-signing method. `sendAuthSign` signs only `MsgSend`,
  `MsgNewRecord` and `MsgExecuteContract` transactions (§5.14), on a network the docs don't name, and
  it may need ME to enable it.
- **(c) Same address, both networks. Recommended, and built.**
  1. `getUserInfo` gives the address and ME Pass's verification status. Nothing else is kept.
  2. Rillo shows that status, labelled as ME Pass's own check.
  3. It reads the **same address's** testnet ME ID and Rillo record from the testnet LCD.
  4. If that address has no testnet ME ID, Rillo explains it and walks the user to ME's faucet page
     (opened in the phone's browser through `openLink` "external") to give the same address a
     testnet ME ID. Then the score shows.
  - There's no linking step, no signature and no personal data.
  - Everything else in (a) stays.
  - The weakness: the testnet ME ID can be claimed for any address, so it proves nothing about
    the person. That's true of all of testnet, and the copy says so.
- **Later, if ME confirms ME Pass signs testnet `MsgExecuteContract`:** add borrowing inside the
  mini-app with `sendAuthSign`, never retried automatically (Integration Guide §9.2). Until then
  Borrow and Lend show a read-only notice.

## The build

```sh
# On Eddy's computer (or CI), in app/:
npm ci
npm run build:mepass   # type-check, build dist-mepass/, pack release/rillo-mepass-<version>.zip
npm run test:mepass    # the bridge and the packer against fake hosts built from ME's guide (15 tests)
node scripts/test-mepass-e2e.mjs   # the package in Chromium from a file URL, with a fake ME Pass host
```

- **One codebase.** `VITE_RILLO_TARGET=mepass` switches on the ME Pass mode: the same brand,
  motifs and screens.
  - **Home** is the visitor's own record: what ME Pass says (address, verification), then the
    testnet score for that address.
  - **Start** becomes the two-step faucet route for that address.
  - **Borrow and Lend** are removed from the menus and show a read-only notice.
  - **Links out** (explorer, faucet, GitHub) open in the phone's browser through `openLink`
    "external".
  - **The web build** is unchanged; none of this code reaches it.
- **The bridge** (`src/mepass/bridge.ts`) follows the guide:
  - one `invokeAppFunction` entry; the channels in the documented order (Flutter `callHandler
    ("jsToApp")`, WKWebView `jsToApp`, Android `jsToApp` / `JSBright` / `MyKotlinObject`);
  - a JSON payload with `params.method` and a `methodId` (`/rillo` + `YYYYMMDDHHmmssSSS` + a
    counter);
  - answers matched on method + methodId through `window.MeConnect`;
  - a 5 s timeout (§9.1: 3 to 5 s for general capabilities);
  - outside ME Pass, the page still works (§2.3).
- **Personal data** (never name, phone or email). From `getUserInfo` the bridge keeps only `address` and
  `authStatus`, in memory. The token, country, verification region, invitation code and level are
  dropped on arrival. Nothing is logged or stored (tested in both test files). The mini-app never
  calls the Authorization API or `sendAuthSign`.
- **The package:** `release/rillo-mepass-<version>.zip`. 1.0.0 is the version sent for review; 1.0.1
  (about 147 KB) adds the screen fixes of 2026-12-17, 1.0.2 the copy fixes of 2026-12-18 (clearer Score, Pool
  and Run wording), 1.0.3 the loan reminder at the top of your own record (ME Pass gives mini-apps no notifications), and 1.0.4 the Run page's note on contract 0.4.8. ME's limit is 5 MB. The
  packer refuses a package with no root `index.html`, a source map, a root-absolute path, or
  anything over 5 MB.

## What needs Eddy or ME

1. **Eddy, in ME Pass:** steps 1 to 3 above (install, QR login, developer verification). No one
   else can do them.
2. **Eddy:** create the app, add himself and any testers as experience members, upload the zip,
   and open it in ME Pass on his phone. That one test answers what this research can't:
   - **Does `getUserInfo` answer, and with which network's address?** The mini-app shows the
     address it got.
   - **Does the page reach the testnet LCD from inside ME Pass?** The header shows "Testnet · block
     N" when it does.
   - **Do iOS and Android behave the same?**
3. **ME (devsupport@mec.me, listed on the faucet page), only if Eddy chooses to ask:**
   - whether ME Pass's `sendAuthSign` can sign on testnet `mechain_400-1`;
   - what `feePayer` maps to;
   - how a SERVER-type app enters its URL.

   Not contacted, per the standing instructions.
