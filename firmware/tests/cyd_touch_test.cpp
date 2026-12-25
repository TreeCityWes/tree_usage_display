// Host test for cyd_touch.h: raw readings to pixels, and what a tap opens.
#include "cyd_touch.h"
#include "cyd_face.h"
#include "golden_file.h"
#include <assert.h>

static const CydTouchCal kStock = {200, 3700, 240, 3800, false};

static void points() {
  // The four corners of the glass, in each rotation.
  const int raw[4][2] = {{200, 240}, {3700, 240}, {3700, 3800}, {200, 3800}};  // landscape TL, TR, BR, BL
  const int want[4][4][2] = {
      {{239, 0}, {239, 319}, {0, 319}, {0, 0}},    // rotation 0
      {{0, 0}, {319, 0}, {319, 239}, {0, 239}},    // rotation 1
      {{0, 319}, {0, 0}, {239, 0}, {239, 319}},    // rotation 2
      {{319, 239}, {0, 239}, {0, 0}, {319, 0}},    // rotation 3
  };
  for (int r = 0; r < 4; r++)
    for (int c = 0; c < 4; c++) {
      const CydPoint p = cydTouchPoint(raw[c][0], raw[c][1], kStock, r);
      assert(p.x == want[r][c][0] && p.y == want[r][c][1]);
    }
  // Past the glass's edges a reading clamps, and rotation 2 is rotation 0 turned round.
  assert(cydTouchPoint(0, 4095, kStock, 1).x == 0 && cydTouchPoint(0, 4095, kStock, 1).y == 239);
  for (int x = 0; x < 4096; x += 97)
    for (int y = 0; y < 4096; y += 89) {
      const CydPoint a = cydTouchPoint(x, y, kStock, 0), b = cydTouchPoint(x, y, kStock, 2);
      assert(a.x >= 0 && a.x < 240 && a.y >= 0 && a.y < 320);
      assert(a.x + b.x == 239 && a.y + b.y == 319);
    }
  // A reversed pair flips its axis; swapXY exchanges them; a degenerate pair cannot divide by zero.
  const CydTouchCal flipped = {3700, 200, 240, 3800, false}, swapped = {200, 3700, 240, 3800, true}, bad = {5, 5, 5, 5, false};
  assert(cydTouchPoint(200, 240, flipped, 1).x == 319);
  assert(cydTouchPoint(240, 3700, swapped, 1).x == 319);
  assert(cydTouchPoint(9, 9, bad, 1).x == 0);
}

static void zones() {
  // No feed or one feed: nothing to turn.
  assert(cydTouchScreen(0, 0, 100, 320, -1) == 0 && cydTouchScreen(1, 1, 10, 320, -1) == 1);
  // The roster: the feed under the finger, else the next page.
  assert(cydTouchScreen(0, 6, 100, 320, 3) == 4);
  assert(cydTouchScreen(0, 6, 100, 320, -1) == 1);
  assert(cydTouchScreen(0, 6, 100, 320, 6) == 1);
  // A detail page: the header and the name go home, the rest turns on, the last page wraps home.
  assert(cydTouchScreen(3, 6, 0, 320, -1) == 0 && cydTouchScreen(3, 6, 53, 320, -1) == 0);
  assert(cydTouchScreen(3, 6, 54, 320, -1) == 4 && cydTouchScreen(6, 6, 200, 320, -1) == 0);
  // The footer always turns the page.
  assert(cydTouchFooter(319, 320) && cydTouchFooter(287, 320) && !cydTouchFooter(286, 320));
  assert(cydTouchScreen(0, 6, 319, 320, 5) == 1 && cydTouchScreen(2, 6, 319, 320, -1) == 3);
  // Rows: every y maps to the row drawn there.
  for (int h = 240; h <= 320; h += 80)
    for (int n = 2; n <= 8; n++)
      for (int y = 0; y < h; y++) {
        const int i = cydTouchRow(y, h, n);
        const CydRect r = cydRaRow(240, h, n, i);
        assert(i >= 0 && i < n);
        if (y >= CYD_CONTENT_TOP && y < cydContentBottom(h)) assert(y >= r.y && y < r.y + r.h);
      }
  assert(cydTouchRow(100, 320, 0) == -1);
  // Cells: the middle of each face cell is that cell's feed, and an empty cell is none.
  for (int land = 0; land < 2; land++)
    for (int n = 1; n <= 8; n++) {
      const CydRect box = cydFaceBox(land ? 320 : 240, land ? 240 : 320);
      const CydFaceGrid g = cydFaceGrid(box, n, 4);
      for (int i = 0; i < g.cols * g.rows; i++) {
        const CydRect c = cydFaceCell(box, g, i);
        for (int k = 0; k < 4; k++) {  // the centre and three corners' insides
          const int x = c.x + (k & 1 ? c.w - 2 : c.w / 2), y = c.y + (k & 2 ? c.h - 2 : c.h / 2);
          assert(cydTouchCell(x, y, box.x, box.y, box.w, box.h, g.cols, g.rows, n) == (i < n ? i : -1));
        }
        for (uint8_t f = 1; f < CYD_FACE_COUNT; f++)
          if (i < n) assert(cydFaceHit(f, box, n, c.x + c.w / 2, c.y + c.h / 2) >= -1);
      }
    }
}

int main(int argc, char** argv) {
  points();
  zones();
  GoldenTable t;
  t.line("# What a tap opens. Printed by cyd_touch_test.cpp and tests/cyd-screen.test.ts; each checks this file.");
  for (int land = 0; land < 2; land++) {
    const int h = land ? 240 : 320;
    for (int n = 0; n <= 8; n++) {
      for (int screen = 0; screen <= n; screen++) {
        if (n == 1 && screen == 0) continue;
        std::string s;
        for (int y = 4; y < h; y += 13) {
          char b[8];
          snprintf(b, sizeof(b), " %d", cydTouchScreen(screen, n, y, h, screen ? -1 : cydTouchRow(y, h, n)));
          s += b;
        }
        t.line("%s n%d s%d:%s", land ? "land" : "port", n, screen, s.c_str());
      }
    }
  }
  const bool ok = t.check("touch.txt", argc > 1 && !strcmp(argv[1], "--write"));
  puts(ok ? "touch: ok" : "touch: FAILED");
  return ok ? 0 : 1;
}
