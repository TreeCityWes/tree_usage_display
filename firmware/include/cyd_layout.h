// CYD screen layout (spec-final §3): the pure arithmetic behind the static
// render, kept free of TFT_eSPI so a host test can check it
// (firmware/tests/cyd_layout_test.cpp). main.cpp does the drawing.
#pragma once
#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "segments.h"

// ---- Bands (half-open). Header [0,24) with its rule at y 24; content [26, H-26);
// footer rule at H-25 and contents in [H-24, H).
#define CYD_HEADER_H 24
#define CYD_CONTENT_TOP 26
#define CYD_CLOCK_PATCH_W 92
#define CYD_BRACKET_ARM 8
#define CYD_EDGE 8  // left text edge; right edge is W - 8
static inline int cydContentBottom(int h) { return h - 26; }
static inline int cydFooterRule(int h) { return h - 25; }
static inline int cydFooterTop(int h) { return h - 24; }
// The header title's right limit: the space before the clock patch, minus 4 px.
static inline int cydTitleRight(int w) { return w - CYD_CLOCK_PATCH_W - 4; }

// ---- Feed state word (§1 status-slot order: WAITING, then STALE, then TRACKED).
#define CYD_STATE_NONE 0
#define CYD_STATE_WAITING 1
#define CYD_STATE_STALE 2
#define CYD_STATE_TRACKED 3
static inline uint8_t cydFeedState(int nWins, bool stale, bool ghost) {
  if (nWins <= 0) return CYD_STATE_WAITING;
  if (stale) return CYD_STATE_STALE;
  if (ghost) return CYD_STATE_TRACKED;
  return CYD_STATE_NONE;
}
static inline const char* cydStateWord(uint8_t s) {
  return s == CYD_STATE_WAITING ? "WAITING" : s == CYD_STATE_STALE ? "STALE" : s == CYD_STATE_TRACKED ? "TRACKED" : "";
}

// ---- Windows. The dial window is the highest percent, first on ties (dialWindow in tile-layout.ts).
static inline int cydDialWindow(const int* pct, int n) {
  int best = -1;
  for (int i = 0; i < n; i++) {
    if (best < 0 || pct[i] > pct[best]) best = i;
  }
  return best;
}

// Roster bar lines: the dial window plus the next-worst ones, at most maxLines, drawn in payload order
// (shortest window first) so rows do not reshuffle as usage moves. Returns the count; *worstLine is the
// dial window's position in out (-1 when there are no windows).
static inline int cydRosterLines(const int* pct, int n, int maxLines, int* out, int* worstLine) {
  *worstLine = -1;
  if (n <= 0 || maxLines <= 0) return 0;
  bool take[8] = {false};
  if (n > 8) n = 8;
  const int dial = cydDialWindow(pct, n);
  take[dial] = true;
  for (int picked = 1; picked < maxLines && picked < n; picked++) {
    int next = -1;
    for (int i = 0; i < n; i++) {
      if (!take[i] && (next < 0 || pct[i] > pct[next])) next = i;
    }
    take[next] = true;
  }
  int count = 0;
  for (int i = 0; i < n; i++) {
    if (!take[i]) continue;
    if (i == dial) *worstLine = count;
    out[count++] = i;
  }
  return count;
}

// ---- Values. FONT2 slots print `p%` or `999+` (§3 fitting rule 4).
static inline void cydPctText(char* out, size_t n, int p) {
  if (p < 0) p = 0;
  if (p > 999) snprintf(out, n, "999+");
  else snprintf(out, n, "%d%%", p);
}

// Digit cells a reading takes: two are always reserved, three from 100 (999+ keeps three and adds +).
static inline int cydDigitCells(int value, bool waiting) {
  if (waiting) return 2;
  return value >= 100 ? 3 : 2;
}
// The table's two- or three-digit height for a reading. minCells holds a tween at the larger size (Day 7).
static inline int cydDigitH(int h2, int h3, int value, bool waiting, int minCells = 0) {
  const int cells = cydDigitCells(value, waiting);
  return (cells >= 3 || minCells >= 3) ? h3 : h2;
}

