"""Job-dir TTL helpers. Standalone package does not depend on loguru."""
from __future__ import annotations

import shutil
import time
from pathlib import Path

from app.core.config import settings

EXPIRES_FILE = ".expires_at"


def stamp_job_expiry(job_dir: Path, *, ttl_sec: int | None = None) -> None:
    ttl = max(
        1,
        int(
            ttl_sec
            if ttl_sec is not None
            else settings.fuse_bead_output_ttl_sec or settings.fuse_bead_task_ttl_sec
        ),
    )
    job_dir.mkdir(parents=True, exist_ok=True)
    expires_at = time.time() + ttl
    (job_dir / EXPIRES_FILE).write_text(f"{expires_at:.3f}\n", encoding="utf-8")


def job_expires_at(job_dir: Path) -> float | None:
    marker = job_dir / EXPIRES_FILE
    if marker.is_file():
        try:
            return float(marker.read_text(encoding="utf-8").strip())
        except ValueError:
            return None
    return None


def job_is_expired(job_dir: Path, *, now: float | None = None) -> bool:
    ts = now if now is not None else time.time()
    expires = job_expires_at(job_dir)
    if expires is not None:
        return ts >= expires
    ttl = max(1, settings.fuse_bead_output_ttl_sec)
    try:
        latest = max(p.stat().st_mtime for p in job_dir.iterdir() if p.is_file())
    except (FileNotFoundError, ValueError):
        return False
    return ts >= latest + ttl


def delete_job_dir(job_dir: Path) -> bool:
    resolved = job_dir.resolve()
    root = Path(settings.output_dir).expanduser().resolve() / "fuse_bead"
    if root not in resolved.parents:
        return False
    if not resolved.is_dir():
        return False
    shutil.rmtree(resolved, ignore_errors=True)
    return True


def purge_expired_job_dir(job_dir: Path, *, now: float | None = None) -> bool:
    if not job_dir.is_dir():
        return False
    if not job_is_expired(job_dir, now=now):
        return False
    delete_job_dir(job_dir)
    return True