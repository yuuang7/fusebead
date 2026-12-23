#pragma once

#include <stddef.h>
#include <stdint.h>

static const uint8_t FB_MAGIC = 0xFB;
static const uint8_t FB_VERSION = 0x01;
static const uint16_t FB_WIDTH = 16;
static const uint16_t FB_HEIGHT = 16;
static const uint16_t FB_MAX_FRAME = 512;

uint16_t fb_crc16(const uint8_t *data, size_t len);
uint32_t fb_crc32(const uint8_t *data, size_t len);
void fb_hmac_proof(const uint8_t *secret, size_t secret_len, const uint8_t nonce[8], uint8_t out[16]);
size_t fb_pack(uint8_t cmd, uint16_t seq, const uint8_t *payload, uint16_t payload_len, uint8_t *out, size_t out_cap);

struct FbBoard {
  uint8_t secret[16];
  uint8_t secret_len;
  bool encrypted;
  bool authed;
  bool locked;
  uint8_t auth_failures;
  bool has_nonce;
  uint8_t nonce[8];
  bool has_last;
  uint16_t last_seq;
  uint8_t last_req[FB_MAX_FRAME];
  uint16_t last_req_len;
  uint8_t last_rsp[FB_MAX_FRAME];
  uint16_t last_rsp_len;
  uint8_t brightness;
  uint8_t mode;
  uint8_t color;
  uint8_t rotation;
  uint8_t mirror;
  uint8_t light;
  bool palette_ready;
  uint8_t palette_total;
  uint8_t palette_count;
  uint8_t palette[255 * 3];
  bool transferring;
  uint16_t xfer_w, xfer_h, xfer_x, xfer_y, xfer_got;
  uint8_t xfer_buf[FB_WIDTH * FB_HEIGHT];
  bool has_image;
  uint16_t place_x, place_y, image_w, image_h;
  uint8_t cells[FB_WIDTH * FB_HEIGHT];
  uint32_t now_ms;
  uint32_t window_start_ms;
  uint8_t window_count;
};

void fb_board_init(FbBoard *board, const uint8_t *secret, uint8_t secret_len);
void fb_board_reset_session(FbBoard *board);
void fb_board_set_time(FbBoard *board, uint32_t now_ms);
size_t fb_board_handle(FbBoard *board, const uint8_t *raw, size_t len, uint16_t mtu, uint8_t *out, size_t out_cap);
