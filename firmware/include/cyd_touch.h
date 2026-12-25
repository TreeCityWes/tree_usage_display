// Where a tap lands and what it opens. Pure arithmetic, host-tested (firmware/tests/cyd_touch_test.cpp); the web
// preview's cydTouchScreen() (src/lib/cyd-screen.ts) prints the same golden table, so a click there opens what a
// tap opens here.
#pragma once
#include <stdint.h>
#include "cyd_layout.h"
#include "cyd_roster.h"

// ---- Raw readings to panel pixels --------------------------------------------------
// The XPT2046 driver's readings in its default rotation (1), at the four edges of the glass with the panel in
// TFT_eSPI rotation 1 (landscape). An edge pair given the other way round flips that axis.
struct CydTouchCal {
  int16_t left, right, top, bottom;
  bool swapXY;  // a digitizer wired with its axes exchanged
};
struct CydPoint {
  int16_t x, y;
};
static inline int cydTouchAxis(int raw, int from, int to, int size) {
  if (from == to) return 0;
  const long v = (long)(raw - from) * size / (to - from);
  return v < 0 ? 0 : v >= size ? size - 1 : (int)v;
}
// The panel point for TFT_eSPI rotation 0-3. The glass never moves, so every rotation is rotation 1 turned.
static inline CydPoint cydTouchPoint(int rawX, int rawY, const CydTouchCal& c, int rotation) {
  const int lx = cydTouchAxis(c.swapXY ? rawY : rawX, c.left, c.right, 320);
  const int ly = cydTouchAxis(c.swapXY ? rawX : rawY, c.top, c.bottom, 240);
  switch (rotation & 3) {
    case 0: return CydPoint{(int16_t)(239 - ly), (int16_t)lx};
    case 2: return CydPoint{(int16_t)ly, (int16_t)(319 - lx)};
    case 3: return CydPoint{(int16_t)(319 - lx), (int16_t)(239 - ly)};
    default: return CydPoint{(int16_t)lx, (int16_t)ly};
  }
}

// ---- Zones ---------------------------------------------------------------------------
// On a detail page the header and the feed's name go home: 54 px, about 9 mm of glass, where the 24 px header
// alone is smaller than a fingertip. The footer is a zone of its own (retry and explain while the link is lost).
#define CYD_TOUCH_HOME_H 54
static inline bool cydTouchFooter(int y, int scrH) { return y >= cydFooterRule(scrH) - 8; }

// The feed under a tap on the classic roster: rows run edge to edge, and a tap above or below them takes the
// nearest one.
static inline int cydTouchRow(int y, int scrH, int feeds) {
  if (feeds <= 0) return -1;
  if (feeds > CYD_RA_FEEDS_MAX) feeds = CYD_RA_FEEDS_MAX;
  for (int i = feeds - 1; i > 0; i--)
    if (y >= cydRaRow(240, scrH, feeds, i).y) return i;
  return 0;
}
// The feed under a tap on a face laid out by cydFaceGrid (cyd_face.h), or -1 for an empty cell. Gaps go to the
// cell before them.
static inline int cydTouchCell(int x, int y, int boxX, int boxY, int boxW, int boxH, int cols, int rows, int feeds) {
  if (cols < 1 || rows < 1 || boxW < 1 || boxH < 1) return -1;
  int c = (x - boxX) * cols / boxW, r = (y - boxY) * rows / boxH;
  c = c < 0 ? 0 : c >= cols ? cols - 1 : c;
  r = r < 0 ? 0 : r >= rows ? rows - 1 : r;
  const int i = r * cols + c;
  return i < feeds ? i : -1;
}

// The screen a tap opens. feedHit is the feed under it on the roster page (-1 none). No tap is ever dead with two
// or more feeds: whatever is not a feed or the way home turns to the next page, as BOOT does.
static inline int cydTouchScreen(int screen, int feeds, int y, int scrH, int feedHit) {
  if (feeds <= 1) return cydNextScreen(screen, feeds);
  if (cydTouchFooter(y, scrH)) return cydNextScreen(screen, feeds);
  if (screen <= 0) return feedHit >= 0 && feedHit < feeds ? 1 + feedHit : cydNextScreen(screen, feeds);
  return y < CYD_TOUCH_HOME_H ? 0 : cydNextScreen(screen, feeds);
}
