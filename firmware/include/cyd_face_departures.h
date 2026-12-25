// Departures on the CYD: a split-flap station board, one service per feed.
// Mirrored by src/lib/cyd-faces/departures.ts; both print firmware/tests/golden/face_departures.txt.
//
// The phone's grammar (src/lib/faces/departures-layout.ts) in three row shapes:
//   one line   landscape, 6 feeds or more: name, mark and status, time to reset, percent.
//   two lines  name over mark, status and reset; the percent flaps span both.
//   tall       up to 4 feeds: larger name flaps across the row, larger percent, the other windows printed.
// Percent, name, window code, reset (a balance's money) and status are flaps; the sign, the mark, the other windows
// and the projected fill time are printed. The status word and its mark carry the level: disc ON TIME, triangle BUSY,
// diamond LAST CALL (CLOSING in seven cells), barred square CLOSED at the limit, ring for no live reading.
//
// Motion: when a payload changes a row, only the cells whose character changed turn, forward round the drum, at most
// CYD_FLAP_FLIPS characters each. A turn is three 33 ms steps: the upper leaf edge-on, the lower leaf edge-on, the
// character. Rows start CYD_FLAP_ROW_MS apart, so however much changes, few rows turn in one step. The flaps are
// driven by main.cpp's step loop (cydFlapsStart, cydFlapsStep), which pushes only the cells that turned.
#pragma once
#include "cyd_face_kit.h"

#define CYD_FLAP_STEP_MS 33
#define CYD_FLAP_FLIPS 3
#define CYD_FLAP_ROW_MS 99
#define CYD_BOARD_CELLS 41  // a row's flaps, all groups, at their longest: 19 + 3 + 7 + 9 + 3

#define CYD_FLAP_NAME 0
#define CYD_FLAP_WIN 1
#define CYD_FLAP_NEXT 2
#define CYD_FLAP_STATUS 3
#define CYD_FLAP_PCT 4
#define CYD_FLAP_GROUPS 5

static const char* const CYD_DRUM = " ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789$.,:~+-/&()";
static const char* const CYD_DIGIT_DRUM = " 0123456789-";

struct CydFlapGroup {
  int16_t x, y;
  uint8_t cells, w, h;  // 0 cells: the row has no such group; a cell's body, 1 px (S, M) or 2 px (figure) apart
  uint8_t gap, kind;    // kind: 0 S, 1 M, 2 L, 3 figure
  uint8_t first;        // the group's offset in the row's characters
};
struct CydBoardRow {
  CydRect row;
  CydFlapGroup g[CYD_FLAP_GROUPS];
  int16_t markX, markY, signX, signY;
  int16_t noteX, noteY, noteW, notes;
};

// Each group's offset in the row's characters, at the most cells it has in any row shape.
static const uint8_t CYD_FLAP_FIRST[CYD_FLAP_GROUPS] = {0, 19, 22, 29, 38};
static inline CydFlapGroup cydFlapGroup(int group, int kind, int x, int y, int cells) {
  static const uint8_t W[3] = {10, 15, 18}, H[3] = {15, 23, 31};
  CydFlapGroup g = {(int16_t)x, (int16_t)y, (uint8_t)cells, W[kind], H[kind], 1, (uint8_t)kind, CYD_FLAP_FIRST[group]};
  return g;
}
static inline int cydFlapGroupW(const CydFlapGroup& g) { return g.cells ? g.cells * (g.w + g.gap) - g.gap : 0; }

