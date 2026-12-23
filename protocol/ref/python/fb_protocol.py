"""Fuse-bead BLE protocol codec and a software board for reference tests."""

from __future__ import annotations

import hashlib
import hmac
import os
from dataclasses import dataclass

MAGIC = 0xFB
VERSION = 0x01
HEADER_LEN = 7
MIN_FRAME_LEN = 9

CMD_GET_INFO = 0x01
CMD_CLEAR = 0x02
CMD_SET_PALETTE = 0x03
CMD_TRANSFER_BEGIN = 0x04
CMD_TRANSFER_CHUNK = 0x05
CMD_TRANSFER_END = 0x06
CMD_SET_MODE = 0x07
CMD_SET_BRIGHTNESS = 0x08
CMD_SET_ORIENTATION = 0x09
CMD_SET_LIGHT = 0x0A
CMD_HEARTBEAT = 0x0B
CMD_GET_PROGRESS = 0x24
CMD_AUTH_CHALLENGE = 0x40
CMD_AUTH_PROOF = 0x41

STATUS_OK = 0x00
STATUS_BAD_VERSION = 0x01
STATUS_UNKNOWN_CMD = 0x02
STATUS_BAD_LENGTH = 0x03
STATUS_BAD_CRC = 0x04
STATUS_OUT_OF_RANGE = 0x05
STATUS_BAD_STATE = 0x06
STATUS_BAD_PALETTE = 0x07
STATUS_BAD_IMAGE = 0x08
STATUS_BAD_OFFSET = 0x09
STATUS_UNSUPPORTED = 0x0A
STATUS_BAD_PARAM = 0x0D
STATUS_RATE_LIMIT = 0x0F
STATUS_DUP_MISMATCH = 0x10
STATUS_BAD_SEQ = 0x11
STATUS_NOT_ENCRYPTED = 0x12
STATUS_NEED_AUTH = 0x13
STATUS_AUTH_LOCKED = 0x14
STATUS_UNAUTHORIZED = 0x0C

PRE_AUTH_CMDS = {CMD_GET_INFO, CMD_HEARTBEAT, CMD_AUTH_CHALLENGE, CMD_AUTH_PROOF}


def crc16_ccitt_false(data: bytes) -> int:
    crc = 0xFFFF
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            if crc & 0x8000:
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF
            else:
                crc = (crc << 1) & 0xFFFF
    return crc


def crc32_iso_hdlc(data: bytes) -> int:
    crc = 0xFFFFFFFF
    for byte in data:
        crc ^= byte
        for _ in range(8):
            if crc & 1:
                crc = (crc >> 1) ^ 0xEDB88320
            else:
                crc >>= 1
    return crc ^ 0xFFFFFFFF


def hmac_proof(secret: bytes, nonce: bytes) -> bytes:
    return hmac.new(secret, nonce + b"FB1", hashlib.sha256).digest()[:16]


def pack_frame(cmd: int, seq: int, payload: bytes) -> bytes:
    body = bytes(
        [
            MAGIC,
            VERSION,
            cmd & 0xFF,
            seq & 0xFF,
            (seq >> 8) & 0xFF,
            len(payload) & 0xFF,
            (len(payload) >> 8) & 0xFF,
        ]
    ) + payload
    crc = crc16_ccitt_false(body)
    return body + bytes([crc & 0xFF, (crc >> 8) & 0xFF])


@dataclass
class Frame:
    cmd: int
    seq: int
    payload: bytes
    raw: bytes


def unpack_frame(raw: bytes) -> Frame:
    if len(raw) < MIN_FRAME_LEN or raw[0] != MAGIC:
        raise ValueError("invalid frame")
    payload_len = raw[5] | (raw[6] << 8)
    if len(raw) != MIN_FRAME_LEN + payload_len:
        raise ValueError("length mismatch")
    body, crc_bytes = raw[:-2], raw[-2:]
    got = crc_bytes[0] | (crc_bytes[1] << 8)
    if crc16_ccitt_false(body) != got:
        raise ValueError("bad crc")
    seq = raw[3] | (raw[4] << 8)
    return Frame(cmd=raw[2], seq=seq, payload=raw[7:-2], raw=raw)


