# -*- coding: utf-8 -*-
"""Shared drawing surface: writes SVG + high-res PNG in lockstep."""
from __future__ import annotations

import math
from pathlib import Path
from xml.sax.saxutils import escape

from PIL import Image, ImageDraw, ImageFilter, ImageFont

SCALE = 3
FONT_REG = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
FONT_BLD = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
FONT_IDX = 2

# Near-white, modern, not rustic cream
C = {
    "bg": "#FFFFFF",
    "wash": "#FBFBFB",
    "ink": "#2A2726",
    "ink2": "#5F5A58",
    "muted": "#8B8582",
    "hint": "#B3ADA9",
    "line": "#EEECEA",
    "line2": "#F2F0EE",
    "mint": "#2FA394",
    "mint_d": "#1F7F74",
    "mint_face": "#3BB8A8",
    "mint_s": "#EEF8F6",
    "berry": "#E57A99",
    "berry_s": "#FDF0F4",
    "lav": "#8F82C4",
    "lav_s": "#F5F2FA",
    "gold": "#E8B03A",
    "gold_s": "#FFF8E8",
    "sky": "#5BA8C8",
    "leaf": "#5FA86A",
    "leaf2": "#3E8A4A",
    "white": "#FFFFFF",
    "danger": "#D25B5B",
    "tab_line": "#EFEDEC",
}

_font_cache: dict[tuple[bool, int], ImageFont.FreeTypeFont] = {}


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    key = (bold, size)
    if key not in _font_cache:
        path = FONT_BLD if bold else FONT_REG
        _font_cache[key] = ImageFont.truetype(path, size * SCALE, index=FONT_IDX)
    return _font_cache[key]


def hex_to_rgba(color: str, alpha: int = 255) -> tuple[int, int, int, int]:
    if color is None or color == "none":
        return (0, 0, 0, 0)
    c = color.strip()
    if c.startswith("rgba"):
        inner = c[c.find("(") + 1 : c.find(")")]
        parts = [p.strip() for p in inner.split(",")]
        r, g, b = int(float(parts[0])), int(float(parts[1])), int(float(parts[2]))
        a = float(parts[3])
        return (r, g, b, int(a * 255) if a <= 1 else int(a))
    if c.startswith("#"):
        c = c[1:]
    if len(c) == 3:
        c = "".join(ch * 2 for ch in c)
    r, g, b = int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)
    return (r, g, b, alpha)


def mix(a: str, b: str, t: float) -> str:
    ar, ag, ab, _ = hex_to_rgba(a)
    br, bg, bb, _ = hex_to_rgba(b)
    r = int(ar + (br - ar) * t)
    g = int(ag + (bg - ag) * t)
    bl = int(ab + (bb - ab) * t)
    return f"#{r:02X}{g:02X}{bl:02X}"


def darken(color: str, t: float = 0.18) -> str:
    return mix(color, "#1A1817", t)


def lighten(color: str, t: float = 0.18) -> str:
    return mix(color, "#FFFFFF", t)


