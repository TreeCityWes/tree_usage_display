// CYD band buffer (Day 8 band): the pure geometry behind region rendering. The CYD has no PSRAM and its largest
// heap block at boot is ~110 KB, so a 240x320 16-bit frame (153,600 B) never allocates. One 15,360 px band
// (30,720 B) is made at boot instead and never freed: full panel width, 64 rows portrait, 48 landscape. A region
// is repainted strip by strip: fill, draw the page translated by -y with primitives that miss the region
// skipped, push the region's columns. Kept free of TFT_eSPI and Arduino for firmware/tests/cyd_band_test.cpp.
#pragma once
#include <math.h>
#include <stdint.h>
#include "cyd_motion.h"
#include "cyd_raster.h"

#define CYD_BAND_PX 15360       // 240x64 = 320x48 pixels, 30,720 B at 16 bits (TFT_eSprite adds one spare pixel)
#define CYD_BAND_MAX_STRIPS 8   // the tallest panel side (320) in the shortest band (48): 7 strips
#define CYD_STEP_RECTS_MAX 48   // dirty rects one step can collect: 24 bars, 8 digit boxes, 10 dial runs, 4 brackets

// The band's rows for a panel width: the full width, as many rows as the band holds (64 portrait, 48 landscape).
static inline int cydBandRows(int scrW) { return scrW > 0 ? CYD_BAND_PX / scrW : 0; }

