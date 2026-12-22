"""拼豆色彩科学：sRGB↔Lab、CIEDE2000 色差、色板受限 k-means 选色。

所有批量运算都走 numpy，并按行分块，避免 (cells × palette) 的中间矩阵吃满内存。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal

import numpy as np

ColorMetric = Literal["ciede2000", "lab76", "weighted_rgb"]
DEFAULT_METRIC: ColorMetric = "ciede2000"
_CHUNK = 4096


@dataclass(frozen=True)
class BeadColor:
    """一颗豆：色号 + 颜色名 + RGB。"""

    code: str
    name: str
    rgb: tuple[int, int, int]
    group: str = ""

    @property
    def hex(self) -> str:
        return "#{:02x}{:02x}{:02x}".format(*self.rgb)


# --------------------------------------------------------------------------- #
# 色彩空间
# --------------------------------------------------------------------------- #
def _srgb_to_linear(arr: np.ndarray) -> np.ndarray:
    c = arr.astype(np.float64) / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def srgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    """(..., 3) sRGB(0–255) → (..., 3) CIE Lab（D65）。"""
    lin = _srgb_to_linear(np.asarray(rgb))
    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]
    x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375
    y = r * 0.2126729 + g * 0.7151522 + b * 0.0721750
    z = r * 0.0193339 + g * 0.1191920 + b * 0.9503041
    xyz = np.stack([x / 0.95047, y, z / 1.08883], axis=-1)
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16.0 / 116.0)
    fx, fy, fz = f[..., 0], f[..., 1], f[..., 2]
    return np.stack([116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)], axis=-1)


def lab_to_srgb(lab: np.ndarray) -> np.ndarray:
    """Lab → sRGB(0–255, uint8)，用于把聚类中心可视化/回投。"""
    lab = np.asarray(lab, dtype=np.float64)
    fy = (lab[..., 0] + 16) / 116
    fx = fy + lab[..., 1] / 500
    fz = fy - lab[..., 2] / 200
    f = np.stack([fx, fy, fz], axis=-1)
    xyz = np.where(f**3 > 0.008856, f**3, (f - 16.0 / 116.0) / 7.787)
    x = xyz[..., 0] * 0.95047
    y = xyz[..., 1]
    z = xyz[..., 2] * 1.08883
    r = x * 3.2404542 + y * -1.5371385 + z * -0.4985314
    g = x * -0.9692660 + y * 1.8760108 + z * 0.0415560
    b = x * 0.0556434 + y * -0.2040259 + z * 1.0572252
    lin = np.stack([r, g, b], axis=-1)
    srgb = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * np.maximum(lin, 0) ** (1 / 2.4) - 0.055)
    return np.clip(np.rint(srgb * 255), 0, 255).astype(np.uint8)


def _ciede2000(lab1: np.ndarray, lab2: np.ndarray) -> np.ndarray:
    """CIEDE2000 色差，输入可广播的 (..., 3) Lab。"""
    l1, a1, b1 = lab1[..., 0], lab1[..., 1], lab1[..., 2]
    l2, a2, b2 = lab2[..., 0], lab2[..., 1], lab2[..., 2]

    c1 = np.hypot(a1, b1)
    c2 = np.hypot(a2, b2)
    c_bar = (c1 + c2) / 2
    c_bar7 = c_bar**7
    g = 0.5 * (1 - np.sqrt(c_bar7 / (c_bar7 + 25.0**7)))
    a1p = (1 + g) * a1
    a2p = (1 + g) * a2
    c1p = np.hypot(a1p, b1)
    c2p = np.hypot(a2p, b2)

    h1p = np.degrees(np.arctan2(b1, a1p)) % 360.0
    h2p = np.degrees(np.arctan2(b2, a2p)) % 360.0

    d_lp = l2 - l1
    d_cp = c2p - c1p

    chroma_zero = (c1p * c2p) == 0
    dh = h2p - h1p
    dh = np.where(dh > 180, dh - 360, np.where(dh < -180, dh + 360, dh))
    dh = np.where(chroma_zero, 0.0, dh)
    d_hp = 2 * np.sqrt(c1p * c2p) * np.sin(np.radians(dh) / 2)

    l_bar = (l1 + l2) / 2
    c_barp = (c1p + c2p) / 2
    h_sum = h1p + h2p
    h_diff = np.abs(h1p - h2p)
    h_barp = np.where(
        chroma_zero,
        h_sum,
        np.where(
            h_diff <= 180,
            h_sum / 2,
            np.where(h_sum < 360, (h_sum + 360) / 2, (h_sum - 360) / 2),
        ),
    )

    t = (
        1
        - 0.17 * np.cos(np.radians(h_barp - 30))
        + 0.24 * np.cos(np.radians(2 * h_barp))
        + 0.32 * np.cos(np.radians(3 * h_barp + 6))
        - 0.20 * np.cos(np.radians(4 * h_barp - 63))
    )
    d_theta = 30 * np.exp(-(((h_barp - 275) / 25) ** 2))
    c_barp7 = c_barp**7
    r_c = 2 * np.sqrt(c_barp7 / (c_barp7 + 25.0**7))
    l_off = (l_bar - 50) ** 2
    s_l = 1 + (0.015 * l_off) / np.sqrt(20 + l_off)
    s_c = 1 + 0.045 * c_barp
    s_h = 1 + 0.015 * c_barp * t
    r_t = -np.sin(np.radians(2 * d_theta)) * r_c

    term_l = d_lp / s_l
    term_c = d_cp / s_c
    term_h = d_hp / s_h
    return np.sqrt(
        np.maximum(term_l**2 + term_c**2 + term_h**2 + r_t * term_c * term_h, 0.0)
    )


def _lab76(lab1: np.ndarray, lab2: np.ndarray) -> np.ndarray:
    d = lab1 - lab2
    return np.sqrt(np.sum(d * d, axis=-1))


def _weighted_rgb(lab1: np.ndarray, lab2: np.ndarray) -> np.ndarray:
    """明度加权的 Lab 近似：让亮度差比色相差更敏感，适合低色数图纸。"""
    d = lab1 - lab2
    return np.sqrt(2.0 * d[..., 0] ** 2 + d[..., 1] ** 2 + d[..., 2] ** 2)


def delta_e(lab1: np.ndarray, lab2: np.ndarray, metric: ColorMetric = DEFAULT_METRIC) -> np.ndarray:
    if metric == "lab76":
        return _lab76(lab1, lab2)
    if metric == "weighted_rgb":
        return _weighted_rgb(lab1, lab2)
    return _ciede2000(lab1, lab2)


def delta_e_matrix(
    lab_a: np.ndarray,
    lab_b: np.ndarray,
    metric: ColorMetric = DEFAULT_METRIC,
    *,
    chunk: int = _CHUNK,
) -> np.ndarray:
    """(N,3) × (M,3) → (N,M) 色差矩阵，按行分块以控住内存。"""
    lab_a = np.atleast_2d(np.asarray(lab_a, dtype=np.float64))
    lab_b = np.atleast_2d(np.asarray(lab_b, dtype=np.float64))
    out = np.empty((lab_a.shape[0], lab_b.shape[0]), dtype=np.float32)
    for start in range(0, lab_a.shape[0], chunk):
        block = lab_a[start : start + chunk][:, None, :]
        out[start : start + chunk] = delta_e(block, lab_b[None, :, :], metric).astype(np.float32)
    return out


def nearest_index(
    lab_cells: np.ndarray,
    lab_palette: np.ndarray,
    metric: ColorMetric = DEFAULT_METRIC,
    *,
    chunk: int = _CHUNK,
) -> tuple[np.ndarray, np.ndarray]:
    """每个像素/格子在色板里的最近色索引与色差。"""
    lab_cells = np.atleast_2d(np.asarray(lab_cells, dtype=np.float64))
    lab_palette = np.atleast_2d(np.asarray(lab_palette, dtype=np.float64))
    idx = np.empty(lab_cells.shape[0], dtype=np.int32)
    dist = np.empty(lab_cells.shape[0], dtype=np.float32)
    for start in range(0, lab_cells.shape[0], chunk):
        block = lab_cells[start : start + chunk]
        d = delta_e(block[:, None, :], lab_palette[None, :, :], metric)
        best = np.argmin(d, axis=1)
        idx[start : start + chunk] = best
        dist[start : start + chunk] = d[np.arange(block.shape[0]), best]
    return idx, dist


# --------------------------------------------------------------------------- #
# 选色：色板受限 k-means
# --------------------------------------------------------------------------- #
def _kmeans_plus_plus(lab: np.ndarray, k: int, weights: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    n = lab.shape[0]
    centers = np.empty((k, 3), dtype=np.float64)
    first = int(rng.choice(n, p=weights / weights.sum()))
    centers[0] = lab[first]
    closest = _lab76(lab, centers[0][None, :]) ** 2
    for i in range(1, k):
        total = float(np.sum(closest * weights))
        if total <= 1e-9:
            centers[i] = lab[int(rng.integers(n))]
        else:
            probs = (closest * weights) / total
            centers[i] = lab[int(rng.choice(n, p=probs))]
        closest = np.minimum(closest, _lab76(lab, centers[i][None, :]) ** 2)
    return centers


def kmeans_lab(
    lab: np.ndarray,
    k: int,
    *,
    weights: np.ndarray | None = None,
    iterations: int = 14,
    seed: int = 20240921,
) -> np.ndarray:
    """Lab 空间加权 k-means（欧氏距离，作为选色的粗定位）。"""
    lab = np.asarray(lab, dtype=np.float64)
    n = lab.shape[0]
    k = max(1, min(int(k), n))
    w = np.ones(n) if weights is None else np.asarray(weights, dtype=np.float64)
    rng = np.random.default_rng(seed)
    centers = _kmeans_plus_plus(lab, k, w, rng)
    for _ in range(iterations):
        dist = np.empty((n, k), dtype=np.float64)
        for start in range(0, n, _CHUNK):
            block = lab[start : start + _CHUNK]
            dist[start : start + _CHUNK] = np.sum(
                (block[:, None, :] - centers[None, :, :]) ** 2, axis=-1
            )
        labels = np.argmin(dist, axis=1)
        moved = 0.0
        for j in range(k):
            member = labels == j
            if not member.any():
                far = int(np.argmax(dist[np.arange(n), labels]))
                centers[j] = lab[far]
                continue
            wj = w[member][:, None]
            new_center = np.sum(lab[member] * wj, axis=0) / np.sum(wj)
            moved = max(moved, float(np.linalg.norm(new_center - centers[j])))
            centers[j] = new_center
        if moved < 0.05:
            break
    return centers


def _project_to_catalog(
    targets: np.ndarray,
    catalog_lab: np.ndarray,
    metric: ColorMetric,
    *,
    order: np.ndarray | None = None,
) -> list[int]:
    """把若干目标色投影到色卡上的互不重复色号。"""
    dist = delta_e_matrix(targets, catalog_lab, metric)
    seq = range(targets.shape[0]) if order is None else order
    used: set[int] = set()
    chosen: list[int] = []
    for i in seq:
        for cand in np.argsort(dist[i]):
            ci = int(cand)
            if ci not in used:
                used.add(ci)
                chosen.append(ci)
                break
    return chosen


def _greedy_cover_indices(
    cost: np.ndarray,
    candidate_cols: np.ndarray,
    k: int,
    weights: np.ndarray | None = None,
) -> list[int]:
    """在候选色号里按「能减少多少总色差」贪心覆盖。cost 为 (格子 × 全色卡) ΔE。"""
    if candidate_cols.size == 0:
        return []
    w = (
        np.ones(cost.shape[0], dtype=np.float32)
        if weights is None
        else np.asarray(weights, dtype=np.float32).reshape(-1)
    )
    if candidate_cols.size <= k:
        sub = cost[:, candidate_cols]
        winners = np.argmin(sub, axis=1)
        counts = np.bincount(winners, weights=w, minlength=int(candidate_cols.size))
        order = np.argsort(-counts)
        return [int(candidate_cols[i]) for i in order]

    sub = np.asarray(cost[:, candidate_cols], dtype=np.float32)
    n, m = sub.shape
    best_dist = np.full(n, np.inf, dtype=np.float32)
    remaining = np.ones(m, dtype=bool)
    chosen_local: list[int] = []
    w_col = w[:, None]
    for _ in range(k):
        reductions = (np.maximum(best_dist[:, None] - sub, 0.0) * w_col).sum(axis=0)
        reductions[~remaining] = -1.0
        j = int(np.argmax(reductions))
        if reductions[j] <= 1e-6:
            break
        chosen_local.append(j)
        remaining[j] = False
        best_dist = np.minimum(best_dist, sub[:, j])
    return [int(candidate_cols[j]) for j in chosen_local]


def select_palette_indices(
    cell_lab: np.ndarray,
    catalog_lab: np.ndarray,
    max_colors: int,
    *,
    metric: ColorMetric = DEFAULT_METRIC,
    refine_rounds: int = 4,
    min_dedupe_delta_e: float = 2.0,
    cover_cost: np.ndarray | None = None,
    cell_weights: np.ndarray | None = None,
) -> list[int]:
    """从色卡中挑出最多 max_colors 个真实色号，使整图色差最小。

    覆盖搜索用 Lab76（格子 × 全色卡），最终贴色仍由调用方按 metric 计算。
    候选来自「格子最近邻色卡色号」；仅当最近邻种类不足 k 时才用 k-means 补候选。
    按整图总色差贪心覆盖；可选 cell_weights 只作兼容，默认每格等权。
    只去掉色卡里几乎重复的条目（默认 ΔE<2），避免把渐变中间阶并掉。
    """
    del refine_rounds  # 保留参数兼容旧调用
    cell_lab = np.asarray(cell_lab, dtype=np.float64)
    if cell_lab.size == 0:
        return []
    catalog_lab = np.asarray(catalog_lab, dtype=np.float64)
    k = max(1, min(int(max_colors), catalog_lab.shape[0], cell_lab.shape[0]))
    weights = None if cell_weights is None else np.asarray(cell_weights, dtype=np.float32).reshape(-1)

    cost = cover_cost if cover_cost is not None else delta_e_matrix(cell_lab, catalog_lab, "lab76")
    nearest_unique = np.unique(np.argmin(cost, axis=1))

    extra: list[int] = []
    if nearest_unique.size < k:
        centers = kmeans_lab(cell_lab, k, weights=weights)
        extra = _project_to_catalog(centers, catalog_lab, "lab76")

    parts = [nearest_unique.astype(np.int64, copy=False)]
    if extra:
        parts.append(np.asarray(extra, dtype=np.int64))
    candidates = np.unique(np.concatenate(parts))
    chosen = _greedy_cover_indices(cost, candidates, k, weights=weights)
    dedupe_at = 0.0 if min_dedupe_delta_e <= 0 else min(float(min_dedupe_delta_e), 2.5)
    return _dedupe_palette_indices(chosen, catalog_lab, metric, min_delta_e=dedupe_at)


def _dedupe_palette_indices(
    indices: list[int],
    catalog_lab: np.ndarray,
    metric: ColorMetric,
    *,
    min_delta_e: float,
) -> list[int]:
    """选色阶段只去掉色卡里几乎重复的条目，保留渐变所需的相邻近似色号。"""
    if min_delta_e <= 0 or len(indices) < 2:
        return indices
    kept: list[int] = []
    for ci in indices:
        if not kept:
            kept.append(ci)
            continue
        ref = catalog_lab[np.asarray(kept, dtype=np.int64)]
        d = delta_e(catalog_lab[ci][None, :], ref[None, :, :], metric)
        if float(np.min(d)) >= min_delta_e:
            kept.append(ci)
    return kept


# --------------------------------------------------------------------------- #
# 兼容旧接口（少量脚本/测试仍在用）
# --------------------------------------------------------------------------- #
def color_distance(
    a: tuple[int, int, int],
    b: tuple[int, int, int],
    metric: ColorMetric = DEFAULT_METRIC,
) -> float:
    lab = srgb_to_lab(np.asarray([a, b], dtype=np.float64))
    return float(delta_e(lab[0], lab[1], metric))


def get_bead_palette(catalog_id: str | None = None) -> list[BeadColor]:
    from app.instruments.fuse_bead.palette_catalog import get_catalog

    return list(get_catalog(catalog_id).colors)


def palette_size(catalog_id: str | None = None) -> int:
    return len(get_bead_palette(catalog_id))


def nearest_bead_color(
    rgb: tuple[int, int, int],
    *,
    candidates: list[BeadColor] | None = None,
    metric: ColorMetric = DEFAULT_METRIC,
) -> BeadColor:
    pool = candidates if candidates else get_bead_palette()
    lab_pool = srgb_to_lab(np.asarray([b.rgb for b in pool], dtype=np.float64))
    lab_one = srgb_to_lab(np.asarray([rgb], dtype=np.float64))
    idx, _ = nearest_index(lab_one, lab_pool, metric)
    return pool[int(idx[0])]


# --------------------------------------------------------------------------- #
# 中文色名（色卡只给色号时，用于图例可读性）
# --------------------------------------------------------------------------- #
_HUE_NAMES = (
    (15, "红"),
    (40, "橙"),
    (70, "黄"),
    (95, "黄绿"),
    (150, "绿"),
    (185, "青绿"),
    (205, "天蓝"),
    (250, "蓝"),
    (285, "蓝紫"),
    (320, "紫红"),
    (345, "粉红"),
    (361, "红"),
)


def describe_color_zh(rgb: tuple[int, int, int]) -> str:
    """按 HSL 生成可读中文色名，例如「深蓝」「浅粉红」「中灰」。"""
    r, g, b = (c / 255 for c in rgb)
    mx, mn = max(r, g, b), min(r, g, b)
    light = (mx + mn) / 2
    delta = mx - mn
    if delta < 0.06:
        if light > 0.93:
            return "白"
        if light > 0.72:
            return "浅灰"
        if light > 0.45:
            return "中灰"
        if light > 0.18:
            return "深灰"
        return "黑"
    if mx == r:
        hue = (60 * ((g - b) / delta)) % 360
    elif mx == g:
        hue = 60 * ((b - r) / delta) + 120
    else:
        hue = 60 * ((r - g) / delta) + 240
    hue %= 360
    base = next(name for bound, name in _HUE_NAMES if hue < bound)
    sat = delta / (1 - abs(2 * light - 1)) if 0 < light < 1 else 0.0
    if light > 0.84:
        prefix = "浅"
    elif light > 0.62:
        prefix = "亮" if sat > 0.55 else "浅"
    elif light > 0.38:
        prefix = "" if sat > 0.45 else "灰"
    elif light > 0.2:
        prefix = "深"
    else:
        prefix = "暗"
    if sat < 0.18:
        prefix = "灰" if prefix in ("", "亮") else prefix
    return f"{prefix}{base}"


def luminance(rgb: tuple[int, int, int]) -> float:
    return math.sqrt(0.299 * rgb[0] ** 2 + 0.587 * rgb[1] ** 2 + 0.114 * rgb[2] ** 2)