static inline CydBoardRow cydBoardRow(const CydRect& box, int n, int i) {
  CydBoardRow o;
  memset(&o, 0, sizeof(o));
  const int y0 = box.y + i * box.h / n, y1 = box.y + (i + 1) * box.h / n, x = box.x, w = box.w;
  const int rh = box.h / n, sign = 11;
  const bool land = box.w > box.h;
  o.row = CydRect{(int16_t)x, (int16_t)y0, (int16_t)w, (int16_t)(y1 - y0)};
  if (land && rh < 34) {
    const int y = y0 + (rh - 21) / 2, s = y + 3;
    o.g[CYD_FLAP_NAME] = cydFlapGroup(CYD_FLAP_NAME, 0, x, s, 11);
    o.g[CYD_FLAP_NEXT] = cydFlapGroup(CYD_FLAP_NEXT, 0, x + 216, s, 4);
    o.markX = (int16_t)(x + 124);
    o.markY = (int16_t)(s + 3);
    o.g[CYD_FLAP_STATUS] = cydFlapGroup(CYD_FLAP_STATUS, 0, x + 135, s, 7);
    o.g[CYD_FLAP_PCT] = CydFlapGroup{(int16_t)(x + 262), (int16_t)y, 3, 13, 21, 1, 1, CYD_FLAP_FIRST[CYD_FLAP_PCT]};
    o.signX = (int16_t)(x + 305);
    o.signY = (int16_t)(y + 2);
    return o;
  }
  if (rh < 60) {
    const bool note = rh >= 47;
    const int y = y0 + (rh - 31 - (note ? 13 : 0)) / 2, px = x + w - sign - 2 - 56;
    o.g[CYD_FLAP_NAME] = cydFlapGroup(CYD_FLAP_NAME, 0, x, y, land ? 18 : 15);
    if (land) o.g[CYD_FLAP_WIN] = cydFlapGroup(CYD_FLAP_WIN, 0, px - 4 - 32, y, 3);
    o.markX = (int16_t)x;
    o.markY = (int16_t)(y + 16 + 3);
    o.g[CYD_FLAP_STATUS] = cydFlapGroup(CYD_FLAP_STATUS, 0, x + 11, y + 16, 9);
    o.g[CYD_FLAP_NEXT] = land ? cydFlapGroup(CYD_FLAP_NEXT, 0, px - 4 - 76, y + 16, 7)
                                : cydFlapGroup(CYD_FLAP_NEXT, 0, px - 3 - 43, y + 16, 4);
    o.g[CYD_FLAP_PCT] = cydFlapGroup(CYD_FLAP_PCT, 2, px, y, 3);
    o.signX = (int16_t)(px + 58);
    o.signY = (int16_t)(y + 3);
    if (note) {
      o.noteX = (int16_t)(x + 1);
      o.noteY = (int16_t)(y + 34);
      o.noteW = (int16_t)(w - 2);
      o.notes = 1;
    }
    return o;
  }
  const int pad = rh < 66 ? 0 : rh < 90 ? 2 : 4, room = rh - 2 * pad - 26;
  CydFlapGroup pct = cydFlapGroup(CYD_FLAP_PCT, 2, 0, 0, 3);
  if (room >= 46) {
    // As tall as the row allows, but the status word keeps its nine cells beside it.
    const int cap = cydKitMin(cydKitMin(room - 10, 64), (((w - sign - 3 - 112) / 3) - 8) * 10 / 6);
    pct = CydFlapGroup{0, 0, 3, (uint8_t)(cap * 6 / 10 + 6), (uint8_t)(cap + 10), 2, 3, CYD_FLAP_FIRST[CYD_FLAP_PCT]};
  }
  const int y = y0 + cydKitMax(pad, (rh - 26 - cydKitMax(pct.h, 64)) / 2), lower = y + 26;
  o.g[CYD_FLAP_NAME] = cydFlapGroup(CYD_FLAP_NAME, 1, x, y, cydKitMin(19, (w + 1) / 16));
  pct.y = (int16_t)lower;
  pct.x = (int16_t)(x + w - sign - 2 - cydFlapGroupW(pct));
  o.g[CYD_FLAP_PCT] = pct;
  o.signX = (int16_t)(x + w - sign);
  o.signY = (int16_t)(lower + 3);
  o.markX = (int16_t)x;
  o.markY = (int16_t)(lower + 3);
  o.g[CYD_FLAP_STATUS] = cydFlapGroup(CYD_FLAP_STATUS, 0, x + 11, lower, 9);
  const int left = pct.x - 3 - x;
  int next = lower + 18;
  if (left >= 164) {  // status and reset share a line
    const int cells = left >= 197 ? 7 : 4;
    o.g[CYD_FLAP_NEXT] = cydFlapGroup(CYD_FLAP_NEXT, 0, x + left - (cells * 11 - 1), lower, cells);
  } else {
    o.g[CYD_FLAP_WIN] = cydFlapGroup(CYD_FLAP_WIN, 0, x, next, 3);
    o.g[CYD_FLAP_NEXT] = cydFlapGroup(CYD_FLAP_NEXT, 0, x + 37, next, cydKitMin(7, (left - 37 + 1) / 11));
    next += 18;
  }
  o.noteX = (int16_t)(x + 1);
  o.noteY = (int16_t)(next + 1);
  o.noteW = (int16_t)(left - 1);
  o.notes = (int16_t)cydKitMin(3, (y0 + rh - next + 1) / 14);
  return o;
}

