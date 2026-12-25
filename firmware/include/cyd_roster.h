// CYD roster layout A, "full-width rows" (design-council/day8-band/redesign-brief.md): one row per feed,
// rows stretched to fill the content area, every window of the feed side by side (code, bar, percent), and
// the soonest reset beside the name (portrait) or under it (landscape). The pure arithmetic only, free of
// TFT_eSPI, so a host test can check it (firmware/tests/cyd_roster_test.cpp). main.cpp does the drawing.
//
// The simplest use is cydRaLayout() at the bottom of this file: it runs the steps below for every row and
// returns the finished texts and pixels. It is also what the golden table checks
// (firmware/tests/golden/roster_a.txt). The phone preview's src/lib/roster-layout.ts must produce the same
// table, so change both together and regenerate the file with `cyd_roster_test --write <path>`.
//
// The steps, per full render of the roster:
//   1. CydRaPage p = cydRaPage(scrW, scrH, feedCount, 2);
//   2. each feed: its CydRaWin list, cydRaStatusText(..., p, ...) and statusW[i] = textWidth(status, 2);
//      the RESET word is page-wide (p.resetWord): if some reset rows got it and some did not, clear it and redo 2;
//   3. cydRaChooseFont(...) == 4: p = cydRaPage(scrW, scrH, feedCount, 4) (the status texts stay valid). If the
//      word is what cost FONT4 (plain statuses would get it), clear it, redo 2, and take FONT4; then if the word
//      cuts a name the plain status leaves whole, clear it and redo 2 (cydRaLayout does all of this);
//   4. each row: cydRaRow, cydRaSepY, cydRaInnerTop; statusW[i] = cydRaStatusKept(p, nameW, statusW[i]) (0 =
//      draw no status); the name at (p.nameX, top + p.nameDy) in p.font, fitted to cydRaNameRoom(p, statusW[i]);
//      the status at (p.statusX, top + p.statusDy), right-aligned when
//      p.statusRight; and window k of m at cydRaSlot(p, k, m, code, pct, textWidth2).
#pragma once
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "cyd_layout.h"
#include "cyd_motion.h"

// ---- Constants --------------------------------------------------------------------------------------------
#define CYD_RA_FEEDS_MIN 2      // one feed pins to its detail page (cydRosterShown)
#define CYD_RA_FEEDS_MAX 8      // MAX_FEEDS
#define CYD_RA_WINS_MAX 3       // a feed carries at most 3 windows
#define CYD_RA_SEP_H 1          // the faint `panel` separator: the first pixel row of every row after the first
#define CYD_RA_FONT2_H 16       // FONT2 cell (caps and digits ink rows 3-12, any glyph rows 1-15)
#define CYD_RA_FONT4_H 26       // FONT4 cell
#define CYD_RA_FONT4_SLACK 6    // FONT4 names need the two lines plus 6 px (pads and gap of at least 2 each)
#define CYD_RA_TIGHT_PITCH 13   // landscape: the status line 13 px under a FONT2 name, cells overlapping 3 px
#define CYD_RA_TIGHT_H (CYD_RA_TIGHT_PITCH + CYD_RA_FONT2_H)  // 29: the tight stack's cell span
#define CYD_RA_P_GAP_MAX 12     // portrait: the most space between the name line and the window line
#define CYD_RA_L_GAP_MAX 6      // landscape: the most space between the name and the status line
#define CYD_RA_L_NAME_W 84      // landscape name/status column: x 8-92
#define CYD_RA_COL_GAP 6        // name to status (portrait), name column to the windows (landscape)
#define CYD_RA_BESIDE_GAP 4     // landscape short rows: name to the status in the name column
#define CYD_RA_P_STATUS_W 104   // portrait: the status text's room at the right of the name line
#define CYD_RA_L_BESIDE_STATUS_W 44  // landscape short rows: the status's room in the name column
#define CYD_RA_SLOT_GAP 6       // between window slots
#define CYD_RA_CODE_GAP 2       // window code to its bar (2, so a landscape 3-window `5H` + `100%` slot keeps 11 px)
#define CYD_RA_PCT_GAP 3        // bar to its percent
#define CYD_RA_BAR_MIN_W 11     // 4 cells of 2 px: the code column gives way before a bar goes shorter
#define CYD_RA_CELL_MIN 2       // bar cells are at least 2 px wide (1 px gaps, SEG_BAR_GAP)
#define CYD_RA_CODE_MIN "5H"    // a code column is at least this wide, so W, M and 5H bars line up
#define CYD_RA_PCT_MIN "99%"    // a percent column is at least this wide; 100% and up widen it
#define CYD_RA_IDLE_WORD CYD_IDLE_WORD  // an idle window's percent text (in `dim`, over an empty bar)

