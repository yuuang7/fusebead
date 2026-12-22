"""图纸配套数据：色号用量、采购清单、分板信息、制作建议。"""

from __future__ import annotations

import csv
import io
import math
from typing import Any, Sequence

import numpy as np

from app.instruments.fuse_bead.palette import BeadColor, delta_e_matrix, srgb_to_lab
from app.instruments.fuse_bead.segmentation import connected_regions, region_sizes
from app.instruments.fuse_bead.specs import BeadSpec


def build_color_rows(
    palette: Sequence[BeadColor],
    counts: Sequence[int],
    *,
    spare_ratio: float = 0.08,
) -> list[dict[str, Any]]:
    """色号用量表：颗数、占比、含备用量的建议采购量（按 10 颗向上取整）。"""
    total = max(1, int(sum(counts)))
    rows: list[dict[str, Any]] = []
    for i, bead in enumerate(palette):
        count = int(counts[i]) if i < len(counts) else 0
        purchase = int(math.ceil(count * (1 + spare_ratio) / 10.0) * 10) if count else 0
        rows.append(
            {
                "index": i,
                "code": bead.code,
                "name": bead.name,
                "group": bead.group,
                "hex": bead.hex,
                "rgb": list(bead.rgb),
                "count": count,
                "percent": round(count * 100.0 / total, 2),
                "purchase": max(purchase, count),
            }
        )
    rows.sort(key=lambda r: (-r["count"], r["code"]))
    return rows


def build_shopping_csv(rows: Sequence[dict[str, Any]], *, spare_ratio: float) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["色号", "颜色名", "色值", "需要颗数", "占比%", f"建议采购(含+{int(spare_ratio * 100)}%备用)"])
    for row in rows:
        writer.writerow([row["code"], row["name"], row["hex"], row["count"], row["percent"], row["purchase"]])
    writer.writerow([])
    writer.writerow(["合计", "", "", sum(r["count"] for r in rows), 100.0, sum(r["purchase"] for r in rows)])
    return buf.getvalue()


def build_boards(cells_w: int, cells_h: int, board_cells: int) -> list[dict[str, Any]]:
    """超出单块底板时的分板信息（1 起的闭区间坐标）。"""
    if board_cells <= 0 or (cells_w <= board_cells and cells_h <= board_cells):
        return []
    boards: list[dict[str, Any]] = []
    rows = (cells_h + board_cells - 1) // board_cells
    cols = (cells_w + board_cells - 1) // board_cells
    for r in range(rows):
        for c in range(cols):
            x0 = c * board_cells + 1
            y0 = r * board_cells + 1
            x1 = min((c + 1) * board_cells, cells_w)
            y1 = min((r + 1) * board_cells, cells_h)
            boards.append(
                {
                    "label": f"{chr(ord('A') + r)}{c + 1}",
                    "col_range": [x0, x1],
                    "row_range": [y0, y1],
                    "cells": (x1 - x0 + 1) * (y1 - y0 + 1),
                }
            )
    return boards


def confusable_pairs(
    palette: Sequence[BeadColor],
    *,
    threshold: float = 7.5,
    limit: int = 6,
) -> list[dict[str, Any]]:
    """图纸内肉眼容易混淆的色号对（ΔE2000 < threshold）。"""
    if len(palette) < 2:
        return []
    lab = srgb_to_lab(np.asarray([b.rgb for b in palette], dtype=np.float64))
    dist = delta_e_matrix(lab, lab, "ciede2000")
    pairs: list[dict[str, Any]] = []
    for i in range(len(palette)):
        for j in range(i + 1, len(palette)):
            if dist[i, j] < threshold:
                pairs.append(
                    {
                        "codes": [palette[i].code, palette[j].code],
                        "names": [palette[i].name, palette[j].name],
                        "delta_e": round(float(dist[i, j]), 2),
                    }
                )
    pairs.sort(key=lambda p: p["delta_e"])
    return pairs[:limit]


def _largest_region_hint(labels: np.ndarray, palette: Sequence[BeadColor]) -> str:
    mask = labels >= 0
    if not mask.any():
        return ""
    regions = connected_regions(labels, valid=mask)
    sizes = region_sizes(regions)
    if not sizes:
        return ""
    rid = max(sizes, key=lambda k: sizes[k])
    ys, xs = np.nonzero(regions == rid)
    code = palette[int(labels[ys[0], xs[0]])].code
    row = int(round(ys.mean())) + 1
    col = int(round(xs.mean())) + 1
    return f"建议从第 {row} 行 / 第 {col} 列附近的 {code} 大色块起手（{sizes[rid]} 颗），先铺最大面积再向外扩。"


def build_tips(
    labels: np.ndarray,
    palette: Sequence[BeadColor],
    rows: Sequence[dict[str, Any]],
    *,
    bead_spec: BeadSpec,
    boards: Sequence[dict[str, Any]],
    spare_ratio: float,
    board_lines_drawn: bool = True,
    confusables: Sequence[dict[str, Any]] | None = None,
) -> list[str]:
    tips: list[str] = []
    hint = _largest_region_hint(labels, palette)
    if hint:
        tips.append(hint)
    darkest = min(palette, key=lambda b: sum(b.rgb)) if palette else None
    if darkest:
        tips.append(
            f"推荐顺序：先用 {darkest.code} 等深色摆出轮廓和五官，再回填大面积浅色，最后补细节点。"
        )
    pairs = list(confusables) if confusables is not None else confusable_pairs(palette)
    if pairs:
        text = "；".join(f"{p['codes'][0]} 与 {p['codes'][1]}（ΔE {p['delta_e']}）" for p in pairs)
        tips.append(f"易混淆色号需分格收纳并贴标签：{text}。")
    if boards:
        boundary = "红色虚线即拼接边界" if board_lines_drawn else f"每 {bead_spec.board_cells} 格为一块底板"
        tips.append(
            f"图纸跨 {len(boards)} 块底板（单板 {bead_spec.board_cells}×{bead_spec.board_cells} 格），"
            f"{boundary}：按板分区摆放，交界两行先不熨，拼好后再整体压烫。"
        )
    tips.append(
        "熨烫：垫烫画纸，中温（约 130–150℃）悬停轻压 10–15 秒，看到珠子微微融合即停；"
        "翻面再压另一侧更牢固，冷却时压书本防翘曲。"
    )
    tips.append(
        f"采购：清单里的建议量已含 +{int(spare_ratio * 100)}% 备用；"
        f"总计约 {sum(r['purchase'] for r in rows)} 颗，深色和大面积色建议再多备一点。"
    )
    return tips
