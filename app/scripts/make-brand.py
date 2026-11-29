"""Draws Rillo's marks as plain SVG files.

Run on Eddy's machine or here, from app/:
    python3 -I scripts/make-brand.py <path to manrope-latin-wght-normal.woff2>
Needs fontTools and brotli (pip install fonttools brotli). The font file is the
one @fontsource-variable/manrope 5.3.0 ships. The wordmark is outlined from it,
so the SVGs never depend on a font being installed.

Writes:
  public/brand/symbol.svg, wordmark.svg, lockup.svg   (the chosen direction, A)
  public/favicon.svg                                   (A at 16 px, light and dark tabs)
  brand/direction-a.svg, direction-b.svg, direction-c.svg   (the three directions, for BRAND.md)
"""
import sys
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

INK = "#111317"
PAPER = "#F5F6F8"
AMARILLO = "#FFC21A"

font = TTFont(sys.argv[1])
font = instantiateVariableFont(font, {"wght": 720})
gs = font.getGlyphSet()
hmtx = font["hmtx"].metrics
UPM = font["head"].unitsPerEm
XH = font["OS/2"].sxHeight


def glyph_path(name, dx, scale, base):
    pen = SVGPathPen(gs)
    # font units, y up -> svg, y down, baseline at `base`
    tp = TransformPen(pen, (scale, 0, 0, -scale, dx, base))
    gs[name].draw(tp)
    return pen.getCommands()


def bounds(name):
    bp = BoundsPen(gs)
    gs[name].draw(bp)
    return bp.bounds


def wordmark(scale, x0, base, track=-0.03):
    """'rillo' with the i's dot drawn as a yellow disc: the person, again."""
    parts, x = [], x0
    dot = None
    for name in ["r", "dotlessi", "l", "l", "o"]:
        parts.append(glyph_path(name, x, scale, base))
        if name == "dotlessi":
            xmin, _, xmax, _ = bounds(name)
            stem = (xmax - xmin) * scale
            cx = x + (xmin + xmax) / 2 * scale
            r = stem * 0.62
            cy = base - XH * scale - r - stem * 0.55
            dot = (cx, cy, r)
        x += hmtx[name][0] * scale + track * UPM * scale
    return " ".join(parts), dot, x - track * UPM * scale


# ---------- direction A: the climber ----------
# Three treads rising left to right on one baseline; a yellow disc, the person,
# stands on the middle tread with one more step ahead. 24-unit grid, so it
# draws on whole pixels at 16, 24 and 48.
def symbol_a(fill_steps):
    # One solid staircase, not three bars: separate bars read as a signal-strength
    # icon. The round stroke softens the outer corners by the same amount at every size.
    stairs = "M2.6 21.4V16.2H8.6V10.8H15.4V5.4H21.4V21.4Z"
    return (
        f'<path d="{stairs}" fill="{fill_steps}" stroke="{fill_steps}" stroke-width="1.2" stroke-linejoin="round"/>'
        f'<circle cx="11.6" cy="6.9" r="2.5" fill="{AMARILLO}"/>'
    )


def svg(w, h, body, title, extra=""):
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.2f} {h:.2f}" '
        f'role="img" aria-label="{title}"{extra}><title>{title}</title>{body}</svg>\n'
    )


def write(path, text):
    with open(path, "w") as f:
        f.write(text)
    print("wrote", path, len(text.encode()), "bytes")


write("public/brand/symbol.svg", svg(24, 24, symbol_a(INK), "Rillo"))

# wordmark: x-height 14 units tall in a 24-high box, baseline at 20
scale = 14 / XH
wm, dot, wm_w = wordmark(scale, 0, 20)
dot_svg = f'<circle cx="{dot[0]:.2f}" cy="{dot[1]:.2f}" r="{dot[2]:.2f}" fill="{AMARILLO}"/>'
write(
    "public/brand/wordmark.svg",
    svg(wm_w, 24, f'<path d="{wm}" fill="{INK}"/>{dot_svg}', "Rillo"),
)

# lockup: symbol at 24, gap 8, wordmark
lx = 24 + 8
wm2, dot2, w2 = wordmark(scale, lx, 20)
lock = (
    symbol_a(INK)
    + f'<path d="{wm2}" fill="{INK}"/>'
    + f'<circle cx="{dot2[0]:.2f}" cy="{dot2[1]:.2f}" r="{dot2[2]:.2f}" fill="{AMARILLO}"/>'
)
write("public/brand/lockup.svg", svg(w2, 24, lock, "Rillo"))

# favicon: the steps follow the tab's theme; the person stays yellow
fav = (
    "<style>.s{fill:%s}@media (prefers-color-scheme:dark){.s{fill:%s}}</style>" % (INK, PAPER)
    + symbol_a(INK).replace(f'fill="{INK}"', 'class="s"')
)
write("public/favicon.svg", svg(24, 24, fav, "Rillo"))

# ---------- the three directions, side by side at hero size and at 16 px ----------
def sheet(symbol, name):
    # hero size (96) and favicon size (16, drawn at 16 then scaled x4 so the pixel grid shows)
    return svg(
        232, 112,
        f'<rect width="232" height="112" fill="{PAPER}"/>'
        f'<g transform="translate(8 8) scale(4)">{symbol}</g>'
        f'<rect x="120" y="8" width="96" height="96" fill="#fff" stroke="#D9DCE1"/>'
        f'<g transform="translate(136 24) scale(2.6667)">{symbol}</g>',
        name,
    )


# B: the rung. A ladder whose top rung is yellow.
symbol_b = (
    f'<rect x="4" y="2" width="3" height="20" rx="1" fill="{INK}"/>'
    f'<rect x="17" y="2" width="3" height="20" rx="1" fill="{INK}"/>'
    f'<rect x="7" y="17" width="10" height="2.5" fill="{INK}"/>'
    f'<rect x="7" y="11" width="10" height="2.5" fill="{INK}"/>'
    f'<rect x="7" y="5" width="10" height="2.5" fill="{AMARILLO}" stroke="{INK}" stroke-width=".6"/>'
)

# C: the tile. A yellow square with an ink line that climbs three steps.
symbol_c = (
    f'<rect x="1" y="1" width="22" height="22" rx="6" fill="{AMARILLO}"/>'
    f'<path d="M5 18h4.5v-4.5h4.5V9h4.5V5" fill="none" stroke="{INK}" stroke-width="2.6" '
    f'stroke-linecap="round" stroke-linejoin="round"/>'
)

write("brand/direction-a.svg", sheet(symbol_a(INK), "Direction A, the climber"))
write("brand/direction-b.svg", sheet(symbol_b, "Direction B, the rung"))
write("brand/direction-c.svg", sheet(symbol_c, "Direction C, the tile"))
