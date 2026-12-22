"""拼豆色卡注册表：本地 JSON 色卡 → BeadColor 列表（含 Lab 缓存）。

数据来自公开色卡数据集（pindou-color-data，schema = pindou-color-palette），
每份 JSON 形如 {"id", "title", "count", "colors": [{"code", "rgb", "group"}...]}。
往 data/ 目录里再丢一份同 schema 的 JSON，并在 _CATALOG_FILES 登记即可新增色卡。
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np

from app.instruments.fuse_bead.palette import BeadColor, describe_color_zh, srgb_to_lab

_DATA_DIR = Path(__file__).resolve().parent / "data"

DEFAULT_CATALOG_ID = "mard-221"

# catalog_id -> (文件名, 展示名, 说明)
_CATALOG_FILES: dict[str, tuple[str, str, str]] = {
    "mard-221": ("mard_221.json", "MARD 221 色", "国内最主流参考色卡，色号如 H2 / A5 / F12"),
    "mard-291": ("mard-291-github.json", "MARD 扩展色卡", "MARD 291 色版本，色系更全"),
    "artkal-m221": ("artkal-m-221-official.json", "Artkal M 系列", "Artkal 官方 Midi 5mm 色卡，色号如 MA1"),
    "artkal-c197": ("artkal-c-197-official.json", "Artkal C 系列", "Artkal 官方 Mini 2.6mm 色卡，色号如 CA1"),
    "coco-291": ("coco-291.json", "COCO 色卡", "COCO / 可可平价色卡"),
}


@dataclass(frozen=True)
class BeadCatalog:
    catalog_id: str
    title: str
    description: str
    colors: tuple[BeadColor, ...]

    @property
    def size(self) -> int:
        return len(self.colors)

    @property
    def lab(self) -> np.ndarray:
        return _catalog_lab(self.catalog_id)

    @property
    def rgb_array(self) -> np.ndarray:
        return np.asarray([c.rgb for c in self.colors], dtype=np.float64)


def _load_file(path: Path) -> list[BeadColor]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    colors: list[BeadColor] = []
    seen: set[str] = set()
    for item in raw.get("colors") or []:
        code = str(item.get("code") or "").strip().upper()
        rgb = item.get("rgb") or []
        if not code or code in seen or len(rgb) != 3:
            continue
        try:
            r, g, b = (max(0, min(255, int(v))) for v in rgb)
        except (TypeError, ValueError):
            continue
        seen.add(code)
        name = str(item.get("name") or "").strip() or describe_color_zh((r, g, b))
        colors.append(
            BeadColor(
                code=code,
                name=name,
                rgb=(r, g, b),
                group=str(item.get("group") or "").strip().upper(),
            )
        )
    return colors


@lru_cache(maxsize=None)
def get_catalog(catalog_id: str | None = None) -> BeadCatalog:
    cid = (catalog_id or DEFAULT_CATALOG_ID).strip().lower()
    if cid not in _CATALOG_FILES:
        cid = DEFAULT_CATALOG_ID
    filename, title, description = _CATALOG_FILES[cid]
    colors = _load_file(_DATA_DIR / filename)
    if len(colors) < 80:
        raise RuntimeError(f"色卡 {cid} 加载异常，仅 {len(colors)} 条色号")
    return BeadCatalog(catalog_id=cid, title=title, description=description, colors=tuple(colors))


@lru_cache(maxsize=None)
def _catalog_lab(catalog_id: str) -> np.ndarray:
    catalog = get_catalog(catalog_id)
    return srgb_to_lab(catalog.rgb_array)


def available_catalogs() -> list[BeadCatalog]:
    out: list[BeadCatalog] = []
    for cid in _CATALOG_FILES:
        try:
            out.append(get_catalog(cid))
        except (OSError, RuntimeError, ValueError):
            continue
    return out


def catalog_options() -> list[dict[str, str]]:
    """给前端下拉框用的 {id, label} 列表。"""
    return [
        {"id": c.catalog_id, "label": f"{c.title}（{c.size} 色）", "description": c.description}
        for c in available_catalogs()
    ]


def load_mard_221_palette() -> list[BeadColor]:
    """兼容旧调用点。"""
    return list(get_catalog("mard-221").colors)


def palette_meta_info() -> dict[str, str | int]:
    catalog = get_catalog(DEFAULT_CATALOG_ID)
    return {
        "catalog_id": catalog.catalog_id,
        "catalog_title": catalog.title,
        "palette_size": catalog.size,
    }
