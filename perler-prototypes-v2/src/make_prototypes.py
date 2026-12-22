#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Generate local static prototypes for 拼豆图纸吖 (SVG + PNG + PDF + overviews)."""
from __future__ import annotations

import sys
import zipfile
from collections import Counter
from pathlib import Path

from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas as pdfcanvas
from reportlab.lib.pagesizes import A4

sys.path.insert(0, str(Path(__file__).resolve().parent))
from canvas import *  # noqa: E402

OUT = Path("/workspace/perler-prototypes-v2")
SVG = OUT / "svg"
PNG = OUT / "png"
OVW = OUT / "overviews"
PDF = OUT / "pdf"

FLOWER_CODE = {
    "p": "P4",
    "r": "R8",
    "d": "R12",
    "y": "Y3",
    "o": "Y7",
    "l": "L2",
    "g": "G5",
    "s": "G8",
    "w": "W1",
}
CAT_CODE = {
    "c": "C3",
    "t": "C6",
    "k": "C9",
    "e": "K1",
    "n": "P7",
    "w": "W1",
    "p": "P4",
    "b": "B2",
}


def home_indicator(cv: Canvas):
    cv.rect(146, cv.h - 12, 98, 4.5, r=2.2, fill="#D8D4D1")


def tool_icon_btn(cv, x, y, w, h, label, glyph, on=False):
    bg = C["mint_s"] if on else C["white"]
    stroke = C["mint"] if on else C["line"]
    cv.rect(x, y, w, h, r=12, fill=bg, stroke=stroke, sw=1)
    glyph(cv, x + w / 2, y + 18)
    cv.text(x + w / 2, y + h - 8, label, size=10, color=C["mint_d"] if on else C["ink2"], anchor="mm")


# ---------------- pages ----------------

def page_home() -> Canvas:
    cv = Canvas(390, 844, C["bg"])
    nav_bar(cv, "拼豆图纸吖", brand=True)
    tab_bar(cv, "create")

    y = 102
    bead(cv, 28, y + 8, 6.6, PAL_FLOWER["r"])
    bead(cv, 42, y + 3, 5.8, PAL_FLOWER["y"])
    bead(cv, 54, y + 10, 5.2, PAL_FLOWER["g"])

    cv.text(20, y + 28, "把喜欢的图片", size=24, color=C["ink"], bold=True, anchor="lt")
    cv.text(20, y + 58, "变成拼豆图纸", size=24, color=C["ink"], bold=True, anchor="lt")

    # hero cards
    y = 214
    cw, ch = 132, 150
    left, mid_w, right = 20, 70, 390 - 20 - cw
    # left: source photo
    cv.rect(left, y, cw, ch, r=16, fill="#F8FBFA", stroke=C["line"], sw=1)
    paint_flower(cv, left + cw / 2, y + 64, s=0.92)
    cv.text(left + cw / 2, y + ch - 16, "原图", size=11, color=C["muted"], anchor="mm")
    # arrow / label
    mx = left + cw + mid_w / 2
    cv.text(mx, y + 62, "变成", size=11, color=C["ink2"], anchor="mm")
    cv.text(mx, y + 78, "图纸", size=11, color=C["ink2"], anchor="mm")
    # chevron
    cv.line(mx - 10, y + 96, mx + 2, y + 96, C["mint"], 1.6)
    cv.line(mx + 2, y + 96, mx - 2, y + 91, C["mint"], 1.6)
    cv.line(mx + 2, y + 96, mx - 2, y + 101, C["mint"], 1.6)
    # right: bead board
    cv.rect(right, y, cw, ch, r=16, fill=C["white"], stroke=C["line"], sw=1)
    bead_grid(cv, right + 10, y + 10, FLOWER_11, cell=10.2, colors=PAL_FLOWER, peg="#F6F7F6")
    cv.text(right + cw / 2, y + ch - 16, "带色号的施工图", size=11, color=C["muted"], anchor="mm")

    y = 384
    primary_btn(cv, 20, y, 350, 48, "上传图片")
    cv.text(195, y + 60, "相册或拍照，支持 jpg / png", size=11, color=C["muted"], anchor="mt")

    y = 468
    ghost_row(cv, 20, y, 350, 58, "形状与网格画板", "先框出要保留的部分", icon="shape")
    ghost_row(cv, 20, y + 68, 350, 58, "自己画一张", "从空白格子开始摆豆", icon="draw")

    y = 612
    # quiet credit entry, not a banner
    cv.text(195, y, "看广告得 1 积分（示例）", size=12, color=C["mint"], anchor="mm")
    cv.line(195 - 78, y + 10, 195 + 78, y + 10, C["mint"], 0.8)

    # example thumbs
    y = 640
    cv.text(20, y, "也可以从图库里接着做", size=12, color=C["muted"], anchor="lt")
    thumbs = [
        (FLOWER_11, PAL_FLOWER, "小花"),
        (CAT_11, PAL_CAT, "小猫"),
        (BERRY_11, PAL_BERRY, "草莓"),
    ]
    tw = 110
    gap = 10
    x0 = 20
    ty = y + 22
    for i, (pat, pal, name) in enumerate(thumbs):
        x = x0 + i * (tw + gap)
        cv.rect(x, ty, tw, 92, r=12, fill=C["white"], stroke=C["line"], sw=1)
        bead_grid(cv, x + 16, ty + 8, pat, cell=7.0, colors=pal, peg="#F7F7F6")
        cv.text(x + tw / 2, ty + 84, name, size=10, color=C["ink2"], anchor="mm")
    return cv


def page_config() -> Canvas:
    cv = Canvas(390, 1020, C["bg"])
    nav_bar(cv, "配置图纸", back=True, right="豆子库")
    y = 100
    # preview
    cv.rect(20, y, 350, 168, r=16, fill="#F8FBFA", stroke=C["line"], sw=1)
    paint_flower(cv, 110, y + 78, s=1.05)
    cv.line(200, y + 24, 200, y + 144, C["line"], 1)
    cv.text(236, y + 40, "已选原图", size=12, color=C["muted"], anchor="lt")
    cv.text(236, y + 64, "阳台小花", size=16, color=C["ink"], bold=True, anchor="lt")
    cv.text(236, y + 90, "已去掉杂乱背景", size=12, color=C["ink2"], anchor="lt")
    cv.text(236, y + 112, "示例图片，非用户上传", size=10, color=C["hint"], anchor="lt")

    y = 288
    cv.text(20, y, "网格大小", size=13, color=C["ink"], bold=True)
    cv.text(20, y + 22, "按最长边计算格数，另一边会按比例缩", size=11, color=C["muted"])
    stepper(cv, 250, y, "48")
    cv.text(250, y + 40, "宽 48  ·  高 52（示例）", size=10, color=C["hint"])

    y = 360
    cv.text(20, y, "生成方式", size=13, color=C["ink"], bold=True)
    x = 20
    x += chip(cv, x, y + 24, "写实", on=True) + 8
    x += chip(cv, x, y + 24, "卡通", on=False) + 8

    y = 430
    cv.text(20, y, "颜色数量", size=13, color=C["ink"], bold=True)
    cv.text(20, y + 22, "颜色越少，越容易备齐豆子", size=11, color=C["muted"])
    stepper(cv, 250, y, "24")

    y = 496
    cv.text(20, y, "色卡", size=13, color=C["ink"], bold=True)
    cv.text(120, y + 2, "名称仅作示例", size=10, color=C["hint"])
    palettes = ["MARD 221", "MARD 291", "Artkal M221", "Artkal C197", "COCO 291"]
    x, yy = 20, y + 26
    for i, name in enumerate(palettes):
        w = chip(cv, x, yy, name, on=(i == 0))
        x += w + 8
        if x > 300:
            x = 20
            yy += 34
    y = yy + 44

    cv.text(20, y, "豆子规格", size=13, color=C["ink"], bold=True)
    x = 20
    x += chip(cv, x, y + 24, "5 mm  midi", on=True) + 8
    x += chip(cv, x, y + 24, "2.6 mm  mini", on=False)

    y = y + 70
    # options list
    opts = [
        ("自动去掉背景", "浅色背景会尽量擦干净", True),
        ("只用豆子库里的颜色", "已勾选 12 色（示例）", False),
        ("格内标注色号", "施工图每格写下色号", True),
    ]
    for title, sub, on in opts:
        cv.rect(20, y, 350, 56, r=14, fill=C["white"], stroke=C["line"], sw=1)
        cv.text(36, y + 16, title, size=14, color=C["ink"], bold=True, anchor="lt")
        cv.text(36, y + 38, sub, size=11, color=C["muted"], anchor="lt")
        switch(cv, 312, y + 16, on=on)
        y += 66

    cv.text(20, y, "相近色合并  ΔE  5（示例）", size=13, color=C["ink"], bold=True)
    # slim slider
    cv.rect(20, y + 28, 350, 4, r=2, fill=C["line"])
    cv.rect(20, y + 28, 160, 4, r=2, fill=C["mint"])
    cv.circle(180, y + 30, 8, fill=C["white"], stroke=C["mint"], sw=2)
    cv.text(20, y + 46, "0  更保真", size=10, color=C["muted"])
    cv.text(370, y + 46, "12  更省色", size=10, color=C["muted"], anchor="rt")

    y = y + 80
    primary_btn(cv, 20, y, 350, 48, "开始生成")
    cv.text(195, y + 62, "生成在本地完成，不会上传原图（示例说明）", size=11, color=C["muted"], anchor="mt")
    home_indicator(cv)
    return cv