class Canvas:
    def __init__(self, w: int, h: int, bg: str = "#FFFFFF"):
        self.w = w
        self.h = h
        self.bg = bg
        self.scale = SCALE
        self.img = Image.new("RGBA", (w * SCALE, h * SCALE), hex_to_rgba(bg))
        self.draw = ImageDraw.Draw(self.img)
        self.svg_nodes: list[str] = []
        self._filter_defs: list[str] = []
        self._clip_defs: list[str] = []
        self._fid = 0
        self._cid = 0
        self._clip_stack: list[str] = []

    def _s(self, v: float) -> int:
        return int(round(v * self.scale))

    def _open(self) -> str:
        if not self._clip_stack:
            return ""
        return "".join(f'<g clip-path="url(#{c})">' for c in self._clip_stack)

    def _close(self) -> str:
        return "</g>" * len(self._clip_stack)

    def _add(self, node: str) -> None:
        self.svg_nodes.append(self._open() + node + self._close())

    def push_clip_roundrect(self, x, y, w, h, r) -> str:
        self._cid += 1
        cid = f"c{self._cid}"
        self._clip_defs.append(
            f'<clipPath id="{cid}"><rect x="{x:.2f}" y="{y:.2f}" width="{w:.2f}" height="{h:.2f}" rx="{r:.2f}" ry="{r:.2f}"/></clipPath>'
        )
        self._clip_stack.append(cid)
        return cid

    def push_clip_circle(self, cx, cy, r) -> str:
        self._cid += 1
        cid = f"c{self._cid}"
        self._clip_defs.append(
            f'<clipPath id="{cid}"><circle cx="{cx:.2f}" cy="{cy:.2f}" r="{r:.2f}"/></clipPath>'
        )
        self._clip_stack.append(cid)
        return cid

    def pop_clip(self) -> None:
        if self._clip_stack:
            self._clip_stack.pop()

    def _shadow_layer(self, box, radius, dy=2.0, blur=3.5, alpha=16):
        layer = Image.new("RGBA", self.img.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(layer)
        x, y, w, h = box
        d.rounded_rectangle(
            [self._s(x), self._s(y + dy), self._s(x + w), self._s(y + h + dy)],
            radius=max(0, self._s(radius)),
            fill=(31, 28, 27, alpha),
        )
        if blur > 0:
            layer = layer.filter(ImageFilter.GaussianBlur(blur * self.scale / 2.2))
        self.img = Image.alpha_composite(self.img, layer)
        self.draw = ImageDraw.Draw(self.img)

    def shadow(self, x, y, w, h, r=12, dy=2.0, blur=3.5, alpha=16):
        self._fid += 1
        fid = f"s{self._fid}"
        op = max(0.02, min(0.2, alpha / 255))
        self._filter_defs.append(
            f'<filter id="{fid}" x="-20%" y="-20%" width="140%" height="140%">'
            f'<feDropShadow dx="0" dy="{dy:.2f}" stdDeviation="{blur * 0.55:.2f}" '
            f'flood-color="#1F1C1B" flood-opacity="{op:.3f}"/></filter>'
        )
        # apply as a transparent rect under next shape — callers also draw fill
        self._add(
            f'<rect x="{x:.2f}" y="{y:.2f}" width="{w:.2f}" height="{h:.2f}" '
            f'rx="{r:.2f}" ry="{r:.2f}" fill="#FFFFFF" fill-opacity="0" filter="url(#{fid})"/>'
        )
        self._shadow_layer((x, y, w, h), r, dy, blur, alpha)

    def rect(self, x, y, w, h, r=0, fill=None, stroke=None, sw=1, opacity=1.0):
        fill = fill or "none"
        stroke = stroke or "none"
        if fill != "none" or stroke != "none":
            fa = hex_to_rgba(fill if fill != "none" else "#000", int(255 * opacity) if fill != "none" else 0)
            sa = hex_to_rgba(stroke if stroke != "none" else "#000", 255 if stroke != "none" else 0)
            xy = [self._s(x), self._s(y), self._s(x + w), self._s(y + h)]
            kw = {}
            if fill != "none":
                kw["fill"] = fa
            if stroke != "none":
                kw["outline"] = sa
                kw["width"] = max(1, self._s(sw))
            if r > 0:
                self.draw.rounded_rectangle(xy, radius=self._s(r), **kw)
            else:
                self.draw.rectangle(xy, **kw)
        fo = f' fill-opacity="{opacity:.3f}"' if fill != "none" and opacity < 1 else ""
        so = f' stroke="{stroke}" stroke-width="{sw}"' if stroke != "none" else ' stroke="none"'
        ff = f' fill="{fill}"' if fill != "none" else ' fill="none"'
        self._add(
            f'<rect x="{x:.2f}" y="{y:.2f}" width="{w:.2f}" height="{h:.2f}" '
            f'rx="{r:.2f}" ry="{r:.2f}"{ff}{fo}{so}/>'
        )

    def circle(self, cx, cy, r, fill=None, stroke=None, sw=1, opacity=1.0):
        fill = fill or "none"
        stroke = stroke or "none"
        if fill != "none":
            fa = hex_to_rgba(fill, int(255 * opacity))
            self.draw.ellipse(
                [self._s(cx - r), self._s(cy - r), self._s(cx + r), self._s(cy + r)],
                fill=fa,
                outline=hex_to_rgba(stroke) if stroke != "none" else None,
                width=max(1, self._s(sw)) if stroke != "none" else 0,
            )
        elif stroke != "none":
            self.draw.ellipse(
                [self._s(cx - r), self._s(cy - r), self._s(cx + r), self._s(cy + r)],
                outline=hex_to_rgba(stroke),
                width=max(1, self._s(sw)),
            )
        fo = f' fill-opacity="{opacity:.3f}"' if fill != "none" and opacity < 1 else ""
        so = f' stroke="{stroke}" stroke-width="{sw}"' if stroke != "none" else ' stroke="none"'
        ff = f' fill="{fill}"' if fill != "none" else ' fill="none"'
        self._add(f'<circle cx="{cx:.2f}" cy="{cy:.2f}" r="{r:.2f}"{ff}{fo}{so}/>')

    def ellipse(self, cx, cy, rx, ry, fill=None, stroke=None, sw=1, opacity=1.0, angle=0):
        fill = fill or "none"
        # simple axis-aligned for most uses; rotate in pillow if needed
        if angle and abs(angle) > 0.5:
            # draw on a temp layer and rotate
            pad = int(max(rx, ry) * self.scale * 2 + 8)
            tmp = Image.new("RGBA", (pad * 2, pad * 2), (0, 0, 0, 0))
            td = ImageDraw.Draw(tmp)
            fa = hex_to_rgba(fill, int(255 * opacity)) if fill != "none" else (0, 0, 0, 0)
            td.ellipse([pad - self._s(rx), pad - self._s(ry), pad + self._s(rx), pad + self._s(ry)], fill=fa)
            tmp = tmp.rotate(-angle, resample=Image.Resampling.BICUBIC, center=(pad, pad))
            px, py = self._s(cx) - pad, self._s(cy) - pad
            self.img.alpha_composite(tmp, (px, py))
            self.draw = ImageDraw.Draw(self.img)
        else:
            fa = hex_to_rgba(fill, int(255 * opacity)) if fill != "none" else None
            sa = hex_to_rgba(stroke, 255) if stroke and stroke != "none" else None
            self.draw.ellipse(
                [self._s(cx - rx), self._s(cy - ry), self._s(cx + rx), self._s(cy + ry)],
                fill=fa,
                outline=sa,
                width=max(1, self._s(sw)) if sa else 0,
            )
        transform = f' transform="rotate({angle:.2f} {cx:.2f} {cy:.2f})"' if angle else ""
        fo = f' fill-opacity="{opacity:.3f}"' if fill != "none" and opacity < 1 else ""
        so = f' stroke="{stroke}" stroke-width="{sw}"' if stroke and stroke != "none" else ' stroke="none"'
        ff = f' fill="{fill}"' if fill and fill != "none" else ' fill="none"'
        self._add(
            f'<ellipse cx="{cx:.2f}" cy="{cy:.2f}" rx="{rx:.2f}" ry="{ry:.2f}"{ff}{fo}{so}{transform}/>'
        )

    def line(self, x1, y1, x2, y2, color, sw=1.5, cap="round"):
        self.draw.line(
            [self._s(x1), self._s(y1), self._s(x2), self._s(y2)],
            fill=hex_to_rgba(color),
            width=max(1, self._s(sw)),
        )
        # thicken ends for round cap
        if cap == "round":
            r = sw / 2
            self.draw.ellipse(
                [self._s(x1 - r), self._s(y1 - r), self._s(x1 + r), self._s(y1 + r)],
                fill=hex_to_rgba(color),
            )
            self.draw.ellipse(
                [self._s(x2 - r), self._s(y2 - r), self._s(x2 + r), self._s(y2 + r)],
                fill=hex_to_rgba(color),
            )
        self._add(
            f'<line x1="{x1:.2f}" y1="{y1:.2f}" x2="{x2:.2f}" y2="{y2:.2f}" '
            f'stroke="{color}" stroke-width="{sw}" stroke-linecap="{cap}"/>'
        )

    def polyline(self, pts, color, sw=1.5, close=False, fill="none"):
        if len(pts) < 2:
            return
        flat = []
        for x, y in pts:
            flat.extend([self._s(x), self._s(y)])
        if close and fill != "none":
            self.draw.polygon(list(zip(flat[::2], flat[1::2])), fill=hex_to_rgba(fill))
        self.draw.line(flat + (flat[:2] if close else []), fill=hex_to_rgba(color), width=max(1, self._s(sw)), joint="curve")
        d = " ".join(f"{'L' if i else 'M'}{x:.2f},{y:.2f}" for i, (x, y) in enumerate(pts))
        if close:
            d += " Z"
        ff = f' fill="{fill}"' if fill != "none" else ' fill="none"'
        self._add(f'<path d="{d}"{ff} stroke="{color}" stroke-width="{sw}" stroke-linejoin="round" stroke-linecap="round"/>')

    def text(self, x, y, s, size=14, color=None, bold=False, anchor="lt", max_w=None):
        color = color or C["ink"]
        s = str(s)
        fnt = font(size, bold)
        # wrap if needed
        lines = [s]
        if max_w:
            lines = self.wrap(s, size, bold, max_w)
        # PIL anchors: lt, lm, lb, mt, mm, rt, rm, rb
        pil_anchor = anchor
        svg_anchor = {"l": "start", "m": "middle", "r": "end"}[anchor[0]]
        baseline = {"t": "hanging", "m": "middle", "b": "alphabetic"}[anchor[1]]
        lh = size * 1.4
        for i, line in enumerate(lines):
            yy = y + i * lh
            self.draw.text(
                (self._s(x), self._s(yy)),
                line,
                font=fnt,
                fill=hex_to_rgba(color),
                anchor=pil_anchor,
            )
            weight = 700 if bold else 400
            self._add(
                f'<text x="{x:.2f}" y="{yy:.2f}" font-family="Noto Sans CJK SC" '
                f'font-size="{size}" font-weight="{weight}" fill="{color}" '
                f'text-anchor="{svg_anchor}" dominant-baseline="{baseline}">{escape(line)}</text>'
            )
        return len(lines) * lh

    def measure(self, s, size=14, bold=False) -> float:
        fnt = font(size, bold)
        box = fnt.getbbox(str(s))
        return (box[2] - box[0]) / self.scale

    def wrap(self, s, size, bold, max_w) -> list[str]:
        s = str(s)
        if not s:
            return [""]
        lines = []
        for para in s.split("\n"):
            cur = ""
            for ch in para:
                trial = cur + ch
                if self.measure(trial, size, bold) <= max_w or not cur:
                    cur = trial
                else:
                    lines.append(cur)
                    cur = ch
            lines.append(cur)
        return lines or [""]

    def save(self, svg_path: Path, png_path: Path):
        svg_path.parent.mkdir(parents=True, exist_ok=True)
        png_path.parent.mkdir(parents=True, exist_ok=True)
        defs = "\n".join(self._filter_defs + self._clip_defs)
        body = "\n".join(self.svg_nodes)
        svg = (
            f'<?xml version="1.0" encoding="UTF-8"?>\n'
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.w}" height="{self.h}" '
            f'viewBox="0 0 {self.w} {self.h}">\n'
            f"<defs>\n{defs}\n</defs>\n"
            f'<rect width="{self.w}" height="{self.h}" fill="{self.bg}"/>\n'
            f"{body}\n</svg>\n"
        )
        svg_path.write_text(svg, encoding="utf-8")
        # flatten on white
        bg = Image.new("RGBA", self.img.size, hex_to_rgba(self.bg))
        out = Image.alpha_composite(bg, self.img)
        out.convert("RGB").save(png_path, "PNG", optimize=True)


