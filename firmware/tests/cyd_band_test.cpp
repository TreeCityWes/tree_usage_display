#include "cyd_band.h"
#include "cyd_raster.h"
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

static bool same(const CydRect& a, int x, int y, int w, int h) { return a.x == x && a.y == y && a.w == w && a.h == h; }
static bool inside(const CydRect& r, float x, float y) { return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h; }

static void shape() {
  assert(cydBandRows(240) == 64 && cydBandRows(320) == 48);
  assert(240 * cydBandRows(240) == CYD_BAND_PX && 320 * cydBandRows(320) == CYD_BAND_PX);
  assert(CYD_BAND_PX * 2 == 30720);
  assert(cydBandRows(0) == 0);
  // Every panel side splits into strips that fit CYD_BAND_MAX_STRIPS.
  assert((320 + cydBandRows(240) - 1) / cydBandRows(240) == 5);
  assert((240 + cydBandRows(320) - 1) / cydBandRows(320) == 5);
  assert((320 + 48 - 1) / 48 <= CYD_BAND_MAX_STRIPS);
}

static void meets() {
  const CydRect a = {10, 10, 20, 20};
  assert(cydRectMeets(a, CydRect{29, 29, 5, 5}));
  assert(!cydRectMeets(a, CydRect{30, 10, 5, 5}));  // touching edges do not overlap
  assert(!cydRectMeets(a, CydRect{10, 30, 5, 5}));
  assert(!cydRectMeets(a, CydRect{0, 0, 10, 40}));
  assert(cydRectMeets(a, CydRect{0, 0, 11, 11}));
  assert(!cydRectMeets(a, CydRect{12, 12, 0, 5}));  // empty never meets
  assert(!cydRectMeets(CydRect{0, 0, 0, 0}, CydRect{0, 0, 240, 320}));
  assert(cydRectMeets(CydRect{-5, -5, 10, 10}, CydRect{0, 0, 1, 1}));
}

static void strips() {
  CydRect s[CYD_BAND_MAX_STRIPS];
  // Full portrait frame: 5 strips of 64 rows, full width.
  int n = cydBandStrips(CydRect{0, 0, 240, 320}, 240, 320, 64, s, CYD_BAND_MAX_STRIPS);
  assert(n == 5);
  for (int k = 0; k < 5; k++) assert(same(s[k], 0, 64 * k, 240, 64));
  // Full landscape frame: 5 strips of 48 rows, the last 48 too (240 = 5 x 48).
  n = cydBandStrips(CydRect{0, 0, 320, 240}, 320, 240, 48, s, CYD_BAND_MAX_STRIPS);
  assert(n == 5 && same(s[4], 0, 192, 320, 48));
  // A short rect is one strip with its own columns.
  n = cydBandStrips(CydRect{30, 100, 50, 20}, 240, 320, 64, s, CYD_BAND_MAX_STRIPS);
  assert(n == 1 && same(s[0], 30, 100, 50, 20));
  // A rect of exactly the band's height is one strip; one row more is two, the last a single row.
  assert(cydBandStrips(CydRect{0, 10, 240, 64}, 240, 320, 64, s, CYD_BAND_MAX_STRIPS) == 1);
  n = cydBandStrips(CydRect{0, 10, 240, 65}, 240, 320, 64, s, CYD_BAND_MAX_STRIPS);
  assert(n == 2 && same(s[0], 0, 10, 240, 64) && same(s[1], 0, 74, 240, 1));
  // Edges: clipped to the panel, never out of it.
  n = cydBandStrips(CydRect{-10, -20, 30, 40}, 240, 320, 64, s, CYD_BAND_MAX_STRIPS);
  assert(n == 1 && same(s[0], 0, 0, 20, 20));
  n = cydBandStrips(CydRect{230, 300, 40, 40}, 240, 320, 64, s, CYD_BAND_MAX_STRIPS);
  assert(n == 1 && same(s[0], 230, 300, 10, 20));
  // Larger than the panel: the whole panel, still 5 strips.
  n = cydBandStrips(CydRect{-100, -100, 600, 600}, 240, 320, 64, s, CYD_BAND_MAX_STRIPS);
  assert(n == 5 && same(s[0], 0, 0, 240, 64) && same(s[4], 0, 256, 240, 64));
  // Empty, off the panel, or no band: nothing.
  assert(cydBandStrips(CydRect{10, 10, 0, 10}, 240, 320, 64, s, CYD_BAND_MAX_STRIPS) == 0);
  assert(cydBandStrips(CydRect{10, 10, 10, -3}, 240, 320, 64, s, CYD_BAND_MAX_STRIPS) == 0);
  assert(cydBandStrips(CydRect{240, 10, 10, 10}, 240, 320, 64, s, CYD_BAND_MAX_STRIPS) == 0);
  assert(cydBandStrips(CydRect{0, 320, 10, 10}, 240, 320, 64, s, CYD_BAND_MAX_STRIPS) == 0);
  assert(cydBandStrips(CydRect{0, 0, 10, 10}, 240, 320, 0, s, CYD_BAND_MAX_STRIPS) == 0);
  // max caps the output.
  assert(cydBandStrips(CydRect{0, 0, 240, 320}, 240, 320, 64, s, 2) == 2);
  // Strips tile the clipped rect exactly: every row once.
  n = cydBandStrips(CydRect{5, 7, 100, 301}, 240, 320, 48, s, CYD_BAND_MAX_STRIPS);
  int rows = 0;
  for (int k = 0; k < n; k++) {
    assert(s[k].h <= 48 && s[k].x == 5 && s[k].w == 100);
    if (k) assert(s[k].y == s[k - 1].y + s[k - 1].h);
    rows += s[k].h;
  }
  assert(n == 7 && s[0].y == 7 && rows == 301);
}

