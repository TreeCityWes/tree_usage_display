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
#include "touch_navigation.h"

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
// One feed never shows the roster (it pins to its detail page, cydSelectScreen); n < 2 gets the two-feed
// layout only so the call is total.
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

// ---- Durations and quantities.
// Single-unit reset for narrow slots (§3 rule 3): `32M`, `6H`, `3D`.
static inline void cydDurShort(char* out, size_t n, long min) {
  if (min < 0) min = 0;
  if (min < 100) snprintf(out, n, "%ldM", min);
  else if (min < 6000) snprintf(out, n, "%ldH", min / 60);
  else snprintf(out, n, "%ldD", min / 1440);
}
// The full reset form for the status slot (the phone's resetDuration): `2H 14M`, `3D 4H`, `32M`.
static inline void cydDurFull(char* out, size_t n, long min) {
  if (min < 0) min = 0;
  if (min >= 1440) snprintf(out, n, "%ldD %ldH", min / 1440, min % 1440 / 60);
  else if (min >= 60) snprintf(out, n, "%ldH %ldM", min / 60, min % 60);
  else snprintf(out, n, "%ldM", min);
}
// `1234` under 10k, then `12k`. The magnitude only: callers print the sign.
static inline void cydQty(char* out, size_t n, long v) {
  if (v < 0) v = -v;
  if (v < 10000) snprintf(out, n, "%ld", v);
  else snprintf(out, n, "%ldk", v / 1000);
}
// A one-window feed's `used / limit` (`$58 / $100` for a dollar feed). A BAL balance above its budget sends a
// negative used, which prints as `-$50 / $100`, never `$-50`.
static inline void cydUsedLimit(char* out, size_t n, long used, long limit, bool usd) {
  char u[12], l[12];
  cydQty(u, sizeof(u), used);
  cydQty(l, sizeof(l), limit);
  const char* sign = used < 0 ? "-" : "";
  const char* cur = usd ? "$" : "";
  snprintf(out, n, "%s%s%s / %s%s%s", sign, cur, u, limit < 0 ? "-" : "", cur, l);
}

// ---- Window word (detail pages): the full word when it fits its 60 px slot, else the code (windowWord in
// tile-layout.ts).
#define CYD_WORD_MAX_W 60
static inline const char* cydWindowWord(const char* code) {
  if (!strcmp(code, "H")) return "HOUR";
  if (!strcmp(code, "5H")) return "5 HOUR";
  if (!strcmp(code, "D")) return "DAY";
  if (!strcmp(code, "W")) return "WEEK";
  if (!strcmp(code, "M")) return "MONTH";
  if (!strcmp(code, "BAL")) return "BALANCE";
  return code;
}
template <typename Measure>
const char* cydWindowLabel(const char* code, int maxW, Measure measure) {
  const char* word = cydWindowWord(code);
  return measure(word) <= maxW ? word : code;
}

// ---- Status slot (§1): one item, by priority. The state word, the ETA, the dial window's reset in full
// (never for BAL, nor when no reset was sent), then the feed's dollar text. statusItem in tile-layout.ts.
#define CYD_STATUS_NONE 0
#define CYD_STATUS_STATE 1
#define CYD_STATUS_ETA 2
#define CYD_STATUS_RESET 3
#define CYD_STATUS_SPEND 4
// dialCode is null for a waiting feed; dialResetMin is -1 when the payload sent no reset.
static inline uint8_t cydStatusText(char* out, size_t n, uint8_t state, const char* eta, const char* dialCode,
                                    long dialResetMin, const char* pd) {
  const bool bal = dialCode && !strcmp(dialCode, "BAL");
  if (state != CYD_STATE_NONE) {
    snprintf(out, n, "%s", cydStateWord(state));
    return CYD_STATUS_STATE;
  }
  if (eta && eta[0]) {
    snprintf(out, n, "%s", eta);
    return CYD_STATUS_ETA;
  }
  if (dialCode && !bal && dialResetMin >= 0) {
    char d[24];
    cydDurFull(d, sizeof(d), dialResetMin);
    snprintf(out, n, "RESET %s", d);
    return CYD_STATUS_RESET;
  }
  if (pd && pd[0]) {
    snprintf(out, n, "%s %s", pd, bal ? "LEFT" : "SPENT");
    return CYD_STATUS_SPEND;
  }
  if (n) out[0] = 0;
  return CYD_STATUS_NONE;
}