# ---------- chrome & icons ----------

def status_bar(cv: Canvas, time="9:41"):
    # faint battery / signal in dark gray, time left, WeChat capsule right
    # Mini-program chrome: time on the left, WeChat capsule on the right.
    cv.text(22, 16, time, size=15, color=C["ink"], bold=True, anchor="lt")


def capsule(cv: Canvas):
    # WeChat mini-program capsule
    x, y, w, h = 286, 8, 87, 32
    cv.rect(x, y, w, h, r=16, fill=C["white"], stroke=C["line"], sw=1)
    # three dots
    for i, dx in enumerate((14, 22, 30)):
        cv.circle(x + dx, y + 16, 1.6, fill=C["ink2"] if i == 1 else C["ink"])
    cv.line(x + 46, y + 8, x + 46, y + 24, C["line"], sw=1)
    # circle close
    cv.circle(x + 66, y + 16, 8, stroke=C["ink2"], sw=1.2, fill="none")
    cv.circle(x + 66, y + 16, 2.4, stroke=C["ink2"], sw=1.1, fill="none")


def nav_bar(cv: Canvas, title: str, back=False, right: str | None = None, brand=False):
    status_bar(cv)
    capsule(cv)
    y = 52
    if back:
        # chevron
        cv.line(20, y + 14, 28, y + 6, C["ink"], 1.8)
        cv.line(20, y + 14, 28, y + 22, C["ink"], 1.8)
    # title centered, leave room for capsule
    max_title_w = 200
    size = 17 if not brand else 17
    tw = cv.measure(title, size, True)
    while tw > max_title_w and size > 14:
        size -= 1
        tw = cv.measure(title, size, True)
    cv.text(195, y + 14, title, size=size, color=C["ink"], bold=True, anchor="mm")
    if right:
        # Nav row is below the capsule, so the action can sit at the right edge.
        cv.text(370, y + 14, right, size=13, color=C["mint"], bold=False, anchor="rm")


