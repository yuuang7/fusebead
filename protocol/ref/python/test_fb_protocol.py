#!/usr/bin/env python3
"""Protocol reference tests. Run from repo root: python3 protocol/ref/python/test_fb_protocol.py"""

from __future__ import annotations

import unittest

from fb_protocol import (
    CMD_AUTH_CHALLENGE,
    CMD_AUTH_PROOF,
    CMD_CLEAR,
    CMD_GET_INFO,
    CMD_GET_PROGRESS,
    CMD_HEARTBEAT,
    CMD_SET_BRIGHTNESS,
    CMD_SET_PALETTE,
    CMD_TRANSFER_BEGIN,
    CMD_TRANSFER_CHUNK,
    CMD_TRANSFER_END,
    STATUS_BAD_CRC,
    STATUS_BAD_SEQ,
    STATUS_NEED_AUTH,
    STATUS_OK,
    Board,
    crc16_ccitt_false,
    crc32_iso_hdlc,
    hmac_proof,
    pack_frame,
    unpack_frame,
)


GET_INFO_REQ = bytes.fromhex("FB 01 01 00 00 00 00 88 7A")
GET_INFO_RSP = bytes.fromhex(
    "FB 01 81 00 00 11 00 00 01 01 00 34 00 34 00 FF 00 00 00 00 00 32 FF 02 1C 23"
)


class CodecTests(unittest.TestCase):
    def test_crc16_matches_spec_get_info_request(self) -> None:
        self.assertEqual(crc16_ccitt_false(GET_INFO_REQ[:-2]), 0x7A88)
        self.assertEqual(crc16_ccitt_false(b"123456789"), 0x29B1)

    def test_crc32_matches_spec_check_value(self) -> None:
        self.assertEqual(crc32_iso_hdlc(b"123456789"), 0xCBF43926)

    def test_pack_get_info_matches_spec(self) -> None:
        self.assertEqual(pack_frame(CMD_GET_INFO, 0x0000, b""), GET_INFO_REQ)

    def test_unpack_get_info_request(self) -> None:
        frame = unpack_frame(GET_INFO_REQ)
        self.assertEqual(frame.cmd, CMD_GET_INFO)
        self.assertEqual(frame.seq, 0)
        self.assertEqual(frame.payload, b"")

    def test_hmac_matches_spec(self) -> None:
        secret = bytes.fromhex("0011223344556677")
        nonce = bytes.fromhex("0102030405060708")
        self.assertEqual(
            hmac_proof(secret, nonce).hex(),
            "cf768800d28cfd9184f8db97734a8490",
        )


class BoardTests(unittest.TestCase):
    def setUp(self) -> None:
        self.secret = bytes.fromhex("0011223344556677")
        self.board = Board(secret=self.secret, width=16, height=16, encrypted=True)
        self.seq = 0

    def send(self, cmd: int, payload: bytes = b"") -> bytes:
        raw = pack_frame(cmd, self.seq, payload)
        reply = self.board.handle(raw)
        self.seq = (self.seq + 1) & 0xFFFF
        return reply

    def auth(self) -> None:
        challenge = unpack_frame(self.send(CMD_AUTH_CHALLENGE))
        self.assertEqual(challenge.payload[0], STATUS_OK)
        nonce = challenge.payload[1:]
        proof = hmac_proof(self.secret, nonce)
        reply = unpack_frame(self.send(CMD_AUTH_PROOF, proof))
        self.assertEqual(reply.payload, bytes([STATUS_OK]))

    def test_get_info_before_auth(self) -> None:
        reply = unpack_frame(self.send(CMD_GET_INFO))
        self.assertEqual(reply.cmd, CMD_GET_INFO + 0x80)
        self.assertEqual(reply.payload[0], STATUS_OK)
        self.assertEqual(reply.payload[4] | (reply.payload[5] << 8), 16)
        self.assertEqual(reply.payload[6] | (reply.payload[7] << 8), 16)

    def test_clear_before_auth_rejected(self) -> None:
        reply = unpack_frame(self.send(CMD_CLEAR))
        self.assertEqual(reply.payload, bytes([STATUS_NEED_AUTH]))

    def test_auth_then_transfer_and_progress(self) -> None:
        self.send(CMD_GET_INFO)
        self.auth()
        palette = bytes([1, 1, 1, 255, 0, 0])
        self.assertEqual(unpack_frame(self.send(CMD_SET_PALETTE, palette)).payload, bytes([STATUS_OK]))
        begin = (2).to_bytes(2, "little") + (2).to_bytes(2, "little") + (0).to_bytes(2, "little") + (0).to_bytes(2, "little")
        self.assertEqual(unpack_frame(self.send(CMD_TRANSFER_BEGIN, begin)).payload, bytes([STATUS_OK]))
        cells = bytes([1, 0, 0, 1])
        chunk = (0).to_bytes(4, "little") + cells
        self.assertEqual(unpack_frame(self.send(CMD_TRANSFER_CHUNK, chunk)).payload, bytes([STATUS_OK]))
        crc = crc32_iso_hdlc(cells).to_bytes(4, "little")
        self.assertEqual(unpack_frame(self.send(CMD_TRANSFER_END, crc)).payload, bytes([STATUS_OK]))
        progress = unpack_frame(self.send(CMD_GET_PROGRESS))
        self.assertEqual(progress.payload[0], STATUS_OK)
        self.assertEqual(progress.payload[11] | (progress.payload[12] << 8), 2)
        self.assertEqual(progress.payload[13] | (progress.payload[14] << 8), 2)
        self.assertEqual(self.board.cells[0:2], bytes([1, 0]))
        self.assertEqual(self.board.cells[16:18], bytes([0, 1]))

    def test_duplicate_packet_replays_reply(self) -> None:
        raw = pack_frame(CMD_GET_INFO, 0, b"")
        first = self.board.handle(raw)
        second = self.board.handle(raw)
        self.assertEqual(first, second)

    def test_out_of_order_seq_rejected(self) -> None:
        self.board.handle(pack_frame(CMD_GET_INFO, 0, b""))
        reply = unpack_frame(self.board.handle(pack_frame(CMD_HEARTBEAT, 2, b"")))
        self.assertEqual(reply.payload, bytes([STATUS_BAD_SEQ]))

    def test_bad_crc_does_not_consume_seq(self) -> None:
        bad = bytearray(pack_frame(CMD_GET_INFO, 0, b""))
        bad[-1] ^= 0xFF
        reply = unpack_frame(self.board.handle(bytes(bad)))
        self.assertEqual(reply.payload, bytes([STATUS_BAD_CRC]))
        ok = unpack_frame(self.board.handle(pack_frame(CMD_GET_INFO, 0, b"")))
        self.assertEqual(ok.payload[0], STATUS_OK)

    def test_brightness_after_auth(self) -> None:
        self.auth()
        reply = unpack_frame(self.send(CMD_SET_BRIGHTNESS, bytes([80])))
        self.assertEqual(reply.payload, bytes([STATUS_OK]))
        self.assertEqual(self.board.brightness, 80)

    def test_unsupported_storage_returns_0a(self) -> None:
        self.auth()
        reply = unpack_frame(self.send(0x20))
        self.assertEqual(reply.payload, bytes([0x0A]))


if __name__ == "__main__":
    unittest.main()
