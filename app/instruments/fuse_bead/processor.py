"""拼豆施工图纸生成主流程。

输入一张图片，输出可直接照着摆豆的施工图：
  sheet.png            带坐标轴 / 每 10 格加粗 / 格内色号 / 分板线 / 图例 / 制作建议
  pattern.png          纯色像素图（无标注，可当预览或二次加工底图）
  pattern_labeled.png  只带坐标轴与色号的网格图（不含图例，便于单独放大打印）
  bead_preview.png     圆点模式预览，模拟真实颗粒
  legend.png           色卡图例 + 用量 + 采购量
  shopping_list.csv    采购清单
  grid.json            完整数据（色号矩阵、用量、分板、设置）
  source.png           预处理后的整图（未抠图）
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from io import BytesIO
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageFilter, ImageOps

from app.instruments.fuse_bead.output_cleanup import stamp_job_expiry
from app.core.config import settings as app_settings
from app.instruments.fuse_bead.palette import ColorMetric
from app.instruments.fuse_bead.palette_catalog import get_catalog
from app.instruments.fuse_bead.quantize import SampleMode, build_cell_grid, quantize_cells
from app.instruments.fuse_bead.render import (
    render_bead_preview,
    render_construction_pair,
    render_legend_image,
    render_pattern_image,
)
from app.instruments.fuse_bead.report import (
    build_boards,
    build_color_rows,
    build_shopping_csv,
    build_tips,
    confusable_pairs,
)
from app.instruments.fuse_bead.segmentation import extract_subject
from app.instruments.fuse_bead.specs import (
    ALLOWED_COLORS,
    ALLOWED_GRID,
    MAX_COLORS,
    MAX_GRID,
    MAX_MARGIN_CELLS,
    MIN_COLORS,
    MIN_GRID,
    MIN_MARGIN_CELLS,
    get_bead_spec,
)

COLOR_METRICS: tuple[ColorMetric, ...] = ("ciede2000", "lab76", "weighted_rgb")
SAMPLE_MODES: tuple[SampleMode, ...] = ("dominant", "area_mean")

__all__ = [
    "ALLOWED_COLORS",
    "ALLOWED_GRID",
    "MAX_COLORS",
    "MAX_GRID",
    "MIN_COLORS",
    "MIN_GRID",
    "FuseBeadProcessOptions",
    "FuseBeadProcessResult",
    "process_fuse_bead_image",
]


@dataclass
class FuseBeadProcessOptions:
    """用户可调参数（其余算法项使用内置推荐值）。"""

    grid_width: int = 64
    grid_height: int = 64
    bead_spec: str = "midi_5mm"
    palette_catalog: str = "mard-221"
    max_colors: int = 24
    remove_background: bool = False
    draw_codes: bool = True
    merge_delta_e: float = 5.0
    # 以下仅供测试或旧客户端覆盖，前端不再展示
    margin_cells: int = 0
    min_usage_cells: int = 3
    smooth_passes: int = 3
    detail_tolerance: float = 3.0
    min_region_cells: int = 2
    sample_mode: SampleMode = "area_mean"
    color_metric: ColorMetric = "ciede2000"
    map_full_image: bool = True
    background_style: str = "light_grid"
    background_tolerance: float = 12.0
    keep_largest_subject: bool = False
    coverage_threshold: float = 0.45
    sharpen_amount: float = 0.4
    draw_axes: bool = True
    draw_board_lines: bool = True
    bold_every: int = 10
    sheet_cell_px: int = 32
    pattern_cell_px: int = 16
    preview_cell_px: int = 0
    bead_gap_ratio: float = 0.12
    spare_ratio: float = 0.08


@dataclass
class FuseBeadProcessResult:
    grid_width: int
    grid_height: int
    color_count: int
    total_beads: int
    palette: list[dict[str, Any]]
    grid: list[list[int]]
    boards: list[dict[str, Any]]
    tips: list[str]
    confusables: list[dict[str, Any]]
    output_files: dict[str, Path]
    settings: dict[str, Any] = field(default_factory=dict)
    stats: dict[str, Any] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)
    mean_delta_e: float = 0.0
    max_delta_e: float = 0.0
    physical_size_mm: tuple[float, float] = (0.0, 0.0)
    background_removed: bool = False
    images_base64: dict[str, str] = field(default_factory=dict)

    # 旧字段别名，保持调用方/前端兼容
    @property
    def grid_size(self) -> int:
        return self.grid_width

    @property
    def mean_color_error(self) -> float:
        return self.mean_delta_e


_LEGACY_KEYS = {
    "grid_size": ("grid_width", "grid_height"),
    "color_count": ("max_colors",),
    "draw_color_codes": ("draw_codes",),
    "draw_axis_labels": ("draw_axes",),
    "draw_grid_lines": (),
}


def _apply_legacy_kwargs(opts: FuseBeadProcessOptions, kwargs: dict[str, Any]) -> None:
    for key, targets in _LEGACY_KEYS.items():
        if key in kwargs:
            for target in targets:
                setattr(opts, target, kwargs[key])
    for key, value in kwargs.items():
        if key not in _LEGACY_KEYS and hasattr(opts, key):
            setattr(opts, key, value)


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _validate(opts: FuseBeadProcessOptions) -> None:
    for name in ("grid_width", "grid_height"):
        value = int(getattr(opts, name))
        if value < MIN_GRID or value > MAX_GRID:
            raise ValueError(f"{name} 须在 {MIN_GRID}–{MAX_GRID} 之间")
        setattr(opts, name, value)
    catalog_size = get_catalog(opts.palette_catalog).size
    upper = min(MAX_COLORS, catalog_size)
    if opts.max_colors < MIN_COLORS or opts.max_colors > upper:
        raise ValueError(f"max_colors 须在 {MIN_COLORS}–{upper} 之间（建议 12–24）")
    opts.margin_cells = int(_clamp(opts.margin_cells, MIN_MARGIN_CELLS, MAX_MARGIN_CELLS))
    if opts.margin_cells * 2 >= min(opts.grid_width, opts.grid_height):
        opts.margin_cells = max(0, min(opts.grid_width, opts.grid_height) // 4)
    if opts.color_metric not in COLOR_METRICS:
        opts.color_metric = "ciede2000"
    if opts.sample_mode not in SAMPLE_MODES:
        opts.sample_mode = "area_mean"
    if opts.remove_background:
        opts.map_full_image = False
    opts.background_tolerance = _clamp(opts.background_tolerance, 2.0, 40.0)
    opts.coverage_threshold = _clamp(opts.coverage_threshold, 0.1, 0.9)
    opts.sharpen_amount = _clamp(opts.sharpen_amount, 0.0, 1.5)
    opts.merge_delta_e = _clamp(opts.merge_delta_e, 0.0, 12.0)
    opts.min_usage_cells = int(_clamp(opts.min_usage_cells, 0, 200))
    opts.smooth_passes = int(_clamp(opts.smooth_passes, 0, 4))
    opts.detail_tolerance = _clamp(opts.detail_tolerance, 0.0, 12.0)
    opts.min_region_cells = int(_clamp(opts.min_region_cells, 1, 12))
    opts.bold_every = int(_clamp(opts.bold_every, 2, 20))
    opts.sheet_cell_px = int(_clamp(opts.sheet_cell_px, 10, 48))
    opts.pattern_cell_px = int(_clamp(opts.pattern_cell_px, 4, 40))
    opts.preview_cell_px = int(_clamp(opts.preview_cell_px, 6, 48))
    opts.bead_gap_ratio = _clamp(opts.bead_gap_ratio, 0.04, 0.3)
    opts.spare_ratio = _clamp(opts.spare_ratio, 0.0, 0.3)


def _save_png(image: Image.Image, path: Path) -> None:
    image.save(path, format="PNG", optimize=False, compress_level=6)


def _load_image(source: bytes | Path) -> Image.Image:
    raw = source.read_bytes() if isinstance(source, Path) else source
    img = Image.open(BytesIO(raw))
    img.load()
    return ImageOps.exif_transpose(img)


def _subject_preview(rgb: np.ndarray, alpha: np.ndarray) -> Image.Image:
    rgba = np.dstack([rgb.astype(np.uint8), (np.clip(alpha, 0, 1) * 255).astype(np.uint8)])
    return Image.fromarray(rgba, mode="RGBA")


def process_fuse_bead_image(
    source: bytes | Path,
    *,
    out_dir: Path,
    options: FuseBeadProcessOptions | None = None,
    **legacy_kwargs: Any,
) -> FuseBeadProcessResult:
    opts = options or FuseBeadProcessOptions()
    if legacy_kwargs:
        _apply_legacy_kwargs(opts, legacy_kwargs)
    _validate(opts)

    catalog = get_catalog(opts.palette_catalog)
    spec = get_bead_spec(opts.bead_spec)
    out_dir.mkdir(parents=True, exist_ok=True)
    notes: list[str] = []

    # 1. 载入整图（默认不抠图、不裁切）
    image = _load_image(source)
    subject = extract_subject(
        image,
        remove_background=opts.remove_background,
        tolerance=opts.background_tolerance,
        keep_largest=opts.keep_largest_subject,
    )
    if subject.note:
        notes.append(subject.note)

    subject_rgb = subject.rgb
    if opts.sharpen_amount > 0:
        sharpened = Image.fromarray(subject_rgb, mode="RGB").filter(
            ImageFilter.UnsharpMask(
                radius=1.2,
                percent=int(80 + opts.sharpen_amount * 120),
                threshold=1,
            )
        )
        subject_rgb = np.asarray(sharpened, dtype=np.uint8)
    subject.rgb = subject_rgb

    source_path = out_dir / "source.png"
    _save_png(_subject_preview(subject.rgb, subject.alpha), source_path)

    # 2. 铺格 + 量化
    grid = build_cell_grid(
        subject,
        cells_w=opts.grid_width,
        cells_h=opts.grid_height,
        margin_cells=opts.margin_cells,
        coverage_threshold=opts.coverage_threshold,
        sample_mode=opts.sample_mode,
        map_full_image=opts.map_full_image and not opts.remove_background,
    )
    quantized = quantize_cells(
        grid,
        catalog,
        max_colors=opts.max_colors,
        metric=opts.color_metric,
        merge_delta_e=opts.merge_delta_e,
        min_usage_cells=opts.min_usage_cells,
        smooth_passes=opts.smooth_passes,
        detail_tolerance=opts.detail_tolerance,
        min_region_cells=opts.min_region_cells,
    )
    labels = quantized.labels
    palette = quantized.palette

    # 3. 数据：用量、采购、分板、建议
    rows = build_color_rows(palette, quantized.counts, spare_ratio=opts.spare_ratio)
    board_cells = spec.board_cells if opts.draw_board_lines else 0
    boards = build_boards(opts.grid_width, opts.grid_height, spec.board_cells)
    pairs = confusable_pairs(palette)
    tips = build_tips(
        labels,
        palette,
        rows,
        bead_spec=spec,
        boards=boards,
        spare_ratio=opts.spare_ratio,
        board_lines_drawn=opts.draw_board_lines,
        confusables=pairs,
    )
    total_beads = int(sum(quantized.counts))
    active_w = grid.subject_cells[0]
    active_h = grid.subject_cells[1]
    width_mm, height_mm = spec.physical_size_mm(active_w, active_h)

    map_label = "整图铺满网格" if opts.map_full_image and not opts.remove_background else "主体居中"
    header_lines = [
        f"网格 {opts.grid_width}×{opts.grid_height} 格（{map_label} {active_w}×{active_h}，"
        f"边距 {opts.margin_cells} 格） · 拼豆规格 {spec.label}",
        f"参考色卡 {catalog.title} · 用色 {len(palette)} 色 · 总豆数 {total_beads} 颗 · "
        f"成品约 {width_mm}×{height_mm} mm",
        f"平均色差 ΔE2000≈{quantized.mean_delta_e:.2f}（越小越贴近原图） · "
        f"每 {opts.bold_every} 格加粗辅助线 · 红色虚线为底板拼接线",
    ]

    # 4. 出图（预览格大小随网格自动放大，避免糊成一片）
    preview_px = opts.preview_cell_px or max(10, min(24, 1280 // max(opts.grid_width, opts.grid_height)))
    pattern_px = opts.pattern_cell_px or max(8, min(20, 960 // max(opts.grid_width, opts.grid_height)))

    legend = render_legend_image(rows, width=920, spare_ratio=opts.spare_ratio)
    sheet, pattern_labeled, _ = render_construction_pair(
        labels,
        palette,
        cell_px=opts.sheet_cell_px,
        bold_every=opts.bold_every,
        board_cells=board_cells,
        draw_codes=opts.draw_codes,
        draw_axes=opts.draw_axes,
        background_style=opts.background_style,
        header_lines=header_lines,
        labeled_header_lines=header_lines[:1],
        legend_img=legend,
        tips=tips,
        spare_ratio=opts.spare_ratio,
    )
    pattern = render_pattern_image(
        labels,
        palette,
        cell_px=pattern_px,
        background_style=opts.background_style,
    )
    preview = render_bead_preview(
        labels,
        palette,
        cell_px=preview_px,
        gap_ratio=opts.bead_gap_ratio,
        background_style=opts.background_style,
    )

    paths = {
        "sheet": out_dir / "sheet.png",
        "pattern_labeled": out_dir / "pattern_labeled.png",
        "pattern": out_dir / "pattern.png",
        "bead_preview": out_dir / "bead_preview.png",
        "legend": out_dir / "legend.png",
        "shopping_list": out_dir / "shopping_list.csv",
        "grid_json": out_dir / "grid.json",
        "source": source_path,
    }
    _save_png(sheet, paths["sheet"])
    _save_png(pattern_labeled, paths["pattern_labeled"])
    _save_png(pattern, paths["pattern"])
    _save_png(preview, paths["bead_preview"])
    _save_png(legend, paths["legend"])
    paths["shopping_list"].write_text(
        build_shopping_csv(rows, spare_ratio=opts.spare_ratio), encoding="utf-8-sig"
    )

    settings = {
        "grid_width": opts.grid_width,
        "grid_height": opts.grid_height,
        "bead_spec": spec.spec_id,
        "bead_spec_label": spec.label,
        "board_cells": spec.board_cells,
        "palette_catalog": catalog.catalog_id,
        "palette_catalog_title": catalog.title,
        "palette_size": catalog.size,
        "max_colors": opts.max_colors,
        "margin_cells": opts.margin_cells,
        "background_style": opts.background_style,
        "remove_background": opts.remove_background,
        "map_full_image": opts.map_full_image,
        "background_tolerance": opts.background_tolerance,
        "keep_largest_subject": opts.keep_largest_subject,
        "coverage_threshold": opts.coverage_threshold,
        "sample_mode": opts.sample_mode,
        "sharpen_amount": opts.sharpen_amount,
        "color_metric": opts.color_metric,
        "merge_delta_e": opts.merge_delta_e,
        "min_usage_cells": opts.min_usage_cells,
        "smooth_passes": opts.smooth_passes,
        "detail_tolerance": opts.detail_tolerance,
        "min_region_cells": opts.min_region_cells,
        "draw_codes": opts.draw_codes,
        "draw_axes": opts.draw_axes,
        "draw_board_lines": opts.draw_board_lines,
        "bold_every": opts.bold_every,
        "sheet_cell_px": opts.sheet_cell_px,
        "pattern_cell_px": pattern_px,
        "preview_cell_px": preview_px,
        "bead_gap_ratio": opts.bead_gap_ratio,
        "spare_ratio": opts.spare_ratio,
    }
    stats = {
        "subject_cells": int((labels >= 0).sum()),
        "empty_cells": int((labels < 0).sum()),
        "merged_colors": int(quantized.stats.get("merged_colors", 0)),
        "dropped_colors": int(quantized.stats.get("dropped_colors", 0)),
        "cleaned_regions": int(quantized.stats.get("cleaned_regions", 0)),
        "mean_delta_e": round(quantized.mean_delta_e, 3),
        "max_delta_e": round(quantized.max_delta_e, 3),
        "physical_size_mm": [width_mm, height_mm],
    }

    grid_list = labels.tolist()
    code_matrix = [
        [palette[idx].code if idx >= 0 else "" for idx in row]
        for row in grid_list
    ]
    paths["grid_json"].write_text(
        json.dumps(
            {
                "grid_width": opts.grid_width,
                "grid_height": opts.grid_height,
                "color_count": len(palette),
                "total_beads": total_beads,
                "palette": rows,
                "grid": grid_list,
                "grid_codes": code_matrix,
                "boards": boards,
                "confusable_pairs": pairs,
                "tips": tips,
                "settings": settings,
                "stats": stats,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )

    stamp_job_expiry(out_dir, ttl_sec=app_settings.fuse_bead_output_ttl_sec)

    return FuseBeadProcessResult(
        grid_width=opts.grid_width,
        grid_height=opts.grid_height,
        color_count=len(palette),
        total_beads=total_beads,
        palette=rows,
        grid=grid_list,
        boards=boards,
        tips=tips,
        confusables=pairs,
        output_files=paths,
        settings=settings,
        stats=stats,
        notes=notes,
        mean_delta_e=round(quantized.mean_delta_e, 3),
        max_delta_e=round(quantized.max_delta_e, 3),
        physical_size_mm=(width_mm, height_mm),
        background_removed=subject.removed_background,
        images_base64={},
    )
