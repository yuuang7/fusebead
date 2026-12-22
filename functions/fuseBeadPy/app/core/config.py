"""云函数内桩配置，替代 fishes app.core.config。"""
from __future__ import annotations


class _Settings:
    fuse_bead_output_ttl_sec = 300
    fuse_bead_task_ttl_sec = 300
    output_dir = "/tmp"


settings = _Settings()
