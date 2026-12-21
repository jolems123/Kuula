"""Build outlined Kuula Growth logo and icon SVGs for the brand kit.

The mark geometry and colours come from public/kuula-logo.svg and
public/kuula-icon.svg. The wordmark is converted to outlines from Inter
ExtraBold so the files render identically without the font installed.

Usage: python3 scripts/brand-kit/build_vectors.py <output-dir>
"""
import json
import os
import sys

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

NAVY = "#103B70"
ROYAL = "#1768B5"
SKY = "#47B8DC"
GOLD = "#D5AC45"
WHITE = "#FFFFFF"
BLACK = "#000000"

FONT = "/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf"
MED_FONT = "/usr/share/fonts/opentype/inter/Inter-SemiBold.otf"

# Mark paths, 200 x 200 units (from public/kuula-logo.svg)
P_STEM = "M0 80 65 31V147L0 200Z"
P_ARM = "M77 76 177 0V52L77 128Z"
P_LEG = "M75 146 125 107 200 200H116Z"


def text_path(text, font_path, size, x, baseline, tracking=0.0):
    font = TTFont(font_path)
    gs = font.getGlyphSet()
    cmap = font.getBestCmap()
    upem = font["head"].unitsPerEm
    scale = size / upem
    pen = SVGPathPen(gs)
    cursor = x
    for ch in text:
        name = cmap[ord(ch)]
        g = gs[name]
        tp = TransformPen(pen, (scale, 0, 0, -scale, cursor, baseline))
        g.draw(tp)
        cursor += g.width * scale + tracking
    return pen.getCommands(), cursor - tracking


def mark(stem, arm, leg):
    return (f'<path fill="{stem}" d="{P_STEM}"/>'
            f'<path fill="{arm}" d="{P_ARM}"/>'
            f'<path fill="{leg}" d="{P_LEG}"/>')


def svg(w, h, body, label="Kuula"):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:g} {h:g}" '
            f'width="{w:g}" height="{h:g}" role="img" aria-label="{label}">'
            f'{body}</svg>\n')


def main(out):
    word_d, word_end = text_path("Kuula", FONT, 142, 225, 158, -6)
    sub_d, sub_end = text_path("MICROFINANCE LIMITED", MED_FONT, 27.5, 229, 200, 3.2)

    # Colour schemes: (mark stem/leg, mark arm, text)
    schemes = {
        "primary": (NAVY, GOLD, NAVY),
        "reversed": (WHITE, GOLD, WHITE),
        "navy": (NAVY, NAVY, NAVY),
        "black": (BLACK, BLACK, BLACK),
        "white": (WHITE, WHITE, WHITE),
    }
    os.makedirs(f"{out}/01-Logo/SVG", exist_ok=True)
    os.makedirs(f"{out}/02-Icon/SVG", exist_ok=True)
    files = {}

    hw = round(word_end + 14)
    for name, (m, a, t) in schemes.items():
        # Horizontal
        body = f'<g transform="translate(12 7)">{mark(m, a, m)}</g><path fill="{t}" d="{word_d}"/>'
        files[f"01-Logo/SVG/kuula-logo-horizontal-{name}.svg"] = svg(hw, 214, body)
        # Horizontal with legal name
        body = (f'<g transform="translate(12 7)">{mark(m, a, m)}</g>'
                f'<g transform="translate(0 -14)"><path fill="{t}" d="{word_d}"/></g>'
                f'<path fill="{t}" d="{sub_d}"/>')
        files[f"01-Logo/SVG/kuula-logo-legal-{name}.svg"] = svg(max(hw, round(sub_end + 14)), 214, body,
                                                               "Kuula Microfinance Limited")
        # Stacked: mark centred above wordmark
        ww = word_end - 225
        sw = max(ww, 200) + 60
        mx = (sw - 200) / 2
        tx = (sw - ww) / 2 - 225
        body = (f'<g transform="translate({mx:g} 30)">{mark(m, a, m)}</g>'
                f'<g transform="translate({tx:.2f} 222)"><path fill="{t}" d="{word_d}"/></g>')
        files[f"01-Logo/SVG/kuula-logo-stacked-{name}.svg"] = svg(round(sw), 420, body)
        # Mark only
        files[f"02-Icon/SVG/kuula-mark-{name}.svg"] = svg(
            240, 240, f'<g transform="translate(20 20)">{mark(m, a, m)}</g>', "Kuula mark")

    k = mark(WHITE, GOLD, WHITE)
    files["02-Icon/SVG/kuula-app-icon-rounded.svg"] = svg(
        1024, 1024, f'<rect width="1024" height="1024" rx="225" fill="{NAVY}"/>'
                    f'<g transform="translate(215 215) scale(3)">{k}</g>', "Kuula app icon")
    files["02-Icon/SVG/kuula-app-icon-square.svg"] = svg(
        1024, 1024, f'<rect width="1024" height="1024" fill="{NAVY}"/>'
                    f'<g transform="translate(215 215) scale(3)">{k}</g>', "Kuula app icon")
    files["02-Icon/SVG/kuula-app-icon-circle.svg"] = svg(
        1024, 1024, f'<circle cx="512" cy="512" r="512" fill="{NAVY}"/>'
                    f'<g transform="translate(242 242) scale(2.7)">{k}</g>', "Kuula app icon")
    files["02-Icon/SVG/kuula-app-icon-white.svg"] = svg(
        1024, 1024, f'<rect width="1024" height="1024" rx="225" fill="{WHITE}"/>'
                    f'<g transform="translate(215 215) scale(3)">{mark(NAVY, GOLD, NAVY)}</g>',
        "Kuula app icon")

    for rel, content in files.items():
        with open(os.path.join(out, rel), "w") as f:
            f.write(content)

    with open(os.path.join(out, "..", "paths.json"), "w") as f:
        json.dump({"word": word_d, "wordEnd": word_end, "stem": P_STEM, "arm": P_ARM,
                   "leg": P_LEG}, f)
    print(f"{len(files)} SVG files written")


if __name__ == "__main__":
    main(sys.argv[1])
