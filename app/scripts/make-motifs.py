#!/usr/bin/env python3
"""Draws brand/motifs.svg, the one-page motif sheet in BRAND.md.

The shapes follow src/components/motifs.tsx exactly: the same step depth
(0.25 and -0.15 of the width), the same person, ring and light. Run from app/:
  python3 scripts/make-motifs.py
"""
INK, PAPER, TOP, SIDE = "#111317", "#F5F6F8", "#2C3037", "#000000"
Y, YTOP, YSIDE = "#FFC21A", "#FFE48A", "#C98F00"
SLATE, LOSS = "#484E56", "#5A6068"
F = "font-family=\"Manrope, Arial, sans-serif\""
out = []


def step(x, base, w, h, front=INK, top=TOP, side=SIDE, edge=False):
    dx, dy, y = w * 0.25, w * -0.15, base - h
    s = f'<polygon points="{x+w},{y} {x+w+dx},{y+dy} {x+w+dx},{base+dy} {x+w},{base}" fill="{side}"/>'
    s += f'<polygon points="{x},{y} {x+w},{y} {x+w+dx},{y+dy} {x+dx},{y+dy}" fill="{top}"/>'
    s += f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{front}"' + (f' stroke="{INK}" stroke-width="2"' if edge else "") + "/>"
    return s


def lit(x, base, w, h):
    return step(x, base, w, h, Y, YTOP, YSIDE, edge=True)


def stand(x, base, w, h):
    return x + w / 2 + w * 0.125, base - h + w * -0.075


def person(x, y, r=19, ring=True, fill=Y, edge=INK):
    s = f'<ellipse cx="{x}" cy="{y}" rx="{r*0.95}" ry="{r*0.26}" fill="{INK}" fill-opacity="0.18"/>'
    s += f'<circle cx="{x}" cy="{y-r-2}" r="{r}" fill="{fill}"' + (f' stroke="{edge}" stroke-width="2"' if edge else "") + "/>"
    if ring:
        s += f'<circle cx="{x}" cy="{y-r-2}" r="{r*1.62}" fill="none" stroke="{INK}" stroke-width="2"/>'
    return s


def light(cx, cy, rx, ry):
    return f'<ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="url(#light)"/>'


def text(x, y, t, size=16, weight=500, fill=INK, anchor="start"):
    return f'<text x="{x}" y="{y}" {F} font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}">{t}</text>'


W, H = 1200, 940
out.append(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">')
out.append('<defs><radialGradient id="light" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#FFC21A" stop-opacity="0.5"/><stop offset="0.5" stop-color="#FFC21A" stop-opacity="0.14"/><stop offset="1" stop-color="#FFC21A" stop-opacity="0"/></radialGradient></defs>')
out.append(f'<rect width="{W}" height="{H}" fill="{PAPER}"/>')
out.append(text(48, 64, "Rillo motifs", 32, 700))
out.append(text(48, 94, "Four shapes, used everywhere, and nothing else. Flat cut shapes: no outlines, no gradients but the light.", 16, 500, SLATE))

# row 1: the four motifs
cols = [48, 336, 624, 912]
names = [
    ("1  The step", "A tread in one fixed projection.", "Its height is always a limit or an amount."),
    ("2  The person", "The yellow disc from the logo.", "Always you. An agent: smaller, ink."),
    ("3  The ring", "The ME ID: one person, one record.", "A wallet with no ME ID has no ring."),
    ("4  The light", "Yellow used as light.", "It glows only where credit is earned."),
]
base = 330
out.append(step(cols[0] + 40, base, 130, 120) + step(cols[0] + 40 + 130 + 6, base, 60, 60))
out.append(step(cols[1] + 50, base, 150, 70) + person(*stand(cols[1] + 50, base, 150, 70), r=26, ring=False))
out.append(step(cols[2] + 20, base, 110, 70) + person(*stand(cols[2] + 20, base, 110, 70), r=20))
out.append(f'<circle cx="{cols[2]+200}" cy="{base-70-30}" r="20" fill="#4A4E55"/><circle cx="{cols[2]+232}" cy="{base-40}" r="20" fill="none" stroke="#4A4E55" stroke-width="2.5" stroke-dasharray="5 7"/>')
lx, ly = stand(cols[3] + 50, base, 150, 90)
out.append(light(lx, base - 130, 140, 100) + lit(cols[3] + 50, base, 150, 90) + person(lx, ly, r=20))
for c, (n, a, b) in zip(cols, names):
    out.append(text(c, 380, n, 20, 700))
    out.append(text(c, 408, a, 15, 500, SLATE))
    out.append(text(c, 430, b, 15, 500, SLATE))

out.append(f'<line x1="48" x2="{W-48}" y1="476" y2="476" stroke="{INK}" stroke-opacity="0.12"/>')
out.append(text(48, 516, "Built only from them", 20, 700))

# row 2: three compositions
b2 = 820
# the climb
hs = [60, 110, 160, 210]
for i, h in enumerate(hs):
    x = 48 + i * 70
    out.append(lit(x, b2, 60, h) if i == 3 else step(x, b2, 60, h, top=Y if i < 3 else TOP))
px, py = stand(48 + 3 * 70, b2, 60, 210)
out.append(person(px, py, r=12))
out.append(text(48, 868, "The climb: the person's path across the steps.", 15, 500, SLATE))
out.append(text(48, 890, "Treads left behind keep their light.", 15, 500, SLATE))
# the agent
ax = 440
yx, yy = stand(ax, b2, 110, 190)
gx, gy = stand(ax + 210, b2, 70, 90)
out.append(light(yx, b2 - 220, 110, 80) + lit(ax, b2, 110, 190) + step(ax + 210, b2, 70, 90))
out.append(f'<path d="M{yx+24} {yy-20} C {yx+100} {yy-20}, {gx-90} {gy-12}, {gx-24} {gy-12}" fill="none" stroke="{INK}" stroke-width="10" stroke-linecap="round"/>')
out.append(f'<path d="M{yx+24} {yy-20} C {yx+100} {yy-20}, {gx-90} {gy-12}, {gx-24} {gy-12}" fill="none" stroke="{Y}" stroke-width="5" stroke-linecap="round"/>')
out.append(f'<rect x="{gx-28}" y="{gy-28}" width="8" height="32" rx="2" fill="{INK}"/>')
out.append(person(yx, yy, r=14) + person(gx, gy, r=9, ring=False, fill=INK, edge=None))
out.append(text(ax, 868, "The agent: a smaller figure, no ring,", 15, 500, SLATE))
out.append(text(ax, 890, "tied to you by a yellow line that ends at its cap.", 15, 500, SLATE))
# the pool
sx = 840
out.append(step(sx, b2, 150, 220) + step(sx + 150, b2, 150, 110))
out.append(f'<rect x="{sx+150}" y="{b2-110}" width="150" height="70" fill="{LOSS}"/>')
out.append(step(sx + 190, b2 - 110 - 11, 80, 26, LOSS, "#8C9096", "#3F4349"))
out.append(text(sx, 868, "The pool: first-loss is the bottom step", 15, 500, SLATE))
out.append(text(sx, 890, "and takes the fall. Senior stays whole.", 15, 500, SLATE))
out.append("</svg>")
open("brand/motifs.svg", "w").write("\n".join(out))
print("wrote brand/motifs.svg")