static void groups() {
  CydRect r[6] = {{0, 200, 10, 10}, {50, 30, 20, 8}, {0, 40, 10, 30}, {100, 210, 5, 5}, {0, 0, 240, 100}, {9, 31, 2, 2}};
  cydRectSortY(r, 6);
  for (int i = 1; i < 6; i++) assert(r[i - 1].y <= r[i].y);
  assert(r[0].y == 0 && r[5].y == 210);
  // Sorted: y 0 (100 tall), 30, 31, 40, 200, 210. The tall one is alone; 30-70 fit 64 rows; 200-215 share one.
  assert(cydBandGroupEnd(r, 6, 0, 64) == 1);
  assert(cydBandGroupEnd(r, 6, 1, 64) == 4);  // rows 30..70: 40 rows
  assert(cydBandGroupEnd(r, 6, 1, 32) == 3);  // 30..70 is too tall for 32 rows; 30..33 fits
  assert(cydBandGroupEnd(r, 6, 4, 64) == 6);
  assert(cydBandGroupEnd(r, 6, 6, 64) == 6);
  // A rect exactly the band's height groups with what fits inside its rows.
  CydRect q[2] = {{0, 10, 10, 48}, {20, 20, 10, 38}};
  assert(cydBandGroupEnd(q, 2, 0, 48) == 2);
  q[1].h = 39;
  assert(cydBandGroupEnd(q, 2, 0, 48) == 1);
  // Edge cases: nothing, one rect, ties on y (sort is stable for equal tops), nested rects.
  cydRectSortY(r, 0);
  assert(cydBandGroupEnd(r, 0, 0, 64) == 0);
  CydRect one[1] = {{5, 5, 10, 10}};
  cydRectSortY(one, 1);
  assert(same(one[0], 5, 5, 10, 10) && cydBandGroupEnd(one, 1, 0, 64) == 1);
  CydRect tie[3] = {{0, 50, 10, 10}, {20, 50, 10, 5}, {40, 10, 10, 10}};
  cydRectSortY(tie, 3);
  assert(same(tie[0], 40, 10, 10, 10) && same(tie[1], 0, 50, 10, 10) && same(tie[2], 20, 50, 10, 5));
  assert(cydBandGroupEnd(tie, 3, 0, 64) == 3 && cydBandGroupEnd(tie, 3, 0, 40) == 1);
  CydRect nest[2] = {{0, 100, 100, 40}, {10, 110, 5, 5}};
  assert(cydBandGroupEnd(nest, 2, 0, 48) == 2);
}

// A2.1: contained rects go (the digit box inside the dial box), equal rects keep the first, empties go.
static void containment() {
  assert(cydRectContains(CydRect{0, 0, 10, 10}, CydRect{0, 0, 10, 10}));
  assert(cydRectContains(CydRect{0, 0, 10, 10}, CydRect{2, 2, 3, 3}));
  assert(!cydRectContains(CydRect{0, 0, 10, 10}, CydRect{8, 8, 3, 3}));
  assert(cydRectContains(CydRect{0, 0, 10, 10}, CydRect{50, 50, 0, 3}));  // empty: inside anything
  assert(!cydRectContains(CydRect{0, 0, 0, 0}, CydRect{0, 0, 1, 1}));
  assert(cydRectDropContained(nullptr, 0) == 0);
  CydRect a[6] = {{40, 80, 161, 139}, {90, 120, 60, 40}, {0, 0, 5, 5}, {40, 80, 161, 139}, {7, 7, 0, 9}, {3, 3, 5, 5}};
  const int n = cydRectDropContained(a, 6);
  assert(n == 3);
  assert(same(a[0], 40, 80, 161, 139) && same(a[1], 0, 0, 5, 5) && same(a[2], 3, 3, 5, 5));
  // Overlap without containment keeps both.
  CydRect b[2] = {{0, 0, 10, 10}, {5, 5, 10, 10}};
  assert(cydRectDropContained(b, 2) == 2);
  // Meets any.
  assert(cydRectsMeet(b, 2, CydRect{14, 14, 3, 3}) && !cydRectsMeet(b, 2, CydRect{10, 0, 4, 4}));
  assert(!cydRectsMeet(b, 0, CydRect{0, 0, 4, 4}));
  // Rows only.
  assert(cydRectRowsMeet(CydRect{0, 64, 240, 64}, CydRect{500, 100, 0, 16}));
  assert(!cydRectRowsMeet(CydRect{0, 64, 240, 64}, CydRect{0, 128, 10, 16}));
  assert(!cydRectRowsMeet(CydRect{0, 64, 240, 0}, CydRect{0, 64, 10, 16}));
}

// The flushRects plan: every push's source rows lie inside the band, every rect is in exactly one group, and a
// group's rects lie inside its box.
static void plans() {
  const int bands[2] = {64, 48};
  unsigned seed = 12345u;
  for (int trial = 0; trial < 4000; trial++) {
    const int bandH = bands[trial & 1];
    const int scrW = bandH == 64 ? 240 : 320, scrH = bandH == 64 ? 320 : 240;
    CydRect r[CYD_STEP_RECTS_MAX];
    seed = seed * 1103515245u + 12345u;
    int n = (int)(seed >> 16) % (CYD_STEP_RECTS_MAX + 1);
    for (int i = 0; i < n; i++) {
      seed = seed * 1103515245u + 12345u;
      const int x = (int)(seed >> 8) % scrW, y = (int)(seed >> 17) % scrH;
      seed = seed * 1103515245u + 12345u;
      const int w = 1 + (int)(seed >> 9) % 80, h = 1 + (int)(seed >> 19) % (2 * bandH);
      r[i] = cydRectClip(CydRect{(int16_t)x, (int16_t)y, (int16_t)w, (int16_t)h}, scrW, scrH);
      if ((seed & 7) == 0 && i > 0) r[i] = r[i - 1];  // duplicates
      if ((seed & 15) == 1 && i > 0) r[i] = CydRect{(int16_t)(r[i - 1].x + 1), (int16_t)(r[i - 1].y + 1), 1, 1};  // nested
    }
    CydRect before[CYD_STEP_RECTS_MAX];
    for (int i = 0; i < n; i++) before[i] = r[i];
    const int n0 = n;
    CydBandGroup g[CYD_STEP_RECTS_MAX];
    const int ng = cydBandPlan(r, &n, bandH, g, CYD_STEP_RECTS_MAX);
    // Every original non-empty rect is inside some kept rect.
    for (int i = 0; i < n0; i++) {
      if (cydRectEmpty(before[i])) continue;
      bool held = false;
      for (int j = 0; j < n && !held; j++) held = cydRectContains(r[j], before[i]);
      assert(held);
    }
    // No kept rect is inside another kept rect.
    for (int i = 0; i < n; i++)
      for (int j = 0; j < n; j++) assert(i == j || !cydRectContains(r[j], r[i]));
    int covered = 0;
    for (int k = 0; k < ng; k++) {
      assert(g[k].first == covered && g[k].end > g[k].first);
      covered = g[k].end;
      if (g[k].tall) {
        assert(g[k].end == g[k].first + 1 && r[g[k].first].h > bandH);
        continue;
      }
      assert(g[k].box.h <= bandH);
      for (int i = g[k].first; i < g[k].end; i++) {
        const int src = r[i].y - g[k].box.y;
        assert(src >= 0 && src < bandH && src + r[i].h <= bandH);
        assert(cydRectContains(g[k].box, r[i]));
      }
    }
    assert(covered == n);
  }
  int n = 0;
  CydBandGroup g[1];
  assert(cydBandPlan(nullptr, &n, 64, g, 1) == 0 && n == 0);
}

