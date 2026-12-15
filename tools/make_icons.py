#!/usr/bin/env python3
"""Draw the ADCS Academy logo and app icons from one set of shapes.

The logo: a small satellite (body and two solar panels) inside a tilted
attitude ring with a rotation arrow, on a night-sky background.

Writes (run from the repository root):
  site/icons/icon.svg                 full square icon (web manifest, favicon)
  site/icons/logo.svg                 logo without background (app header)
  android/.../drawable/ic_launcher_foreground.xml   adaptive icon, foreground
  android/.../drawable/ic_launcher_background.xml   adaptive icon, background
  android/.../drawable/ic_launcher_monochrome.xml   themed icon (Android 13+)
  android/.../mipmap-anydpi-v26/ic_launcher.xml     adaptive icon
With --png also the raster icons (needs Node with Playwright and Chromium):
  site/icons/icon-192.png, icon-512.png, apple-touch-icon.png,
  android/.../mipmap-*/ic_launcher.png (Android 7 and 7.1, before adaptive icons)

All shapes live on the 108 x 108 adaptive icon canvas. Everything that
matters stays inside the 66-unit safe circle around the centre.
"""
from __future__ import annotations

import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / "android/app/src/main/res"
ICONS = ROOT / "site/icons"

BG = "#0D1B2E"
BG_GLOW = "#173456"
RING = "#7FD1FF"
BODY = "#F5B942"
BODY_DARK = "#C98A1C"
PANEL = "#3D8BFF"
GRID = "#0D1B2E"
STAR = "#FFFFFF"

TILT = -22.0               # ring tilt, degrees
SAT_TILT = 14.0            # satellite roll, degrees (its attitude differs from the ring's)
RX, RY, RW = 32.0, 12.0, 3.6   # ring radii and line width
T_HEAD = 0.70 * math.pi        # ring angle of the arrow tip (lower left, front side)


def circle(cx: float, cy: float, r: float) -> str:
    return f"M{cx - r:g},{cy:g} a{r:g},{r:g} 0 1,0 {2 * r:g},0 a{r:g},{r:g} 0 1,0 {-2 * r:g},0 Z"


def rect(x: float, y: float, w: float, h: float) -> str:
    return f"M{x:g},{y:g} h{w:g} v{h:g} h{-w:g} Z"


def ell(t: float) -> tuple[float, float]:
    return RX * math.cos(t), RY * math.sin(t)


def arrow_head() -> str:
    """Triangle at the end of the front ring arc, pointing along the ring."""
    t_tip = T_HEAD
    tx, ty = ell(t_tip)
    dx, dy = -RX * math.sin(t_tip), RY * math.cos(t_tip)   # tangent (increasing t)
    n = math.hypot(dx, dy)
    dx, dy = dx / n, dy / n
    px, py = -dy, dx
    back, half = 8.5, 5.0
    bx, by = tx - back * dx, ty - back * dy
    pts = [(tx, ty), (bx + half * px, by + half * py), (bx - half * px, by - half * py)]
    return "M" + " L".join(f"{x:.2f},{y:.2f}" for x, y in pts) + " Z"


def front_arc() -> str:
    t_end = T_HEAD - 0.18              # stop under the arrow head
    x0, y0 = ell(-0.05 * math.pi)
    x1, y1 = ell(t_end)
    return f"M{x0:.2f},{y0:.2f} A{RX:g},{RY:g} 0 0,1 {x1:.2f},{y1:.2f}"


def back_arc() -> str:
    x0, y0 = ell(0.80 * math.pi)       # a gap after the arrow head shows the motion
    x1, y1 = ell(1.95 * math.pi)
    return f"M{x0:.2f},{y0:.2f} A{RX:g},{RY:g} 0 1,1 {x1:.2f},{y1:.2f}"


def satellite() -> list[dict]:
    """Shapes in the ring's frame (origin at the centre, x along the ring)."""
    s = []
    for x0 in (-24.0, 12.0):                                              # solar panels
        s.append({"d": rect(x0, -5.5, 12.0, 11.0), "fill": PANEL})
        s.append({"d": rect(x0 + 6.0 - 0.5, -5.5, 1.0, 11.0), "fill": GRID})
        s.append({"d": rect(x0, -0.5, 12.0, 1.0), "fill": GRID})
    s.append({"d": rect(-12.5, -0.9, 25.0, 1.8), "fill": BODY_DARK})       # struts
    s.append({"d": rect(-9.0, -9.0, 18.0, 18.0), "fill": BODY})            # body
    s.append({"d": rect(-9.0, 3.6, 18.0, 5.4), "fill": BODY_DARK})         # shaded side
    s.append({"d": circle(0.0, -1.5, 3.0), "fill": BG})                     # sensor window
    return s


