#include "cyd_layout.h"
#include <assert.h>
#include <string.h>
#include "tft_font_widths.h"

// A fixed-pitch stand-in for TFT_eSPI's textWidth.
struct Mono {
  int px;
  int operator()(const char* s) const { return (int)strlen(s) * px; }
};

// The arguments are written as parseHexRole (main.cpp) writes them: that is the form the old macro got wrong.
static uint16_t fromHex(long v) { return C565((v >> 16) & 0xFF, (v >> 8) & 0xFF, v & 0xFF); }
static void colours() {
  assert(C565(4, 10, 18) == 0x0042);  // same values as rgb565 in tests/idle-window.test.ts
  assert(fromHex(0x040A12) == 0x0042 && fromHex(0x12344C) == 0x11A9 && fromHex(0x104D2E) == 0x1265);
  assert(fromHex(0xFFFFFF) == 0xFFFF && fromHex(0x000000) == 0x0000);
  assert(fromHex(0x0000F8) == 0x001F && fromHex(0x000007) == 0x0000);
  assert(fromHex(0xFF4D5E) == C565(255, 77, 94));
}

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
  // The detail rows: the other windows, worst first. main.cpp's detailRows ranks an idle window at -1, so the
  // window cydDetailRows leaves out is the idle-aware dial (cydRaDialWindow) whenever one is live.
  int out[2];
  const int b[] = {70, 20, 50};
  assert(cydDetailRows(b, 3, out) == 2 && out[0] == 2 && out[1] == 1);
  const int idle0[] = {-1, 0, 0};  // 5H idle, W 0, M 0: the dial is W (not the idle 5H), rows M then 5H
  assert(cydDialWindow(idle0, 3) == 1 && cydDetailRows(idle0, 3, out) == 2 && out[0] == 2 && out[1] == 0);
  const int idle1[] = {30, -1, 10};
  assert(cydDialWindow(idle1, 3) == 0 && cydDetailRows(idle1, 3, out) == 2 && out[0] == 2 && out[1] == 1);
}

