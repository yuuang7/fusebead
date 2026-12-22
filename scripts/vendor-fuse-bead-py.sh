#!/usr/bin/env bash
# 从 fishes 同步拼豆算图内核到 functions/fuseBeadPy（保持 app.instruments.fuse_bead 包路径）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FISHES="${FISHES_ROOT:-$ROOT/../fishes}"
SRC="$FISHES/app/instruments/fuse_bead"
DST="$ROOT/functions/fuseBeadPy/app/instruments/fuse_bead"

if [[ ! -d "$SRC" ]]; then
  echo "找不到 fishes 拼豆目录: $SRC" >&2
  echo "请设置 FISHES_ROOT 或把 fishes 放在与 w-memes 同级目录" >&2
  exit 1
fi

mkdir -p "$DST/data" "$ROOT/functions/fuseBeadPy/app/core" "$ROOT/functions/fuseBeadPy/app/instruments"
touch "$ROOT/functions/fuseBeadPy/app/__init__.py"
touch "$ROOT/functions/fuseBeadPy/app/instruments/__init__.py"
touch "$ROOT/functions/fuseBeadPy/app/instruments/fuse_bead/__init__.py"
touch "$ROOT/functions/fuseBeadPy/app/core/__init__.py"

for f in processor.py quantize.py report.py render.py palette.py segmentation.py palette_catalog.py specs.py output_media.py; do
  cp "$SRC/$f" "$DST/$f"
done
cp -R "$SRC/data/." "$DST/data/"

cat > "$ROOT/functions/fuseBeadPy/app/core/config.py" << 'PY'
"""云函数内桩配置，替代 fishes app.core.config。"""
from __future__ import annotations


class _Settings:
    fuse_bead_output_ttl_sec = 300
    fuse_bead_task_ttl_sec = 300
    output_dir = "/tmp"


settings = _Settings()
PY

cat > "$DST/output_cleanup.py" << 'PY'
"""云函数内无需磁盘 TTL，仅保留 processor 调用的 stamp_job_expiry。"""
from __future__ import annotations

from pathlib import Path


def stamp_job_expiry(job_dir: Path, *, ttl_sec: int | None = None) -> None:
    job_dir.mkdir(parents=True, exist_ok=True)


def job_is_expired(job_dir: Path, *, now: float | None = None) -> bool:
    return False


def purge_expired_job_dir(job_dir: Path) -> bool:
    return False
PY

echo "已同步到 $DST ($(find "$DST" -name '*.py' | wc -l | tr -d ' ') 个 py 文件)"
