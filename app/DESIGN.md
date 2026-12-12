# Rillo web app: design

> **Superseded visual language (2026-11-29).** Eddy rejected the first look (cream ground, serif
> headings, green accent) as a stock look. The palette, type, logo and motion now live in
> [BRAND.md](BRAND.md). This file keeps the research that still holds: the comparables study,
> the users, the screens and the principles. Its palette and type sections describe the old
> version.
>
> **Not a source of inspiration (Eddy, round 4).** Section 1 studies other credit and wallet
> products for what a first-time user needs: numbers, risk and the first path. Under Eddy's
> standing principles (BRAND.md, "Principles") they are not a creative reference. Rillo's look
> and motion come from outside the industry, and it isn't benchmarked against these sites.

The public product page that judges and users try first. It reads the live contract on ME
Hub testnet from the visitor's browser, with no signup, and lets ME ID holders act with a
wallet.

Process note: the brief names the frontend-design skill's process. That skill isn't
installed in this environment, so this document follows the same steps explicitly:
- study the field,
- define the user,
- name a small palette and type roles,
- draw the layout,
- state the principles,
- review the plan against generic defaults and record what changed.

## 1. What the field does well, and what to beat

I studied each product's own live site on 2026-11-28 with a headless browser at 1440 px
and 390 px. Screenshots were taken for study and are not committed. Two product screens
couldn't be studied directly:
- Maple's app returned a Cloudflare block page.
- Morpho's app opens behind a terms-and-risk gate, which I didn't accept on anyone's
  behalf.

The gate itself is noted below.

### 3Jane (3jane.xyz, app.3jane.xyz)

- **Feel:** a deliberate terminal-meets-editorial identity, with royal blue on near-white,
  a monospace UI, a serif display face and bracketed buttons (`[ ENTER ]`). It's
  distinctive and confident, and it reads as a funded team because every surface follows
  one rule.
- **Numbers:** APYs sit in the hero as large italic numerals, labelled in small mono
  (`USD3 APY`). The app's "Promises" page puts three aggregates at the top (total
  promised, backing, promisors), then one action panel.
- **Risk:** USD3 versus sUSD3 (the first-loss layer) is shown as a bar chart of APY by
  layer, so the extra yield is visible and the extra risk isn't. A "monitor capital
  calls" link and a "Check score" button are prominent.
- **First-time path:** "How it works" sits beside the stats, with an illustration.
- **Motion:** a glitch-art coin and scrolling ticker text.
- **Weakness for our user:** the background is dense with micro-text, and a sticky
  ticker bar takes space on a 390 px screen. The mono-everything style hurts long
  reading.
- **To beat:** show what the first-loss layer *gives up*, not just what it earns. Keep
  the confidence without the noise.

### Morpho (morpho.org, app.morpho.org)

- **Feel:** quiet. Pale blue on white, a fine engineering grid, a thin geometric sans,
  and generous space.
- **Numbers:** two exact numbers in the hero, total deposits and outstanding loans,
  printed to the dollar with small caps labels. Precision reads as honesty.
- **Risk:** before the app is usable, a plain-language gate says the interface is
  non-custodial, lists the risks ("you may lose all the assets you supply") and requires
  a checkbox.
- **Motion:** a slow line-field animation behind the hero.
- **To beat:** keep the precision and the honesty about risk, but put the explanation
  *at the moment of action* instead of in one up-front modal that people click through.

### Maple (maple.finance)

- **Feel:** institutional. A large serif headline, black-and-white with one coral
  accent, and a black primary button.
- **Numbers:** "Assets under management $3.04 billion" as a huge numeral on its own grey
  band, with a "Transparency" page in the main nav. Product APYs are links in a list,
  not cards.
- **To beat:** we can't show billions, so trust has to come from *verifiability*. Every
  number links to the chain, and the page says how fresh it is.

### Phantom (phantom.com)

- **Feel:** friendly and soft. Lavender, a rounded sans, pill buttons, and big rounded
  media panels. Copy is short and human.