static void textBoxes() {
  // TL: the string's own box plus 1 px.
  assert(same(cydTextBox(8, 12, 40, 16, CYD_TL_DATUM), 7, 11, 42, 18));
  // TR, MR, MC as drawString moves them (integer halves).
  assert(same(cydTextBox(100, 12, 41, 16, CYD_TR_DATUM), 58, 11, 43, 18));
  assert(same(cydTextBox(232, 12, 40, 16, CYD_MR_DATUM), 191, 3, 42, 18));
  assert(same(cydTextBox(120, 160, 41, 26, CYD_MC_DATUM), 99, 146, 43, 28));
  assert(same(cydTextBox(120, 160, 40, 26, CYD_TC_DATUM), 99, 159, 42, 28));
  assert(same(cydTextBox(8, 40, 40, 16, CYD_ML_DATUM), 7, 31, 42, 18));
  assert(same(cydTextBox(8, 40, 40, 16, CYD_BL_DATUM), 7, 23, 42, 18));
  assert(same(cydTextBox(120, 40, 41, 16, CYD_BC_DATUM), 99, 23, 43, 18));
  assert(same(cydTextBox(232, 40, 40, 16, CYD_BR_DATUM), 191, 23, 42, 18));
  // A datum it does not model gets a box that holds every placement.
  const CydRect wide = cydTextBox(100, 100, 40, 16, 11);
  const int datums[9] = {CYD_TL_DATUM, CYD_TC_DATUM, CYD_TR_DATUM, CYD_ML_DATUM, CYD_MC_DATUM,
                         CYD_MR_DATUM, CYD_BL_DATUM, CYD_BC_DATUM, CYD_BR_DATUM};
  for (int d = 0; d < 9; d++) {
    const CydRect b = cydTextBox(100, 100, 40, 16, (uint8_t)datums[d]);
    assert(b.x >= wide.x && b.y >= wide.y && b.x + b.w <= wide.x + wide.w && b.y + b.h <= wide.y + wide.h);
  }
  // The skip: a FONT2 header string never meets a strip below the header.
  assert(!cydRectMeets(cydTextBox(8, 12, 80, 16, CYD_ML_DATUM), CydRect{0, 64, 240, 64}));
  assert(cydRectMeets(cydTextBox(8, 70, 80, 16, CYD_ML_DATUM), CydRect{0, 64, 240, 64}));
}

// Every point of the sector, sampled densely, lies inside the box (with the AA margin to spare).
static void arcBoxes() {
  const int cx = 120, cy = 150, r = 70, ir = 56;
  for (int a0 = 0; a0 < 360; a0 += 7) {
    for (int span = 1; a0 + span <= 360 && span <= 200; span += 23) {
      const CydRect b = cydArcBox(cx, cy, r, ir, a0, a0 + span);
      for (float a = (float)a0; a <= (float)(a0 + span); a += 0.25f) {
        for (int rr = ir - 1; rr <= r + 1; rr++) {
          float x, y;
          cydDialPoint(cx, cy, (float)rr, a, &x, &y);
          assert(inside(b, x, y));
        }
      }
      // Tight: a 6-degree dial segment's box is far smaller than the ring's.
      if (span == 1) assert(b.w < 30 && b.h < 30);
    }
  }
  // Agrees with cydDialSegBox's sampling for a segment-sized span.
  const CydRect seg = cydArcBox(cx, cy, r, ir, 90, 96);
  float x, y;
  cydDialPoint(cx, cy, (float)r, 93.0f, &x, &y);
  assert(inside(seg, x, y));
  // A wrapped or full span: the whole ring.
  const CydRect full = cydArcBox(cx, cy, r, ir, 300, 20);
  assert(full.x <= cx - r - 2 && full.y <= cy - r - 2 && full.x + full.w >= cx + r + 2 && full.y + full.h >= cy + r + 2);
  // Equal angles: TFT_eSPI draws the full ring (drawSmoothArc's else branch), so the box is the ring's.
  for (int a = 0; a <= 360; a += 45) {
    const CydRect eq = cydArcBox(cx, cy, r, ir, a, a);
    assert(same(eq, full.x, full.y, full.w, full.h));
  }
  // The skip: the dial never meets the header strip; it meets the strips it crosses.
  assert(!cydRectMeets(cydArcBox(cx, cy, r, ir, 30, 330), CydRect{0, 0, 240, 64}));
  assert(cydRectMeets(cydArcBox(cx, cy, r, ir, 30, 330), CydRect{0, 64, 240, 64}));
  // A segment at the top of the ring (180 deg, twelve o'clock) misses the bottom strip.
  assert(!cydRectMeets(cydArcBox(cx, cy, r, ir, 177, 183), CydRect{0, 192, 240, 64}));
}

// The Day 9 caches return exactly what they replace: the degree table bit for bit against sinf/cosf with the
// port's expression, and the arc box memo against cydArcBox through fills, hits and evictions.
static void memos() {
  for (uint32_t d = 0; d <= 400; d++) {
    float s, c;
    cydRaSinCos(d, &s, &c);
    const float ws = sinf(d * CYD_RA_DEG2RAD), wc = cosf(d * CYD_RA_DEG2RAD);
    assert(memcmp(&s, &ws, sizeof s) == 0 && memcmp(&c, &wc, sizeof c) == 0);
  }
  for (int pass = 0; pass < 3; pass++)
    for (int a0 = 0; a0 < 360; a0 += 3)
      for (int span = 0; a0 + span <= 380; span += 37)
        for (int k = 0; k < 2; k++) {
          const int cx = 120 + 40 * k, cy = 150 - 30 * k, r = 70 + 8 * k, ir = 56 + 6 * k;
          const CydRect m = cydArcBoxMemo(cx, cy, r, ir, a0, a0 + span), b = cydArcBox(cx, cy, r, ir, a0, a0 + span);
          assert(same(m, b.x, b.y, b.w, b.h));
        }
  // Every dial segment of both orientations has a slot of its own, so after the first band draw a step's boxes
  // are all hits.
  bool taken[CYD_ARC_BOX_SLOTS] = {};
  for (int land = 0; land < 2; land++) {
    const CydDetail d = cydDetail(land != 0);
    for (int i = 0; i < SEG_DIAL_COUNT; i++) {
      const int a0 = segDialStartDeg(i);
      const uint32_t slot = cydArcBoxSlot(d.cx, d.cy, d.r, a0, a0 + SEG_DIAL_LIT_DEG);
      assert(!taken[slot]);
      taken[slot] = true;
    }
  }
}

static void lineBoxes() {
  const CydRect b = cydLineBox(10.5f, 20.25f, 4.0f, 30.0f, 3.0f);
  assert(b.x <= 4 - 2 && b.y <= 18 && b.x + b.w >= 12 + 2 && b.y + b.h >= 32 + 2);
  assert(inside(b, 4.0f - 1.5f, 30.0f + 1.5f) && inside(b, 10.5f + 1.5f, 20.25f - 1.5f));
  assert(!cydRectMeets(b, CydRect{0, 64, 240, 64}));
}