def tab_bar(cv: Canvas, active: str):
    items = [
        ("create", "创作"),
        ("gallery", "图库"),
        ("sheets", "素材"),
        ("history", "记录"),
        ("checkin", "签到"),
        ("mine", "我的"),
    ]
    h = cv.h
    bar_top = h - 78
    cv.rect(0, bar_top, 390, 78, r=0, fill=C["white"])
    cv.line(0, bar_top, 390, bar_top, C["tab_line"], 1)
    # home indicator
    cv.rect(146, h - 12, 98, 4.5, r=2.2, fill="#D8D4D1")
    slot = 390 / 6
    for i, (key, label) in enumerate(items):
        cx = slot * (i + 0.5)
        cy = bar_top + 22
        on = key == active
        col = C["mint"] if on else C["muted"]
        if on:
            cv.rect(cx - 22, bar_top + 6, 44, 36, r=12, fill=C["mint_s"])
        _tab_icon(cv, key, cx, cy, col, on)
        cv.text(cx, bar_top + 48, label, size=10, color=col, bold=on, anchor="mt")


def _tab_icon(cv: Canvas, key, cx, cy, col, on):
    if key == "create":
        # three beads + plus
        _mini_bead(cv, cx - 6, cy - 3, 5.2, C["berry"] if on else col)
        _mini_bead(cv, cx + 5, cy - 4, 4.6, C["mint"] if on else col)
        _mini_bead(cv, cx, cy + 5, 4.4, C["gold"] if on else col)
    elif key == "gallery":
        cv.rect(cx - 9, cy - 8, 10, 10, r=2, stroke=col, sw=1.4, fill=C["berry_s"] if on else "none")
        cv.rect(cx - 1, cy - 3, 10, 10, r=2, stroke=col, sw=1.4, fill=C["lav_s"] if on else "none")
    elif key == "sheets":
        for r in range(3):
            for c in range(3):
                cv.circle(cx - 6 + c * 6, cy - 6 + r * 6, 1.7, fill=col)
    elif key == "history":
        cv.circle(cx, cy, 8.2, stroke=col, sw=1.5, fill="none")
        cv.line(cx, cy, cx, cy - 5, col, 1.5)
        cv.line(cx, cy, cx + 4.5, cy + 2.2, col, 1.5)
    elif key == "checkin":
        cv.rect(cx - 8, cy - 7, 16, 15, r=2.5, stroke=col, sw=1.5, fill="none")
        cv.line(cx - 8, cy - 2, cx + 8, cy - 2, col, 1.3)
        cv.line(cx - 4, cy - 10, cx - 4, cy - 5, col, 1.4)
        cv.line(cx + 4, cy - 10, cx + 4, cy - 5, col, 1.4)
        cv.circle(cx + 2, cy + 3.2, 1.6, fill=C["mint"] if on else col)
    elif key == "mine":
        cv.circle(cx, cy - 3.8, 4.0, stroke=col, sw=1.5, fill="none")
        cv.ellipse(cx, cy + 6.4, 7.4, 4.4, stroke=col, sw=1.5, fill="none")


