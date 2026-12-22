"""格子采样与色号量化。

流程：主体按比例铺进 W×H 网格 → 每格取代表色 → 按「格子最近邻色卡色号」贪心选色 →
补满色数预算 → 局部对比匀色一次 → 剔除零散色 / 去碎块。

匀色权重由原图邻格色差决定：平坦区域倾向同色，渐变/边缘保持各自最贴近原图的色号，
因此相近色号会作为渐变台阶保留，而不会被整图合并成一种豆色。
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field
from typing import Literal

import numpy as np
from PIL import Image

from app.instruments.fuse_bead.palette import (
    BeadColor,
    ColorMetric,
    delta_e_matrix,
    lab_to_srgb,
    select_palette_indices,
    srgb_to_lab,
)
from app.instruments.fuse_bead.palette_catalog import BeadCatalog
from app.instruments.fuse_bead.segmentation import (
    SubjectExtraction,
    connected_regions,
    region_sizes,
)

SampleMode = Literal["dominant", "area_mean"]


@dataclass
class CellGrid:
    rgb: np.ndarray  # (H, W, 3) float32，格子代表色
    mask: np.ndarray  # (H, W) bool，是否属于主体
    cells_w: int
    cells_h: int
    subject_cells: tuple[int, int]  # 主体占用的格子宽高
    offset: tuple[int, int]  # 主体左上角格子坐标 (x, y)


@dataclass
class QuantizedGrid:
    labels: np.ndarray  # (H, W) int32，-1 表示留白
    palette: list[BeadColor]
    counts: list[int]
    mean_delta_e: float
    max_delta_e: float
    stats: dict[str, float] = field(default_factory=dict)


# --------------------------------------------------------------------------- #
# 采样
# --------------------------------------------------------------------------- #
def _cell_blocks(
    rgb_sub: np.ndarray,
    alpha_sub: np.ndarray,
    *,
    ch: int,
    cw: int,
    supersample: int,
) -> tuple[np.ndarray, np.ndarray]:
    n = ch * cw
    s2 = supersample * supersample
    rgb_blocks = (
        rgb_sub.reshape(ch, supersample, cw, supersample, 3)
        .transpose(0, 2, 1, 3, 4)
        .reshape(n, s2, 3)
    )
    alpha_blocks = (
        alpha_sub.reshape(ch, supersample, cw, supersample).transpose(0, 2, 1, 3).reshape(n, s2)
    )
    return rgb_blocks, alpha_blocks


def _luma(rgb: np.ndarray) -> np.ndarray:
    return 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]


def _dominant_cell_colors(
    rgb_sub: np.ndarray,
    alpha_sub: np.ndarray,
    *,
    ch: int,
    cw: int,
    supersample: int,
    levels: int = 6,
) -> np.ndarray:
    """每格取「主色」：子像素按粗量化分箱投票，再取胜出箱的加权均值。

    面积均值会把边界两侧的颜色搅成中间色（抗锯齿灰边），主色投票则让边界干脆，
    更符合「每格只用一种纯色」的图纸要求。
    """
    rgb_blocks, alpha_blocks = _cell_blocks(
        rgb_sub, alpha_sub, ch=ch, cw=cw, supersample=supersample
    )
    n, s2, _ = rgb_blocks.shape
    step = 256.0 / levels
    keys = np.clip((rgb_blocks / step).astype(np.int32), 0, levels - 1)
    keys = keys[..., 0] * levels * levels + keys[..., 1] * levels + keys[..., 2]
    bins = levels**3
    offsets = (np.arange(n, dtype=np.int64)[:, None] * bins + keys).ravel()
    hist = np.bincount(offsets, weights=alpha_blocks.ravel(), minlength=n * bins).reshape(n, bins)
    winner = np.argmax(hist, axis=1)
    weight = alpha_blocks * (keys == winner[:, None])
    total = np.maximum(weight.sum(axis=1), 1e-6)[:, None]
    colors = (rgb_blocks * weight[..., None]).sum(axis=1) / total
    return colors.reshape(ch, cw, 3).astype(np.float32)


def _trimmed_mean_cell_colors(
    rgb_sub: np.ndarray,
    alpha_sub: np.ndarray,
    *,
    ch: int,
    cw: int,
    supersample: int,
    trim: float = 0.1,
) -> np.ndarray:
    """每格取截尾均值：去掉最亮/最暗两端，再对剩余子像素做面积平均。

    全均值会被抗锯齿灰边和传感器噪点拉偏；截掉两端后，格子代表「这一格看起来是什么颜色」，
    既不把少数暗点放大成整格，也不把真正的渐变平均没。
    """
    rgb_blocks, alpha_blocks = _cell_blocks(
        rgb_sub, alpha_sub, ch=ch, cw=cw, supersample=supersample
    )
    luma = _luma(rgb_blocks)
    lo = np.percentile(luma, 100.0 * trim, axis=1, keepdims=True)
    hi = np.percentile(luma, 100.0 * (1.0 - trim), axis=1, keepdims=True)
    keep = (luma >= lo) & (luma <= hi)
    weight = alpha_blocks * keep
    total = np.maximum(weight.sum(axis=1), 1e-6)[:, None]
    colors = (rgb_blocks * weight[..., None]).sum(axis=1) / total
    fallback = (rgb_blocks * alpha_blocks[..., None]).sum(axis=1) / np.maximum(
        alpha_blocks.sum(axis=1), 1e-6
    )[:, None]
    empty = weight.sum(axis=1) <= 1e-6
    colors[empty] = fallback[empty]
    return colors.reshape(ch, cw, 3).astype(np.float32)


def _restore_cell_contrast(rgb: np.ndarray, mask: np.ndarray, *, amount: float = 0.18) -> np.ndarray:
    """格子级轻度反锐化：放大邻格之间已经存在的明度差，不改色相、不另选极端色。"""
    if amount <= 0 or not mask.any():
        return rgb
    lab = srgb_to_lab(rgb)
    luma = lab[..., 0].astype(np.float32)
    neigh = _neighbor_mean(luma, mask)
    boosted = np.clip(luma + amount * (luma - neigh) * mask.astype(np.float32), 0.0, 100.0)
    lab[..., 0] = boosted
    restored = lab_to_srgb(lab).astype(np.float32)
    return np.where(mask[..., None], restored, rgb)


def build_cell_grid(
    subject: SubjectExtraction,
    *,
    cells_w: int,
    cells_h: int,
    margin_cells: int = 0,
    coverage_threshold: float = 0.45,
    sample_mode: SampleMode = "area_mean",
    map_full_image: bool = True,
) -> CellGrid:
    """把输入图映射到网格。

    map_full_image=True：整图拉伸铺满网格（仅 margin 留白），不丢画面元素。
    map_full_image=False：按长边等比居中（旧行为，适合已裁切的主体）。
    """
    inner_w = max(1, cells_w - 2 * max(0, margin_cells))
    inner_h = max(1, cells_h - 2 * max(0, margin_cells))
    sh, sw = subject.rgb.shape[:2]
    if map_full_image:
        cw, ch = inner_w, inner_h
    else:
        ratio = min(inner_w / sw, inner_h / sh)
        cw = max(1, min(inner_w, int(round(sw * ratio))))
        ch = max(1, min(inner_h, int(round(sh * ratio))))

    # Lanczos 下采样贴近原图；默认截尾均值抗噪，主色投票留给平涂图
    supersample = max(4, min(16, 2400 // max(cw, ch) or 4))
    target = (cw * supersample, ch * supersample)

    alpha = np.clip(subject.alpha, 0.0, 1.0)
    rgb_src = subject.rgb.astype(np.uint8)
    if map_full_image:
        # 整图模式：按格采样原图 RGB，透明处用白底合成，避免 premultiply 把细节压暗
        if alpha.min() < 0.999:
            bg = np.full_like(rgb_src, 255)
            a = alpha[..., None]
            rgb_src = np.clip(rgb_src.astype(np.float32) * a + bg * (1.0 - a), 0, 255).astype(
                np.uint8
            )
            alpha = np.ones_like(alpha)
    premultiplied = (rgb_src.astype(np.float32) * alpha[..., None]).astype(np.uint8)
    resample = Image.Resampling.LANCZOS
    rgb_small = np.asarray(
        Image.fromarray(premultiplied, mode="RGB").resize(target, resample),
        dtype=np.float32,
    )
    alpha_small = (
        np.asarray(
            Image.fromarray((alpha * 255).astype(np.uint8), mode="L").resize(target, resample),
            dtype=np.float32,
        )
        / 255.0
    )

    alpha_blocks = alpha_small.reshape(ch, supersample, cw, supersample).sum(axis=(1, 3))
    coverage = alpha_blocks / (supersample * supersample)
    rgb_sub = np.clip(rgb_small / np.maximum(alpha_small, 1e-3)[..., None], 0, 255)
    if sample_mode == "dominant":
        subject_rgb = _dominant_cell_colors(
            rgb_sub, alpha_small, ch=ch, cw=cw, supersample=supersample
        )
    else:
        subject_rgb = _trimmed_mean_cell_colors(
            rgb_sub, alpha_small, ch=ch, cw=cw, supersample=supersample
        )

    grid_rgb = np.zeros((cells_h, cells_w, 3), dtype=np.float32)
    grid_mask = np.zeros((cells_h, cells_w), dtype=bool)
    off_x = (cells_w - cw) // 2
    off_y = (cells_h - ch) // 2
    grid_rgb[off_y : off_y + ch, off_x : off_x + cw] = subject_rgb
    if map_full_image:
        grid_mask[off_y : off_y + ch, off_x : off_x + cw] = True
    else:
        grid_mask[off_y : off_y + ch, off_x : off_x + cw] = coverage >= coverage_threshold
        if not grid_mask.any():
            grid_mask[off_y : off_y + ch, off_x : off_x + cw] = coverage > 0
    if sample_mode != "dominant":
        grid_rgb = _restore_cell_contrast(grid_rgb, grid_mask)
    return CellGrid(
        rgb=grid_rgb,
        mask=grid_mask,
        cells_w=cells_w,
        cells_h=cells_h,
        subject_cells=(cw, ch),
        offset=(off_x, off_y),
    )


# --------------------------------------------------------------------------- #
# 量化 + 工艺化清理
# --------------------------------------------------------------------------- #
class _PaletteState:
    """维护「当前色号集合 + 每格标签 + 每格到各色号的色差」。"""

    def __init__(
        self,
        cell_lab: np.ndarray,
        catalog: BeadCatalog,
        chosen: list[int],
        metric: ColorMetric,
    ) -> None:
        self.cell_lab = cell_lab
        self.catalog = catalog
        self.metric = metric
        self.chosen = list(chosen)
        self.cost = delta_e_matrix(cell_lab, catalog.lab[self.chosen], metric)
        self.labels = np.argmin(self.cost, axis=1).astype(np.int32)

    # -- 基础操作 ---------------------------------------------------------- #
    def counts(self) -> np.ndarray:
        return np.bincount(self.labels, minlength=len(self.chosen))

    def append_colors(self, added: list[int]) -> None:
        if not added:
            return
        extra = delta_e_matrix(self.cell_lab, self.catalog.lab[added], self.metric)
        self.chosen.extend(added)
        self.cost = np.concatenate([self.cost, extra], axis=1)
        self.labels = np.argmin(self.cost, axis=1).astype(np.int32)

    def drop(self, remove: set[int], *, reassign_to: dict[int, int] | None = None) -> None:
        """删除若干色号；被删色号上的格子先改投 reassign_to 指定下标，否则按最近色卡色重算。"""
        if not remove or len(remove) >= len(self.chosen):
            return
        if reassign_to:
            for src, dst in reassign_to.items():
                if src in remove and 0 <= dst < len(self.chosen) and dst not in remove:
                    self.labels[self.labels == src] = dst
        keep = [i for i in range(len(self.chosen)) if i not in remove]
        self.chosen = [self.chosen[i] for i in keep]
        self.cost = self.cost[:, keep]
        remap = {old: new for new, old in enumerate(keep)}
        moved = np.array([remap.get(int(v), -1) for v in self.labels], dtype=np.int32)
        orphan = moved < 0
        if orphan.any():
            moved[orphan] = np.argmin(self.cost[orphan], axis=1)
        self.labels = moved

    def prune_unused(self) -> None:
        used = self.counts() > 0
        if used.all():
            return
        self.drop({i for i, ok in enumerate(used) if not ok})

    def current_error(self) -> np.ndarray:
        return self.cost[np.arange(self.labels.size), self.labels]


_NEIGHBOR_DIRS = (
    (-1, -1),
    (-1, 0),
    (-1, 1),
    (0, -1),
    (0, 1),
    (1, -1),
    (1, 0),
    (1, 1),
)


def _slice_shift(h: int, w: int, dy: int, dx: int) -> tuple[tuple[slice, slice], tuple[slice, slice]]:
    dst = (slice(max(0, dy), h + min(0, dy)), slice(max(0, dx), w + min(0, dx)))
    src = (slice(max(0, -dy), h - max(0, dy)), slice(max(0, -dx), w - max(0, dx)))
    return dst, src


def _lab76_neighbor_delta(lab_2d: np.ndarray, dy: int, dx: int) -> np.ndarray:
    h, w = lab_2d.shape[:2]
    out = np.zeros((h, w), dtype=np.float32)
    dst, src = _slice_shift(h, w, dy, dx)
    delta = lab_2d[dst] - lab_2d[src]
    out[dst] = np.sqrt(np.sum(delta * delta, axis=-1)).astype(np.float32)
    return out


def _window_mean_std(values: np.ndarray, mask: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """3×3（含自身）窗口均值 / 标准差，只统计主体格。"""
    h, w = values.shape
    acc = np.zeros((h, w), dtype=np.float64)
    acc2 = np.zeros((h, w), dtype=np.float64)
    cnt = np.zeros((h, w), dtype=np.float64)
    for dy, dx in (*_NEIGHBOR_DIRS, (0, 0)):
        dst, src = _slice_shift(h, w, dy, dx)
        valid = np.zeros((h, w), dtype=bool)
        valid[dst] = mask[src]
        block = np.zeros((h, w), dtype=np.float64)
        block[dst] = values[src]
        acc += block * valid
        acc2 += (block * block) * valid
        cnt += valid
    cnt = np.maximum(cnt, 1.0)
    mean = acc / cnt
    var = np.maximum(acc2 / cnt - mean * mean, 0.0)
    return mean.astype(np.float32), np.sqrt(var).astype(np.float32)


def _window_range(values: np.ndarray, mask: np.ndarray, *, radius: int) -> np.ndarray:
    """(2r+1) 窗口内的明度极差，用来识别缓慢渐变（3×3 标准差会把它当成平坦）。"""
    h, w = values.shape
    mn = np.full((h, w), np.inf, dtype=np.float64)
    mx = np.full((h, w), -np.inf, dtype=np.float64)
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            dst, src = _slice_shift(h, w, dy, dx)
            valid = np.zeros((h, w), dtype=bool)
            valid[dst] = mask[src]
            block = np.zeros((h, w), dtype=np.float64)
            block[dst] = values[src]
            mn = np.where(valid, np.minimum(mn, block), mn)
            mx = np.where(valid, np.maximum(mx, block), mx)
    rng = mx - mn
    rng[~np.isfinite(rng)] = 0.0
    return rng.astype(np.float32)


def _neighbor_mean(values: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """八邻域均值（不含自身）。"""
    h, w = values.shape
    acc = np.zeros((h, w), dtype=np.float64)
    cnt = np.zeros((h, w), dtype=np.float64)
    for dy, dx in _NEIGHBOR_DIRS:
        dst, src = _slice_shift(h, w, dy, dx)
        valid = np.zeros((h, w), dtype=bool)
        valid[dst] = mask[src]
        block = np.zeros((h, w), dtype=np.float64)
        block[dst] = values[src]
        acc += block * valid
        cnt += valid
    return (acc / np.maximum(cnt, 1.0)).astype(np.float32)


def _local_harmonize_labels(
    labels_2d: np.ndarray,
    cost_2d: np.ndarray,
    mask: np.ndarray,
    cell_lab_2d: np.ndarray,
    palette_lab: np.ndarray,
    *,
    passes: int,
    sigma: float,
    smooth_weight: float,
) -> np.ndarray:
    """局部对比匀色。

    - 原图局部很平坦：邻格倾向同色（去噪）。
    - 原图局部有明度/色差（渐变、边缘）：不合并，改成匹配「相对邻格的明度差」，
      让渐变台阶跟着原图走，而不是被主导色吞掉。
    """
    if passes <= 0 or sigma <= 0 or smooth_weight <= 0:
        return labels_2d
    h, w = labels_2d.shape
    k = int(cost_2d.shape[2])
    cur = labels_2d.copy()
    palette_ids = np.arange(k, dtype=np.int32)
    pal_l = np.asarray(palette_lab[:, 0], dtype=np.float32)
    orig_l = cell_lab_2d[..., 0].astype(np.float32)
    orig_mean, orig_std = _window_mean_std(orig_l, mask)
    orig_offset = orig_l - orig_mean
    orig_range = _window_range(orig_l, mask, radius=3)
    flat_cut = max(1.6, 0.35 * float(sigma))
    range_cut = max(3.2, 0.7 * float(sigma))
    flat = mask & (orig_std <= flat_cut) & (orig_range <= range_cut)

    dir_weights: list[tuple[int, int, np.ndarray]] = []
    for dy, dx in _NEIGHBOR_DIRS:
        de = _lab76_neighbor_delta(cell_lab_2d, dy, dx)
        wgt = np.exp(-de / max(float(sigma), 1e-6)).astype(np.float32)
        dst, src = _slice_shift(h, w, dy, dx)
        valid = np.zeros((h, w), dtype=bool)
        valid[dst] = mask[src]
        wgt *= flat & valid
        dir_weights.append((dy, dx, wgt))

    structured = mask & ~flat
    contrast_scale = 0.09

    for _ in range(passes):
        smooth = np.zeros((h, w, k), dtype=np.float32)
        for dy, dx, wgt in dir_weights:
            neigh = np.full((h, w), -1, dtype=np.int32)
            dst, src = _slice_shift(h, w, dy, dx)
            neigh[dst] = cur[src]
            valid_n = neigh >= 0
            disagree = valid_n[..., None] & (neigh[..., None] != palette_ids)
            smooth += wgt[..., None] * disagree

        assigned_l = np.where(cur >= 0, pal_l[np.clip(cur, 0, k - 1)], orig_l)
        neigh_l = _neighbor_mean(assigned_l, mask)
        new_offset = pal_l[None, None, :] - neigh_l[..., None]
        contrast = ((orig_offset[..., None] - new_offset) ** 2).astype(np.float32)
        contrast *= structured[..., None]

        score = cost_2d + smooth_weight * smooth + contrast_scale * contrast
        nxt = np.argmin(score, axis=2).astype(np.int32)
        nxt = np.where(mask, nxt, cur)
        if np.array_equal(nxt, cur):
            break
        cur = nxt
    return cur


def _global_merge_similar_palette(state: _PaletteState, threshold: float) -> int:
    """兼容旧名：不再做全图色号合并（会抹平渐变），直接返回 0。"""
    del state, threshold
    return 0


def _merge_similar_colors(state: _PaletteState, threshold: float) -> int:
    """兼容旧名：全图合并已关闭。"""
    return _global_merge_similar_palette(state, threshold)


def _drop_rare_colors(state: _PaletteState, min_cells: int, min_colors: int) -> int:
    counts = state.counts()
    rare = {i for i, c in enumerate(counts) if c < min_cells}
    if not rare or len(state.chosen) - len(rare) < min_colors:
        rare = set(sorted(rare, key=lambda i: counts[i])[: max(0, len(state.chosen) - min_colors)])
    if not rare:
        return 0
    state.drop(rare)
    return len(rare)


def _fill_palette_to_budget(
    state: _PaletteState,
    max_colors: int,
    *,
    catalog_cost: np.ndarray | None = None,
) -> int:
    """用量清理后若未用满色数预算，补上能最大降低整图总色差的色号。"""
    need = int(max_colors) - len(state.chosen)
    if need <= 0:
        return 0
    full_cost = (
        catalog_cost
        if catalog_cost is not None
        else delta_e_matrix(state.cell_lab, state.catalog.lab, "lab76")
    )
    used = {int(i) for i in state.chosen}
    nearest = np.unique(np.argmin(full_cost, axis=1))
    candidates = np.asarray([int(c) for c in nearest if int(c) not in used], dtype=np.int64)
    if candidates.size == 0:
        return 0
    best_dist = state.current_error().astype(np.float32)
    sub = np.asarray(full_cost[:, candidates], dtype=np.float32)
    remaining = np.ones(candidates.size, dtype=bool)
    added: list[int] = []
    for _ in range(need):
        reductions = np.maximum(best_dist[:, None] - sub, 0.0).sum(axis=0)
        reductions[~remaining] = -1.0
        j = int(np.argmax(reductions))
        if reductions[j] <= 1e-3:
            break
        added.append(int(candidates[j]))
        remaining[j] = False
        best_dist = np.minimum(best_dist, sub[:, j])
    if not added:
        return 0
    state.append_colors(added)
    return len(added)


def _neighbor_votes(labels_2d: np.ndarray, mask: np.ndarray, k: int) -> np.ndarray:
    """(H, W, k) 八邻域票数，只统计主体格。"""
    h, w = labels_2d.shape
    onehot = np.zeros((h, w, k), dtype=np.int16)
    valid = mask & (labels_2d >= 0)
    ys, xs = np.nonzero(valid)
    onehot[ys, xs, labels_2d[ys, xs]] = 1
    votes = np.zeros((h, w, k), dtype=np.int16)
    for dy, dx in _NEIGHBOR_DIRS:
        dst, src = _slice_shift(h, w, dy, dx)
        votes[dst] += onehot[src]
    return votes


def _smooth_labels(
    labels_2d: np.ndarray,
    cost_2d: np.ndarray,
    mask: np.ndarray,
    *,
    passes: int,
    tolerance: float,
    min_votes: int,
    cell_lab_2d: np.ndarray | None = None,
    palette_lab: np.ndarray | None = None,
    merge_delta_e: float = 0.0,
    palette_pairwise: np.ndarray | None = None,
) -> np.ndarray:
    """匀色：有原图 Lab 时按局部对比约束；否则退回旧邻域表决。"""
    del palette_pairwise
    if cell_lab_2d is not None and palette_lab is not None and merge_delta_e > 0:
        return _local_harmonize_labels(
            labels_2d,
            cost_2d,
            mask,
            cell_lab_2d,
            palette_lab,
            passes=passes,
            sigma=merge_delta_e,
            smooth_weight=tolerance,
        )
    if passes <= 0:
        return labels_2d
    k = cost_2d.shape[2]
    cur = labels_2d.copy()
    rows, cols = np.nonzero(mask)
    for _ in range(passes):
        votes = _neighbor_votes(cur, mask, k)
        top = np.argmax(votes, axis=2)
        top_votes = np.max(votes, axis=2)
        cand = top[rows, cols]
        now = cur[rows, cols]
        cand_cost = cost_2d[rows, cols, cand]
        now_cost = cost_2d[rows, cols, now]
        swap = (
            (cand != now)
            & (top_votes[rows, cols] >= min_votes)
            & (cand_cost <= now_cost + tolerance)
        )
        if not swap.any():
            break
        cur[rows[swap], cols[swap]] = cand[swap]
    return cur


def _dilate(mask: np.ndarray) -> np.ndarray:
    out = mask.copy()
    h, w = mask.shape
    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        out[max(0, dy) : h + min(0, dy), max(0, dx) : w + min(0, dx)] |= mask[
            max(0, -dy) : h - max(0, dy), max(0, -dx) : w - max(0, dx)
        ]
    return out


def _remove_small_regions(
    labels_2d: np.ndarray,
    cost_2d: np.ndarray,
    mask: np.ndarray,
    *,
    min_size: int,
    rounds: int = 3,
    max_per_round: int = 2500,
    keep_delta_e: float = 6.0,
) -> tuple[np.ndarray, int]:
    """把小于 min_size 的同色碎块并入邻格；若并入后明显更不像原图则保留。"""
    if min_size <= 1:
        return labels_2d, 0
    cur = labels_2d.copy()
    removed = 0
    for _ in range(rounds):
        regions = connected_regions(cur, valid=mask)
        sizes = region_sizes(regions)
        small = [rid for rid, size in sizes.items() if size < min_size]
        if not small:
            break
        for rid in sorted(small, key=lambda r: sizes[r])[:max_per_round]:
            member = regions == rid
            if not member.any():
                continue
            ring = _dilate(member) & mask & ~member
            block_cost = cost_2d[member]
            if block_cost.size == 0:
                continue
            total_cost = block_cost.sum(axis=0)
            best = int(np.argmin(total_cost))
            if ring.any():
                neigh_ids = np.unique(cur[ring])
                neigh_ids = neigh_ids[neigh_ids >= 0]
                if neigh_ids.size:
                    best = int(neigh_ids[np.argmin(total_cost[neigh_ids])])
            cur_id = int(cur[member].flat[0])
            if 0 <= cur_id < block_cost.shape[1] and keep_delta_e > 0:
                stay = float(block_cost[:, cur_id].mean())
                go = float(total_cost[best] / max(int(member.sum()), 1))
                if go > stay + keep_delta_e:
                    continue
            cur[member] = best
            removed += 1
    return cur, removed


def quantize_cells(
    grid: CellGrid,
    catalog: BeadCatalog,
    *,
    max_colors: int,
    metric: ColorMetric = "ciede2000",
    merge_delta_e: float = 4.0,
    min_usage_cells: int = 6,
    min_colors: int = 2,
    smooth_passes: int = 2,
    detail_tolerance: float = 4.0,
    min_region_cells: int = 2,
) -> QuantizedGrid:
    mask = grid.mask
    flat_rgb = grid.rgb[mask]
    if flat_rgb.size == 0:
        raise ValueError("主体为空，无法生成图纸")
    cell_lab = srgb_to_lab(flat_rgb)
    cover_cost = delta_e_matrix(cell_lab, catalog.lab, "lab76")

    def to_2d(values: np.ndarray, fill: float | int) -> np.ndarray:
        if values.ndim == 1:
            out = np.full(mask.shape, fill, dtype=values.dtype)
            out[mask] = values
            return out
        out = np.zeros((*mask.shape, values.shape[1]), dtype=values.dtype)
        out[mask] = values
        return out

    chosen = select_palette_indices(
        cell_lab,
        catalog.lab,
        max_colors,
        metric=metric,
        min_dedupe_delta_e=2.0,
        cover_cost=cover_cost,
    )
    state = _PaletteState(cell_lab, catalog, chosen, metric)
    state.prune_unused()
    dropped = _drop_rare_colors(state, min_usage_cells, min_colors)
    filled = _fill_palette_to_budget(state, max_colors, catalog_cost=cover_cost)

    labels_2d = to_2d(state.labels, -1)
    cost_2d = to_2d(state.cost, 0.0)
    cell_lab_2d = to_2d(cell_lab.astype(np.float32), 0.0)
    before = labels_2d.copy()
    labels_2d = _smooth_labels(
        labels_2d,
        cost_2d,
        mask,
        passes=smooth_passes,
        tolerance=detail_tolerance,
        min_votes=5,
        cell_lab_2d=cell_lab_2d,
        palette_lab=state.catalog.lab[state.chosen],
        merge_delta_e=merge_delta_e,
    )
    local_adjusted = int(np.sum((labels_2d != before) & mask))
    labels_2d, cleaned = _remove_small_regions(
        labels_2d, cost_2d, mask, min_size=min_region_cells
    )
    state.labels = labels_2d[mask].astype(np.int32)
    dropped += _drop_rare_colors(state, min_usage_cells, min_colors)
    state.prune_unused()
    labels_2d = to_2d(state.labels, -1)

    counts = state.counts()
    errors = state.current_error()
    palette = [catalog.colors[i] for i in state.chosen]
    return QuantizedGrid(
        labels=labels_2d.astype(np.int32),
        palette=palette,
        counts=[int(c) for c in counts],
        mean_delta_e=float(np.mean(errors)) if errors.size else 0.0,
        max_delta_e=float(np.max(errors)) if errors.size else 0.0,
        stats={
            "merged_colors": float(local_adjusted),
            "dropped_colors": float(dropped),
            "cleaned_regions": float(cleaned),
            "subject_cells": float(int(mask.sum())),
            "local_adjusted_cells": float(local_adjusted),
            "filled_colors": float(filled),
        },
    )


def color_usage_counter(quantized: QuantizedGrid) -> Counter[int]:
    counter: Counter[int] = Counter()
    for i, c in enumerate(quantized.counts):
        counter[i] = c
    return counter
