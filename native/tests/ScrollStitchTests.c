#include "cloudyi/scroll_stitch.h"

#include <stdio.h>
#include <string.h>

/* Synthetic frames only. Keep the checks active even in /DNDEBUG builds. */
#define CHECK(condition) do { \
  if (!(condition)) { \
    fprintf(stderr, "FAIL line %d: %s\n", __LINE__, #condition); \
    return 1; \
  } \
} while (0)

enum { W = 281, H = 243, STRIDE = W * 4 };
static unsigned char a[H * STRIDE], b[H * STRIDE], composite[3 * H * STRIDE];

static unsigned int mix(unsigned int n) {
  n ^= n >> 16;
  n *= 0x7feb352dU;
  n ^= n >> 15;
  n *= 0x846ca68bU;
  return n ^ (n >> 16);
}

enum { PHOTO, TEXT, BLANK_BAND, REPEAT };
static void render(unsigned char *out, int offset, int header, int footer, int mode) {
  int y, x;
  for (y = 0; y < H; ++y) {
    int sy = offset + y;
    for (x = 0; x < W; ++x) {
      unsigned int color = mix((unsigned int)(sy * W + x));
      unsigned char *p = out + (size_t)y * STRIDE + x * 4;
      if (mode == TEXT || mode == BLANK_BAND) {
        /* Synthetic 8x12 glyphs with repeated white backgrounds and padding. */
        color = (x < 28 || x > 199 || x % 8 == 0 || sy % 22 >= 12 ||
                 (color & 7) < 4) ? 0xffffff : 0x171721;
        if (mode == BLANK_BAND && sy >= 90 && sy < 190) color = 0xffffff;
      } else if (mode == REPEAT) {
        color = mix((unsigned int)((sy % 24) * W + x));
      }
      if (y < header || y >= H - footer) color = mix((unsigned int)y);
      p[0] = (unsigned char)color;
      p[1] = (unsigned char)(color >> 8);
      p[2] = (unsigned char)(color >> 16);
      p[3] = (unsigned char)offset;
    }
  }
}

static int test_photo_sequence(void) {
  const int moves[] = {1, 16, 51, 130, 40};
  const int header = 32, footer = 22;
  int length = H, total = 0, i;
  render(a, 0, header, footer, PHOTO);
  memcpy(composite, a, sizeof(a));
  for (i = 0; i < 5; ++i) {
    int distance, cut;
    total += moves[i];
    render(b, total, header, footer, PHOTO);
    CHECK(cy_scroll_match(a, b, W, H, &distance, &cut) == 1);
    CHECK(distance == moves[i]);
    CHECK(cut >= header && cut + distance < H - footer);
    memcpy(composite + (length - H + distance + cut) * STRIDE,
           b + cut * STRIDE, (H - cut) * STRIDE);
    length += distance;
    memcpy(a, b, sizeof(a));
  }
  CHECK(length == H + total);
  /* Verify every scanline: no duplicated header/footer or missing content. */
  for (i = 0; i < length; ++i) {
    const unsigned int expected = i < header ? mix((unsigned int)i) :
        i >= length - footer ? mix((unsigned int)(i - total)) : mix((unsigned int)(i * W));
    const unsigned char *p = composite + i * STRIDE;
    CHECK(p[0] == (unsigned char)expected && p[1] == (unsigned char)(expected >> 8) &&
          p[2] == (unsigned char)(expected >> 16));
  }
  return 0;
}

static int test_text_and_small_changes(void) {
  int distance, cut, i;
  render(a, 0, 0, 0, TEXT);
  render(b, 44, 0, 0, TEXT);
  for (i = 0; i < H; ++i) {
    int j;
    for (j = 0; j < W; ++j) {
      unsigned char *pixel = b + i * STRIDE + j * 4;
      pixel[0] ^= 3;
      pixel[1] ^= 1;
      if (j >= W - 14 || (i > 104 && i < 120 && j > 100 && j < 120)) {
        memset(pixel, 0x68, 4);
      }
    }
  }
  CHECK(cy_scroll_match(a, b, W, H, &distance, &cut) == 1);
  CHECK(distance == 44 && cut > 0 && cut < H - distance);
  render(a, 0, 18, 16, BLANK_BAND);
  render(b, 28, 18, 16, BLANK_BAND);
  CHECK(cy_scroll_match(a, b, W, H, &distance, &cut) == 1);
  CHECK(distance == 28);
  /* A gradual ramp still contains alignment information without sharp edges. */
  for (i = 0; i < H; ++i) {
    memset(a + i * STRIDE, i, STRIDE);
    memset(b + i * STRIDE, i + 52, STRIDE);
  }
  CHECK(cy_scroll_match(a, b, W, H, &distance, &cut) == 1);
  CHECK(distance == 52);
  return 0;
}