// Name/status arrangements (CydRaPage.mode).
#define CYD_RA_MODE_BESIDE 0       // portrait: status right-aligned to W - 8 on the name line
#define CYD_RA_MODE_STACK 1        // landscape: status under the name, in the name column
#define CYD_RA_MODE_STACK_TIGHT 2  // landscape, FONT2, rows too short for two 16 px lines: 13 px pitch, drawn
                                   // without a background fill (transparent text) so neither cell erases the other
#define CYD_RA_MODE_BESIDE_COL 3   // landscape, rows under 29 px inside: one line, short status right-aligned to
                                   // x 92 in the name column

// ---- Rows -------------------------------------------------------------------------------------------------
static inline int cydRaFeeds(int n) { return n < CYD_RA_FEEDS_MIN ? CYD_RA_FEEDS_MIN : n > CYD_RA_FEEDS_MAX ? CYD_RA_FEEDS_MAX : n; }
static inline int cydRaContentH(int h) { return cydContentBottom(h) - CYD_CONTENT_TOP; }
// Row i's top (row n's top is the content bottom): content top + floor(i * contentH / n), so the rows tile the
// content area exactly, no gap at the bottom, heights differing by at most 1 px.
static inline int cydRaRowTop(int h, int n, int i) {
  n = cydRaFeeds(n);
  if (i < 0) i = 0;
  if (i > n) i = n;
  return CYD_CONTENT_TOP + i * cydRaContentH(h) / n;
}
// Row i as a rect from the left text edge to the right one (the L-brackets at x < 8 and x >= W - 8 stay out).
static inline CydRect cydRaRow(int w, int h, int n, int i) {
  const int top = cydRaRowTop(h, n, i);
  const int bottom = cydRaRowTop(h, n, i + 1);
  CydRect r;
  r.x = (int16_t)CYD_EDGE;
  r.y = (int16_t)top;
  r.w = (int16_t)(w - 2 * CYD_EDGE);
  r.h = (int16_t)(bottom - top);
  return r;
}
// The separator between row i - 1 and row i: row i's first pixel row, x 8 to W - 8. -1 for row 0.
static inline int cydRaSepY(int h, int n, int i) { return i > 0 ? cydRaRowTop(h, n, i) : -1; }
// Where a row's contents start: under its separator row (row 0 keeps the same 1 px, so every row is alike).
static inline int cydRaInnerTop(const CydRect& row) { return row.y + CYD_RA_SEP_H; }
// The shortest row's inside height. The page template is laid out for it; a row 1 px taller gets the spare
// pixel at its bottom.
static inline int cydRaInnerMin(int h, int n) { return cydRaContentH(h) / cydRaFeeds(n) - CYD_RA_SEP_H; }

// ---- Font and bar height by row height --------------------------------------------------------------------
// Whether FONT4 names fit the row height (the name line plus a FONT2 line under it, the window line in
// portrait and the status line in landscape). Whether they fit the width is cydRaChooseFont's measured test.
static inline bool cydRaFont4Fits(int innerH) { return innerH >= CYD_RA_FONT4_H + CYD_RA_FONT2_H + CYD_RA_FONT4_SLACK; }
// Bar height: 8 px in short rows, 10 from 40 px inside, 12 from 64 (always inside the 16 px window line).
static inline int cydRaBarH(int innerH) { return innerH < 40 ? 8 : innerH < 64 ? 10 : 12; }

// ---- Page template ----------------------------------------------------------------------------------------
// Offsets (dy) are from a row's cydRaInnerTop; x values are absolute.
struct CydRaPage {
  int16_t w, h;
  int8_t n;
  bool land;
  uint8_t font;         // 2 or 4: the names' font (status, codes and percents are always FONT2)
  uint8_t mode;         // CYD_RA_MODE_*
  bool transparent;     // draw the name and status without a background fill (the tight stack)
  int16_t innerMin;
  int16_t nameX, nameDy;  // name: top-left
  int16_t statusX, statusDy, statusRoom;
  bool statusRight;     // status right-aligned to statusX (else left-aligned at statusX)
  bool statusShort;     // short status forms only (`4H`, `$8.85`)
  bool resetWord;       // offer `RESET 4H 59M` (cydRaLayout clears it page-wide: a row misses it, or it costs FONT4 or a whole name)
  int16_t slotX0, slotX1, slotDy;  // the window line: [slotX0, slotX1), 16 px tall at slotDy
  uint8_t barH;
};

