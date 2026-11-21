#include "cyd_layout.h"
#include <assert.h>
#include <string.h>
#include "tft_font_widths.h"

// A fixed-pitch stand-in for TFT_eSPI's textWidth.
struct Mono {
  int px;
  int operator()(const char* s) const { return (int)strlen(s) * px; }
};

static void bands() {
  assert(cydContentBottom(320) == 294 && cydContentBottom(240) == 214);
  assert(cydFooterRule(320) == 295 && cydFooterTop(320) == 296);
  assert(cydTitleRight(240) == 144);
}

static void states() {
  assert(cydFeedState(0, true, true) == CYD_STATE_WAITING);  // waiting outranks stale and tracked
  assert(cydFeedState(2, true, true) == CYD_STATE_STALE);
  assert(cydFeedState(2, false, true) == CYD_STATE_TRACKED);
  assert(cydFeedState(1, false, false) == CYD_STATE_NONE);
  assert(!strcmp(cydStateWord(CYD_STATE_TRACKED), "TRACKED"));
  assert(!strcmp(cydStateWord(CYD_STATE_NONE), ""));
}

static void windows() {
  const int a[] = {40, 90, 90};
  assert(cydDialWindow(a, 3) == 1);  // first on ties
  assert(cydDialWindow(a, 0) == -1);
  int out[3], worst;
  // Three windows, one line: only the dial window.
  assert(cydRosterLines(a, 3, 1, out, &worst) == 1 && out[0] == 1 && worst == 0);
  // 5H 70, W 20, M 50 on two lines: the dial window and the next worst, in payload order.
  const int b[] = {70, 20, 50};
  assert(cydRosterLines(b, 3, 2, out, &worst) == 2 && out[0] == 0 && out[1] == 2 && worst == 0);
  const int c[] = {10, 20, 95};
  assert(cydRosterLines(c, 3, 3, out, &worst) == 3 && out[0] == 0 && out[2] == 2 && worst == 2);
  assert(cydRosterLines(c, 0, 3, out, &worst) == 0 && worst == -1);
  // Fewer windows than lines: every window, once.
  assert(cydRosterLines(b, 2, 3, out, &worst) == 2 && out[0] == 0 && out[1] == 1 && worst == 0);
}

static void values() {
  char buf[8];
  cydPctText(buf, sizeof(buf), 93);
  assert(!strcmp(buf, "93%"));
  cydPctText(buf, sizeof(buf), 1000);
  assert(!strcmp(buf, "999+"));
  cydPctText(buf, sizeof(buf), -4);
  assert(!strcmp(buf, "0%"));
  assert(cydDigitH(48, 34, 99, false) == 48 && cydDigitH(48, 34, 100, false) == 34);
  assert(cydDigitH(48, 34, 5000, false) == 34 && cydDigitH(48, 34, 0, true) == 48);
  assert(cydDigitH(48, 34, 3, false, 3) == 34);  // a 999 -> 3 tween stays at three-digit size

  // Digit layouts: a one-digit reading keeps two cells with a blank (ghost) leading cell and `%`;
  // waiting is `--` with no suffix; above 999 shows 999 with `+`.
  const SegDigitSize* s = segDigitSize(30);
  assert(s);
  SegDigitLayout lay;
  segDigitLayout(s, 7, false, 0, &lay);
  assert(lay.cells == 2 && lay.mask[0] == 0 && lay.mask[1] == SEG_DIGIT_MASK[7] && lay.suffix == SEG_SUFFIX_PCT);
  segDigitLayout(s, 0, true, 0, &lay);
  assert(lay.cells == 2 && lay.mask[0] == SEG_MINUS_MASK && lay.mask[1] == SEG_MINUS_MASK);
  assert(lay.suffix == SEG_SUFFIX_NONE);
  // The waiting group keeps the suffix cell's width, so `--` sits where the digits will land.
  SegDigitLayout two;
  segDigitLayout(s, 42, false, 0, &two);
  assert(lay.w == two.w);
  segDigitLayout(s, 1000, false, 0, &lay);
  assert(lay.cells == 3 && lay.suffix == SEG_SUFFIX_PLUS);
  for (int i = 0; i < 3; i++) assert(lay.mask[i] == SEG_DIGIT_MASK[9]);
}