def _mini_bead(cv: Canvas, cx, cy, r, color):
    # compact bead for icons, still has hole + highlight
    shade = darken(color, 0.22)
    cv.circle(cx, cy + 0.5, r, fill=shade, opacity=0.25)
    cv.circle(cx, cy, r, fill=color)
    cv.circle(cx, cy, r * 0.38, fill=lighten(color, 0.72))
    cv.circle(cx, cy, r * 0.22, fill="#FFFFFF")
    cv.ellipse(cx - r * 0.28, cy - r * 0.32, r * 0.28, r * 0.18, fill="#FFFFFF", opacity=0.55)


def bead(cv: Canvas, cx, cy, r, color, peg="#FFFFFF"):
    """Cylindrical perforated fuse bead with highlight."""
    if not color:
        return
    # contact shadow
    cv.ellipse(cx, cy + r * 0.78, r * 0.78, r * 0.22, fill="#1F1C1B", opacity=0.08)
    # side lip (cylinder)
    lip = darken(color, 0.2)
    cv.ellipse(cx, cy + r * 0.16, r, r * 0.92, fill=lip)
    # top face
    cv.circle(cx, cy - r * 0.06, r * 0.98, fill=color)
    # inner ring around hole
    ring = mix(color, "#FFFFFF", 0.35)
    hole_r = r * 0.34
    cv.circle(cx, cy - r * 0.06, hole_r + r * 0.10, fill=ring)
    # hole, slightly deeper
    cv.circle(cx, cy - r * 0.06, hole_r, fill=darken(color, 0.45))
    cv.circle(cx, cy - r * 0.06, hole_r * 0.72, fill=peg)
    # specular highlight on the plastic rim
    cv.ellipse(
        cx - r * 0.32,
        cy - r * 0.42,
        r * 0.30,
        r * 0.16,
        fill="#FFFFFF",
        opacity=0.62,
    )


def bead_grid(cv: Canvas, ox, oy, cells, cell=10, colors=None, peg="#F7F7F6", board=True, codes=None, code_size=5):
    """cells: list[str] rows using palette keys; colors: dict char->hex; '.' or ' ' empty."""
    colors = colors or {}
    rows = cells
    h = len(rows)
    w = max(len(r) for r in rows)
    bw, bh = w * cell, h * cell
    if board:
        cv.rect(ox - 4, oy - 4, bw + 8, bh + 8, r=8, fill=peg, stroke=C["line"], sw=1)
        # faint peg holes for empty cells
        for ry, row in enumerate(rows):
            row = row.ljust(w, ".")
            for cx, ch in enumerate(row):
                px = ox + cx * cell + cell / 2
                py = oy + ry * cell + cell / 2
                if ch in (".", " ", ""):
                    cv.circle(px, py, max(0.8, cell * 0.10), fill="#E6E3E0")
    for ry, row in enumerate(rows):
        row = row.ljust(w, ".")
        for cx, ch in enumerate(row):
            if ch in (".", " ", ""):
                continue
            col = colors.get(ch, ch if ch.startswith("#") else "#CCCCCC")
            px = ox + cx * cell + cell / 2
            py = oy + ry * cell + cell / 2
            bead(cv, px, py, cell * 0.44, col, peg="#FFFFFF")
            if codes and (ry, cx) in codes:
                code = codes[(ry, cx)]
                cv.text(px, py + cell * 0.42, code, size=code_size, color=C["ink"], bold=True, anchor="mt")
    return bw, bh


