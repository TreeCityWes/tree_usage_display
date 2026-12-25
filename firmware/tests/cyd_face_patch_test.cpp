// Host test for partial repaints of Canopy, Departures and Numerals. Run from the repo root:
// g++ -std=c++11 -Wall -Wextra -Werror -Ifirmware/include firmware/tests/cyd_face_patch_test.cpp -o /tmp/t -lm
// For every pair of scenes with the same number of feeds: the first scene's pixels, patched by cydFacePatch's rects
// (and Departures' turning steps), must end as the second scene's pixels.
#include "cyd_face_patch.h"
#include "face_scenes.h"

struct Panel {
  int w, h;
  std::vector<uint16_t> px;
  Panel(int w_, int h_) : w(w_), h(h_), px((size_t)w_ * h_, 0xffff) {}
};
// Draws into the panel inside the dirty rects only, as a band render and its pushes do.
struct PatchDev : RoleDev {
  Panel* p;
  std::vector<CydRect> dirty;
  bool meets(int x, int y, int w, int h) { return cydRectsMeet(dirty.data(), (int)dirty.size(), CydRect{(int16_t)x, (int16_t)y, (int16_t)w, (int16_t)h}); }
  void fillRect(int32_t x, int32_t y, int32_t w, int32_t h, uint32_t c) {
    for (const CydRect& r : dirty)
      for (int v = std::max((int)y, (int)r.y); v < std::min((int)(y + h), r.y + r.h); v++)
        for (int u = std::max((int)x, (int)r.x); u < std::min((int)(x + w), r.x + r.w); u++) p->px[(size_t)v * p->w + u] = (uint16_t)c;
  }
};
struct AddTo {
  std::vector<CydRect>* out;
  void operator()(CydRect r) const { out->push_back(r); }
};
static void paint(Panel& p, uint8_t face, const std::vector<CydRect>& dirty, const CydFaceFeed* f, int n, const CydFaceInk& ink) {
  if (dirty.empty()) return;
  PatchDev d;
  d.p = &p, d.dirty = dirty;
  d.fillRect(0, 0, p.w, p.h, ink.bg);  // the page's fillScreen
  cydFaceDraw(face, d, cydFaceBox(p.w, p.h), f, n, ink);
}
// What the panel shows of a feed, as text: stands in for main.cpp's per-feed hash.
static std::string key(const CydFaceFeed& f, bool sun) {
  std::ostringstream o;
  o << f.name << '|' << (int)f.state << '|' << (int)f.nW << '|' << f.pd << '|' << f.eta;
  for (int k = 0; k < f.nW; k++) {
    char dur[16] = "";
    if (f.w[k].resetMin >= 0) cydDurShort(dur, sizeof(dur), f.w[k].resetMin);
    o << '|' << f.w[k].k << ',' << f.w[k].pct << ',' << (int)f.w[k].lv << ',' << dur << ',' << f.w[k].disp << ',' << f.w[k].idle;
    if (sun) o << ',' << cydFaceSunStep(f.w[k].k, f.w[k].resetMin);
  }
  return o.str();
}