static void portraitRoster() {
  // The §3 table itself: {stride, h2, h3, lines, lineTop, linePitch} per feed count.
  const int table[3][6] = {{134, 48, 34, 3, 58, 22}, {89, 40, 30, 2, 48, 20}, {67, 30, 24, 1, 40, 22}};
  for (int n = 2; n <= 4; n++) {
    const CydRosterP r = cydRosterPortrait(n);
    const int* t = table[n - 2];
    assert(r.stride == t[0] && r.h2 == t[1] && r.h3 == t[2] && r.lines == t[3]);
    assert(r.lineTop == t[4] && r.linePitch == t[5]);
  }
  // Three feeds: the second line's FONT2 text ends at row+84, inside the 89 px stride.
  const CydRosterP r3 = cydRosterPortrait(3);
  assert(r3.lineTop + (r3.lines - 1) * r3.linePitch + 16 == 84);
  for (int n = 2; n <= 4; n++) {
    const CydRosterP r = cydRosterPortrait(n);
    assert(CYD_CONTENT_TOP + n * r.stride <= 294);
    // Digits (top-aligned at row+4) end above the first bar line, and the last line ends inside the stride.
    assert(4 + r.h2 <= r.lineTop);
    assert(r.lineTop + (r.lines - 1) * r.linePitch + 16 <= r.stride);
    // Every digit height in the table has metrics (segDigitSize returns nullptr otherwise).
    assert(segDigitSize(r.h2) && segDigitSize(r.h3));
  }
  assert(cydRosterPortrait(1).stride == 134);
  assert(segBarTrim(CYD_P_BAR_RIGHT - CYD_P_BAR_X) == 159);
  assert(segBarCell(CYD_P_BAR_RIGHT_STATE - CYD_P_BAR_X) == 5);
  assert(segBarTrim(CYD_P_DENSE_BAR_RIGHT - CYD_P_DENSE_BAR_X) == 219);
  // Right text up to 33 px keeps the full bar with a strict 4 px gap; wider text pulls the bar to its left - 4.
  assert(CYD_P_LINE_TEXT_ROOM == 33);
  assert(cydPortraitBarRight(33, false) == 195 && 195 + 4 <= CYD_P_DIGIT_RIGHT - 33);
  assert(cydPortraitBarRight(34, false) == 194);
  assert(cydPortraitBarRight(48, false) == 180);
  assert(cydPortraitBarRight(10, true) == 155);
  for (int tw = 0; tw <= 80; tw++) assert(cydPortraitBarRight(tw, false) + 4 <= CYD_P_DIGIT_RIGHT - tw);
  assert(CYD_CONTENT_TOP + 8 * CYD_P_DENSE_STRIDE <= 294);
  // The showreel check: four feeds use 30 px digits; a two-digit group leaves digitLeft at 188.
  const SegDigitSize* s = segDigitSize(30);
  assert(s && CYD_P_DIGIT_RIGHT - s->group2 == 188);
}

static void landscapeRoster() {
  assert(cydRosterLandscapeStride(2) == 94 && cydRosterLandscapeStride(4) == 47);
  // The actual row origins (block tops are row+4).
  const int rows2[] = {54, 148}, rows3[] = {39, 101, 163}, rows4[] = {30, 77, 124, 171};
  const int* rows[] = {rows2, rows3, rows4};
  for (int n = 2; n <= 4; n++) {
    const int stride = cydRosterLandscapeStride(n);
    const int lead = (188 - n * stride) / 2;  // content left over from the floor, split top and bottom
    for (int i = 0; i < n; i++) {
      const int row = cydRosterLandscapeRow(n, i);
      assert(row == rows[n - 2][i]);
      // Each 30 px block is centred in its stride: the space above and below differs by at most 1 px.
      const int cellTop = CYD_CONTENT_TOP + lead + i * stride;
      const int above = row + 4 - cellTop;
      const int below = cellTop + stride - (row + 34);
      assert(above >= 0 && below >= 0 && below - above >= 0 && below - above <= 1);
    }
    assert(cydRosterLandscapeRow(n, n - 1) + 34 <= 214);
    assert(188 - n * stride - 2 * lead <= 1);
  }
  assert(segBarTrim(CYD_L_BAR_RIGHT - CYD_L_BAR_X) == 79);
  const SegDigitSize* s2 = segDigitSize(CYD_L_H2);
  const SegDigitSize* s3 = segDigitSize(CYD_L_H3);
  assert(s2 && s3 && s2->group2 <= 60 && s3->group3 <= 60);
  assert(cydLandscapeCellX(0) == 8 && cydLandscapeCellX(1) == 164 && cydLandscapeCellY(7) == 26 + 3 * 47);
  assert(cydLandscapeCellY(7) + CYD_L_CELL_H <= 214);
  // Dense cells: the 79 px bar at x+60 stays inside the cell, the columns do not touch, and the right
  // column ends at the bracket column. The bar sits at row+30, centred on the row+26 FONT2 line, and its
  // ticks (row+28 to row+40) stay inside the 47 px cell.
  assert(60 + segBarTrim(79) <= CYD_L_CELL_W);
  assert(cydLandscapeCellX(0) + CYD_L_CELL_W < cydLandscapeCellX(1) && cydLandscapeCellX(1) + CYD_L_CELL_W <= 312);
  assert(30 + CYD_L_BAR_H + SEG_TICK_BAR_OVERHANG <= CYD_L_CELL_H && 26 + 16 <= CYD_L_CELL_H);
  // Wide rows: the code column (to 312 - 60 - 4) ends before the widest digit group.
  assert(CYD_L_BAR_RIGHT < CYD_L_DIGIT_RIGHT - 60 && s2->group2 <= 60 && s3->group3 <= 60);
}