def primary_btn(cv, x, y, w, h, label, mint=True):
    fill = C["mint"] if mint else C["ink"]
    lip = C["mint_d"] if mint else darken(C["ink"], 0.2)
    cv.shadow(x, y, w, h, r=h / 2 if h <= 44 else 16, dy=2, blur=3, alpha=14)
    # slight lip
    cv.rect(x, y + 2, w, h - 2, r=16, fill=lip)
    cv.rect(x, y, w, h - 2.2, r=16, fill=fill)
    # top sheen
    cv.rect(x + 8, y + 2, w - 16, 7, r=4, fill="#FFFFFF", opacity=0.16)
    cv.text(x + w / 2, y + (h - 2.2) / 2, label, size=16, color="#FFFFFF", bold=True, anchor="mm")


def ghost_row(cv, x, y, w, h, title, sub, icon="shape"):
    cv.rect(x, y, w, h, r=14, fill=C["white"], stroke=C["line"], sw=1)
    # icon well
    cv.rect(x + 10, y + (h - 32) / 2, 32, 32, r=10, fill=C["mint_s"] if icon != "draw" else C["lav_s"])
    ix, iy = x + 26, y + h / 2
    if icon == "shape":
        cv.rect(ix - 7, iy - 7, 14, 14, r=3, stroke=C["mint"], sw=1.4, fill="none")
        cv.circle(ix, iy, 3.2, stroke=C["mint"], sw=1.2, fill="none")
    else:
        # pencil
        cv.line(ix - 6, iy + 6, ix + 6, iy - 6, C["lav"], 1.6)
        cv.rect(ix + 4.2, iy - 8.2, 3.2, 3.2, r=0.6, fill=C["lav"])
        cv.line(ix - 6, iy + 6, ix - 3, iy + 6, C["lav"], 1.4)
    cv.text(x + 52, y + 14, title, size=14, color=C["ink"], bold=True, anchor="lt")
    cv.text(x + 52, y + 34, sub, size=11, color=C["muted"], anchor="lt")
    cv.line(x + w - 16, y + h / 2, x + w - 10, y + h / 2 - 6, C["hint"], 1.4)
    cv.line(x + w - 16, y + h / 2, x + w - 10, y + h / 2 + 6, C["hint"], 1.4)


def chip(cv, x, y, label, on=False, color=None):
    pad = 10
    tw = cv.measure(label, 12, on)
    w = tw + pad * 2
    h = 26
    if on:
        cv.rect(x, y, w, h, r=13, fill=C["mint_s"], stroke=C["mint"], sw=1)
        cv.text(x + w / 2, y + h / 2, label, size=12, color=C["mint_d"], bold=True, anchor="mm")
    else:
        cv.rect(x, y, w, h, r=13, fill=C["white"], stroke=C["line"], sw=1)
        cv.text(x + w / 2, y + h / 2, label, size=12, color=C["ink2"], anchor="mm")
    if color:
        cv.circle(x + 12, y + h / 2, 5, fill=color, stroke=C["line"], sw=0.6)
        # shift text? skip, used only as color chips elsewhere
    return w


def color_chip(cv, x, y, hexcol, code, count=None, on=False, w=None):
    h = 28
    label = code if count is None else f"{code}  {count}"
    tw = cv.measure(label, 11, False)
    w = w or max(64, tw + 32)
    cv.rect(x, y, w, h, r=8, fill=C["white"], stroke=C["mint"] if on else C["line"], sw=1)
    cv.rect(x + 6, y + 6, 16, 16, r=4, fill=hexcol, stroke="#E6E3E0", sw=0.6)
    cv.text(x + 26, y + h / 2, label, size=11, color=C["ink"], anchor="lm")
    return w


def section_label(cv, x, y, text):
    cv.text(x, y, text, size=12, color=C["muted"], bold=False, anchor="lt")


def example_tag(cv, x, y, text="示例数据"):
    tw = cv.measure(text, 10)
    cv.rect(x, y, tw + 10, 16, r=8, fill=C["gold_s"])
    cv.text(x + 5, y + 8, text, size=10, color="#A07410", anchor="lm")
    return tw + 10