int main() {
  const Scenes s = loadScenes();
  static const uint8_t faces[] = {CYD_FACE_CANOPY, CYD_FACE_DEPARTURES, CYD_FACE_NUMERALS};
  int bad = 0, pairs = 0;
  for (uint8_t face : faces)
    for (int land = 0; land < 2; land++)
      for (const Scene& a : s.scenes)
        for (const Scene& b : s.scenes) {
          CydFaceFeed fa[8], fb[8];
          const int n = sceneFeeds(s, a, fa), w = land ? 320 : 240, h = land ? 240 : 320;
          if (&a == &b || sceneFeeds(s, b, fb) != n || n < 2 || a.link != b.link || a.light != b.light) continue;
          const CydFaceInk ink = roleInk(b.link, b.light);
          const std::vector<CydRect> all(1, CydRect{0, 0, (int16_t)w, (int16_t)h});
          CydFaceShown was = {}, now = {};
          was.n = now.n = (uint8_t)n;
          was.stage = (uint8_t)cydNumeralsStage(fa, n), now.stage = (uint8_t)cydNumeralsStage(fb, n);
          for (int i = 0; i < n; i++) now.cell[i] = key(fa[i], cydFaceHasSun(face)) != key(fb[i], cydFaceHasSun(face));
          cydFlapsLand();
          Panel want(w, h), got(w, h);
          paint(want, face, all, fb, n, ink);
          paint(got, face, all, fa, n, ink);
          std::vector<CydRect> dirty;
          if (!cydFacePatch(face, w, h, fb, b.link, was, now, 5000, AddTo{&dirty})) printf("no patch\n"), bad++;
          if (dirty.size() > 9) printf("%zu rects\n", dirty.size()), bad++;
          paint(got, face, dirty, fb, n, ink);
          for (uint32_t t = 5033; cydFlaps().busy && t < 9000; t += 33) {
            dirty.clear();
            cydFlapsStep(cydFaceBox(w, h), t, AddTo{&dirty});
            paint(got, face, dirty, fb, n, ink);
          }
          if (got.px != want.px) printf("face %d %s: %s patched to %s differs from a full render\n", face, land ? "land" : "port", a.name.c_str(), b.name.c_str()), bad++;
          pairs++;
        }
  // A tap in the middle of a feed's cell opens that feed, on Numerals' stage the staged one.
  for (int land = 0; land < 2; land++)
    for (int m = 2; m <= 8; m++) {
      const CydRect box = cydFaceBox(land ? 320 : 240, land ? 240 : 320);
      const CydNumeralsPlan p = cydNumeralsPlan(box, m);
      bad += cydFaceHit(CYD_FACE_NUMERALS, box, m, p.stage.x + p.stage.w / 2, p.stage.y + 60, m - 1) != m - 1;
      for (int i = 0; i < m; i++) {
        const CydRect c[3] = {cydCanopyCell(box, m, i).cell, cydBoardRow(box, m, i).row, cydNumeralsItem(p, i)};
        for (int k = 0; k < 3; k++) {
          const int hit = cydFaceHit(faces[k], box, m, c[k].x + c[k].w / 2, c[k].y + c[k].h / 2, 0);
          if (hit != i) printf("face %d n=%d %s: a tap on feed %d opens %d\n", faces[k], m, land ? "land" : "port", i, hit), bad++;
        }
      }
    }
  // Anything a patch cannot fix renders in full; the footer is a rect of its own.
  CydFaceFeed f[8];
  const int n = sceneFeeds(s, sceneNamed(s, "eight"), f);
  CydFaceShown x = {}, y = {};
  x.n = y.n = (uint8_t)n;
  std::vector<CydRect> r;
  bad += !cydFacePatch(CYD_FACE_CANOPY, 240, 320, f, true, x, y, 0, AddTo{&r}) || !r.empty();
  y.foot = 1;
  bad += !cydFacePatch(CYD_FACE_CANOPY, 240, 320, f, true, x, y, 0, AddTo{&r}) || r.size() != 1 || r[0].y != 294 || r[0].h != 26;
  bad += cydFacePatch(CYD_FACE_FLOOD, 240, 320, f, true, x, y, 0, AddTo{&r}) || cydFacePatch(CYD_FACE_CLASSIC, 240, 320, f, true, x, y, 0, AddTo{&r});
  y.page = 1;
  bad += cydFacePatch(CYD_FACE_CANOPY, 240, 320, f, true, x, y, 0, AddTo{&r});
  y.page = 0, y.n = 7;
  bad += cydFacePatch(CYD_FACE_NUMERALS, 240, 320, f, true, x, y, 0, AddTo{&r});
  bad += cydFaceFromKey("canopy") != CYD_FACE_CANOPY || cydFaceFromKey("departures") != CYD_FACE_DEPARTURES || cydFaceFromKey("numerals") != CYD_FACE_NUMERALS || cydFaceFromKey("orrery") != CYD_FACE_CLASSIC;
  printf("face patch: %d scene changes, %d problems\n", pairs, bad);
  return bad ? 1 : 0;
}
