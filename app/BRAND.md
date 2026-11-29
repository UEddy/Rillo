# Rillo brand

## The name

Rillo comes from *amarillo*, Spanish for yellow. Yellow is the brand colour, and it has one
job: **it marks the person and the moment things change for them.**
- the tier you're on,
- the instant a limit unlocks,
- the keyboard focus,
- the movement from one state to the next.

Everything else stays neutral, so the yellow always means something.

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

## The landing scene

The landing page opens dark, with yellow used as light. Everything after it is light, and the
app screens stay light. The scene's centre is the credit ladder as an object
(`src/components/Blocks.tsx`):
- four extruded tiers, each with a front, top and side face, in neutral graphite;
- the tier you stand on lit yellow from above, with its glow spilling onto the floor;
- the person as a lit yellow sphere.

It's SVG with gradients only (no filters, no WebGL), so it stays cheap on a mid-range phone.

The landing page states the product's real terms (`src/contract/terms.ts`, taken from the
contract's defaults): USDT limits of 5, 20, 50 and 150, a 1% fee, a 14-day term and 7 days'
grace. The demo's shortened terms appear only on the run page and in the FAQ.

## Motion

Yellow moves; nothing else does.
- **The opening sequence, about 1.5 s, once:**
  - the tiers rise;
  - the person lands on tier 0 and climbs to tier 1;
  - tier 1 lights up and its label changes to "you";
  - the +15 USDT unlock appears.
- **Pointer or tap:** pointing at a tier moves the person there and shows that tier's limit.
- **Leaving the scene:** as the page scrolls on, the dark scene lifts away (it scales a little
  and its lower corners round) to hand over to the light page.
- **The scroll scene:** in the pool section, scrolling drives an unpaid loan into first-loss and
  stops it at the line where senior begins. The loss fills in ink; yellow only marks
  "Stops here".
- **App screens:** a tread fills yellow from its base when a tier is reached, and a loan's mark
  slides from open to repaid.
- **Under reduced motion:** every state is shown finished, at rest.
