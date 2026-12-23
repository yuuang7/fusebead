#include "fb_protocol.h"

#include <string.h>

#if defined(ESP32)
#include "esp_system.h"
#else
#include <stdlib.h>
#endif

static const uint8_t STATUS_OK = 0x00;
static const uint8_t STATUS_BAD_VERSION = 0x01;
static const uint8_t STATUS_UNKNOWN_CMD = 0x02;
static const uint8_t STATUS_BAD_LENGTH = 0x03;
static const uint8_t STATUS_BAD_CRC = 0x04;
static const uint8_t STATUS_OUT_OF_RANGE = 0x05;
static const uint8_t STATUS_BAD_STATE = 0x06;
static const uint8_t STATUS_BAD_PALETTE = 0x07;
static const uint8_t STATUS_BAD_IMAGE = 0x08;
static const uint8_t STATUS_BAD_OFFSET = 0x09;
static const uint8_t STATUS_UNSUPPORTED = 0x0A;
static const uint8_t STATUS_UNAUTHORIZED = 0x0C;
static const uint8_t STATUS_BAD_PARAM = 0x0D;
static const uint8_t STATUS_RATE_LIMIT = 0x0F;
static const uint8_t STATUS_DUP_MISMATCH = 0x10;
static const uint8_t STATUS_BAD_SEQ = 0x11;
static const uint8_t STATUS_NOT_ENCRYPTED = 0x12;
static const uint8_t STATUS_NEED_AUTH = 0x13;
static const uint8_t STATUS_AUTH_LOCKED = 0x14;

static uint32_t rotr(uint32_t x, uint32_t n) { return (x >> n) | (x << (32 - n)); }