// ---- What the board says ---------------------------------------------------------
#define CYD_MARK_DISC 0
#define CYD_MARK_TRIANGLE 1
#define CYD_MARK_DIAMOND 2
#define CYD_MARK_BARRED 3
#define CYD_MARK_RING 4
struct CydBoardStatus {
  const char* word;
  uint8_t mark, tone;  // tone: 0 ok, 1 warn, 2 crit, 3 quiet
};
// A plan that runs out before it resets says so in place of both: OUT IN 2H, or 5H OUT IN 2H for another limit.
static inline CydBoardStatus cydBoardStatus(const CydFaceFeed& f, bool linkUp, int cells) {
  const CydFaceWin* w = cydKitLead(f);
  if (!f.nW) return CydBoardStatus{"WAITING", CYD_MARK_RING, 3};
  if (!linkUp) return CydBoardStatus{"NO LINK", CYD_MARK_RING, 3};
  if (*cydStateWord(f.state)) return CydBoardStatus{cydStateWord(f.state), CYD_MARK_RING, 3};
  if (!w) return CydBoardStatus{"IDLE", CYD_MARK_RING, 3};
  if (w->pct >= 100) return CydBoardStatus{"CLOSED", CYD_MARK_BARRED, 2};
  if (*cydFaceEta(f) && f.em >= 0) {
    static const char* const KEYS[] = {"H", "5H", "D", "W", "M"};
    static const char* const LONG[] = {"H OUT IN", "5H OUT IN", "D OUT IN", "W OUT IN", "M OUT IN"};
    static const char* const SHORT[] = {"H OUT", "5H OUT", "D OUT", "W OUT", "M OUT"};
    char key[6];
    cydEtaKey(key, sizeof(key), f.eta);
    const char* word = "OUT IN";
    for (int i = 0; i < 5; i++)
      if (!strcmp(key, KEYS[i])) word = cells >= 9 ? LONG[i] : SHORT[i];
    return CydBoardStatus{word, (uint8_t)(f.ol >= 2 ? CYD_MARK_DIAMOND : CYD_MARK_TRIANGLE), (uint8_t)(f.ol >= 2 ? 2 : 1)};
  }
  if (w->lv >= 2) return CydBoardStatus{cells >= 9 ? "LAST CALL" : "CLOSING", CYD_MARK_DIAMOND, 2};
  if (w->lv == 1 || *cydFaceEta(f)) return CydBoardStatus{"BUSY", CYD_MARK_TRIANGLE, 1};
  return CydBoardStatus{"ON TIME", CYD_MARK_DISC, 0};
}
static inline void cydBoardPut(char* row, const CydFlapGroup& g, const char* s, bool right) {
  if (!g.cells) return;
  const int len = cydKitMin((int)strlen(s), g.cells);
  memcpy(row + g.first + (right ? g.cells - len : 0), s, len);
}
// The row's characters, group by group. Cells no group uses stay spaces.
static inline void cydBoardText(const CydBoardRow& b, const CydFaceFeed& f, bool linkUp, char* row) {
  memset(row, ' ', CYD_BOARD_CELLS);
  const CydFaceWin* w = cydKitLead(f);
  char s[24];
  cydKitFitCells(f.name, b.g[CYD_FLAP_NAME].cells, s, sizeof(s));
  cydBoardPut(row, b.g[CYD_FLAP_NAME], s, false);
  if (w) cydBoardPut(row, b.g[CYD_FLAP_WIN], w->k, false);
  if (w && w->pct < 100) cydKitOut(f, s, sizeof(s));
  else s[0] = 0;
  if (!*s) cydKitNext(f, w, s, sizeof(s));
  if (*s == '$') {
    char m[24];
    cydKitMoneyCells(s, b.g[CYD_FLAP_NEXT].cells, m, sizeof(m));
    strcpy(s, m);
  }
  if ((int)strlen(s) <= b.g[CYD_FLAP_NEXT].cells) cydBoardPut(row, b.g[CYD_FLAP_NEXT], s, true);
  cydBoardPut(row, b.g[CYD_FLAP_STATUS], cydBoardStatus(f, linkUp, b.g[CYD_FLAP_STATUS].cells).word, false);
  if (w) snprintf(s, sizeof(s), "%d", cydKitPct(w->pct));
  else snprintf(s, sizeof(s), "--");
  cydBoardPut(row, b.g[CYD_FLAP_PCT], s, true);
}