def foreground(mono: str | None = None) -> list[tuple[float, list[dict]]]:
    """Groups (rotation in degrees about the centre, shapes), drawn in order:
    far side of the ring, satellite, near side of the ring with the arrow head."""
    c = (lambda col: mono or col)
    back = {"d": back_arc(), "stroke": c(RING), "width": RW, "opacity": 0.5 if mono is None else 1.0}
    front = {"d": front_arc(), "stroke": c(RING), "width": RW}
    head = {"d": arrow_head(), "fill": c(RING)}
    if mono:
        sat = [{"d": rect(-9.0, -9.0, 18.0, 18.0) + " " + circle(0.0, -1.5, 3.0), "fill": mono, "evenodd": True},
               {"d": rect(-24.0, -5.5, 12.0, 11.0) + " " + rect(-18.5, -5.5, 1.0, 11.0), "fill": mono, "evenodd": True},
               {"d": rect(12.0, -5.5, 12.0, 11.0) + " " + rect(17.5, -5.5, 1.0, 11.0), "fill": mono, "evenodd": True},
               {"d": rect(-12.5, -0.9, 25.0, 1.8), "fill": mono}]
    else:
        sat = satellite()
    return [(TILT, [back]), (SAT_TILT, sat), (TILT, [front, head])]


STARS = [(30, 30, 1.3), (80, 26, 1.0), (84, 76, 1.4), (24, 72, 0.9), (70, 40, 0.7), (40, 86, 0.8)]


# ---------------- SVG ----------------
def svg_layers(layers: list[dict]) -> str:
    out = []
    for L in layers:
        if "stroke" in L:
            op = f' stroke-opacity="{L["opacity"]}"' if L.get("opacity", 1.0) != 1.0 else ""
            out.append(f'<path d="{L["d"]}" fill="none" stroke="{L["stroke"]}" stroke-width="{L["width"]}" stroke-linecap="round"{op}/>')
        else:
            rule = ' fill-rule="evenodd"' if L.get("evenodd") else ""
            out.append(f'<path d="{L["d"]}" fill="{L["fill"]}"{rule}/>')
    return "\n    ".join(out)


def svg(background: bool, size: int = 108, crop: float = 10.0) -> str:
    """crop: units cut from each edge of the 108 canvas. The default 10 keeps the
    logo inside the safe circle of a maskable web icon (radius 40 % of the side)."""
    v0, vs = crop, 108 - 2 * crop
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{v0:g} {v0:g} {vs:g} {vs:g}" width="{size}" height="{size}">',
             "<title>ADCS Academy</title>"]
    if background:
        parts += ['<defs><radialGradient id="g" cx="50%" cy="45%" r="60%">'
                  f'<stop offset="0" stop-color="{BG_GLOW}"/><stop offset="1" stop-color="{BG}"/></radialGradient></defs>',
                  '<rect width="108" height="108" fill="url(#g)"/>']
        parts += [f'<path d="{circle(x, y, r)}" fill="{STAR}" fill-opacity="0.8"/>' for x, y, r in STARS]
    for rot, layers in foreground():
        parts.append(f'<g transform="translate(54 54) rotate({rot:g})">\n    {svg_layers(layers)}\n</g>')
    parts.append("</svg>")
    return "\n".join(parts) + "\n"


# ---------------- Android vector drawables ----------------
A = 'xmlns:android="http://schemas.android.com/apk/res/android"'


def vd_layers(layers: list[dict]) -> str:
    out = []
    for L in layers:
        if "stroke" in L:
            a = f' android:strokeAlpha="{L["opacity"]}"' if L.get("opacity", 1.0) != 1.0 else ""
            out.append(f'<path android:pathData="{L["d"]}" android:strokeColor="{L["stroke"]}" '
                       f'android:strokeWidth="{L["width"]}" android:strokeLineCap="round"{a}/>')
        else:
            rule = ' android:fillType="evenOdd"' if L.get("evenodd") else ""
            out.append(f'<path android:pathData="{L["d"]}" android:fillColor="{L["fill"]}"{rule}/>')
    return "\n        ".join(out)