- **First-time path:** one primary action (download), and nothing else competes.
- **To beat:** the same single obvious next step on every screen, without the toy-like
  softness. This is money people owe.

### Credit Karma (creditkarma.com, /credit-scores)

- **Feel:** consumer finance for people anxious about credit. A real person on screen,
  green for "good", and plain explanatory copy.
- **Numbers:** the score as one big numeral (`720`), a horizontal band from poor to
  excellent with the position marked, and a word ("Excellent"). The factor breakdown
  lists each factor with its weight and impact ("High impact"). Score ranges sit in a
  table.
- **Leading in:** "What is a credit score?", then ranges, then factors, then FAQs. Every
  number is explained next to where it appears.
- **To beat:** our score is fully on chain and computed from a public formula. Show the
  formula's parts as they add up, and show what moves the score *next*, not a generic
  tips list.

### The bar, in one line

Morpho's precision, Maple's confidence, Credit Karma's plain explanation, and one
signature object that no one else has: the user's own credit ladder.

## 2. Who it's for

1. **Primary: a verified ME ID holder with no usable credit history.**
   - They're in an emerging market, on a mid-range Android phone (360 to 412 px wide,
     a 4-year-old mid-tier CPU, often on mobile data), and English may be their second
     language.
   - They want to know: can I borrow, how much, what does it cost, when must I repay, and
     how do I get more?
   - They distrust fine print and they've been burned by apps that hide fees.
   - They need short sentences, real numbers with units, dates written out, and nothing
     that only works on hover.
2. **Secondary: a lender** choosing between the senior and first-loss layers.
   - They want to know the size of each layer, what each earns and why, what happens in a
     default, whether money can be withdrawn now, and their own position.
3. **Tertiary: a judge** with no wallet, no ME ID and two minutes. They want to see the
   product working on a real chain and verify that it's real, within two taps.

## 3. Design plan

### Palette (5 named colours plus one neutral rule colour)

| Name | Light | Dark | Role |
|---|---|---|---|
| Paper | `#F4F1EA` | `#121613` | Page background: warm, like a ledger page, not stark white |
| Ink | `#18201B` | `#EAE6DC` | Text and the score numeral |
| Ledger | `#1F5A45` | `#6FBF9C` | Primary actions, good standing, the senior layer |
| Brass | `#8A5E10` | `#D9A746` | The first-loss layer, pending gates, "not yet" |
| Clay | `#A23E28` | `#E58B74` | Losses, defaults, frozen, errors |
| Rule | `#D9D3C6` | `#2B322D` | Hairlines and dividers (with `Slate` `#5B625C` / `#A3A99F` for secondary text) |

Text contrast against Paper (WCAG ratio, computed):

| | Light | Dark |
|---|---|---|
| Ink | 14.8 | 14.7 |
| Ledger | 7.1 | 8.4 |
| Brass | 5.1 | 8.3 |
| Clay | 5.7 | 7.2 |
| Slate | 5.6 | 7.6 |

Text on a Ledger button is 7.1 (light) and 8.4 (dark). Brass was first `#9A6A14`, which
measured 4.19:1 and failed for body text, so it was darkened. Green never carries meaning
alone; every state also has a word and a shape.

### Type

| Role | Face | Why |
|---|---|---|
| Display: the score numeral, page titles, big figures | **Newsreader** (variable, optical sizes; self-hosted, Latin subset) | An editorial serif with sturdy old-style and lining numerals. It reads as a ledger or a newspaper's markets page, and isn't one of the overused crypto display faces |
| Interface and body | **Instrument Sans** (variable; self-hosted, Latin subset) | Clear at 15 to 16 px on cheap screens, with a slightly narrow width that fits long figures on a 360 px screen |
| Addresses, hashes, amounts in tables | System monospace (`ui-monospace`) | No download. Tabular figures line up. Used only for machine strings |

Numbers in prose use `font-variant-numeric: tabular-nums` wherever they line up in a
column.

### The one memorable element: the ladder

The credit ladder is drawn as **four stair treads**, bottom to top: tier 0 to tier 3.
Each tread is labelled with its limit. The user's tread is filled with Ledger, and the
score numeral sits beside it.