// ---- Detail pages (§3). The dial comes from SEG_DIALS; the rest is the §3 tables.
struct CydDetail {
  int16_t cx, cy, r, ir;
  int16_t nameRight;      // name slot [8, nameRight)
  int16_t nameY4, nameY2; // name top in FONT4, and in FONT2 (same middle: FONT4 is 26 px tall, FONT2 16)
  int16_t digitCx, digitCy;
  uint8_t h2, h3;
  int16_t wordCy;         // window word, middle-centre at (cx, wordCy), 16 px tall, at most 60 px wide
  int16_t statusCy, statusW;
};
static inline CydDetail cydDetail(bool land) {
  const SegDial& s = SEG_DIALS[land ? SEG_DIAL_LANDSCAPE : SEG_DIAL_PORTRAIT];
  if (land) return {s.cx, s.cy, s.r, s.ir, 164, 26, 31, s.digitCx, s.digitCy, s.h2, s.h3, 184, 203, 152};
  return {s.cx, s.cy, s.r, s.ir, 232, 28, 33, s.digitCx, s.digitCy, s.h2, s.h3, 204, 222, 224};
}
// A point on the dial at TFT_eSPI angle deg (0 = 6 o'clock, clockwise; y grows down).
static inline void cydDialPoint(int cx, int cy, float radius, float deg, float* x, float* y) {
  const float a = deg * 3.14159265f / 180.0f;
  *x = (float)cx - radius * sinf(a);
  *y = (float)cy + radius * cosf(a);
}
// A threshold tick's centre line. It is drawn SEG_TICK_W wide with round caps (drawWideLine), so the
// endpoints sit half a width inside r+2 and r+8 and the ink spans exactly r+2 to r+8 (§1).
static inline void cydDialTick(const CydDetail& d, int pct, float* x0, float* y0, float* x1, float* y1) {
  const float deg = segTickDeg(pct);
  const float half = SEG_TICK_W / 2.0f;
  cydDialPoint(d.cx, d.cy, d.r + SEG_TICK_DIAL_IN + half, deg, x0, y0);
  cydDialPoint(d.cx, d.cy, d.r + SEG_TICK_DIAL_OUT - half, deg, x1, y1);
}
// The right edge for a digit group w px wide, middle-centred on cx.
static inline int cydCentredRight(int cx, int w) { return cx - w / 2 + w; }

// Portrait detail: other-window rows (tops at y 246 and 270). Code at x 8, `p%` right-aligned to x 76, a 6 px
// bar at x 84-183, and the single-unit reset (or a state word) right-aligned to x 232.
#define CYD_DP_ROW_TOP 246
#define CYD_DP_ROW_PITCH 24
#define CYD_DP_PCT_RIGHT 76
#define CYD_DP_BAR_X 84
#define CYD_DP_BAR_RIGHT 183
#define CYD_DP_BAR_H 6
#define CYD_DP_TEXT_RIGHT 232
#define CYD_DP_ROW_TEXT_ROOM (CYD_DP_TEXT_RIGHT - CYD_DP_BAR_RIGHT - 4)  // 45
static inline int cydDetailRowTop(int i) { return CYD_DP_ROW_TOP + i * CYD_DP_ROW_PITCH; }
// The end rule: right text wider than the room pulls the bar in to its left edge - 4.
static inline int cydDetailRowBarRight(int rightTextW) {
  if (rightTextW > CYD_DP_ROW_TEXT_ROOM) return CYD_DP_TEXT_RIGHT - rightTextW - 4;
  return CYD_DP_BAR_RIGHT;
}
// Landscape detail: the right column, x 172-312, window blocks with tops at y 62 and 122 (52 px each).
#define CYD_DL_COL_X 172
#define CYD_DL_COL_RIGHT 312
#define CYD_DL_BLOCK_TOP 62
#define CYD_DL_BLOCK_PITCH 60
#define CYD_DL_BLOCK_H 52
#define CYD_DL_BAR_DY 22
#define CYD_DL_BAR_H 8
#define CYD_DL_TEXT_DY 36
static inline int cydDetailBlockTop(int i) { return CYD_DL_BLOCK_TOP + i * CYD_DL_BLOCK_PITCH; }
// Bar lines in the rows sit centred on their 16 px FONT2 line.
static inline int cydLineBarTop(int lineTop, int barH) { return lineTop + (16 - barH) / 2; }

// The other windows for the detail rows: every window but the dial's, next-worst first, payload order on ties
// (rowWindows in tile-layout.ts). At most 2 (a feed carries at most 3 windows). Returns the count.
static inline int cydDetailRows(const int* pct, int n, int* out) {
  if (n > 3) n = 3;
  const int dial = cydDialWindow(pct, n);
  bool used[3] = {false, false, false};
  if (dial >= 0) used[dial] = true;
  int count = 0;
  for (int picked = 0; picked < 2; picked++) {
    int next = -1;
    for (int i = 0; i < n; i++) {
      if (!used[i] && (next < 0 || pct[i] > pct[next])) next = i;
    }
    if (next < 0) break;
    used[next] = true;
    out[count++] = next;
  }
  return count;
}

