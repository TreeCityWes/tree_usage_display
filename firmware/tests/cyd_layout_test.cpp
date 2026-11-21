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

static void durations() {
  char b[24];
  cydDurShort(b, sizeof(b), 32);
  assert(!strcmp(b, "32M"));
  cydDurShort(b, sizeof(b), 99);
  assert(!strcmp(b, "99M"));
  cydDurShort(b, sizeof(b), 100);
  assert(!strcmp(b, "1H"));
  cydDurShort(b, sizeof(b), 5999);
  assert(!strcmp(b, "99H"));
  cydDurShort(b, sizeof(b), 6000);
  assert(!strcmp(b, "4D"));
  cydDurFull(b, sizeof(b), 134);
  assert(!strcmp(b, "2H 14M"));
  cydDurFull(b, sizeof(b), 59);
  assert(!strcmp(b, "59M"));
  cydDurFull(b, sizeof(b), 60);
  assert(!strcmp(b, "1H 0M"));  // the phone's resetDuration prints the zero too
  cydDurFull(b, sizeof(b), 1440 * 3 + 4 * 60 + 59);
  assert(!strcmp(b, "3D 4H"));
  cydUsedLimit(b, sizeof(b), 58, 100, true);
  assert(!strcmp(b, "$58 / $100"));
  cydUsedLimit(b, sizeof(b), 12345, 50000, false);
  assert(!strcmp(b, "12k / 50k"));
  // A BAL balance above budget sends a negative used: the sign leads the `$`, and big values still scale.
  cydUsedLimit(b, sizeof(b), -50, 100, true);
  assert(!strcmp(b, "-$50 / $100"));
  cydUsedLimit(b, sizeof(b), -12345, 100, false);
  assert(!strcmp(b, "-12k / 100"));
}

static void status() {
  char b[32];
  // The state word outranks everything.
  assert(cydStatusText(b, sizeof(b), CYD_STATE_STALE, "FULL ~12:40PM", "5H", 30, "$1.00") == CYD_STATUS_STATE);
  assert(!strcmp(b, "STALE"));
  assert(cydStatusText(b, sizeof(b), CYD_STATE_WAITING, "", nullptr, -1, "") == CYD_STATUS_STATE);
  assert(!strcmp(b, "WAITING"));
  // Then the ETA, then the full reset, then the dollar text.
  assert(cydStatusText(b, sizeof(b), CYD_STATE_NONE, "FULL ~12:40PM", "5H", 134, "$1.00") == CYD_STATUS_ETA);
  assert(!strcmp(b, "FULL ~12:40PM"));
  assert(cydStatusText(b, sizeof(b), CYD_STATE_NONE, "", "5H", 134, "$12.40") == CYD_STATUS_RESET);
  assert(!strcmp(b, "RESET 2H 14M"));
  // A missing reset falls through to the dollar text; so does a BAL window, which reads LEFT.
  assert(cydStatusText(b, sizeof(b), CYD_STATE_NONE, "", "M", -1, "$12.40") == CYD_STATUS_SPEND);
  assert(!strcmp(b, "$12.40 SPENT"));
  assert(cydStatusText(b, sizeof(b), CYD_STATE_NONE, nullptr, "BAL", 300, "$8.10") == CYD_STATUS_SPEND);
  assert(!strcmp(b, "$8.10 LEFT"));
  assert(cydStatusText(b, sizeof(b), CYD_STATE_NONE, "", "BAL", 300, "") == CYD_STATUS_NONE && b[0] == 0);
}

// A box [x0, x1) x [y0, y1).
struct Box {
  int x0, y0, x1, y1;
};
// Whether any ink of the dial (segments from ir to r, ticks to r+8, over the 270 degree sweep) lands in b.
static bool dialHits(const CydDetail& d, const Box& b) {
  for (float deg = SEG_DIAL_START_DEG; deg <= SEG_DIAL_START_DEG + SEG_DIAL_SWEEP_DEG; deg += 0.25f) {
    for (int rad = d.ir; rad <= d.r + SEG_TICK_DIAL_OUT; rad++) {
      float x, y;
      cydDialPoint(d.cx, d.cy, (float)rad, deg, &x, &y);
      if (x >= b.x0 - 1 && x < b.x1 + 1 && y >= b.y0 - 1 && y < b.y1 + 1) return true;
    }
  }
  return false;
}
static bool insideRadius(const CydDetail& d, float x, float y, float radius) {
  return (x - d.cx) * (x - d.cx) + (y - d.cy) * (y - d.cy) < radius * radius;
}

