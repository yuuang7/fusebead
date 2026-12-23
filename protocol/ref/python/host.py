#!/usr/bin/env python3
"""Reference host for the fuse-bead BLE protocol.

Examples:
  python3 host.py --simulate
  python3 host.py --secret 0011223344556677
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from typing import Callable

from fb_protocol import (
    CMD_AUTH_CHALLENGE,
    CMD_AUTH_PROOF,
    CMD_CLEAR,
    CMD_GET_INFO,
    CMD_GET_PROGRESS,
    CMD_SET_PALETTE,
    CMD_TRANSFER_BEGIN,
    CMD_TRANSFER_CHUNK,
    CMD_TRANSFER_END,
    STATUS_OK,
    Board,
    crc32_iso_hdlc,
    hmac_proof,
    pack_frame,
    unpack_frame,
)

SERVICE_UUID = "f5f55fa9-95b4-47c8-9c8f-34e8a8e223af"
WRITE_UUID = "86795b1c-7f96-4142-90ba-cd81f85b2493"
NOTIFY_UUID = "f92ba5ba-a37a-4432-879d-b6b4b46816ce"


class Session:
    def __init__(self, send: Callable[[bytes], bytes], secret: bytes) -> None:
        self._send = send
        self.secret = secret
        self.seq = 0

    def request(self, cmd: int, payload: bytes = b"") -> bytes:
        raw = pack_frame(cmd, self.seq, payload)
        reply = self._send(raw)
        frame = unpack_frame(reply)
        if frame.seq != self.seq:
            raise RuntimeError(f"seq mismatch: sent {self.seq}, got {frame.seq}")
        self.seq = (self.seq + 1) & 0xFFFF
        if frame.payload[0] != STATUS_OK:
            raise RuntimeError(f"cmd 0x{cmd:02X} failed, status 0x{frame.payload[0]:02X}")
        return frame.payload

    def authenticate(self) -> None:
        payload = self.request(CMD_AUTH_CHALLENGE)
        nonce = payload[1:]
        self.request(CMD_AUTH_PROOF, hmac_proof(self.secret, nonce))

    def demo_transfer(self) -> None:
        info = self.request(CMD_GET_INFO)
        width = info[4] | (info[5] << 8)
        height = info[6] | (info[7] << 8)
        print(f"board {width}x{height}, brightness {info[14]}")
        self.authenticate()
        self.request(CMD_GET_PROGRESS)
        self.request(CMD_SET_PALETTE, bytes([1, 1, 1, 255, 0, 0]))
        cells = bytes([1, 0, 0, 1])
        begin = (2).to_bytes(2, "little") * 2 + (0).to_bytes(2, "little") * 2
        self.request(CMD_TRANSFER_BEGIN, begin)
        self.request(CMD_TRANSFER_CHUNK, (0).to_bytes(4, "little") + cells)
        self.request(CMD_TRANSFER_END, crc32_iso_hdlc(cells).to_bytes(4, "little"))
        progress = self.request(CMD_GET_PROGRESS)
        print(
            "progress",
            f"mode={progress[2]}",
            f"image={progress[11] | (progress[12] << 8)}x{progress[13] | (progress[14] << 8)}",
        )
        self.request(CMD_CLEAR)
        print("cleared")


def run_simulate(secret: bytes) -> None:
    board = Board(secret=secret, width=16, height=16, encrypted=True)

    def send(raw: bytes) -> bytes:
        reply = board.handle(raw)
        if reply is None:
            raise RuntimeError("board dropped the packet")
        return reply

    Session(send, secret).demo_transfer()
    print("simulate ok")


async def run_ble(secret: bytes, timeout: float) -> None:
    try:
        from bleak import BleakClient, BleakScanner
    except ImportError as exc:
        raise SystemExit("需要先安装 bleak：python3 -m pip install bleak") from exc

    device = await BleakScanner.find_device_by_filter(
        lambda d, _ad: bool(d.name and d.name.startswith("FB-")),
        timeout=timeout,
    )
    if device is None:
        raise SystemExit("没有找到名称以 FB- 开头的板子")

    replies: asyncio.Queue[bytes] = asyncio.Queue()

    def on_notify(_handle: int, data: bytearray) -> None:
        replies.put_nowait(bytes(data))

    async with BleakClient(device) as client:
        pair = getattr(client, "pair", None)
        if pair is not None:
            try:
                await pair()
            except Exception:
                pass
        await client.start_notify(NOTIFY_UUID, on_notify)
        session_seq = 0

        async def request(cmd: int, payload: bytes = b"") -> bytes:
            nonlocal session_seq
            raw = pack_frame(cmd, session_seq, payload)
            await client.write_gatt_char(WRITE_UUID, raw, response=True)
            reply = unpack_frame(await asyncio.wait_for(replies.get(), timeout=2.0))
            if reply.seq != session_seq:
                raise RuntimeError("seq mismatch")
            session_seq = (session_seq + 1) & 0xFFFF
            if reply.payload[0] != STATUS_OK:
                raise RuntimeError(f"cmd 0x{cmd:02X} status 0x{reply.payload[0]:02X}")
            return reply.payload

        info = await request(CMD_GET_INFO)
        print(f"board {info[4] | (info[5] << 8)}x{info[6] | (info[7] << 8)}")
        challenge = await request(CMD_AUTH_CHALLENGE)
        await request(CMD_AUTH_PROOF, hmac_proof(secret, challenge[1:]))
        await request(CMD_GET_PROGRESS)
        await request(CMD_SET_PALETTE, bytes([1, 1, 1, 255, 0, 0]))
        cells = bytes([1, 0, 0, 1])
        begin = (2).to_bytes(2, "little") * 2 + (0).to_bytes(2, "little") * 2
        await request(CMD_TRANSFER_BEGIN, begin)
        await request(CMD_TRANSFER_CHUNK, (0).to_bytes(4, "little") + cells)
        await request(CMD_TRANSFER_END, crc32_iso_hdlc(cells).to_bytes(4, "little"))
        await request(CMD_CLEAR)
        print("ble demo ok")
        await client.stop_notify(NOTIFY_UUID)


def parse_secret(text: str) -> bytes:
    secret = bytes.fromhex(text)
    if not 8 <= len(secret) <= 16:
        raise argparse.ArgumentTypeError("secret must be 8 to 16 bytes")
    return secret


def main() -> int:
    parser = argparse.ArgumentParser(description="Fuse-bead BLE reference host")
    parser.add_argument("--simulate", action="store_true", help="run against the software board")
    parser.add_argument("--secret", type=parse_secret, default=parse_secret("0011223344556677"))
    parser.add_argument("--timeout", type=float, default=8.0)
    args = parser.parse_args()
    if args.simulate:
        run_simulate(args.secret)
        return 0
    asyncio.run(run_ble(args.secret, args.timeout))
    return 0


if __name__ == "__main__":
    sys.exit(main())
