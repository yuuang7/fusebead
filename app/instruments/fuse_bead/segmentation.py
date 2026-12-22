"""主体抠背景与连通域工具。

抠背景走「边缘种子 + 相似色泛洪」：先在图像四边采样出背景参考色，把与参考色接近
的像素连成连通域，凡是贴到画布边缘的都算背景，其余保留为主体，再补洞、去碎块。
背景不够干净（例如实拍杂乱背景）时会自动放弃抠图并保留整图，由调用方提示用户。

连通域在低分辨率副本上算（默认长边 320），颜色采样仍用较高分辨率，二者解耦。
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from PIL import Image

from app.instruments.fuse_bead.palette import delta_e, kmeans_lab, srgb_to_lab

_MASK_EDGE = 320
_COLOR_EDGE = 2048


@dataclass
class SubjectExtraction:
    rgb: np.ndarray  # (h, w, 3) uint8，已裁到主体外接框
    alpha: np.ndarray  # (h, w) float32，0–1 主体覆盖度
    removed_background: bool
    coverage: float  # 主体占画面比例
    note: str = ""


# --------------------------------------------------------------------------- #
# 连通域（同值四邻域）
# --------------------------------------------------------------------------- #
def connected_regions(values: np.ndarray, valid: np.ndarray | None = None) -> np.ndarray:
    """按「四邻域 + 取值相同」划分连通域，返回同形区域 id 数组（无效格为 -1）。"""
    h, w = values.shape
    n = h * w
    ok = np.ones((h, w), dtype=bool) if valid is None else np.asarray(valid, dtype=bool)
    parent = list(range(n))
    idx = np.arange(n, dtype=np.int64).reshape(h, w)

    def union_pairs(a: np.ndarray, b: np.ndarray) -> None:
        for x, y in zip(a.tolist(), b.tolist()):
            rx, ry = x, y
            while parent[rx] != rx:
                rx = parent[rx]
            while parent[ry] != ry:
                ry = parent[ry]
            if rx != ry:
                parent[max(rx, ry)] = min(rx, ry)

    right = (values[:, :-1] == values[:, 1:]) & ok[:, :-1] & ok[:, 1:]
    union_pairs(idx[:, :-1][right], idx[:, 1:][right])
    down = (values[:-1, :] == values[1:, :]) & ok[:-1, :] & ok[1:, :]
    union_pairs(idx[:-1, :][down], idx[1:, :][down])

    roots = np.asarray(parent, dtype=np.int64)
    while True:
        nxt = roots[roots]
        if np.array_equal(nxt, roots):
            break
        roots = nxt
    regions = roots.reshape(h, w)
    return np.where(ok, regions, -1)


def region_sizes(regions: np.ndarray) -> dict[int, int]:
    ids, counts = np.unique(regions[regions >= 0], return_counts=True)
    return {int(i): int(c) for i, c in zip(ids, counts)}


def _touches_border(mask: np.ndarray) -> np.ndarray:
    """mask 中与画布边缘连通的部分。"""
    regions = connected_regions(mask.astype(np.int8), valid=mask)
    border = np.concatenate([regions[0, :], regions[-1, :], regions[:, 0], regions[:, -1]])
    ids = np.unique(border[border >= 0])
    if ids.size == 0:
        return np.zeros_like(mask)
    return np.isin(regions, ids)


def _fill_holes(mask: np.ndarray) -> np.ndarray:
    holes = ~mask
    return mask | (holes & ~_touches_border(holes))


def _keep_large_parts(mask: np.ndarray, *, min_ratio: float, keep_largest: bool) -> np.ndarray:
    regions = connected_regions(mask.astype(np.int8), valid=mask)
    sizes = region_sizes(regions)
    if not sizes:
        return mask
    biggest = max(sizes, key=lambda key: sizes[key])
    if keep_largest:
        keep = {biggest}
    else:
        keep = {rid for rid, size in sizes.items() if size >= mask.size * min_ratio} or {biggest}
    return np.isin(regions, np.fromiter(keep, dtype=np.int64))


# --------------------------------------------------------------------------- #
# 背景参考色
# --------------------------------------------------------------------------- #
def _border_reference_lab(lab: np.ndarray, ring: int = 3) -> np.ndarray:
    h, w = lab.shape[:2]
    ring = max(1, min(ring, max(1, h // 4), max(1, w // 4)))
    border = np.concatenate(
        [
            lab[:ring, :, :].reshape(-1, 3),
            lab[-ring:, :, :].reshape(-1, 3),
            lab[:, :ring, :].reshape(-1, 3),
            lab[:, -ring:, :].reshape(-1, 3),
        ]
    )
    if border.shape[0] > 4000:
        border = border[:: border.shape[0] // 4000 + 1]
    return kmeans_lab(border, 3 if border.shape[0] >= 60 else 1, iterations=8)


def _resized(image: Image.Image, max_edge: int) -> Image.Image:
    if max(image.size) <= max_edge:
        return image
    scale = max_edge / max(image.size)
    return image.resize(
        (max(1, round(image.width * scale)), max(1, round(image.height * scale))),
        Image.Resampling.LANCZOS,
    )


def _alpha_is_usable(alpha: np.ndarray) -> bool:
    ratio = float((alpha > 0.4).mean())
    return bool(alpha.min() < 0.9 and 0.02 < ratio < 0.995)


def _upscale_mask(mask: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    img = Image.fromarray((mask * 255).astype(np.uint8), mode="L")
    return np.asarray(img.resize(size, Image.Resampling.BILINEAR), dtype=np.float32) / 255.0


def extract_subject(
    image: Image.Image,
    *,
    remove_background: bool = True,
    tolerance: float = 12.0,
    keep_largest: bool = False,
    min_part_ratio: float = 0.004,
) -> SubjectExtraction:
    """抠出主体并裁到外接框，返回 RGB + 覆盖度 alpha（0–1）。"""
    base = _resized(image.convert("RGBA"), _COLOR_EDGE)
    base_arr = np.asarray(base, dtype=np.uint8)
    base_rgb = base_arr[..., :3]
    base_alpha = base_arr[..., 3].astype(np.float32) / 255.0

    if not remove_background:
        # 整图转换：不裁切、不抠背景，保留透明通道仅用于合成预览
        keep = base_alpha if _alpha_is_usable(base_alpha) else np.ones_like(base_alpha)
        return SubjectExtraction(
            rgb=base_rgb,
            alpha=keep,
            removed_background=False,
            coverage=1.0,
            note="整图映射（未抠图、未裁切）",
        )

    work = _resized(base, _MASK_EDGE)
    work_arr = np.asarray(work, dtype=np.uint8)
    work_alpha = work_arr[..., 3].astype(np.float32) / 255.0

    if _alpha_is_usable(work_alpha):
        mask = _keep_large_parts(
            _fill_holes(work_alpha > 0.4), min_ratio=min_part_ratio, keep_largest=keep_largest
        )
        alpha = np.where(_upscale_mask(mask, base.size) > 0.5, base_alpha, 0.0)
        return _crop_to_mask(base_rgb, alpha, removed=True, note="沿用原图透明通道")

    lab = srgb_to_lab(work_arr[..., :3])
    refs = _border_reference_lab(lab)
    dist = np.min(
        np.stack([delta_e(lab, ref[None, None, :], "ciede2000") for ref in refs], axis=-1), axis=-1
    )
    background = _touches_border(dist <= float(tolerance))
    mask = _keep_large_parts(_fill_holes(~background), min_ratio=min_part_ratio, keep_largest=keep_largest)

    coverage = float(mask.mean())
    if coverage < 0.06 or coverage > 0.97:
        return SubjectExtraction(
            rgb=base_rgb,
            alpha=np.ones_like(base_alpha),
            removed_background=False,
            coverage=1.0,
            note="背景与主体色接近，已保留整图（可调「背景容差」或先自行抠图）",
        )
    alpha = (_upscale_mask(mask, base.size) > 0.5).astype(np.float32)
    return _crop_to_mask(base_rgb, alpha, removed=True, note="已自动抠除背景")


def _crop_to_mask(
    rgb: np.ndarray,
    alpha: np.ndarray,
    *,
    removed: bool,
    note: str,
) -> SubjectExtraction:
    ys, xs = np.nonzero(alpha > 0.05)
    if ys.size == 0:
        return SubjectExtraction(
            rgb=rgb,
            alpha=np.ones(rgb.shape[:2], dtype=np.float32),
            removed_background=False,
            coverage=1.0,
            note="未找到主体，已保留整图",
        )
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    return SubjectExtraction(
        rgb=rgb[y0:y1, x0:x1],
        alpha=alpha[y0:y1, x0:x1].astype(np.float32),
        removed_background=removed,
        coverage=float((alpha > 0.05).mean()),
        note=note,
    )