def page_shape() -> Canvas:
    cv = Canvas(390, 900, C["bg"])
    nav_bar(cv, "形状与网格画板", back=True, right="重置")
    # stage
    y = 96
    cv.rect(0, y, 390, 520, r=0, fill="#F7F8F8")
    # dimmed photo area with circular keep
    paint_flower(cv, 195, 330, s=2.15)
    # darken outside circle using a donut: draw 4 rects around isn't perfect.
    # overlay a full dim + punch circle by painting a dark layer with a circular hole.
    # Implement hole: create overlay in pillow directly and also svg mask.
    _dim_outside_circle(cv, 195, 340, 132, alpha=0.20)
    # circle handle
    cv.circle(195, 340, 132, stroke=C["mint"], sw=2, fill="none")
    for ang in (0, 90, 180, 270):
        import math as _m
        px = 195 + _m.cos(_m.radians(ang)) * 132
        py = 340 + _m.sin(_m.radians(ang)) * 132
        cv.circle(px, py, 6, fill=C["white"], stroke=C["mint"], sw=1.5)
    cv.rect(138, 488, 114, 22, r=11, fill=C["white"], stroke=C["line"], sw=1)
    cv.text(195, 499, "保留圆形区域", size=11, color=C["ink2"], anchor="mm")

    y = 628
    cv.text(20, y, "框选方式", size=12, color=C["muted"])
    tools = [
        (True, "圆形", "circle"),
        (False, "矩形", "rect"),
        (False, "擦除", "erase"),
        (False, "移动", "move"),
        (False, "撤销", "undo"),
    ]
    x = 20
    for on, lab, kind in tools:
        cv.rect(x, y + 22, 62, 54, r=12, fill=C["mint_s"] if on else C["white"], stroke=C["mint"] if on else C["line"], sw=1)
        _shape_glyph(cv, x + 31, y + 40, kind, C["mint"] if on else C["ink2"])
        cv.text(x + 31, y + 66, lab, size=10, color=C["mint_d"] if on else C["ink2"], anchor="mm")
        x += 70

    primary_btn(cv, 20, 780, 350, 48, "用这块区域去配置")
    cv.text(195, 842, "不合适的边可以再擦一擦", size=11, color=C["muted"], anchor="mt")
    home_indicator(cv)
    return cv


def _shape_glyph(cv, cx, cy, kind, col):
    if kind == "circle":
        cv.circle(cx, cy, 8, stroke=col, sw=1.5, fill="none")
    elif kind == "rect":
        cv.rect(cx - 8, cy - 7, 16, 14, r=2, stroke=col, sw=1.5, fill="none")
    elif kind == "erase":
        cv.rect(cx - 7, cy - 4, 14, 10, r=2, stroke=col, sw=1.4, fill="none")
        cv.line(cx - 7, cy - 4, cx + 7, cy + 6, col, 1.3)
    elif kind == "move":
        cv.line(cx, cy - 8, cx, cy + 8, col, 1.4)
        cv.line(cx - 8, cy, cx + 8, cy, col, 1.4)
    else:
        cv.line(cx - 6, cy, cx + 2, cy - 6, col, 1.5)
        cv.line(cx - 6, cy, cx + 2, cy + 6, col, 1.5)
        cv.line(cx + 6, cy - 6, cx + 6, cy + 6, col, 1.4)