static void detailGeometry() {
  for (int land = 0; land <= 1; land++) {
    const CydDetail d = cydDetail(land != 0);
    // The §3 arc ends: portrait y 205 outer (x 65/175) and y 194 inner (x 76/164); landscape y 175 (37/131)
    // and y 164 (48/120).
    float x, y;
    cydDialPoint(d.cx, d.cy, d.r, SEG_DIAL_START_DEG, &x, &y);
    assert((int)lroundf(y) == (land ? 175 : 205) && (int)lroundf(x) == (land ? 37 : 65));
    cydDialPoint(d.cx, d.cy, d.r, SEG_DIAL_START_DEG + SEG_DIAL_SWEEP_DEG, &x, &y);
    assert((int)lroundf(y) == (land ? 175 : 205) && (int)lroundf(x) == (land ? 131 : 175));
    cydDialPoint(d.cx, d.cy, d.ir, SEG_DIAL_START_DEG, &x, &y);
    assert((int)lroundf(y) == (land ? 164 : 194) && (int)lroundf(x) == (land ? 48 : 76));
    // 0% sits at the lower left, 70% to the upper right (angles run clockwise from 6 o'clock).
    float x0, y0, x1, y1;
    cydDialTick(d, 70, &x0, &y0, &x1, &y1);
    assert(x1 > d.cx && y1 < d.cy);
    // Tick ink spans r+2 to r+8: the caps (1 px) sit at the ends of the centre line.
    assert(fabsf(hypotf(x0 - d.cx, y0 - d.cy) - (d.r + 3)) < 0.01f);
    assert(fabsf(hypotf(x1 - d.cx, y1 - d.cy) - (d.r + 7)) < 0.01f);
    // Portrait ring top y 72, tick top y 64; landscape ring top y 62.
    assert(d.cy - d.r == (land ? 62 : 72));
    // The name (FONT4, 26 px) ends above the ticks; landscape's slot ends before the right column.
    const Box name = {CYD_EDGE, d.nameY4, d.nameRight, d.nameY4 + 26};
    assert(name.y1 == (land ? 52 : 54) && !dialHits(d, name));
    assert(d.nameY2 + 8 == d.nameY4 + 13);  // the FONT2 fallback keeps the FONT4 middle
    // The window word (<= 60 px, 16 px tall) sits in the open gap, clear of every segment and tick.
    const Box word = {d.cx - CYD_WORD_MAX_W / 2, d.wordCy - 8, d.cx + CYD_WORD_MAX_W / 2, d.wordCy + 8};
    assert(word.y0 == (land ? 176 : 196) && !dialHits(d, word));
    // The status slot sits below all dial ink and inside the content band.
    const Box st = {d.cx - d.statusW / 2, d.statusCy - 8, d.cx + d.statusW / 2, d.statusCy + 8};
    assert(st.x0 == CYD_EDGE && st.y0 == (land ? 195 : 214) && !dialHits(d, st));
    assert(st.y0 >= word.y1 && st.y1 <= cydContentBottom(land ? 240 : 320));
    // Digits, middle-centred: both sizes (and 999+, and the waiting `--`) stay inside the inner radius.
    const int values[] = {0, 42, 100, 999, 5000};
    for (int v : values) {
      for (int waiting = 0; waiting <= 1; waiting++) {
        const int h = cydDigitH(d.h2, d.h3, v, waiting != 0);
        const SegDigitSize* s = segDigitSize(h);
        assert(s);
        SegDigitLayout lay;
        segDigitLayout(s, v, waiting != 0, 0, &lay);
        const int right = cydCentredRight(d.digitCx, lay.w);
        const int left = right - lay.w, top = d.digitCy - h / 2;
        assert(abs((left + right) - 2 * d.digitCx) <= 1);
        const float lim = d.ir - 2.0f;
        assert(insideRadius(d, left, top, lim) && insideRadius(d, right, top, lim));
        assert(insideRadius(d, left, top + h, lim) && insideRadius(d, right, top + h, lim));
        assert(top + h <= word.y0);
      }
    }
  }
  // Portrait rows: the two row tops, bars and ticks inside the content band, clear of the dial and status.
  const CydDetail p = cydDetail(false);
  assert(cydDetailRowTop(0) == 246 && cydDetailRowTop(1) == 270);
  assert(cydDetailRowTop(1) + 16 <= 294);
  assert(cydLineBarTop(cydDetailRowTop(1), CYD_DP_BAR_H) + CYD_DP_BAR_H + SEG_TICK_BAR_OVERHANG <= 294);
  const Box rows = {CYD_EDGE, cydDetailRowTop(0), CYD_DP_TEXT_RIGHT, cydDetailRowTop(1) + 16};
  assert(!dialHits(p, rows) && rows.y0 >= p.statusCy + 8);
  assert(segBarTrim(CYD_DP_BAR_RIGHT - CYD_DP_BAR_X) == 99);  // 84-183 exact
  assert(CYD_DP_ROW_TEXT_ROOM == 45);
  for (int tw = 0; tw <= 80; tw++) assert(cydDetailRowBarRight(tw) + 4 <= CYD_DP_TEXT_RIGHT - tw);
  // Landscape right column: blocks at 62 and 122, a 139 px bar, inside the content band and clear of the dial.
  const CydDetail l = cydDetail(true);
  assert(cydDetailBlockTop(0) == 62 && cydDetailBlockTop(1) == 122);
  assert(segBarTrim(CYD_DL_COL_RIGHT - CYD_DL_COL_X) == 139);
  assert(cydDetailBlockTop(1) + CYD_DL_BLOCK_H <= 214 && CYD_DL_TEXT_DY + 16 <= CYD_DL_BLOCK_H);
  assert(CYD_DL_BAR_DY + CYD_DL_BAR_H + SEG_TICK_BAR_OVERHANG <= CYD_DL_TEXT_DY);
  const Box col = {CYD_DL_COL_X, cydDetailBlockTop(0), CYD_DL_COL_RIGHT, cydDetailBlockTop(1) + CYD_DL_BLOCK_H};
  assert(!dialHits(l, col) && l.nameRight <= CYD_DL_COL_X && l.cx + l.statusW / 2 <= CYD_DL_COL_X);
  assert(CYD_DL_COL_RIGHT <= 320 - CYD_EDGE);
}