// ---- Portrait roster, 2-4 feeds (content [26,294)).
struct CydRosterP {
  int16_t stride;
  uint8_t h2, h3, lines;
  int16_t lineTop, linePitch;
};
// One feed uses the two-feed layout until the Day 6 detail pin takes it over.
static inline CydRosterP cydRosterPortrait(int n) {
  if (n >= 4) return {67, 30, 24, 1, 40, 22};
  if (n == 3) return {89, 40, 30, 2, 48, 20};
  return {134, 48, 34, 3, 58, 22};
}
#define CYD_P_DIGIT_RIGHT 232
#define CYD_P_BAR_X 36
#define CYD_P_BAR_RIGHT 195        // x 36-195, 159 px exact
#define CYD_P_BAR_RIGHT_STATE 155  // x 36-155 (5 px cells) on every line of a feed showing a state word
#define CYD_P_BAR_H 10
// Right text wider than this pulls the bar in. 232 - 195 - 4 = 33 keeps a strict 4 px gap to the bar
// (§3 said 37, which left 0-3 px for 34-37 px text; Day 5b council).
#define CYD_P_LINE_TEXT_ROOM (CYD_P_DIGIT_RIGHT - CYD_P_BAR_RIGHT - 4)
// Where a portrait bar line's bar ends (exclusive), given its right text's width.
static inline int cydPortraitBarRight(int rightTextW, bool stateShown) {
  if (stateShown) return CYD_P_BAR_RIGHT_STATE;
  if (rightTextW > CYD_P_LINE_TEXT_ROOM) return CYD_P_DIGIT_RIGHT - rightTextW - 4;
  return CYD_P_BAR_RIGHT;
}

// Portrait roster, 5-8 feeds: stride 33.
#define CYD_P_DENSE_STRIDE 33
#define CYD_P_DENSE_NAME_RIGHT 136
#define CYD_P_DENSE_CODE_X 140
#define CYD_P_DENSE_CODE_W 56
#define CYD_P_DENSE_BAR_X 8
#define CYD_P_DENSE_BAR_RIGHT 227  // x 8-227, 219 px trimmed
#define CYD_P_DENSE_BAR_H 8

// ---- Landscape roster, 2-4 feeds (content [26,214), 188 px): one column, block centred.
static inline int cydRosterLandscapeStride(int n) { return 188 / (n < 2 ? 2 : n); }
// The row origin: the row block spans row+4 to row+34 and is centred in its stride.
static inline int cydRosterLandscapeRow(int n, int i) {
  if (n < 2) n = 2;
  const int stride = cydRosterLandscapeStride(n);
  const int cellTop = CYD_CONTENT_TOP + (188 - n * stride) / 2 + i * stride;
  return cellTop + (stride - 30) / 2 - 4;
}
#define CYD_L_NAME_RIGHT 152
#define CYD_L_CODE_X 156
#define CYD_L_BAR_X 156
#define CYD_L_BAR_RIGHT 235  // 79 px
#define CYD_L_BAR_H 8
#define CYD_L_DIGIT_RIGHT 312
#define CYD_L_H2 30
#define CYD_L_H3 24

// Landscape roster, 5-8 feeds: 148x47 cells at x 8 and x 164, in reading order.
#define CYD_L_CELL_W 148
#define CYD_L_CELL_H 47
static inline int cydLandscapeCellX(int i) { return (i % 2) ? 164 : 8; }
static inline int cydLandscapeCellY(int i) { return CYD_CONTENT_TOP + (i / 2) * CYD_L_CELL_H; }

// ---- Footer. Up to 9 pips, 6x4 with a 3 px gap, centred; none for a single feed.
#define CYD_PIP_W 6
#define CYD_PIP_H 4
#define CYD_PIP_GAP 3
#define CYD_PIPS_MAX 9
static inline int cydPipCount(int screens, int feeds) {
  if (feeds <= 1) return 0;
  return screens > CYD_PIPS_MAX ? CYD_PIPS_MAX : screens;
}
static inline int cydPipsWidth(int pips) { return pips <= 0 ? 0 : pips * CYD_PIP_W + (pips - 1) * CYD_PIP_GAP; }
static inline int cydPipX(int w, int pips, int i) { return (w - cydPipsWidth(pips)) / 2 + i * (CYD_PIP_W + CYD_PIP_GAP); }