static inline CydRaPage cydRaPage(int w, int h, int n, int font) {
  n = cydRaFeeds(n);
  CydRaPage p;
  p.w = (int16_t)w;
  p.h = (int16_t)h;
  p.n = (int8_t)n;
  p.land = w > h;
  p.resetWord = true;
  const int inner = cydRaInnerMin(h, n);
  if (font != 4 || !cydRaFont4Fits(inner)) font = 2;
  const int fh = font == 4 ? CYD_RA_FONT4_H : CYD_RA_FONT2_H;
  p.font = (uint8_t)font;
  p.innerMin = (int16_t)inner;
  p.barH = (uint8_t)cydRaBarH(inner);
  p.transparent = false;
  p.nameX = (int16_t)CYD_EDGE;
  if (!p.land) {
    // Name line, then the window line, the pair centred in the row.
    int free = inner - fh - CYD_RA_FONT2_H;
    if (free < 0) free = 0;
    int gap = free / 3;
    if (gap > CYD_RA_P_GAP_MAX) gap = CYD_RA_P_GAP_MAX;
    const int pad = (free - gap) / 2;
    p.mode = CYD_RA_MODE_BESIDE;
    p.nameDy = (int16_t)pad;
    p.statusDy = (int16_t)(pad + (fh - CYD_RA_FONT2_H) / 2);  // middle-aligned with the name
    p.slotDy = (int16_t)(pad + fh + gap);
    p.statusX = (int16_t)(w - CYD_EDGE);
    p.statusRight = true;
    p.statusRoom = (int16_t)CYD_RA_P_STATUS_W;
    p.statusShort = false;
    p.slotX0 = (int16_t)CYD_EDGE;
    p.slotX1 = (int16_t)(w - CYD_EDGE);
    return p;
  }
  // Landscape: the name column on the left, the window line centred on the right.
  p.slotX0 = (int16_t)(CYD_EDGE + CYD_RA_L_NAME_W + CYD_RA_COL_GAP);
  p.slotX1 = (int16_t)(w - CYD_EDGE);
  p.slotDy = (int16_t)((inner - CYD_RA_FONT2_H) / 2);
  p.statusShort = false;
  if (inner >= fh + CYD_RA_FONT2_H) {
    const int free = inner - fh - CYD_RA_FONT2_H;
    const int gap = free / 3 > CYD_RA_L_GAP_MAX ? CYD_RA_L_GAP_MAX : free / 3;
    const int stackH = fh + gap + CYD_RA_FONT2_H;
    p.mode = CYD_RA_MODE_STACK;
    p.nameDy = (int16_t)((inner - stackH) / 2);
    p.statusDy = (int16_t)(p.nameDy + fh + gap);
    p.statusX = (int16_t)CYD_EDGE;
    p.statusRight = false;
    p.statusRoom = (int16_t)CYD_RA_L_NAME_W;
  } else if (inner >= CYD_RA_TIGHT_H) {  // FONT2 here: FONT4 needs cydRaFont4Fits, which is taller
    p.mode = CYD_RA_MODE_STACK_TIGHT;
    p.transparent = true;
    p.nameDy = (int16_t)((inner - CYD_RA_TIGHT_H) / 2);
    p.statusDy = (int16_t)(p.nameDy + CYD_RA_TIGHT_PITCH);
    p.statusX = (int16_t)CYD_EDGE;
    p.statusRight = false;
    p.statusRoom = (int16_t)CYD_RA_L_NAME_W;
  } else {
    p.mode = CYD_RA_MODE_BESIDE_COL;
    p.nameDy = p.slotDy;
    p.statusDy = p.slotDy;
    p.statusX = (int16_t)(CYD_EDGE + CYD_RA_L_NAME_W);
    p.statusRight = true;
    p.statusRoom = (int16_t)CYD_RA_L_BESIDE_STATUS_W;
    p.statusShort = true;
  }
  return p;
}