static void detailRows() {
  int out[2];
  // 5H 70, W 20, M 50: the dial is 5H; rows are M then W (next-worst first).
  const int a[] = {70, 20, 50};
  assert(cydDetailRows(a, 3, out) == 2 && out[0] == 2 && out[1] == 1);
  // Ties keep payload order, and the dial (first of the tied maxima) is skipped.
  const int b[] = {40, 40, 40};
  assert(cydDetailRows(b, 3, out) == 2 && out[0] == 1 && out[1] == 2);
  const int c[] = {10, 90};
  assert(cydDetailRows(c, 2, out) == 1 && out[0] == 0);
  assert(cydDetailRows(c, 1, out) == 0);
  assert(cydDetailRows(c, 0, out) == 0);
}

static void selection() {
  const char* abc[] = {"anthropic", "openai", "grok"};
  const char* ac[] = {"anthropic", "grok"};
  const char* one[] = {"openai"};
  // The detail page follows its feed id when the list reorders or shrinks.
  assert(cydSelectScreen(true, "grok", 2, abc, 3) == 3);
  assert(cydSelectScreen(true, "grok", 2, ac, 2) == 2);
  // The feed is gone: back to the roster, or to the only detail page.
  assert(cydSelectScreen(true, "openai", 1, ac, 2) == 0);
  assert(cydSelectScreen(true, "grok", 2, one, 1) == 1);
  // One feed always pins to its detail page; none shows the (empty) roster.
  assert(cydSelectScreen(false, "", 0, one, 1) == 1);
  assert(cydSelectScreen(true, "x", 0, abc, 0) == 0);
  // The roster stays the roster; a pinned single feed that gains company keeps its page.
  assert(cydSelectScreen(false, "", -1, abc, 3) == 0);
  assert(cydSelectScreen(true, "openai", 0, abc, 3) == 2);
  // A payload without ids falls back to the old index.
  const char* none[] = {"", "", ""};
  assert(cydSelectScreen(true, "", 1, none, 3) == 2 && cydSelectScreen(true, "", 5, none, 3) == 0);
  // A repeated id: the old position wins while it still carries the id; an ambiguous move goes to the roster;
  // a single surviving copy is followed.
  const char* dup[] = {"grok", "openai", "grok"};
  assert(cydSelectScreen(true, "grok", 2, dup, 3) == 3 && cydSelectScreen(true, "grok", 0, dup, 3) == 1);
  assert(cydSelectScreen(true, "grok", 1, dup, 3) == 0);
  assert(cydSelectScreen(true, "openai", 0, dup, 3) == 2);
  // 1 -> 0 -> 1: the empty roster, then the lone feed pinned again.
  assert(cydSelectScreen(true, "openai", 0, one, 0) == 0 && cydSelectScreen(false, "", -1, one, 1) == 1);
  // Eight feeds with the last one selected, then the roster shrinks: it follows the id, or goes home.
  const char* eight[] = {"a", "b", "c", "d", "e", "f", "g", "h"};
  const char* shrunkKeep[] = {"a", "h", "c"};
  const char* shrunkGone[] = {"a", "b", "c"};
  assert(cydSelectScreen(true, "h", 7, eight, 8) == 8);
  assert(cydSelectScreen(true, "h", 7, shrunkKeep, 3) == 2 && cydSelectScreen(true, "h", 7, shrunkGone, 3) == 0);
  // Navigation: roster, each detail, home; one feed stays pinned.
  assert(cydNextScreen(0, 3) == 1 && cydNextScreen(3, 3) == 0);
  assert(cydNextScreen(1, 1) == 1 && cydNextScreen(0, 1) == 1);
  assert(cydNextScreen(0, 0) == 0);
  assert(cydRosterShown(0) && !cydRosterShown(1) && cydRosterShown(2));
  // One feed: no pips (the footer hides them), so no page indicator to keep in step.
  assert(cydPipCount(2, 1) == 0);
}

