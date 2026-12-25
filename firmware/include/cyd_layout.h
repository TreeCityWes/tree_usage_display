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

// ---- 8-bit RGB to the panel's RGB565. A function, not a macro: as a macro with bare parameters, `v & 0xFF` for
// blue became `v & (0xFF >> 3)`, and every theme the server sent was painted in the wrong colours.
static constexpr uint16_t C565(uint32_t r, uint32_t g, uint32_t b) {
  return (uint16_t)(((r & 0xF8) << 8) | ((g & 0xFC) << 3) | ((b & 0xFF) >> 3));
}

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
#define CYD_FOOT_TIGHT 5
static inline uint8_t cydFooterKind(bool coldStart, bool linkLost, int eligibleFeeds, int alerts, int tight = 0) {
  if (coldStart) return CYD_FOOT_EMPTY;
  if (linkLost) return CYD_FOOT_LINK_LOST;
  if (eligibleFeeds <= 0) return CYD_FOOT_NO_FRESH;
  if (alerts > 0) return CYD_FOOT_ALERTS;
  if (tight > 0) return CYD_FOOT_TIGHT;
  return CYD_FOOT_NOMINAL;
}
// `3 ALERTS`, `1 ALERT`, or just the number when the words do not fit.
static inline void cydAlertText(char* out, size_t n, int alerts, bool words) {
  if (!words) snprintf(out, n, "%d", alerts);
  else snprintf(out, n, "%d ALERT%s", alerts, alerts == 1 ? "" : "S");
}
// The footer exactly as drawn: its kind, the pip count and the right text with its ink. drawFooter draws this
// and labelSig hashes it, so a change the footer does not show (a feed off the page going stale while the text
// stays `NOMINAL`) pushes nothing. severity is cydSeverity's: the worst level among the eligible feeds, or -1
// when none is eligible. ink: 0 `dim`, 1 `warn`, 2 `crit` (LINK LOST is `warn`; alerts take the worst eligible
// level, at least `warn`). `N ALERTS` drops to the bare number when the words miss the room right of the pips.
#define CYD_FOOT_INK_DIM 0
#define CYD_FOOT_INK_WARN 1
#define CYD_FOOT_INK_CRIT 2
struct CydFooterView {
  uint8_t kind;
  uint8_t pips;
  uint8_t ink;
  char text[24];
};
template <typename Measure>
CydFooterView cydFooterView(bool coldStart, bool linkLost, int severity, int alerts, const char* hhmm, int scrW,
                            int screens, int feeds, Measure measure, int tight = 0) {
  CydFooterView v;
  v.kind = cydFooterKind(coldStart, linkLost, severity >= 0 ? 1 : 0, alerts, tight);
  const bool takesCentre = v.kind == CYD_FOOT_LINK_LOST || v.kind == CYD_FOOT_NO_FRESH || v.kind == CYD_FOOT_EMPTY;
  v.pips = (uint8_t)(takesCentre ? 0 : cydPipCount(screens, feeds));
  v.ink = CYD_FOOT_INK_DIM;
  v.text[0] = 0;
  if (v.kind == CYD_FOOT_LINK_LOST) {
    snprintf(v.text, sizeof(v.text), "LINK LOST %s", hhmm ? hhmm : "");
    v.ink = CYD_FOOT_INK_WARN;
  } else if (v.kind == CYD_FOOT_NO_FRESH) {
    snprintf(v.text, sizeof(v.text), "NO FRESH DATA");
  } else if (v.kind == CYD_FOOT_ALERTS) {
    // Room from the pips' right edge (+6) to the right margin; only the number shows if the words miss it.
    const int left = v.pips ? cydPipX(scrW, v.pips, 0) + cydPipsWidth(v.pips) + 6 : scrW / 2;
    cydAlertText(v.text, sizeof(v.text), alerts, true);
    if (measure(v.text) > scrW - CYD_EDGE - left) cydAlertText(v.text, sizeof(v.text), alerts, false);
    v.ink = severity >= 2 ? CYD_FOOT_INK_CRIT : CYD_FOOT_INK_WARN;
  } else if (v.kind == CYD_FOOT_TIGHT) {  // no limit runs out, but `tight` of the feeds only just last
    snprintf(v.text, sizeof(v.text), "%d TIGHT", tight);
    v.ink = CYD_FOOT_INK_WARN;
  } else if (v.kind == CYD_FOOT_NOMINAL) {
    snprintf(v.text, sizeof(v.text), "NOMINAL");
  }
  return v;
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
// Single-unit reset for narrow slots (§3 rule 3): `32M`, `6H`, `3D`. Days from two on: nobody counts in 74 hours.
static inline void cydDurShort(char* out, size_t n, long min) {
  if (min < 0) min = 0;
  if (min < 100) snprintf(out, n, "%ldM", min);
  else if (min < 2880) snprintf(out, n, "%ldH", min / 60);
  else snprintf(out, n, "%ldD", min / 1440);
}
// A run-out (FeedData.eta) without its word: `OUT ~SUN 4AM` as `~SUN 4AM`. A window's code in front stays:
// `W OUT ~SAT 11PM` as `W ~SAT 11PM`.
static inline void cydEtaShort(char* out, size_t n, const char* eta) {
  const char* word = strstr(eta, "OUT ");
  if (word) snprintf(out, n, "%.*s%s", (int)(word - eta), eta, word + 4);
  else snprintf(out, n, "%s", eta);
}
// Where that is still too long: a later day keeps its day (`W ~SAT`), a time today loses its `~` (`5H 10:40PM`).
static inline void cydEtaBrief(char* out, size_t n, const char* eta) {
  cydEtaShort(out, n, eta);
  char* about = strchr(out, '~');
  char* sp = strrchr(out, ' ');
  if (about && sp > about) *sp = 0;
  else if (about) memmove(about, about + 1, strlen(about));
}
// Shorter still, for a face's narrowest column: a time today without its minutes (`5H ~10PM`).
static inline void cydEtaHour(char* out, size_t n, const char* eta) {
  cydEtaShort(out, n, eta);
  char* from = strchr(out, ':');
  if (!from) { cydEtaBrief(out, n, eta); return; }
  char* to = from + 1;
  while (*to >= '0' && *to <= '9') to++;
  memmove(from, to, strlen(to) + 1);
}
// The longest form of a run-out that fits maxW: whole, without its word, brief, by the hour; else "".
template <typename Measure>
void cydEtaFit(char* out, size_t n, const char* eta, int maxW, Measure measure) {
  snprintf(out, n, "%s", eta);
  if (measure(out) <= maxW) return;
  cydEtaShort(out, n, eta);
  if (measure(out) <= maxW) return;
  cydEtaBrief(out, n, eta);
  if (measure(out) <= maxW) return;
  cydEtaHour(out, n, eta);
  if (measure(out) > maxW) out[0] = 0;
}
// The code of the window a run-out belongs to when that is not the fullest one: `5H OUT ~3:44AM` gives `5H`, else "".
static inline void cydEtaKey(char* out, size_t n, const char* eta) {
  const char* word = strstr(eta, " OUT ");
  snprintf(out, n, "%.*s", word ? (int)(word - eta) : 0, eta);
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
// A detail row's right text exactly as drawn (the phone's rowResetText): the state word on every row, else the
// window's short reset (cydDurShort); "" for BAL, an idle window or a missing reset. labelSig hashes this
// string, not the raw minutes, so a minute that leaves the text alone (`3H` at 239 and 238) pushes nothing.
static inline void cydDetailRowText(char* out, size_t n, uint8_t state, const char* k, long resetMin, bool idle) {
  if (n == 0) return;
  if (state != CYD_STATE_NONE) snprintf(out, n, "%s", cydStateWord(state));
  else if (!idle && k && strcmp(k, "BAL") != 0 && resetMin >= 0) cydDurShort(out, n, resetMin);
  else out[0] = 0;
}

// The detail page's windows: one selection for the drawer, labelSig and the phone's detailWindows()
// (tile-layout.ts). The dial takes the worst live window (cydRaDialWindow's rule: the highest percent, idle
// windows skipped, first on ties). With no live window the dial draws as waiting and the first window becomes
// the head: its label and the word `idle` sit in the dial's window-word slot (cydIdleHead). The rows are the
// windows left over, live ones next-worst first, then idle ones, payload order on ties: at most 2, because a feed
// carries at most 3 windows and one is always the dial's or the head. `used / limit` is printed only for a
// one-window feed whose window is live (an idle window's `0 / limit` would read as a reading).
struct CydDetailPick {
  int8_t dial;     // -1: no live window (a waiting feed, or every window idle)
  int8_t head;     // every window idle: the first one, shown in the vacant dial area; else -1
  int8_t rows[2];
  int8_t nRows;
  bool usedLimit;
};
static inline CydDetailPick cydDetailPick(const int* pct, const bool* idle, int n) {
  CydDetailPick p = {-1, -1, {-1, -1}, 0, false};
  if (n > 3) n = 3;
  bool used[3] = {false, false, false};
  for (int i = 0; i < n; i++) {
    if (idle && idle[i]) continue;
    if (p.dial < 0 || pct[i] > pct[p.dial]) p.dial = (int8_t)i;
  }
  if (p.dial >= 0) {
    used[p.dial] = true;
  } else if (n > 0) {
    p.head = 0;
    used[0] = true;
  }
  for (int picked = 0; picked < 2; picked++) {
    int next = -1;
    for (int i = 0; i < n; i++) {
      if (used[i]) continue;
      if (next < 0) {
        next = i;
        continue;
      }
      const bool ii = idle && idle[i], ni = idle && idle[next];
      if (ni != ii ? ni : (!ii && pct[i] > pct[next])) next = i;  // live before idle; among live, the higher percent
    }
    if (next < 0) break;
    used[next] = true;
    p.rows[p.nRows++] = (int8_t)next;
  }
  p.usedLimit = n == 1 && p.dial >= 0;
  return p;
}

// The head of an all-idle feed, in the window-word slot: the window's label and the word `idle` side by side,
// centred on cx, each middle-left at wordCy (the label in the code ink, `idle` in `dim`). The label is the full
// word where the pair fits the slot's 60 px, else the code.
#define CYD_IDLE_WORD "idle"
#define CYD_HEAD_GAP 5
struct CydIdleHead {
  const char* label;
  int16_t labelX, idleX, w;
};
template <typename Measure>
CydIdleHead cydIdleHead(const char* code, int cx, Measure measure) {
  const int idleW = measure(CYD_IDLE_WORD);
  const char* label = cydWindowLabel(code, CYD_WORD_MAX_W - CYD_HEAD_GAP - idleW, measure);
  const int labelW = measure(label);
  const int w = labelW + CYD_HEAD_GAP + idleW;
  const int x0 = cx - w / 2;
  const CydIdleHead h = {label, (int16_t)x0, (int16_t)(x0 + labelW + CYD_HEAD_GAP), (int16_t)w};
  return h;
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
// again when the reason it prints changes (the explanation page and, since 0.8.0, the footer of a muted page).
static inline bool cydLinkLostPush(bool wasUp, bool linkFrameShown, bool reasonChanged) {
  return wasUp || !linkFrameShown || reasonChanged;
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