def vector(body: str) -> str:
    return (f'<?xml version="1.0" encoding="utf-8"?>\n<!-- Made by tools/make_icons.py: edit that, not this. -->\n'
            f'<vector {A}\n    android:width="108dp" android:height="108dp"\n'
            f'    android:viewportWidth="108" android:viewportHeight="108">\n{body}\n</vector>\n')


def vd_groups(groups: list[tuple[float, list[dict]]]) -> str:
    return "\n".join(f'    <group android:translateX="54" android:translateY="54" android:rotation="{rot:g}">\n'
                     f'        {vd_layers(layers)}\n    </group>' for rot, layers in groups)


def vd_background() -> str:
    stars = "\n".join(f'    <path android:pathData="{circle(x, y, r)}" android:fillColor="{STAR}" android:fillAlpha="0.8"/>'
                      for x, y, r in STARS)
    return vector(f'    <path android:pathData="M0,0 h108 v108 h-108 Z" android:fillColor="{BG}"/>\n'
                  f'    <path android:pathData="{circle(54, 49, 40)}" android:fillColor="{BG_GLOW}" android:fillAlpha="0.55"/>\n'
                  f"{stars}")


ADAPTIVE = f"""<?xml version="1.0" encoding="utf-8"?>
<!-- Made by tools/make_icons.py: edit that, not this. -->
<adaptive-icon {A}>
    <background android:drawable="@drawable/ic_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
    <monochrome android:drawable="@drawable/ic_launcher_monochrome" />
</adaptive-icon>
"""


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    print("wrote", path.relative_to(ROOT))


RENDER_JS = """
const { chromium } = require("playwright");
const fs = require("fs");
(async () => {
  const jobs = JSON.parse(fs.readFileSync(0, "utf8"));
  const b = await chromium.launch();
  const page = await b.newPage({ deviceScaleFactor: 1 });
  for (const j of jobs) {
    await page.setViewportSize({ width: j.px, height: j.px });
    await page.setContent(`<html><body style="margin:0;background:transparent">${j.svg}</body></html>`);
    await page.screenshot({ path: j.path, omitBackground: true, clip: { x: 0, y: 0, width: j.px, height: j.px } });
    console.log("wrote", j.path);
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
"""


def pngs() -> None:
    """Raster icons, drawn by Chromium through Playwright for Node (require("playwright"))."""
    import json
    import subprocess
    jobs = [(ICONS / "icon-512.png", 512, False), (ICONS / "icon-192.png", 192, False),
            (ICONS / "apple-touch-icon.png", 180, False)]
    # Before Android 8 there are no adaptive icons: a round icon, as launchers then showed.
    for d, px in (("mdpi", 48), ("hdpi", 72), ("xhdpi", 96), ("xxhdpi", 144), ("xxxhdpi", 192)):
        jobs.append((RES / f"mipmap-{d}" / "ic_launcher.png", px, True))
    spec = []
    for path, px, round_ in jobs:
        text = svg(True, px)
        if round_:
            text = text.replace('<rect width="108" height="108" fill="url(#g)"/>',
                                '<circle cx="54" cy="54" r="44" fill="url(#g)"/>')
        path.parent.mkdir(parents=True, exist_ok=True)
        spec.append({"path": str(path), "px": px, "svg": text})
    subprocess.run(["node", "-e", RENDER_JS], input=json.dumps(spec), text=True, check=True)


def main() -> None:
    write(ICONS / "icon.svg", svg(True, 512))
    write(ICONS / "logo.svg", svg(False, 64, crop=18))
    write(RES / "drawable/ic_launcher_foreground.xml", vector(vd_groups(foreground())))
    write(RES / "drawable/ic_launcher_monochrome.xml", vector(vd_groups(foreground(mono="#FFFFFF"))))
    write(RES / "drawable/ic_launcher_background.xml", vd_background())
    write(RES / "mipmap-anydpi-v26/ic_launcher.xml", ADAPTIVE)
    if "--png" in sys.argv:
        pngs()


if __name__ == "__main__":
    main()