// ---- Turning ---------------------------------------------------------------------
struct CydFlap {
  char from, to;
  uint8_t phase;  // 0 upper leaf edge-on, 1 lower leaf edge-on, 2 at rest on `to`
};
static inline int cydDrumAt(const char* drum, char c) {
  const char* p = c ? strchr(drum, c) : nullptr;
  return p ? (int)(p - drum) : -1;
}
// How many characters a cell shows on its way: the drum turns one way, and a long turn skips to the last few.
static inline int cydFlapTurns(const char* drum, char was, char to) {
  if (was == to) return 0;
  const int a = cydDrumAt(drum, was), b = cydDrumAt(drum, to), len = (int)strlen(drum);
  if (b < 0) return 1;
  const int turn = a < 0 ? len : (b - a + len) % len;
  return cydKitMin(turn, CYD_FLAP_FLIPS);
}
static inline char cydFlapChar(const char* drum, char to, int turns, int k) {
  const int b = cydDrumAt(drum, to), len = (int)strlen(drum);
  return b < 0 ? to : drum[(b - (turns - 1 - k) + len) % len];
}
// The cell `ms` after its row began to turn.
static inline CydFlap cydFlapAt(const char* drum, char was, char to, int32_t ms) {
  const int turns = cydFlapTurns(drum, was, to);
  if (!turns) return CydFlap{to, to, 2};
  if (ms < 0) return CydFlap{was, was, 2};
  const int step = ms / CYD_FLAP_STEP_MS;
  if (step >= 3 * turns) return CydFlap{to, to, 2};
  const int k = step / 3;
  const char b = cydFlapChar(drum, to, turns, k);
  return CydFlap{k ? cydFlapChar(drum, to, turns, k - 1) : was, b, (uint8_t)(step % 3)};
}