static void sha256(const uint8_t *data, size_t len, uint8_t out[32]) {
  static const uint32_t K[64] = {
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
  uint32_t h[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
  uint8_t block[64];
  size_t offset = 0;
  uint64_t bit_len = (uint64_t)len * 8u;
  while (offset + 64 <= len) {
    memcpy(block, data + offset, 64);
    uint32_t w[64];
    for (int i = 0; i < 16; ++i) {
      w[i] = ((uint32_t)block[i * 4] << 24) | ((uint32_t)block[i * 4 + 1] << 16) | ((uint32_t)block[i * 4 + 2] << 8) | block[i * 4 + 3];
    }
    for (int i = 16; i < 64; ++i) {
      uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
      uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (int i = 0; i < 64; ++i) {
      uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      uint32_t ch = (e & f) ^ ((~e) & g);
      uint32_t t1 = hh + S1 + ch + K[i] + w[i];
      uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
      uint32_t t2 = S0 + maj;
      hh = g;
      g = f;
      f = e;
      e = d + t1;
      d = c;
      c = b;
      b = a;
      a = t1 + t2;
    }
    h[0] += a;
    h[1] += b;
    h[2] += c;
    h[3] += d;
    h[4] += e;
    h[5] += f;
    h[6] += g;
    h[7] += hh;
    offset += 64;
  }
  size_t rem = len - offset;
  memset(block, 0, 64);
  memcpy(block, data + offset, rem);
  block[rem] = 0x80;
  if (rem >= 56) {
    uint32_t w[64];
    for (int i = 0; i < 16; ++i) {
      w[i] = ((uint32_t)block[i * 4] << 24) | ((uint32_t)block[i * 4 + 1] << 16) | ((uint32_t)block[i * 4 + 2] << 8) | block[i * 4 + 3];
    }
    for (int i = 16; i < 64; ++i) {
      uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
      uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (int i = 0; i < 64; ++i) {
      uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      uint32_t ch = (e & f) ^ ((~e) & g);
      uint32_t t1 = hh + S1 + ch + K[i] + w[i];
      uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
      uint32_t t2 = S0 + maj;
      hh = g;
      g = f;
      f = e;
      e = d + t1;
      d = c;
      c = b;
      b = a;
      a = t1 + t2;
    }
    h[0] += a;
    h[1] += b;
    h[2] += c;
    h[3] += d;
    h[4] += e;
    h[5] += f;
    h[6] += g;
    h[7] += hh;
    memset(block, 0, 64);
  }
  block[63] = (uint8_t)bit_len;
  block[62] = (uint8_t)(bit_len >> 8);
  block[61] = (uint8_t)(bit_len >> 16);
  block[60] = (uint8_t)(bit_len >> 24);
  block[59] = (uint8_t)(bit_len >> 32);
  block[58] = (uint8_t)(bit_len >> 40);
  block[57] = (uint8_t)(bit_len >> 48);
  block[56] = (uint8_t)(bit_len >> 56);
  uint32_t w[64];
  for (int i = 0; i < 16; ++i) {
    w[i] = ((uint32_t)block[i * 4] << 24) | ((uint32_t)block[i * 4 + 1] << 16) | ((uint32_t)block[i * 4 + 2] << 8) | block[i * 4 + 3];
  }
  for (int i = 16; i < 64; ++i) {
    uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
    uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
    w[i] = w[i - 16] + s0 + w[i - 7] + s1;
  }
  uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
  for (int i = 0; i < 64; ++i) {
    uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    uint32_t ch = (e & f) ^ ((~e) & g);
    uint32_t t1 = hh + S1 + ch + K[i] + w[i];
    uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
    uint32_t t2 = S0 + maj;
    hh = g;
    g = f;
    f = e;
    e = d + t1;
    d = c;
    c = b;
    b = a;
    a = t1 + t2;
  }
  h[0] += a;
  h[1] += b;
  h[2] += c;
  h[3] += d;
  h[4] += e;
  h[5] += f;
  h[6] += g;
  h[7] += hh;
  for (int i = 0; i < 8; ++i) {
    out[i * 4] = (uint8_t)(h[i] >> 24);
    out[i * 4 + 1] = (uint8_t)(h[i] >> 16);
    out[i * 4 + 2] = (uint8_t)(h[i] >> 8);
    out[i * 4 + 3] = (uint8_t)h[i];
  }
}

uint16_t fb_crc16(const uint8_t *data, size_t len) {
  uint16_t crc = 0xFFFF;
  for (size_t i = 0; i < len; ++i) {
    crc ^= (uint16_t)data[i] << 8;
    for (int b = 0; b < 8; ++b) {
      crc = (crc & 0x8000) ? (uint16_t)((crc << 1) ^ 0x1021) : (uint16_t)(crc << 1);
    }
  }
  return crc;
}

uint32_t fb_crc32(const uint8_t *data, size_t len) {
  uint32_t crc = 0xFFFFFFFFu;
  for (size_t i = 0; i < len; ++i) {
    crc ^= data[i];
    for (int b = 0; b < 8; ++b) {
      crc = (crc & 1u) ? (crc >> 1) ^ 0xEDB88320u : (crc >> 1);
    }
  }
  return crc ^ 0xFFFFFFFFu;
}

void fb_hmac_proof(const uint8_t *secret, size_t secret_len, const uint8_t nonce[8], uint8_t out[16]) {
  uint8_t key[64];
  memset(key, 0, sizeof(key));
  if (secret_len > 64) {
    sha256(secret, secret_len, key);
  } else {
    memcpy(key, secret, secret_len);
  }
  uint8_t ipad[64], opad[64];
  for (int i = 0; i < 64; ++i) {
    ipad[i] = (uint8_t)(key[i] ^ 0x36);
    opad[i] = (uint8_t)(key[i] ^ 0x5c);
  }
  uint8_t inner_msg[75];
  memcpy(inner_msg, ipad, 64);
  memcpy(inner_msg + 64, nonce, 8);
  inner_msg[72] = 'F';
  inner_msg[73] = 'B';
  inner_msg[74] = '1';
  uint8_t inner[32];
  sha256(inner_msg, sizeof(inner_msg), inner);
  uint8_t outer_msg[96];
  memcpy(outer_msg, opad, 64);
  memcpy(outer_msg + 64, inner, 32);
  uint8_t full[32];
  sha256(outer_msg, sizeof(outer_msg), full);
  memcpy(out, full, 16);
}

size_t fb_pack(uint8_t cmd, uint16_t seq, const uint8_t *payload, uint16_t payload_len, uint8_t *out, size_t out_cap) {
  size_t total = 9u + payload_len;
  if (out_cap < total) {
    return 0;
  }
  out[0] = FB_MAGIC;
  out[1] = FB_VERSION;
  out[2] = cmd;
  out[3] = (uint8_t)(seq & 0xFF);
  out[4] = (uint8_t)(seq >> 8);
  out[5] = (uint8_t)(payload_len & 0xFF);
  out[6] = (uint8_t)(payload_len >> 8);
  if (payload_len && payload) {
    memcpy(out + 7, payload, payload_len);
  }
  uint16_t crc = fb_crc16(out, 7u + payload_len);
  out[7 + payload_len] = (uint8_t)(crc & 0xFF);
  out[8 + payload_len] = (uint8_t)(crc >> 8);
  return total;
}

static size_t reply_status(uint8_t cmd, uint16_t seq, uint8_t status, uint8_t *out, size_t out_cap) {
  return fb_pack((uint8_t)(cmd + 0x80), seq, &status, 1, out, out_cap);
}

static void fill_random(uint8_t *out, size_t len) {
#if defined(ESP32)
  esp_fill_random(out, len);
#else
  for (size_t i = 0; i < len; ++i) {
    out[i] = (uint8_t)rand();
  }
#endif
}

static bool pre_auth(uint8_t cmd) {
  return cmd == 0x01 || cmd == 0x0B || cmd == 0x40 || cmd == 0x41;
}

static bool extension_cmd(uint8_t cmd) {
  return (cmd >= 0x20 && cmd <= 0x23) || cmd == 0x30 || (cmd >= 0x70 && cmd <= 0x73);
}

void fb_board_set_time(FbBoard *board, uint32_t now_ms) { board->now_ms = now_ms; }

void fb_board_reset_session(FbBoard *board) {
  board->authed = false;
  board->locked = false;
  board->auth_failures = 0;
  board->has_nonce = false;
  board->has_last = false;
  board->palette_ready = false;
  board->palette_total = 0;
  board->palette_count = 0;
  board->transferring = false;
  board->window_start_ms = board->now_ms;
  board->window_count = 0;
}

void fb_board_init(FbBoard *board, const uint8_t *secret, uint8_t secret_len) {
  memset(board, 0, sizeof(*board));
  memcpy(board->secret, secret, secret_len);
  board->secret_len = secret_len;
  board->encrypted = false;
  board->brightness = 50;
  board->mode = 2;
  fb_board_reset_session(board);
}

static size_t handle_command(FbBoard *board, uint8_t cmd, uint16_t seq, const uint8_t *payload, uint16_t plen, uint8_t *out, size_t out_cap) {
  if (extension_cmd(cmd)) {
    return reply_status(cmd, seq, STATUS_UNSUPPORTED, out, out_cap);
  }
  if (cmd == 0x01) {
    if (plen != 0) {
      return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
    }
    uint8_t body[17] = {
        STATUS_OK, FB_VERSION, 1, 0,
        (uint8_t)(FB_WIDTH & 0xFF), (uint8_t)(FB_WIDTH >> 8),
        (uint8_t)(FB_HEIGHT & 0xFF), (uint8_t)(FB_HEIGHT >> 8),
        255, 0, 0, 0, 0, 0, board->brightness, 255, 2};
    return fb_pack(0x81, seq, body, sizeof(body), out, out_cap);
  }
  if (cmd == 0x02) {
    if (plen != 0) {
      return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
    }
    memset(board->cells, 0, sizeof(board->cells));
    board->has_image = false;
    board->mode = 2;
    board->image_w = board->image_h = 0;
    board->transferring = false;
    return reply_status(cmd, seq, STATUS_OK, out, out_cap);
  }
  if (cmd == 0x03) {
    if (board->transferring) {
      return reply_status(cmd, seq, STATUS_BAD_STATE, out, out_cap);
    }
    if (plen < 3) {
      return reply_status(cmd, seq, STATUS_BAD_PALETTE, out, out_cap);
    }
    uint8_t total = payload[0], start = payload[1], count = payload[2];
    if (total < 1 || count < 1 || start < 1 || (uint16_t)start + count - 1 > total || plen != 3u + count * 3u) {
      return reply_status(cmd, seq, STATUS_BAD_PALETTE, out, out_cap);
    }
    if (start == 1) {
      board->palette_total = total;
      board->palette_count = 0;
      board->palette_ready = false;
    } else if (board->palette_count == 0 || total != board->palette_total || start != board->palette_count + 1) {
      return reply_status(cmd, seq, STATUS_BAD_PALETTE, out, out_cap);
    }
    memcpy(board->palette + board->palette_count * 3, payload + 3, count * 3);
    board->palette_count = (uint8_t)(board->palette_count + count);
    board->palette_ready = board->palette_count == board->palette_total;
    return reply_status(cmd, seq, STATUS_OK, out, out_cap);
  }
  if (cmd == 0x04) {
    if (!board->palette_ready) {
      return reply_status(cmd, seq, STATUS_BAD_STATE, out, out_cap);
    }
    if (plen != 8) {
      return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
    }
    uint16_t w = payload[0] | (payload[1] << 8);
    uint16_t h = payload[2] | (payload[3] << 8);
    uint16_t x = payload[4] | (payload[5] << 8);
    uint16_t y = payload[6] | (payload[7] << 8);
    if (w == 0 || h == 0) {
      return reply_status(cmd, seq, STATUS_BAD_PARAM, out, out_cap);
    }
    if (x + w > FB_WIDTH || y + h > FB_HEIGHT) {
      return reply_status(cmd, seq, STATUS_OUT_OF_RANGE, out, out_cap);
    }
    board->transferring = true;
    board->xfer_w = w;
    board->xfer_h = h;
    board->xfer_x = x;
    board->xfer_y = y;
    board->xfer_got = 0;
    memset(board->xfer_buf, 0, sizeof(board->xfer_buf));
    return reply_status(cmd, seq, STATUS_OK, out, out_cap);
  }
  if (cmd == 0x05) {
    if (!board->transferring) {
      return reply_status(cmd, seq, STATUS_BAD_STATE, out, out_cap);
    }
    if (plen < 5) {
      return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
    }
    uint32_t offset = (uint32_t)payload[0] | ((uint32_t)payload[1] << 8) | ((uint32_t)payload[2] << 16) | ((uint32_t)payload[3] << 24);
    uint16_t n = (uint16_t)(plen - 4);
    if (offset != board->xfer_got || offset + n > (uint32_t)board->xfer_w * board->xfer_h) {
      return reply_status(cmd, seq, STATUS_BAD_OFFSET, out, out_cap);
    }
    memcpy(board->xfer_buf + offset, payload + 4, n);
    board->xfer_got = (uint16_t)(board->xfer_got + n);
    return reply_status(cmd, seq, STATUS_OK, out, out_cap);
  }
  if (cmd == 0x06) {
    if (!board->transferring) {
      return reply_status(cmd, seq, STATUS_BAD_STATE, out, out_cap);
    }
    if (plen != 4) {
      return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
    }
    uint16_t cells = (uint16_t)(board->xfer_w * board->xfer_h);
    if (board->xfer_got != cells) {
      return reply_status(cmd, seq, STATUS_BAD_IMAGE, out, out_cap);
    }
    for (uint16_t i = 0; i < cells; ++i) {
      if (board->xfer_buf[i] > board->palette_total) {
        return reply_status(cmd, seq, STATUS_BAD_IMAGE, out, out_cap);
      }
    }
    uint32_t got = (uint32_t)payload[0] | ((uint32_t)payload[1] << 8) | ((uint32_t)payload[2] << 16) | ((uint32_t)payload[3] << 24);
    if (fb_crc32(board->xfer_buf, cells) != got) {
      return reply_status(cmd, seq, STATUS_BAD_IMAGE, out, out_cap);
    }
    memset(board->cells, 0, sizeof(board->cells));
    for (uint16_t row = 0; row < board->xfer_h; ++row) {
      memcpy(board->cells + (board->xfer_y + row) * FB_WIDTH + board->xfer_x, board->xfer_buf + row * board->xfer_w, board->xfer_w);
    }
    board->has_image = true;
    board->mode = 0;
    board->place_x = board->xfer_x;
    board->place_y = board->xfer_y;
    board->image_w = board->xfer_w;
    board->image_h = board->xfer_h;
    board->transferring = false;
    return reply_status(cmd, seq, STATUS_OK, out, out_cap);
  }
  if (cmd == 0x07) {
    if (plen != 2) {
      return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
    }
    uint8_t mode = payload[0], color = payload[1];
    if (mode > 2) {
      return reply_status(cmd, seq, STATUS_BAD_PARAM, out, out_cap);
    }
    if (mode == 0 || mode == 2) {
      if (color != 0) {
        return reply_status(cmd, seq, STATUS_BAD_PARAM, out, out_cap);
      }
    } else if (!board->has_image || color < 1 || color > board->palette_total) {
      return reply_status(cmd, seq, STATUS_BAD_PARAM, out, out_cap);
    }
    board->mode = mode;
    board->color = color;
    return reply_status(cmd, seq, STATUS_OK, out, out_cap);
  }
  if (cmd == 0x08) {
    if (plen != 1) {
      return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
    }
    if (payload[0] > 100) {
      return reply_status(cmd, seq, STATUS_BAD_PARAM, out, out_cap);
    }
    board->brightness = payload[0];
    return reply_status(cmd, seq, STATUS_OK, out, out_cap);
  }
  if (cmd == 0x09) {
    if (plen != 2) {
      return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
    }
    if (payload[0] > 3 || payload[1] > 3) {
      return reply_status(cmd, seq, STATUS_BAD_PARAM, out, out_cap);
    }
    board->rotation = payload[0];
    board->mirror = payload[1];
    return reply_status(cmd, seq, STATUS_OK, out, out_cap);
  }
  if (cmd == 0x0A) {
    if (plen != 1) {
      return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
    }
    if (payload[0] > 2) {
      return reply_status(cmd, seq, STATUS_BAD_PARAM, out, out_cap);
    }
    board->light = payload[0];
    return reply_status(cmd, seq, STATUS_OK, out, out_cap);
  }
  if (cmd == 0x0B) {
    if (plen != 0) {
      return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
    }
    return reply_status(cmd, seq, STATUS_OK, out, out_cap);
  }
  if (cmd == 0x24) {
    if (plen != 0) {
      return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
    }
    uint8_t body[15] = {
        STATUS_OK, 255, board->mode, board->color, board->rotation, board->mirror, board->light,
        (uint8_t)(board->place_x & 0xFF), (uint8_t)(board->place_x >> 8),
        (uint8_t)(board->place_y & 0xFF), (uint8_t)(board->place_y >> 8),
        (uint8_t)(board->image_w & 0xFF), (uint8_t)(board->image_w >> 8),
        (uint8_t)(board->image_h & 0xFF), (uint8_t)(board->image_h >> 8)};
    return fb_pack(0xA4, seq, body, sizeof(body), out, out_cap);
  }
  if (cmd == 0x40) {
    if (plen != 0) {
      return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
    }
    if (board->authed) {
      return reply_status(cmd, seq, STATUS_BAD_STATE, out, out_cap);
    }
    fill_random(board->nonce, 8);
    board->has_nonce = true;
    uint8_t body[9];
    body[0] = STATUS_OK;
    memcpy(body + 1, board->nonce, 8);
    return fb_pack(0xC0, seq, body, sizeof(body), out, out_cap);
  }
  if (cmd == 0x41) {
    if (board->authed || !board->has_nonce) {
      return reply_status(cmd, seq, STATUS_BAD_STATE, out, out_cap);
    }
    if (plen != 16) {
      board->has_nonce = false;
      return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
    }
    uint8_t expect[16];
    fb_hmac_proof(board->secret, board->secret_len, board->nonce, expect);
    board->has_nonce = false;
    uint8_t diff = 0;
    for (int i = 0; i < 16; ++i) {
      diff |= (uint8_t)(expect[i] ^ payload[i]);
    }
    if (diff != 0) {
      board->auth_failures++;
      if (board->auth_failures >= 5) {
        board->locked = true;
      }
      return reply_status(cmd, seq, STATUS_UNAUTHORIZED, out, out_cap);
    }
    board->authed = true;
    board->auth_failures = 0;
    return reply_status(cmd, seq, STATUS_OK, out, out_cap);
  }
  return reply_status(cmd, seq, STATUS_UNKNOWN_CMD, out, out_cap);
}

size_t fb_board_handle(FbBoard *board, const uint8_t *raw, size_t len, uint16_t mtu, uint8_t *out, size_t out_cap) {
  if (len < 9 || raw[0] != FB_MAGIC) {
    return 0;
  }
  uint16_t seq = (uint16_t)(raw[3] | (raw[4] << 8));
  uint16_t plen = (uint16_t)(raw[5] | (raw[6] << 8));
  uint8_t cmd = raw[2];
  if (len != 9u + plen || (mtu >= 3 && len > (size_t)(mtu - 3))) {
    return reply_status(cmd, seq, STATUS_BAD_LENGTH, out, out_cap);
  }
  uint16_t got = (uint16_t)(raw[len - 2] | (raw[len - 1] << 8));
  if (fb_crc16(raw, len - 2) != got) {
    return reply_status(cmd, seq, STATUS_BAD_CRC, out, out_cap);
  }
  if (raw[1] != FB_VERSION) {
    size_t n = reply_status(cmd, seq, STATUS_BAD_VERSION, out, out_cap);
    board->has_last = true;
    board->last_seq = seq;
    memcpy(board->last_req, raw, len);
    board->last_req_len = (uint16_t)len;
    memcpy(board->last_rsp, out, n);
    board->last_rsp_len = (uint16_t)n;
    return n;
  }
  if (!board->encrypted) {
    return reply_status(cmd, seq, STATUS_NOT_ENCRYPTED, out, out_cap);
  }
  if (board->now_ms - board->window_start_ms >= 1000) {
    board->window_start_ms = board->now_ms;
    board->window_count = 0;
  }
  if (board->window_count >= 40) {
    return reply_status(cmd, seq, STATUS_RATE_LIMIT, out, out_cap);
  }
  board->window_count++;
  if (mtu < 64 && cmd != 0x01) {
    return reply_status(cmd, seq, STATUS_BAD_PARAM, out, out_cap);
  }
  if (!board->has_last) {
    if (seq != 0) {
      return reply_status(cmd, seq, STATUS_BAD_SEQ, out, out_cap);
    }
  } else if (seq == board->last_seq) {
    if (len == board->last_req_len && memcmp(raw, board->last_req, len) == 0) {
      memcpy(out, board->last_rsp, board->last_rsp_len);
      return board->last_rsp_len;
    }
    return reply_status(cmd, seq, STATUS_DUP_MISMATCH, out, out_cap);
  } else if (board->last_seq == 0xFFFF || seq != (uint16_t)(board->last_seq + 1)) {
    return reply_status(cmd, seq, STATUS_BAD_SEQ, out, out_cap);
  }
  size_t n;
  if (board->locked) {
    n = reply_status(cmd, seq, STATUS_AUTH_LOCKED, out, out_cap);
  } else if (!pre_auth(cmd) && !board->authed) {
    n = reply_status(cmd, seq, STATUS_NEED_AUTH, out, out_cap);
  } else {
    n = handle_command(board, cmd, seq, raw + 7, plen, out, out_cap);
  }
  if (len > FB_MAX_FRAME || n > FB_MAX_FRAME) {
    return 0;
  }
  board->has_last = true;
  board->last_seq = seq;
  memcpy(board->last_req, raw, len);
  board->last_req_len = (uint16_t)len;
  memcpy(board->last_rsp, out, n);
  board->last_rsp_len = (uint16_t)n;
  return n;
}
