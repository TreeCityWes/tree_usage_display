// Host test for Departures on the CYD. Run from the repo root:
// g++ -std=c++11 -Wall -Wextra -Werror -Ifirmware/include firmware/tests/cyd_face_departures_test.cpp -o /tmp/t -lm
// /tmp/t            compare firmware/tests/golden/face_departures.txt, check the layout, the turning flaps and the cost
// /tmp/t --emit     print the golden table
// /tmp/t --svg out  write every scene as one HTML page
#include "face_scenes.h"

struct Draw {
  template <typename D>
  void operator()(D& d, const CydRect& box, const CydFaceFeed* f, int n, const CydFaceInk& ink) const { cydFaceDepartures(d, box, f, n, ink); }
};
struct AddTo {
  std::vector<CydRect>* out;
  void operator()(CydRect r) const { out->push_back(r); }
};

// Two scenes and a time: the board drawn `ms` into the turn from one to the other.
static std::string turns(const Scenes& s, int* bad) {
  std::ifstream in("firmware/tests/golden/face_scenes.txt");
  std::string line, out;
  std::vector<CydRect> none;
  while (std::getline(in, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    if (line.compare(0, 5, "turn ") != 0) continue;
    const std::vector<std::string> p = sceneSplit(line.substr(5), '|');
    assert(p.size() == 3);
    const Scene &a = sceneNamed(s, p[0]), &b = sceneNamed(s, p[1]);
    for (int land = 0; land < 2; land++) {
      CydFaceFeed fa[8], fb[8];
      const int n = sceneFeeds(s, a, fa);
      assert(sceneFeeds(s, b, fb) == n);
      const CydRect box = land ? cydFaceBox(320, 240) : cydFaceBox(240, 320);
      RoleDev d;
      cydFlapsLand();
      cydFaceDepartures(d, box, fa, n, roleInk(a.link));
      d = RoleDev();
      cydFlapsStart(box, fb, n, b.link, 1000);
      cydFlapsStep(box, 1000 + (uint32_t)atoi(p[2].c_str()), AddTo{&none});
      cydFaceDepartures(d, box, fb, n, roleInk(b.link));
      *bad += faceCheck(d, box, roleInk(b.link), "a turn");
      char head[96];
      snprintf(head, sizeof(head), "turn %s %s %s %s: %zu %08x\n", p[0].c_str(), p[1].c_str(), p[2].c_str(), land ? "land" : "port",
               d.prims.size(), primHash(d.prims));
      out += head;
    }
  }
  cydFlapsLand();
  return out;
}

// Every flap group inside its row and clear of the others and of the printed marks, at every feed count.
static int rows() {
  int bad = 0;
  for (int land = 0; land < 2; land++)
    for (int n = 1; n <= 8; n++)
      for (int i = 0; i < n; i++) {
        const CydBoardRow r = cydBoardRow(land ? cydFaceBox(320, 240) : cydFaceBox(240, 320), n, i);
        std::vector<CydRect> parts;
        for (int k = 0; k < CYD_FLAP_GROUPS; k++) {
          const CydFlapGroup& g = r.g[k];
          if (g.cells) parts.push_back(CydRect{g.x, g.y, (int16_t)cydFlapGroupW(g), g.h});
          if (g.cells > (k + 1 < CYD_FLAP_GROUPS ? CYD_FLAP_FIRST[k + 1] : CYD_BOARD_CELLS) - CYD_FLAP_FIRST[k]) printf("too many cells\n"), bad++;
        }
        parts.push_back(CydRect{r.markX, r.markY, 9, 9});
        parts.push_back(CydRect{r.signX, r.signY, 9, 11});
        if (r.notes) parts.push_back(CydRect{r.noteX, r.noteY, r.noteW, (int16_t)(14 * r.notes - 3)});
        for (size_t a = 0; a < parts.size(); a++) {
          bool ok = faceRectInside(r.row, parts[a]);
          for (size_t b = 0; b < a; b++) ok = ok && !cydRectsMeet(&parts[a], 1, parts[b]);
          if (!ok) printf("n=%d %s row %d: part %zu does not fit\n", n, land ? "land" : "port", i, a), bad++;
        }
      }
  return bad;
}

// A cell turns forward, at most three characters, and stops on its target.
static int drum() {
  int bad = 0;
  const char* d = CYD_DRUM;
  const CydFlap rest = cydFlapAt(d, 'A', 'B', -5), a = cydFlapAt(d, 'A', 'B', 0), b = cydFlapAt(d, 'A', 'B', 66), end = cydFlapAt(d, 'A', 'B', 99);
  if (rest.to != 'A' || rest.phase != 2 || a.to != 'B' || a.from != 'A' || a.phase != 0 || b.phase != 2 || b.to != 'B' || end.to != 'B') bad++;
  if (cydFlapTurns(d, 'B', 'A') != 3 || cydFlapTurns(d, 'A', 'A') || cydFlapTurns(CYD_DIGIT_DRUM, '9', '-') != 1) bad++;
  // A long turn skips to the target's last neighbours: A, then W, X, Y.
  if (cydFlapAt(d, 'A', 'Y', 0).to != 'W' || cydFlapAt(d, 'A', 'Y', 99).to != 'X' || cydFlapAt(d, 'A', 'Y', 99).from != 'W' || cydFlapAt(d, 'A', 'Y', 297).phase != 2) bad++;
  if (bad) printf("the drum turns wrong\n");
  return bad;
}

int main(int argc, char** argv) {
  const Scenes s = loadScenes();
  const Draw draw;
  if (argc == 3 && !strcmp(argv[1], "--svg")) return sceneSvg(s, argv[2], draw);
  int bad = 0;
  const std::string table = sceneTable(s, "Departures", &bad, draw) + turns(s, &bad);
  if (argc == 2 && !strcmp(argv[1], "--emit")) return printf("%s", table.c_str()) < 0 || bad;
  bad += goldenCompare(table, "firmware/tests/golden/face_departures.txt");
  bad += rows() + drum();

  // Every pair of scenes with the same count, stepped every 33 ms: what each step pushes and costs.
  double worst = 0, full = 0;
  size_t rects = 0;
  int steps = 0;
  for (const Scene& a : s.scenes)
    for (const Scene& b : s.scenes)
      for (int land = 0; land < 2; land++) {
        CydFaceFeed fa[8], fb[8];
        const int n = sceneFeeds(s, a, fa), w = land ? 320 : 240, h = land ? 240 : 320;
        const CydRect box = cydFaceBox(w, h);
        const CydFaceInk ink = roleInk(b.link);
        if (sceneFeeds(s, b, fb) != n || &a == &b) continue;
        const SceneDraw<Draw> all = {draw, box, fb, n, ink};
        cydFlapsLand();
        full = std::max(full, faceCost(&box, 1, w, h, all).ms());
        RoleDev d;
        cydFaceDepartures(d, box, fa, n, ink);
        const uint32_t t0 = 0xffffff00u;  // across the 32-bit millis() wrap
        cydFlapsStart(box, fb, n, b.link, t0);
        int k = 0;
        while (cydFlaps().busy && ++k < 60) {
          std::vector<CydRect> r;
          cydFlapsStep(box, t0 + (uint32_t)k * CYD_STEP_MS, AddTo{&r});
          for (const CydRect& q : r)
            if (!faceRectInside(box, q)) printf("a step rect outside the box\n"), bad++;
          rects = std::max(rects, r.size());
          if (!r.empty()) worst = std::max(worst, faceCost(r.data(), (int)r.size(), w, h, all).ms());
          steps++;
        }
        if (k > 31) printf("%s to %s: the board takes %d steps to settle\n", a.name.c_str(), b.name.c_str(), k), bad++;
      }
  printf("departures: estimated %.1f ms for the worst of %d turning steps (%zu rects), %.1f ms for the whole box\n", worst, steps, rects, full);
  if (worst > 33 || full > 66 || rects > 40) printf("over budget\n"), bad++;
  return bad ? 1 : 0;
}