// The board as last drawn, and the turn in progress. One board, so one static record (about 800 bytes, no heap).
struct CydFlaps {
  char was[8][CYD_BOARD_CELLS], now[8][CYD_BOARD_CELLS];
  uint32_t t0;
  int32_t at;  // ms since t0 that the panel shows
  uint8_t n;
  bool busy;
};
static inline CydFlaps& cydFlaps() {
  static CydFlaps s;
  return s;
}
// End a turn where it was going. True when one was running (the panel then needs a render).
static inline bool cydFlapsLand() {
  const bool was = cydFlaps().busy;
  cydFlaps().busy = false;
  return was;
}
// The payload changed under a drawn board: turn from the characters on the panel to the new ones.
static inline void cydFlapsStart(const CydRect& box, const CydFaceFeed* f, int n, bool linkUp, uint32_t nowMs) {
  CydFlaps& s = cydFlaps();
  const bool same = s.n == n && n > 0 && n <= 8;
  s.busy = false;
  if (!same) return;
  memcpy(s.was, s.now, sizeof(s.was));
  for (int i = 0; i < n; i++) {
    cydBoardText(cydBoardRow(box, n, i), f[i], linkUp, s.now[i]);
    if (memcmp(s.was[i], s.now[i], CYD_BOARD_CELLS)) s.busy = true;
  }
  s.t0 = nowMs;
  s.at = 0;
}
// Advance to nowMs. add(CydRect) gets one rect per group whose cells look different now: at most 40 for 8 rows.
template <typename Add>
static void cydFlapsStep(const CydRect& box, uint32_t nowMs, Add add) {
  CydFlaps& s = cydFlaps();
  if (!s.busy) return;
  const int32_t at = (int32_t)(nowMs - s.t0);
  bool more = false;
  for (int i = 0; i < s.n; i++) {
    if (!memcmp(s.was[i], s.now[i], CYD_BOARD_CELLS)) continue;
    const int32_t a = s.at - i * CYD_FLAP_ROW_MS, b = at - i * CYD_FLAP_ROW_MS;
    if (b < 3 * CYD_FLAP_FLIPS * CYD_FLAP_STEP_MS) more = true;
    const CydBoardRow r = cydBoardRow(box, s.n, i);
    for (int k = 0; k < CYD_FLAP_GROUPS; k++) {
      const CydFlapGroup& g = r.g[k];
      const char* drum = k == CYD_FLAP_PCT ? CYD_DIGIT_DRUM : CYD_DRUM;
      int lo = -1, hi = -1;
      for (int c = 0; c < g.cells; c++) {
        const char from = s.was[i][g.first + c], to = s.now[i][g.first + c];
        if (from == to) continue;
        const CydFlap p = cydFlapAt(drum, from, to, a), q = cydFlapAt(drum, from, to, b);
        if (p.from == q.from && p.to == q.to && p.phase == q.phase) continue;
        if (lo < 0) lo = c;
        hi = c;
      }
      if (lo >= 0)
        add(CydRect{(int16_t)(g.x + lo * (g.w + g.gap)), g.y, (int16_t)((hi - lo + 1) * (g.w + g.gap) - g.gap), g.h});
    }
  }
  s.at = at;
  s.busy = more;
}

