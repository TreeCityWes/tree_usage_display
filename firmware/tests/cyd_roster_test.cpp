// Host test for cyd_roster.h (roster layout A). Build:
//   zig c++ -std=c++11 -Wall -Wextra -Werror -Ifirmware/include firmware/tests/cyd_roster_test.cpp -o cyd_roster_test
// Run it from the repo root. It also compares cydRaLayout() over fixed fixtures with the golden table
// firmware/tests/golden/roster_a.txt, which tests/roster-golden.test.ts checks the phone preview against too.
//   --table           also print the geometry tables (redesign-part2-notes.md)
//   --golden <path>   compare with this file instead of the default path
//   --emit            print the golden table to stdout
//   --write <path>    write the golden table (CRLF, with its header) to <path>, then compare with it
#include "cyd_roster.h"
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "tft_font_widths.h"

static int failures = 0;
static int checks = 0;
#define CHECK(cond)                                                       \
  do {                                                                    \
    checks++;                                                             \
    if (!(cond)) {                                                        \
      failures++;                                                         \
      fprintf(stderr, "%s:%d: CHECK failed: %s\n", __FILE__, __LINE__, #cond); \
    }                                                                     \
  } while (0)

struct Screen {
  int w, h;
  const char* label;
};
static const Screen kScreens[2] = {{240, 320, "portrait 240x320"}, {320, 240, "landscape 320x240"}};
static const int kBriefCounts[5] = {2, 4, 5, 6, 8};

// FONT2 ink rows (from TFT_eSPI Fonts/Font16.c): caps and digits 3-12, `$` 1-14, any glyph 1-15.
#define INK_CAPS_TOP 3
#define INK_CAPS_BOTTOM 12
#define INK_DOLLAR_TOP 1

static int fontH(int font) { return font == 4 ? CYD_RA_FONT4_H : CYD_RA_FONT2_H; }

// ---- Rows ------------------------------------------------------------------------------------------------
static void rows() {
  for (int s = 0; s < 2; s++) {
    const Screen& sc = kScreens[s];
    for (int n = 2; n <= 8; n++) {
      int minH = 1000, maxH = 0;
      int expectTop = CYD_CONTENT_TOP;
      for (int i = 0; i < n; i++) {
        const CydRect r = cydRaRow(sc.w, sc.h, n, i);
        CHECK(r.y == expectTop);  // no gap, no overlap
        CHECK(r.h > 0);
        CHECK(r.x == CYD_EDGE && r.x + r.w == sc.w - CYD_EDGE);
        CHECK(cydRaSepY(sc.h, n, i) == (i == 0 ? -1 : r.y));
        CHECK(cydRaInnerTop(r) == r.y + 1);
        CHECK(r.h - CYD_RA_SEP_H >= cydRaInnerMin(sc.h, n));
        if (r.h < minH) minH = r.h;
        if (r.h > maxH) maxH = r.h;
        expectTop = r.y + r.h;
      }
      CHECK(expectTop == cydContentBottom(sc.h));  // the last row ends on the content bottom
      CHECK(maxH - minH <= 1);
      CHECK(minH - CYD_RA_SEP_H == cydRaInnerMin(sc.h, n));
    }
  }
  // Spot values. Portrait content [26, 294) = 268 px; landscape [26, 214) = 188 px.
  CHECK(cydRaRowTop(320, 8, 1) == 59 && cydRaRowTop(320, 8, 8) == 294);
  CHECK(cydRaRowTop(320, 6, 1) == 70 && cydRaRowTop(320, 6, 4) == 204);
  const int land6[7] = {26, 57, 88, 120, 151, 182, 214};
  for (int i = 0; i <= 6; i++) CHECK(cydRaRowTop(240, 6, i) == land6[i]);
  CHECK(cydRaInnerMin(320, 2) == 133 && cydRaInnerMin(320, 8) == 32);
  CHECK(cydRaInnerMin(240, 6) == 30 && cydRaInnerMin(240, 8) == 22);
  // Out-of-range counts clamp: 1 lays out as 2, 9 as 8.
  CHECK(cydRaRowTop(320, 1, 1) == cydRaRowTop(320, 2, 1));
  CHECK(cydRaRowTop(320, 9, 1) == cydRaRowTop(320, 8, 1));
}

// ---- Page templates ----------------------------------------------------------------------------------------
static void checkPage(const CydRaPage& p) {
  const int fh = fontH(p.font);
  const int in = p.innerMin;
  // Everything inside the shortest row's inside height.
  CHECK(p.nameDy >= 0 && p.nameDy + fh <= in);
  CHECK(p.statusDy >= 0 && p.statusDy + CYD_RA_FONT2_H <= in);
  CHECK(p.slotDy >= 0 && p.slotDy + CYD_RA_FONT2_H <= in);
  CHECK(p.barH >= 8 && p.barH <= CYD_RA_FONT2_H);
  CHECK(p.slotX0 >= CYD_EDGE && p.slotX1 == p.w - CYD_EDGE && p.slotX0 < p.slotX1);
  CHECK(p.nameX == CYD_EDGE);
  if (!p.land) {
    CHECK(p.mode == CYD_RA_MODE_BESIDE);
    CHECK(p.nameDy + fh <= p.slotDy);  // the name line is above the window line
    CHECK(p.statusRight && p.statusX == p.w - CYD_EDGE && !p.statusShort);
    CHECK(p.statusDy + CYD_RA_FONT2_H <= p.slotDy);
    CHECK(!p.transparent);
  } else {
    // The name column is clear of the window line.
    CHECK(CYD_EDGE + CYD_RA_L_NAME_W + CYD_RA_COL_GAP <= p.slotX0);
    if (p.mode == CYD_RA_MODE_STACK) {
      CHECK(p.nameDy + fh <= p.statusDy && !p.transparent && !p.statusRight);
    } else if (p.mode == CYD_RA_MODE_STACK_TIGHT) {
      CHECK(p.font == 2 && p.transparent && !p.statusRight);
      CHECK(p.statusDy - p.nameDy == CYD_RA_TIGHT_PITCH);
      // Ink, not cells: a caps/digits name ends above the status's `$` (the tallest status glyph) and its caps.
      CHECK(p.nameDy + INK_CAPS_BOTTOM < p.statusDy + INK_DOLLAR_TOP);
      CHECK(p.nameDy + INK_CAPS_BOTTOM < p.statusDy + INK_CAPS_TOP);
      CHECK(in < 2 * CYD_RA_FONT2_H);  // only where two full cells do not fit
    } else {
      CHECK(p.mode == CYD_RA_MODE_BESIDE_COL);
      CHECK(p.nameDy == p.slotDy && p.statusDy == p.slotDy && p.statusShort && p.statusRight);
      CHECK(p.statusX == CYD_EDGE + CYD_RA_L_NAME_W);
      CHECK(in < CYD_RA_TIGHT_H);
    }
  }
}

static void pages() {
  for (int s = 0; s < 2; s++) {
    const Screen& sc = kScreens[s];
    for (int n = 2; n <= 8; n++) {
      const CydRaPage p2 = cydRaPage(sc.w, sc.h, n, 2);
      CHECK(p2.font == 2);
      checkPage(p2);
      const CydRaPage p4 = cydRaPage(sc.w, sc.h, n, 4);
      CHECK(p4.font == (cydRaFont4Fits(p2.innerMin) ? 4 : 2));
      checkPage(p4);
      // A FONT4 page keeps the FONT2 page's status room and forms (cydRaChooseFont relies on it).
      CHECK(p4.statusRoom == p2.statusRoom && p4.statusShort == p2.statusShort && p4.statusRight == p2.statusRight);
      CHECK(p4.slotX0 == p2.slotX0 && p4.slotX1 == p2.slotX1 && p4.barH == p2.barH);
    }
  }
  // Font by row height: portrait 2-5 feeds can take FONT4 names, landscape 2-3.
  const bool p4[9] = {false, false, true, true, true, true, false, false, false};
  const bool l4[9] = {false, false, true, true, false, false, false, false, false};
  for (int n = 2; n <= 8; n++) {
    CHECK(cydRaFont4Fits(cydRaInnerMin(320, n)) == p4[n]);
    CHECK(cydRaFont4Fits(cydRaInnerMin(240, n)) == l4[n]);
  }
  // Landscape arrangements: stacked to 5 feeds, tight at 6 (the mounted CYD), one line at 7-8.
  const uint8_t lm[9] = {0, 0, CYD_RA_MODE_STACK, CYD_RA_MODE_STACK, CYD_RA_MODE_STACK, CYD_RA_MODE_STACK,
                         CYD_RA_MODE_STACK_TIGHT, CYD_RA_MODE_BESIDE_COL, CYD_RA_MODE_BESIDE_COL};
  for (int n = 2; n <= 8; n++) CHECK(cydRaPage(320, 240, n, 2).mode == lm[n]);
  // Bar heights.
  CHECK(cydRaPage(240, 320, 2, 2).barH == 12 && cydRaPage(240, 320, 4, 2).barH == 12);
  CHECK(cydRaPage(240, 320, 5, 2).barH == 10 && cydRaPage(240, 320, 8, 2).barH == 8);
  CHECK(cydRaPage(320, 240, 2, 2).barH == 12 && cydRaPage(320, 240, 6, 2).barH == 8);
  // Portrait 8 feeds: the two lines fill the 32 px exactly.
  const CydRaPage p8 = cydRaPage(240, 320, 8, 2);
  CHECK(p8.nameDy == 0 && p8.slotDy == 16 && p8.statusDy == 0);
  // Landscape 6 feeds (tight): name cell at 0, status at 13, window line centred at 7.
  const CydRaPage l6 = cydRaPage(320, 240, 6, 2);
  CHECK(l6.nameDy == 0 && l6.statusDy == 13 && l6.slotDy == 7);
}

// ---- Window slots ----------------------------------------------------------------------------------------
static const char* const kCodes[] = {"5H", "W", "M", "D", "H", "BAL", "WWW"};  // WWW: a 3-letter worst case
static const char* const kPcts[] = {"0%", "47%", "99%", "100%", "999%", "999+", CYD_RA_IDLE_WORD, "--"};

static void checkSlotSet(const CydRaPage& p, int m, const char* const* codes, const char* const* pcts, bool real) {
  int prevX1 = -1000;
  for (int k = 0; k < m; k++) {
    const CydRaSlot s = cydRaSlot(p, k, m, codes[k], pcts[k], kFont2);
    // Inside the window line, in order, 6 px apart; the last ends on the line's right edge.
    CHECK(s.x0 >= p.slotX0 && s.x1 <= p.slotX1 && s.x0 < s.x1);
    CHECK(k == 0 ? s.x0 == p.slotX0 : s.x0 - prevX1 >= CYD_RA_SLOT_GAP);
    if (k == m - 1) CHECK(s.x1 == p.slotX1);
    prevX1 = s.x1;
    // Code, bar, percent left to right with their gaps, inside the slot.
    CHECK(s.codeX == s.x0 && s.codeW >= 0);
    CHECK(s.barX >= s.codeX + s.codeW + (s.codeW > 0 ? CYD_RA_CODE_GAP : 0));
    char code[8];
    cydFitText(codes[k], s.codeW, kFont2, code, sizeof(code));
    CHECK(kFont2(code) <= s.codeW);
    if (real) CHECK(!strcmp(code, codes[k]));  // a real code is never cut
    CHECK(s.barW >= CYD_RA_BAR_MIN_W);
    CHECK(s.cells >= 4 && s.cells <= SEG_BAR_CELLS);
    CHECK(cydRaBarCell(s.barW, s.cells) >= CYD_RA_CELL_MIN);
    CHECK(cydRaBarTrim(s.barW, s.cells) <= s.barW);
    CHECK(s.barX + s.barW + CYD_RA_PCT_GAP <= s.pctRight - s.pctW);
    CHECK(kFont2(pcts[k]) <= s.pctW && s.pctRight == s.x1);
    // Vertically: the text line and the bar centred on it, inside the row.
    CHECK(s.textDy == p.slotDy && s.textDy + CYD_RA_FONT2_H <= p.innerMin);
    CHECK(s.barH == p.barH && s.barDy >= s.textDy && s.barDy + s.barH <= s.textDy + CYD_RA_FONT2_H);
  }
}

static void slots() {
  for (int s = 0; s < 2; s++) {
    const Screen& sc = kScreens[s];
    for (int n = 2; n <= 8; n++) {
      for (int font = 2; font <= 4; font += 2) {
        const CydRaPage p = cydRaPage(sc.w, sc.h, n, font);
        // Real window sets at their widest percents.
        const char* c1[1] = {"W"};
        const char* c1b[1] = {"BAL"};
        const char* c2[2] = {"5H", "W"};
        const char* c3[3] = {"5H", "W", "M"};
        const char* c3d[3] = {"D", "W", "M"};
        const char* wide[3] = {"100%", "999%", "100%"};
        const char* idle[3] = {CYD_RA_IDLE_WORD, "999%", "100%"};
        checkSlotSet(p, 1, c1, wide, true);
        checkSlotSet(p, 1, c1b, wide, true);
        checkSlotSet(p, 2, c2, wide, true);
        checkSlotSet(p, 2, c2, idle, true);
        checkSlotSet(p, 3, c3, wide, true);
        checkSlotSet(p, 3, c3, idle, true);
        checkSlotSet(p, 3, c3d, wide, true);
        // Every code and percent in every slot position, the 3-letter worst case included (its code may cut).
        for (int m = 1; m <= 3; m++)
          for (size_t c = 0; c < sizeof(kCodes) / sizeof(kCodes[0]); c++)
            for (size_t q = 0; q < sizeof(kPcts) / sizeof(kPcts[0]); q++) {
              const char* cs[3] = {kCodes[c], kCodes[c], kCodes[c]};
              const char* ps[3] = {kPcts[q], kPcts[q], kPcts[q]};
              // Real codes are one or two characters (BAL only ever comes alone); those never cut.
              checkSlotSet(p, m, cs, ps, strlen(kCodes[c]) <= 2 || (m == 1 && strcmp(kCodes[c], "WWW") != 0));
            }
        // A waiting feed: one slot, no code, `--`.
        const char* none[1] = {""};
        const char* dash[1] = {"--"};
        checkSlotSet(p, 1, none, dash, true);
        const CydRaSlot w = cydRaSlot(p, 0, 1, "", "--", kFont2);
        CHECK(w.codeW == 0 && w.barX == p.slotX0);
        // One window gets the long bar: all 20 cells.
        CHECK(cydRaSlot(p, 0, 1, "W", "47%", kFont2).cells == SEG_BAR_CELLS);
      }
    }
  }
  // Aligned bars: W, M and 5H share one code column, and 0%-99% one percent column.
  const CydRaPage p = cydRaPage(240, 320, 6, 2);
  const CydRaSlot a = cydRaSlot(p, 0, 1, "W", "5%", kFont2), b = cydRaSlot(p, 0, 1, "5H", "99%", kFont2);
  CHECK(a.barX == b.barX && a.barW == b.barW);
  // 100% widens its column by 8 px and the bar gives them up.
  const CydRaSlot c = cydRaSlot(p, 0, 1, "W", "100%", kFont2);
  CHECK(c.pctW == kFont2("100%") && c.barW == a.barW - (kFont2("100%") - kFont2("99%")));
  // Spot geometry: portrait 3 windows 5H / W / M.
  const CydRaSlot s0 = cydRaSlot(p, 0, 3, "5H", "99%", kFont2);
  CHECK(s0.x0 == 8 && s0.x1 == 78 && s0.barX == 26 && s0.barW == 24 && s0.cells == 8);
  // Even split: the three slots differ by at most 1 px.
  for (int m = 2; m <= 3; m++) {
    int lo = 1000, hi = 0;
    for (int k = 0; k < m; k++) {
      const CydRaSlot sk = cydRaSlot(p, k, m, "W", "1%", kFont2);
      const int wk = sk.x1 - sk.x0;
      if (wk < lo) lo = wk;
      if (wk > hi) hi = wk;
    }
    CHECK(hi - lo <= 1);
  }
  // Landscape 3 windows at the widest real percents: the narrowest slot still keeps the 11 px minimum bar.
  const CydRaPage l = cydRaPage(320, 240, 6, 2);
  const CydRaSlot l0 = cydRaSlot(l, 0, 3, "5H", "999%", kFont2);
  CHECK(l0.x0 == 98 && l0.x1 == 165 && l0.codeW == 16 && l0.barW == 13 && l0.barW >= CYD_RA_BAR_MIN_W);
  // Clamped arguments.
  CHECK(cydRaSlot(p, 5, 3, "M", "1%", kFont2).x1 == p.slotX1);
  CHECK(cydRaSlot(p, 0, 9, "M", "1%", kFont2).x1 == cydRaSlot(p, 0, 3, "M", "1%", kFont2).x1);
  // Bar cell arithmetic.
  CHECK(cydRaBarCells(11) == 4 && cydRaBarCells(59) == 20 && cydRaBarCells(500) == 20 && cydRaBarCells(0) == 1);
  CHECK(cydRaBarCell(21, 7) == 2 && cydRaBarTrim(21, 7) == 20);
  CHECK(cydRaBarCell(176, 20) == 7 && cydRaBarTrim(176, 20) == 159);
  // At 20 cells the arithmetic is drawBar's own (segBarCell / segBarTrim), so detail bars keep their pixels when
  // drawBar takes a cell count.
  for (int w = 0; w <= 400; w++) {
    CHECK(cydRaBarCell(w, SEG_BAR_CELLS) == segBarCell(w));
    CHECK(cydRaBarTrim(w, SEG_BAR_CELLS) == segBarTrim(w));
  }
  // The dirty box of a roster bar (cydBarCellsBox adds the 2 px tick overhang above and below) stays inside the
  // 16 px window line, so a step's rect never reaches the name line or the next row.
  for (int s = 0; s < 2; s++)
    for (int n = 2; n <= 8; n++) {
      const CydRaPage pg = cydRaPage(kScreens[s].w, kScreens[s].h, n, 2);
      const CydRaSlot sl = cydRaSlot(pg, 0, 1, "W", "1%", kFont2);
      const CydRect box = cydBarCellsBox(sl.barX, sl.barDy, sl.barH, cydRaBarCell(sl.barW, sl.cells), 0, sl.cells);
      CHECK(box.y >= sl.textDy && box.y + box.h <= sl.textDy + CYD_RA_FONT2_H);
      CHECK(box.x == sl.barX && box.x + box.w == sl.barX + cydRaBarTrim(sl.barW, sl.cells));
    }
}

// ---- Windows and status text -------------------------------------------------------------------------------
static void windows() {
  // The dial window skips idle windows.
  const int pa[2] = {0, 47};
  const bool ia[2] = {true, false};
  CHECK(cydRaDialWindow(pa, ia, 2) == 1);
  const int pb[3] = {90, 47, 47};
  const bool ib[3] = {true, false, false};
  CHECK(cydRaDialWindow(pb, ib, 3) == 1);  // first on ties among the live ones
  const bool all[2] = {true, true};
  CHECK(cydRaDialWindow(pa, all, 2) == -1);
  CHECK(cydRaDialWindow(pb, nullptr, 3) == 0);  // no idle list: cydDialWindow's rule
  CHECK(cydRaDialWindow(pb, nullptr, 0) == -1);

  // The soonest reset: idle, BAL and missing resets are skipped; first on ties.
  const CydRaWin oc[3] = {{"5H", 299, false, ""}, {"W", 1080, false, ""}, {"M", 22022, false, ""}};
  CHECK(cydRaSoonestReset(oc, 3) == 0);
  const CydRaWin cl[2] = {{"5H", -1, true, ""}, {"W", 5100, false, ""}};
  CHECK(cydRaSoonestReset(cl, 2) == 1);
  const CydRaWin idleWithReset[2] = {{"5H", 10, true, ""}, {"W", 5100, false, ""}};
  CHECK(cydRaSoonestReset(idleWithReset, 2) == 1);
  const CydRaWin tie[2] = {{"W", 60, false, ""}, {"M", 60, false, ""}};
  CHECK(cydRaSoonestReset(tie, 2) == 0);
  const CydRaWin bal[1] = {{"BAL", 30, false, "$8.85"}};
  CHECK(cydRaSoonestReset(bal, 1) == -1 && cydRaBalWindow(bal, 1) == 0);
  const CydRaWin none[1] = {{"W", -1, false, ""}};
  CHECK(cydRaSoonestReset(none, 1) == -1 && cydRaBalWindow(none, 1) == -1);

  char t[32];
  cydRaPctText(t, sizeof(t), 47, false, false);
  CHECK(!strcmp(t, "47%"));
  cydRaPctText(t, sizeof(t), 0, true, false);
  CHECK(!strcmp(t, "idle"));
  cydRaPctText(t, sizeof(t), 0, true, true);
  CHECK(!strcmp(t, "--"));
  cydRaPctText(t, sizeof(t), 1200, false, false);
  CHECK(!strcmp(t, "999+"));

  CHECK(cydRaDollarText(t, sizeof(t), "$8.85", "$1.00", "LEFT") && !strcmp(t, "$8.85 LEFT"));
  CHECK(cydRaDollarText(t, sizeof(t), "", "$1.00", nullptr) && !strcmp(t, "$1.00"));
  CHECK(!cydRaDollarText(t, sizeof(t), nullptr, "", "LEFT") && t[0] == 0);
}

static void status() {
  const CydRaPage por = cydRaPage(240, 320, 6, 2);
  const CydRaPage stk = cydRaPage(320, 240, 4, 2);
  const CydRaPage tgt = cydRaPage(320, 240, 6, 2);
  const CydRaPage one = cydRaPage(320, 240, 8, 2);
  char t[32];
  const CydRaWin oc[3] = {{"5H", 299, false, ""}, {"W", 1080, false, ""}, {"M", 22022, false, ""}};
  CHECK(cydRaStatusText(t, sizeof(t), por, CYD_STATE_NONE, oc, 3, "", kFont2) == CYD_RA_STATUS_RESET);
  CHECK(!strcmp(t, "RESET 4H 59M"));
  cydRaStatusText(t, sizeof(t), tgt, CYD_STATE_NONE, oc, 3, "", kFont2);
  CHECK(!strcmp(t, "4H 59M"));  // the word misses the 84 px landscape column
  CydRaPage plain = por;
  plain.resetWord = false;
  cydRaStatusText(t, sizeof(t), plain, CYD_STATE_NONE, oc, 3, "", kFont2);
  CHECK(!strcmp(t, "4H 59M"));  // a page that dropped the word
  cydRaStatusText(t, sizeof(t), one, CYD_STATE_NONE, oc, 3, "", kFont2);
  CHECK(!strcmp(t, "4H"));  // short rows: the single-unit form
  // Claude's idle 5H: the weekly's reset.
  const CydRaWin cl[2] = {{"5H", -1, true, ""}, {"W", 5100, false, ""}};
  cydRaStatusText(t, sizeof(t), por, CYD_STATE_NONE, cl, 2, "", kFont2);
  CHECK(!strcmp(t, "RESET 3D 13H"));
  // BAL: the dollar text instead of a reset.
  const CydRaWin bal[1] = {{"BAL", -1, false, "$8.85"}};
  CHECK(cydRaStatusText(t, sizeof(t), stk, CYD_STATE_NONE, bal, 1, "$8.85", kFont2) == CYD_RA_STATUS_BAL);
  CHECK(!strcmp(t, "$8.85 LEFT"));
  cydRaStatusText(t, sizeof(t), one, CYD_STATE_NONE, bal, 1, "$8.85", kFont2);
  CHECK(!strcmp(t, "$8.85"));
  const CydRaWin balNoD[1] = {{"BAL", -1, false, ""}};
  cydRaStatusText(t, sizeof(t), por, CYD_STATE_NONE, balNoD, 1, "$9.60", kFont2);
  CHECK(!strcmp(t, "$9.60 LEFT"));  // the feed's pd when the window sent no `d`
  // A BAL window with no dollar text at all falls through to the other windows.
  const CydRaWin balMix[2] = {{"BAL", -1, false, ""}, {"M", 600, false, ""}};
  CHECK(cydRaStatusText(t, sizeof(t), por, CYD_STATE_NONE, balMix, 2, "", kFont2) == CYD_RA_STATUS_RESET);
  CHECK(!strcmp(t, "RESET 10H 0M"));
  // Long forms fall back before anything is cut: `$999.99 LEFT` is 90 px, the landscape column 84.
  const CydRaWin balWide[1] = {{"BAL", -1, false, "$999.99"}};
  cydRaStatusText(t, sizeof(t), stk, CYD_STATE_NONE, balWide, 1, "", kFont2);
  CHECK(!strcmp(t, "$999.99"));
  cydRaStatusText(t, sizeof(t), por, CYD_STATE_NONE, balWide, 1, "", kFont2);
  CHECK(!strcmp(t, "$999.99 LEFT"));
  // Spend, state, nothing.
  const CydRaWin noReset[1] = {{"M", -1, false, ""}};
  CHECK(cydRaStatusText(t, sizeof(t), por, CYD_STATE_NONE, noReset, 1, "$2.10", kFont2) == CYD_RA_STATUS_SPEND);
  CHECK(!strcmp(t, "$2.10 SPENT"));
  CHECK(cydRaStatusText(t, sizeof(t), por, CYD_STATE_NONE, noReset, 1, "", kFont2) == CYD_RA_STATUS_NONE && !t[0]);
  CHECK(cydRaStatusText(t, sizeof(t), por, CYD_STATE_STALE, oc, 3, "", kFont2) == CYD_RA_STATUS_STATE);
  CHECK(!strcmp(t, "STALE"));
  CHECK(cydRaStatusText(t, sizeof(t), por, CYD_STATE_WAITING, oc, 0, "", kFont2) == CYD_RA_STATUS_STATE);
  CHECK(!strcmp(t, "WAITING"));
  // TRACKED (56 px) in the 44 px short column is cut with `.`.
  cydRaStatusText(t, sizeof(t), one, CYD_STATE_TRACKED, oc, 3, "", kFont2);
  CHECK(!strcmp(t, "TRAC.") && kFont2(t) <= CYD_RA_L_BESIDE_STATUS_W);
}

// ---- Text columns at the widest strings ----------------------------------------------------------------
static const char* const kNames[] = {"WWWWWWWWWWWWWWWWWWW", "SUPERGROK", "OPENCODE", "ANTIGRAVITY 3P", "CLAUDE",
                                     "GROK API", "Z.AI", "FABLE", "M"};
struct StatusCase {
  uint8_t state;
  CydRaWin w[3];
  int n;
  const char* pd;
};
static const StatusCase kStatus[] = {
    {CYD_STATE_TRACKED, {{"W", 5, false, ""}, {"", -1, false, ""}, {"", -1, false, ""}}, 1, ""},
    {CYD_STATE_WAITING, {{"", -1, false, ""}, {"", -1, false, ""}, {"", -1, false, ""}}, 0, ""},
    {CYD_STATE_NONE, {{"5H", 1439, false, ""}, {"W", 9000, false, ""}, {"M", 44639, false, ""}}, 3, ""},
    {CYD_STATE_NONE, {{"5H", 1379, false, ""}, {"", -1, false, ""}, {"", -1, false, ""}}, 1, ""},  // 22H 59M
    {CYD_STATE_NONE, {{"M", 44639, false, ""}, {"", -1, false, ""}, {"", -1, false, ""}}, 1, ""},  // 30D 23H
    {CYD_STATE_NONE, {{"WWW", 999999, false, ""}, {"", -1, false, ""}, {"", -1, false, ""}}, 1, ""},
    {CYD_STATE_NONE, {{"BAL", -1, false, "$999.99"}, {"", -1, false, ""}, {"", -1, false, ""}}, 1, "$999.99"},
    {CYD_STATE_NONE, {{"M", -1, false, ""}, {"", -1, false, ""}, {"", -1, false, ""}}, 1, "$123456.7"},
    {CYD_STATE_NONE, {{"5H", -1, true, ""}, {"W", 5100, false, ""}, {"", -1, false, ""}}, 2, ""},
};

static void textColumns() {
  for (int s = 0; s < 2; s++) {
    const Screen& sc = kScreens[s];
    for (int n = 2; n <= 8; n++) {
      for (int font = 2; font <= 4; font += 2) {
        const CydRaPage p = cydRaPage(sc.w, sc.h, n, font);
        const TftFontWidth& nameFont = p.font == 4 ? kFont4 : kFont2;
        for (size_t c = 0; c < sizeof(kStatus) / sizeof(kStatus[0]); c++) {
          const StatusCase& sc2 = kStatus[c];
          char st[32];
          cydRaStatusText(st, sizeof(st), p, sc2.state, sc2.w, sc2.n, sc2.pd, kFont2);
          const int sw = kFont2(st);
          CHECK(sw <= p.statusRoom);
          const int sL = cydRaStatusLeft(p, sw), sR = sL + sw;
          CHECK(sL >= CYD_EDGE && sR <= p.w - CYD_EDGE);
          for (size_t k = 0; k < sizeof(kNames) / sizeof(kNames[0]); k++) {
            const int kept = cydRaStatusKept(p, nameFont(kNames[k]), sw);
            CHECK(kept == sw || (kept == 0 && p.mode == CYD_RA_MODE_BESIDE_COL));
            const int room = cydRaNameRoom(p, kept);
            CHECK(room > 0);
            char name[24];
            cydFitText(kNames[k], room, nameFont, name, sizeof(name));
            const int nL = p.nameX, nR = nL + nameFont(name);
            CHECK(nR - nL <= room);
            if (kept == 0 && sw > 0) CHECK(nameFont(kNames[k]) > cydRaNameRoom(p, sw));  // dropped only to save the name
            const bool sameLine = p.mode == CYD_RA_MODE_BESIDE || p.mode == CYD_RA_MODE_BESIDE_COL;
            if (sameLine && kept > 0) CHECK(nR + CYD_RA_BESIDE_GAP <= sL);  // name and status never touch
            if (p.land) {
              // The name column (name and status) ends before the window line starts.
              CHECK(nR + CYD_RA_COL_GAP <= p.slotX0 && sR + CYD_RA_COL_GAP <= p.slotX0);
            } else {
              CHECK(nR <= p.w - CYD_EDGE);
            }
          }
        }
        // Realistic names are not cut in FONT2 next to a realistic status.
        if (p.font == 2) {
          char st[32], name[24];
          const CydRaWin w[1] = {{"W", 5100, false, ""}};
          cydRaStatusText(st, sizeof(st), p, CYD_STATE_NONE, w, 1, "", kFont2);
          const int kept = cydRaStatusKept(p, kFont2("SUPERGROK"), kFont2(st));
          cydFitText("SUPERGROK", cydRaNameRoom(p, kept), kFont2, name, sizeof(name));
          CHECK(!strcmp(name, "SUPERGROK"));
          // Short landscape rows drop the status for it (72 px name, 24 px `85H`, 84 px column); elsewhere it stays.
          CHECK(kept == (p.mode == CYD_RA_MODE_BESIDE_COL ? 0 : kFont2(st)));
          const int keptShort = cydRaStatusKept(p, kFont2("FABLE"), kFont2(st));
          CHECK(keptShort == kFont2(st));  // FABLE (37 px) keeps it everywhere
        }
      }
    }
  }
}

// ---- Font choice by measured fit ---------------------------------------------------------------------------
static void fonts() {
  const char* four[4] = {"CLAUDE", "CODEX", "FABLE", "GROK API"};
  int sw[8] = {kFont2("W 3D 13H"), kFont2("W 1D 15H"), kFont2("W 3D 13H"), kFont2("$8.85 LEFT"), 0, 0, 0, 0};
  CHECK(cydRaChooseFont(240, 320, 4, four, sw, kFont4) == 4);
  const char* longName[4] = {"CLAUDE", "ANTIGRAVITY 3P", "FABLE", "GROK API"};
  CHECK(cydRaChooseFont(240, 320, 4, longName, sw, kFont4) == 2);  // one miss drops the page
  const char* six[6] = {"OPENCODE", "CLAUDE", "SUPERGROK", "CODEX", "FABLE", "GROK API"};
  CHECK(cydRaChooseFont(240, 320, 6, six, sw, kFont4) == 2);  // rows too short
  CHECK(cydRaChooseFont(320, 240, 6, six, sw, kFont4) == 2);
  const char* shortNames[2] = {"FABLE", "Z.AI"};
  CHECK(cydRaChooseFont(320, 240, 2, shortNames, sw, kFont4) == 4);  // 77 px fits the 84 px column
  const char* codex[2] = {"FABLE", "CODEX"};
  CHECK(cydRaChooseFont(320, 240, 2, codex, sw, kFont4) == 2);  // 86 px does not
  CHECK(cydRaChooseFont(320, 240, 4, shortNames, sw, kFont4) == 2);  // landscape 4 rows: 46 px inside
}

// ---- Charge stagger ------------------------------------------------------------------------------------------
static void charge() {
  for (int i = 0; i < 8; i++) {
    CHECK(cydRaChargeRow(i) == i);
    CHECK(cydChargeRowStart(cydRaChargeRow(i)) == (uint32_t)(30 * i));
  }
  CHECK(cydRaChargeEndMs(8) == 660u);  // row 7 starts at 210 ms and lands 450 ms later
  CHECK(cydRaChargeEndMs(6) == 600u && cydRaChargeEndMs(2) == 480u && cydRaChargeEndMs(0) == 0u);
  CHECK(cydRaChargeRow(-1) == 0);
  // main.cpp now staggers by cydRaChargeRow (the old two-column rule, 540 ms, is gone with the old roster).
  CHECK(cydChargeRowEnd(cydRaChargeRow(7)) == cydRaChargeEndMs(8));
}

// ---- The user's live payload (6 feeds), as the mounted landscape CYD draws it ------------------------------
static void livePayload() {
  struct Feed {
    const char* name;
    CydRaWin w[3];
    int pct[3];
    int n;
    const char* pd;
  };
  const Feed f[6] = {
      {"OPENCODE", {{"5H", 299, false, ""}, {"W", 1080, false, ""}, {"M", 22022, false, ""}}, {0, 15, 64}, 3, ""},
      {"CLAUDE", {{"5H", -1, true, ""}, {"W", 5100, false, ""}, {"", -1, false, ""}}, {0, 47, 0}, 2, ""},
      {"SUPERGROK", {{"W", 3550, false, ""}, {"", -1, false, ""}, {"", -1, false, ""}}, {47, 0, 0}, 1, ""},
      {"CODEX", {{"W", 2374, false, ""}, {"", -1, false, ""}, {"", -1, false, ""}}, {46, 0, 0}, 1, ""},
      {"FABLE", {{"W", 5100, false, ""}, {"", -1, false, ""}, {"", -1, false, ""}}, {25, 0, 0}, 1, ""},
      {"GROK API", {{"BAL", -1, false, "$8.85"}, {"", -1, false, ""}, {"", -1, false, ""}}, {89, 0, 0}, 1, "$8.85"},
  };
  // Portrait has room for the RESET word; the landscape column does not.
  const char* expect[2][6] = {{"RESET 4H 59M", "RESET 3D 13H", "RESET 2D 11H", "RESET 1D 15H", "RESET 3D 13H", "$8.85 LEFT"},
                              {"4H 59M", "3D 13H", "2D 11H", "1D 15H", "3D 13H", "$8.85 LEFT"}};
  for (int s = 0; s < 2; s++) {
    const Screen& sc = kScreens[s];
    const CydRaPage p = cydRaPage(sc.w, sc.h, 6, 2);
    for (int i = 0; i < 6; i++) {
      char st[32], name[24];
      cydRaStatusText(st, sizeof(st), p, CYD_STATE_NONE, f[i].w, f[i].n, f[i].pd, kFont2);
      CHECK(!strcmp(st, expect[s][i]));
      cydFitText(f[i].name, cydRaNameRoom(p, kFont2(st)), kFont2, name, sizeof(name));
      CHECK(!strcmp(name, f[i].name));  // no name is cut
      const bool idle[3] = {f[i].w[0].idle, f[i].w[1].idle, f[i].w[2].idle};
      const int dial = cydRaDialWindow(f[i].pct, idle, f[i].n);
      CHECK(dial >= 0 && !f[i].w[dial].idle);
      for (int k = 0; k < f[i].n; k++) {
        char pct[8];
        cydRaPctText(pct, sizeof(pct), f[i].pct[k], f[i].w[k].idle, false);
        const CydRaSlot sl = cydRaSlot(p, k, f[i].n, f[i].w[k].k, pct, kFont2);
        CHECK(sl.codeW >= kFont2(f[i].w[k].k) && sl.barW >= CYD_RA_BAR_MIN_W);
      }
    }
    CHECK(cydRaDialWindow(f[1].pct, nullptr, 2) == 1);
  }
}

// ---- --table: the geometry tables for the notes --------------------------------------------------------
static const char* modeName(uint8_t m) {
  switch (m) {
    case CYD_RA_MODE_BESIDE: return "beside";
    case CYD_RA_MODE_STACK: return "stack";
    case CYD_RA_MODE_STACK_TIGHT: return "stack-tight";
    default: return "beside-col";
  }
}
static void printTable() {
  for (int s = 0; s < 2; s++) {
    const Screen& sc = kScreens[s];
    printf("\n### %s (content [%d, %d), %d px)\n\n", sc.label, CYD_CONTENT_TOP, cydContentBottom(sc.h),
           cydRaContentH(sc.h));
    printf("| feeds | row tops (heights) | inside min | FONT4 by height | mode | nameDy | statusDy | slotDy | barH |\n");
    printf("|---|---|---|---|---|---|---|---|---|\n");
    for (int n = 2; n <= 8; n++) {
      const CydRaPage p = cydRaPage(sc.w, sc.h, n, 2);
      char tops[160] = "";
      for (int i = 0; i < n; i++) {
        const CydRect r = cydRaRow(sc.w, sc.h, n, i);
        char one[20];
        snprintf(one, sizeof(one), "%s%d (%d)", i ? ", " : "", r.y, r.h);
        strncat(tops, one, sizeof(tops) - strlen(tops) - 1);
      }
      const CydRaPage p4 = cydRaPage(sc.w, sc.h, n, 4);
      char f4[64];
      if (p4.font == 4) snprintf(f4, sizeof(f4), "yes (F4 nameDy %d, %s %d)", p4.nameDy, p.land ? "statusDy" : "slotDy",
                                 p.land ? p4.statusDy : p4.slotDy);
      else snprintf(f4, sizeof(f4), "no");
      printf("| %d | %s | %d | %s | %s | %d | %d | %d | %d |\n", n, tops, p.innerMin, f4, modeName(p.mode), p.nameDy,
             p.statusDy, p.slotDy, p.barH);
    }
    const CydRaPage p = cydRaPage(sc.w, sc.h, 6, 2);
    printf("\nWindow slots on the line [%d, %d) (the same at every feed count), percents at their 99%% minimum:\n\n",
           p.slotX0, p.slotX1);
    printf("| windows | slot | x0-x1 | code x, w | bar x, w | cells x cell (drawn) | pct right, w |\n");
    printf("|---|---|---|---|---|---|---|\n");
    const char* sets[3][3] = {{"W", "", ""}, {"5H", "W", ""}, {"5H", "W", "M"}};
    for (int m = 1; m <= 3; m++)
      for (int k = 0; k < m; k++) {
        const CydRaSlot sl = cydRaSlot(p, k, m, sets[m - 1][k], "99%", kFont2);
        printf("| %d | %s | %d-%d | %d, %d | %d, %d | %d x %d (%d) | %d, %d |\n", m, sets[m - 1][k], sl.x0, sl.x1, sl.codeX,
               sl.codeW, sl.barX, sl.barW, sl.cells, cydRaBarCell(sl.barW, sl.cells), cydRaBarTrim(sl.barW, sl.cells),
               sl.pctRight, sl.pctW);
      }
  }
}

// ---- The golden table (shared with the phone preview) ------------------------------------------------------
// The fixtures below are repeated in tests/roster-golden.test.ts. Each is parsed the way main.cpp parses the
// payload (the name folded to ASCII and cut to 19 chars, k to 3, d to 7, pd to 9) and echoed at the top of the
// table, so a fixture that differs between the two tests fails like a layout that does.
struct FxWin {
  const char* k;
  int p;
  long r;
  bool idle;
  const char* d;
};
struct Fx {
  const char* id;
  const char* name;
  int st, g;
  const char* pd;
  int nW;
  FxWin w[3];
};
#define FX_NONE {"", 0, -1, false, ""}
static const Fx kMix[8] = {
    {"MIX0", "OPENCODE", 0, 0, "", 3, {{"5H", 0, 299, false, ""}, {"W", 15, 1080, false, ""}, {"M", 64, 22022, false, ""}}},
    {"MIX1", "CLAUDE", 0, 0, "", 2, {{"5H", 0, 300, true, ""}, {"W", 47, 5100, false, ""}, FX_NONE}},
    {"MIX2", "ANTIGRAVITY 3P", 0, 0, "", 2, {{"5H", 100, 12, false, ""}, {"W", 1200, 9000, false, ""}, FX_NONE}},
    {"MIX3", "GROK API", 0, 0, "$8.85", 1, {{"BAL", 89, -1, false, "$8.85"}, FX_NONE, FX_NONE}},
    {"MIX4", "OPENAI PLATFORM ORG BILLING", 0, 0, "$2.10", 1, {{"M", 30, -1, false, ""}, FX_NONE, FX_NONE}},
    {"MIX5", "KIMI CODE", 1, 0, "", 1, {{"W", 93, 600, false, ""}, FX_NONE, FX_NONE}},
    {"MIX6", "CURSOR", 0, 1, "", 1, {{"M", 55, 20000, false, ""}, FX_NONE, FX_NONE}},
    {"MIX7", "Z.AI \xE2\x9C\x93", 0, 0, "", 0, {FX_NONE, FX_NONE, FX_NONE}},
};
static const Fx kShort[8] = {
    {"SHORT0", "FABLE", 0, 0, "", 1, {{"W", 25, 5100, false, ""}, FX_NONE, FX_NONE}},
    {"SHORT1", "Z.AI", 0, 0, "", 3, {{"5H", 70, 130, false, ""}, {"W", 20, 7000, false, ""}, {"M", 5, 30000, false, ""}}},
    {"SHORT2", "KIMI", 0, 0, "", 1, {{"W", 99, 1439, false, ""}, FX_NONE, FX_NONE}},
    {"SHORT3", "AMP", 0, 0, "", 1, {{"D", 100, 59, false, ""}, FX_NONE, FX_NONE}},
    {"SHORT4", "CLAUDE", 0, 0, "", 2, {{"5H", 12, 45, false, ""}, {"W", 40, 4000, false, ""}, FX_NONE}},
    {"SHORT5", "CODEX", 0, 0, "", 1, {{"W", 46, 2374, false, ""}, FX_NONE, FX_NONE}},
    {"SHORT6", "GROK", 0, 0, "$123.45", 1, {{"BAL", 10, -1, false, ""}, FX_NONE, FX_NONE}},
    {"SHORT7", "CURSOR", 0, 0, "", 1, {{"M", 3, 44639, false, ""}, FX_NONE, FX_NONE}},
};
static const Fx kLive[6] = {
    {"LIVE0", "OPENCODE", 0, 0, "", 3, {{"5H", 0, 299, false, ""}, {"W", 15, 1080, false, ""}, {"M", 64, 22022, false, ""}}},
    {"LIVE1", "CLAUDE", 0, 0, "", 2, {{"5H", 0, 300, true, ""}, {"W", 47, 5100, false, ""}, FX_NONE}},
    {"LIVE2", "SUPERGROK", 0, 0, "", 1, {{"W", 47, 3550, false, ""}, FX_NONE, FX_NONE}},
    {"LIVE3", "CODEX", 0, 0, "", 1, {{"W", 46, 2374, false, ""}, FX_NONE, FX_NONE}},
    {"LIVE4", "FABLE", 0, 0, "", 1, {{"W", 25, 5100, false, ""}, FX_NONE, FX_NONE}},
    {"LIVE5", "GROK API", 0, 0, "$8.85", 1, {{"BAL", 89, -1, false, "$8.85"}, FX_NONE, FX_NONE}},
};
// The RESET word's page rules (Day 9): a 19-letter name it would cut, and a name too wide for FONT4 either way.
static const Fx kLong[2] = {
    {"LONG0", "OPENAI PLATFORM ORG", 0, 0, "", 1, {{"W", 10, 5100, false, ""}, FX_NONE, FX_NONE}},
    {"LONG1", "ANTIGRAVITY 3P", 0, 0, "", 1, {{"W", 40, 5100, false, ""}, FX_NONE, FX_NONE}},
};

// A fixture after main.cpp's parse. Holds pointers into itself: parse in place, never copy.
struct FxParsed {
  char name[20];
  char pd[10];
  char k[3][4];
  char d[3][8];
  CydRaFeedIn in;
};
static void parseFx(const Fx& x, FxParsed& o) {
  cydAsciiFold(x.name, o.name, sizeof(o.name));
  strncpy(o.pd, x.pd, sizeof(o.pd) - 1);
  o.pd[sizeof(o.pd) - 1] = 0;
  o.in.name = o.name;
  o.in.pd = o.pd;
  o.in.eta = nullptr;
  o.in.nW = x.nW;
  o.in.state = cydFeedState(x.nW, x.st != 0, x.g != 0);
  for (int k = 0; k < 3; k++) {
    o.k[k][0] = 0;
    o.d[k][0] = 0;
    o.in.pct[k] = 0;
    CydRaWin w = {o.k[k], -1, false, o.d[k]};
    if (k < x.nW) {
      strncpy(o.k[k], x.w[k].k, sizeof(o.k[k]) - 1);
      o.k[k][sizeof(o.k[k]) - 1] = 0;
      strncpy(o.d[k], x.w[k].d, sizeof(o.d[k]) - 1);
      o.d[k][sizeof(o.d[k]) - 1] = 0;
      w.resetMin = x.w[k].r;
      w.idle = x.w[k].idle;
      o.in.pct[k] = x.w[k].p;
    }
    o.in.w[k] = w;
  }
}

static char gOut[1 << 20];
static size_t gLen = 0;
#if defined(__GNUC__)
__attribute__((format(printf, 1, 2)))
#endif
static void outf(const char* fmt, ...) {
  if (gLen + 1 >= sizeof(gOut)) return;
  va_list ap;
  va_start(ap, fmt);
  const int k = vsnprintf(gOut + gLen, sizeof(gOut) - gLen, fmt, ap);
  va_end(ap);
  if (k > 0) gLen += (size_t)k < sizeof(gOut) - gLen ? (size_t)k : sizeof(gOut) - gLen - 1;
}

static const char* kindName(uint8_t k) {
  switch (k) {
    case CYD_RA_STATUS_STATE: return "state";
    case CYD_RA_STATUS_BAL: return "bal";
    case CYD_RA_STATUS_RESET: return "reset";
    case CYD_RA_STATUS_SPEND: return "spend";
    case CYD_RA_STATUS_ETA: return "eta";
    default: return "none";
  }
}
static void emitFixture(const Fx& x) {
  FxParsed f;
  parseFx(x, f);
  outf("feed %s \"%s\" st=%d g=%d pd=\"%s\"", x.id, f.name, x.st ? 1 : 0, x.g ? 1 : 0, f.pd);
  for (int k = 0; k < x.nW; k++)
    outf(" | %s p=%d r=%ld i=%d d=\"%s\"", f.k[k], f.in.pct[k], f.in.w[k].resetMin, f.in.w[k].idle ? 1 : 0, f.d[k]);
  outf("\n");
}

static void emitPage(const Screen& sc, const char* label, const Fx* const* fx, int n, const char* const* etas = nullptr) {
  static FxParsed parsed[CYD_RA_FEEDS_MAX];
  CydRaFeedIn in[CYD_RA_FEEDS_MAX];
  for (int i = 0; i < n; i++) {
    parseFx(*fx[i], parsed[i]);
    in[i] = parsed[i].in;
    if (etas) in[i].eta = etas[i];
  }
  CydRaRowOut rows[CYD_RA_FEEDS_MAX];
  const CydRaPage p = cydRaLayout(sc.w, sc.h, n, in, rows, kFont2, kFont4);
  // RESET on every reset row or none, and a row carries it only on a page that kept the word.
  int worded = 0, plainResets = 0;
  for (int i = 0; i < n; i++)
    if (rows[i].statusKind == CYD_RA_STATUS_RESET) (!strncmp(rows[i].status, "RESET ", 6) ? worded : plainResets)++;
  CHECK(!(worded && plainResets));
  CHECK(!worded || p.resetWord);
  outf("page %s %s n=%d font=%d mode=%s transparent=%d inner=%d barH=%d nameX=%d slots=%d-%d\n",
       p.land ? "landscape" : "portrait", label, n, p.font, modeName(p.mode), p.transparent ? 1 : 0, p.innerMin, p.barH,
       p.nameX, p.slotX0, p.slotX1);
  for (int i = 0; i < n; i++) {
    const CydRaRowOut& r = rows[i];
    outf("row %d %s y=%d h=%d sep=%d top=%d name=%d,\"%s\" status=%d,%d,%d,%s,\"%s\"\n", i, fx[i]->id, r.row.y, r.row.h,
         r.sepY, r.top, r.nameY, r.name, r.statusX, r.statusY, r.statusW, kindName(r.statusKind), r.status);
    for (int k = 0; k < r.nSlots; k++) {
      const CydRaSlotOut& s = r.slot[k];
      outf("  slot %d/%d x=%d-%d ty=%d code=%d,%d,\"%s\" bar=%d,%d,%d,%d cells=%dx%d=%d lit=%d pct=%d,%d,\"%s\"\n", k,
           r.nSlots, s.g.x0, s.g.x1, r.top + s.g.textDy, s.g.codeX, s.g.codeW, s.code, s.g.barX, r.top + s.g.barDy,
           s.g.barW, s.g.barH, s.g.cells, cydRaBarCell(s.g.barW, s.g.cells), cydRaBarTrim(s.g.barW, s.g.cells), s.lit,
           s.g.pctRight, s.g.pctW, s.pct);
    }
  }
}

static void emitGolden() {
  gLen = 0;
  gOut[0] = 0;
  for (int i = 0; i < 8; i++) emitFixture(kMix[i]);
  for (int i = 0; i < 8; i++) emitFixture(kShort[i]);
  for (int i = 0; i < 6; i++) emitFixture(kLive[i]);
  for (int i = 0; i < 2; i++) emitFixture(kLong[i]);
  for (int s = 0; s < 2; s++) {
    for (int n = 2; n <= 8; n++) {
      const Fx* mix[8];
      const Fx* rot[8];
      const Fx* shrt[8];
      for (int i = 0; i < n; i++) {
        mix[i] = &kMix[i];
        rot[i] = &kMix[(i + 4) % 8];
        shrt[i] = &kShort[i];
      }
      char label[16];
      snprintf(label, sizeof(label), "mix-%d", n);
      emitPage(kScreens[s], label, mix, n);
      snprintf(label, sizeof(label), "rot-%d", n);
      emitPage(kScreens[s], label, rot, n);
      snprintf(label, sizeof(label), "short-%d", n);
      emitPage(kScreens[s], label, shrt, n);
    }
    const Fx* live[6];
    for (int i = 0; i < 6; i++) live[i] = &kLive[i];
    emitPage(kScreens[s], "live-6", live, 6);
    // Run-outs: a named window, today, a weekday, a date, and rows without one.
    static const char* const kEtas[6] = {"W FULL ~SAT 11PM", "FULL ~8:52PM", "FULL ~SUN 4AM", "", "FULL ~JAN 12", ""};
    emitPage(kScreens[s], "eta-6", live, 6, kEtas);
    static const char* const kLongEtas[2] = {"5H FULL ~10:40PM", "5H FULL ~WED 12AM"};
    emitPage(kScreens[s], "eta-2", live, 2, kLongEtas);
    const Fx* longPage[6] = {&kLong[0], &kShort[0], &kShort[1], &kShort[2], &kShort[3], &kShort[4]};
    emitPage(kScreens[s], "long-6", longPage, 6);
    const Fx* widePage[2] = {&kLong[1], &kShort[0]};
    emitPage(kScreens[s], "wide-2", widePage, 2);
  }
}

static const char* const kGoldenHeader =
    "# Roster layout A golden table. Generated by firmware/tests/cyd_roster_test.cpp (--write) from cyd_roster.h.\n"
    "# tests/roster-golden.test.ts prints the same table from src/lib/roster-layout.ts; both tests compare with\n"
    "# this file line for line (lines starting with # and blank lines are skipped). Change the CYD and the phone\n"
    "# rules together, then regenerate:  cyd_roster_test --write firmware/tests/golden/roster_a.txt\n"
    "# feed: a fixture after main.cpp's payload parse. page: orientation, roster, the page template.\n"
    "# row: rect, separator y, inner top, name y and text, status left x, y, width, kind and text.\n"
    "# slot: k/m, x0-x1, text y, code x,w,text, bar x,y,room,h, cells x cell = drawn width, lit cells,\n"
    "# percent right,w,text. Every x and y is in CYD pixels.\n";

// The next significant line (not blank, not a # comment) of buf at *pos, without its line ending; false at the end.
static bool nextLine(const char* buf, size_t len, size_t* pos, char* line, size_t lineN) {
  while (*pos < len) {
    size_t e = *pos;
    while (e < len && buf[e] != '\n') e++;
    size_t n = e - *pos;
    if (n > 0 && buf[*pos + n - 1] == '\r') n--;
    const char* s = buf + *pos;
    *pos = e < len ? e + 1 : len;
    if (n == 0 || s[0] == '#') continue;
    if (n >= lineN) n = lineN - 1;
    memcpy(line, s, n);
    line[n] = 0;
    return true;
  }
  return false;
}

static bool compareGolden(const char* path) {
  FILE* fp = fopen(path, "rb");
  if (!fp) {
    fprintf(stderr, "cyd_roster_test: cannot open the golden table %s (run from the repo root, or pass --golden)\n", path);
    return false;
  }
  static char file[1 << 20];
  const size_t flen = fread(file, 1, sizeof(file) - 1, fp);
  fclose(fp);
  file[flen] = 0;
  size_t a = 0, b = 0;
  int lineNo = 0;
  char want[512], got[512];
  for (;;) {
    const bool hw = nextLine(file, flen, &a, want, sizeof(want));
    const bool hg = nextLine(gOut, gLen, &b, got, sizeof(got));
    lineNo++;
    if (!hw && !hg) return true;
    if (hw != hg || strcmp(want, got) != 0) {
      fprintf(stderr, "cyd_roster_test: golden table %s differs at entry %d\n  golden:   %s\n  computed: %s\n", path, lineNo,
              hw ? want : "(end of file)", hg ? got : "(end of output)");
      return false;
    }
  }
}

static bool writeGolden(const char* path) {
  FILE* fp = fopen(path, "wb");
  if (!fp) {
    fprintf(stderr, "cyd_roster_test: cannot write %s\n", path);
    return false;
  }
  const char* parts[2] = {kGoldenHeader, gOut};
  for (int k = 0; k < 2; k++)
    for (const char* c = parts[k]; *c; c++) {
      if (*c == '\n') fputc('\r', fp);
      fputc(*c, fp);
    }
  fclose(fp);
  return true;
}

// The golden table next to this source file: firmware/tests/golden/roster_a.txt.
static void defaultGoldenPath(char* out, size_t n) {
  const char* src = __FILE__;
  const char* slash = strrchr(src, '/');
  const char* back = strrchr(src, '\\');
  if (back && (!slash || back > slash)) slash = back;
  const int dirLen = slash ? (int)(slash - src + 1) : 0;
  snprintf(out, n, "%.*sgolden/roster_a.txt", dirLen, src);
}

// cydRaLayout agrees with the step-by-step helpers it is built from.
static void layoutChecks() {
  for (int s = 0; s < 2; s++) {
    static FxParsed parsed[6];
    CydRaFeedIn in[6];
    for (int i = 0; i < 6; i++) {
      parseFx(kLive[i], parsed[i]);
      in[i] = parsed[i].in;
    }
    CydRaRowOut rows[6];
    const CydRaPage p = cydRaLayout(kScreens[s].w, kScreens[s].h, 6, in, rows, kFont2, kFont4);
    const char* expect[2][6] = {
        {"RESET 4H 59M", "RESET 3D 13H", "RESET 2D 11H", "RESET 1D 15H", "RESET 3D 13H", "$8.85 LEFT"},
        {"4H 59M", "3D 13H", "2D 11H", "1D 15H", "3D 13H", "$8.85 LEFT"}};
    for (int i = 0; i < 6; i++) {
      CHECK(!strcmp(rows[i].status, expect[s][i]));
      CHECK(!strcmp(rows[i].name, kLive[i].name));
      const CydRect r = cydRaRow(kScreens[s].w, kScreens[s].h, 6, i);
      CHECK(rows[i].row.y == r.y && rows[i].row.h == r.h && rows[i].top == r.y + 1);
      CHECK(rows[i].statusW == kFont2(expect[s][i]) && rows[i].statusX == cydRaStatusLeft(p, rows[i].statusW));
      CHECK(rows[i].nSlots == kLive[i].nW);
    }
    // Claude: the idle 5H is `idle` over an empty bar; the weekly lights ceil(47% of its cells).
    CHECK(rows[1].slot[0].idle && !strcmp(rows[1].slot[0].pct, "idle") && rows[1].slot[0].lit == 0);
    CHECK(rows[1].slot[1].lit == segLitCount(47, rows[1].slot[1].g.cells));
  }
  // A waiting feed gets one empty slot, `--`, no code; an over-long name is cut with `.`.
  static FxParsed w2[2];
  CydRaFeedIn in2[2];
  parseFx(kMix[7], w2[0]);
  parseFx(kMix[4], w2[1]);
  in2[0] = w2[0].in;
  in2[1] = w2[1].in;
  CHECK(!strcmp(w2[0].name, "Z.AI ?") && !strcmp(w2[1].name, "OPENAI PLATFORM ORG"));
  CydRaRowOut r2[2];
  cydRaLayout(320, 240, 2, in2, r2, kFont2, kFont4);
  CHECK(r2[0].nSlots == 1 && r2[0].slot[0].waiting && !strcmp(r2[0].slot[0].pct, "--") && !r2[0].slot[0].code[0]);
  CHECK(!strcmp(r2[0].status, "WAITING"));
  CHECK(r2[1].name[strlen(r2[1].name) - 1] == '.' && kFont2(r2[1].name) <= CYD_RA_L_NAME_W);
}

int main(int argc, char** argv) {
  rows();
  pages();
  slots();
  windows();
  status();
  textColumns();
  fonts();
  charge();
  livePayload();
  layoutChecks();
  for (int k = 0; k < 5; k++) CHECK(kBriefCounts[k] >= 2 && kBriefCounts[k] <= 8);  // covered by the 2..8 loops
  bool table = false, emit = false;
  const char* goldenPath = nullptr;
  const char* writePath = nullptr;
  for (int a = 1; a < argc; a++) {
    if (!strcmp(argv[a], "--table")) table = true;
    else if (!strcmp(argv[a], "--emit")) emit = true;
    else if (!strcmp(argv[a], "--golden") && a + 1 < argc) goldenPath = argv[++a];
    else if (!strcmp(argv[a], "--write") && a + 1 < argc) writePath = argv[++a];
    else {
      fprintf(stderr, "cyd_roster_test: unknown argument %s\n", argv[a]);
      return 2;
    }
  }
  emitGolden();
  if (emit) fwrite(gOut, 1, gLen, stdout);
  char defPath[512];
  defaultGoldenPath(defPath, sizeof(defPath));
  if (writePath) {
    CHECK(writeGolden(writePath));
    if (!goldenPath) goldenPath = writePath;
  }
  CHECK(compareGolden(goldenPath ? goldenPath : defPath));
  if (table) printTable();
  if (failures) {
    fprintf(stderr, "cyd_roster_test: %d of %d checks FAILED\n", failures, checks);
    return 1;
  }
  printf("cyd_roster_test: all %d checks passed\n", checks);
  return 0;
}
