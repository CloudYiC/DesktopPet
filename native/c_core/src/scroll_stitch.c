#include "cloudyi/scroll_stitch.h"

#include <stdint.h>
#include <stdlib.h>

/* Use a bounded number of vertical edges, spread across the moving content.
 * A flat band, a static toolbar and a blinking caret are poor scroll anchors. */
enum { BANDS = 6, POINTS_PER_BAND = 16, MAX_ROWS = 144 };

typedef struct {
  int x;
  int dy;
} edge;

typedef struct {
  int y;
  int count;
  int reach;
  edge points[BANDS];
} row;

static int maximum(int a, int b) { return a > b ? a : b; }
static int minimum(int a, int b) { return a < b ? a : b; }

static int distance_rgb(const unsigned char *a, const unsigned char *b) {
  return maximum(abs(a[0] - b[0]), maximum(abs(a[1] - b[1]), abs(a[2] - b[2])));
}

static int collect_rows(const unsigned char *previous, const unsigned char *current,
                        int width, int height, int margin, row *rows,
                        int *first, int *last) {
  const size_t stride = (size_t)width * 4;
  const int span = width - 2 * margin;
  const int samples = minimum(POINTS_PER_BAND, span / BANDS);
  int count = 0, y;
  *first = height;
  *last = -1;
  for (y = 0; y < height; ++y) {
    const unsigned char *old_line = previous + (size_t)y * stride;
    const unsigned char *line = current + (size_t)y * stride;
    int moved = 0, band;
    row *r = &rows[count];
    r->y = y;
    r->count = 0;
    r->reach = 0;
    for (band = 0; band < BANDS; ++band) {
      int i, best = 0;
      for (i = 0; i < samples; ++i) {
        const int x = margin + (2 * (band * samples + i) + 1) * span / (2 * BANDS * samples);
        const unsigned char *pixel = line + 4 * x;
        int one, two, strength, dy;
        if (distance_rgb(pixel, old_line + 4 * x) < 8) continue;
        ++moved;
        if (y + 2 >= height) continue;
        one = distance_rgb(pixel, pixel + stride);
        two = distance_rgb(pixel, pixel + 2 * stride);
        strength = maximum(one, two);
        dy = one > two ? 1 : 2;
        /* Gentle gradients and solid blocks may have no one-pixel edge.
         * Use a wider baseline only where a sharper anchor is unavailable. */
        if (strength < 8 && !best && y + 8 < height) {
          dy = 8;
          strength = minimum(8, distance_rgb(pixel, pixel + 8 * stride));
        }
        if (strength >= 8 && strength > best) {
          best = strength;
          r->points[r->count].x = x;
          r->points[r->count].dy = dy;
        }
      }
      if (best) {
        r->reach = maximum(r->reach, r->points[r->count].dy);
        ++r->count;
      }
    }
    if (moved >= 2) {
      *first = minimum(*first, y);
      *last = y;
      if (r->count) ++count;
    }
  }
  return count;
}

/* Test both signs, not just positive offsets. For a periodic list a reverse
 * scroll can otherwise look exactly like an advance of several items. */
static int alignment(const unsigned char *previous, const unsigned char *current,
                     size_t stride, const row *rows, int count, int first,
                     int last, int delta) {
  const int samples = minimum(count, MAX_ROWS);
  const int top = maximum(first, first - delta);
  const int bottom = minimum(last, last - delta);
  int i, accepted = 0, score = 0;
  for (i = 0; i < samples; ++i) {
    const row *r = &rows[(2 * i + 1) * count / (2 * samples)];
    const unsigned char *a, *b;
    int j, value = 0;
    if (r->y < top || r->y + r->reach > bottom) continue;
    a = previous + (size_t)(r->y + delta) * stride;
    b = current + (size_t)r->y * stride;
    for (j = 0; j < r->count; ++j) {
      const int x = 4 * r->points[j].x;
      const size_t end = (size_t)x + (size_t)r->points[j].dy * stride;
      int diff = maximum(distance_rgb(a + x, b + x), distance_rgb(a + end, b + end));
      /* At 2x display scale adjacent rows of a glyph can be identical.
       * Recheck the leading edge of close candidates as well: matching only
       * the pixel and its lower neighbour can then be off by one row. */
      if (diff < 25 && r->y > top) {
        diff = maximum(diff, distance_rgb(a - stride + x, b - stride + x));
      }
      value += maximum(0, 100 - 4 * diff);
    }
    score += value / r->count;
    ++accepted;
  }
  return accepted < maximum(4, samples / 10) ? 0 : score * 100 / accepted;
}

/* Cut on a matching scanline near the centre of the moving overlap. This
 * retains only the first header and the most recent footer. */
static int choose_seam(const unsigned char *previous, const unsigned char *current,
                       int width, int margin, int top, int bottom, int shift) {
  const int middle = top + (bottom - top) / 2;
  const int radius = minimum(24, (bottom - top) / 3);
  const size_t stride = (size_t)width * 4;
  int best = middle, cost = 0x7fffffff, y;
  for (y = middle - radius; y <= middle + radius; ++y) {
    const unsigned char *a = previous + (size_t)(y + shift) * stride;
    const unsigned char *b = current + (size_t)y * stride;
    int x, error = abs(y - middle);
    for (x = margin; x < width - margin; ++x) {
      error += distance_rgb(a + x * 4, b + x * 4);
    }
    if (error < cost) {
      cost = error;
      best = y;
    }
  }
  return best;
}

int cy_scroll_match(const unsigned char *previous, const unsigned char *current,
                    int width, int height, int *shift, int *seam) {
  int count, first, last, margin, limit, delta;
  int best = 0, second = 0, offset = 0;
  row *rows;
  if (shift) *shift = 0;
  if (seam) *seam = 0;
  if (!previous || !current || !shift || !seam || shift == seam ||
      width < 16 || height < 20 || width > 65535 || height > 65535 ||
      (size_t)width * 4 > SIZE_MAX / (size_t)height) return -1;
  rows = (row *)malloc((size_t)height * sizeof(*rows));
  if (!rows) return -1;
  margin = minimum(20, width / 9);
  count = collect_rows(previous, current, width, height, margin, rows, &first, &last);
  limit = (last - first + 1) * 3 / 4;
  if (count >= 4) {
    for (delta = -limit; delta <= limit; ++delta) {
      int score;
      if (delta == 0) continue;
      score = alignment(previous, current, (size_t)width * 4, rows, count, first, last, delta);
      if (score > best) {
        second = best;
        best = score;
        offset = delta;
      } else if (score > second) {
        second = score;
      }
    }
  }
  free(rows);
  if (last < first) return 0;
  /* Prefer skipping a frame over inventing height in an ambiguous region. */
  if (offset <= 0 || best < 7200 || best - second < 250) return -1;
  *shift = offset;
  *seam = choose_seam(previous, current, width, margin, first, last - offset, offset);
  return 1;
}
