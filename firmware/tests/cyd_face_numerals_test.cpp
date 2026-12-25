// Host test for Numerals on the CYD. Run from the repo root:
// g++ -std=c++11 -Wall -Wextra -Werror -Ifirmware/include firmware/tests/cyd_face_numerals_test.cpp -o /tmp/t -lm
// /tmp/t            compare firmware/tests/golden/face_numerals.txt, check the layout and the cost
// /tmp/t --emit     print the golden table
// /tmp/t --svg out  write every scene as one HTML page
#include "face_scenes.h"

struct Draw {
  template <typename D>
  void operator()(D& d, const CydRect& box, const CydFaceFeed* f, int n, const CydFaceInk& ink) const { cydFaceNumerals(d, box, f, n, ink); }
};

static CydFaceFeed one(int state, int pct, uint8_t lv, const char* eta) {
  CydFaceFeed f = {"X", (uint8_t)state, 1, 70, 90, "", eta, 0, {}, false, "", -1, 0, -1};
  f.w[0] = CydFaceWin{"W", pct, lv, 60, "", false};
  return f;
}
// Worst level, then a projected fill, then percent; anything live beats stale, and stale beats tracked and waiting.
static int order() {
  CydFaceFeed waiting = {"X", 1, 0, 70, 90, "", "", -1, {}, false, "", -1, 0, -1};
  const CydFaceFeed up[] = {waiting, one(3, 99, 2, ""), one(2, 99, 2, ""), one(0, 0, 0, ""), one(0, 69, 0, ""), one(0, 20, 0, "OUT"), one(0, 71, 1, ""), one(0, 91, 2, ""), one(0, 400, 2, "")};
  int bad = 0;
  for (size_t i = 1; i < sizeof(up) / sizeof(up[0]); i++)
    if (cydNumeralsUrgency(up[i]) <= cydNumeralsUrgency(up[i - 1])) printf("urgency %zu is not above %zu\n", i, i - 1), bad++;
  const CydFaceFeed tie[2] = {one(0, 50, 0, ""), one(0, 50, 0, "")};
  if (cydNumeralsStage(tie, 2) != 0) printf("a tie should keep the first plan\n"), bad++;
  return bad;
}
static int plan() {
  int bad = 0;
  for (int land = 0; land < 2; land++)
    for (int n = 0; n <= 8; n++) {
      const CydRect box = land ? cydFaceBox(320, 240) : cydFaceBox(240, 320);
      const CydNumeralsPlan p = cydNumeralsPlan(box, n);
      bool ok = faceRectInside(box, p.stage) && faceRectInside(p.stage, p.block) && p.block.h >= 100;
      for (int i = 0; i < n; i++) {
        const CydRect c = cydNumeralsItem(p, i);
        ok = ok && faceRectInside(p.strip, c) && !cydRectsMeet(&p.stage, 1, c) && c.w >= 56;
      }
      if (!ok) printf("n=%d %s: the stage or the strip does not fit\n", n, land ? "land" : "port"), bad++;
    }
  return bad;
}

int main(int argc, char** argv) {
  const Scenes s = loadScenes();
  const Draw draw;
  if (argc == 3 && !strcmp(argv[1], "--svg")) return sceneSvg(s, argv[2], draw);
  int bad = 0;
  const std::string table = sceneTable(s, "Numerals", &bad, draw);
  if (argc == 2 && !strcmp(argv[1], "--emit")) return printf("%s", table.c_str()) < 0 || bad;
  bad += goldenCompare(table, "firmware/tests/golden/face_numerals.txt");
  bad += order() + plan();
  double worst = 0, full = 0;
  for (const Scene& sc : s.scenes)
    for (int land = 0; land < 2; land++) {
      CydFaceFeed f[8];
      const int n = sceneFeeds(s, sc, f), w = land ? 320 : 240, h = land ? 240 : 320;
      const CydRect box = cydFaceBox(w, h);
      const CydFaceInk ink = roleInk(sc.link, sc.light);
      const SceneDraw<Draw> all = {draw, box, f, n, ink};
      full = std::max(full, faceCost(&box, 1, w, h, all).ms());
      if (n < 2) continue;
      const CydNumeralsPlan p = cydNumeralsPlan(box, n);
      const CydRect both[2] = {p.stage, cydNumeralsItem(p, cydNumeralsStage(f, n))};
      worst = std::max(worst, faceCost(both, 2, w, h, all).ms());
    }
  printf("numerals: estimated %.1f ms for the stage and its strip cell, %.1f ms for the whole box\n", worst, full);
  if (worst > 33 || full > 66) printf("over budget\n"), bad++;
  return bad ? 1 : 0;
}