class Board:
    def __init__(
        self,
        secret: bytes,
        width: int = 16,
        height: int = 16,
        encrypted: bool = True,
        firmware: tuple[int, int] = (1, 0),
    ) -> None:
        if not 8 <= len(secret) <= 16:
            raise ValueError("secret must be 8 to 16 bytes")
        self.secret = secret
        self.width = width
        self.height = height
        self.encrypted = encrypted
        self.firmware = firmware
        self.brightness = 50
        self.battery = 255
        self.power = 2
        self.reset_session()
        self.clear_display()

    def reset_session(self) -> None:
        self.authed = False
        self.auth_failures = 0
        self.locked = False
        self.nonce: bytes | None = None
        self.last_seq: int | None = None
        self.last_req: bytes | None = None
        self.last_rsp: bytes | None = None
        self.palette_total = 0
        self.palette: list[tuple[int, int, int]] = []
        self.palette_ready = False
        self.transferring = False
        self.xfer_w = 0
        self.xfer_h = 0
        self.xfer_x = 0
        self.xfer_y = 0
        self.xfer_buf = bytearray()
        self.xfer_got = 0

    def clear_display(self) -> None:
        self.cells = bytes(self.width * self.height)
        self.has_image = False
        self.mode = 2
        self.color = 0
        self.rotation = 0
        self.mirror = 0
        self.light = 0
        self.place_x = 0
        self.place_y = 0
        self.image_w = 0
        self.image_h = 0
        self.image_cells = b""
        self.image_palette: list[tuple[int, int, int]] = []

    def handle(self, raw: bytes, mtu: int = 64) -> bytes | None:
        if len(raw) < MIN_FRAME_LEN or raw[0] != MAGIC:
            return None
        seq = raw[3] | (raw[4] << 8)
        payload_len = raw[5] | (raw[6] << 8)
        if len(raw) != MIN_FRAME_LEN + payload_len or len(raw) > mtu - 3:
            return self._reply(raw[2], seq, bytes([STATUS_BAD_LENGTH]))
        body, crc_bytes = raw[:-2], raw[-2:]
        got = crc_bytes[0] | (crc_bytes[1] << 8)
        if crc16_ccitt_false(body) != got:
            return self._reply(raw[2], seq, bytes([STATUS_BAD_CRC]))
        if raw[1] != VERSION:
            return self._executed(raw, self._reply(raw[2], seq, bytes([STATUS_BAD_VERSION])))
        if not self.encrypted:
            return self._reply(raw[2], seq, bytes([STATUS_NOT_ENCRYPTED]))
        seq_reply = self._check_seq(raw, seq)
        if seq_reply is not None:
            return seq_reply
        cmd = raw[2]
        payload = raw[7:-2]
        if self.locked:
            return self._executed(raw, self._reply(cmd, seq, bytes([STATUS_AUTH_LOCKED])))
        if cmd not in PRE_AUTH_CMDS and not self.authed:
            return self._executed(raw, self._reply(cmd, seq, bytes([STATUS_NEED_AUTH])))
        reply = self._dispatch(cmd, seq, payload)
        return self._executed(raw, reply)

    def _check_seq(self, raw: bytes, seq: int) -> bytes | None:
        if self.last_seq is None:
            if seq != 0:
                return self._reply(raw[2], seq, bytes([STATUS_BAD_SEQ]))
            return None
        if seq == self.last_seq:
            if raw == self.last_req:
                return self.last_rsp
            return self._reply(raw[2], seq, bytes([STATUS_DUP_MISMATCH]))
        expected = (self.last_seq + 1) & 0xFFFF
        if seq != expected:
            return self._reply(raw[2], seq, bytes([STATUS_BAD_SEQ]))
        return None

    def _executed(self, raw: bytes, reply: bytes) -> bytes:
        seq = raw[3] | (raw[4] << 8)
        self.last_seq = seq
        self.last_req = raw
        self.last_rsp = reply
        return reply

    def _reply(self, cmd: int, seq: int, payload: bytes) -> bytes:
        return pack_frame(cmd + 0x80, seq, payload)

    def _dispatch(self, cmd: int, seq: int, payload: bytes) -> bytes:
        handlers = {
            CMD_GET_INFO: self._get_info,
            CMD_CLEAR: self._clear,
            CMD_SET_PALETTE: self._set_palette,
            CMD_TRANSFER_BEGIN: self._transfer_begin,
            CMD_TRANSFER_CHUNK: self._transfer_chunk,
            CMD_TRANSFER_END: self._transfer_end,
            CMD_SET_MODE: self._set_mode,
            CMD_SET_BRIGHTNESS: self._set_brightness,
            CMD_SET_ORIENTATION: self._set_orientation,
            CMD_SET_LIGHT: self._set_light,
            CMD_HEARTBEAT: self._heartbeat,
            CMD_GET_PROGRESS: self._get_progress,
            CMD_AUTH_CHALLENGE: self._auth_challenge,
            CMD_AUTH_PROOF: self._auth_proof,
        }
        handler = handlers.get(cmd)
        if handler is None:
            if cmd in {0x20, 0x21, 0x22, 0x23, 0x30}:
                return self._reply(cmd, seq, bytes([STATUS_UNSUPPORTED]))
            return self._reply(cmd, seq, bytes([STATUS_UNKNOWN_CMD]))
        return handler(seq, payload)

    def _get_info(self, seq: int, payload: bytes) -> bytes:
        if payload:
            return self._reply(CMD_GET_INFO, seq, bytes([STATUS_BAD_LENGTH]))
        body = bytes(
            [
                STATUS_OK,
                VERSION,
                self.firmware[0],
                self.firmware[1],
                self.width & 0xFF,
                (self.width >> 8) & 0xFF,
                self.height & 0xFF,
                (self.height >> 8) & 0xFF,
                255,
                0,
                0,
                0,
                0,
                0,
                self.brightness,
                self.battery,
                self.power,
            ]
        )
        return self._reply(CMD_GET_INFO, seq, body)

    def _clear(self, seq: int, payload: bytes) -> bytes:
        if payload:
            return self._reply(CMD_CLEAR, seq, bytes([STATUS_BAD_LENGTH]))
        self.clear_display()
        self.transferring = False
        return self._reply(CMD_CLEAR, seq, bytes([STATUS_OK]))

    def _set_palette(self, seq: int, payload: bytes) -> bytes:
        if self.transferring:
            return self._reply(CMD_SET_PALETTE, seq, bytes([STATUS_BAD_STATE]))
        if len(payload) < 3:
            return self._reply(CMD_SET_PALETTE, seq, bytes([STATUS_BAD_PALETTE]))
        total, start, count = payload[0], payload[1], payload[2]
        colors = payload[3:]
        if total < 1 or count < 1 or start < 1 or start + count - 1 > total or len(colors) != count * 3:
            return self._reply(CMD_SET_PALETTE, seq, bytes([STATUS_BAD_PALETTE]))
        if start == 1:
            self.palette_total = total
            self.palette = []
            self.palette_ready = False
        elif not self.palette or total != self.palette_total or start != len(self.palette) + 1:
            return self._reply(CMD_SET_PALETTE, seq, bytes([STATUS_BAD_PALETTE]))
        for i in range(count):
            self.palette.append((colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]))
        self.palette_ready = len(self.palette) == self.palette_total
        return self._reply(CMD_SET_PALETTE, seq, bytes([STATUS_OK]))

    def _transfer_begin(self, seq: int, payload: bytes) -> bytes:
        if not self.palette_ready:
            return self._reply(CMD_TRANSFER_BEGIN, seq, bytes([STATUS_BAD_STATE]))
        if len(payload) != 8:
            return self._reply(CMD_TRANSFER_BEGIN, seq, bytes([STATUS_BAD_LENGTH]))
        w = payload[0] | (payload[1] << 8)
        h = payload[2] | (payload[3] << 8)
        x = payload[4] | (payload[5] << 8)
        y = payload[6] | (payload[7] << 8)
        if w == 0 or h == 0:
            return self._reply(CMD_TRANSFER_BEGIN, seq, bytes([STATUS_BAD_PARAM]))
        if x + w > self.width or y + h > self.height:
            return self._reply(CMD_TRANSFER_BEGIN, seq, bytes([STATUS_OUT_OF_RANGE]))
        self.transferring = True
        self.xfer_w, self.xfer_h, self.xfer_x, self.xfer_y = w, h, x, y
        self.xfer_buf = bytearray(w * h)
        self.xfer_got = 0
        return self._reply(CMD_TRANSFER_BEGIN, seq, bytes([STATUS_OK]))

    def _transfer_chunk(self, seq: int, payload: bytes) -> bytes:
        if not self.transferring:
            return self._reply(CMD_TRANSFER_CHUNK, seq, bytes([STATUS_BAD_STATE]))
        if len(payload) < 5:
            return self._reply(CMD_TRANSFER_CHUNK, seq, bytes([STATUS_BAD_LENGTH]))
        offset = int.from_bytes(payload[:4], "little")
        data = payload[4:]
        if offset != self.xfer_got or offset + len(data) > len(self.xfer_buf):
            return self._reply(CMD_TRANSFER_CHUNK, seq, bytes([STATUS_BAD_OFFSET]))
        self.xfer_buf[offset : offset + len(data)] = data
        self.xfer_got += len(data)
        return self._reply(CMD_TRANSFER_CHUNK, seq, bytes([STATUS_OK]))

    def _transfer_end(self, seq: int, payload: bytes) -> bytes:
        if not self.transferring:
            return self._reply(CMD_TRANSFER_END, seq, bytes([STATUS_BAD_STATE]))
        if len(payload) != 4:
            return self._reply(CMD_TRANSFER_END, seq, bytes([STATUS_BAD_LENGTH]))
        if self.xfer_got != len(self.xfer_buf):
            return self._reply(CMD_TRANSFER_END, seq, bytes([STATUS_BAD_IMAGE]))
        if any(cell > self.palette_total for cell in self.xfer_buf):
            return self._reply(CMD_TRANSFER_END, seq, bytes([STATUS_BAD_IMAGE]))
        got = int.from_bytes(payload, "little")
        if crc32_iso_hdlc(bytes(self.xfer_buf)) != got:
            return self._reply(CMD_TRANSFER_END, seq, bytes([STATUS_BAD_IMAGE]))
        board = bytearray(self.width * self.height)
        for row in range(self.xfer_h):
            src = row * self.xfer_w
            dst = (self.xfer_y + row) * self.width + self.xfer_x
            board[dst : dst + self.xfer_w] = self.xfer_buf[src : src + self.xfer_w]
        self.cells = bytes(board)
        self.has_image = True
        self.mode = 0
        self.color = 0
        self.place_x, self.place_y = self.xfer_x, self.xfer_y
        self.image_w, self.image_h = self.xfer_w, self.xfer_h
        self.image_cells = bytes(self.xfer_buf)
        self.image_palette = list(self.palette)
        self.transferring = False
        return self._reply(CMD_TRANSFER_END, seq, bytes([STATUS_OK]))

    def _set_mode(self, seq: int, payload: bytes) -> bytes:
        if len(payload) != 2:
            return self._reply(CMD_SET_MODE, seq, bytes([STATUS_BAD_LENGTH]))
        mode, color = payload
        if mode not in (0, 1, 2):
            return self._reply(CMD_SET_MODE, seq, bytes([STATUS_BAD_PARAM]))
        if mode in (0, 2):
            if color != 0:
                return self._reply(CMD_SET_MODE, seq, bytes([STATUS_BAD_PARAM]))
        elif not self.has_image or color < 1 or color > len(self.image_palette):
            return self._reply(CMD_SET_MODE, seq, bytes([STATUS_BAD_PARAM]))
        self.mode = mode
        self.color = color
        return self._reply(CMD_SET_MODE, seq, bytes([STATUS_OK]))

    def _set_brightness(self, seq: int, payload: bytes) -> bytes:
        if len(payload) != 1:
            return self._reply(CMD_SET_BRIGHTNESS, seq, bytes([STATUS_BAD_LENGTH]))
        if payload[0] > 100:
            return self._reply(CMD_SET_BRIGHTNESS, seq, bytes([STATUS_BAD_PARAM]))
        self.brightness = payload[0]
        return self._reply(CMD_SET_BRIGHTNESS, seq, bytes([STATUS_OK]))

    def _set_orientation(self, seq: int, payload: bytes) -> bytes:
        if len(payload) != 2:
            return self._reply(CMD_SET_ORIENTATION, seq, bytes([STATUS_BAD_LENGTH]))
        rotation, mirror = payload
        if rotation > 3 or mirror > 3:
            return self._reply(CMD_SET_ORIENTATION, seq, bytes([STATUS_BAD_PARAM]))
        if self.width != self.height and rotation in (1, 3):
            return self._reply(CMD_SET_ORIENTATION, seq, bytes([STATUS_BAD_PARAM]))
        self.rotation = rotation
        self.mirror = mirror
        return self._reply(CMD_SET_ORIENTATION, seq, bytes([STATUS_OK]))

    def _set_light(self, seq: int, payload: bytes) -> bytes:
        if len(payload) != 1 or payload[0] not in (0, 1, 2):
            return self._reply(CMD_SET_LIGHT, seq, bytes([STATUS_BAD_PARAM]))
        self.light = payload[0]
        return self._reply(CMD_SET_LIGHT, seq, bytes([STATUS_OK]))

    def _heartbeat(self, seq: int, payload: bytes) -> bytes:
        if payload:
            return self._reply(CMD_HEARTBEAT, seq, bytes([STATUS_BAD_LENGTH]))
        return self._reply(CMD_HEARTBEAT, seq, bytes([STATUS_OK]))

    def _get_progress(self, seq: int, payload: bytes) -> bytes:
        if payload:
            return self._reply(CMD_GET_PROGRESS, seq, bytes([STATUS_BAD_LENGTH]))
        body = bytes(
            [
                STATUS_OK,
                255,
                self.mode,
                self.color,
                self.rotation,
                self.mirror,
                self.light,
                self.place_x & 0xFF,
                (self.place_x >> 8) & 0xFF,
                self.place_y & 0xFF,
                (self.place_y >> 8) & 0xFF,
                self.image_w & 0xFF,
                (self.image_w >> 8) & 0xFF,
                self.image_h & 0xFF,
                (self.image_h >> 8) & 0xFF,
            ]
        )
        return self._reply(CMD_GET_PROGRESS, seq, body)

    def _auth_challenge(self, seq: int, payload: bytes) -> bytes:
        if payload:
            return self._reply(CMD_AUTH_CHALLENGE, seq, bytes([STATUS_BAD_LENGTH]))
        if self.authed:
            return self._reply(CMD_AUTH_CHALLENGE, seq, bytes([STATUS_BAD_STATE]))
        self.nonce = os.urandom(8)
        return self._reply(CMD_AUTH_CHALLENGE, seq, bytes([STATUS_OK]) + self.nonce)

    def _auth_proof(self, seq: int, payload: bytes) -> bytes:
        if self.authed:
            return self._reply(CMD_AUTH_PROOF, seq, bytes([STATUS_BAD_STATE]))
        if self.nonce is None:
            return self._reply(CMD_AUTH_PROOF, seq, bytes([STATUS_BAD_STATE]))
        if len(payload) != 16:
            self.nonce = None
            return self._reply(CMD_AUTH_PROOF, seq, bytes([STATUS_BAD_LENGTH]))
        expected = hmac_proof(self.secret, self.nonce)
        self.nonce = None
        matched = hmac.compare_digest(expected, payload)
        if not matched:
            self.auth_failures += 1
            if self.auth_failures >= 5:
                self.locked = True
            return self._reply(CMD_AUTH_PROOF, seq, bytes([STATUS_UNAUTHORIZED]))
        self.authed = True
        self.auth_failures = 0
        return self._reply(CMD_AUTH_PROOF, seq, bytes([STATUS_OK]))
