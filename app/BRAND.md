# Rillo brand

## Principles (Eddy, standing for every round)

1. **No creative inspiration from other SaaS or crypto products.** Look outside the industry:
   - A24 films for atmosphere,
   - Saul Bass for bold, simple visual storytelling with shapes,
   - the cosmos for world-building.

   Steal the thinking, never the look. Rillo isn't benchmarked against other products' sites.
2. **Build a visual identity, not pretty frames.** A few distinctive shapes and recurring motifs,
   the way Rome had the eagle, the laurel and the arch, so people recognise Rillo before they see
   the logo. See "The motifs" below.
3. **Design emotions, not effects.**
   - Contrast creates impact.
   - Silence builds anticipation.
   - Timing makes moments land.
4. **Tell a story; don't list features.**
   - **Before:** the problem.
   - **The shift:** Rillo.
   - **After:** what's now possible.

   The transformation is the centrepiece.

## The motifs

Four shapes, used everywhere, and nothing else. Every illustration on the site is built from
them, in code from one file (`src/components/motifs.tsx`), so they can't drift apart.

![Motif sheet](brand/motifs.svg)

`scripts/make-motifs.py` redraws the sheet with the same geometry.

| Motif | What it is | What it means |
|---|---|---|
| **The step** | The tread from the hero ladder: a block in one fixed oblique projection (depth 0.25 and −0.15 of its width), three flat faces | An amount you can stand on. Its height is always a limit, a cap or a layer of money |
| **The person** | The yellow disc from the logo, the dot on the *i* in `rillo` | Always the user. Never a coin, never a token |
| **The ring** | A thin ring around the person | The ME ID: one person, one record that can't be thrown away. A wallet without an ME ID has no ring |
| **The light** | Yellow used as light: a soft pool of it, or a step lit from above | Where credit is earned. Nothing else glows |

**Rules**
- **Cut shapes.** Flat fills and hard edges, Saul Bass's method, not his look:
  - no outlines, except the ink edge a yellow shape needs on the light ground;
  - no gradients, except the light itself;
  - no icons, arrows-as-decoration, boxes, cards or menu glyphs inside an illustration.
- **One projection.** Every step uses the same angle and the same three faces, at any size.
- **Yellow belongs to the person and to light.** A yellow step is lit because the person stands
  on it or has earned it. Losses, lenders and agents are never yellow.
- **An agent is a smaller person in ink, with no ring.** It's tied to its owner by a yellow line
  that ends at its cap.
- **Losses are slate,** a calm fill inside a step, never red and never stripes. Signal red stays
  for errors and refusals in the app.
- **Story order in light.** Dark grounds are the before; the light arrives with the ME ID; the
  after is light.
- **Words in an illustration are labels,** 12 px or larger at every width (phones get their own
  sizes).
- **Where they're used:**
  - the ladder: the Before and Shift screens, and the score page's staircase;
  - the climb: the score as the person's path across the steps;
  - the agent line;
  - the pool: first-loss is the bottom step and takes the fall, on the landing page and on the
    Pool page.

## The name

Rillo comes from *amarillo*, Spanish for yellow. Yellow is the brand colour, and it has one
job: **it marks the person and the moment things change for them.**
- the tier you're on,
- the instant a limit unlocks,
- the keyboard focus,
- the movement from one state to the next.

Everything else stays neutral, so the yellow always means something.

**Spelling (Eddy, 2026-12-18): "onchain"**, one word, as in the landing headline "Onchain lenders can't tell who
you are." Use it for the adjective (onchain lending, onchain history). The adverb stays two words: a reason is
written "on chain". The hackathon's own track name, "On-chain Finance and Trading", is quoted as HARBOR spells it.

## Colour

Six colours. No cream, no green, no neon on black.

