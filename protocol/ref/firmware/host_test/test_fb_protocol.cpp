#include "fb_protocol.h"

#include <stdio.h>
#include <string.h>

static int g_fails = 0;

static void expect(bool cond, const char *msg) {
  if (!cond) {
    fprintf(stderr, "FAIL: %s\n", msg);
    g_fails++;
  }
}

static void test_crc_and_hmac(void) {
  const uint8_t ascii[] = {'1', '2', '3', '4', '5', '6', '7', '8', '9'};
  expect(fb_crc16(ascii, 9) == 0x29B1, "crc16 123456789");
  expect(fb_crc32(ascii, 9) == 0xCBF43926u, "crc32 123456789");

  uint8_t req[16];
  size_t n = fb_pack(0x01, 0, nullptr, 0, req, sizeof(req));
  const uint8_t expect_req[] = {0xFB, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x88, 0x7A};
  expect(n == 9 && memcmp(req, expect_req, 9) == 0, "pack get_info");

  const uint8_t secret[] = {0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77};
  const uint8_t nonce[] = {0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08};
  uint8_t proof[16];
  fb_hmac_proof(secret, sizeof(secret), nonce, proof);
  const uint8_t expect_proof[] = {0xcf, 0x76, 0x88, 0x00, 0xd2, 0x8c, 0xfd, 0x91,
                                  0x84, 0xf8, 0xdb, 0x97, 0x73, 0x4a, 0x84, 0x90};
  expect(memcmp(proof, expect_proof, 16) == 0, "hmac vector");
}

static size_t send(FbBoard *board, uint8_t cmd, uint16_t seq, const uint8_t *payload, uint16_t plen, uint8_t *out) {
  uint8_t req[128];
  size_t n = fb_pack(cmd, seq, payload, plen, req, sizeof(req));
  return fb_board_handle(board, req, n, 64, out, 128);
}

static void test_board_flow(void) {
  const uint8_t secret[] = {0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77};
  FbBoard board;
  fb_board_init(&board, secret, sizeof(secret));
  board.encrypted = true;

  uint8_t rsp[128];
  size_t n = send(&board, 0x01, 0, nullptr, 0, rsp);
  expect(n == 26 && rsp[2] == 0x81 && rsp[7] == 0x00, "get_info before auth");
  expect(rsp[11] == 16 && rsp[13] == 16, "board size 16x16");

  n = send(&board, 0x02, 1, nullptr, 0, rsp);
  expect(n > 0 && rsp[7] == 0x13, "clear before auth");

  n = send(&board, 0x40, 2, nullptr, 0, rsp);
  expect(n == 18 && rsp[7] == 0x00, "challenge");
  uint8_t proof[16];
  fb_hmac_proof(secret, sizeof(secret), rsp + 8, proof);
  n = send(&board, 0x41, 3, proof, 16, rsp);
  expect(n > 0 && rsp[7] == 0x00, "auth ok");

  const uint8_t palette[] = {1, 1, 1, 255, 0, 0};
  n = send(&board, 0x03, 4, palette, sizeof(palette), rsp);
  expect(rsp[7] == 0x00, "palette");

  const uint8_t begin[] = {2, 0, 2, 0, 0, 0, 0, 0};
  n = send(&board, 0x04, 5, begin, sizeof(begin), rsp);
  expect(rsp[7] == 0x00, "begin");

  const uint8_t chunk[] = {0, 0, 0, 0, 1, 0, 0, 1};
  n = send(&board, 0x05, 6, chunk, sizeof(chunk), rsp);
  expect(rsp[7] == 0x00, "chunk");

  uint8_t cells[] = {1, 0, 0, 1};
  uint32_t crc = fb_crc32(cells, 4);
  uint8_t end[4] = {(uint8_t)crc, (uint8_t)(crc >> 8), (uint8_t)(crc >> 16), (uint8_t)(crc >> 24)};
  n = send(&board, 0x06, 7, end, 4, rsp);
  expect(rsp[7] == 0x00, "end");
  expect(board.cells[0] == 1 && board.cells[1] == 0 && board.cells[16] == 0 && board.cells[17] == 1, "placed cells");

  n = send(&board, 0x20, 8, nullptr, 0, rsp);
  expect(rsp[7] == 0x0A, "storage unsupported");
}

int main(void) {
  test_crc_and_hmac();
  test_board_flow();
  if (g_fails) {
    fprintf(stderr, "%d checks failed\n", g_fails);
    return 1;
  }
  printf("firmware host tests ok\n");
  return 0;
}