static void footer() {
  assert(cydPipCount(9, 8) == 9 && cydPipCount(3, 1) == 0 && cydPipCount(12, 8) == 9);
  assert(cydPipsWidth(9) == 9 * 6 + 8 * 3 && cydPipsWidth(0) == 0);
  assert(cydPipX(240, 3, 0) == (240 - 24) / 2 && cydPipX(240, 3, 1) == cydPipX(240, 3, 0) + 9);
  assert(cydFooterKind(true, true, 3, 2) == CYD_FOOT_EMPTY);
  assert(cydFooterKind(false, true, 3, 2) == CYD_FOOT_LINK_LOST);
  assert(cydFooterKind(false, false, 0, 2) == CYD_FOOT_NO_FRESH);
  assert(cydFooterKind(false, false, 2, 1) == CYD_FOOT_ALERTS);
  assert(cydFooterKind(false, false, 2, 0) == CYD_FOOT_NOMINAL);
  char buf[16];
  cydAlertText(buf, sizeof(buf), 1, true);
  assert(!strcmp(buf, "1 ALERT"));
  cydAlertText(buf, sizeof(buf), 3, true);
  assert(!strcmp(buf, "3 ALERTS"));
  cydAlertText(buf, sizeof(buf), 3, false);
  assert(!strcmp(buf, "3"));
}

static void fitting() {
  char out[24];
  const Mono m = {10};
  cydFitText("CLAUDE API", 100, m, out, sizeof(out));
  assert(!strcmp(out, "CLAUDE API"));
  cydFitText("CLAUDE API", 85, m, out, sizeof(out));
  assert(!strcmp(out, "CLAUDE."));  // the space before the cut is dropped, then `.`
  cydFitText("CLAUDE API", 30, m, out, sizeof(out));
  assert(!strcmp(out, "CL."));
  cydFitText("CLAUDE API", 15, m, out, sizeof(out));
  assert(!strcmp(out, ""));
  cydFitText("A VERY LONG TITLE INDEED", 60, m, out, 8);  // bounded by the output buffer
  assert(strlen(out) < 8 && m(out) <= 60);
  // Text longer than the buffer is cut with `.`, even when the cut would fit the width.
  const Mono one = {1};
  cydFitText("ABCDEFGHIJ", 100, one, out, 8);
  assert(!strcmp(out, "ABCDEF."));
  cydFitText("ABCDEFG", 100, one, out, 8);  // exactly fills the buffer: unchanged
  assert(!strcmp(out, "ABCDEFG"));
}

// ASCII folding at ingress: one `?` per unsupported code point, never half a character.
static void ascii() {
  char out[24];
  cydAsciiFold("Caf\xC3\xA9 API", out, sizeof(out));
  assert(!strcmp(out, "Caf? API"));
  cydAsciiFold("ab\xF0\x9F\x98\x80" "cd", out, 5);  // a 4-byte emoji becomes one `?`
  assert(!strcmp(out, "ab?c"));
  cydAsciiFold("abc\xC3\xA9", out, 4);  // stops before the character, not inside it
  assert(!strcmp(out, "abc"));
  cydAsciiFold("\x80x\ty", out, sizeof(out));  // a stray continuation byte and a control byte
  assert(!strcmp(out, "?x?y"));
  cydAsciiFold(nullptr, out, sizeof(out));
  assert(!strcmp(out, ""));
  cydAsciiFold("USAGE MONITOR", out, sizeof(out));
  assert(!strcmp(out, "USAGE MONITOR"));
  for (const char* p = "N\xC3\xBC\xE2\x82\xAC" "x"; *p; p++) {
    cydAsciiFold(p, out, sizeof(out));
    for (const char* q = out; *q; q++) assert(*q >= 0x20 && *q < 0x7F);
  }
}