| Name | Light | Dark | Job |
|---|---|---|---|
| Amarillo | `#FFC21A` | `#FFC21A` | The person, the active tier, unlocks, focus, the one filled button |
| Ink | `#111317` | `#ECEDEF` | Text, the staircase, hairlines at 12% |
| Paper | `#F5F6F8` | `#131417` | The ground. Cool grey-white, not cream; deep graphite, not black |
| Slate | `#484E56` | `#A3A8B0` | Labels, dates, secondary figures |
| Ochre | `#7A5600` | (Amarillo) | Yellow-coded words on the light ground only |
| Signal | `#962412` | `#FF7A61` | Defaults, refusals, errors. Never decoration |

Success has no colour of its own. A repaid loan or a met condition shows in Ink with a check;
an unlock shows in Amarillo. Two semantic colours would read as a traffic light.

### Contrast (WCAG 2.2, computed from the hex values)

| Pair | Ratio | Use allowed |
|---|---|---|
| Ink on Amarillo | 11.50:1 | text on the yellow button and the yellow tread |
| Amarillo on dark Paper `#131417` | 11.39:1 | yellow text and marks in dark mode |
| Amarillo on dark surface `#1C1E22` | 10.32:1 | yellow on dark cards |
| Amarillo on light Paper `#F5F6F8` | **1.50:1** | **never as text or as a lone shape**: in light mode yellow is a fill with ink on it, or a shape with an ink edge (17.2:1) |
| Ochre on light Paper | 6.15:1 | yellow-coded words in light mode |
| Ink on light Paper | 17.20:1 | body text |
| dark Ink on dark Paper | 15.72:1 | body text, dark mode |
| Slate on light Paper | 7.77:1 (7.11:1 on a tinted panel) | secondary text, labels, meta |
| dark Slate on dark Paper | 7.71:1 | labels, meta |
| Signal on light Paper | 7.59:1 | errors, defaults |
| dark Signal on dark Paper | 7.20:1 | errors |

**The focus ring** is 2 px of Ink inside 3 px of Amarillo. The ink carries the contrast (17.2:1
light, 15.7:1 dark), and the yellow carries the brand. It never animates.

Why this yellow: `#FFC21A` is a warm golden yellow. It keeps its presence on both grounds, and
it gives 11.5:1 under ink, so the filled button and the active tread read at any size. The lemon
`#FFD21F` is paler: it has the least presence against the light ground of the candidates
(1.34:1). The amber `#FFB800` has more (1.60:1), but next to Signal it reads as a warning
colour, which is my judgement rather than a measurement.

Slate and Signal were first `#596069` (5.88:1) and `#B42D19` (5.83:1). The design checks ask for
7:1 on any text people read, so both were darkened to clear it on the light ground.

## Logo

The mark is drawn in SVG from a 24-unit grid. The wordmark is Manrope outlined to paths, so it
never depends on a font. `scripts/make-brand.py` redraws every file:
- `public/brand/symbol.svg`
- `public/brand/wordmark.svg`
- `public/brand/lockup.svg`
- `public/favicon.svg`

### Chosen: A, the climber

![Direction A](brand/direction-a.svg)

One staircase, three treads, and a yellow disc standing on the middle one, with one more step
ahead. Why this direction:
- **It is the product.** A score climbs a ladder of limits, and you are on it, part way up.
- **It belongs to a person.** The yellow disc is someone, not a coin. On the score screen your
  tread is the yellow one, so the logo and the product agree.
- **It holds at 16 px.** It's one solid shape and one dot, both on whole pixels. The favicon
  switches the steps to light on a dark browser tab; the dot stays yellow.
- **The wordmark carries the same idea.** The dot on the *i* in `rillo` is the same yellow disc.

The first draft used three separate bars, and at small sizes it read as a phone's signal-strength
icon. Joining them into one staircase fixed that.

### Kept for Eddy: B, the rung

![Direction B](brand/direction-b.svg)

A ladder whose top rung is yellow. It's the literal "credit ladder", but it has no person in it,
and at 16 px the rails and rungs blur into a grid.

### Kept for Eddy: C, the tile

![Direction C](brand/direction-c.svg)