// The name's room (px from p.nameX) beside a status text statusW px wide (0 = no status).
static inline int cydRaNameRoom(const CydRaPage& p, int statusW) {
  if (!p.land) return p.w - 2 * CYD_EDGE - (statusW > 0 ? statusW + CYD_RA_COL_GAP : 0);
  if (p.mode == CYD_RA_MODE_BESIDE_COL) return CYD_RA_L_NAME_W - (statusW > 0 ? statusW + CYD_RA_BESIDE_GAP : 0);
  return CYD_RA_L_NAME_W;
}
// The status width to draw beside a name nameW px wide (in the name's font). In landscape short rows the name
// wins: a status that would cut the name is dropped (returns 0; draw no status). Elsewhere the status stays
// and the name is fitted to cydRaNameRoom.
static inline int cydRaStatusKept(const CydRaPage& p, int nameW, int statusW) {
  if (p.mode == CYD_RA_MODE_BESIDE_COL && statusW > 0 && nameW > cydRaNameRoom(p, statusW)) return 0;
  return statusW;
}
// The status text's left edge for a text statusW px wide.
static inline int cydRaStatusLeft(const CydRaPage& p, int statusW) { return p.statusRight ? p.statusX - statusW : p.statusX; }

// The names' font: FONT4 when the rows are tall enough and every name fits its room in FONT4 (one name that
// misses drops the page to FONT2, as today). statusW[i] is feed i's status width from the FONT2 page; a FONT4
// page keeps the same status room and forms, so those widths stay valid. measure4(const char*) is FONT4 width.
template <typename M4>
uint8_t cydRaChooseFont(int w, int h, int n, const char* const* names, const int* statusW, M4 measure4) {
  if (!cydRaFont4Fits(cydRaInnerMin(h, n))) return 2;
  const CydRaPage p = cydRaPage(w, h, n, 4);
  for (int i = 0; i < n && i < CYD_RA_FEEDS_MAX; i++) {
    if (measure4(names[i] ? names[i] : "") > cydRaNameRoom(p, statusW[i])) return 2;
  }
  return 4;
}

// ---- Window slots -----------------------------------------------------------------------------------------
// Bar cells: as many 2 px cells (1 px gaps) as fit, at most SEG_BAR_CELLS (20). The bar is trimmed on the
// right like drawBar: cydRaBarTrim <= w.
static inline int cydRaBarCells(int w) {
  const int c = (w + SEG_BAR_GAP) / (CYD_RA_CELL_MIN + SEG_BAR_GAP);
  return c < 1 ? 1 : c > SEG_BAR_CELLS ? SEG_BAR_CELLS : c;
}
static inline int cydRaBarCell(int w, int cells) {
  if (cells < 1) cells = 1;
  const int c = (w - (cells - 1) * SEG_BAR_GAP) / cells;
  return c < 1 ? 1 : c;
}
static inline int cydRaBarTrim(int w, int cells) {
  if (cells < 1) cells = 1;
  return cells * cydRaBarCell(w, cells) + (cells - 1) * SEG_BAR_GAP;
}

struct CydRaSlot {
  int16_t x0, x1;          // the slot, [x0, x1)
  int16_t codeX, codeW;    // the code, top-left at (codeX, textDy), fitted to codeW (0 = no code)
  int16_t barX, barW;      // the bar's room; it draws cydRaBarTrim(barW, cells) px
  uint8_t cells;
  int16_t pctRight, pctW;  // the percent, top-right at (pctRight, textDy), in a pctW column
  int16_t textDy, barDy;
  uint8_t barH;
};