// ---- A1 / A5: the dial raster, full frame vs strips vs dirty boxes ------------------------------------------

#define INK_BG 0x0042    // the dark theme's bg (review-astra.md's example inks)
#define INK_TEXT 0xBF1F
#define INK_LINE 0x2945
#define INK_WARN 0xFD20
#define INK_CRIT 0xF800
#define INK_SENT 0xA5A5  // never drawn: what a destination outside the dirty rects must keep
#define INK_JUNK 0xDEAD  // the band before a render (stale rows from the last one)
static const uint16_t INK_LEVEL[3] = {0x07E0, INK_WARN, INK_CRIT};

// The band as a RAM buffer: full panel width, panel row oy at buffer row 0. Writes outside [rowLo, rowHi) x
// [colLo, colHi) are dropped, as main.cpp's BandSink drops what falls outside the band and the clip.
struct RamSink {
  int32_t panelW, panelH, rowLo, rowHi;
  int32_t oy, colLo, colHi, stride;
  uint16_t* px;
  void pixel(int32_t x, int32_t y, uint16_t c) {
    if (y < rowLo || y >= rowHi || x < colLo || x >= colHi) return;
    px[(y - oy) * stride + x] = c;
  }
  void hline(int32_t x, int32_t y, int32_t w, uint16_t c) {
    for (int32_t i = 0; i < w; i++) pixel(x + i, y, c);
  }
  void vline(int32_t x, int32_t y, int32_t h, uint16_t c) {
    for (int32_t i = 0; i < h; i++) pixel(x, y + i, c);
  }
};

// Records the box of every write (the coverage checks).
struct TouchSink {
  int32_t panelW, panelH, rowLo, rowHi;
  int x0, y0, x1, y1, n;
  void reset() {
    x0 = y0 = 1 << 20;
    x1 = y1 = -(1 << 20);
    n = 0;
  }
  void pixel(int32_t x, int32_t y, uint16_t) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x + 1 > x1) x1 = x + 1;
    if (y + 1 > y1) y1 = y + 1;
    n++;
  }
  void hline(int32_t x, int32_t y, int32_t w, uint16_t c) {
    for (int32_t i = 0; i < w; i++) pixel(x + i, y, c);
  }
  void vline(int32_t x, int32_t y, int32_t h, uint16_t c) {
    for (int32_t i = 0; i < h; i++) pixel(x, y + i, c);
  }
  bool inside(const CydRect& r) const {
    return n == 0 || (x0 >= r.x && y0 >= r.y && x1 <= r.x + r.w && y1 <= r.y + r.h);
  }
};

struct Scene {
  bool land;
  int lit;    // lit segments
  int level;  // 0-2: the lit ink
  int wa, ca; // tick thresholds; wa < 0: none
  int ink;    // 0 as is, 1 every lit segment text (flash), 2 everything unlit (flash off)
  int only;   // >= 0: draw this segment alone
};

static uint16_t segInk(const Scene& s, int i) {
  uint16_t lit = INK_LEVEL[s.level], needle = INK_TEXT;
  if (s.ink == 1) lit = INK_TEXT;
  if (s.ink == 2) lit = needle = INK_LINE;
  return i >= s.lit ? INK_LINE : (i == s.lit - 1 ? needle : lit);
}

// drawDial's primitives in drawDial's order. dy shifts every y (the old, translated path); the skip mirrors
// BandDev: with rects, a primitive is drawn only if its box meets one of them, and with a clip each arc scans only
// its box inside the hull of the rects it meets, or inside the clip without rects (cydArcRectsWindow), as
// BandDev::drawSmoothArc does.
template <typename S>
static void renderDial(S& out, const Scene& s, float dy, const CydRect* rects, int nRects, const CydRect* clip = nullptr) {
  const CydDetail d = cydDetail(s.land);
  for (int i = 0; i < SEG_DIAL_COUNT; i++) {
    if (s.only >= 0 && i != s.only) continue;
    const int a0 = segDialStartDeg(i);
    const CydRect box = cydArcBox(d.cx, d.cy, d.r, d.ir, a0, a0 + SEG_DIAL_LIT_DEG);
    if (rects && !cydRectsMeet(rects, nRects, box)) continue;
    cydRaSmoothArc(out, d.cx, (int32_t)(d.cy - dy), d.r, d.ir, (uint32_t)a0, (uint32_t)(a0 + SEG_DIAL_LIT_DEG), segInk(s, i),
                   INK_BG, clip ? cydArcRectsWindow(box, *clip, rects, nRects) : CYD_RA_ALL);
  }
  if (s.wa < 0 || s.only >= 0) return;
  const int marks[2] = {s.wa, s.ca};
  const uint16_t inks[2] = {INK_WARN, INK_CRIT};
  for (int k = 0; k < 2; k++) {
    float x0, y0, x1, y1;
    cydDialTick(d, marks[k], &x0, &y0, &x1, &y1);
    if (rects && !cydRectsMeet(rects, nRects, cydLineBox(x0, y0, x1, y1, SEG_TICK_W))) continue;
    cydRaWideLine(out, x0, y0 - dy, x1, y1 - dy, SEG_TICK_W, inks[k], INK_BG);
  }
}

static const int PW = 320 * 240;
static uint16_t gFull[PW], gDest[PW], gBand[PW];

static void panelSize(bool land, int* w, int* h) {
  *w = land ? 320 : 240;
  *h = land ? 240 : 320;
}

static void fill(uint16_t* p, int n, uint16_t c) {
  for (int i = 0; i < n; i++) p[i] = c;
}

// The reference: one render over the whole panel (what a full-screen sprite or a direct draw gives).
static void renderFull(const Scene& s, uint16_t* dst) {
  int w, h;
  panelSize(s.land, &w, &h);
  fill(dst, w * h, INK_BG);
  RamSink k = {w, h, 0, h, 0, 0, w, w, dst};
  renderDial(k, s, 0.0f, nullptr, 0);
}

// One band render the way flushRects does it: the band starts stale, each rect is filled with bg (BandDev::
// fillScreen after A4), the dial is drawn in panel coordinates clipped to box, and each rect is pushed from band
// row r.y - oy into dst.
static void renderGroup(const Scene& s, int oy, const CydRect& box, const CydRect* rects, int n, uint16_t* dst) {
  int w, h;
  panelSize(s.land, &w, &h);
  const int bandH = cydBandRows(w);
  assert(box.y >= oy && box.y + box.h <= oy + bandH);
  fill(gBand, w * bandH, INK_JUNK);
  for (int i = 0; i < n; i++)
    for (int y = rects[i].y; y < rects[i].y + rects[i].h; y++)
      for (int x = rects[i].x; x < rects[i].x + rects[i].w; x++) gBand[(y - oy) * w + x] = INK_BG;
  RamSink k = {w, h, box.y, box.y + box.h, oy, box.x, box.x + box.w, w, gBand};
  renderDial(k, s, 0.0f, rects, n, &box);
  for (int i = 0; i < n; i++) {
    const int src = rects[i].y - oy;
    assert(src >= 0 && src + rects[i].h <= bandH);
    for (int y = rects[i].y; y < rects[i].y + rects[i].h; y++)
      for (int x = rects[i].x; x < rects[i].x + rects[i].w; x++) dst[y * w + x] = gBand[(y - oy) * w + x];
  }
}

