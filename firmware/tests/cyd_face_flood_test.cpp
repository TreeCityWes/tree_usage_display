// Host test for Flood on the CYD. Run from the repo root:
// g++ -std=c++11 -Wall -Wextra -Werror -Ifirmware/include firmware/tests/cyd_face_flood_test.cpp -o /tmp/t -lm
// /tmp/t            compare firmware/tests/golden/face_flood.txt, check the layout and the cost
// /tmp/t --emit     print the golden table
// /tmp/t --svg out  write every scene as one HTML page
#include "face_scenes.h"

struct Draw {
  template <typename D>
  void operator()(D& d, const CydRect& box, const CydFaceFeed* f, int n, const CydFaceInk& ink) const { cydFaceFlood(d, box, f, n, ink); }
};

// The tank stands inside its cell under the name, the number inside the tank, and every tank on a page is as high.
static int cells() {
  int bad = 0;
  for (int land = 0; land < 2; land++)
    for (int n = 1; n <= 8; n++) {
      const CydRect box = land ? cydFaceBox(320, 240) : cydFaceBox(240, 320);
      const int h = cydFloodCell(box, n, 0).tank.h;
      for (int i = 0; i < n; i++) {
        const CydFloodCell c = cydFloodCell(box, n, i);
        const CydRect num = {(int16_t)(c.tank.x + 5), c.numY, 40, c.numH};
        const int foot = c.tank.y + c.tank.h + (c.rows ? 1 + c.rows * CYD_FLOOD_PITCH : 0);
        if (!faceRectInside(box, c.cell) || !faceRectInside(c.cell, c.tank) || !faceRectInside(c.tank, num) || c.tank.h != h ||
            c.rows < 1 || foot > c.cell.y + c.cell.h)
          printf("n=%d %s cell %d: the tank, its number or the lines do not fit\n", n, land ? "land" : "port", i), bad++;
      }
    }
  return bad;
}
// The surface only ever rises with the reading: empty at 0, full at 100, and a trace shows.
static int level() {
  int bad = 0;
  const CydRect t = cydFloodCell(cydFaceBox(240, 320), 6, 0).tank;
  for (int pct = 1; pct <= 100; pct++)
    if (cydFloodSurface(t, pct) > cydFloodSurface(t, pct - 1)) printf("%d%%: the level fell\n", pct), bad++;
  if (cydFloodSurface(t, 0) != t.y + t.h || cydFloodSurface(t, 1) >= t.y + t.h || cydFloodSurface(t, 150) != t.y) printf("the tank's ends are off\n"), bad++;
  return bad;
}

int main(int argc, char** argv) {
  const Scenes s = loadScenes();
  const Draw draw;
  if (argc == 3 && !strcmp(argv[1], "--svg")) return sceneSvg(s, argv[2], draw);
  int bad = 0;
  const std::string table = sceneTable(s, "Flood", &bad, draw);
  if (argc == 2 && !strcmp(argv[1], "--emit")) return printf("%s", table.c_str()) < 0 || bad;
  bad += goldenCompare(table, "firmware/tests/golden/face_flood.txt");
  bad += cells() + level();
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
        const CydRect cell = cydFloodCell(box, n, i).cell;
        worst = std::max(worst, faceCost(&cell, 1, w, h, one).ms());
      }
    }
  printf("flood: estimated %.1f ms for one cell, %.1f ms for the whole box\n", worst, full);
  if (worst > 33 || full > 66) printf("over budget\n"), bad++;
  return bad ? 1 : 0;
}
