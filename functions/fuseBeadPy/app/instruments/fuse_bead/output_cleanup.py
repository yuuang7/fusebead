"""云函数内无需磁盘 TTL，仅保留 processor 调用的 stamp_job_expiry。"""
from __future__ import annotations

from pathlib import Path


def stamp_job_expiry(job_dir: Path, *, ttl_sec: int | None = None) -> None:
    job_dir.mkdir(parents=True, exist_ok=True)


def job_is_expired(job_dir: Path, *, now: float | None = None) -> bool:
    return False


def purge_expired_job_dir(job_dir: Path) -> bool:
    return False
