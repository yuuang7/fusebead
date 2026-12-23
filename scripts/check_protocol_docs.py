#!/usr/bin/env python3
"""Check that protocol docs contain the required identifiers."""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILES = [
    ROOT / "protocol" / "SPEC.md",
    ROOT / "protocol" / "README.md",
    ROOT / "protocol" / "CHECKLIST.md",
]

REQUIRED = [
    "f5f55fa9-95b4-47c8-9c8f-34e8a8e223af",
    "86795b1c-7f96-4142-90ba-cd81f85b2493",
    "f92ba5ba-a37a-4432-879d-b6b4b46816ce",
    "0xFB",
    "0x01",
    "0x0B",
    "0x20",
    "0x24",
    "0x30",
    "0x0F",
    "0x40",
    "0x41",
    "HMAC-SHA256",
    "0x12",
    "0x13",
    "0x14",
    "cf 76 88 00 d2 8c fd 91 84 f8 db 97 73 4a 84 90",
    "0x70",
    "0x73",
    "0x0E",
    "FB-",
]

SPEC_REQUIRED = [
    "FB 01 01 00 00 00 00 88 7A",
    "0xCBF43926",
    "最小 MTU",
    "255",
    "起始颜色编号",
    "安全连接",
    "先旋转，再镜像",
    "0x0000",
    "FB 01 24 04 00 00 00 9A 9B",
    "连续 10 秒",
    "重新连接后，如果要传一张新图，必须重新下发颜色表",
]


def main() -> int:
    missing_files: list[str] = []
    texts: list[str] = []
    spec_text = ""

    for path in FILES:
        rel = path.relative_to(ROOT).as_posix()
        if not path.is_file():
            missing_files.append(rel)
            continue
        text = path.read_text(encoding="utf-8")
        texts.append(text)
        if path.name == "SPEC.md":
            spec_text = text

    combined = "\n".join(texts)
    missing_strings = [item for item in REQUIRED if item not in combined]
    missing_spec_strings = [item for item in SPEC_REQUIRED if item not in spec_text]

    if missing_files or missing_strings or missing_spec_strings:
        if missing_files:
            print("missing files:")
            for name in missing_files:
                print(name)
        if missing_strings:
            print("missing strings:")
            for item in missing_strings:
                print(item)
        if missing_spec_strings:
            print("missing spec strings:")
            for item in missing_spec_strings:
                print(item)
        return 1

    print("protocol docs ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