// A rect of any height, as bandRender strips it: each strip is its own band render with origin at its top.
static void renderRegion(const Scene& s, const CydRect& r, uint16_t* dst) {
  int w, h;
  panelSize(s.land, &w, &h);
  CydRect st[CYD_BAND_MAX_STRIPS];
  const int n = cydBandStrips(r, w, h, cydBandRows(w), st, CYD_BAND_MAX_STRIPS);
  for (int k = 0; k < n; k++) renderGroup(s, st[k].y, st[k], &st[k], 1, dst);
}

// dst equals the reference inside the rects and keeps the sentinel everywhere else.
static void expectRegions(const Scene& s, const CydRect* rects, int n, const uint16_t* dst) {
  int w, h;
  panelSize(s.land, &w, &h);
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) {
      bool in = false;
      for (int i = 0; i < n && !in; i++)
        in = x >= rects[i].x && x < rects[i].x + rects[i].w && y >= rects[i].y && y < rects[i].y + rects[i].h;
      const uint16_t want = in ? gFull[y * w + x] : (uint16_t)INK_SENT;
      if (dst[y * w + x] != want) {
        printf("raster mismatch: %s lit %d level %d wa %d ca %d ink %d at (%d,%d): 0x%04X, want 0x%04X\n",
               s.land ? "L" : "P", s.lit, s.level, s.wa, s.ca, s.ink, x, y, dst[y * w + x], want);
        assert(false);
      }
    }
}

static unsigned gSeed = 2024u;
static int rnd(int n) {
  gSeed = gSeed * 1103515245u + 12345u;
  return (int)((gSeed >> 8) % (unsigned)n);
}

// Full vs strips vs dirty boxes for one scene.
static void checkScene(const Scene& s, int boxes) {
  int w, h;
  panelSize(s.land, &w, &h);
  const int bandH = cydBandRows(w);
  renderFull(s, gFull);
  // Strip by strip, the whole panel.
  fill(gDest, w * h, INK_SENT);
  const CydRect all = {0, 0, (int16_t)w, (int16_t)h};
  renderRegion(s, all, gDest);
  for (int i = 0; i < w * h; i++) assert(gDest[i] == gFull[i]);
  // Dirty boxes at arbitrary origins: a box that fits the band is drawn from any origin that holds it.
  for (int b = 0; b < boxes; b++) {
    CydRect r;
    r.w = (int16_t)(1 + rnd(140));
    r.h = (int16_t)(1 + rnd(bandH));
    r.x = (int16_t)rnd(w - r.w + 1);
    r.y = (int16_t)rnd(h - r.h + 1);
    const int oyLo = r.y + r.h - bandH < 0 ? 0 : r.y + r.h - bandH;
    const int oy = oyLo + rnd(r.y - oyLo + 1);
    fill(gDest, w * h, INK_SENT);
    renderGroup(s, oy, r, &r, 1, gDest);
    expectRegions(s, &r, 1, gDest);
  }
  // A tall box (more rows than the band): strips.
  fill(gDest, w * h, INK_SENT);
  const CydRect tall = {(int16_t)rnd(w / 2), (int16_t)rnd(h / 3), (int16_t)(40 + rnd(w / 2)), (int16_t)(bandH + 1 + rnd(bandH))};
  const CydRect tallC = cydRectClip(tall, w, h);
  renderRegion(s, tallC, gDest);
  expectRegions(s, &tallC, 1, gDest);
}

// The step path: the dial flip as run boxes plus a digit box and bars, planned like flushRects.
static void checkStepPlan(const Scene& s, int lo, int hi) {
  int w, h;
  panelSize(s.land, &w, &h);
  const int bandH = cydBandRows(w);
  const CydDetail d = cydDetail(s.land);
  renderFull(s, gFull);
  CydRect r[CYD_STEP_RECTS_MAX];
  int n = cydDialRunBoxes(d.cx, d.cy, d.r, d.ir, lo, hi, r, CYD_DIAL_RUNS_MAX);
  r[n++] = CydRect{(int16_t)(d.digitCx - 30), (int16_t)(d.digitCy - 20), 60, 40};  // a digit box inside the ring
  if (hi - lo <= CYD_DIAL_RUN_MAX) r[n++] = cydDialSegBox(d.cx, d.cy, d.r, d.ir, lo, hi);  // a duplicate run box
  r[n++] = CydRect{8, (int16_t)(h - 30), 100, 10};                                // a bar
  for (int i = 0; i < n; i++) r[i] = cydRectClip(r[i], w, h);
  CydRect keep[CYD_STEP_RECTS_MAX];
  int nKeep = 0;
  for (int i = 0; i < n; i++)
    if (!cydRectEmpty(r[i])) keep[nKeep++] = r[i];
  CydBandGroup g[CYD_STEP_RECTS_MAX];
  int np = nKeep;
  const int ng = cydBandPlan(keep, &np, bandH, g, CYD_STEP_RECTS_MAX);
  fill(gDest, w * h, INK_SENT);
  for (int k = 0; k < ng; k++) {
    if (g[k].tall) renderRegion(s, keep[g[k].first], gDest);
    else renderGroup(s, g[k].box.y, g[k].box, &keep[g[k].first], g[k].end - g[k].first, gDest);
  }
  expectRegions(s, keep, np, gDest);
}

// The pixel the old path (TFT_eSPI on translated coordinates, clipped to the band sprite) gives at panel (x, y)
// for a band of bandH rows at origin oy. The review examples are checked against it to show the test would
// have caught them.
static uint16_t oldPathPixel(const Scene& s, int oy, int bandH, int x, int y) {
  int w, h;
  panelSize(s.land, &w, &h);
  fill(gBand, w * bandH, INK_BG);
  RamSink k = {w, bandH, 0, bandH, 0, 0, w, w, gBand};
  renderDial(k, s, (float)oy, nullptr, 0);
  return gBand[(y - oy) * w + x];
}