# ---- original bead art palettes & patterns ----
PAL_FLOWER = {
    "p": "#F6C2CF",
    "r": "#EE8AA3",
    "d": "#E0567A",
    "y": "#F2C94C",
    "o": "#E59A1C",
    "l": "#8ED08A",
    "g": "#4EA05A",
    "s": "#6B9348",
    "w": "#FFF7F2",
}
PAL_CAT = {
    "c": "#F3D7B0",
    "t": "#E7C08A",
    "k": "#C48A4A",
    "e": "#2E2A28",
    "n": "#E57A99",
    "w": "#FFF9F3",
    "p": "#F4B7C2",
    "b": "#8FCBE0",
}
PAL_BERRY = {
    "r": "#E25B5B",
    "d": "#C43B3B",
    "w": "#FFF6F0",
    "g": "#5FA86A",
    "s": "#3E8A4A",
    "y": "#F2C94C",
}
PAL_ORANGE = {
    "o": "#F0A14A",
    "d": "#E07A20",
    "w": "#FFF6EA",
    "g": "#5FA86A",
    "l": "#8ED08A",
}
PAL_GRAPE = {
    "v": "#8B6FBF",
    "p": "#B08AD9",
    "d": "#5E3F96",
    "g": "#5FA86A",
    "l": "#8ED08A",
    "w": "#F7F2FF",
}
PAL_HEART = {
    "d": "#C43B3B",
    "r": "#E25B5B",
    "p": "#F4B7C2",
    "w": "#FFF6F0",
}

FLOWER_15 = [
    "...............",
    "......rrr......",
    "....rrdddrr....",
    "...rddrrrdrr...",
    "...rdrrrrrdr...",
    "..rrrrppprrrr..",
    "..drrpyyoprdd..",
    "..drrpyooprdd..",
    "..rrrrpyprrrr..",
    "...rdrrrrrdr...",
    "...rddrrrdrr...",
    "....lrdrrrl....",
    ".....lgggl.....",
    "......sgs......",
    ".......s.......",
]
FLOWER_11 = [
    "...........",
    "...rrrrr...",
    "..rddrdrr..",
    ".rdrrrrrdr.",
    ".rrryoyrrr.",
    ".rrryyyrrr.",
    ".rdrrrrrdr.",
    "..rddrdrr..",
    "...lrrrl...",
    "....ggg....",
    ".....s.....",
]
CAT_13 = [
    ".............",
    "...kk...kk...",
    "..kck...kck..",
    "..kccccccck..",
    "..kcwwcwwck..",
    "..kccececck..",
    "..kcccwccck..",
    "..kcccnncck..",
    "...kcppcck...",
    "...kccccck...",
    "..ktcccttk...",
    "..kttttttk...",
    "...kkkkkk....",
]
CAT_11 = [
    "...........",
    "..kk...kk..",
    ".kck...kck.",
    ".kccccccck.",
    ".kcwwcwwck.",
    ".kccececck.",
    ".kcccwccck.",
    ".kccnnccck.",
    "..kcppcck..",
    "..kccccck..",
    "...ktttk...",
]

BERRY_11 = [
    ".....s.....",
    "....ggg....",
    "...rrwrr...",
    "..rwrwrwr..",
    ".rwrwrwrwr.",
    ".rrwrrrwrr.",
    ".rwrwrwrwr.",
    "..rrwrrwr..",
    "...rrrrr...",
    "....rrr....",
    "...........",
]
ORANGE_11 = [
    "...........",
    "....lll....",
    "...gooog...",
    "..gooooog..",
    ".godooooog.",
    ".gooooooog.",
    ".gooooooog.",
    "..gooooog..",
    "...gooog...",
    "....ggg....",
    "...........",
]
GRAPE_11 = [
    "...........",
    ".....l.....",
    "....lll....",
    "...ppvv....",
    "..ppvvvp...",
    ".pvvvvdvv..",
    "..pvdvdv...",
    "...vvvd....",
    "....vv.....",
    "...........",
    "...........",
]
HEART_11 = [
    "...........",
    "..dd..dd...",
    ".drrddrrd..",
    ".drrrrrrd..",
    ".dprrrrpd..",
    "..drrrrd...",
    "...drrd....",
    "....dd.....",
    ".....d.....",
    "...........",
    "...........",
]


def assert_patterns():
    for name, rows, n in [
        ("F15", FLOWER_15, 15),
        ("F11", FLOWER_11, 11),
        ("C13", CAT_13, 13),
        ("C11", CAT_11, 11),
        ("B11", BERRY_11, 11),
        ("O11", ORANGE_11, 11),
        ("G11", GRAPE_11, 11),
        ("H11", HEART_11, 11),
    ]:
        assert len(rows) == n, (name, len(rows), n)
        for i, r in enumerate(rows):
            assert len(r) == n, (name, i, len(r), r)


assert_patterns()


