// Host-only: the scenes the Canopy, Departures and Numerals tests share (golden/face_scenes.txt), a recorder that
// writes ink roles instead of colours, and an estimate of what a frame costs the CYD. The estimate is a model, not a
// measurement: see faceCost.
#pragma once
#include <stdlib.h>
#include <algorithm>
#include <fstream>
#include <map>
#include <sstream>
#include "cyd_motion.h"
#include "face_test_dev.h"

struct SceneFeed {
  std::string name, pd, eta;
  int state, wa, ca, nW, ol;
  long em;
  std::string k[3], disp[3];
  int pct[3], lv[3], idle[3];
  long reset[3];
};
struct Scene {
  std::string name;
  bool link, light, dump;
  std::vector<std::string> ids;
};
struct Scenes {
  std::map<std::string, SceneFeed> feeds;
  std::vector<Scene> scenes;
};
static inline std::vector<std::string> sceneSplit(const std::string& s, char sep) {
  std::vector<std::string> out(1);
  for (char c : s) {
    if (c == sep) out.push_back("");
    else out.back() += c;
  }
  return out;
}
static inline Scenes loadScenes() {
  Scenes out;
  std::ifstream in("firmware/tests/golden/face_scenes.txt");
  assert(in && "run from the repo root");
  std::string line;
  while (std::getline(in, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    if (line.compare(0, 5, "feed ") == 0) {
      const std::vector<std::string> p = sceneSplit(line.substr(5), '|');
      assert(p.size() == 8);
      SceneFeed f{};
      f.name = p[1], f.state = atoi(p[2].c_str()), f.wa = atoi(p[3].c_str()), f.ca = atoi(p[4].c_str());
      const std::vector<std::string> run = sceneSplit(p[6], ',');
      f.pd = p[5], f.eta = run[0], f.ol = run.size() > 1 ? atoi(run[1].c_str()) : 0, f.em = run.size() > 2 ? atol(run[2].c_str()) : -1;
      if (!p[7].empty())
        for (const std::string& w : sceneSplit(p[7], ' ')) {
          const std::vector<std::string> v = sceneSplit(w, ',');
          assert(v.size() == 6 && f.nW < 3);
          const int i = f.nW++;
          f.k[i] = v[0], f.pct[i] = atoi(v[1].c_str()), f.lv[i] = atoi(v[2].c_str()), f.reset[i] = atol(v[3].c_str());
          f.idle[i] = atoi(v[4].c_str()), f.disp[i] = v[5];
        }
      out.feeds[p[0]] = f;
    } else if (line.compare(0, 6, "scene ") == 0) {
      const std::vector<std::string> p = sceneSplit(line.substr(6), '|');
      assert(p.size() == 3);
      Scene s;
      s.dump = p[0][0] == '*';
      s.name = p[0].substr(s.dump), s.link = p[1] != "0", s.light = p[1] == "L", s.ids = sceneSplit(p[2], ' ');
      out.scenes.push_back(s);
    }
  }
  return out;
}
static inline const Scene& sceneNamed(const Scenes& s, const std::string& name) {
  for (const Scene& sc : s.scenes)
    if (sc.name == name) return sc;
  assert(!"no such scene");
  return s.scenes[0];
}
// The scene's feeds as main.cpp's faceFeeds would fill them (pointers into `s`, which must outlive them).
static inline int sceneFeeds(const Scenes& s, const Scene& sc, CydFaceFeed* out) {
  int n = 0;
  for (const std::string& id : sc.ids) {
    const SceneFeed& f = s.feeds.at(id);
    CydFaceFeed& x = out[n++];
    x = CydFaceFeed{f.name.c_str(), (uint8_t)f.state, (uint8_t)f.nW, (int16_t)f.wa, (int16_t)f.ca, f.pd.c_str(), f.eta.c_str(), -1, {}, false, "", -1, (uint8_t)f.ol, f.em};
    for (int k = 0; k < 3; k++) {
      const bool has = k < f.nW;
      x.w[k] = CydFaceWin{has ? f.k[k].c_str() : "", has ? f.pct[k] : 0, (uint8_t)(has ? f.lv[k] : 0), has ? f.reset[k] : -1,
                          has ? f.disp[k].c_str() : "", has && f.idle[k]};
      if (has && !f.idle[k] && (x.dial < 0 || f.pct[k] > x.w[x.dial].pct)) x.dial = (int8_t)k;
    }
  }
  return n;
}

// ---- Recording by role -----------------------------------------------------------
// The ink is the role's index (bg 0, panel 1, line 2, dim 3, text 4, glow 5, accent 6, warn 7, crit 8, unlit 9), and a
// blend is alpha / 16 << 8 | fg << 4 | bg: kit.ts uses the same codes.
// A light background is DAY to the face (which looks at its brightness) and still role 0 in the table.
#define ROLE_DAY 0x07E0
static inline CydFaceInk roleInk(bool link, bool light = false) {
  return CydFaceInk{(uint16_t)(light ? ROLE_DAY : 0), 1, 2, 3, 4, 5, 6, 7, 8, 9, link};
}
struct RoleDev : FaceTestDev {
  uint16_t alphaBlend(uint8_t a, uint16_t fg, uint16_t bg) {
    if (bg == ROLE_DAY) bg = 0;
    assert(a % 16 == 0 && a && fg < 16 && bg < 16);
    const uint16_t c = (uint16_t)(a / 16 << 8 | fg << 4 | bg);
    blends.push_back(c);
    return c;
  }
};
static inline int roleOf(const FacePrim& p) { return p.fg == ROLE_DAY ? 0 : p.fg; }
static inline uint32_t primHash(const std::vector<FacePrim>& prims) {
  uint32_t h = 2166136261u;
  for (const FacePrim& p : prims) {
    const int v[5] = {p.x, p.y, p.w, p.h, roleOf(p)};
    for (int k : v) h = (h ^ (uint32_t)k) * 16777619u;
  }
  return h;
}

// ---- Cost ------------------------------------------------------------------------
// A model of main.cpp's band renderer: the frame is drawn once per strip (64 rows portrait, 48 landscape), and a
// primitive whose box misses the strip only costs its test. The per-operation times are assumptions for a 240 MHz ESP32
// (test 0.12 us, draw call 0.9 us, sprite pixel 0.017 us), and the push is 16 bits a pixel at 40 MHz plus 15 %
// (platformio.ini's 27 MHz bench gave 0.69 us a pixel; that is 0.46 us at 40 MHz). Not measured on a panel.
struct FaceCost {
  long tests, draws, px, pushPx;
  double drawMs() const { return (tests * 0.12 + draws * 0.9 + px * 0.017) / 1000; }
  double pushMs() const { return pushPx * 0.46 / 1000; }
  double ms() const { return drawMs() + pushMs(); }
};
// A device that answers meets() for a set of dirty rects, as BandDev does, and counts.
struct CostDev : RoleDev {
  const CydRect* rects;
  int nRects;
  FaceCost* c;
  bool meets(int x, int y, int w, int h) {
    c->tests++;
    return cydRectsMeet(rects, nRects, CydRect{(int16_t)x, (int16_t)y, (int16_t)w, (int16_t)h});
  }
  void fillRect(int32_t x, int32_t y, int32_t w, int32_t h, uint32_t) {
    if (!meets(x, y, w, h)) return;
    c->draws++;
    c->px += (long)w * h;
  }
};
// Dirty rects through cydBandPlan, as flushRects does. draw(dev) is the face's whole draw list.
template <typename Draw>
static FaceCost faceCost(const CydRect* dirty, int n, int scrW, int scrH, Draw draw) {
  FaceCost c{};
  std::vector<CydRect> r(dirty, dirty + n);
  std::vector<CydBandGroup> g(n + 1);
  const int bandH = cydBandRows(scrW), ng = cydBandPlan(r.data(), &n, bandH, g.data(), n + 1);
  for (int k = 0; k < n; k++) c.pushPx += (long)r[k].w * r[k].h;
  for (int k = 0; k < ng; k++) {
    CydRect strips[CYD_BAND_MAX_STRIPS];
    const int ns = g[k].tall ? cydBandStrips(r[g[k].first], scrW, scrH, bandH, strips, CYD_BAND_MAX_STRIPS) : 1;
    for (int s = 0; s < ns; s++) {
      CostDev d;
      d.c = &c;
      d.rects = g[k].tall ? &strips[s] : &r[g[k].first];
      d.nRects = g[k].tall ? 1 : g[k].end - g[k].first;
      draw(d);
    }
  }
  return c;
}

// One scene bound to a face's draw functor, for faceCost.
template <typename Draw>
struct SceneDraw {
  Draw draw;
  CydRect box;
  const CydFaceFeed* f;
  int n;
  CydFaceInk ink;
  template <typename D>
  void operator()(D& d) const { draw(d, box, f, n, ink); }
};

// ---- The golden table ------------------------------------------------------------
// Prints every scene, checks every rectangle against the box and the roles, and compares or writes the table.
template <typename Draw>
static std::string sceneTable(const Scenes& s, const char* face, int* bad, Draw draw) {
  std::ostringstream out;
  out << "# " << face << " on the CYD: every rectangle by ink role. Written by the firmware test (--emit) and compared by\n"
      << "# the firmware test and vitest. scene orientation: rectangles, hash; then x y w h ink for a dumped scene.\n";
  for (int land = 0; land < 2; land++)
    for (const Scene& sc : s.scenes) {
      CydFaceFeed f[8];
      const int n = sceneFeeds(s, sc, f);
      const CydFaceInk ink = roleInk(sc.link, sc.light);
      const CydRect box = land ? cydFaceBox(320, 240) : cydFaceBox(240, 320);
      RoleDev d;
      draw(d, box, f, n, ink);
      *bad += faceCheck(d, box, ink, (std::string(face) + " " + sc.name).c_str());
      for (const FacePrim& p : d.prims)
        if (p.kind != FP_RECT || p.w < 1 || p.h < 1) printf("%s: an empty or foreign primitive\n", sc.name.c_str()), ++*bad;
      if (!sc.link)
        for (const FacePrim& p : d.prims)
          for (int c = p.fg; c; c = p.fg > 15 && c == p.fg ? p.fg >> 4 & 15 : 0)
            if (c >= 5 && c <= 8) printf("%s: a level colour with the link down\n", sc.name.c_str()), ++*bad;
      char head[96];
      snprintf(head, sizeof(head), "%s %s: %zu %08x\n", sc.name.c_str(), land ? "land" : "port", d.prims.size(), primHash(d.prims));
      out << head;
      if (sc.dump)
        for (const FacePrim& p : d.prims) out << p.x << ' ' << p.y << ' ' << p.w << ' ' << p.h << ' ' << roleOf(p) << '\n';
    }
  return out.str();
}
static inline int goldenCompare(const std::string& table, const char* path) {
  std::ifstream in(path);
  std::string saved, line;
  while (std::getline(in, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    saved += line + '\n';
  }
  if (saved == table) return 0;
  printf("%s differs: regenerate it with --emit only when the face was meant to change, and check the web side\n", path);
  return 1;
}
static inline uint16_t sceneRgb(unsigned rgb) { return (uint16_t)((rgb >> 8 & 0xf800) | (rgb >> 5 & 0x7e0) | (rgb >> 3 & 0x1f)); }
static inline CydFaceInk sceneTheme(bool light, bool link) {
  static const unsigned dark[] = {0x040a12, 0x0a1a28, 0x12344c, 0x5f8aa8, 0xbce2ff, 0x36ff9a, 0x40b4ff, 0xffb347, 0xff4d5e};
  static const unsigned bone[] = {0xece7dc, 0xdfd9cc, 0xb9b2a3, 0x7b7568, 0x1c1b19, 0x1f6f5c, 0x2b4c7e, 0xd9780a, 0xc8281e};
  const unsigned* c = light ? bone : dark;
  return CydFaceInk{sceneRgb(c[0]), sceneRgb(c[1]), sceneRgb(c[2]), sceneRgb(c[3]), sceneRgb(c[4]), sceneRgb(c[5]), sceneRgb(c[6]),
                    sceneRgb(c[7]), sceneRgb(c[8]), cydBlend565(96, sceneRgb(c[2]), sceneRgb(c[0])), link};
}
// --svg FILE: every scene in a dark and a light theme, for a look in a browser.
template <typename Draw>
static int sceneSvg(const Scenes& s, const char* path, Draw draw) {
  std::ofstream html(path);
  if (!html) return 1;
  html << "<!doctype html><meta charset=utf-8><body style='background:#222;color:#eee;font:13px Arial'>";
  for (const Scene& sc : s.scenes)
    for (int k = 0; k < 4; k++) {
      const bool land = k & 1, light = k & 2;
      CydFaceFeed f[8];
      const int n = sceneFeeds(s, sc, f), w = land ? 320 : 240, h = land ? 240 : 320;
      const CydFaceInk ink = sceneTheme(light, sc.link);
      FaceTestDev d;
      draw(d, cydFaceBox(w, h), f, n, ink);
      html << "<figure style='display:inline-block;margin:4px'><figcaption>" << sc.name << "</figcaption>" << faceSvg(d, w, h, ink.bg)
           << "</figure>";
    }
  return 0;
}