static int test_reject_ambiguous_or_reverse(void) {
  int distance = 1, cut = 1;
  render(a, 80, 0, 0, PHOTO);
  render(b, 30, 0, 0, PHOTO);
  CHECK(cy_scroll_match(a, b, W, H, &distance, &cut) == -1);
  CHECK(!distance && !cut);
  render(b, 300, 0, 0, PHOTO);
  CHECK(cy_scroll_match(a, b, W, H, &distance, &cut) == -1);
  render(b, 700, 0, 0, PHOTO);
  CHECK(cy_scroll_match(a, b, W, H, &distance, &cut) == -1);
  render(a, 0, 0, 0, REPEAT);
  render(b, 19, 0, 0, REPEAT);
  CHECK(cy_scroll_match(a, b, W, H, &distance, &cut) == -1);
  CHECK(cy_scroll_match(a, a, W, H, &distance, &cut) == 0);
  memset(a, 255, sizeof(a));
  memset(b, 253, sizeof(b));
  CHECK(cy_scroll_match(a, b, W, H, &distance, &cut) == 0);
  memset(b, 45, sizeof(b));
  CHECK(cy_scroll_match(a, b, W, H, &distance, &cut) == -1);
  CHECK(cy_scroll_match(NULL, b, W, H, &distance, &cut) == -1);
  CHECK(cy_scroll_match(a, b, 0, H, &distance, &cut) == -1);
  CHECK(cy_scroll_match(a, b, W, H, NULL, &cut) == -1);
  return 0;
}

/* A sparse, multi-screen readout rendered directly from tiny digit glyphs:
 * no external fonts, real desktop, camera, or user data. */
enum { DOC_W = 720, DOC_H = 480, PITCH = DOC_W * 4,
       HEADER = 48, FOOTER = 24, DOC_ROWS = 7 * DOC_H };
static unsigned char document[DOC_ROWS * PITCH], stitched[DOC_ROWS * PITCH];
static unsigned char previous[DOC_H * PITCH], current[DOC_H * PITCH];

static void draw_number(int x, int y, unsigned int number) {
  static const unsigned char digits[][7] = {
    {14,17,19,21,25,17,14}, {4,12,4,4,4,4,14}, {14,17,1,2,4,8,31},
    {30,1,1,14,1,1,30}, {2,6,10,18,31,2,2}, {31,16,16,30,1,1,30},
    {14,16,16,30,17,17,14}, {31,1,2,4,8,8,8}, {14,17,17,14,17,17,14},
    {14,17,17,15,1,1,14}
  };
  do {
    const unsigned char *glyph = digits[number % 10];
    int i, j;
    for (i = 0; i < 14; ++i) {
      for (j = 0; j < 10; ++j) {
        if (glyph[i / 2] & (16 >> (j / 2))) {
          memset(document + (y + i) * PITCH + (x + j) * 4, 25, 3);
        }
      }
    }
    number /= 10;
    x -= 13;
  } while (number);
}

static void viewport(unsigned char *out, int offset) {
  memset(out, 0x42, HEADER * PITCH);
  memcpy(out + HEADER * PITCH, document + offset * PITCH,
         (DOC_H - HEADER - FOOTER) * PITCH);
  memset(out + (DOC_H - FOOTER) * PITCH, 0x99, FOOTER * PITCH);
}

static int test_long_document(void) {
  const int moves[] = {96, 72, 144, 83, 120, 157, 1, 32, 185, 94, 144, 120,
                       142, 37, 108, 38, 192, 74, 165, 121, 133, 60, 147, 9};
  int offset = 0, length = DOC_H, i, y;
  memset(document, 255, sizeof(document));
  for (i = 0, y = 12; y + 14 < DOC_ROWS; ++i, y += 32) {
    if (i % 11 == 10) continue; /* Blank paragraph between groups. */
    draw_number(82, y, (unsigned int)(1000 + i));
    draw_number(278, y, mix((unsigned int)i) % 1000000U);
    if (i % 4 == 0) draw_number(608, y, mix((unsigned int)i + 400U) % 100000U);
  }
  viewport(previous, 0);
  memcpy(stitched, previous, sizeof(previous));
  for (i = 0; i < (int)(sizeof(moves) / sizeof(moves[0])); ++i) {
    int distance, cut;
    CHECK(length + moves[i] <= DOC_ROWS);
    viewport(current, offset + moves[i]);
    CHECK(cy_scroll_match(current, previous, DOC_W, DOC_H, &distance, &cut) == -1);
    CHECK(cy_scroll_match(previous, previous, DOC_W, DOC_H, &distance, &cut) == 0);
    if (cy_scroll_match(previous, current, DOC_W, DOC_H, &distance, &cut) != 1) {
      fprintf(stderr, "Rejected document step %d: offset=%d, move=%d\n", i, offset, moves[i]);
      return 1;
    }
    CHECK(distance == moves[i] && cut >= HEADER && cut + distance < DOC_H - FOOTER);
    memcpy(stitched + (length - DOC_H + distance + cut) * PITCH,
           current + cut * PITCH, (DOC_H - cut) * PITCH);
    length += distance;
    offset += moves[i];
    memcpy(previous, current, sizeof(previous));
    /* Compare the complete image to the independent source after each step. */
    CHECK(length == DOC_H + offset);
    CHECK(!memcmp(stitched, current, HEADER * PITCH));
    CHECK(!memcmp(stitched + HEADER * PITCH, document, (length - HEADER - FOOTER) * PITCH));
    CHECK(!memcmp(stitched + (length - FOOTER) * PITCH,
                  current + (DOC_H - FOOTER) * PITCH, FOOTER * PITCH));
  }
  CHECK(length > 5 * DOC_H);
  return 0;
}

int main(void) {
  CHECK(test_photo_sequence() == 0);
  CHECK(test_text_and_small_changes() == 0);
  CHECK(test_reject_ambiguous_or_reverse() == 0);
  CHECK(test_long_document() == 0);
  puts("Scroll alignment and synthetic compositing tests passed.");
  return 0;
}
