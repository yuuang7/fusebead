from __future__ import annotations

import base64
from pathlib import Path
from typing import Mapping

IMAGE_ARTIFACT_KEYS: tuple[str, ...] = (
    "sheet",
    "pattern",
    "pattern_labeled",
    "bead_preview",
    "legend",
    "source",
)


def read_images_base64(output_files: Mapping[str, Path | str]) -> dict[str, str]:
    """读取已落盘的 PNG 产物，返回 key -> 纯 base64 字符串（不含 data URL 前缀）。"""
    encoded: dict[str, str] = {}
    for key in IMAGE_ARTIFACT_KEYS:
        raw = output_files.get(key)
        if not raw:
            continue
        path = Path(raw)
        if not path.is_file():
            continue
        encoded[key] = base64.b64encode(path.read_bytes()).decode("ascii")
    return encoded


def as_data_url_png(b64: str) -> str:
    return f"data:image/png;base64,{b64}"