// Window k of m (1-3; a waiting feed passes m 1, code "" and pct "--"): the line's width split evenly, 6 px
// between slots. code and pct are the texts the slot will draw (pct from cydRaPctText); measure is FONT2
// width. The code column is at least CYD_RA_CODE_MIN wide and the percent column at least CYD_RA_PCT_MIN, so
// bars line up across rows; if the bar would fall under CYD_RA_BAR_MIN_W the code column gives way (draw the
// code with cydFitText to codeW). The percent column never shrinks.
template <typename M>
CydRaSlot cydRaSlot(const CydRaPage& p, int k, int m, const char* code, const char* pct, M measure) {
  if (m < 1) m = 1;
  if (m > CYD_RA_WINS_MAX) m = CYD_RA_WINS_MAX;
  if (k < 0) k = 0;
  if (k >= m) k = m - 1;
  // Even widths: m slots and m - 1 gaps share the line, so the last slot ends exactly on slotX1.
  const int span = p.slotX1 - p.slotX0 + CYD_RA_SLOT_GAP;
  const int x0 = p.slotX0 + k * span / m;
  const int x1 = p.slotX0 + (k + 1) * span / m - CYD_RA_SLOT_GAP;
  int pctW = measure(pct ? pct : "");
  const int pctMin = measure(CYD_RA_PCT_MIN);
  if (pctW < pctMin) pctW = pctMin;
  int codeW = 0;
  if (code && code[0]) {
    codeW = measure(code);
    const int codeMin = measure(CYD_RA_CODE_MIN);
    if (codeW < codeMin) codeW = codeMin;
  }
  const int barRight = x1 - pctW - CYD_RA_PCT_GAP;
  int barX = x0 + codeW + (codeW > 0 ? CYD_RA_CODE_GAP : 0);
  if (barRight - barX < CYD_RA_BAR_MIN_W && codeW > 0) {
    codeW = barRight - CYD_RA_BAR_MIN_W - CYD_RA_CODE_GAP - x0;
    if (codeW < 0) codeW = 0;
    barX = x0 + codeW + (codeW > 0 ? CYD_RA_CODE_GAP : 0);
  }
  CydRaSlot s;
  s.x0 = (int16_t)x0;
  s.x1 = (int16_t)x1;
  s.codeX = (int16_t)x0;
  s.codeW = (int16_t)codeW;
  s.barX = (int16_t)barX;
  s.barW = (int16_t)(barRight - barX);
  s.cells = (uint8_t)cydRaBarCells(s.barW);
  s.pctRight = (int16_t)x1;
  s.pctW = (int16_t)pctW;
  s.textDy = p.slotDy;
  s.barH = p.barH;
  s.barDy = (int16_t)(p.slotDy + (CYD_RA_FONT2_H - p.barH) / 2);
  return s;
}

// ---- Windows: idle, the dial window, the soonest reset, text --------------------------------------------
// One window as the roster reads it. idle is the payload's `"i":1` (no active session: `u` 0, `p` 0, no reset).
struct CydRaWin {
  const char* k;      // code: "5H", "W", "M", "BAL", ...
  long resetMin;      // -1 = no reset sent
  bool idle;
  const char* disp;   // the window's `d` dollar text, or "" / null
};

// The dial window, skipping idle windows: the highest percent, first on ties; -1 when none is live.
static inline int cydRaDialWindow(const int* pct, const bool* idle, int n) {
  int best = -1;
  for (int i = 0; i < n && i < CYD_RA_WINS_MAX; i++) {
    if (idle && idle[i]) continue;
    if (best < 0 || pct[i] > pct[best]) best = i;
  }
  return best;
}

// The soonest reset: the smallest resetMin among windows that are not idle, not BAL and sent a reset, first
// on ties; -1 for none.
static inline int cydRaSoonestReset(const CydRaWin* w, int n) {
  int best = -1;
  for (int i = 0; i < n && i < CYD_RA_WINS_MAX; i++) {
    if (w[i].idle || w[i].resetMin < 0 || (w[i].k && !strcmp(w[i].k, "BAL"))) continue;
    if (best < 0 || w[i].resetMin < w[best].resetMin) best = i;
  }
  return best;
}
// The first live BAL window, or -1.
static inline int cydRaBalWindow(const CydRaWin* w, int n) {
  for (int i = 0; i < n && i < CYD_RA_WINS_MAX; i++) {
    if (!w[i].idle && w[i].k && !strcmp(w[i].k, "BAL")) return i;
  }
  return -1;
}

// A slot's percent text: `idle`, `--` for a waiting feed, else `p%` / `999+` (cydPctText).
static inline void cydRaPctText(char* out, size_t n, int pct, bool idle, bool waiting) {
  if (waiting) snprintf(out, n, "--");
  else if (idle) snprintf(out, n, "%s", CYD_RA_IDLE_WORD);
  else cydPctText(out, n, pct);
}

// The dollar text: the BAL window's own `d`, else the feed's `pd`; `$8.85 LEFT` with word, `$8.85` without.
// False (and "") when neither was sent.
static inline bool cydRaDollarText(char* out, size_t n, const char* disp, const char* pd, const char* word) {
  const char* src = disp && disp[0] ? disp : pd;
  if (!src || !src[0]) {
    if (n) out[0] = 0;
    return false;
  }
  if (word && word[0]) snprintf(out, n, "%s %s", src, word);
  else snprintf(out, n, "%s", src);
  return true;
}

