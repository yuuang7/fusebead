#!/usr/bin/env python3
"""Assemble the GitHub Pages site: static UI + fuse-bead Python engine files."""
from __future__ import annotations

import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
APP = ROOT / "app"
OUT = ROOT / "_site"

SKIP_NAMES = {".DS_Store", "__pycache__"}
SKIP_SUFFIXES = {".pyc", ".pyo"}


def copy_tree(src: Path, dest: Path) -> list[str]:
    written: list[str] = []
    for path in src.rglob("*"):
        if any(part in SKIP_NAMES for part in path.parts):
            continue
        if path.suffix in SKIP_SUFFIXES:
            continue
        rel = path.relative_to(src)
        target = dest / rel
        if path.is_dir():
            target.mkdir(parents=True, exist_ok=True)
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, target)
        written.append(str(Path("app") / rel).replace("\\", "/"))
    return written


def main() -> int:
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    for name in ("index.html", "style.css", "app.js", "boot.py", ".nojekyll"):
        src = DOCS / name
        if src.is_file():
            shutil.copy2(src, OUT / name)
    engine = OUT / "engine"
    files = copy_tree(APP, engine / "app")
    files.sort()
    (engine / "files.json").write_text(json.dumps(files, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"pages site: {OUT} ({len(files)} engine files)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