// ---- Screens and detail selection (§3). Screen 0 is the roster; screen 1 + i is feed i's detail page.
// With one feed the roster is skipped and the display pins to that feed's detail page.
static inline bool cydRosterShown(int feeds) { return feeds != 1; }
// The screen after a poll replaced the feed list. onDetail and oldId (with oldIndex as the fallback for a
// payload without ids) describe the page that was showing. The selected detail page follows its feed id; if
// that feed is gone, back to the roster, or to the only detail page when one feed remains. Ids should be unique;
// if one repeats, the old position wins when it still carries the id, and an ambiguous move goes to the roster.
static inline int cydSelectScreen(bool onDetail, const char* oldId, int oldIndex, const char* const* ids, int n) {
  if (n <= 0) return 0;
  if (n == 1) return 1;
  if (!onDetail) return 0;
  if (oldId && oldId[0]) {
    if (oldIndex >= 0 && oldIndex < n && ids[oldIndex] && !strcmp(ids[oldIndex], oldId)) return 1 + oldIndex;
    int found = -1;
    for (int i = 0; i < n; i++) {
      if (!ids[i] || strcmp(ids[i], oldId) != 0) continue;
      if (found >= 0) return 0;  // two matches, neither at the old position
      found = i;
    }
    return found >= 0 ? 1 + found : 0;
  }
  return oldIndex >= 0 && oldIndex < n ? 1 + oldIndex : 0;
}
// BOOT and tap: roster, then each feed's detail, then home. One feed stays pinned.
static inline int cydNextScreen(int screen, int feeds) {
  if (feeds == 1) return 1;
  return nextUsageScreen(screen, 1, feeds);
}

// ---- Frame mode. With the link down, a last good payload re-renders muted; without one, cold start.
#define CYD_FRAME_LIVE 0
#define CYD_FRAME_MUTED 1
#define CYD_FRAME_COLD 2
static inline uint8_t cydFrameMode(bool linkUp, bool haveGood) {
  if (linkUp) return CYD_FRAME_LIVE;
  return haveGood ? CYD_FRAME_MUTED : CYD_FRAME_COLD;
}
// Whether a failed poll pushes a frame: once per transition (or when nothing link-lost is on screen yet), and
// on cold start again when the reason it prints changes (a static label, §4 buffer rule 5).
static inline bool cydLinkLostPush(bool wasUp, bool linkFrameShown, bool cold, bool reasonChanged) {
  return wasUp || !linkFrameShown || (cold && reasonChanged);
}

// ---- Backlight (§3 quiet hours). Duties are 0-255.
#define CYD_BL_FADE_MS 1500  // into quiet hours (and back to dark when a wake ends)
#define CYD_BL_TIER_MS 400   // every other change
// Quiet hours override everything: dark, or lowDuty during a BOOT wake. Otherwise the ambient tier, with
// medDuty as a floor in demo.
static inline uint8_t cydBacklightTarget(bool quiet, bool woken, bool demo, uint8_t tierDuty, uint8_t lowDuty,
                                         uint8_t medDuty) {
  if (quiet) return woken ? lowDuty : 0;
  if (demo && tierDuty < medDuty) return medDuty;
  return tierDuty;
}
static inline uint32_t cydBacklightRampMs(bool quiet, uint8_t target) {
  return quiet && target == 0 ? CYD_BL_FADE_MS : CYD_BL_TIER_MS;
}
// A linear duty ramp, sampled from the loop: no tween engine. Rollover-safe.
struct CydRamp {
  uint8_t from, to;
  uint32_t startMs, durMs;
};
static inline uint8_t cydRampAt(const CydRamp& r, uint32_t nowMs) {
  const uint32_t t = nowMs - r.startMs;
  if (r.durMs == 0 || t >= r.durMs) return r.to;
  const int32_t span = (int32_t)r.to - (int32_t)r.from;
  return (uint8_t)((int32_t)r.from + span * (int32_t)t / (int32_t)r.durMs);
}
// Retarget from wherever the ramp is now. The same target leaves a running ramp alone.
static inline void cydRampTo(CydRamp& r, uint8_t target, uint32_t nowMs, uint32_t durMs) {
  if (target == r.to) return;
  r.from = cydRampAt(r, nowMs);
  r.to = target;
  r.startMs = nowMs;
  r.durMs = durMs;
}
// Retire a finished ramp (call every loop pass). Otherwise, 2^32 ms after it started, nowMs - startMs would
// wrap back inside durMs and the old ramp would play again.
static inline void cydRampSettle(CydRamp& r, uint32_t nowMs) {
  if (r.durMs != 0 && nowMs - r.startMs >= r.durMs) {
    r.from = r.to;
    r.durMs = 0;
  }
}

// ---- Quiet-hours wake (§3): BOOT or a tap lights the panel at BL_LOW for 30 s. The wake is an explicit flag
// cleared by elapsed time, so a stale deadline can never read as "future" after millis() passes 2^31.
#define CYD_WAKE_MS 30000UL
static inline bool cydWakeOver(uint32_t nowMs, uint32_t startMs) { return nowMs - startMs >= CYD_WAKE_MS; }