// ---- The status text (the name's companion: beside it in portrait, under it in landscape) -------------
#define CYD_RA_STATUS_NONE 0
#define CYD_RA_STATUS_STATE 1  // WAITING / STALE / TRACKED, in `dim`
#define CYD_RA_STATUS_BAL 2    // `$8.85 LEFT`
#define CYD_RA_STATUS_RESET 3  // `RESET 4H 59M`: the soonest reset's full duration
#define CYD_RA_STATUS_SPEND 4  // `$2.10 SPENT`: a dollar feed with no reset to show
#define CYD_RA_STATUS_ETA 5    // `OUT ~SUN 4AM`, in `warn`, or `crit` within a day: a limit runs out before it resets
// One item, by priority: the state word, the run-out (`OUT ~SUN 4AM`, `~SUN 4AM`; the window code in front of
// it, `W OUT ~SAT 11PM`, always stays), a live BAL window's dollar text, the soonest reset (idle and BAL
// windows skipped), then the feed's spend. The forms are tried longest first and the first that fits
// p.statusRoom wins: `RESET 4H 59M`, `4H 59M`, `4H` (the word, not the window code, which reads as another
// label beside the rows' own 5H/W codes); `$8.85 LEFT`, `$8.85`. A short-form page (landscape short
// rows) skips the long forms. If none fits, the shortest is cut with `.` (cydFitText). measure is FONT2 width.
template <typename M>
uint8_t cydRaStatusText(char* out, size_t outN, const CydRaPage& p, uint8_t state, const CydRaWin* w, int nW,
                        const char* pd, M measure, const char* eta = nullptr) {
  if (outN == 0) return CYD_RA_STATUS_NONE;
  char cand[4][32];
  int nc = 0;
  uint8_t kind = CYD_RA_STATUS_NONE;
  if (state != CYD_STATE_NONE) {
    kind = CYD_RA_STATUS_STATE;
    snprintf(cand[nc++], sizeof(cand[0]), "%s", cydStateWord(state));
  } else if (eta && eta[0]) {
    kind = CYD_RA_STATUS_ETA;
    if (!p.statusShort && p.resetWord) snprintf(cand[nc++], sizeof(cand[0]), "%s", eta);
    cydEtaShort(cand[nc++], sizeof(cand[0]), eta);
    cydEtaBrief(cand[nc++], sizeof(cand[0]), eta);
  } else {
    const int bal = cydRaBalWindow(w, nW);
    const int soon = cydRaSoonestReset(w, nW);
    char tmp[32];
    if (bal >= 0 && cydRaDollarText(tmp, sizeof(tmp), w[bal].disp, pd, nullptr)) {
      kind = CYD_RA_STATUS_BAL;
      if (!p.statusShort) cydRaDollarText(cand[nc++], sizeof(cand[0]), w[bal].disp, pd, "LEFT");
      snprintf(cand[nc++], sizeof(cand[0]), "%s", tmp);
    } else if (soon >= 0) {
      kind = CYD_RA_STATUS_RESET;
      char full[24], brief[12];
      cydDurFull(full, sizeof(full), w[soon].resetMin);
      cydDurShort(brief, sizeof(brief), w[soon].resetMin);
      if (!p.statusShort) {
        if (p.resetWord) snprintf(cand[nc++], sizeof(cand[0]), "RESET %s", full);
        snprintf(cand[nc++], sizeof(cand[0]), "%s", full);
      }
      snprintf(cand[nc++], sizeof(cand[0]), "%s", brief);
    } else if (pd && pd[0]) {
      kind = CYD_RA_STATUS_SPEND;
      if (!p.statusShort) snprintf(cand[nc++], sizeof(cand[0]), "%s SPENT", pd);
      snprintf(cand[nc++], sizeof(cand[0]), "%s", pd);
    } else {
      out[0] = 0;
      return CYD_RA_STATUS_NONE;
    }
  }
  for (int c = 0; c < nc; c++) {
    if (measure(cand[c]) <= p.statusRoom && strlen(cand[c]) < outN) {
      snprintf(out, outN, "%s", cand[c]);
      return kind;
    }
  }
  cydFitText(cand[nc - 1], p.statusRoom, measure, out, outN);
  return kind;
}

