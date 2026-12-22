"""图纸渲染：施工图（坐标轴 + 格内色号 + 分板线）、圆点预览、色卡图例。"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Sequence

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from app.instruments.fuse_bead.palette import BeadColor, luminance
from app.instruments.fuse_bead.specs import (
    AXIS_TEXT_RGB,
    BOARD_LINE_RGB,
    BOLD_LINE_RGB,
    EMPTY_CELL_RGB,
    GRID_LINE_RGB,
    PAPER_RGB,
    TITLE_TEXT_RGB,
)

_BUNDLE_FONT = Path(__file__).resolve().parent / "fonts" / "wqy-microhei.ttc"
_CJK_FONT_CANDIDATES = (
    (str(_BUNDLE_FONT), 0),
    ("/System/Library/Fonts/PingFang.ttc", 0),
    ("/System/Library/Fonts/Hiragino Sans GB.ttc", 0),
    ("/System/Library/Fonts/STHeiti Light.ttc", 0),
    ("/System/Library/Fonts/Supplemental/Songti.ttc", 0),
    ("/System/Library/Fonts/Supplemental/Arial Unicode.ttf", 0),
    ("/Library/Fonts/Arial Unicode.ttf", 0),
    ("/usr/share/fonts/truetype/wqy/wqy-microhei.ttc", 0),
    ("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc", 0),
    ("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", 0),
    ("/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc", 0),
    ("/usr/share/fonts/noto-cjk/NotoSansCJKsc-Regular.otf", 0),
    ("C:/Windows/Fonts/msyh.ttc", 0),
    ("C:/Windows/Fonts/simhei.ttf", 0),
    ("C:/Windows/Fonts/simsun.ttc", 0),
)
_MONO_FONT_CANDIDATES = (
    str(_BUNDLE_FONT),
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
)
_MAX_IMAGE_EDGE = 7000
_GLYPH_SAMPLE = "色号M4"


def _font_has_glyphs(font: Any, sample: str = _GLYPH_SAMPLE) -> bool:
    """拒绝拉丁点阵字：缺中文时 Pillow 会画出空框，图例看起来像乱码。"""
    try:
        for ch in sample:
            mask = font.getmask(ch)
            if mask.size[0] < 2 or mask.size[1] < 2 or sum(mask) < 30:
                return False
        return True
    except Exception:
        return False


def _load_truetype(path: str, size: int, index: int = 0) -> ImageFont.FreeTypeFont | None:
    if not Path(path).is_file():
        return None
    try:
        font = ImageFont.truetype(path, size, index=index)
    except OSError:
        return None
    return font


@lru_cache(maxsize=64)
def load_cjk_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path, index in _CJK_FONT_CANDIDATES:
        font = _load_truetype(path, size, index)
        if font is not None and _font_has_glyphs(font):
            return font
    return load_label_font(size)


@lru_cache(maxsize=64)
def load_label_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in _MONO_FONT_CANDIDATES:
        font = _load_truetype(path, size)
        if font is None:
            continue
        if _font_has_glyphs(font, "M4色"):
            return font
        if _font_has_glyphs(font, "M4"):
            return font
    return ImageFont.load_default()


def has_cjk_font() -> bool:
    font = load_cjk_font(12)
    return _font_has_glyphs(font)


_MEASURE_DRAW = ImageDraw.Draw(Image.new("RGB", (8, 8)))


def _text_size(text: str, font: Any) -> tuple[int, int]:
    box = _MEASURE_DRAW.textbbox((0, 0), text, font=font)
    return box[2] - box[0], box[3] - box[1]


def _draw_centered(draw: ImageDraw.ImageDraw, xy: tuple[int, int], text: str, font: Any, fill) -> None:
    draw.text(xy, text, font=font, fill=fill, anchor="mm")


def _contrast_text(rgb: tuple[int, int, int]) -> tuple[int, int, int]:
    return (17, 17, 20) if luminance(rgb) > 140 else (252, 252, 252)


def _fit_code_font(codes: Sequence[str], cell_px: int) -> Any | None:
    """挑一个能把最长色号塞进格子的字号；塞不下就不画色号。"""
    if not codes or cell_px < 12:
        return None
    longest = max(codes, key=len)
    for size in range(max(7, cell_px // 2 + 2), 6, -1):
        font = load_label_font(size)
        tw, th = _text_size(longest, font)
        if tw <= cell_px - 3 and th <= cell_px - 3:
            return font
    return None


@dataclass
class GridGeometry:
    cell_px: int
    gutter: int
    pad: int

    @property
    def origin(self) -> tuple[int, int]:
        return self.pad + self.gutter, self.pad + self.gutter


def _empty_fill(background_style: str) -> tuple[int, int, int, int]:
    if background_style == "transparent":
        return (0, 0, 0, 0)
    if background_style == "white":
        return (*PAPER_RGB, 255)
    return (*EMPTY_CELL_RGB, 255)


def _grid_rgba(
    labels: np.ndarray,
    palette: Sequence[BeadColor],
    background_style: str,
) -> np.ndarray:
    h, w = labels.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[:] = _empty_fill(background_style if background_style != "transparent" else "light_grid")
    for i, bead in enumerate(palette):
        sel = labels == i
        if sel.any():
            rgba[sel] = (*bead.rgb, 255)
    return rgba


def render_pattern_image(
    labels: np.ndarray,
    palette: Sequence[BeadColor],
    *,
    cell_px: int = 12,
    background_style: str = "light_grid",
    draw_grid: bool = False,
) -> Image.Image:
    """纯色像素图（不含坐标轴与色号）。"""
    h, w = labels.shape
    cell_px = max(1, min(cell_px, _MAX_IMAGE_EDGE // max(w, h)))
    img = Image.fromarray(_grid_rgba(labels, palette, background_style), mode="RGBA").resize(
        (w * cell_px, h * cell_px), Image.Resampling.NEAREST
    )
    if draw_grid and cell_px >= 6:
        draw = ImageDraw.Draw(img)
        for x in range(w + 1):
            draw.line([(x * cell_px, 0), (x * cell_px, h * cell_px)], fill=(*GRID_LINE_RGB, 140))
        for y in range(h + 1):
            draw.line([(0, y * cell_px), (w * cell_px, y * cell_px)], fill=(*GRID_LINE_RGB, 140))
    return img


def render_bead_preview(
    labels: np.ndarray,
    palette: Sequence[BeadColor],
    *,
    cell_px: int = 14,
    gap_ratio: float = 0.12,
    background_style: str = "light_grid",
) -> Image.Image:
    """圆点模式预览，模拟真实拼豆颗粒（含中心孔与高光）。"""
    h, w = labels.shape
    cell_px = max(6, min(cell_px, _MAX_IMAGE_EDGE // max(w, h)))
    base = _empty_fill(background_style)
    img = Image.new("RGBA", (w * cell_px, h * cell_px), base)
    draw = ImageDraw.Draw(img)
    gap = max(1, int(round(cell_px * gap_ratio)))
    radius = max(2, (cell_px - gap) // 2)
    hole = max(1, radius // 3)
    for y in range(h):
        for x in range(w):
            idx = int(labels[y, x])
            if idx < 0:
                continue
            color = palette[idx].rgb
            cx = x * cell_px + cell_px // 2
            cy = y * cell_px + cell_px // 2
            draw.ellipse(
                [cx - radius, cy - radius, cx + radius, cy + radius],
                fill=(*color, 255),
                outline=(*_darken(color, 0.82), 255),
            )
            if radius >= 4:
                hi = _lighten(color, 1.28)
                draw.ellipse(
                    [cx - radius + 1, cy - radius + 1, cx - radius // 4, cy - radius // 4],
                    fill=(*hi, 110),
                )
            draw.ellipse([cx - hole, cy - hole, cx + hole, cy + hole], fill=base)
    return img


def _darken(rgb: tuple[int, int, int], factor: float) -> tuple[int, int, int]:
    return tuple(max(0, min(255, int(c * factor))) for c in rgb)  # type: ignore[return-value]


def _lighten(rgb: tuple[int, int, int], factor: float) -> tuple[int, int, int]:
    return tuple(max(0, min(255, int(c * factor))) for c in rgb)  # type: ignore[return-value]


def _wrap_text(text: str, font: Any, max_width: int) -> list[str]:
    lines: list[str] = []
    current = ""
    for ch in text:
        trial = current + ch
        if _text_size(trial, font)[0] > max_width and current:
            lines.append(current)
            current = ch
        else:
            current = trial
    if current:
        lines.append(current)
    return lines


def render_legend_image(
    rows: Sequence[dict[str, Any]],
    *,
    width: int,
    spare_ratio: float,
    title: str = "色卡图例 / 用量 / 采购清单",
) -> Image.Image:
    """色号图例表：色块 + 色号 + 颜色名 + 颗数 + 占比 + 建议采购量。"""
    font = load_cjk_font(15)
    head_font = load_cjk_font(17)
    small = load_cjk_font(13)
    row_h = 26
    col_w = 344
    pad = 14
    cols = max(1, min(4, (width - pad) // col_w))
    per_col = (len(rows) + cols - 1) // max(1, cols)
    height = 56 + per_col * row_h + 14
    img = Image.new("RGBA", (max(width, cols * col_w + pad * 2), height), (*PAPER_RGB, 255))
    draw = ImageDraw.Draw(img)
    draw.text((pad, 12), title, font=head_font, fill=TITLE_TEXT_RGB)
    draw.text(
        (pad, 34),
        f"共 {len(rows)} 色 · 颗数 / 占比 / 建议采购量（含 +{int(spare_ratio * 100)}% 备用）",
        font=small,
        fill=AXIS_TEXT_RGB,
    )
    for i, row in enumerate(rows):
        col, pos = divmod(i, per_col)
        x = pad + col * col_w
        y = 56 + pos * row_h
        draw.rectangle([x, y + 4, x + 18, y + 20], fill=tuple(row["rgb"]), outline=(140, 140, 146))
        draw.text((x + 26, y + 5), str(row["code"]), font=font, fill=TITLE_TEXT_RGB)
        draw.text((x + 82, y + 6), str(row["name"]), font=small, fill=AXIS_TEXT_RGB)
        draw.text(
            (x + col_w - 108, y + 6),
            f"{row['count']} 颗 {row['percent']:.1f}%",
            font=small,
            fill=AXIS_TEXT_RGB,
            anchor="ra",
        )
        draw.text(
            (x + col_w - 26, y + 6),
            f"买 {row['purchase']}",
            font=small,
            fill=(180, 83, 9),
            anchor="ra",
        )
    return img


def render_labeled_grid(
    labels: np.ndarray,
    palette: Sequence[BeadColor],
    *,
    cell_px: int = 26,
    bold_every: int = 10,
    board_cells: int = 0,
    draw_codes: bool = True,
    draw_axes: bool = True,
    background_style: str = "light_grid",
) -> Image.Image:
    """带坐标轴、色号与分板线的网格本体，施工总图和色号图共用。"""
    h, w = labels.shape
    max_cell = max(8, (_MAX_IMAGE_EDGE - 160) // max(w, h))
    cell = max(8, min(int(cell_px), max_cell))
    axis_font = load_cjk_font(max(9, min(15, int(cell * 0.5))))
    gutter = max(26, int(cell * 1.1)) if draw_axes else 6
    pad = 8
    grid_w = w * cell
    grid_h = h * cell
    img = Image.new("RGBA", (gutter + grid_w + pad, gutter + grid_h + pad), (*PAPER_RGB, 255))
    draw = ImageDraw.Draw(img)
    ox, oy = gutter, gutter
    grid_img = Image.fromarray(_grid_rgba(labels, palette, background_style), mode="RGBA").resize(
        (grid_w, grid_h), Image.Resampling.NEAREST
    )
    img.paste(grid_img, (ox, oy), grid_img)
    for x in range(w + 1):
        draw.line([(ox + x * cell, oy), (ox + x * cell, oy + grid_h)], fill=GRID_LINE_RGB)
    for y in range(h + 1):
        draw.line([(ox, oy + y * cell), (ox + grid_w, oy + y * cell)], fill=GRID_LINE_RGB)
    if draw_codes:
        code_font = _fit_code_font([b.code for b in palette], cell)
        if code_font is not None:
            _blit_cell_codes(img, labels, palette, ox, oy, cell, code_font)
    if bold_every > 1:
        for x in range(0, w + 1, bold_every):
            draw.line([(ox + x * cell, oy), (ox + x * cell, oy + grid_h)], fill=BOLD_LINE_RGB, width=2)
        for y in range(0, h + 1, bold_every):
            draw.line([(ox, oy + y * cell), (ox + grid_w, oy + y * cell)], fill=BOLD_LINE_RGB, width=2)
    draw.rectangle([ox, oy, ox + grid_w, oy + grid_h], outline=BOLD_LINE_RGB, width=2)
    if draw_axes:
        step = 1 if cell >= 16 else (5 if cell >= 10 else 10)
        for x in range(w):
            n = x + 1
            if step > 1 and n % step != 0 and n != 1:
                continue
            bold = n % bold_every == 0
            _draw_centered(
                draw,
                (ox + x * cell + cell // 2, oy - gutter // 2),
                str(n),
                axis_font,
                BOLD_LINE_RGB if bold else AXIS_TEXT_RGB,
            )
        for y in range(h):
            n = y + 1
            if step > 1 and n % step != 0 and n != 1:
                continue
            bold = n % bold_every == 0
            _draw_centered(
                draw,
                (ox - gutter // 2, oy + y * cell + cell // 2),
                str(n),
                axis_font,
                BOLD_LINE_RGB if bold else AXIS_TEXT_RGB,
            )
    if board_cells and (w > board_cells or h > board_cells):
        _draw_board_lines(draw, ox, oy, cell, w, h, board_cells, axis_font)
    return img


def _compose_document(
    body: Image.Image,
    *,
    title: str,
    header_lines: Sequence[str],
    legend_img: Image.Image | None,
    tips: Sequence[str],
    spare_ratio: float,
) -> Image.Image:
    pad = 20
    title_font = load_cjk_font(26)
    meta_font = load_cjk_font(15)
    tip_font = load_cjk_font(14)
    header_h = 44 + 22 * len(header_lines) + 10
    body_w = max(body.width + pad * 2, 720)
    tip_lines: list[str] = []
    for tip in tips:
        tip_lines.extend(_wrap_text(tip, tip_font, body_w - pad * 2 - 16))
    tips_h = (34 + 20 * len(tip_lines)) if tip_lines else 0
    total_w = max(body_w, (legend_img.width + pad * 2) if legend_img else 0)
    total_h = header_h + body.height + pad * 2 + 8 + (legend_img.height + 16 if legend_img else 0) + tips_h
    sheet = Image.new("RGBA", (total_w, total_h), (*PAPER_RGB, 255))
    draw = ImageDraw.Draw(sheet)
    draw.text((pad, 16), title, font=title_font, fill=TITLE_TEXT_RGB)
    for i, line in enumerate(header_lines):
        draw.text((pad, 52 + i * 22), line, font=meta_font, fill=AXIS_TEXT_RGB)
    sheet.paste(body, (pad, header_h), body if body.mode == "RGBA" else None)
    cursor = header_h + body.height + 16
    if legend_img is not None:
        sheet.paste(legend_img, (pad, cursor), legend_img)
        cursor += legend_img.height + 16
    if tip_lines:
        draw.text((pad, cursor), "制作建议", font=load_cjk_font(17), fill=TITLE_TEXT_RGB)
        cursor += 26
        for line in tip_lines:
            draw.text((pad + 4, cursor), line, font=tip_font, fill=AXIS_TEXT_RGB)
            cursor += 20
    return sheet


def render_construction_pair(
    labels: np.ndarray,
    palette: Sequence[BeadColor],
    *,
    cell_px: int = 26,
    bold_every: int = 10,
    board_cells: int = 0,
    draw_codes: bool = True,
    draw_axes: bool = True,
    background_style: str = "light_grid",
    header_lines: Sequence[str] = (),
    labeled_header_lines: Sequence[str] | None = None,
    legend_rows: Sequence[dict[str, Any]] = (),
    legend_img: Image.Image | None = None,
    tips: Sequence[str] = (),
    spare_ratio: float = 0.08,
    title: str = "拼豆施工图纸",
    labeled_title: str = "拼豆图纸（网格 + 色号）",
) -> tuple[Image.Image, Image.Image, Image.Image | None]:
    """网格只画一次，再分别套上施工图页眉/图例和色号图页眉。"""
    body = render_labeled_grid(
        labels,
        palette,
        cell_px=cell_px,
        bold_every=bold_every,
        board_cells=board_cells,
        draw_codes=draw_codes,
        draw_axes=draw_axes,
        background_style=background_style,
    )
    legend = legend_img
    if legend is None and legend_rows:
        legend = render_legend_image(
            legend_rows, width=max(920, body.width), spare_ratio=spare_ratio
        )
    sheet = _compose_document(
        body,
        title=title,
        header_lines=header_lines,
        legend_img=legend,
        tips=tips,
        spare_ratio=spare_ratio,
    )
    labeled = _compose_document(
        body,
        title=labeled_title,
        header_lines=header_lines[:1] if labeled_header_lines is None else labeled_header_lines,
        legend_img=None,
        tips=(),
        spare_ratio=spare_ratio,
    )
    return sheet, labeled, legend


def render_construction_sheet(
    labels: np.ndarray,
    palette: Sequence[BeadColor],
    *,
    cell_px: int = 26,
    bold_every: int = 10,
    board_cells: int = 0,
    draw_codes: bool = True,
    draw_axes: bool = True,
    background_style: str = "light_grid",
    header_lines: Sequence[str] = (),
    legend_rows: Sequence[dict[str, Any]] = (),
    tips: Sequence[str] = (),
    spare_ratio: float = 0.08,
    title: str = "拼豆施工图纸",
) -> Image.Image:
    """可直接打印的施工图：标题块 + 坐标轴网格（每 10 格加粗）+ 格内色号 + 图例 + 制作建议。"""
    sheet, _, _ = render_construction_pair(
        labels,
        palette,
        cell_px=cell_px,
        bold_every=bold_every,
        board_cells=board_cells,
        draw_codes=draw_codes,
        draw_axes=draw_axes,
        background_style=background_style,
        header_lines=header_lines,
        legend_rows=legend_rows,
        tips=tips,
        spare_ratio=spare_ratio,
        title=title,
    )
    return sheet


def _blit_cell_codes(
    sheet: Image.Image,
    labels: np.ndarray,
    palette: Sequence[BeadColor],
    ox: int,
    oy: int,
    cell: int,
    font: Any,
) -> None:
    """把每种色号渲染成透明图章，按标签批量贴到网格上。"""
    h, w = labels.shape
    overlay = np.zeros((h * cell, w * cell, 4), dtype=np.uint8)
    cx = cell // 2
    cy = cell // 2
    for i, bead in enumerate(palette):
        ys, xs = np.nonzero(labels == i)
        if ys.size == 0:
            continue
        stamp = Image.new("RGBA", (cell, cell), (0, 0, 0, 0))
        ImageDraw.Draw(stamp).text(
            (cx, cy),
            bead.code,
            font=font,
            fill=(*_contrast_text(bead.rgb), 255),
            anchor="mm",
        )
        stamp_np = np.asarray(stamp)
        for y, x in zip(ys.tolist(), xs.tolist()):
            overlay[y * cell : (y + 1) * cell, x * cell : (x + 1) * cell] = stamp_np
    overlay_img = Image.fromarray(overlay, "RGBA")
    sheet.paste(overlay_img, (ox, oy), overlay_img)


def _draw_board_lines(
    draw: ImageDraw.ImageDraw,
    ox: int,
    oy: int,
    cell: int,
    w: int,
    h: int,
    board_cells: int,
    font: Any,
) -> None:
    dash, space = 10, 7
    for x in range(board_cells, w, board_cells):
        px = ox + x * cell
        y = oy
        while y < oy + h * cell:
            draw.line([(px, y), (px, min(y + dash, oy + h * cell))], fill=BOARD_LINE_RGB, width=3)
            y += dash + space
    for y in range(board_cells, h, board_cells):
        py = oy + y * cell
        x = ox
        while x < ox + w * cell:
            draw.line([(x, py), (min(x + dash, ox + w * cell), py)], fill=BOARD_LINE_RGB, width=3)
            x += dash + space
    cols = (w + board_cells - 1) // board_cells
    rows = (h + board_cells - 1) // board_cells
    for r in range(rows):
        for c in range(cols):
            label = f"{chr(ord('A') + r)}{c + 1}"
            draw.text(
                (ox + c * board_cells * cell + 5, oy + r * board_cells * cell + 4),
                label,
                font=font,
                fill=BOARD_LINE_RGB,
            )