// One segment's two square-end wedges alone, exactly as cydRaSmoothArc draws them before the ring (round-2 fix
// 10): the same endpoints and 0.3 px radii. dy shifts the centre, as the old translated draw did.
template <typename S>
static void renderCaps(S& out, bool land, int seg, int dy, uint16_t ink) {
  const CydDetail d = cydDetail(land);
  const int32_t x = d.cx, y = d.cy - dy, r = d.r, ir = d.ir;
  const uint32_t ends[2] = {(uint32_t)segDialStartDeg(seg), (uint32_t)(segDialStartDeg(seg) + SEG_DIAL_LIT_DEG)};
  for (int k = 0; k < 2; k++) {
    float sx = -sinf(ends[k] * CYD_RA_DEG2RAD);
    float sy = +cosf(ends[k] * CYD_RA_DEG2RAD);
    float asx = sx * ir + x;
    float asy = sy * ir + y;
    float aex = sx * r + x;
    float aey = sy * r + y;
    cydRaWedgeLine(out, asx, asy, aex, aey, (float)0.3, (float)0.3, ink, INK_BG);
  }
}
// The old path's end wedges (translated by oy, clipped to a sprite of bandH rows) at panel (x, y).
static uint16_t oldCapPixel(bool land, int seg, int oy, int bandH, int x, int y) {
  int w, h;
  panelSize(land, &w, &h);
  fill(gBand, w * bandH, INK_BG);
  RamSink k = {w, bandH, 0, bandH, 0, 0, w, w, gBand};
  renderCaps(k, land, seg, oy, INK_TEXT);
  return gBand[(y - oy) * w + x];
}
// The port's end wedges (panel coordinates, written into a band of bandH rows at origin oy) at panel (x, y).
static uint16_t portCapPixel(bool land, int seg, int oy, int bandH, int x, int y) {
  int w, h;
  panelSize(land, &w, &h);
  fill(gBand, w * bandH, INK_BG);
  RamSink k = {w, h, oy, oy + bandH, oy, 0, w, w, gBand};
  renderCaps(k, land, seg, 0, INK_TEXT);
  return gBand[(y - oy) * w + x];
}

static void rasterExamples() {
  // review-astra.md: portrait, segments 0-1 lit in `text` over bg 0x0042. The old path (TFT_eSPI on translated
  // coordinates) gave 0x3A8B in the full frame and 0x0042 in the 64-row strip at 128 for panel (52,189) (segment
  // 1's 60-degree end), and 0x95B9 vs 0x8D98 in a 64-row band holding (76,194) (segment 0's 45-degree end).
  Scene a = {false, 2, 0, -1, -1, 1, -1};
  renderFull(a, gFull);
  const uint16_t p1 = gFull[189 * 240 + 52], p2 = gFull[194 * 240 + 76];
  const uint16_t o1 = oldPathPixel(a, 128, 64, 52, 189), o2 = oldPathPixel(a, 192, 64, 76, 194);
  printf("  astra (52,189): full 0x%04X, old strip at 128 0x%04X\n", p1, o1);
  printf("  astra (76,194): full 0x%04X, old strip at 192 0x%04X\n", p2, o2);
  assert(p1 == oldPathPixel(a, 0, 320, 52, 189) && p2 == oldPathPixel(a, 0, 320, 76, 194));
  assert(p1 == 0x3A8B && o1 == 0x0042 && p2 == 0x95B9 && o2 == 0x8D98);  // the review's numbers, reproduced
  // The port at those origins: the same pixels as the full frame, through strips and boxes.
  for (int oy = 125; oy <= 189; oy++) {
    const CydRect r = {40, (int16_t)189, 50, 6};
    if (r.y + r.h > oy + 64 || r.y < oy) continue;
    fill(gDest, 240 * 320, INK_SENT);
    renderGroup(a, oy, r, &r, 1, gDest);
    assert(gDest[189 * 240 + 52] == p1 && gDest[194 * 240 + 76] == p2);
  }
  checkScene(a, 40);

  // review-sol.md: landscape, 28 -> 24 lit at one level; dirty box [128,153) x [105,158), so the strip at y 105.
  Scene b = {true, 24, 0, 80, 95, 0, -1};
  renderFull(b, gFull);
  const uint16_t full = gFull[105 * 320 + 129];
  const uint16_t old = oldPathPixel(b, 105, 48, 129, 105);
  printf("  sol (129,105): full 0x%04X, old strip at 105 0x%04X\n", full, old);
  assert(old != full);
  const CydRect box = {128, 105, 25, 53};
  fill(gDest, 320 * 240, INK_SENT);
  renderRegion(b, box, gDest);
  expectRegions(b, &box, 1, gDest);
  assert(gDest[105 * 320 + 129] == full);

  // review-grok.md: landscape segment 20 alone, panel (123,96): the review saw the old grid strip (48 rows at 96)
  // write alpha ~40 and a band whose top is 79 write nothing. That is the segment's END WEDGE alone (round-2 fix
  // 10; review2-astra.md 7, review2-sol.md 3): the old translated wedge scan writes 0x1946 (`text` at alpha 40
  // over bg) from the grid origin 96 and nothing from origins 0 and 79, while the panel-coordinate port leaves
  // the background there from every origin. In the composite the ring is drawn after the wedges and covers that
  // pixel, so the whole segment (66/51 at 84,128; 225-231 degrees) reads the same at every origin: the first
  // pass looked only at the composite and wrongly noted the finding as not reproduced.
  const uint16_t capGrid = oldCapPixel(true, 20, 96, 48, 123, 96), capFull = oldCapPixel(true, 20, 0, 240, 123, 96),
                 capBox = oldCapPixel(true, 20, 79, 48, 123, 96);
  printf("  grok cap (123,96): old wedge at grid origin 96 0x%04X, at origin 0 0x%04X, at origin 79 0x%04X\n", capGrid,
         capFull, capBox);
  assert(capGrid == 0x1946 && capFull == INK_BG && capBox == INK_BG);
  assert(cydBlend565(40, INK_TEXT, INK_BG) == 0x1946);  // the review's alpha ~40
  assert(portCapPixel(true, 20, 0, 240, 123, 96) == INK_BG);  // the full frame
  for (int oy = 49; oy <= 96; oy++) assert(portCapPixel(true, 20, oy, 48, 123, 96) == INK_BG);  // every band origin
  // The composite check stays: the port gives the unclipped value at that pixel from every origin.
  Scene c = {true, 21, 0, -1, -1, 1, 20};
  renderFull(c, gFull);
  const uint16_t unclipped = gFull[96 * 320 + 123];
  const uint16_t gridOld = oldPathPixel(c, 96, 48, 123, 96), boxOld = oldPathPixel(c, 79, 48, 123, 96);
  printf("  grok (123,96): unclipped 0x%04X, old grid strip at 96 0x%04X, old band at 79 0x%04X\n", unclipped, gridOld,
         boxOld);
  for (int oy = 49; oy <= 96; oy++) {
    const CydRect r = {110, 96, 30, 1};
    fill(gDest, 320 * 240, INK_SENT);
    renderGroup(c, oy, r, &r, 1, gDest);
    assert(gDest[96 * 320 + 123] == unclipped);
  }
  const CydRect all = {0, 0, 320, 240};
  fill(gDest, 320 * 240, INK_SENT);
  renderRegion(c, all, gDest);
  assert(gDest[96 * 320 + 123] == unclipped);
}