// ---- The whole page, down to the strings ------------------------------------------------------------------
// One call lays out every row exactly as the panel draws it. The golden table (firmware/tests/golden/
// roster_a.txt) is printed from it, and the phone preview's rosterLayout() (src/lib/roster-layout.ts) must print
// the same table, so the CYD and the preview cannot drift apart.
#define CYD_RA_NAME_N 24    // a fitted name (FeedData.name holds 19 chars; a cut never makes it longer)
#define CYD_RA_STATUS_N 32
#define CYD_RA_TEXT_N 8     // a code or percent text

// One feed as main.cpp parsed it: name folded to ASCII (cydAsciiFold, 19 chars), k at most 3 chars, d at most 7,
// pd at most 9. An idle window's pct is ignored (drawn as `idle` over an empty bar).
struct CydRaFeedIn {
  const char* name;
  uint8_t state;                 // cydFeedState(nWins, stale, ghost)
  int nW;                        // 0-3 windows, in payload order
  CydRaWin w[CYD_RA_WINS_MAX];
  int pct[CYD_RA_WINS_MAX];
  const char* pd;                // FeedData.worstDisp
  const char* eta;               // FeedData.eta, at most 17 chars; empty or null when every limit lasts
};
struct CydRaSlotOut {
  CydRaSlot g;
  char code[CYD_RA_TEXT_N];      // the code as drawn: cydFitText to g.codeW
  char pct[CYD_RA_TEXT_N];       // `47%`, `999+`, `idle` or `--`
  uint8_t lit;                   // cells lit at the reading (segLitCount; 0 when idle or waiting)
  bool idle, waiting;
};
struct CydRaRowOut {
  CydRect row;
  int16_t sepY;                  // the `panel` separator's y, -1 on row 0
  int16_t top;                   // cydRaInnerTop
  char name[CYD_RA_NAME_N];      // fitted to cydRaNameRoom, drawn at (page.nameX, nameY) in page.font
  int16_t nameY;
  char status[CYD_RA_STATUS_N];  // "" when there is none or cydRaStatusKept dropped it
  uint8_t statusKind;            // CYD_RA_STATUS_*; NONE when dropped
  int16_t statusX, statusY, statusW;  // left edge, top, FONT2 width
  int8_t nSlots;                 // 1-3 (a waiting feed has one empty slot)
  CydRaSlotOut slot[CYD_RA_WINS_MAX];
};