static void frames() {
  assert(cydFrameMode(true, false) == CYD_FRAME_LIVE && cydFrameMode(true, true) == CYD_FRAME_LIVE);
  assert(cydFrameMode(false, true) == CYD_FRAME_MUTED && cydFrameMode(false, false) == CYD_FRAME_COLD);
  // Push once per transition; a repeated failure pushes nothing...
  assert(cydLinkLostPush(true, true, false, false));
  assert(!cydLinkLostPush(false, true, false, true));  // muted frames print no reason
  // ...except a cold start whose reason changed, or when nothing link-lost is on screen yet.
  assert(cydLinkLostPush(false, true, true, true) && !cydLinkLostPush(false, true, true, false));
  assert(cydLinkLostPush(false, false, false, false));
}

static void backlight() {
  const uint8_t LOW = 40, MED = 120, FULL = 255;
  // Quiet hours override the demo floor: dark, or BL_LOW while woken.
  assert(cydBacklightTarget(true, false, true, FULL, LOW, MED) == 0);
  assert(cydBacklightTarget(true, true, true, FULL, LOW, MED) == LOW);
  // Demo raises a dim tier to BL_MED, never lowers a bright one.
  assert(cydBacklightTarget(false, false, true, LOW, LOW, MED) == MED);
  assert(cydBacklightTarget(false, false, true, FULL, LOW, MED) == FULL);
  assert(cydBacklightTarget(false, false, false, LOW, LOW, MED) == LOW);
  assert(cydBacklightRampMs(true, 0) == 1500 && cydBacklightRampMs(true, LOW) == 400);
  assert(cydBacklightRampMs(false, 0) == 400 && cydBacklightRampMs(false, FULL) == 400);
  // Linear ramp: ends, middle, and retarget from the current value.
  CydRamp r = {FULL, FULL, 0, 0};
  assert(cydRampAt(r, 12345) == FULL);
  cydRampTo(r, 0, 1000, 1500);
  assert(cydRampAt(r, 1000) == FULL && cydRampAt(r, 1750) == 128 && cydRampAt(r, 2500) == 0);
  assert(cydRampAt(r, 99999) == 0);
  cydRampTo(r, 0, 1200, 1500);  // same target: the running fade is left alone
  assert(r.startMs == 1000);
  cydRampTo(r, LOW, 1750, 400);  // a BOOT wake mid-fade ramps from 128, not from 255 or 0
  assert(r.from == 128 && cydRampAt(r, 1950) == 84 && cydRampAt(r, 2150) == LOW);
  // millis() rollover mid-ramp.
  CydRamp w = {0, 200, 0xFFFFFF00u, 400};
  assert(cydRampAt(w, 0xFFFFFF00u + 200) == 100 && cydRampAt(w, 0x00000100u) == 200);
  // A finished ramp is retired, so it cannot replay 2^32 ms later; a running one is left alone.
  CydRamp s = {FULL, 0, 1000, 1500};
  cydRampSettle(s, 1700);
  assert(s.durMs == 1500 && cydRampAt(s, 1700) == 136);
  cydRampSettle(s, 2500);
  assert(s.durMs == 0 && s.from == 0 && s.to == 0);
  // 2^32 ms after the start, millis() reads 1750 again: unsettled, that sampled 128 (mid-fade); settled, 0.
  assert(cydRampAt(s, 1750) == 0);
  // The quiet wake ends after 30 s of elapsed time, across a millis() wrap too.
  assert(!cydWakeOver(1000, 1000) && !cydWakeOver(30999, 1000) && cydWakeOver(31000, 1000));
  assert(!cydWakeOver(0x00000100u, 0xFFFFFF00u) && cydWakeOver(0xFFFFFF00u + 30000u, 0xFFFFFF00u));
}