static void raster() {
  rasterExamples();
  for (int land = 0; land < 2; land++) {
    // Every lit count and level, flash inks, ticks moving with them.
    for (int lit = 0; lit <= SEG_DIAL_COUNT; lit++) {
      for (int ink = 0; ink < 3; ink++) {
        const Scene s = {land != 0, lit, lit % 3, (lit * 37) % 101, (lit * 37 + 13) % 101, ink, -1};
        checkScene(s, ink == 0 ? 12 : 3);
      }
    }
    // Ticks swept over every threshold.
    for (int t = 0; t <= 100; t++) {
      const Scene s = {land != 0, 15, 1, t, 100 - t, 0, -1};
      checkScene(s, 2);
    }
    // Steps: wide flips split into run boxes, with a digit box nested inside the ring and a bar.
    for (int lo = 0; lo < SEG_DIAL_COUNT; lo += 3)
      for (int hi = lo + 1; hi <= SEG_DIAL_COUNT; hi += 4) {
        const Scene s = {land != 0, hi, 2, 70, 90, 0, -1};
        checkStepPlan(s, lo, hi);
      }
  }
}

// A5 coverage: the real SEG_DIALS rings (78/62 portrait, 66/51 landscape). Every pixel a segment's raster writes
// lies inside its cydArcBox, its cydDialSegBox and every run box set that holds it; every tick inside its
// cydLineBox, at every threshold.
static void coverage() {
  for (int land = 0; land < 2; land++) {
    const CydDetail d = cydDetail(land != 0);
    int w, h;
    panelSize(land != 0, &w, &h);
    TouchSink t = {w, h, 0, h, 0, 0, 0, 0, 0};
    for (int i = 0; i < SEG_DIAL_COUNT; i++) {
      const int a0 = segDialStartDeg(i);
      t.reset();
      cydRaSmoothArc(t, d.cx, d.cy, d.r, d.ir, (uint32_t)a0, (uint32_t)(a0 + SEG_DIAL_LIT_DEG), INK_TEXT, INK_BG);
      assert(t.n > 0);
      assert(t.inside(cydArcBox(d.cx, d.cy, d.r, d.ir, a0, a0 + SEG_DIAL_LIT_DEG)));
      assert(t.inside(cydDialSegBox(d.cx, d.cy, d.r, d.ir, i, i + 1)));
      // Every run split of every range that holds segment i covers it.
      for (int lo = 0; lo <= i; lo++)
        for (int hi = i + 1; hi <= SEG_DIAL_COUNT; hi++) {
          CydRect runs[CYD_DIAL_RUNS_MAX];
          const int n = cydDialRunBoxes(d.cx, d.cy, d.r, d.ir, lo, hi, runs, CYD_DIAL_RUNS_MAX);
          assert(n == (hi - lo + CYD_DIAL_RUN_MAX - 1) / CYD_DIAL_RUN_MAX);
          bool held = false;
          for (int k = 0; k < n && !held; k++) held = t.inside(runs[k]);
          assert(held);
        }
    }
    // A full flip is far smaller as runs than as one box (the hollow centre goes).
    CydRect runs[CYD_DIAL_RUNS_MAX];
    const int n = cydDialRunBoxes(d.cx, d.cy, d.r, d.ir, 0, 28, runs, CYD_DIAL_RUNS_MAX);
    const CydRect one = cydDialSegBox(d.cx, d.cy, d.r, d.ir, 0, 28);
    int px = 0;
    for (int k = 0; k < n; k++) px += runs[k].w * runs[k].h;
    printf("  %s 28-segment flip: one box %dx%d = %d px, %d run boxes = %d px\n", land ? "L" : "P", one.w, one.h,
           one.w * one.h, n, px);
    assert(px < one.w * one.h);
    assert(cydDialRunBoxes(d.cx, d.cy, d.r, d.ir, 5, 5, runs, CYD_DIAL_RUNS_MAX) == 0);
    for (int pct = 0; pct <= 100; pct++) {
      float x0, y0, x1, y1;
      cydDialTick(d, pct, &x0, &y0, &x1, &y1);
      t.reset();
      cydRaWideLine(t, x0, y0, x1, y1, SEG_TICK_W, INK_WARN, INK_BG);
      assert(t.n > 0 && t.inside(cydLineBox(x0, y0, x1, y1, SEG_TICK_W)));
    }
    // a0 == a1 is the full ring, whose box is the whole ring's.
    t.reset();
    cydRaSmoothArc(t, d.cx, d.cy, d.r, d.ir, 90, 90, INK_TEXT, INK_BG);
    assert(t.inside(cydArcBox(d.cx, d.cy, d.r, d.ir, 90, 90)) && t.y1 - t.y0 > 2 * d.r);
  }
}

// The blend: TFT_eSPI's alphaBlend at a few known points (the unlit mark is alphaBlend(96, line, bg)).
static void blends() {
  assert(cydBlend565(255, 0xFFFF, 0x0000) == 0xF7DE);  // alpha 255 is not quite fg (TFT_eSPI's >> 8)
  assert(cydBlend565(0, 0xFFFF, 0x0042) == 0x0042);
  assert(cydBlend565(128, 0xF800, 0x0000) == 0x7800);
  // The unlit cell colour (round-2 fix 3): `line` over `bg` at main.cpp's CYD_UNLIT_ALPHA (96). These vectors
  // are shared with the phone's port (blend565 / unlitColor in tests/idle-window.test.ts); change both together.
  assert(cydBlend565(96, 0xFFFF, 0x0000) == 0x5AEB);  // white over black
  assert(cydBlend565(96, 0x0000, 0xFFFF) == 0x9CF3);  // black over white
  assert(cydBlend565(96, 0x11A9, 0x0042) == 0x00C4);  // default theme: line #12344c over bg #040a12 -> #001821
  assert(cydBlend565(96, 0x1265, 0x0000) == 0x00E1);  // live custom theme: line #104d2e over bg #000000 -> #001c08
  assert(cydSqrtFraction(0) == 0 && cydSqrtFraction(0x40000001) == 0);
}