// ---- Drawing ---------------------------------------------------------------------
template <typename D>
static void cydFlapGlyph(D& dev, const CydFlapGroup& g, char ch, int x, int y0, int y1, uint16_t ink) {
  if (ch == ' ' || y1 <= y0) return;
  const CydRect clip = {(int16_t)x, (int16_t)y0, (int16_t)g.w, (int16_t)(y1 - y0)};
  if (g.kind == 3) {
    // Figures are not clipped by rows elsewhere, so clip here: a leaf shows half of one.
    const CydGlyph* q = cydGlyph(CYD_FONT_XN, ch);
    if (!q) return;
    const int cap = g.h - 10, ink0 = cydKitInkW(CYD_FONT_XN, ch), full = cydKitInkW(CYD_FONT_XN, '0');
    const int gw = cydKitMin(g.w - 6, cydKitMax(1, ink0 * (g.w - 6) / full)), gx = x + (g.w - gw) / 2, gy = g.y + 5;
    int lo = 255;
    for (int i = 0; i < q->n; i++) lo = cydKitMin(lo, CYD_FONT_XN.rect[q->first + i][0]);
    for (int i = 0; i < q->n; i++) {
      const uint8_t* r = CYD_FONT_XN.rect[q->first + i];
      const int a = gx + (r[0] - lo) * gw / ink0, b = gx + (r[0] + r[2] - lo) * gw / ink0;
      const int c = cydKitMax(y0, gy + cydKitMin(r[1], CYD_FONT_XN.cap) * cap / CYD_FONT_XN.cap);
      const int d = cydKitMin(y1, gy + cydKitMin(r[1] + r[3], CYD_FONT_XN.cap) * cap / CYD_FONT_XN.cap);
      if (b > a && d > c) dev.fillRect(a, c, b - a, d - c, ink);
    }
    return;
  }
  const CydGlyphFont& f = g.kind == 0 ? CYD_FONT_S : g.kind == 1 ? CYD_FONT_M : CYD_FONT_L;
  const CydGlyph* q = cydGlyph(f, ch);
  if (!q) return;
  int lo = 255, hi = 0;
  for (int i = 0; i < q->n; i++) {
    const uint8_t* r = f.rect[q->first + i];
    lo = cydKitMin(lo, r[0]);
    hi = cydKitMax(hi, r[0] + r[2]);
  }
  cydKitGlyph(dev, f, ch, x + (g.w + 1 - (hi - lo)) / 2 - lo, g.y + (g.h - f.cap) / 2, clip, ink);
}

template <typename D>
static void cydFlapGroupDraw(D& dev, const CydFlapGroup& g, const char* was, const char* now, int32_t ms, const char* drum,
                             uint16_t ink, uint16_t body, const CydFaceInk& k) {
  const int w = cydFlapGroupW(g), mid = g.y + g.h / 2;
  if (!g.cells || !cydKitSees(dev, g.x, g.y, w, g.h, 0)) return;
  dev.fillRect(g.x, g.y, w, g.h, body);
  for (int c = 1; c < g.cells; c++) dev.fillRect(g.x + c * (g.w + g.gap) - g.gap, g.y, g.gap, g.h, k.bg);
  // The hinge crosses the large characters; an 11 or 17 px one would lose its middle bar, so there it runs behind.
  if (g.kind < 2) dev.fillRect(g.x, mid, w, 1, k.bg);
  for (int c = 0; c < g.cells; c++) {
    const int x = g.x + c * (g.w + g.gap);
    if (!cydKitSees(dev, x, g.y, g.w, g.h, 0)) continue;
    const CydFlap p = was ? cydFlapAt(drum, was[g.first + c], now[g.first + c], ms) : CydFlap{now[g.first + c], now[g.first + c], 2};
    if (p.phase == 2) {
      cydFlapGlyph(dev, g, p.to, x, g.y, g.y + g.h, ink);
      continue;
    }
    cydFlapGlyph(dev, g, p.to, x, g.y, mid, ink);
    cydFlapGlyph(dev, g, p.from, x, mid, g.y + g.h, ink);
    // The leaf, nearly edge-on: above the hinge on its way down, then below it.
    dev.fillRect(x, p.phase ? mid + 1 : mid - g.h / 4, g.w, g.h / 4, k.dim);
  }
  if (g.kind >= 2) dev.fillRect(g.x, mid, w, 1, k.bg);
}

// A 9 px mark.
template <typename D>
static void cydBoardMark(D& dev, uint8_t mark, int x, int y, uint16_t ink, uint16_t bg) {
  if (mark == CYD_MARK_TRIANGLE || mark == CYD_MARK_DIAMOND) {
    cydKitLevelMark(dev, mark == CYD_MARK_DIAMOND ? 2 : 1, x, y, 9, ink);
  } else if (mark == CYD_MARK_BARRED) {
    dev.fillRect(x, y, 9, 9, ink);
    dev.fillRect(x + 2, y + 3, 5, 3, bg);
  } else {
    cydKitDisc(dev, x + 4, y + 4, 4, ink);
    if (mark == CYD_MARK_RING) cydKitDisc(dev, x + 4, y + 4, 2, bg);
  }
}

