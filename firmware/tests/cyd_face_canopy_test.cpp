// Host test for Canopy on the CYD. Run from the repo root:
// g++ -std=c++11 -Wall -Wextra -Werror -Ifirmware/include firmware/tests/cyd_face_canopy_test.cpp -o /tmp/t -lm
// /tmp/t            compare firmware/tests/golden/face_canopy.txt, check the layout and the cost
// /tmp/t --emit     print the golden table
// /tmp/t --svg out  write every scene as one HTML page
#include "face_scenes.h"

struct Draw {
  template <typename D>
  void operator()(D& d, const CydRect& box, const CydFaceFeed* f, int n, const CydFaceInk& ink) const { cydFaceCanopy(d, box, f, n, ink); }
};

// Every tree stands inside its cell, clear of the name and the number, at every feed count.
static int cells() {
  int bad = 0;
  for (int land = 0; land < 2; land++)
    for (int n = 1; n <= 8; n++) {
      const CydRect box = land ? cydFaceBox(320, 240) : cydFaceBox(240, 320);
      for (int i = 0; i < n; i++) {
        const CydCanopyCell c = cydCanopyCell(box, n, i);
        const CydRect tree = {(int16_t)(c.cx - c.size / 2), (int16_t)(c.ground - c.size), c.size, c.size};
        const CydRect num = {c.numX, c.numY, c.numW, c.numH};
        if (!faceRectInside(box, c.cell) || !faceRectInside(c.cell, tree) || !faceRectInside(c.cell, num) || cydRectsMeet(&tree, 1, num) ||
            c.size < 40)
          printf("n=%d %s cell %d: the tree or the number does not fit (tree %d)\n", n, land ? "land" : "port", i, c.size), bad++;
      }
    }
  return bad;
}
// Cluster i falls at 5 * (i + 1) percent, so the crown only ever thins as usage rises, and 100 % is bare.
static int leaves() {
  int bad = 0;
  size_t last = 0;
  const CydRect box = cydFaceBox(240, 320);
  for (int pct = 0; pct <= 100; pct++) {
    CydFaceFeed f = {"CLAUDE", 0, 1, 70, 90, "", "", 0, {}, false, "", -1, 0, -1};
    f.w[0] = CydFaceWin{"W", pct, 0, -1, "", false};
    RoleDev d;
    cydFaceCanopy(d, box, &f, 1, roleInk(true));
    size_t crown = 0;  // the crown's shade tone: discs only
    for (const FacePrim& p : d.prims) crown += p.fg == (112 / 16 << 8 | 5 << 4 | 0);
    if (pct && (pct % 5 ? crown != last : crown >= last)) printf("%d%%: the crown did not thin by whole clusters\n", pct), bad++;
    if (pct == 100 && crown) printf("100%%: leaves left\n"), bad++;
    last = crown;
  }
  return bad;
}

int main(int argc, char** argv) {
  const Scenes s = loadScenes();
  const Draw draw;
  if (argc == 3 && !strcmp(argv[1], "--svg")) return sceneSvg(s, argv[2], draw);
  int bad = 0;
  const std::string table = sceneTable(s, "Canopy", &bad, draw);
  if (argc == 2 && !strcmp(argv[1], "--emit")) return printf("%s", table.c_str()) < 0 || bad;
  bad += goldenCompare(table, "firmware/tests/golden/face_canopy.txt");
  bad += cells() + leaves();
  // One changed feed repaints one cell: inside a step's 33 ms at every count the roster page shows.
  double worst = 0, full = 0;
  for (const Scene& sc : s.scenes)
    for (int land = 0; land < 2; land++) {
      CydFaceFeed f[8];
      const int n = sceneFeeds(s, sc, f), w = land ? 320 : 240, h = land ? 240 : 320;
      const CydRect box = cydFaceBox(w, h);
      const CydFaceInk ink = roleInk(sc.link, sc.light);
      const SceneDraw<Draw> one = {draw, box, f, n, ink};
      full = std::max(full, faceCost(&box, 1, w, h, one).ms());
      for (int i = 0; i < n && n > 1; i++) {
        const CydRect cell = cydCanopyCell(box, n, i).cell;
        worst = std::max(worst, faceCost(&cell, 1, w, h, one).ms());
      }
    }
  printf("canopy: estimated %.1f ms for one cell, %.1f ms for the whole box\n", worst, full);
  if (worst > 33 || full > 66) printf("over budget\n"), bad++;
  return bad ? 1 : 0;
}