The next tread up is the part nobody else shows. It carries **three locks**, one for
each promotion condition the contract checked when this was written (0.3.0; the Score screen now shows every
condition in README "Credit limits and promotion", the score's own included):
1. Used at least half the limit.
2. Held the loan at least 7 days.
3. A week has passed since the last promotion.

Each lock is open (Ledger, a check) or closed (Brass, with what is missing, e.g. "4 days
to go").

When a repayment promotes someone, the tread rises: a 400 ms ease, with no motion under
`prefers-reduced-motion`. A default turns the ladder Clay and drops the marker to the
bottom tread, with the word "Frozen" until the debt is repaid.

The same object explains the product, motivates the user and shows the anti-farming
rules, so it's earned rather than decorative.

The pool screen has a second, smaller signature: **the two-layer vessel**. Senior sits on
top of first-loss in one bar. A "what if a loan defaults" slider takes the loss out of
first-loss first, and only reaches senior once first-loss is empty. It uses the
contract's `apply_loss` rule, so the explainer is the real maths.

### Layout concept

A **statement**, not a dashboard:
- one column of sections separated by hairline rules,
- figures right-aligned,
- labels in small caps, like a bank statement.

There are no card grids and no glass. On mobile the primary navigation is a bottom bar
within thumb reach. On desktop the same content sits in a 720 px reading column with a
left rail for the ladder.

```
Mobile 360 px: home / score lookup        Mobile: score result
+--------------------------------+        +--------------------------------+
| Rillo        TESTNET · live 4s |        | < Back      me1qx…7f3  [copy]  |
|--------------------------------|        |--------------------------------|
| Credit that belongs to you,    |        |  ┌ tier 3   2 MEC             |
| not your wallet.               |        |  ┌ tier 2   1 MEC             |
|                                |        |  ┌ tier 1   0.5 MEC  🔒🔒🔓    |
| Check any score                |        |  █ tier 0   0.2 MEC   ← you   |
| [ me1…                   ] [→] |        |        525                     |
| Try: Borrower · Agent owner    |        |   GOOD STANDING · ME ID 2611…  |
|--------------------------------|        |--------------------------------|
| THE POOL           0.10 MEC    |        | NEXT TIER: 0.5 MEC             |
| ▓▓▓▓▓▓▓▓▓░░░░ first-loss 50%   |        | ✓ used half the limit          |
| New loans: open                |        | ✓ held 60 s or more            |
|--------------------------------|        | ✗ cooldown: 42 s to go         |
| THE RECORDED RUN   16 steps    |        |--------------------------------|
| ● deposit → borrow → … default |        | SCORE  525 = 500 base          |
|--------------------------------|        |   + 25 one on-time repayment   |
| No ME ID? Get a free testnet   |        |--------------------------------|
| one in 3 steps →               |        | LOANS                          |
|--------------------------------|        | #4  0.05 MEC  repaid late      |
| [Score] [Pool] [Run] [Borrow]  |        | #1  0.10 MEC  on time  ↑ tier  |
+--------------------------------+        +--------------------------------+

Mobile: pool                              Mobile: borrow (wallet connected)
+--------------------------------+        +--------------------------------+
| THE POOL                       |        | me1qx…7f3 · Meta Earth Wallet  |
| 0.10 MEC lent capacity         |        | ME ID 2611… · advanced ✓       |
| ┌──────── senior 0.05 ───────┐ |        |--------------------------------|
| ├──── first-loss 0.05 ───────┤ |        | Borrow                         |
| └────────────────────────────┘ |        | [ 0.10 ] MEC   of 0.20 avail.  |
| If a loan of [0.05] defaults:  |        | You get 0.10 MEC now.          |
| first-loss pays 0.05           |        | You owe 0.101 MEC by 14:05     |
| senior pays 0                  |        | (in 10 minutes).               |
|--------------------------------|        | Checked with the chain ✓       |
| SHARE PRICES  senior 1.0000    |        | [ Review in wallet ]           |
| FIRST-LOSS RATIO 50% (min 10%) |        |--------------------------------|
+--------------------------------+        +--------------------------------+
```

The desktop (≥ 960 px) uses the same sections. The ladder moves into a sticky left rail
beside the score breakdown, and the pool vessel and its slider sit side by side.

### Principles

1. **Every number is verifiable.**
   - Each figure says where it came from (the contract, a block height, a time).
   - Each transaction links to ME's explorer.
   - Mock data is labelled on every screen where it appears.
2. **Say what happens, in the user's words, before they sign.** For example: "You get
   0.10 MEC now. You owe 0.101 MEC by 14:05." It's simulated against the chain first.
   When the contract refuses, show its own reason and how to fix it.
3. **One next step per screen.** Secondary actions are quieter text links.
4. **Explain each number next to where it appears.** No hover-only help and no help
   centre.
5. **Show the rules, not tips.** The ladder's locks are the contract's own conditions.
6. **Cheap phones first.** The page must be interactive fast on a mid-range Android, with
   no layout shift and nothing that needs a large screen.
7. **Calm motion.** Animate only state changes that teach something (the ladder rising,
   loss draining first-loss), and nothing under reduced motion.

### Performance and access budget

- **Initial JS:** ≤ 60 KB gzip. Preact, the app shell and the read-only screens.
- **CSS:** ≤ 12 KB gzip.
- **Fonts:** ≤ 90 KB, as two preloaded WOFF2 subsets with `font-display: swap` and
  metric-matched fallbacks, so there's no layout shift when they load.
- **Wallet code:** in lazy chunks that load only when someone opens the borrow or lend
  screen. That's the transaction encoder for simulation, and CosmJS for the Keplr
  fallback.
- **Target:** on a throttled mid-range phone profile (4× CPU slowdown, fast 3G), the home
  screen's text is visible under 2.0 s and interactive under 3.5 s, and cumulative
  layout shift is 0.
- **Access:**
  - every control is reachable by keyboard with a visible focus ring,
  - every state has text, not colour alone,
  - live regions announce transaction progress,
  - contrast is at least 4.5:1 for text,
  - touch targets are at least 44 px.

### Stack

Vite with **Preact** and TypeScript, not React.
- **Same JSX, smaller:** Preact is about 4 KB against roughly 45 KB for React and
  ReactDOM, which is most of the difference to a mid-range phone's first load.
- **Routing:** a small hash router, so a static host needs no rewrites.
- **Charts:** none. The ladder and the vessel are hand-written SVG and CSS.

## 4. Review against generic defaults, and what changed

I checked the first draft against the defaults that make fintech and crypto sites look
like templates.

| First draft | Generic default it fell into | Revision |
|---|---|---|
| Dark background with a green accent | The neon-on-black crypto dashboard | Light, warm Paper as the default, with a carefully matched dark theme only for people who ask for it (`prefers-color-scheme`) |
| Inter for everything | The default UI face of a thousand dashboards | Instrument Sans for the interface, Newsreader for figures, system mono for hashes |
| A 2×2 grid of stat cards on the home screen (pool size, score, loans, APY) | The SaaS card grid | A single statement column with ruled sections. Stats became lines in the statement, each with its source |
| A circular score gauge | Credit Karma's own idiom, and every score app since | The ladder: tiers are the product, so the score sits next to the thing it unlocks |
| An APY number as the pool's headline | Yield-first marketing that hides risk (3Jane's bar chart) | The pool leads with *who pays in a default*, through the vessel and its slider. Earnings come second, with the first-loss weighting explained |
| A connect-wallet button in the header on every screen | Wallet-first crypto UX that blocks judges | Reading needs no wallet. Connecting appears only on borrow and lend, with the no-ME-ID path beside it |
| A "Learn more" modal before the first action (Morpho's gate) | A risk wall people click through | A short risk line above each action button, and the simulated outcome in plain words |
| Purple-to-blue gradient hero | The default "web3" hero | No gradients. Colour is spent only on meaning: Ledger for good standing, Brass for not-yet, Clay for loss |
