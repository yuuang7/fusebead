#!/usr/bin/env python3
"""CLI: image → fuse-bead construction sheet (local, no upload)."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from io import BytesIO

from PIL import Image, ImageOps

from app.instruments.fuse_bead.processor import (  # noqa: E402
    FuseBeadProcessOptions,
    process_fuse_bead_image,
)
from app.instruments.fuse_bead.specs import MAX_GRID, MIN_GRID  # noqa: E402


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


def main() -> int:
    p = argparse.ArgumentParser(description="拼豆图纸：图片转施工图（本地 Python）")
    p.add_argument("image", type=Path, help="输入图片路径")
    p.add_argument("-o", "--out", type=Path, default=Path("fuse-bead-out"), help="输出目录")
    p.add_argument("--grid", type=int, default=52, help="最长边格子数，另一边按原图比例自适应")
    p.add_argument("--width", type=int, default=0, help="强制网格宽；与 --height 同时给出时不再自适应")
    p.add_argument("--height", type=int, default=0, help="强制网格高；与 --width 同时给出时不再自适应")
    p.add_argument("--colors", type=int, default=24, help="最大用色数")
    p.add_argument("--catalog", default="mard-221", help="色卡 ID，如 mard-221")
    p.add_argument("--spec", default="midi_5mm", choices=("midi_5mm", "mini_2_6mm"))
    p.add_argument("--merge", type=float, default=5.0, help="同色合并 ΔE 阈值")
    p.add_argument("--remove-bg", action="store_true", help="尝试抠背景")
    args = p.parse_args()

    if not args.image.is_file():
        print("找不到图片:", args.image, file=sys.stderr)
        return 1

    raw = args.image.read_bytes()
    if args.width and args.height:
        gw, gh = args.width, args.height
    else:
        img = ImageOps.exif_transpose(Image.open(BytesIO(raw)))
        gw, gh = fit_grid_to_long_side(img.size[0], img.size[1], args.grid)

    opts = FuseBeadProcessOptions(
        grid_width=gw,
        grid_height=gh,
        max_colors=args.colors,
        palette_catalog=args.catalog,
        bead_spec=args.spec,
        merge_delta_e=args.merge,
        remove_background=args.remove_bg,
    )
    result = process_fuse_bead_image(raw, out_dir=args.out, options=opts)
    sheet = result.output_files.get("sheet")
    print(
        f"{result.grid_width}×{result.grid_height} · {result.color_count} 色 · "
        f"{result.total_beads} 豆 · ΔE≈{result.mean_delta_e:.2f}"
    )
    print("施工图:", sheet)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())