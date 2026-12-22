#!/usr/bin/env python3
"""CLI: image → fuse-bead construction sheet (local, no upload)."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.instruments.fuse_bead.processor import (  # noqa: E402
    FuseBeadProcessOptions,
    process_fuse_bead_image,
)


def main() -> int:
    p = argparse.ArgumentParser(description="拼豆图纸：图片转施工图（本地 Python）")
    p.add_argument("image", type=Path, help="输入图片路径")
    p.add_argument("-o", "--out", type=Path, default=Path("fuse-bead-out"), help="输出目录")
    p.add_argument("--grid", type=int, default=52, help="网格边长（正方形时宽高相同）")
    p.add_argument("--width", type=int, default=0, help="网格宽，默认等于 --grid")
    p.add_argument("--height", type=int, default=0, help="网格高，默认等于 --grid")
    p.add_argument("--colors", type=int, default=24, help="最大用色数")
    p.add_argument("--catalog", default="mard-221", help="色卡 ID，如 mard-221")
    p.add_argument("--spec", default="midi_5mm", choices=("midi_5mm", "mini_2_6mm"))
    p.add_argument("--merge", type=float, default=5.0, help="同色合并 ΔE 阈值")
    p.add_argument("--remove-bg", action="store_true", help="尝试抠背景")
    args = p.parse_args()

    if not args.image.is_file():
        print("找不到图片:", args.image, file=sys.stderr)
        return 1

    opts = FuseBeadProcessOptions(
        grid_width=args.width or args.grid,
        grid_height=args.height or args.grid,
        max_colors=args.colors,
        palette_catalog=args.catalog,
        bead_spec=args.spec,
        merge_delta_e=args.merge,
        remove_background=args.remove_bg,
    )
    result = process_fuse_bead_image(args.image.read_bytes(), out_dir=args.out, options=opts)
    sheet = result.output_files.get("sheet")
    print(
        f"{result.grid_width}×{result.grid_height} · {result.color_count} 色 · "
        f"{result.total_beads} 豆 · ΔE≈{result.mean_delta_e:.2f}"
    )
    print("施工图:", sheet)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())