"""Browser entry: same fuse-bead Python engine as convert.py."""
from __future__ import annotations

import base64
import json
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageOps

from app.instruments.fuse_bead.palette_catalog import catalog_options
from app.instruments.fuse_bead.processor import FuseBeadProcessOptions, process_fuse_bead_image
from app.instruments.fuse_bead.specs import (
    DEFAULT_MERGE_DELTA_E,
    MAX_COLORS,
    MAX_GRID,
    MAX_MERGE_DELTA_E,
    MIN_COLORS,
    MIN_GRID,
    MIN_MERGE_DELTA_E,
)


def fit_grid_to_long_side(img_w: int, img_h: int, long_side: int) -> tuple[int, int]:
    long_side = max(MIN_GRID, min(MAX_GRID, int(long_side)))
    if img_w >= img_h:
        gw, gh = long_side, max(1, int(round(long_side * img_h / img_w)))
    else:
        gw, gh = max(1, int(round(long_side * img_w / img_h))), long_side
    short = min(gw, gh)
    if short < MIN_GRID:
        scale = MIN_GRID / short
        gw, gh = int(round(gw * scale)), int(round(gh * scale))
    return max(MIN_GRID, min(MAX_GRID, gw)), max(MIN_GRID, min(MAX_GRID, gh))


def meta_json() -> str:
    return json.dumps({"ok": True, "catalogs": catalog_options()}, ensure_ascii=False)


def convert_json(
    image_bytes: bytes,
    long_side: int = 52,
    max_colors: int = 24,
    palette_catalog: str = "mard-221",
    merge_delta_e: float = DEFAULT_MERGE_DELTA_E,
    remove_background: bool = False,
) -> str:
    raw = bytes(image_bytes)
    img = ImageOps.exif_transpose(Image.open(BytesIO(raw)))
    gw, gh = fit_grid_to_long_side(img.size[0], img.size[1], int(long_side or 52))
    colors = max(MIN_COLORS, min(MAX_COLORS, int(max_colors or 24)))
    merge = max(MIN_MERGE_DELTA_E, min(MAX_MERGE_DELTA_E, float(merge_delta_e)))
    opts = FuseBeadProcessOptions(
        grid_width=gw,
        grid_height=gh,
        max_colors=colors,
        palette_catalog=str(palette_catalog or "mard-221"),
        bead_spec="midi_5mm",
        merge_delta_e=merge,
        remove_background=bool(remove_background),
        draw_codes=True,
    )
    out_dir = Path("/tmp/fuse_bead_web")
    if out_dir.exists():
        for child in out_dir.iterdir():
            if child.is_file():
                child.unlink()
    result = process_fuse_bead_image(raw, out_dir=out_dir, options=opts)
    sheet = Path(result.output_files["sheet"]).read_bytes()
    payload = {
        "ok": True,
        "engine": "python-pyodide",
        "message": (
            f"{result.grid_width}×{result.grid_height} · {result.color_count} 色 · "
            f"{result.total_beads} 豆 · ΔE≈{result.mean_delta_e:.2f}"
        ),
        "sheet": "data:image/png;base64," + base64.b64encode(sheet).decode("ascii"),
        "meta": {
            "grid_width": result.grid_width,
            "grid_height": result.grid_height,
            "color_count": result.color_count,
            "total_beads": result.total_beads,
            "mean_delta_e": result.mean_delta_e,
        },
    }
    return json.dumps(payload, ensure_ascii=False)