// A3: a detail row's right text exactly as drawn (cydDetailRowText); labelSig hashes this string, so the label
// pushes exactly when the text changes, not every minute.
static void rowText() {
  char a[12], b[12];
  cydDetailRowText(a, sizeof(a), CYD_STATE_NONE, "5H", 239, false);
  cydDetailRowText(b, sizeof(b), CYD_STATE_NONE, "5H", 238, false);
  assert(!strcmp(a, "3H") && !strcmp(a, b));  // the short bucket is unchanged: no push
  cydDetailRowText(a, sizeof(a), CYD_STATE_NONE, "5H", 99, false);
  cydDetailRowText(b, sizeof(b), CYD_STATE_NONE, "5H", 100, false);
  assert(!strcmp(a, "99M") && !strcmp(b, "1H"));  // 99 -> 100 changes the text (Grok)
  cydDetailRowText(a, sizeof(a), CYD_STATE_NONE, "W", 59, false);
  cydDetailRowText(b, sizeof(b), CYD_STATE_NONE, "W", 60, false);
  assert(!strcmp(a, "59M") && !strcmp(b, "60M"));
  cydDetailRowText(a, sizeof(a), CYD_STATE_NONE, "W", 1439, false);
  cydDetailRowText(b, sizeof(b), CYD_STATE_NONE, "W", 1440, false);
  assert(!strcmp(a, "23H") && !strcmp(b, "24H"));
  cydDetailRowText(a, sizeof(a), CYD_STATE_NONE, "W", 5999, false);
  cydDetailRowText(b, sizeof(b), CYD_STATE_NONE, "W", 6000, false);
  assert(!strcmp(a, "99H") && !strcmp(b, "4D"));
  // Missing <-> present, BAL, idle and a state word: what is drawn, and nothing for a hidden reset.
  cydDetailRowText(a, sizeof(a), CYD_STATE_NONE, "5H", -1, false);
  assert(!strcmp(a, ""));
  cydDetailRowText(a, sizeof(a), CYD_STATE_NONE, "5H", 0, false);
  assert(!strcmp(a, "0M"));  // a zero reset is present, unlike a missing one
  cydDetailRowText(a, sizeof(a), CYD_STATE_NONE, "BAL", 120, false);
  assert(!strcmp(a, ""));
  cydDetailRowText(a, sizeof(a), CYD_STATE_NONE, "5H", 120, true);
  assert(!strcmp(a, ""));
  cydDetailRowText(a, sizeof(a), CYD_STATE_STALE, "5H", 120, false);
  cydDetailRowText(b, sizeof(b), CYD_STATE_STALE, "5H", 119, false);
  assert(!strcmp(a, "STALE") && !strcmp(a, b));  // the state word hides the reset: minutes push nothing
  // The status slot's full form (cydStatusText): every minute changes it while it is shown.
  char s1[32], s2[32];
  cydStatusText(s1, sizeof(s1), CYD_STATE_NONE, "", "5H", 239, "");
  cydStatusText(s2, sizeof(s2), CYD_STATE_NONE, "", "5H", 238, "");
  assert(!strcmp(s1, "RESET 3H 59M") && !strcmp(s2, "RESET 3H 58M"));
  cydStatusText(s1, sizeof(s1), CYD_STATE_NONE, "", "5H", 59, "");
  cydStatusText(s2, sizeof(s2), CYD_STATE_NONE, "", "5H", 60, "");
  assert(!strcmp(s1, "RESET 59M") && !strcmp(s2, "RESET 1H 0M"));
  cydStatusText(s1, sizeof(s1), CYD_STATE_NONE, "", "5H", 1439, "");
  cydStatusText(s2, sizeof(s2), CYD_STATE_NONE, "", "5H", 1440, "");
  assert(!strcmp(s1, "RESET 23H 59M") && !strcmp(s2, "RESET 1D 0H"));
  // An ETA hides the reset, so a minute changes nothing there.
  cydStatusText(s1, sizeof(s1), CYD_STATE_NONE, "OUT ~3:40PM", "5H", 239, "");
  cydStatusText(s2, sizeof(s2), CYD_STATE_NONE, "OUT ~3:40PM", "5H", 238, "");
  assert(!strcmp(s1, s2));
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

static void footer() {
  assert(cydPipCount(9, 8) == 9 && cydPipCount(3, 1) == 0 && cydPipCount(12, 8) == 9);
  assert(cydPipsWidth(9) == 9 * 6 + 8 * 3 && cydPipsWidth(0) == 0);
  assert(cydPipX(240, 3, 0) == (240 - 24) / 2 && cydPipX(240, 3, 1) == cydPipX(240, 3, 0) + 9);
  assert(cydFooterKind(true, true, 3, 2) == CYD_FOOT_EMPTY);
  assert(cydFooterKind(false, true, 3, 2) == CYD_FOOT_LINK_LOST);
  assert(cydFooterKind(false, false, 0, 2) == CYD_FOOT_NO_FRESH);
  assert(cydFooterKind(false, false, 2, 1) == CYD_FOOT_ALERTS);
  assert(cydFooterKind(false, false, 2, 0) == CYD_FOOT_NOMINAL);
  assert(cydFooterKind(false, false, 2, 0, 1) == CYD_FOOT_TIGHT);
  assert(cydFooterKind(false, false, 2, 1, 1) == CYD_FOOT_ALERTS);
  assert(cydFooterKind(false, true, 2, 0, 1) == CYD_FOOT_LINK_LOST);
  {  // a run-out loses its words, never its time, as the room shrinks
    char t[18];
    const auto cells = [](const char* s) { return (int)strlen(s); };
    for (int room = 0; room <= 17; room++) {
      cydEtaFit(t, sizeof(t), "5H OUT ~3:44AM", room, cells);
      assert((int)strlen(t) <= room);
      assert(!*t || strchr(t, '3'));
    }
    cydEtaKey(t, sizeof(t), "5H OUT ~3:44AM");
    assert(!strcmp(t, "5H"));
    cydEtaKey(t, sizeof(t), "OUT ~3:44AM");
    assert(!*t);
  }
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
  // (The roster's slot fits are cyd_roster_test's golden table now; these are the raw widths it relies on.)
  assert(kFont2("TRACKED") == 56 && kFont2("WAITING") == 50 && kFont2("STALE") == 39);
  assert(kFont2("999+") == 30 && kFont2("100%") == 33 && kFont2("999%") == 33);
  // Single-unit resets (cydDurShort: up to 99M, 99H, then days) are 26 px or less.
  assert(kFont2("99M") == 26 && kFont2("99H") <= 26 && kFont2("31D") <= 26);
  // The showreel's widest name in FONT4.
  assert(kFont4("CLAUDE API") == 142);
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
  assert(cydStatusText(b, sizeof(b), CYD_STATE_STALE, "OUT ~12:40PM", "5H", 30, "$1.00") == CYD_STATUS_STATE);
  assert(!strcmp(b, "STALE"));
  assert(cydStatusText(b, sizeof(b), CYD_STATE_WAITING, "", nullptr, -1, "") == CYD_STATUS_STATE);
  assert(!strcmp(b, "WAITING"));
  // Then the ETA, then the full reset, then the dollar text.
  assert(cydStatusText(b, sizeof(b), CYD_STATE_NONE, "OUT ~12:40PM", "5H", 134, "$1.00") == CYD_STATUS_ETA);
  assert(!strcmp(b, "OUT ~12:40PM"));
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

static bool pickIs(const CydDetailPick& p, int dial, int head, int nRows, int r0, int r1, bool usedLimit) {
  return p.dial == dial && p.head == head && p.nRows == nRows && p.rows[0] == r0 && p.rows[1] == r1 &&
         p.usedLimit == usedLimit;
}

// Round-2 fix 1: one selection for the detail page (the drawer, labelSig and the phone's detailWindows()).
static void detailPick() {
  const bool live[] = {false, false, false};
  // Live feeds match cydDialWindow + cydDetailRows: the worst on the dial, the others next-worst first.
  const int a[] = {70, 20, 50};
  assert(pickIs(cydDetailPick(a, live, 3), 0, -1, 2, 2, 1, false));
  const int tie[] = {40, 40, 40};
  assert(pickIs(cydDetailPick(tie, live, 3), 0, -1, 2, 1, 2, false));  // first on ties, payload order after
  const int two[] = {10, 90};
  assert(pickIs(cydDetailPick(two, live, 2), 1, -1, 1, 0, -1, false));
  // One live window: the only page that prints `used / limit`.
  assert(pickIs(cydDetailPick(two, live, 1), 0, -1, 0, -1, -1, true));
  assert(pickIs(cydDetailPick(two, nullptr, 1), 0, -1, 0, -1, -1, true));  // no idle flags: all live
  // A waiting feed: nothing at all.
  assert(pickIs(cydDetailPick(two, live, 0), -1, -1, 0, -1, -1, false));
  // An idle window never takes the dial, and sits after the live rows whatever its (zero) percent.
  const int z[] = {0, 0, 0};
  const bool idle0[] = {true, false, false};  // 5H idle, W 0, M 0: W on the dial, rows M then 5H
  assert(pickIs(cydDetailPick(z, idle0, 3), 1, -1, 2, 2, 0, false));
  const int m[] = {0, 30, 10};
  const bool idleFirst[] = {true, false, false};
  assert(pickIs(cydDetailPick(m, idleFirst, 3), 1, -1, 2, 2, 0, false));
  const int m2[] = {30, 0, 0};
  const bool idleTail[] = {false, true, true};  // two idle rows keep payload order
  assert(pickIs(cydDetailPick(m2, idleTail, 3), 0, -1, 2, 1, 2, false));
  const bool idleMid[] = {false, true, false};  // live W 0 goes ahead of the idle 5H... in payload slot 1
  assert(pickIs(cydDetailPick(m2, idleMid, 3), 0, -1, 2, 2, 1, false));
  // Every window idle (1, 2 and 3 of them): the dial waits, the first window is the head, the rest are rows in
  // payload order, and `used / limit` is suppressed even for the one-window feed.
  const bool all[] = {true, true, true};
  assert(pickIs(cydDetailPick(z, all, 1), -1, 0, 0, -1, -1, false));
  assert(pickIs(cydDetailPick(z, all, 2), -1, 0, 1, 1, -1, false));
  assert(pickIs(cydDetailPick(z, all, 3), -1, 0, 2, 1, 2, false));
  // A stray percent on an idle window changes nothing (the server sends 0; the parser must not rely on it).
  const int stray[] = {55, 80, 5};
  assert(pickIs(cydDetailPick(stray, all, 3), -1, 0, 2, 1, 2, false));
  assert(pickIs(cydDetailPick(stray, idleMid, 3), 0, -1, 2, 2, 1, false));
  // More than three windows are never read.
  const int four[] = {1, 2, 3, 99};
  const bool live4[] = {false, false, false, false};
  assert(pickIs(cydDetailPick(four, live4, 4), 2, -1, 2, 1, 0, false));
}

// Round-2 fix 1: the all-idle head (`5H idle`) in the window-word slot, in both orientations, with the real
// FONT2 widths. No third row: at most two windows are left over, in the two existing row slots.
static void idleHead() {
  const int idleW = kFont2(CYD_IDLE_WORD);
  assert(idleW == 22 && !strcmp(CYD_IDLE_WORD, "idle"));
  const char* codes[] = {"H", "5H", "D", "W", "M", "BAL", "XYZQ"};
  for (int land = 0; land <= 1; land++) {
    const CydDetail d = cydDetail(land != 0);
    const Box word = {d.cx - CYD_WORD_MAX_W / 2, d.wordCy - 8, d.cx + CYD_WORD_MAX_W / 2, d.wordCy + 8};
    for (const char* c : codes) {
      const CydIdleHead h = cydIdleHead(c, d.cx, kFont2);
      const int labelW = kFont2(h.label);
      // The label is the full word when the pair fits the 60 px slot, else the code; never anything else.
      const bool wordFits = kFont2(cydWindowWord(c)) + CYD_HEAD_GAP + idleW <= CYD_WORD_MAX_W;
      assert(!strcmp(h.label, wordFits ? cydWindowWord(c) : c));
      assert(h.w == labelW + CYD_HEAD_GAP + idleW);
      assert(h.idleX == h.labelX + labelW + CYD_HEAD_GAP);
      assert(abs((2 * h.labelX + h.w) - 2 * d.cx) <= 1);  // centred on the dial
      // Known codes stay inside the slot, so they are clear of every segment and tick (detailGeometry).
      if (strcmp(c, "XYZQ") != 0) assert(h.labelX >= word.x0 && h.labelX + h.w <= word.x1);
      const Box head = {h.labelX, word.y0, h.labelX + h.w, word.y1};
      assert(!dialHits(d, head));
      // Below the waiting `--` and above the status slot, as the window word is.
      assert(head.y1 <= d.statusCy - 8);
    }
    // The cases the panel shows: Claude's `5H idle` (the code: `5 HOUR idle` is 73 px), and a full word.
    const CydIdleHead five = cydIdleHead("5H", d.cx, kFont2);
    assert(!strcmp(five.label, "5H") && five.w == 16 + CYD_HEAD_GAP + 22);
    assert(!strcmp(cydIdleHead("H", d.cx, kFont2).label, "HOUR"));
  }
  // The two leftover idle windows use the existing rows: nothing new below the status slot or in the column.
  const bool all[] = {true, true, true};
  const int z[] = {0, 0, 0};
  assert(cydDetailPick(z, all, 3).nRows == 2);
  assert(cydDetailRowTop(1) + 16 <= cydContentBottom(320));
  assert(cydDetailBlockTop(1) + CYD_DL_BLOCK_H <= cydContentBottom(240));
}

// Round-2 fix 5: the footer exactly as drawn (drawFooter draws this view and labelSig hashes it).
static void footerViews() {
  const char* hhmm = "14:05";
  for (int land = 0; land <= 1; land++) {
    const int w = land ? 320 : 240;
    // Cold start: empty, no pips.
    CydFooterView v = cydFooterView(true, true, 2, 3, hhmm, w, 7, 6, kFont2);
    assert(v.kind == CYD_FOOT_EMPTY && v.pips == 0 && v.text[0] == 0 && v.ink == CYD_FOOT_INK_DIM);
    // Link lost outranks everything else, takes the centre and is `warn`.
    v = cydFooterView(false, true, 2, 3, hhmm, w, 7, 6, kFont2);
    assert(v.kind == CYD_FOOT_LINK_LOST && v.pips == 0 && !strcmp(v.text, "LINK LOST 14:05"));
    assert(v.ink == CYD_FOOT_INK_WARN && kFont2(v.text) <= w - 2 * CYD_EDGE);
    v = cydFooterView(false, true, -1, 0, nullptr, w, 7, 6, kFont2);
    assert(!strcmp(v.text, "LINK LOST "));  // no good poll yet: no time, and no crash on a null clock
    // No eligible feed (severity -1): NO FRESH DATA in `dim`, alerts or not, no pips.
    v = cydFooterView(false, false, -1, 2, hhmm, w, 7, 6, kFont2);
    assert(v.kind == CYD_FOOT_NO_FRESH && v.pips == 0 && !strcmp(v.text, "NO FRESH DATA"));
    assert(v.ink == CYD_FOOT_INK_DIM);
    // NOMINAL: `dim`, with the pips.
    v = cydFooterView(false, false, 0, 0, hhmm, w, 7, 6, kFont2);
    assert(v.kind == CYD_FOOT_NOMINAL && v.pips == 7 && !strcmp(v.text, "NOMINAL") && v.ink == CYD_FOOT_INK_DIM);
    v = cydFooterView(false, false, 1, 0, hhmm, w, 7, 6, kFont2);
    assert(v.kind == CYD_FOOT_NOMINAL && v.ink == CYD_FOOT_INK_DIM);  // a warn feed below its alert is still nominal
    // One feed: no pips.
    v = cydFooterView(false, false, 0, 0, hhmm, w, 2, 1, kFont2);
    assert(v.pips == 0 && !strcmp(v.text, "NOMINAL"));
    // Alerts: the worst eligible level, at least `warn`; singular and plural.
    v = cydFooterView(false, false, 2, 1, hhmm, w, 3, 2, kFont2);
    assert(v.kind == CYD_FOOT_ALERTS && v.pips == 3 && !strcmp(v.text, "1 ALERT") && v.ink == CYD_FOOT_INK_CRIT);
    v = cydFooterView(false, false, 1, 3, hhmm, w, 3, 2, kFont2);
    assert(!strcmp(v.text, "3 ALERTS") && v.ink == CYD_FOOT_INK_WARN);
    v = cydFooterView(false, false, 0, 2, hhmm, w, 3, 2, kFont2);
    assert(!strcmp(v.text, "2 ALERTS") && v.ink == CYD_FOOT_INK_WARN);
    // The words always clear the pips at both widths, up to the 9-pip maximum (8 feeds, one roster page).
    v = cydFooterView(false, false, 2, 8, hhmm, w, 9, 8, kFont2);
    assert(v.pips == 9 && !strcmp(v.text, "8 ALERTS"));
    assert(w - CYD_EDGE - kFont2(v.text) >= cydPipX(w, 9, 0) + cydPipsWidth(9) + 6);
  }
  // The number alone when the words miss the room right of the pips (a measure three times as wide).
  const Mono wide = {22};
  CydFooterView v = cydFooterView(false, false, 2, 8, hhmm, 240, 9, 8, wide);
  assert(v.kind == CYD_FOOT_ALERTS && !strcmp(v.text, "8") && v.ink == CYD_FOOT_INK_CRIT);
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
  assert(cydLinkLostPush(true, true, false));
  assert(!cydLinkLostPush(false, true, false));
  // ...except when the printed reason changed (0.8.0: the footer of a muted page prints it too), or when nothing
  // link-lost is on screen yet.
  assert(cydLinkLostPush(false, true, true));
  assert(cydLinkLostPush(false, false, false));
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
  assert(kFont2("RESET 99D 23H") <= l.statusW && kFont2("OUT ~12:40PM") <= l.statusW);
  // The ETA forms that name a day (formatEta in quotas.ts), at their widest.
  assert(kFont2("OUT ~WED 12AM") <= l.statusW && kFont2("OUT ~MAR 30") <= l.statusW);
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
  detailPick();
  idleHead();
  footerViews();
  selection();
  frames();
  backlight();
  detailFonts();
  colours();
  bands();
  states();
  windows();
  values();
  rowText();
  footer();
  fitting();
  ascii();
  fonts();
  slash();
  return 0;
}