def paint_flower(cv: Canvas, cx, cy, s=1.0):
    """Soft illustrated source flower (not beads)."""
    cv.ellipse(cx - 18 * s, cy + 18 * s, 15 * s, 7 * s, fill="#8ED08A", angle=-28)
    cv.ellipse(cx + 16 * s, cy + 20 * s, 14 * s, 6.5 * s, fill="#4EA05A", angle=32)
    cv.line(cx, cy + 6 * s, cx + 1 * s, cy + 38 * s, "#6B9348", max(2.2, 2.8 * s))
    petals = [
        (90, "#F6C2CF"),
        (30, "#EE8AA3"),
        (-30, "#E0567A"),
        (150, "#EE8AA3"),
        (210, "#F6C2CF"),
        (270, "#E0567A"),
    ]
    import math as _m

    for ang, col in petals:
        px = cx + _m.cos(_m.radians(ang)) * 16 * s
        py = cy - 8 * s + _m.sin(_m.radians(ang)) * 13 * s
        cv.ellipse(px, py, 13 * s, 8 * s, fill=col, angle=ang)
    cv.circle(cx, cy - 8 * s, 11 * s, fill="#F2C94C")
    cv.circle(cx, cy - 8 * s, 6.5 * s, fill="#E59A1C")
    for dx, dy in ((-3, -10), (2, -7), (0, -11), (3, -9), (-2, -6)):
        cv.circle(cx + dx * s, cy + dy * s, 1.1 * s, fill="#C47A10", opacity=0.7)


def paint_cat(cv: Canvas, cx, cy, s=1.0):
    # simple sitting cat illustration for source photos
    cv.ellipse(cx, cy + 16 * s, 22 * s, 16 * s, fill="#F3D7B0")  # body
    cv.circle(cx, cy - 4 * s, 14 * s, fill="#F3D7B0")  # head
    # ears
    cv.polyline(
        [(cx - 14 * s, cy - 10 * s), (cx - 18 * s, cy - 26 * s), (cx - 4 * s, cy - 16 * s)],
        color="#C48A4A",
        sw=0.5,
        close=True,
        fill="#E7C08A",
    )
    cv.polyline(
        [(cx + 14 * s, cy - 10 * s), (cx + 18 * s, cy - 26 * s), (cx + 4 * s, cy - 16 * s)],
        color="#C48A4A",
        sw=0.5,
        close=True,
        fill="#E7C08A",
    )
    cv.circle(cx - 5 * s, cy - 5 * s, 1.8 * s, fill="#2E2A28")
    cv.circle(cx + 5 * s, cy - 5 * s, 1.8 * s, fill="#2E2A28")
    cv.ellipse(cx, cy - 0.5 * s, 2.2 * s, 1.5 * s, fill="#E57A99")
    cv.ellipse(cx - 8 * s, cy + 1 * s, 3.2 * s, 2 * s, fill="#F4B7C2", opacity=0.7)
    cv.ellipse(cx + 8 * s, cy + 1 * s, 3.2 * s, 2 * s, fill="#F4B7C2", opacity=0.7)
    # tail
    cv.ellipse(cx + 24 * s, cy + 18 * s, 8 * s, 3.2 * s, fill="#E7C08A", angle=20)


def paint_berry(cv: Canvas, cx, cy, s=1.0):
    cv.ellipse(cx, cy + 6 * s, 15 * s, 19 * s, fill="#E25B5B")
    cv.ellipse(cx - 4 * s, cy - 2 * s, 7 * s, 5 * s, fill="#FFFFFF", opacity=0.22)
    # calyx
    for ang, dx in ((-40, -8), (0, 0), (40, 8)):
        cv.ellipse(cx + dx * s, cy - 14 * s, 6 * s, 3.2 * s, fill="#5FA86A", angle=ang)
    cv.line(cx, cy - 16 * s, cx, cy - 24 * s, "#3E8A4A", 1.6 * s)
    for dx, dy in ((-6, 0), (4, 2), (0, 8), (7, 8), (-5, 12), (2, 16), (-8, 7), (8, -2), (-2, 4)):
        cv.ellipse(cx + dx * s, cy + dy * s, 1.3 * s, 0.8 * s, fill="#FFF6F0", angle=40)


def switch(cv: Canvas, x, y, on=True):
    w, h = 42, 24
    cv.rect(x, y, w, h, r=12, fill=C["mint"] if on else "#E6E3E0")
    cx = x + (w - 12 if on else 12)
    cv.circle(cx, y + h / 2, 9.2, fill="#FFFFFF")
    return w, h


def stepper(cv: Canvas, x, y, value, w=120):
    h = 32
    cv.rect(x, y, w, h, r=10, fill="#FFFFFF", stroke=C["line"], sw=1)
    cv.text(x + 16, y + h / 2, "−", size=16, color=C["ink2"], anchor="mm")
    cv.line(x + 32, y + 6, x + 32, y + h - 6, C["line"], 1)
    cv.text(x + w / 2, y + h / 2, str(value), size=14, color=C["ink"], bold=True, anchor="mm")
    cv.line(x + w - 32, y + 6, x + w - 32, y + h - 6, C["line"], 1)
    cv.text(x + w - 16, y + h / 2, "+", size=16, color=C["mint"], bold=True, anchor="mm")
    return w, h