// Every §3 "fits" claim against TFT_eSPI's real FONT2/FONT4 widths.
static void fonts() {
  // State words and values in their slots.
  assert(kFont2("TRACKED") == 56 && kFont2("TRACKED") <= CYD_P_DENSE_CODE_W);  // 0 px slack: dense code slot
  assert(kFont2("WAITING") == 50 && kFont2("STALE") == 39);
  assert(kFont2("TRACKED") <= CYD_L_DIGIT_RIGHT - 60 - 4 - CYD_L_CODE_X);    // wide landscape code column
  assert(kFont2("999+") == 30 && kFont2("100%") == 33 && kFont2("999%") == 33);
  // Portrait 2-4 bar lines: values keep the full bar; a state word is forced to the 155 bar anyway.
  assert(cydPortraitBarRight(kFont2("100%"), false) == CYD_P_BAR_RIGHT);
  assert(cydPortraitBarRight(kFont2("999+"), false) == CYD_P_BAR_RIGHT);
  // Rule 3: single-unit resets (fmtDur: up to 99M, 99H, then days) are 26 px or less and keep the full bar.
  assert(kFont2("99M") == 26 && kFont2("99H") <= 26 && kFont2("31D") <= 26);
  assert(cydPortraitBarRight(kFont2("99M"), false) == CYD_P_BAR_RIGHT);
  assert(CYD_P_BAR_RIGHT_STATE + 4 <= CYD_P_DIGIT_RIGHT - kFont2("TRACKED"));
  // Codes end before the bar at x 36.
  assert(CYD_EDGE + kFont2("BAL") + 4 <= CYD_P_BAR_X && CYD_EDGE + kFont2("5H") + 4 <= CYD_P_BAR_X);
  // Portrait dense: name | code (140, 56 px) | value right-aligned to 232.
  assert(CYD_P_DENSE_NAME_RIGHT < CYD_P_DENSE_CODE_X);
  assert(CYD_P_DENSE_CODE_X + CYD_P_DENSE_CODE_W < CYD_P_DIGIT_RIGHT - kFont2("100%"));
  assert(CYD_P_DIGIT_RIGHT - kFont2("999+") >= 198);
  // Landscape dense: the code slot (56 px) ends before the bar at x+60.
  assert(kFont2("TRACKED") <= 56 && 56 < 60);
  // The showreel's widest name in FONT4: 142 px, against 144 in landscape 2-4 and 145 in portrait n=2.
  assert(kFont4("CLAUDE API") == 142 && kFont4("CLAUDE API") <= CYD_L_NAME_RIGHT - CYD_EDGE);
  assert(kFont4("CLAUDE API") <= CYD_P_DIGIT_RIGHT - segDigitSize(34)->group3 - 8 - CYD_EDGE);
  char out[24];
  cydFitText("CLAUDE API", 140, kFont4, out, sizeof(out));  // two pixels short: cut at a character
  assert(!strcmp(out, "CLAUDE A."));
  // Header: the default title fits before the clock patch at both widths.
  assert(kFont2("USAGE MONITOR") == 100 &&kFont2("USAGE MONITOR") <= cydTitleRight(240) - CYD_EDGE);
  // Footer at 240: DEMO | 9 pips | `8 ALERTS`, at least 6 px apart; the full-width items clear DEMO.
  const int pipL = cydPipX(240, 9, 0), pipR = pipL + cydPipsWidth(9);
  assert(kFont2("DEMO") == 34 && CYD_EDGE + kFont2("DEMO") + 6 <= pipL);
  assert(kFont2("8 ALERTS") == 61 && pipR + 6 <= 240 - CYD_EDGE - kFont2("8 ALERTS"));
  assert(pipR + 6 <= 240 - CYD_EDGE - kFont2("NOMINAL"));
  assert(kFont2("LINK LOST 23:59") == 105 && kFont2("NO FRESH DATA") == 100);
  assert(CYD_EDGE + kFont2("DEMO") + 6 <= 240 - CYD_EDGE - kFont2("LINK LOST 23:59"));
}

static void slash() {
  // Every row of every size's slash stays inside its suffix cell, and the stroke is continuous.
  for (int i = 0; i < SEG_DIGIT_SIZE_COUNT; i++) {
    const SegDigitSize& s = SEG_DIGIT_SIZES[i];
    int rows = 0, prevA = -1, prevB = -1;
    for (int y = -4; y < s.pctH + 4; y++) {
      int a, b;
      if (!cydSlashSpan(s.pctSlash, s.pctW, s.pctH, y, &a, &b)) continue;
      assert(y >= 0 && y < s.pctH);
      assert(a >= 0 && b <= s.pctW && b > a);
      if (prevA >= 0) assert(a <= prevB && b >= prevA);  // rows touch: no gaps in the stroke
      for (int k = 0; k < 2; k++) {  // the slash never paints over either dot
        const SegRect& d = s.pctDot[k];
        if (y >= d.y && y < d.y + d.h) assert(b <= d.x || a >= d.x + d.w);
      }
      prevA = a;
      prevB = b;
      rows++;
    }
    assert(rows >= s.pctH - 2);
  }
}

int main() {
  bands();
  states();
  windows();
  values();
  portraitRoster();
  landscapeRoster();
  footer();
  fitting();
  ascii();
  fonts();
  slash();
  return 0;
}