A yellow tile with an ink line climbing three steps. It's the strongest favicon and the most
yellow, but it looks like any app icon, the person is missing, and it needs the tile everywhere,
which fights the "yellow only where something changes" rule.

## Type

**Manrope, one family** (variable weight 200 to 800, Latin subset, 24.8 KB WOFF2, self-hosted
from `@fontsource-variable/manrope` 5.3.0).
- It has true tabular figures (`tnum`), so scores, limits and MEC amounts line up and don't
  jitter while they count.
- Its geometric figures are open and easy to tell apart at small sizes on a mid-range screen.
- It's the lightest of the candidates I measured: IBM Plex Sans is 45.7 KB, and Outfit is
  32.3 KB.
- A design-system search suggested IBM Plex Sans. I argued for Manrope instead, on weight and
  figures: it's a common pairing for fintech and data products, with clean geometric forms and
  open numbers.
- Addresses and hashes use the system monospace, so there's no second font file.

| Role | Size (1440 / 360) | Weight | Tracking |
|---|---|---|---|
| Score figure | 120 / 88 | 600 | -4.5% |
| h1 | 64 / 36 | 600 | -3.5% |
| h2 | 36 / 26 | 600 | -2% |
| Lead | 20 / 18 | 400 | 0 |
| Body | 16 / 16 | 400 | 0 |
| Label | 13 / 13 | 500 | 0, sentence case |

## The landing page: a story

The landing page is told in three acts. Dark is the before and light is the after; the move from
one to the other is the story.

1. **Before.** Dark, grey and quiet, with no yellow anywhere.
   - A few words: no credit history a lender can use, a wallet you can throw away after a
     default, loans that need more collateral than you borrow.
   - One image: the ladder, unlit and unlabelled. A grey wallet with no ring stands on the first
     step, and the wallets thrown away before it fall off the edge.
   - Nothing moves but the last falling wallet. It's the silence before the shift.
   - The header holds no yellow either: its "Check a score" button is outlined and the logo's
     dot is grey until the Shift lights.
2. **The shift.** The ME ID arrives: one person, one record that can't be thrown away.
   - The same ladder, now with light in it.
   - When it comes on screen there's a beat of silence. Then the yellow person drops in, the
     ring closes around them, tier 0 lights, and the limits appear.
   - The score check sits here, and the header's "Check a score" button reaches it in one tap
     from the top.
   - It opens and ends in steps: a stepped edge up from the Before, and at its foot the light
     page climbing into the dark.
3. **After.** Light.
   - The limit climbs with on-time repayment.
   - The agent borrows inside its cap.
   - A default lands on first-loss and senior stays whole: scrolling drops the unpaid loan
     onto the bottom step.
   - Then the closing score lookup, ending on the emblem: one lit step with the person and
     the ring on it.
   - The After stays light in both themes. The arc from dark to light is the story, so a
     reader who prefers dark mode still gets it. The app screens follow the theme.

The landing page states the product's real terms (`src/contract/terms.ts`, taken from the
contract's defaults):
- USDT limits of 5, 20, 50 and 150;
- a 1% fee;
- a 14-day term and 7 days' grace.

The landing page notes the demo's shortened terms in one line; their details are on the run page and in the FAQ.

## Motion

Yellow moves; nothing else does. Every moment is timed rather than decorated.
- **Before, on load:** the words settle in, and the last wallet thrown away finishes falling.
  That's all.
- **The shift, once, when the ladder is on screen (about 1.8 s):**
  - 300 ms of nothing;
  - the person drops onto tier 0, overshoots by a few pixels and settles;
  - the ring closes in around them;
  - the step and its light come up;
  - the limits appear left to right.
- **The header:** its button and the logo's dot turn yellow, over 600 ms, as the Shift lights.
- **The pool scene:** scrolling drops the unpaid loan onto first-loss, the step fills in slate
  from its tread down, and "Stops here" marks the step up to senior.
- **App screens:** a tread fills yellow from its base when a tier is reached, and a loan's mark
  slides from open to repaid.
- **Under reduced motion:** every state is shown finished, at rest.