// Overlap with a non-empty intersection.
static inline bool cydRectMeets(const CydRect& a, const CydRect& b) {
  if (cydRectEmpty(a) || cydRectEmpty(b)) return false;
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

// Rect r clipped to the panel (the clock patch is the caller's business) and cut into strips of at most bandH
// rows, top to bottom, each keeping r's columns. Returns how many were written (at most max).
static inline int cydBandStrips(CydRect r, int scrW, int scrH, int bandH, CydRect* out, int max) {
  int x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  if (x0 < 0) x0 = 0;
  if (y0 < 0) y0 = 0;
  if (x1 > scrW) x1 = scrW;
  if (y1 > scrH) y1 = scrH;
  if (x1 <= x0 || y1 <= y0 || bandH <= 0) return 0;
  int n = 0;
  for (int y = y0; y < y1 && n < max; y += bandH) {
    const int h = y1 - y < bandH ? y1 - y : bandH;
    const CydRect s = {(int16_t)x0, (int16_t)y, (int16_t)(x1 - x0), (int16_t)h};
    out[n++] = s;
  }
  return n;
}

// Insertion sort by top edge (a step collects at most CYD_STEP_RECTS_MAX rects).
static inline void cydRectSortY(CydRect* r, int n) {
  for (int i = 1; i < n; i++) {
    const CydRect k = r[i];
    int j = i - 1;
    while (j >= 0 && r[j].y > k.y) {
      r[j + 1] = r[j];
      j--;
    }
    r[j + 1] = k;
  }
}

// Rects sorted by y: the group that starts at i is every following rect whose rows still fit one band with it,
// so one strip render serves them all. Returns the index past the group; a rect taller than the band is a group
// of its own (the caller strips it).
static inline int cydBandGroupEnd(const CydRect* r, int n, int i, int bandH) {
  if (i >= n) return n;
  const int y0 = r[i].y;
  int y1 = r[i].y + r[i].h;
  if (y1 - y0 > bandH) return i + 1;
  int j = i + 1;
  for (; j < n; j++) {
    const int e = r[j].y + r[j].h > y1 ? r[j].y + r[j].h : y1;
    if (e - y0 > bandH) break;
    y1 = e;
  }
  return j;
}

// b lies wholly inside a (an empty b is inside anything).
static inline bool cydRectContains(const CydRect& a, const CydRect& b) {
  if (cydRectEmpty(b)) return true;
  if (cydRectEmpty(a)) return false;
  return b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
}

// Drops every rect that lies inside another one (of two equal rects the first stays) and every empty one, in
// place, keeping the order of the rest. Returns the new count. Fix A2.1: the digit box inside the dial's rect was
// rendered and pushed twice.
static inline int cydRectDropContained(CydRect* r, int n) {
  if (n > 64) n = 64;  // the mask's width; a step collects at most CYD_STEP_RECTS_MAX (48)
  uint64_t drop = 0;
  for (int i = 0; i < n; i++) {
    bool d = cydRectEmpty(r[i]);
    for (int j = 0; j < n && !d; j++) {
      if (j == i || !cydRectContains(r[j], r[i])) continue;
      // Equal rects contain each other: the earlier one stays.
      d = !cydRectContains(r[i], r[j]) || j < i;
    }
    if (d) drop |= (uint64_t)1 << i;
  }
  int out = 0;
  for (int i = 0; i < n; i++)
    if (!(drop >> i & 1)) r[out++] = r[i];
  return out;
}

// Whether box meets any of rects r[0..n) (the A2.2 skip: a group's draws are tested against its own rects, not
// their union, so an arc that only touches the union's empty corners is skipped).
static inline bool cydRectsMeet(const CydRect* r, int n, const CydRect& box) {
  for (int i = 0; i < n; i++)
    if (cydRectMeets(r[i], box)) return true;
  return false;
}

// Rows overlap (widths ignored; both need rows and a non-empty a). drawString's y test before it measures.
static inline bool cydRectRowsMeet(const CydRect& a, const CydRect& b) {
  if (cydRectEmpty(a) || b.h <= 0) return false;
  return a.y < b.y + b.h && b.y < a.y + a.h;
}

// One band render of a step: rects r[first, end) share it. A tall group (one rect taller than the band) is
// rendered strip by strip on its own; otherwise the band covers box (the group's union) and each rect is pushed
// from band row r.y - box.y.
struct CydBandGroup {
  int16_t first, end;
  CydRect box;
  bool tall;
};

// The plan flushRects follows: drop contained and empty rects, sort by top edge, group what fits one band.
// Rewrites r[0..*n) and *n; returns the group count (at most maxG).
static inline int cydBandPlan(CydRect* r, int* n, int bandH, CydBandGroup* g, int maxG) {
  *n = cydRectDropContained(r, *n);
  cydRectSortY(r, *n);
  int ng = 0;
  for (int i = 0; i < *n && ng < maxG && bandH > 0;) {
    const int end = cydBandGroupEnd(r, *n, i, bandH);
    CydBandGroup& o = g[ng++];
    o.first = (int16_t)i;
    o.end = (int16_t)end;
    o.box = r[i];
    for (int j = i + 1; j < end; j++) o.box = cydRectUnion(o.box, r[j]);
    o.tall = r[i].h > bandH;
    i = end;
  }
  return ng;
}

// ---- A2.3: a wide dial flip as tight per-run boxes ---------------------------------------------------------
// A level change or a flash phase redraws every lit segment; one box around [lo, hi) holds the ring's hollow
// centre (portrait 161x139 = 22,379 px for 28 segments). Runs of at most CYD_DIAL_RUN_MAX segments, each its
// own cydDialSegBox, cover the same segments with about half the pixels; the host test checks that the boxes
// cover every pixel the segments' raster writes. 3, not the brief's ~6: for a 28-segment flip it pushes 10,927
// px in 3 band renders (157 band rows) portrait and 8,744 px landscape, against 12,640 px in 4 renders (250
// rows) and 9,691 px at 6, for the same ~40 arc draws (fixes-notes.md).
#define CYD_DIAL_RUN_MAX 3
#define CYD_DIAL_RUNS_MAX ((SEG_DIAL_COUNT + CYD_DIAL_RUN_MAX - 1) / CYD_DIAL_RUN_MAX)  // 10
static inline int cydDialRunBoxes(int cx, int cy, int r, int ir, int lo, int hi, CydRect* out, int max) {
  if (lo < 0) lo = 0;
  if (hi > SEG_DIAL_COUNT) hi = SEG_DIAL_COUNT;
  int n = 0;
  if (hi <= lo) return 0;
  // Even runs: ceil((hi - lo) / RUN_MAX) runs, sizes differing by at most one.
  const int count = hi - lo;
  const int runs = (count + CYD_DIAL_RUN_MAX - 1) / CYD_DIAL_RUN_MAX;
  for (int k = 0; k < runs && n < max; k++) {
    const int a = lo + k * count / runs, b = lo + (k + 1) * count / runs;
    if (b > a) out[n++] = cydDialSegBox(cx, cy, r, ir, a, b);
  }
  return n;
}

// ---- the region-vs-box skips: each box covers every pixel its primitive can touch.

// TFT_eSPI datums (TFT_eSPI.h): main.cpp checks they match.
#define CYD_TL_DATUM 0
#define CYD_TC_DATUM 1
#define CYD_TR_DATUM 2
#define CYD_ML_DATUM 3
#define CYD_MC_DATUM 4
#define CYD_MR_DATUM 5
#define CYD_BL_DATUM 6
#define CYD_BC_DATUM 7
#define CYD_BR_DATUM 8

// A drawString box: TFT_eSPI moves the top-left by the datum (TFT_eSPI.cpp drawString, integer halves), then
// draws w x h with the background. 1 px of margin; a baseline datum gets a box twice the size each way.
static inline CydRect cydTextBox(int x, int y, int w, int h, uint8_t datum) {
  int px = x, py = y;
  switch (datum) {
    case CYD_TL_DATUM: break;
    case CYD_TC_DATUM: px -= w / 2; break;
    case CYD_TR_DATUM: px -= w; break;
    case CYD_ML_DATUM: py -= h / 2; break;
    case CYD_MC_DATUM: px -= w / 2; py -= h / 2; break;
    case CYD_MR_DATUM: px -= w; py -= h / 2; break;
    case CYD_BL_DATUM: py -= h; break;
    case CYD_BC_DATUM: px -= w / 2; py -= h; break;
    case CYD_BR_DATUM: px -= w; py -= h; break;
    default: {
      const CydRect wide = {(int16_t)(x - w - 1), (int16_t)(y - h - 1), (int16_t)(2 * w + 2), (int16_t)(2 * h + 2)};
      return wide;
    }
  }
  const CydRect box = {(int16_t)(px - 1), (int16_t)(py - 1), (int16_t)(w + 2), (int16_t)(h + 2)};
  return box;
}

// A drawSmoothArc box: the ring sector (r, ir) at (cx, cy) from a0 to a1 degrees in TFT_eSPI's convention
// (0 at six o'clock, clockwise; cydDialPoint). Its extremes are the end points at both radii and the outer
// radius at every quarter angle inside the span; 2 px more each way for the anti-aliased edge (cydDialSegBox's
// margin). A span that wraps, covers the circle or has equal ends (a full ring in TFT_eSPI) gets the whole
// ring's box.
static inline CydRect cydArcBox(int cx, int cy, int r, int ir, int a0, int a1) {
  float x0, y0, x1, y1;
  if (a1 <= a0 || a1 - a0 >= 360 || a0 < 0) {  // equal angles: TFT_eSPI draws the full ring
    x0 = (float)(cx - r);
    y0 = (float)(cy - r);
    x1 = (float)(cx + r);
    y1 = (float)(cy + r);
  } else {
    x0 = y0 = 1e9f;
    x1 = y1 = -1e9f;
    float pts[2 * 4 + 8][2];
    int n = 0;
    const int radii[2] = {r, ir};
    for (int m = 0; m < 2; m++) {
      cydDialPoint(cx, cy, (float)radii[m], (float)a0, &pts[n][0], &pts[n][1]);
      n++;
      cydDialPoint(cx, cy, (float)radii[m], (float)a1, &pts[n][0], &pts[n][1]);
      n++;
    }
    for (int q = 0; q <= 720; q += 90)
      if (q >= a0 && q <= a1) {
        cydDialPoint(cx, cy, (float)r, (float)q, &pts[n][0], &pts[n][1]);
        n++;
      }
    for (int k = 0; k < n; k++) {
      if (pts[k][0] < x0) x0 = pts[k][0];
      if (pts[k][1] < y0) y0 = pts[k][1];
      if (pts[k][0] > x1) x1 = pts[k][0];
      if (pts[k][1] > y1) y1 = pts[k][1];
    }
  }
  const int ix0 = (int)floorf(x0) - 2, iy0 = (int)floorf(y0) - 2;
  const int ix1 = (int)ceilf(x1) + 3, iy1 = (int)ceilf(y1) + 3;
  const CydRect box = {(int16_t)ix0, (int16_t)iy0, (int16_t)(ix1 - ix0), (int16_t)(iy1 - iy0)};
  return box;
}

// cydArcBox remembered: it is a pure function of its six ints, and every band draw asks for all 30 dial segment
// boxes again (Day 9 bench: about 6 draws a dial step, each box four to six sinf/cosf pairs). Direct-mapped, 64
// slots; a miss computes the box and takes the slot. Always the same rect cydArcBox returns.
struct CydArcBoxSlot {
  int32_t cx, cy, r, ir, a0, a1;
  CydRect box;
  bool used;
};
#define CYD_ARC_BOX_SLOTS 64
// The dial's segments start 9 degrees apart (9 is odd, so a0 alone spreads them over 30 slots), and 3 cx + cy + r
// moves the landscape dial's 30 clear of the portrait's: all 60 get slots of their own (cyd_band_test). cx is in
// it because a face's dials in one row share cy, r and angles and differ only in cx. a1 is compared, not hashed.
static inline uint32_t cydArcBoxSlot(int cx, int cy, int r, int a0, int a1) {
  (void)a1;
  return ((uint32_t)a0 + (uint32_t)cx * 3u + (uint32_t)cy + (uint32_t)r) & (CYD_ARC_BOX_SLOTS - 1);
}
static inline CydRect cydArcBoxMemo(int cx, int cy, int r, int ir, int a0, int a1) {
  static CydArcBoxSlot slots[CYD_ARC_BOX_SLOTS];
  CydArcBoxSlot& s = slots[cydArcBoxSlot(cx, cy, r, a0, a1)];
  if (s.used && s.cx == cx && s.cy == cy && s.r == r && s.ir == ir && s.a0 == a0 && s.a1 == a1) return s.box;
  s = {cx, cy, r, ir, a0, a1, cydArcBox(cx, cy, r, ir, a0, a1), true};
  return s.box;
}

// The scan window for an arc whose box is `box`, drawn into `clip`: the two intersected (empty when they miss).
static inline CydRaWindow cydArcWindow(const CydRect& box, const CydRect& clip) {
  const int32_t x0 = box.x > clip.x ? box.x : clip.x, y0 = box.y > clip.y ? box.y : clip.y;
  const int32_t bx1 = box.x + box.w, cx1 = clip.x + clip.w, by1 = box.y + box.h, cy1 = clip.y + clip.h;
  const CydRaWindow w = {x0, y0, bx1 < cx1 ? bx1 : cx1, by1 < cy1 ? by1 : cy1};
  return w;
}

// The window for a band draw with dirty rects: only the rects are pushed (and filled), so the arc needs the
// pixels of its box inside the hull of the rects its box meets, not the whole group clip (a wide flip's group can
// span the ring). Without rects, the clip itself. The rects lie inside the clip.
static inline CydRaWindow cydArcRectsWindow(const CydRect& box, const CydRect& clip, const CydRect* rects, int n) {
  if (!rects) return cydArcWindow(box, clip);
  CydRect hull = {0, 0, 0, 0};
  for (int i = 0; i < n; i++)
    if (cydRectMeets(rects[i], box)) hull = cydRectUnion(hull, rects[i]);
  return cydArcWindow(box, hull);
}

// A drawWideLine box: both ends, half the width each way for the round caps, 2 px more for the anti-aliasing.
static inline CydRect cydLineBox(float ax, float ay, float bx, float by, float wd) {
  const float hw = wd / 2.0f;
  const float x0 = (ax < bx ? ax : bx) - hw, y0 = (ay < by ? ay : by) - hw;
  const float x1 = (ax > bx ? ax : bx) + hw, y1 = (ay > by ? ay : by) + hw;
  const int ix0 = (int)floorf(x0) - 2, iy0 = (int)floorf(y0) - 2;
  const int ix1 = (int)ceilf(x1) + 3, iy1 = (int)ceilf(y1) + 3;
  const CydRect box = {(int16_t)ix0, (int16_t)iy0, (int16_t)(ix1 - ix0), (int16_t)(iy1 - iy0)};
  return box;
}