// The detail and cold-start "fits" claims against the real FONT2/FONT4 widths.
static void detailFonts() {
  const CydDetail p = cydDetail(false), l = cydDetail(true);
  // Status slot: the full reset forms, the showreel ETA and the dollar text fit the 152 px landscape slot.
  assert(kFont2("RESET 2H 14M") <= l.statusW && kFont2("RESET 23H 59M") <= l.statusW);
  assert(kFont2("RESET 99D 23H") <= l.statusW && kFont2("FULL ~12:40PM") <= l.statusW);
  assert(kFont2("$1234.56 SPENT") <= l.statusW && kFont2("$99.99 LEFT") <= l.statusW);
  assert(l.statusW < p.statusW && p.statusW == 224);
  // Window words fit their 60 px slot, so the full word always shows.
  const char* codes[] = {"H", "5H", "D", "W", "M", "BAL"};
  for (const char* c : codes) assert(cydWindowLabel(c, CYD_WORD_MAX_W, kFont2) == cydWindowWord(c));
  assert(kFont2("BALANCE") == 55);
  assert(!strcmp(cydWindowLabel("XYZQ", 60, kFont2), "XYZQ"));  // an unknown code prints as itself
  // Names: the showreel's widest name in FONT4 fits both detail slots.
  assert(kFont4("CLAUDE API") <= l.nameRight - CYD_EDGE);
  // Cold start: LINK LOST in FONT4 fits the name slot; the reasons fit the status slot.
  assert(kFont4("LINK LOST") == 121 && kFont4("LINK LOST") <= l.nameRight - CYD_EDGE);
  const char* reasons[] = {"connecting", "wifi dropped", "http -1", "http 503", "http -99", "ota failed"};
  for (const char* r : reasons) assert(kFont2(r) <= l.statusW);
  // Portrait rows: code | p% (right to 76) | bar from 84 | reset (right to 232).
  assert(CYD_EDGE + kFont2("BAL") + 4 <= CYD_DP_PCT_RIGHT - kFont2("100%"));
  assert(CYD_DP_PCT_RIGHT - kFont2("999+") >= CYD_EDGE + kFont2("5H") + 4 && CYD_DP_PCT_RIGHT + 8 == CYD_DP_BAR_X);
  assert(cydDetailRowBarRight(kFont2("99M")) == CYD_DP_BAR_RIGHT);
  assert(cydDetailRowBarRight(kFont2("STALE")) == CYD_DP_BAR_RIGHT);  // 39 px fits the 45 px room
  assert(cydDetailRowBarRight(kFont2("TRACKED")) == 172);              // 56 px: the end rule pulls the bar in
  // Landscape blocks: code and p% share the 140 px line; the state word fits at +36.
  assert(kFont2("BAL") + 6 + kFont2("999+") <= CYD_DL_COL_RIGHT - CYD_DL_COL_X);
  assert(kFont2("TRACKED") <= CYD_DL_COL_RIGHT - CYD_DL_COL_X);
  // used / limit: the widest the formatter makes (4 digits, or `12k`) fits both slots.
  assert(kFont2("$9999 / $9999") <= CYD_DL_COL_RIGHT - CYD_DL_COL_X && kFont2("$9999 / $9999") <= p.statusW);
}

int main() {
  durations();
  status();
  detailGeometry();
  detailRows();
  selection();
  frames();
  backlight();
  detailFonts();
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