template <typename D>
static void cydBoardFeed(D& dev, const CydBoardRow& r, const CydFaceFeed& f, const char* was, const char* now, int32_t ms,
                         const CydFaceInk& ink) {
  if (!cydKitSees(dev, r.row.x, r.row.y, r.row.w, r.row.h, 0)) return;
  const CydFaceWin* w = cydKitLead(f);
  const bool muted = cydFaceMuted(f, ink);
  const uint16_t body = dev.alphaBlend(112, ink.line, ink.panel), text = cydFaceTextInk(ink);
  const CydBoardStatus st = cydBoardStatus(f, ink.linkUp, r.g[CYD_FLAP_STATUS].cells);
  const uint16_t tone = st.tone == 3 ? ink.dim : cydFaceLevelInk(ink, st.tone, false);
  const uint16_t num = !w || muted ? ink.dim : w->lv ? cydFaceLevelInk(ink, w->lv, false) : text;
  const uint16_t inks[CYD_FLAP_GROUPS] = {text, muted ? ink.dim : ink.accent, muted ? ink.dim : w && w->pct < 100 && f.em >= 0 && *cydFaceEta(f) ? tone : text, tone, num};
  for (int k = 0; k < CYD_FLAP_GROUPS; k++)
    cydFlapGroupDraw(dev, r.g[k], was, now, ms, k == CYD_FLAP_PCT ? CYD_DIGIT_DRUM : CYD_DRUM, inks[k], body, ink);
  if (w) cydKitText(dev, CYD_FONT_S, "%", r.signX, r.signY, num);
  cydBoardMark(dev, st.mark, r.markX, r.markY, tone, ink.bg);

  // Printed: the other windows, then when the worst one fills. One line takes both if they fit.
  int x = r.noteX, line = 0;
  const int end = r.noteX + r.noteW;
  auto put = [&](const char* a, uint16_t ai, const char* b, uint16_t bi) {
    const int aw = *a ? cydKitWidth(CYD_FONT_S, a) + 4 : 0, all = aw + cydKitWidth(CYD_FONT_S, b);
    if (x > r.noteX && x + all > end) {
      x = r.noteX;
      line++;
    }
    if (line >= r.notes || x + all > end) return;
    const int y = r.noteY + 14 * line;
    cydKitText(dev, CYD_FONT_S, a, x, y, ai);
    cydKitText(dev, CYD_FONT_S, b, x + aw, y, bi);
    x += all + 12;
  };
  char s[12];
  for (int k = 0; k < f.nW && k < 3; k++) {
    const CydFaceWin& o = f.w[k];
    if (&o == w) continue;
    if (o.idle) snprintf(s, sizeof(s), "IDLE");
    else snprintf(s, sizeof(s), "%d%%", cydKitPct(o.pct));
    put(o.k, muted ? ink.dim : ink.accent, s, o.idle || muted ? ink.dim : o.lv ? cydFaceLevelInk(ink, o.lv, false) : text);
  }
  if (w && *cydFaceEta(f)) put("", ink.dim, f.eta, cydFaceEtaInk(ink, f));
}

template <typename D>
void cydFaceDepartures(D& dev, const CydRect& box, const CydFaceFeed* f, int n, const CydFaceInk& ink) {
  if (n <= 0 || !f) return;
  if (n > 8) n = 8;
  CydFlaps& s = cydFlaps();
  s.n = (uint8_t)n;
  for (int i = 0; i < n; i++) {
    const CydBoardRow r = cydBoardRow(box, n, i);
    cydBoardText(r, f[i], ink.linkUp, s.now[i]);
    cydBoardFeed(dev, r, f[i], s.busy ? s.was[i] : nullptr, s.now[i], s.at - i * CYD_FLAP_ROW_MS, ink);
  }
}