// The arc scan window (Day 9): inside any window, a windowed arc writes exactly what the unwindowed one does, for
// every segment of both dials plus wrapped, quarter and full spans in each ink; and cydArcWindow(box, clip) never
// loses a pixel inside the clip.
static uint16_t gWinA[PW], gWinB[PW];
static void windowed() {
  for (int land = 0; land < 2; land++) {
    const CydDetail d = cydDetail(land != 0);
    int w, h;
    panelSize(land != 0, &w, &h);
    const int bandH = cydBandRows(w);
    for (int i = 0; i < SEG_DIAL_COUNT; i++) {
      const int a0 = segDialStartDeg(i);
      const CydRect box = cydArcBox(d.cx, d.cy, d.r, d.ir, a0, a0 + SEG_DIAL_LIT_DEG);
      fill(gWinB, w * h, INK_JUNK);
      RamSink kb = {w, h, 0, h, 0, 0, w, w, gWinB};
      cydRaSmoothArc(kb, d.cx, d.cy, d.r, d.ir, (uint32_t)a0, (uint32_t)(a0 + SEG_DIAL_LIT_DEG), INK_LEVEL[1], INK_BG);
      // Windows: every band strip, the box itself, halves and quarters of it, and odd slivers across the centre.
      CydRect wins[64];
      int nw = 0;
      for (int y = 0; y < h; y += bandH) wins[nw++] = CydRect{0, (int16_t)y, (int16_t)w, (int16_t)bandH};
      wins[nw++] = box;
      wins[nw++] = CydRect{box.x, box.y, (int16_t)(box.w / 2), box.h};
      wins[nw++] = CydRect{(int16_t)(box.x + box.w / 2), box.y, (int16_t)(box.w - box.w / 2), box.h};
      wins[nw++] = CydRect{box.x, (int16_t)(box.y + box.h / 3), box.w, (int16_t)(box.h / 3)};
      wins[nw++] = CydRect{(int16_t)(d.cx - 3), 0, 7, (int16_t)h};
      wins[nw++] = CydRect{0, (int16_t)(d.cy - 2), (int16_t)w, 5};
      wins[nw++] = CydRect{(int16_t)(d.cx - 40), (int16_t)(d.cy - 50), 17, 23};
      wins[nw++] = CydRect{(int16_t)(d.cx + 11), (int16_t)(d.cy + 9), 31, 13};
      wins[nw++] = CydRect{0, 0, 0, 0};  // empty
      for (int k = 0; k < nw; k++) {
        const CydRect clip = cydRectClip(wins[k], w, h);
        fill(gWinA, w * h, INK_JUNK);
        RamSink ka = {w, h, 0, h, 0, 0, w, w, gWinA};
        cydRaSmoothArc(ka, d.cx, d.cy, d.r, d.ir, (uint32_t)a0, (uint32_t)(a0 + SEG_DIAL_LIT_DEG), INK_LEVEL[1], INK_BG,
                       cydArcWindow(box, clip));
        for (int y = clip.y; y < clip.y + clip.h; y++)
          for (int x = clip.x; x < clip.x + clip.w; x++) assert(gWinA[y * w + x] == gWinB[y * w + x]);
      }
    }
    // Spans the dial never draws: one that wraps through 0 (the recursive call carries the window), quarter and
    // three-quarter rings, a full ring, each ink, against one-column and one-row windows on and beside the centre.
    const int spans[][2] = {{350, 10}, {300, 60}, {0, 90}, {170, 190}, {45, 315}, {0, 360}};
    for (int s = 0; s < (int)(sizeof(spans) / sizeof(spans[0])); s++) {
      const uint16_t ink = INK_LEVEL[s % 3];
      const uint32_t a0 = (uint32_t)spans[s][0], a1 = (uint32_t)spans[s][1];
      const CydRect box = cydArcBox(d.cx, d.cy, d.r, d.ir, spans[s][0], spans[s][1]);
      fill(gWinB, w * h, INK_JUNK);
      RamSink kb = {w, h, 0, h, 0, 0, w, w, gWinB};
      cydRaSmoothArc(kb, d.cx, d.cy, d.r, d.ir, a0, a1, ink, INK_BG);
      CydRect wins[16];
      int nw = 0;
      for (int dx = -1; dx <= 1; dx++) wins[nw++] = CydRect{(int16_t)(d.cx + dx), 0, 1, (int16_t)h};
      for (int dy = -1; dy <= 1; dy++) wins[nw++] = CydRect{0, (int16_t)(d.cy + dy), (int16_t)w, 1};
      wins[nw++] = CydRect{(int16_t)(d.cx - 2), (int16_t)(d.cy + d.ir - 3), 5, 12};
      wins[nw++] = CydRect{(int16_t)(d.cx - 2), (int16_t)(d.cy - d.r - 2), 5, 12};
      for (int y = 0; y < h; y += bandH) wins[nw++] = CydRect{0, (int16_t)y, (int16_t)w, (int16_t)bandH};
      for (int k = 0; k < nw; k++) {
        const CydRect clip = cydRectClip(wins[k], w, h);
        fill(gWinA, w * h, INK_JUNK);
        RamSink ka = {w, h, 0, h, 0, 0, w, w, gWinA};
        cydRaSmoothArc(ka, d.cx, d.cy, d.r, d.ir, a0, a1, ink, INK_BG, cydArcWindow(box, clip));
        for (int y = clip.y; y < clip.y + clip.h; y++)
          for (int x = clip.x; x < clip.x + clip.w; x++) assert(gWinA[y * w + x] == gWinB[y * w + x]);
      }
    }
  }
}

// Host timing of the dial draw for one segment's box (not gated, and not a whole step: no wide flips, fills or
// pushes; the bench on the panel is the gate), each segment in turn, with and without the window.
#include <chrono>
static void stepTiming() {
  for (int land = 0; land < 2; land++) {
    const CydDetail d = cydDetail(land != 0);
    int w, h;
    panelSize(land != 0, &w, &h);
    const int bandH = cydBandRows(w);
    for (int pass = 0; pass < 2; pass++) {
      const auto t0 = std::chrono::steady_clock::now();
      for (int rep = 0; rep < 200; rep++)
        for (int seg = 0; seg < SEG_DIAL_COUNT; seg++) {
          const CydRect r = cydRectClip(cydDialSegBox(d.cx, d.cy, d.r, d.ir, seg, seg + 1), w, h);
          int oy = r.y;
          if (oy + bandH > h) oy = h - bandH;
          RamSink k = {w, h, r.y, r.y + r.h, oy, r.x, r.x + r.w, w, gBand};
          const Scene s = {land != 0, seg + 1, 1, 70, 90, 0, -1};
          renderDial(k, s, 0.0f, &r, 1, pass ? &r : nullptr);
        }
      const double us = std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - t0).count();
      printf("cyd_band_test: %s dial segment step %s window: %.1f us on this host\n", land ? "landscape" : "portrait",
             pass ? "with" : "without", us / (200.0 * SEG_DIAL_COUNT));
    }
  }
}

int main() {
  setvbuf(stdout, nullptr, _IONBF, 0);
  shape();
  meets();
  strips();
  groups();
  containment();
  plans();
  textBoxes();
  arcBoxes();
  memos();
  lineBoxes();
  blends();
  coverage();
  raster();
  windowed();
  stepTiming();
  printf("cyd_band_test: ok\n");
  return 0;
}