// The footer's right item, by priority. LINK LOST and NO FRESH DATA also take the centre.
#define CYD_FOOT_EMPTY 0  // cold start
#define CYD_FOOT_LINK_LOST 1
#define CYD_FOOT_NO_FRESH 2
#define CYD_FOOT_ALERTS 3
#define CYD_FOOT_NOMINAL 4
static inline uint8_t cydFooterKind(bool coldStart, bool linkLost, int eligibleFeeds, int alerts) {
  if (coldStart) return CYD_FOOT_EMPTY;
  if (linkLost) return CYD_FOOT_LINK_LOST;
  if (eligibleFeeds <= 0) return CYD_FOOT_NO_FRESH;
  if (alerts > 0) return CYD_FOOT_ALERTS;
  return CYD_FOOT_NOMINAL;
}
// `3 ALERTS`, `1 ALERT`, or just the number when the words do not fit.
static inline void cydAlertText(char* out, size_t n, int alerts, bool words) {
  if (!words) snprintf(out, n, "%d", alerts);
  else snprintf(out, n, "%d ALERT%s", alerts, alerts == 1 ? "" : "S");
}

// ---- Fitting (§3 rules 1-2): the text itself when it fits, else the longest prefix (trailing spaces
// dropped) that fits with `.` appended, else empty. measure(const char*) returns the drawn width.
// Text that does not fit in out is treated as too wide, so a cut always carries the `.`.
template <typename Measure>
void cydFitText(const char* s, int maxW, Measure measure, char* out, size_t outN) {
  if (outN == 0) return;
  strncpy(out, s, outN - 1);
  out[outN - 1] = 0;
  if (strlen(s) < outN && measure(out) <= maxW) return;
  for (int len = (int)strlen(out) - 1; len > 0; len--) {
    int cut = len;
    while (cut > 0 && out[cut - 1] == ' ') cut--;
    if (cut == 0 || cut + 2 > (int)outN) continue;
    char buf[48];
    if (cut + 2 > (int)sizeof(buf)) continue;
    memcpy(buf, out, cut);
    buf[cut] = '.';
    buf[cut + 1] = 0;
    if (measure(buf) <= maxW) {
      memcpy(out, buf, cut + 2);
      return;
    }
  }
  out[0] = 0;
}

// ---- Text ingress. FONT2 and FONT4 carry only ASCII 0x20-0x7E, and they measure any other byte as a space.
// So a configured name or title is folded once on arrival: each UTF-8 code point outside printable ASCII
// becomes one `?`. Copying stops at a code point boundary, so no character is cut in half and fitting
// trims what will actually be drawn. Stray continuation bytes and control bytes also become `?`.
static inline void cydAsciiFold(const char* in, char* out, size_t outN) {
  if (outN == 0) return;
  size_t o = 0;
  const unsigned char* p = (const unsigned char*)(in ? in : "");
  while (*p && o + 1 < outN) {
    const unsigned char c = *p++;
    if (c >= 0x20 && c < 0x7F) {
      out[o++] = (char)c;
      continue;
    }
    if (c >= 0xC0) {
      while ((*p & 0xC0) == 0x80) p++;  // the rest of this code point
    }
    out[o++] = '?';
  }
  out[o] = 0;
}

// ---- The `%` slash, drawn as clipped horizontal spans rather than an anti-aliased wide line, so no ink
// leaves the suffix cell (Day 1 review). Row y of the cell: false when the stroke misses it, else the span
// [*x0, *x1) inside [0, cellW).
static inline bool cydSlashSpan(const SegLine& l, int cellW, int cellH, int y, int* x0, int* x1) {
  const int half = l.w / 2;
  const int yLo = (l.y0 < l.y1 ? l.y0 : l.y1) - half;
  const int yHi = (l.y0 > l.y1 ? l.y0 : l.y1) + half;
  if (y < yLo || y > yHi || y < 0 || y >= cellH) return false;
  const float dy = (float)(l.y1 - l.y0);
  const float dx = (float)(l.x1 - l.x0);
  float t = dy != 0.0f ? ((float)y - (float)l.y0) / dy : 0.5f;
  if (t < 0.0f) t = 0.0f;
  if (t > 1.0f) t = 1.0f;
  const float cx = (float)l.x0 + t * dx + 0.5f;  // pixel centre
  const float thick = dy != 0.0f ? (float)l.w * sqrtf(1.0f + (dx / dy) * (dx / dy)) : (float)l.w;
  int a = (int)floorf(cx - thick / 2.0f + 0.5f);
  int b = (int)floorf(cx + thick / 2.0f + 0.5f);
  if (b <= a) b = a + 1;
  if (a < 0) a = 0;
  if (b > cellW) b = cellW;
  if (b <= a) return false;
  *x0 = a;
  *x1 = b;
  return true;
}