// Lays out n feeds (2-8; more are cut to 8) into rows[0..n). tw2 / tw4 are the FONT2 / FONT4 text widths.
template <typename M2, typename M4>
CydRaPage cydRaLayout(int w, int h, int n, const CydRaFeedIn* feeds, CydRaRowOut* rows, M2 tw2, M4 tw4) {
  if (n < 0) n = 0;
  if (n > CYD_RA_FEEDS_MAX) n = CYD_RA_FEEDS_MAX;
  CydRaPage p = cydRaPage(w, h, n, 2);
  const char* names[CYD_RA_FEEDS_MAX];
  int statusW[CYD_RA_FEEDS_MAX];
  for (int i = 0; i < n; i++) names[i] = feeds[i].name ? feeds[i].name : "";
  // The statuses on the FONT2 page: bit 1 when a reset status has the RESET word, bit 2 when one has not.
  auto statuses = [&]() {
    int seen = 0;
    for (int i = 0; i < n; i++) {
      const CydRaFeedIn& f = feeds[i];
      rows[i].statusKind = cydRaStatusText(rows[i].status, sizeof(rows[i].status), p, f.state, f.w, f.nW, f.pd, tw2, f.eta);
      statusW[i] = rows[i].status[0] ? tw2(rows[i].status) : 0;
      if (rows[i].statusKind == CYD_RA_STATUS_RESET) seen |= !strncmp(rows[i].status, "RESET ", 6) ? 1 : 2;
      if (rows[i].statusKind == CYD_RA_STATUS_ETA) seen |= strstr(rows[i].status, "OUT ") ? 1 : 2;
    }
    return seen;
  };
  int seen = statuses();
  // The word (RESET, or a run-out's OUT) is all or nothing on a page: one reset too long for it (`RESET 3D 13H` misses the 84 px landscape
  // column, `RESET 32M` fits) drops it from every row.
  if (seen == 3) {
    p.resetWord = false;
    seen = statuses();
  }
  bool font4 = n > 0 && cydRaChooseFont(w, h, n, names, statusW, tw4) == 4;
  // Big names win over the word: when the RESET word alone costs the FONT4 names, drop it (`4H 59M` still
  // reads as a countdown). If FONT4 still misses, keep the word.
  if (!font4 && (seen & 1) && cydRaFont4Fits(cydRaInnerMin(h, n))) {
    p.resetWord = false;
    statuses();
    font4 = cydRaChooseFont(w, h, n, names, statusW, tw4) == 4;
    if (!font4) {
      p.resetWord = true;
      statuses();
    }
  }
  if (font4) {
    const bool word = p.resetWord;
    p = cydRaPage(w, h, n, 4);
    p.resetWord = word;
  }
  // Whole names win over the word too: when it cuts a name the plain status leaves whole (a 19-letter name beside
  // `RESET 3D 13H` in a portrait FONT2 row), drop it. The font stays: plain statuses are narrower.
  auto cutRows = [&]() {
    uint32_t cut = 0;
    for (int i = 0; i < n; i++) {
      const int nameW = p.font == 4 ? tw4(names[i]) : tw2(names[i]);
      if (nameW > cydRaNameRoom(p, cydRaStatusKept(p, nameW, statusW[i]))) cut |= 1u << i;
    }
    return cut;
  };
  if (p.resetWord && (seen & 1)) {
    const uint32_t cutWord = cutRows();
    if (cutWord) {
      p.resetWord = false;
      statuses();
      if (!(cutWord & ~cutRows())) {
        p.resetWord = true;
        statuses();
      }
    }
  }
  for (int i = 0; i < n; i++) {
    const CydRaFeedIn& f = feeds[i];
    CydRaRowOut& r = rows[i];
    r.row = cydRaRow(w, h, n, i);
    r.sepY = (int16_t)cydRaSepY(h, n, i);
    r.top = (int16_t)cydRaInnerTop(r.row);
    const int nameW = p.font == 4 ? tw4(names[i]) : tw2(names[i]);
    r.statusW = (int16_t)cydRaStatusKept(p, nameW, statusW[i]);
    if (r.statusW == 0) {
      r.status[0] = 0;
      r.statusKind = CYD_RA_STATUS_NONE;
    }
    const int room = cydRaNameRoom(p, r.statusW);
    if (p.font == 4) cydFitText(names[i], room, tw4, r.name, sizeof(r.name));
    else cydFitText(names[i], room, tw2, r.name, sizeof(r.name));
    r.nameY = (int16_t)(r.top + p.nameDy);
    r.statusX = (int16_t)cydRaStatusLeft(p, r.statusW);
    r.statusY = (int16_t)(r.top + p.statusDy);
    const bool waiting = f.nW <= 0;
    const int m = waiting ? 1 : f.nW > CYD_RA_WINS_MAX ? CYD_RA_WINS_MAX : f.nW;
    r.nSlots = (int8_t)m;
    for (int k = 0; k < m; k++) {
      CydRaSlotOut& s = r.slot[k];
      const char* code = waiting ? "" : (f.w[k].k ? f.w[k].k : "");
      s.waiting = waiting;
      s.idle = !waiting && f.w[k].idle;
      cydRaPctText(s.pct, sizeof(s.pct), waiting ? 0 : f.pct[k], s.idle, waiting);
      s.g = cydRaSlot(p, k, m, code, s.pct, tw2);
      cydFitText(code, s.g.codeW, tw2, s.code, sizeof(s.code));
      s.lit = (uint8_t)(waiting || s.idle ? 0 : segLitCount(f.pct[k], s.g.cells));
    }
  }
  return p;
}

// ---- Roster charge stagger: one row per feed in both orientations -----------------------------------------
// Feed i is visual row i (the landscape two-column i / 2 rule is gone with layout A). Row k starts
// cydChargeRowStart(k) = 30 k ms after the push and ends 450 ms later, so 8 rows end at 7 x 30 + 450 = 660 ms.
static inline int cydRaChargeRow(int i) { return i < 0 ? 0 : i; }
// When the last of n rows lands (0 for none).
static inline uint32_t cydRaChargeEndMs(int n) {
  if (n <= 0) return 0;
  return cydChargeRowEnd(cydRaChargeRow(n - 1));
}