def _dim_outside_circle(cv: Canvas, cx, cy, r, alpha=0.32):
    # Pillow: dark overlay with circular punch
    layer = Image.new("RGBA", cv.img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.rectangle([0, cv._s(96), cv._s(390), cv._s(616)], fill=(26, 24, 23, int(255 * alpha)))
    d.ellipse([cv._s(cx - r), cv._s(cy - r), cv._s(cx + r), cv._s(cy + r)], fill=(0, 0, 0, 0))
    # The above fills hole with transparent but doesn't punch. Use mask.
    mask = Image.new("L", cv.img.size, 0)
    md = ImageDraw.Draw(mask)
    md.rectangle([0, cv._s(96), cv._s(390), cv._s(616)], fill=int(255 * alpha))
    md.ellipse([cv._s(cx - r), cv._s(cy - r), cv._s(cx + r), cv._s(cy + r)], fill=0)
    dark = Image.new("RGBA", cv.img.size, (26, 24, 23, 255))
    dark.putalpha(mask)
    cv.img = Image.alpha_composite(cv.img, dark)
    cv.draw = ImageDraw.Draw(cv.img)
    # SVG equivalent
    cv._cid += 1
    mid = f"m{cv._cid}"
    # mask: white visible, black hidden. For dim rect minus circle.
    cv._clip_defs.append(
        f'<mask id="{mid}" maskUnits="userSpaceOnUse">'
        f'<rect x="0" y="96" width="390" height="520" fill="white"/>'
        f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="black"/>'
        f"</mask>"
    )
    cv._add(
        f'<rect x="0" y="96" width="390" height="520" fill="#1A1817" fill-opacity="{alpha}" mask="url(#{mid})"/>'
    )


def page_draw() -> Canvas:
    cv = Canvas(390, 860, C["bg"])
    nav_bar(cv, "自己画一张", back=True, right="清空")
    y = 100
    cv.text(20, y, "16 × 16 格子  ·  5 mm（示例）", size=12, color=C["muted"])
    # board
    y = 124
    # 16 visible cells of a 32 grid showing a cat in the middle (use 13 pattern padded)
    # For readability show 16x16 working area
    pat = ["." * 16 for _ in range(16)]
    # place CAT_13 at 1,1
    rows = [list(r) for r in pat]
    for i, row in enumerate(CAT_13):
        for j, ch in enumerate(row):
            if i + 1 < 16 and j + 1 < 16:
                rows[i + 1][j + 1] = ch
    # leave a few beads "in progress" — clear bottom-right of the cat (tail-ish already short)
    # wipe last two pattern rows to imply unfinished? Better: leave the cat complete and a cursor on a cell.
    board = ["".join(r) for r in rows]
    cell = 16
    ox, oy = 20, y
    bead_grid(cv, ox, oy, board, cell=cell, colors=PAL_CAT, peg="#F6F7F6")
    # active cell highlight around nose area (row 8, col 7 of board ~)
    hx, hy = ox + 8 * cell, oy + 8 * cell
    cv.rect(hx, hy, cell, cell, r=2, fill="none", stroke=C["mint"], sw=1.6)

    y = oy + 16 * cell + 16
    cv.text(20, y, "当前颜色  C3", size=12, color=C["ink"], bold=True)
    # palette row
    pal = [
        ("#F3D7B0", "C3"),
        ("#E7C08A", "C6"),
        ("#C48A4A", "C9"),
        ("#2E2A28", "K1"),
        ("#E57A99", "P7"),
        ("#FFF9F3", "W1"),
        ("#F4B7C2", "P4"),
        ("#8FCBE0", "B2"),
        ("#5FA86A", "G5"),
        ("#EE8AA3", "R8"),
    ]
    x = 20
    yy = y + 22
    for i, (col, code) in enumerate(pal):
        on = i == 0
        cv.rect(x, yy, 34, 42, r=8, fill=C["white"], stroke=C["mint"] if on else C["line"], sw=1.2 if on else 1)
        cv.rect(x + 6, yy + 6, 22, 18, r=4, fill=col, stroke="#E6E3E0", sw=0.6)
        cv.text(x + 17, yy + 34, code, size=8, color=C["ink2"], anchor="mm")
        x += 36
        if x > 360:
            break

    y = yy + 56
    cv.text(20, y, "工具", size=12, color=C["muted"])
    tools = [
        (True, "画笔"),
        (False, "填色"),
        (False, "擦除"),
        (False, "对称"),
        (False, "复制"),
        (False, "撤销"),
    ]
    x = 20
    for on, lab in tools:
        w = 54
        cv.rect(x, y + 18, w, 36, r=10, fill=C["mint_s"] if on else C["white"], stroke=C["mint"] if on else C["line"], sw=1)
        cv.text(x + w / 2, y + 36, lab, size=12, color=C["mint_d"] if on else C["ink2"], bold=on, anchor="mm")
        x += w + 8

    y = y + 70
    cv.text(20, y, "左右对称已关闭  ·  可复制已画区域到旁边", size=11, color=C["muted"])
    primary_btn(cv, 20, y + 24, 350, 48, "完成，生成施工图")
    home_indicator(cv)
    return cv


def page_result() -> Canvas:
    cv = Canvas(390, 1120, C["bg"])
    nav_bar(cv, "图纸结果", back=True, right="调整")
    y = 100
    cv.text(20, y, "阳台小花", size=18, color=C["ink"], bold=True)
    cv.text(20, y + 26, "完整 48×52，下方是花头 15×15 局部（示例）  ·  写实  ·  5 mm", size=11, color=C["muted"], max_w=350)
    example_tag(cv, 20, y + 46, "示例图纸")

    # construction sheet 15x15
    y = 176
    cell = 18
    ox = 36
    # column numbers
    for i in range(15):
        cv.text(ox + i * cell + cell / 2, y, str(i + 1), size=8, color=C["hint"], anchor="mm")
    oy = y + 12
    for i in range(15):
        cv.text(24, oy + i * cell + cell / 2, str(i + 1), size=8, color=C["hint"], anchor="mm")
    # codes for every filled cell — drawn under grid via bead_grid's codes? that puts text too low.
    # Draw grid first, then overlay tiny codes on beads.
    bead_grid(cv, ox, oy, FLOWER_15, cell=cell, colors=PAL_FLOWER, peg="#F7F7F6")
    for ry, row in enumerate(FLOWER_15):
        for cx, ch in enumerate(row):
            if ch in (".", " "):
                continue
            code = FLOWER_CODE[ch]
            px = ox + cx * cell + cell / 2
            py = oy + ry * cell + cell * 0.78
            # dark text on light beads, white on dark
            ink = "#FFFFFF" if ch in ("d", "g", "s", "o") else C["ink"]
            cv.text(px, py, code, size=5.5, color=ink, bold=True, anchor="mm")

    y = oy + 15 * cell + 16
    cv.text(20, y, "颜色统计", size=13, color=C["ink"], bold=True)
    cv.text(88, y + 2, "按色号备豆，数量为示例", size=10, color=C["hint"])
    counts = Counter("".join(FLOWER_15).replace(".", ""))
    order = ["p", "r", "d", "y", "o", "l", "g", "s"]
    y += 22
    x = 20
    total = 0
    for ch in order:
        n = counts.get(ch, 0)
        if not n:
            continue
        total += n
        w = color_chip(cv, x, y, PAL_FLOWER[ch], FLOWER_CODE[ch], f"{n} 颗")
        x += w + 8
        if x > 250:
            x = 20
            y += 36
    y += 44
    cv.text(20, y, f"合计  {sum(counts.values())}  颗    用到  {len(counts)}  种颜色（示例）", size=12, color=C["ink2"])

    y += 28
    cv.rect(20, y, 350, 64, r=14, fill=C["white"], stroke=C["line"], sw=1)
    cv.text(36, y + 16, "相近色合并  ΔE  5", size=13, color=C["ink"], bold=True, anchor="lt")
    cv.text(36, y + 40, "觉得色块太碎，可以回去调高一些再生成", size=11, color=C["muted"], anchor="lt")
    cv.text(350, y + 32, "重做", size=13, color=C["mint"], bold=True, anchor="rm")

    y += 80
    primary_btn(cv, 20, y, 350, 48, "保存到相册")
    # secondary actions
    y += 64
    labels = ["发给朋友", "换一格颜色", "整色替换", "镜像保存"]
    x = 20
    for lab in labels:
        w = (350 - 24) / 4
        cv.rect(x, y, w, 40, r=12, fill=C["white"], stroke=C["line"], sw=1)
        cv.text(x + w / 2, y + 20, lab, size=11, color=C["ink"], anchor="mm")
        x += w + 8

    y += 56
    cv.text(20, y, "保存将使用  1  积分（示例）。会员保存不扣次数（示例）。", size=11, color=C["muted"], max_w=350)
    cv.text(20, y + 34, "云端记录最多保留  20  张，较早的会被清理（示例）。需要长期留着的，请先存到相册。", size=11, color=C["muted"], max_w=350)
    home_indicator(cv)
    return cv


def page_library() -> Canvas:
    cv = Canvas(390, 980, C["bg"])
    nav_bar(cv, "豆子库", back=True, right="全选")
    y = 100
    cv.text(20, y, "勾选手头已有的色号，生成时只在这些颜色里配。", size=12, color=C["ink2"], max_w=350)
    example_tag(cv, 20, y + 40, "示例色号，非官方库存")
    cv.rect(20, y + 64, 350, 36, r=18, fill=C["wash"], stroke=C["line"], sw=1)
    cv.circle(38, y + 82, 6, stroke=C["hint"], sw=1.3, fill="none")
    cv.line(42, y + 86, 48, y + 92, C["hint"], 1.3)
    cv.text(58, y + 82, "搜索色号，例如 R8", size=12, color=C["hint"], anchor="lm")

    y = y + 114
    cv.text(20, y, "已勾选  12  色（示例）  ·  色卡共 221 色，这里只列出常用色", size=12, color=C["ink"], bold=True)
    groups = [
        ("粉色  Pink", [("P2", "#F8D4DC"), ("P4", "#F6C2CF"), ("P7", "#E57A99"), ("R8", "#EE8AA3"), ("R12", "#E0567A"), ("R16", "#C43B3B")]),
        ("黄色  Yellow", [("Y1", "#FFF1B8"), ("Y3", "#F2C94C"), ("Y7", "#E59A1C"), ("Y9", "#D4840F")]),
        ("绿色  Green", [("L2", "#8ED08A"), ("G5", "#4EA05A"), ("G8", "#6B9348"), ("G12", "#2F6A3A")]),
        ("蓝色  Blue", [("B2", "#8FCBE0"), ("B6", "#5BA8C8"), ("B11", "#2E6F8F")]),
        ("中性  Neutral", [("W1", "#FFF7F2"), ("C3", "#F3D7B0"), ("C6", "#E7C08A"), ("C9", "#C48A4A"), ("K1", "#2E2A28")]),
    ]
    y += 24
    selected = {"P4", "P7", "R8", "R12", "Y3", "Y7", "L2", "G5", "G8", "B2", "W1", "C3"}
    for title, chips in groups:
        cv.text(20, y, title, size=12, color=C["muted"])
        y += 22
        x = 20
        for code, col in chips:
            on = code in selected
            # custom chip with check
            w = 74
            cv.rect(x, y, w, 32, r=8, fill=C["mint_s"] if on else C["white"], stroke=C["mint"] if on else C["line"], sw=1)
            cv.rect(x + 6, y + 8, 16, 16, r=4, fill=col, stroke="#E6E3E0", sw=0.6)
            cv.text(x + 26, y + 16, code, size=12, color=C["ink"], bold=on, anchor="lm")
            if on:
                cv.circle(x + w - 11, y + 16, 6, fill=C["mint"])
                # check
                cv.line(x + w - 13.5, y + 16, x + w - 11.5, y + 18.5, "#FFFFFF", 1.3)
                cv.line(x + w - 11.5, y + 18.5, x + w - 8.2, y + 13.5, "#FFFFFF", 1.3)
            x += w + 8
            if x > 300:
                x = 20
                y += 40
        y += 48

    cv.rect(20, cv.h - 96, 350, 48, r=16, fill=C["mint"])
    cv.rect(20, cv.h - 94, 350, 46, r=16, fill="none")  # no
    primary_btn(cv, 20, cv.h - 96, 350, 48, "用已选颜色去生成")
    home_indicator(cv)
    return cv


def save_page(cv: Canvas, slug: str):
    svg = SVG / f"{slug}.svg"
    png = PNG / f"{slug}.png"
    cv.save(svg, png)
    print(f"saved {slug}  {cv.w}x{cv.h}  -> {png}")
    return png




def art_card(cv, x, y, w, pat, pal, title, author, likes, cell=None):
    n = len(pat)
    cell = cell or min(9.6, (w - 24) / n)
    grid = n * cell
    art_h = grid + 16
    h = art_h + 52
    cv.rect(x, y, w, h, r=14, fill=C["white"], stroke=C["line"], sw=1)
    bead_grid(cv, x + (w - grid) / 2, y + 8, pat, cell=cell, colors=pal, peg="#F7F7F6")
    cv.text(x + 10, y + art_h + 14, title, size=13, color=C["ink"], bold=True, anchor="lt")
    cv.text(x + 10, y + art_h + 34, author, size=10, color=C["muted"], anchor="lt")
    # heart
    hx, hy = x + w - 36, y + art_h + 28
    cv.circle(hx - 3.2, hy - 1, 3.4, fill=C["berry"])
    cv.circle(hx + 3.2, hy - 1, 3.4, fill=C["berry"])
    cv.polyline(
        [(hx - 6.4, hy), (hx, hy + 7), (hx + 6.4, hy)],
        color=C["berry"],
        sw=0.4,
        close=True,
        fill=C["berry"],
    )
    cv.text(x + w - 10, y + art_h + 34, str(likes), size=10, color=C["ink2"], anchor="rt")
    return h


def page_gallery() -> Canvas:
    cv = Canvas(390, 980, C["bg"])
    nav_bar(cv, "图库", brand=False)
    tab_bar(cv, "gallery")
    y = 100
    cv.text(20, y, "图纸库", size=18, color=C["ink"], bold=True)
    cv.text(20, y + 28, "可以点赞、下载，或选一张接着做（示例作品）", size=12, color=C["ink2"], max_w=350)
    y = 156
    x = 20
    for i, lab in enumerate(("最新", "最热", "小花", "动物", "食物")):
        x += chip(cv, x, y, lab, on=(i == 0)) + 8
    y = 200
    cards = [
        (FLOWER_11, PAL_FLOWER, "阳台小花", "豆豆妈  ·  示例", 128),
        (CAT_11, PAL_CAT, "窗台小猫", "晚风  ·  示例", 86),
        (BERRY_11, PAL_BERRY, "一颗草莓", "小粉格  ·  示例", 64),
        (ORANGE_11, PAL_ORANGE, "一瓣橘子", "阿橙  ·  示例", 41),
        (GRAPE_11, PAL_GRAPE, "一串葡萄", "紫紫  ·  示例", 37),
        (HEART_11, PAL_HEART, "小心心", "针线盒  ·  示例", 92),
    ]
    col_w = 170
    gap = 10
    xs = [20, 20 + col_w + gap]
    ys = [y, y]
    for i, item in enumerate(cards):
        c = i % 2
        h = art_card(cv, xs[c], ys[c], col_w, *item)
        ys[c] += h + 12
    return cv


def page_gallery_detail() -> Canvas:
    cv = Canvas(390, 980, C["bg"])
    nav_bar(cv, "图纸详情", back=True)
    y = 100
    cv.rect(20, y, 350, 350, r=16, fill=C["white"], stroke=C["line"], sw=1)
    bead_grid(cv, 55, y + 20, FLOWER_15, cell=18.4, colors=PAL_FLOWER, peg="#F7F7F6")
    y = 466
    cv.text(20, y, "阳台小花", size=20, color=C["ink"], bold=True)
    cv.text(20, y + 30, "豆豆妈  ·  48 × 52 格  ·  5 mm（示例）", size=12, color=C["ink2"])
    y += 58
    # stats row
    for i, (n, lab) in enumerate((("128", "喜欢"), ("36", "下载"), ("12", "接着做"))):
        x = 20 + i * 116
        cv.rect(x, y, 108, 54, r=12, fill=C["wash"], stroke=C["line"], sw=1)
        cv.text(x + 54, y + 18, n, size=16, color=C["ink"], bold=True, anchor="mm")
        cv.text(x + 54, y + 38, lab, size=11, color=C["muted"], anchor="mm")
    y += 70
    cv.text(20, y, "作者说", size=12, color=C["muted"])
    cv.text(20, y + 22, "用手机随手拍的阳台小花，去掉花盆以后只留花头，颜色收成 8 种，比较好备豆。", size=13, color=C["ink2"], max_w=350)
    y += 80
    primary_btn(cv, 20, y, 350, 48, "下载这张图纸")
    y += 60
    # two secondary
    cv.rect(20, y, 170, 44, r=14, fill=C["white"], stroke=C["line"], sw=1)
    cv.text(105, y + 22, "点赞  128", size=14, color=C["ink"], anchor="mm")
    cv.rect(200, y, 170, 44, r=14, fill=C["white"], stroke=C["line"], sw=1)
    cv.text(285, y + 22, "自己做一张", size=14, color=C["mint_d"], bold=True, anchor="mm")
    y += 60
    cv.text(20, y, "下载后可在记录里查看。点赞与下载数为示例。", size=11, color=C["muted"], max_w=350)
    home_indicator(cv)
    return cv


def page_sheets() -> Canvas:
    cv = Canvas(390, 980, C["bg"])
    nav_bar(cv, "素材", brand=False)
    tab_bar(cv, "sheets")
    y = 100
    cv.text(20, y, "素材库", size=18, color=C["ink"], bold=True)
    cv.text(20, y + 28, "这些是小程序里的示例素材", size=12, color=C["ink2"], max_w=350)
    y = 160
    sources = [
        ("小花", paint_flower, 1.0, C["mint_s"]),
        ("小猫", paint_cat, 0.92, C["gold_s"]),
        ("草莓", paint_berry, 1.05, C["berry_s"]),
        ("橘子", "orange", 1.0, "#FFF6EA"),
        ("葡萄", "grape", 1.0, C["lav_s"]),
        ("心形参考", "heart", 1.0, C["berry_s"]),
    ]
    col_w, col_h = 170, 196
    gap = 10
    for i, (name, fn, s, wash) in enumerate(sources):
        c, r = i % 2, i // 2
        x = 20 + c * (col_w + gap)
        yy = y + r * (col_h + 12)
        cv.rect(x, yy, col_w, col_h, r=14, fill=wash, stroke=C["line"], sw=1)
        cx, cy = x + col_w / 2, yy + 86
        if fn == "orange":
            _paint_orange(cv, cx, cy, 1.0)
        elif fn == "grape":
            _paint_grape(cv, cx, cy, 1.0)
        elif fn == "heart":
            _paint_heart(cv, cx, cy, 1.1)
        else:
            fn(cv, cx, cy, s)
        cv.text(x + 12, yy + col_h - 36, name, size=14, color=C["ink"], bold=True, anchor="lt")
        cv.text(x + 12, yy + col_h - 16, "用这张生成", size=11, color=C["mint_d"], anchor="lt")
    return cv


def _paint_orange(cv, cx, cy, s=1.0):
    cv.circle(cx, cy + 4 * s, 26 * s, fill="#F0A14A")
    cv.circle(cx - 6 * s, cy - 2 * s, 18 * s, fill="#F7B56A", opacity=0.45)
    cv.ellipse(cx + 2 * s, cy - 22 * s, 8 * s, 4 * s, fill="#5FA86A", angle=-20)
    cv.ellipse(cx - 8 * s, cy - 20 * s, 7 * s, 3.2 * s, fill="#8ED08A", angle=30)
    for a in range(8):
        import math as _m
        ang = a * 45
        cv.line(cx, cy + 4 * s, cx + _m.cos(_m.radians(ang)) * 22 * s, cy + 4 * s + _m.sin(_m.radians(ang)) * 22 * s, "#E07A20", 0.6)


def _paint_grape(cv, cx, cy, s=1.0):
    cols = ["#B08AD9", "#8B6FBF", "#5E3F96", "#B08AD9", "#8B6FBF"]
    pts = [(-10, -4), (4, -8), (16, -2), (-4, 10), (10, 8), (2, 20), (-12, 16), (16, 18)]
    for (dx, dy), col in zip(pts, cols * 3):
        cv.circle(cx + dx * s, cy + dy * s, 9.5 * s, fill=col)
        cv.ellipse(cx + dx * s - 3 * s, cy + dy * s - 3 * s, 2.4 * s, 1.6 * s, fill="#FFFFFF", opacity=0.35)
    cv.line(cx + 2 * s, cy - 18 * s, cx + 2 * s, cy - 32 * s, "#5FA86A", 2 * s)
    cv.ellipse(cx + 10 * s, cy - 26 * s, 8 * s, 3.5 * s, fill="#8ED08A", angle=20)


def _paint_heart(cv, cx, cy, s=1.0):
    cv.circle(cx - 10 * s, cy - 6 * s, 12 * s, fill="#E25B5B")
    cv.circle(cx + 10 * s, cy - 6 * s, 12 * s, fill="#E25B5B")
    cv.polyline(
        [(cx - 21 * s, cy - 2 * s), (cx, cy + 22 * s), (cx + 21 * s, cy - 2 * s)],
        color="#E25B5B",
        sw=0.4,
        close=True,
        fill="#E25B5B",
    )
    cv.ellipse(cx - 12 * s, cy - 10 * s, 4 * s, 2.2 * s, fill="#FFFFFF", opacity=0.4)


def page_sheets_detail() -> Canvas:
    cv = Canvas(390, 820, C["bg"])
    nav_bar(cv, "素材详情", back=True)
    y = 100
    cv.rect(20, y, 350, 360, r=16, fill="#FFF6EA", stroke=C["line"], sw=1)
    paint_berry(cv, 195, y + 180, s=2.4)
    y = 480
    cv.text(20, y, "一颗草莓", size=20, color=C["ink"], bold=True)
    cv.text(20, y + 30, "食物  ·  示例素材  ·  适合 24–48 格", size=12, color=C["ink2"])
    cv.text(20, y + 56, "红豆和浅色籽比较分明，生成时可以用写实模式，颜色数量开到 12 左右就够（示例建议）。", size=13, color=C["ink2"], max_w=350)
    primary_btn(cv, 20, 640, 350, 48, "用这张生成图纸")
    cv.rect(20, 700, 350, 44, r=14, fill=C["white"], stroke=C["line"], sw=1)
    cv.text(195, 722, "先送到形状画板裁一下", size=14, color=C["ink"], anchor="mm")
    home_indicator(cv)
    return cv


def history_rows(cv, y, items, empty=False):
    if empty:
        return y
    for thumb, pal, title, meta, sta in items:
        cv.rect(20, y, 350, 84, r=14, fill=C["white"], stroke=C["line"], sw=1)
        cv.rect(32, y + 10, 64, 64, r=10, fill=C["wash"], stroke=C["line"], sw=1)
        bead_grid(cv, 36, y + 14, thumb, cell=5.1, colors=pal, peg="#F7F7F6")
        cv.text(108, y + 20, title, size=14, color=C["ink"], bold=True, anchor="lt")
        cv.text(108, y + 42, meta, size=11, color=C["muted"], anchor="lt")
        cv.text(108, y + 60, sta, size=11, color=C["mint_d"] if "已保存" in sta else C["ink2"], anchor="lt")
        cv.line(348, y + 42, 354, y + 36, C["hint"], 1.3)
        cv.line(348, y + 42, 354, y + 48, C["hint"], 1.3)
        y += 96
    return y


def page_history() -> Canvas:
    cv = Canvas(390, 900, C["bg"])
    nav_bar(cv, "制作记录", brand=False)
    tab_bar(cv, "history")
    y = 100
    cv.text(20, y, "做过的图纸", size=18, color=C["ink"], bold=True)
    example_tag(cv, 20, y + 32, "示例记录")
    cv.text(20, y + 56, "云端最多保留 20 张，较早的会被清理（示例）。重要的请先存到相册。", size=11, color=C["muted"], max_w=350)
    y = 196
    items = [
        (FLOWER_11, PAL_FLOWER, "阳台小花", "今天  08:16  ·  48×52  ·  5 mm", "已保存到相册"),
        (CAT_11, PAL_CAT, "窗台小猫", "昨天  21:04  ·  32×32  ·  5 mm", "仅云端保留"),
        (BERRY_11, PAL_BERRY, "一颗草莓", "11月20日  ·  24×28  ·  2.6 mm", "已保存到相册"),
        (ORANGE_11, PAL_ORANGE, "一瓣橘子", "11月18日  ·  24×24  ·  5 mm", "仅云端保留"),
    ]
    history_rows(cv, y, items)
    cv.text(195, 780, "一共 4 张（示例）", size=11, color=C["hint"], anchor="mm")
    return cv


def page_history_empty() -> Canvas:
    cv = Canvas(390, 844, C["bg"])
    nav_bar(cv, "制作记录", brand=False)
    tab_bar(cv, "history")
    # empty pegboard
    y = 280
    cv.rect(121, y, 148, 148, r=16, fill="#F7F7F6", stroke=C["line"], sw=1)
    for r in range(8):
        for c in range(8):
            cv.circle(121 + 18 + c * 16, y + 18 + r * 16, 2.2, fill="#E6E3E0")
    cv.text(195, y + 180, "还没有做过图纸", size=17, color=C["ink"], bold=True, anchor="mt")
    cv.text(195, y + 210, "上传一张图片，或从图库里挑一张接着做", size=12, color=C["muted"], anchor="mt")
    primary_btn(cv, 70, y + 240, 250, 44, "去创作")
    return cv


def page_checkin() -> Canvas:
    cv = Canvas(390, 920, C["bg"])
    nav_bar(cv, "签到", brand=False)
    tab_bar(cv, "checkin")
    y = 100
    cv.text(20, y, "今天也来领一颗积分", size=18, color=C["ink"], bold=True)
    example_tag(cv, 20, y + 32, "积分规则为示例")
    y = 156
    cv.rect(20, y, 350, 84, r=16, fill=C["mint_s"], stroke=C["line"], sw=1)
    cv.text(36, y + 22, "连续签到  4  天", size=16, color=C["ink"], bold=True, anchor="lt")
    cv.text(36, y + 50, "今日已领取  +1  积分，当前  28  分（示例）", size=12, color=C["ink2"], anchor="lt")
    # calendar
    y = 260
    cv.text(20, y, "2026年11月", size=15, color=C["ink"], bold=True)
    import datetime as _dt
    # confirm first weekday
    first = _dt.date(2026, 11, 1)
    # Sunday-start: (weekday+1)%7, Monday=0 -> Sun=6 -> 0 for Sunday start: (weekday+1)%7
    # Monday=0: Nov 1 2026... we'll compute below; draw headers 日一二三四五六
    headers = list("日一二三四五六")
    y = 290
    cell = 46
    ox = 20
    for i, h in enumerate(headers):
        cv.text(ox + i * cell + cell / 2, y, h, size=11, color=C["muted"], anchor="mm")
    start = (first.weekday() + 1) % 7  # 0=Sunday
    today = 24
    stamped = {1, 3, 5, 8, 9, 12, 15, 18, 21, 22, 23, 24}
    y = 310
    row = 0
    for d in range(1, 31):
        idx = start + d - 1
        r, c = divmod(idx, 7)
        x = ox + c * cell
        yy = y + r * cell
        if d == today:
            cv.circle(x + cell / 2, yy + cell / 2, 16, fill=C["mint"])
            cv.text(x + cell / 2, yy + cell / 2, str(d), size=13, color="#FFFFFF", bold=True, anchor="mm")
        elif d in stamped:
            cv.circle(x + cell / 2, yy + cell / 2, 16, fill=C["white"], stroke=C["mint"], sw=1.2)
            cv.text(x + cell / 2, yy + cell / 2, str(d), size=13, color=C["mint_d"], bold=True, anchor="mm")
            # tiny bead
            cv.circle(x + cell / 2 + 10, yy + 10, 3, fill=C["berry"])
        else:
            col = C["hint"] if d > today else C["ink2"]
            cv.text(x + cell / 2, yy + cell / 2, str(d), size=13, color=col, anchor="mm")
        row = r
    y = y + (row + 1) * cell + 12
    # actions
    cv.rect(20, y, 350, 56, r=14, fill=C["white"], stroke=C["line"], sw=1)
    cv.text(36, y + 18, "看一条广告", size=14, color=C["ink"], bold=True, anchor="lt")
    cv.text(36, y + 38, "再得  1  积分（示例，每天次数有限）", size=11, color=C["muted"], anchor="lt")
    cv.text(350, y + 28, "去观看", size=13, color=C["mint"], bold=True, anchor="rm")
    y += 68
    cv.rect(20, y, 350, 56, r=14, fill=C["white"], stroke=C["line"], sw=1)
    cv.text(36, y + 18, "邀请朋友", size=14, color=C["ink"], bold=True, anchor="lt")
    cv.text(36, y + 38, "每成功邀请 1 人  +2  积分（示例）", size=11, color=C["muted"], anchor="lt")
    cv.text(350, y + 28, "去邀请", size=13, color=C["mint"], bold=True, anchor="rm")
    return cv


def page_mine() -> Canvas:
    cv = Canvas(390, 980, C["bg"])
    nav_bar(cv, "我的", brand=False)
    tab_bar(cv, "mine")
    y = 104
    # avatar: bead flower mini
    cv.circle(48, y + 28, 28, fill=C["mint_s"], stroke=C["line"], sw=1)
    bead(cv, 48, y + 22, 7, PAL_FLOWER["r"])
    bead(cv, 40, y + 32, 5.5, PAL_FLOWER["y"])
    bead(cv, 56, y + 32, 5.5, PAL_FLOWER["g"])
    cv.text(86, y + 12, "豆芽", size=18, color=C["ink"], bold=True, anchor="lt")
    cv.text(86, y + 40, "未开通会员（示例）", size=12, color=C["ink2"], anchor="lt")

    y = 176
    # points card
    cv.rect(20, y, 350, 88, r=16, fill=C["white"], stroke=C["line"], sw=1)
    cv.text(36, y + 18, "当前积分（示例）", size=11, color=C["muted"], anchor="lt")
    cv.text(36, y + 48, "28", size=28, color=C["ink"], bold=True, anchor="lt")
    cv.text(96, y + 54, "分", size=13, color=C["ink2"], anchor="lt")
    cv.rect(230, y + 26, 120, 36, r=18, fill=C["mint"])
    cv.text(290, y + 44, "去商城看看", size=13, color="#FFFFFF", bold=True, anchor="mm")

    y = 282
    menus = [
        ("豆子库", "已选 12 色（示例）", False),
        ("积分商城", "用积分兑示例商品", False),
        ("邀请好友", "已邀请 2 人（示例）", False),
        ("意见箱", "写下使用中的问题", False),
        ("关于拼豆图纸吖", "版本 示例 1.2.0", False),
    ]
    for title, sub, _ in menus:
        cv.rect(20, y, 350, 58, r=14, fill=C["white"], stroke=C["line"], sw=1)
        cv.text(36, y + 14, title, size=14, color=C["ink"], bold=True, anchor="lt")
        cv.text(36, y + 36, sub, size=11, color=C["muted"], anchor="lt")
        cv.line(348, y + 29, 354, y + 23, C["hint"], 1.3)
        cv.line(348, y + 29, 354, y + 35, C["hint"], 1.3)
        y += 66

    cv.text(20, y + 4, "管理员入口（示例，仅管理员可见）", size=12, color=C["muted"])
    y += 28
    for title, sub in (("商品管理", "上架、下架与库存"), ("公告管理", "发布与下线公告")):
        cv.rect(20, y, 350, 58, r=14, fill=C["lav_s"], stroke=C["line"], sw=1)
        cv.rect(20, y, 4, 58, r=0, fill=C["lav"])
        cv.text(36, y + 14, title, size=14, color=C["ink"], bold=True, anchor="lt")
        cv.text(36, y + 36, sub, size=11, color=C["ink2"], anchor="lt")
        cv.line(348, y + 29, 354, y + 23, C["hint"], 1.3)
        cv.line(348, y + 29, 354, y + 35, C["hint"], 1.3)
        y += 66
    return cv


def page_mall() -> Canvas:
    cv = Canvas(390, 1040, C["bg"])
    nav_bar(cv, "积分商城", back=True)
    y = 100
    cv.text(20, y, "用积分换小东西", size=18, color=C["ink"], bold=True)
    example_tag(cv, 20, y + 32, "商品与价格均为示例")
    cv.text(20, y + 56, "当前积分  28（示例）  ·  兑换不会走真实支付", size=12, color=C["ink2"])
    goods = [
        (PAL_HEART, HEART_11, "小贴纸一套", "装饰用，兑换后示例发放", "20 积分", True),
        (PAL_FLOWER, FLOWER_11, "8 色基础补豆包", "适合入门备色", "80 积分", False),
        (PAL_CAT, CAT_11, "粉色系扩展包", "P2–R16 一组", "120 积分", False),
        (PAL_BERRY, BERRY_11, "图纸保存次卡 ×10", "不够积分时用来保存", "50 积分", False),
        (PAL_GRAPE, GRAPE_11, "月度会员（示例）", "期内保存不扣次数（示例）", "300 积分", False),
    ]
    y = 196
    for pal, pat, title, sub, price, able in goods:
        cv.rect(20, y, 350, 100, r=14, fill=C["white"], stroke=C["line"], sw=1)
        cv.rect(32, y + 16, 68, 68, r=10, fill=C["wash"], stroke=C["line"], sw=1)
        bead_grid(cv, 36, y + 20, pat, cell=5.4, colors=pal, peg="#F7F7F6")
        cv.text(114, y + 20, title, size=15, color=C["ink"], bold=True, anchor="lt")
        cv.text(114, y + 44, sub, size=12, color=C["muted"], anchor="lt")
        cv.text(114, y + 70, price, size=14, color=C["mint_d"], bold=True, anchor="lt")
        if able:
            cv.rect(270, y + 32, 84, 32, r=16, fill=C["mint"])
            cv.text(312, y + 48, "兑换", size=13, color="#FFFFFF", bold=True, anchor="mm")
        else:
            cv.rect(270, y + 32, 84, 32, r=16, fill=C["line2"], stroke=C["line"], sw=1)
            cv.text(312, y + 48, "积分不足", size=11, color=C["muted"], anchor="mm")
        y += 112
    cv.text(20, y + 4, "积分不够时，可以去签到或看广告领取（示例）。", size=11, color=C["muted"], max_w=350)
    home_indicator(cv)
    return cv


def page_feedback() -> Canvas:
    cv = Canvas(390, 920, C["bg"])
    nav_bar(cv, "意见箱", back=True)
    y = 100
    cv.text(20, y, "使用中遇到问题，可以写在这里", size=16, color=C["ink"], bold=True, max_w=350)
    y = 148
    cv.text(20, y, "问题类型", size=12, color=C["muted"])
    x = 20
    y = 172
    for i, lab in enumerate(("图纸不准", "积分问题", "保存失败", "其他")):
        w = chip(cv, x, y, lab, on=(i == 0))
        x += w + 8
    y = 216
    cv.text(20, y, "具体说明", size=12, color=C["muted"])
    cv.rect(20, y + 22, 350, 140, r=14, fill=C["white"], stroke=C["line"], sw=1)
    cv.text(36, y + 40, "生成后有几片花瓣的颜色和原图差得比较多，想知道是把色数调高，还是换卡通模式。", size=13, color=C["ink2"], max_w=318)
    y = 396
    cv.text(20, y, "联系方式（选填）", size=12, color=C["muted"])
    cv.rect(20, y + 22, 350, 44, r=12, fill=C["white"], stroke=C["line"], sw=1)
    cv.text(36, y + 44, "微信：douya_demo（示例）", size=13, color=C["ink2"], anchor="lm")
    primary_btn(cv, 20, 490, 350, 48, "提交意见")
    y = 560
    cv.text(20, y, "我提过的（示例）", size=13, color=C["ink"], bold=True)
    tickets = [
        ("11月21日  ·  保存失败", "已回复", "请检查积分是否用完。会员保存不扣次数（示例回复）。"),
        ("11月12日  ·  其他", "处理中", "希望图库可以按格子数量筛选。"),
    ]
    y += 24
    for title, sta, body in tickets:
        cv.rect(20, y, 350, 88, r=14, fill=C["white"], stroke=C["line"], sw=1)
        cv.text(36, y + 16, title, size=13, color=C["ink"], bold=True, anchor="lt")
        col = C["mint_d"] if sta == "已回复" else "#A07410"
        bg = C["mint_s"] if sta == "已回复" else C["gold_s"]
        tw = cv.measure(sta, 10, True)
        cv.rect(330 - tw - 10, y + 12, tw + 16, 20, r=8, fill=bg)
        cv.text(330 - (tw + 16) / 2 + 0, y + 22, sta, size=10, color=col, bold=True, anchor="mm")
        # fix label pos: center of the chip
        cv.text(36, y + 42, body, size=12, color=C["ink2"], max_w=318)
        y += 100
    home_indicator(cv)
    return cv


def admin_badge(cv, x, y):
    lab = "管理员界面 · 示例"
    tw = cv.measure(lab, 10, True)
    cv.rect(x, y, tw + 14, 18, r=9, fill=C["lav_s"], stroke=C["lav"], sw=1)
    cv.text(x + 7, y + 9, lab, size=10, color="#5A4E96", bold=True, anchor="lm")


def page_mall_admin() -> Canvas:
    cv = Canvas(390, 980, C["bg"])
    nav_bar(cv, "商品管理", back=True, right="新增")
    admin_badge(cv, 20, 100)
    y = 128
    cv.text(20, y, "商城商品（示例数据）", size=16, color=C["ink"], bold=True)
    cv.text(20, y + 26, "这里改动不会同步到真实环境。", size=12, color=C["muted"])
    rows = [
        ("8 色基础补豆包", "80 积分", "上架中", "库存  120"),
        ("粉色系扩展包", "120 积分", "上架中", "库存  36"),
        ("图纸保存次卡 ×10", "50 积分", "上架中", "库存  540"),
        ("月度会员（示例）", "300 积分", "已下架", "库存  —"),
        ("透明拼豆垫板", "200 积分", "上架中", "库存  18"),
    ]
    y = 188
    for title, price, sta, stock in rows:
        cv.rect(20, y, 350, 86, r=14, fill=C["white"], stroke=C["line"], sw=1)
        cv.text(36, y + 16, title, size=14, color=C["ink"], bold=True, anchor="lt")
        cv.text(36, y + 38, f"{price}    {stock}", size=12, color=C["ink2"], anchor="lt")
        on = sta == "上架中"
        tw = cv.measure(sta, 10, True)
        cv.rect(36, y + 56, tw + 14, 18, r=9, fill=C["mint_s"] if on else C["line2"])
        cv.text(43, y + 65, sta, size=10, color=C["mint_d"] if on else C["muted"], bold=True, anchor="lm")
        cv.text(350, y + 28, "编辑", size=13, color=C["mint"], anchor="rm")
        cv.text(350, y + 52, "下架" if on else "上架", size=12, color=C["ink2"], anchor="rm")
        y += 98
    cv.rect(20, y, 350, 48, r=16, fill=C["white"], stroke=C["mint"], sw=1)
    cv.text(195, y + 24, "＋  新增示例商品", size=15, color=C["mint_d"], bold=True, anchor="mm")
    home_indicator(cv)
    return cv


def page_notice_admin() -> Canvas:
    cv = Canvas(390, 960, C["bg"])
    nav_bar(cv, "公告管理", back=True, right="发布")
    admin_badge(cv, 20, 100)
    y = 128
    cv.text(20, y, "公告列表（示例）", size=16, color=C["ink"], bold=True)
    notices = [
        ("云端记录上限说明", "已发布", "11月22日", "云端最多保留 20 张图纸，重要作品请先保存到相册。"),
        ("积分商城即将上新", "已发布", "11月18日", "准备了一组补豆包，具体上线时间以发布为准（示例）。"),
        ("草稿：会员说明改写", "草稿", "11月15日", "会员保存是否扣积分的文案还在改。"),
    ]
    y = 164
    for title, sta, date, body in notices:
        cv.rect(20, y, 350, 110, r=14, fill=C["white"], stroke=C["line"], sw=1)
        cv.text(36, y + 16, title, size=14, color=C["ink"], bold=True, anchor="lt")
        cv.text(36, y + 38, date, size=11, color=C["muted"], anchor="lt")
        on = sta == "已发布"
        tw = cv.measure(sta, 10, True)
        cv.rect(330 - tw - 14, y + 14, tw + 14, 18, r=9, fill=C["mint_s"] if on else C["gold_s"])
        cv.text(330 - (tw + 14) / 2, y + 23, sta, size=10, color=C["mint_d"] if on else "#A07410", bold=True, anchor="mm")
        cv.text(36, y + 58, body, size=12, color=C["ink2"], max_w=318)
        cv.text(36, y + 90, "编辑", size=12, color=C["mint"], anchor="lt")
        cv.text(80, y + 90, "下线" if on else "发布", size=12, color=C["ink2"], anchor="lt")
        y += 122
    # composer preview
    cv.text(20, y, "新公告", size=13, color=C["ink"], bold=True)
    y += 24
    cv.rect(20, y, 350, 44, r=12, fill=C["white"], stroke=C["line"], sw=1)
    cv.text(36, y + 22, "标题", size=13, color=C["hint"], anchor="lm")
    cv.rect(20, y + 54, 350, 72, r=12, fill=C["white"], stroke=C["line"], sw=1)
    cv.text(36, y + 70, "正文", size=13, color=C["hint"], anchor="lt")
    home_indicator(cv)
    return cv


def page_privacy() -> Canvas:
    cv = Canvas(390, 844, C["bg"])
    # faded home background
    nav_bar(cv, "拼豆图纸吖", brand=True)
    cv.text(20, 110, "把喜欢的图片", size=24, color=C["ink"], bold=True)
    cv.text(20, 140, "变成拼豆图纸", size=24, color=C["ink"], bold=True)
    cv.rect(20, 200, 350, 48, r=16, fill=C["mint"], opacity=0.35)
    # dim
    layer = Image.new("RGBA", cv.img.size, (255, 255, 255, 140))
    cv.img = Image.alpha_composite(cv.img, layer)
    cv.draw = ImageDraw.Draw(cv.img)
    cv._add('<rect x="0" y="0" width="390" height="844" fill="#FFFFFF" fill-opacity="0.55"/>')
    # sheet
    cv.shadow(0, 300, 390, 544, r=20, dy=-2, blur=8, alpha=20)
    cv.rect(0, 300, 390, 544, r=20, fill=C["white"])
    cv.rect(163, 312, 64, 4, r=2, fill=C["line"])
    cv.text(20, 336, "使用前先看一眼", size=18, color=C["ink"], bold=True)
    cv.text(20, 372, "拼豆图纸吖会申请相册和相机权限，只用来读取你要做成图纸的图片。登录和积分信息会存在云端。你可以稍后在微信设置里关闭授权。", size=14, color=C["ink2"], max_w=350)
    cv.text(20, 470, "生成过程在本地完成的说明、积分增减，页面里会另行标注为示例，以免和线上规则混淆。", size=13, color=C["muted"], max_w=350)
    primary_btn(cv, 20, 540, 350, 48, "同意并继续")
    cv.rect(20, 600, 350, 44, r=14, fill=C["white"], stroke=C["line"], sw=1)
    cv.text(195, 622, "先看看", size=14, color=C["ink2"], anchor="mm")
    home_indicator(cv)
    return cv


def page_blank_size() -> Canvas:
    cv = Canvas(390, 820, C["bg"])
    nav_bar(cv, "空白画布", back=True)
    y = 100
    cv.text(20, y, "从空白格子开始摆豆", size=18, color=C["ink"], bold=True)
    cv.text(20, y + 30, "先选画布大小和豆子规格（示例尺寸）", size=12, color=C["ink2"])
    y = 156
    cv.text(20, y, "格子数量", size=13, color=C["ink"], bold=True)
    sizes = [("16 × 16", False), ("24 × 24", False), ("32 × 32", True), ("48 × 48", False)]
    x = 20
    for lab, on in sizes:
        w = 82
        cv.rect(x, y + 24, w, 40, r=12, fill=C["mint_s"] if on else C["white"], stroke=C["mint"] if on else C["line"], sw=1)
        cv.text(x + w / 2, y + 44, lab, size=12, color=C["mint_d"] if on else C["ink"], bold=on, anchor="mm")
        x += w + 8
    y = 240
    cv.text(20, y, "豆子规格", size=13, color=C["ink"], bold=True)
    x = 20
    x += chip(cv, x, y + 24, "5 mm  midi", on=True) + 8
    chip(cv, x, y + 24, "2.6 mm  mini", on=False)
    y = 314
    cv.text(20, y, "预览", size=12, color=C["muted"])
    # 16x16 empty pegs representing 32 (show 16 for clarity)
    cv.rect(79, y + 20, 232, 232, r=14, fill="#F7F7F6", stroke=C["line"], sw=1)
    for r in range(16):
        for c in range(16):
            cv.circle(79 + 14 + c * 13.5, y + 34 + r * 13.5, 2.0, fill="#E1DEDB")
    cv.text(195, y + 266, "32 × 32，进入后可以放大绘制", size=11, color=C["muted"], anchor="mm")
    primary_btn(cv, 20, 680, 350, 48, "开始画")
    home_indicator(cv)
    return cv


def page_generating() -> Canvas:
    cv = Canvas(390, 844, C["bg"])
    nav_bar(cv, "生成中", back=True)
    cv.text(195, 130, "正在把图片铺成格子", size=18, color=C["ink"], bold=True, anchor="mt")
    cv.text(195, 162, "正在配色并统计每颗豆子的色号", size=13, color=C["ink2"], anchor="mt")
    # board with flower only half filled
    partial = []
    for i, row in enumerate(FLOWER_15):
        if i < 9:
            partial.append(row)
        else:
            partial.append("." * 15)
    ox, oy = 75, 200
    bead_grid(cv, ox, oy, partial, cell=16, colors=PAL_FLOWER, peg="#F7F7F6")
    # progress
    y = 470
    cv.rect(60, y, 270, 8, r=4, fill=C["line"])
    cv.rect(60, y, 168, 8, r=4, fill=C["mint"])
    cv.text(195, y + 28, "62%    大约还要 5 秒（示例）", size=12, color=C["ink2"], anchor="mt")
    cv.text(195, 560, "可以先把手机放到一边，生成结束后会停在结果页。", size=12, color=C["muted"], max_w=310, anchor="mt")
    # three bouncing beads as a cute wait cue
    bead(cv, 165, 640, 8, PAL_FLOWER["r"])
    bead(cv, 195, 628, 9, PAL_FLOWER["y"])
    bead(cv, 227, 640, 8, PAL_FLOWER["g"])
    home_indicator(cv)
    return cv


def page_gallery_empty() -> Canvas:
    cv = Canvas(390, 844, C["bg"])
    nav_bar(cv, "图库", brand=False)
    tab_bar(cv, "gallery")
    y = 156
    cv.rect(20, y, 350, 36, r=18, fill=C["wash"], stroke=C["line"], sw=1)
    cv.circle(38, y + 18, 6, stroke=C["hint"], sw=1.3, fill="none")
    cv.line(42, y + 22, 48, y + 28, C["hint"], 1.3)
    cv.text(58, y + 18, "小恐龙", size=13, color=C["ink"], anchor="lm")
    y = 300
    cv.rect(121, y, 148, 148, r=16, fill="#F7F7F6", stroke=C["line"], sw=1)
    for r in range(8):
        for c in range(8):
            cv.circle(121 + 18 + c * 16, y + 18 + r * 16, 2.2, fill="#E6E3E0")
    cv.text(195, y + 180, "没有搜到相关图纸", size=17, color=C["ink"], bold=True, anchor="mt")
    cv.text(195, y + 210, "换个词试试，或先上传自己的图片来做一张", size=12, color=C["muted"], anchor="mt", max_w=300)
    primary_btn(cv, 70, y + 250, 250, 44, "去创作")
    return cv


PAGES = [
    ("01-创作", "创作", "用户界面", page_home),
    ("02-配置图纸", "配置图纸", "用户界面", page_config),
    ("03-形状与网格画板", "形状与网格画板", "用户界面", page_shape),
    ("04-自己画", "自己画", "用户界面", page_draw),
    ("05-图纸结果", "图纸结果", "用户界面", page_result),
    ("06-豆子库", "豆子库", "用户界面", page_library),
    ("07-图库", "图库", "用户界面", page_gallery),
    ("08-图库详情", "图库详情", "用户界面", page_gallery_detail),
    ("09-素材", "素材", "用户界面", page_sheets),
    ("10-素材详情", "素材详情", "用户界面", page_sheets_detail),
    ("11-制作记录", "制作记录", "用户界面", page_history),
    ("12-签到", "签到", "用户界面", page_checkin),
    ("13-我的", "我的", "用户界面", page_mine),
    ("14-积分商城", "积分商城", "用户界面", page_mall),
    ("15-意见箱", "意见箱", "用户界面", page_feedback),
    ("16-商品管理", "商品管理", "管理员界面", page_mall_admin),
    ("17-公告管理", "公告管理", "管理员界面", page_notice_admin),
    ("18-状态-隐私同意", "隐私同意", "关键状态", page_privacy),
    ("19-状态-空白画布", "空白画布", "关键状态", page_blank_size),
    ("20-状态-生成等待", "生成中", "关键状态", page_generating),
    ("21-状态-记录空态", "记录空态", "关键状态", page_history_empty),
    ("22-状态-图库空态", "图库空态", "关键状态", page_gallery_empty),
]


def save_page(cv: Canvas, slug: str) -> Path:
    svg = SVG / f"{slug}.svg"
    png = PNG / f"{slug}.png"
    cv.save(svg, png)
    print(f"saved {slug}  {cv.w}x{cv.h}  -> {png.name}")
    return png


def render_all() -> list[tuple[str, str, str, Path]]:
    SVG.mkdir(parents=True, exist_ok=True)
    PNG.mkdir(parents=True, exist_ok=True)
    out = []
    for slug, title, group, fn in PAGES:
        cv = fn()
        path = save_page(cv, slug)
        out.append((slug, title, group, path))
    return out


def build_overviews(items: list[tuple[str, str, str, Path]]):
    OVW.mkdir(parents=True, exist_ok=True)
    sheets = [
        ("overview-1-创作主流程.png", "拼豆图纸吖  ·  创作主流程", items[:6]),
        ("overview-2-图库到个人.png", "拼豆图纸吖  ·  图库、素材与个人", items[6:13]),
        ("overview-3-商城管理与状态.png", "拼豆图纸吖  ·  商城、管理与关键状态", items[13:]),
    ]
    paths = []
    for fname, title, group in sheets:
        paths.append(_compose_sheet(OVW / fname, title, group))
    return paths


def _compose_sheet(path: Path, title: str, group: list[tuple[str, str, str, Path]], thumb_w=330) -> Path:
    from PIL import ImageDraw as _ID, ImageFont as _IF

    fonts_title = font(22, True)
    fonts_cap = font(12, False)
    fonts_sub = font(11, False)
    # We need unscaled fonts for a 1x overview canvas... use SCALE=3 fonts / draw on a high-res sheet.
    # Easier: compose in CSS pixels then scale 2x.
    S = 2
    gap_x, gap_y = 28, 52
    label_h = 28
    pad_x, pad_top, pad_bot = 40, 92, 36
    thumbs = []
    for slug, t, g, p in group:
        im = Image.open(p).convert("RGB")
        th = int(im.height * thumb_w / im.width)
        im = im.resize((thumb_w * S, th * S), Image.Resampling.LANCZOS)
        # thin frame
        framed_h = im.height
        thumbs.append((im, t, g, slug, thumb_w, th))
    cols = 3
    rows_n = (len(thumbs) + cols - 1) // cols
    # row heights
    row_h = []
    for r in range(rows_n):
        chunk = thumbs[r * cols : (r + 1) * cols]
        row_h.append(max(t[5] for t in chunk) + label_h + 16)
    W = pad_x * 2 + cols * thumb_w + (cols - 1) * gap_x
    H = pad_top + pad_bot + sum(row_h) + gap_y * max(0, rows_n - 1)
    canvas = Image.new("RGB", (W * S, H * S), (255, 255, 255))
    d = ImageDraw.Draw(canvas)
    # use existing font() which is SCALE=3; we need S=2 sizes. Load dedicated.
    f_title = ImageFont.truetype(FONT_BLD, 22 * S, index=FONT_IDX)
    f_sub = ImageFont.truetype(FONT_REG, 12 * S, index=FONT_IDX)
    f_cap = ImageFont.truetype(FONT_REG, 13 * S, index=FONT_IDX)
    f_badge = ImageFont.truetype(FONT_REG, 11 * S, index=FONT_IDX)
    d.text((pad_x * S, 28 * S), title, font=f_title, fill=hex_to_rgba(C["ink"])[:3])
    d.text(
        (pad_x * S, 60 * S),
        "本地静态原型，不可交互，也不是 Figma 文件。数值与商品均为示例。",
        font=f_sub,
        fill=hex_to_rgba(C["muted"])[:3],
    )
    y = pad_top
    for r in range(rows_n):
        x = pad_x
        for item in thumbs[r * cols : (r + 1) * cols]:
            im, t, g, slug, tw, th = item
            # drop a very light shadow
            sh = Image.new("RGB", canvas.size, (255, 255, 255))
            # just paste with a 1px border
            bx, by = x * S, y * S
            canvas.paste(im, (bx, by))
            d = ImageDraw.Draw(canvas)
            d.rectangle([bx, by, bx + im.width - 1, by + im.height - 1], outline=hex_to_rgba(C["line"])[:3], width=S)
            cap = f"{t}    {g}"
            d.text((bx, by + im.height + 8 * S), cap, font=f_cap, fill=hex_to_rgba(C["ink2"])[:3])
            x += thumb_w + gap_x
        y += row_h[r] + gap_y
    canvas.save(path, "PNG", optimize=True)
    print(f"overview {path.name}  {canvas.size}")
    return path


def build_pdf(items: list[tuple[str, str, str, Path]]):
    """Rasterize Chinese captions with Pillow, then place images into a PDF.
    Noto CJK here is CFF/OTC, which reportlab TTFont cannot subset.
    """
    PDF.mkdir(parents=True, exist_ok=True)
    out = PDF / "拼豆图纸吖-原型全页.pdf"
    from reportlab.lib.units import mm

    cap_font = ImageFont.truetype(FONT_BLD, 36, index=FONT_IDX)
    c = None
    for slug, title, group, path in items:
        im = Image.open(path).convert("RGB")
        cap_h = 72
        headed = Image.new("RGB", (im.width, im.height + cap_h), (255, 255, 255))
        d = ImageDraw.Draw(headed)
        label = f"{slug}  ·  {title}  ·  {group}  ·  静态原型（示例）"
        d.text((36, 20), label, font=cap_font, fill=(42, 39, 38))
        headed.paste(im, (0, cap_h))
        iw, ih = headed.size
        margin = 12 * mm
        page_w = 210 * mm
        max_w = page_w - 2 * margin
        scale = max_w / iw
        dw, dh = iw * scale, ih * scale
        page_h = 2 * margin + dh
        if c is None:
            c = pdfcanvas.Canvas(str(out), pagesize=(page_w, page_h))
        else:
            c.setPageSize((page_w, page_h))
        c.setFillColorRGB(1, 1, 1)
        c.rect(0, 0, page_w, page_h, fill=1, stroke=0)
        c.drawImage(ImageReader(headed), margin, margin, width=dw, height=dh, preserveAspectRatio=True, mask="auto")
        c.showPage()
    c.save()
    print(f"pdf {out}  pages={len(items)}")
    return out


def build_index(items: list[tuple[str, str, str, Path]]):
    groups = {}
    for slug, title, group, path in items:
        groups.setdefault(group, []).append((slug, title, path))
    ovw = sorted(OVW.glob("overview-*.png"))
    parts = [
        "<!DOCTYPE html>",
        '<html lang="zh-CN">',
        "<head>",
        '<meta charset="utf-8"/>',
        '<meta name="viewport" content="width=device-width, initial-scale=1"/>',
        "<title>拼豆图纸吖 · 本地静态原型</title>",
        "<style>",
        "body{margin:0;background:#fff;color:#2A2726;font:16px/1.5 'Noto Sans CJK SC',sans-serif;}",
        "header{padding:32px 24px 8px;max-width:1100px;margin:0 auto;}",
        "h1{font-size:24px;margin:0 0 8px;}",
        "p{color:#5F5A58;margin:0 0 12px;}",
        "h2{font-size:18px;margin:32px 24px 12px;max-width:1100px;margin-left:auto;margin-right:auto;padding:0 24px;}",
        ".grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:20px;max-width:1100px;margin:0 auto;padding:0 24px 48px;}",
        ".card{background:#fff;border:1px solid #EEECEA;border-radius:12px;overflow:hidden;}",
        ".card img{width:100%;height:auto;display:block;background:#FAFAFA;}",
        ".card .cap{padding:10px 12px 14px;font-size:13px;color:#5F5A58;}",
        ".ovw{max-width:1100px;margin:0 auto;padding:0 24px 24px;}",
        ".ovw img{width:100%;height:auto;border:1px solid #EEECEA;border-radius:12px;}",
        "</style>",
        "</head><body>",
        "<header>",
        "  <h1>拼豆图纸吖 · 本地静态原型</h1>",
        "  <p>这是可翻看的静态图片目录，不是可点击的应用，也不是 Figma 文件。页面上的积分、商品和规则都标成了示例。设计逻辑宽 390，长页面做成了更高的长图。</p>",
        "</header>",
        "<h2>总览</h2>",
        '<div class="ovw">',
    ]
    for p in ovw:
        parts.append(f'  <p>{p.name}</p><img src="overviews/{p.name}" alt="{p.stem}"/>')
    parts.append("</div>")
    for group, rows in groups.items():
        parts.append(f"<h2>{group}</h2>")
        parts.append('<div class="grid">')
        for slug, title, path in rows:
            rel = f"png/{path.name}"
            parts.append(
                f'<a class="card" href="{rel}"><img src="{rel}" alt="{title}"/><div class="cap">{slug}　{title}</div></a>'
            )
        parts.append("</div>")
    parts.append("</body></html>")
    dest = OUT / "index.html"
    dest.write_text("\n".join(parts), encoding="utf-8")
    print("index", dest)
    return dest


def build_zip():
    zpath = OUT / "perler-prototypes-v2.zip"
    include_dirs = ("svg", "png", "overviews", "pdf", "src")
    include_files = ("index.html", "pin-dou-home-v2.png", "README.txt")
    with zipfile.ZipFile(zpath, "w", compression=zipfile.ZIP_DEFLATED) as z:
        for d in include_dirs:
            root = OUT / d
            if not root.exists():
                continue
            for f in root.rglob("*"):
                if f.is_file() and "__pycache__" not in f.parts and not f.name.endswith(".pyc"):
                    z.write(f, f.relative_to(OUT))
        for name in include_files:
            f = OUT / name
            if f.exists():
                z.write(f, name)
    print("zip", zpath, "bytes", zpath.stat().st_size)
    return zpath


def write_readme(items):
    lines = [
        "拼豆图纸吖 · 本地静态原型 V2",
        "",
        "这是静态设计原型，不是可交互小程序，也不是 Figma 文件。",
        "背景接近纯白，可爱感放在有孔高光的拼豆和精致小图标上。",
        "页面中的积分、商品、库存、会员说明均标注为示例，不是线上规则。",
        "图纸与色卡颜色未加滤镜。",
        "",
        "文件说明：",
        "- png/  每页高清 PNG（3 倍图）",
        "- svg/  每页可编辑 SVG",
        "- pdf/  全页 PDF",
        "- overviews/  分张总览",
        "- pin-dou-home-v2.png  首页独立图，方便聊天里展示",
        "- index.html  本地静态目录，用浏览器打开即可翻看",
        "",
        "页面清单：",
    ]
    for slug, title, group, _ in items:
        lines.append(f"- {slug}  {title}  [{group}]")
    (OUT / "README.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main():
    items = render_all()
    # standalone homepage
    import shutil

    src = PNG / "01-创作.png"
    dest = OUT / "pin-dou-home-v2.png"
    shutil.copyfile(src, dest)
    print("standalone", dest)
    build_overviews(items)
    build_pdf(items)
    write_readme(items)
    build_index(items)
    build_zip()
    print("DONE", len(items), "screens")


if __name__ == "__main__":
    main()
