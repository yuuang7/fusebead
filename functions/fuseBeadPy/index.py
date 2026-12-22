# -*- coding: utf-8 -*-
"""微信云函数：与 fishes 同源的拼豆算图（NumPy + Pillow）。"""
from __future__ import annotations

import base64
import json
import os
import sys
import tempfile
import traceback
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

# 保证 app.instruments.fuse_bead 可导入
_ROOT = Path(__file__).resolve().parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from app.instruments.fuse_bead.processor import (  # noqa: E402
    FuseBeadProcessOptions,
    process_fuse_bead_image,
)

HANDLER_VERSION = "fuse-bead-py-1"
_MAX_IMAGE_BYTES = 15 * 1024 * 1024
_MAX_SHEET_B64 = 5 * 1024 * 1024


def _download_url(url: str) -> bytes:
    u = (url or "").strip()
    if not u.startswith(("http://", "https://")):
        raise ValueError("image_url 须为 http(s) 链接")
    req = urllib.request.Request(u, headers={"User-Agent": "w-memes-fuseBeadPy/1"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = resp.read()
    if len(data) > _MAX_IMAGE_BYTES:
        raise ValueError("图片超过 15MB")
    if not data:
        raise ValueError("图片为空")
    return data


def _params_to_options(p: dict[str, Any]) -> FuseBeadProcessOptions:
    p = p or {}
    return FuseBeadProcessOptions(
        grid_width=int(p.get("grid_width") or 78),
        grid_height=int(p.get("grid_height") or p.get("grid_width") or 78),
        bead_spec=str(p.get("bead_spec") or "midi_5mm"),
        palette_catalog=str(p.get("palette_catalog") or "mard-221"),
        max_colors=int(p.get("max_colors") or 24),
        remove_background=bool(p.get("remove_background")),
        draw_codes=bool(p.get("draw_codes", True)),
        merge_delta_e=float(p.get("merge_delta_e") if p.get("merge_delta_e") is not None else 5.0),
    )


def _meta_from_result(result) -> dict[str, Any]:
    rows = result.palette or []
    palette = []
    for row in rows[:40]:
        rgb = row.get("rgb") or [0, 0, 0]
        if isinstance(rgb, dict):
            rgb = [rgb.get("r", 0), rgb.get("g", 0), rgb.get("b", 0)]
        palette.append(
            {
                "index": row.get("index", 0),
                "code": row.get("code", ""),
                "name": row.get("name", ""),
                "hex": row.get("hex", ""),
                "rgb": rgb,
            }
        )
    msg = (
        f"本地 Python {result.grid_width}×{result.grid_height} · "
        f"{result.color_count}色 · {result.total_beads}豆 · ΔE≈{result.mean_delta_e:.2f}"
    )
    return {
        "grid_width": result.grid_width,
        "grid_height": result.grid_height,
        "color_count": result.color_count,
        "total_beads": result.total_beads,
        "mean_delta_e": round(float(result.mean_delta_e), 2),
        "max_delta_e": round(float(result.max_delta_e), 2),
        "palette": palette,
        "boards": result.boards or [],
        "tips": (result.tips or [])[:20],
        "message": msg,
        "palette_catalog": (result.settings or {}).get("palette_catalog", "mard-221"),
        "bead_spec": (result.settings or {}).get("bead_spec", "midi_5mm"),
        "physical_size_mm": list(result.physical_size_mm or [0, 0]),
        "engine": "python",
        "handler": HANDLER_VERSION,
        "stats": result.stats or {},
    }


def _process(event: dict[str, Any]) -> dict[str, Any]:
    image_url = event.get("image_url") or event.get("imageUrl")
    if not image_url:
        return {"ok": False, "error": "缺少 image_url（由 memes 传入临时下载链接）"}

    params = event.get("fuseBeadParams") or event.get("params") or {}
    image_bytes = _download_url(image_url)
    opts = _params_to_options(params)

    with tempfile.TemporaryDirectory(prefix="fuse_bead_") as td:
        out_dir = Path(td)
        result = process_fuse_bead_image(image_bytes, out_dir=out_dir, options=opts)
        sheet_path = result.output_files.get("sheet")
        if not sheet_path or not Path(sheet_path).is_file():
            return {"ok": False, "error": "算图完成但未生成 sheet.png"}
        sheet_bytes = Path(sheet_path).read_bytes()

    b64 = base64.b64encode(sheet_bytes).decode("ascii")
    if len(b64) > _MAX_SHEET_B64:
        return {
            "ok": False,
            "error": f"施工图过大（{len(sheet_bytes)} bytes），请减小网格或关闭图例后重试",
        }

    return {
        "ok": True,
        "sheet_base64": b64,
        "meta": _meta_from_result(result),
        "handler": HANDLER_VERSION,
    }


def _entry(event, context):
    try:
        if isinstance(event, str):
            event = json.loads(event) if event else {}
        if not isinstance(event, dict):
            event = {}
        return _process(event)
    except urllib.error.URLError as e:
        return {"ok": False, "error": f"下载原图失败: {e}", "handler": HANDLER_VERSION}
    except Exception as e:  # noqa: BLE001
        return {
            "ok": False,
            "error": str(e) or e.__class__.__name__,
            "trace": traceback.format_exc()[-2000:],
            "handler": HANDLER_VERSION,
        }


def main(event, context):
    """云函数入口（执行方法填 index.main）。"""
    return _entry(event, context)


def main_handler(event, context):
    """兼容控制台默认执行方法 index.main_handler。"""
    return _entry(event, context)
