// Host test for Flood on the CYD. Run from the repo root:
// zig c++ -std=c++11 -Wall -Wextra -Werror -Ifirmware/include -Ifirmware/tests firmware/tests/cyd_face_flood_test.cpp -o flood.exe
// flood.exe            compare firmware/tests/golden/face_flood.txt and run faceCheck
// flood.exe --emit     print the golden table
// flood.exe --svg out  also write every scenario as one HTML page
#include <stdio.h>
#include <string.h>
#include <string>
#include "face_test_dev.h"

static const char* GOLDEN_PATH = "firmware/tests/golden/face_flood.txt";

struct FloodMeasure {
  int operator()(const char* s, int font) const { return font == 4 ? kFont4(s) : kFont2(s); }
};

static int hex2(const char* s) {
  int v = 0;
  for (int i = 0; i < 2; i++) {
    const char c = s[i];
    const int d = (c >= 'a') ? c - 'a' + 10 : (c >= 'A') ? c - 'A' + 10 : c - '0';
    v = v * 16 + d;
  }
  return v;
}

static uint16_t c565(int r, int g, int b) {
  return (uint16_t)(((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3));
}

static CydFaceInk inkFrom(const char* const roles[9], bool link) {
  uint16_t c[9];
  for (int i = 0; i < 9; i++) c[i] = c565(hex2(roles[i]), hex2(roles[i] + 2), hex2(roles[i] + 4));
  CydFaceInk k;
  k.bg = c[0];
  k.panel = c[1];
  k.line = c[2];
  k.dim = c[3];
  k.text = c[4];
  k.glow = c[5];
  k.accent = c[6];
  k.warn = c[7];
  k.crit = c[8];
  k.unlit = cydBlend565(96, k.line, k.bg);
  k.linkUp = link;
  return k;
}

struct WSpec {
  const char* k;
  int pct;
  int lv;
  long reset;
  int idle;
  const char* disp;
};

static void setFeed(CydFaceFeed* f, const char* name, int state, int wa, int ca, const char* pd, const WSpec* w,
                    int nW) {
  memset(f, 0, sizeof(*f));
  f->name = name;
  f->state = (uint8_t)state;
  f->nW = (uint8_t)(nW < 0 ? 0 : nW > 3 ? 3 : nW);
  f->wa = (int16_t)wa;
  f->ca = (int16_t)ca;
  f->pd = pd ? pd : "";
  f->eta = "";
  f->dial = -1;
  int best = -1;
  for (int i = 0; i < f->nW; i++) {
    f->w[i].k = w[i].k ? w[i].k : "";
    f->w[i].pct = w[i].idle ? 0 : w[i].pct;
    f->w[i].lv = (uint8_t)(w[i].idle ? 0 : w[i].lv);
    f->w[i].resetMin = w[i].idle ? -1 : w[i].reset;
    f->w[i].disp = w[i].idle || !w[i].disp ? "" : w[i].disp;
    f->w[i].idle = w[i].idle != 0;
    if (!w[i].idle && (best < 0 || w[i].pct > w[best].pct)) best = i;
  }
  if (f->state != CYD_STATE_WAITING && f->nW > 0) f->dial = (int8_t)best;
}

static void loadFixture(CydFaceFeed* f) {
  const WSpec a[] = {{"5H", 73, 0, 134, 0, ""}, {"W", 40, 0, 5100, 0, ""}, {"M", 12, 0, 20000, 0, ""}};
  const WSpec b[] = {{"BAL", 150, 2, -1, 0, "$9.60"}};
  const WSpec c[] = {{"H", 55, 1, 45, 0, ""}, {"D", 10, 0, 800, 0, ""}};
  const WSpec e[] = {{"W", 100, 1, 8000, 0, ""}};
  const WSpec g[] = {{"5H", 0, 0, -1, 1, ""}, {"W", 0, 0, -1, 1, ""}};
  const WSpec h[] = {{"H", 0, 0, 15, 0, ""}};
  const WSpec i[] = {{"M", 20, 0, 10000, 0, ""}, {"5H", 0, 0, -1, 1, ""}, {"W", 88, 2, 2000, 0, ""}};
  setFeed(&f[0], "CLAUDE", CYD_STATE_NONE, 80, 95, "", a, 3);
  setFeed(&f[1], "ANTIGRAVITY 3P", CYD_STATE_NONE, 70, 90, "$9.60", b, 1);
  setFeed(&f[2], "OPENCODE GO", CYD_STATE_STALE, 70, 90, "", c, 2);
  setFeed(&f[3], "CURSOR", CYD_STATE_WAITING, 70, 90, "", 0, 0);
  setFeed(&f[4], "GEMINI", CYD_STATE_TRACKED, 70, 90, "", e, 1);
  setFeed(&f[5], "KIRO", CYD_STATE_NONE, 70, 90, "", g, 2);
  setFeed(&f[6], "OPENAI", CYD_STATE_NONE, 70, 90, "", h, 1);
  setFeed(&f[7], "GROK", CYD_STATE_NONE, 70, 90, "", i, 3);
}

static void feedLine(std::string& s, int i, const CydFaceFeed& f) {
  char b[160];
  snprintf(b, sizeof(b), "feed %d \"%s\" st=%u nW=%u dial=%d wa=%d ca=%d pd=\"%s\"", i, f.name ? f.name : "",
           (unsigned)f.state, (unsigned)f.nW, (int)f.dial, (int)f.wa, (int)f.ca, f.pd ? f.pd : "");
  s += b;
  for (int k = 0; k < f.nW; k++) {
    const CydFaceWin& w = f.w[k];
    snprintf(b, sizeof(b), " | %s p=%d lv=%u r=%ld i=%d d=\"%s\"", w.k ? w.k : "", w.pct, (unsigned)w.lv, w.resetMin,
             w.idle ? 1 : 0, w.disp ? w.disp : "");
    s += b;
  }
  s += "\n";
}

static void planLines(std::string& s, const char* key, int i, const FloodCydPlan& p) {
  char b[240];
  snprintf(b, sizeof(b), "%s %d cell %d,%d %dx%d ves %d,%d %dx%d ", key, i, p.cell.x, p.cell.y, p.cell.w, p.cell.h,
           p.vessel.x, p.vessel.y, p.vessel.w, p.vessel.h);
  s += b;
  if (p.liquid.h > 0) {
    snprintf(b, sizeof(b), "liq %d,%d %dx%d\n", p.liquid.x, p.liquid.y, p.liquid.w, p.liquid.h);
    s += b;
  } else {
    s += "liq none\n";
  }
  snprintf(b, sizeof(b), "%s %d name %d,%d %u \"%s\"\n", key, i, p.nameX, p.nameY, (unsigned)p.nameFont, p.name);
  s += b;
  snprintf(b, sizeof(b), "%s %d hero %d,%d %u \"%s\"\n", key, i, p.heroX, p.heroY, (unsigned)p.heroFont, p.hero);
  s += b;
  if (p.underW > 0)
    snprintf(b, sizeof(b), "%s %d under %d,%d %d\n", key, i, p.underX, p.underY, p.underW);
  else
    snprintf(b, sizeof(b), "%s %d under none\n", key, i);
  s += b;
  if (p.noteX < 0)
    snprintf(b, sizeof(b), "%s %d note none\n", key, i);
  else
    snprintf(b, sizeof(b), "%s %d note %d,%d %u \"%s\"\n", key, i, p.noteX, p.noteY, (unsigned)p.noteFont, p.note);
  s += b;
  if (p.tagX < 0)
    snprintf(b, sizeof(b), "%s %d tag none\n", key, i);
  else
    snprintf(b, sizeof(b), "%s %d tag %d,%d %u \"%s\"\n", key, i, p.tagX, p.tagY, (unsigned)p.tagFont, p.tag);
  s += b;
  snprintf(b, sizeof(b), "%s %d tick %d %d\n", key, i, p.waY, p.caY);
  s += b;
  snprintf(b, sizeof(b), "%s %d caps %u\n", key, i, (unsigned)p.nCap);
  s += b;
  for (int j = 0; j < p.nCap; j++) {
    const FloodCydCap& c = p.cap[j];
    if (c.codeX < 0)
      snprintf(b, sizeof(b), "%s %d cap%d %d,%d %dx%d fw %d code none pct none\n", key, i, j, c.x, c.y, c.w, c.h, c.fw);
    else
      snprintf(b, sizeof(b), "%s %d cap%d %d,%d %dx%d fw %d code %d,%d \"%s\" pct %d,%d \"%s\"\n", key, i, j, c.x, c.y,
               c.w, c.h, c.fw, c.codeX, c.codeY, c.code, c.pctX, c.pctY, c.pct);
    s += b;
  }
}

static std::string goldenText() {
  CydFaceFeed f[8];
  loadFixture(f);
  std::string s = "# flood cyd golden\n";
  for (int i = 0; i < 8; i++) feedLine(s, i, f[i]);
  const CydRect boxes[2] = {cydFaceBox(240, 320), cydFaceBox(320, 240)};
  for (int land = 0; land < 2; land++) {
    for (int n = 1; n <= 8; n++) {
      const CydFaceGrid g = cydFaceGrid(boxes[land], n, FLOOD_GAP);
      char key[8];
      snprintf(key, sizeof(key), "%s%d", land ? "L" : "P", n);
      for (int i = 0; i < n; i++) {
        FloodCydPlan plan;
        floodCydPlan(cydFaceCell(boxes[land], g, i), f[i], FloodMeasure(), &plan);
        planLines(s, key, i, plan);
      }
    }
  }
  return s;
}

static std::string readAll(const char* path) {
  FILE* fp = fopen(path, "rb");
  if (!fp) return "";
  std::string s;
  char buf[4096];
  size_t n;
  while ((n = fread(buf, 1, sizeof(buf), fp)) > 0) s.append(buf, n);
  fclose(fp);
  return s;
}

static std::string stripCr(const std::string& in) {
  std::string o;
  o.reserve(in.size());
  for (size_t i = 0; i < in.size(); i++)
    if (in[i] != '\r') o += in[i];
  return o;
}

static void showDiff(const std::string& got, const std::string& exp) {
  int line = 1;
  size_t i = 0, j = 0;
  while (i < got.size() || j < exp.size()) {
    size_t ie = got.find('\n', i);
    size_t je = exp.find('\n', j);
    if (ie == std::string::npos) ie = got.size();
    if (je == std::string::npos) je = exp.size();
    const std::string gl = got.substr(i, ie - i);
    const std::string el = exp.substr(j, je - j);
    if (gl != el) {
      printf("golden mismatch line %d\n got: %s\n exp: %s\n", line, gl.c_str(), el.c_str());
      return;
    }
    if (ie >= got.size() && je >= exp.size()) break;
    i = ie < got.size() ? ie + 1 : got.size();
    j = je < exp.size() ? je + 1 : exp.size();
    line++;
    if (line > 100000) break;
  }
  printf("golden mismatch (length got %d exp %d)\n", (int)got.size(), (int)exp.size());
}

enum Kind { K_PLAIN, K_WAIT, K_STALE, K_TRACK, K_IDLE, K_ZERO, K_FULL, K_OVER, K_LONG, K_DOLLAR, K_W1, K_W2, K_N };

static const char* KIND_NAME[K_N] = {"plain", "waiting", "stale", "tracked", "idle", "zero", "full",
                                      "over",  "long",    "dollar", "wins1",   "wins2"};

static const char* NAMES[8] = {"CLAUDE", "ANTIGRAVITY 3P", "OPENCODE GO", "CURSOR", "GEMINI", "KIRO", "OPENAI", "GROK"};

static void fillKind(CydFaceFeed* f, int n, int kind) {
  for (int i = 0; i < n; i++) {
    const char* name = (kind == K_LONG) ? ((i & 1) ? "ANTIGRAVITY 3P" : "OPENCODE GO") : NAMES[i & 7];
    const int p0 = 15 + i * 11;
    const int p1 = 8 + i * 7;
    const int p2 = 4 + i * 3;
    if (kind == K_WAIT) {
      setFeed(&f[i], name, CYD_STATE_WAITING, 70, 90, "", 0, 0);
    } else if (kind == K_STALE) {
      const WSpec w[] = {{"5H", p0, 1, 45, 0, ""}, {"W", p1, 0, 4000, 0, ""}};
      setFeed(&f[i], name, CYD_STATE_STALE, 70, 90, "", w, 2);
    } else if (kind == K_TRACK) {
      const WSpec w[] = {{"M", 40 + i * 5, 0, 20000, 0, ""}};
      setFeed(&f[i], name, CYD_STATE_TRACKED, 70, 90, "", w, 1);
    } else if (kind == K_IDLE) {
      const WSpec w[] = {{"5H", 0, 0, -1, 1, ""}, {"W", 0, 0, -1, 1, ""}};
      setFeed(&f[i], name, CYD_STATE_NONE, 80, 95, "", w, 2);
    } else if (kind == K_ZERO) {
      const WSpec w[] = {{"H", 0, 0, 15, 0, ""}};
      setFeed(&f[i], name, CYD_STATE_NONE, 70, 90, "", w, 1);
    } else if (kind == K_FULL) {
      const WSpec w[] = {{"W", 100, 1, 8000, 0, ""}, {"D", 12, 0, 400, 0, ""}};
      setFeed(&f[i], name, CYD_STATE_NONE, 70, 90, "", w, 2);
    } else if (kind == K_OVER) {
      const WSpec w[] = {{"M", 150, 2, 1000, 0, ""}};
      setFeed(&f[i], name, CYD_STATE_NONE, 70, 90, "", w, 1);
    } else if (kind == K_DOLLAR) {
      const WSpec w[] = {{"BAL", 150, 2, -1, 0, "$9.60"}};
      setFeed(&f[i], name, CYD_STATE_NONE, 70, 90, "$9.60", w, 1);
    } else if (kind == K_W1) {
      const WSpec w[] = {{"D", p0, 0, 90, 0, ""}};
      setFeed(&f[i], name, CYD_STATE_NONE, 70, 90, "", w, 1);
    } else if (kind == K_W2) {
      const WSpec w[] = {{"5H", p0, p0 >= 90 ? 2 : p0 >= 70 ? 1 : 0, 120, 0, ""}, {"W", p1, 0, 5100, 0, ""}};
      setFeed(&f[i], name, CYD_STATE_NONE, 75, 90, "", w, 2);
    } else {
      const WSpec w[] = {{"5H", p0, p0 >= 90 ? 2 : p0 >= 70 ? 1 : 0, 134, 0, ""},
                         {"W", p1, 0, 5100, 0, ""},
                         {"M", p2, 0, 20000, 0, ""}};
      setFeed(&f[i], name, CYD_STATE_NONE, 80, 95, "", w, 3);
    }
  }
}

static int primsInCells(const FaceTestDev& dev, const CydRect& box, int n, const char* what) {
  if (n <= 0) return 0;
  const CydFaceGrid g = cydFaceGrid(box, n, FLOOD_GAP);
  int bad = 0;
  for (size_t pi = 0; pi < dev.prims.size(); pi++) {
    const FacePrim& p = dev.prims[pi];
    bool inside = false;
    for (int i = 0; i < n; i++) {
      if (faceRectInside(cydFaceCell(box, g, i), p.box)) inside = true;
    }
    if (!inside) {
      printf("%s: prim #%d not inside its cell {%d,%d,%d,%d} %s\n", what, (int)pi, p.box.x, p.box.y, p.box.w, p.box.h,
             p.text.c_str());
      bad++;
    }
  }
  return bad;
}

static int drawCheck(const CydRect& box, const CydFaceFeed* f, int n, const CydFaceInk& ink, const char* what,
                     int* prims, std::string* svg, int scrW, int scrH) {
  FaceTestDev dev;
  cydFaceFlood(dev, box, f, n, ink);
  int bad = faceCheck(dev, box, ink, what);
  bad += primsInCells(dev, box, n, what);
  if (prims) *prims = (int)dev.prims.size();
  if (svg) {
    *svg += "<div style='margin:8px'><div style='font:14px sans-serif;color:#ddd;margin:0 0 2px 4px'>";
    *svg += what;
    *svg += "</div>";
    *svg += faceSvg(dev, scrW, scrH, ink.bg, 2);
    *svg += "</div>\n";
  }
  return bad;
}

int main(int argc, char** argv) {
  bool emit = false;
  const char* svgPath = 0;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "--emit")) emit = true;
    else if (!strcmp(argv[i], "--svg") && i + 1 < argc) svgPath = argv[++i];
  }
  const std::string golden = goldenText();
  if (emit) {
    fputs(golden.c_str(), stdout);
    return 0;
  }

  int failed = 0;
  const std::string have = stripCr(readAll(GOLDEN_PATH));
  const std::string want = stripCr(golden);
  if (have != want) {
    printf("golden compare failed (%s)\n", GOLDEN_PATH);
    showDiff(want, have);
    failed++;
  }

  const char* phosphor[9] = {"040a12", "0a1a28", "12344c", "5f8aa8", "bce2ff", "36ff9a", "40b4ff", "ffb347", "ff4d5e"};
  const char* bone[9] = {"ECE7DC", "DFD9CC", "B9B2A3", "7B7568", "1C1B19", "1F6F5C", "2B4C7E", "D9780A", "C8281E"};
  const CydFaceInk inks[2] = {inkFrom(phosphor, true), inkFrom(bone, true)};
  const CydFaceInk lost[2] = {inkFrom(phosphor, false), inkFrom(bone, false)};
  const char* inkName[2] = {"phosphor", "bone"};
  const CydRect boxes[2] = {cydFaceBox(240, 320), cydFaceBox(320, 240)};
  const int scrW[2] = {240, 320};
  const int scrH[2] = {320, 240};
  const char* orient[2] = {"P", "L"};

  std::string page;
  if (svgPath) {
    page = "<!DOCTYPE html><html><body style='background:#111;margin:0;display:flex;flex-wrap:wrap;align-items:flex-start'>";
  }

  CydFaceFeed fix[8];
  loadFixture(fix);
  // The varied fixture at 6 and 8, both orientations, both inks, then the big single tank. First in the page.
  const int showN[6] = {6, 6, 8, 8, 1, 1};
  const int showLand[6] = {0, 1, 0, 1, 0, 1};
  for (int s = 0; s < 6; s++) {
    for (int ik = 0; ik < 2; ik++) {
      char what[64];
      snprintf(what, sizeof(what), "show %s %s%d fixture", inkName[ik], orient[showLand[s]], showN[s]);
      failed += drawCheck(boxes[showLand[s]], fix, showN[s], inks[ik], what, 0, svgPath ? &page : 0, scrW[showLand[s]],
                          scrH[showLand[s]]);
    }
  }

  int checks = 0;
  int prim8P = 0, prim8L = 0;
  for (int kind = 0; kind < K_N; kind++) {
    for (int n = 0; n <= 8; n++) {
      CydFaceFeed feeds[8];
      if (n > 0) fillKind(feeds, n, kind);
      for (int land = 0; land < 2; land++) {
        for (int ik = 0; ik < 2; ik++) {
          char what[80];
          snprintf(what, sizeof(what), "%s %s n=%d %s", inkName[ik], orient[land], n, KIND_NAME[kind]);
          int prims = 0;
          const CydFaceInk& ink = inks[ik];
          failed += drawCheck(boxes[land], feeds, n, ink, what, &prims, svgPath ? &page : 0, scrW[land], scrH[land]);
          checks++;
          snprintf(what, sizeof(what), "%s %s n=%d %s link", inkName[ik], orient[land], n, KIND_NAME[kind]);
          failed += drawCheck(boxes[land], feeds, n, lost[ik], what, 0, svgPath ? &page : 0, scrW[land], scrH[land]);
          checks++;
          if (n == 8 && kind == K_PLAIN && ik == 0) {
            if (land) prim8L = prims;
            else prim8P = prims;
          }
        }
      }
    }
  }

  // Heaviest 8-up: three windows on every cell, so two capsules each.
  CydFaceFeed heavy[8];
  fillKind(heavy, 8, K_PLAIN);
  int heavyP = 0, heavyL = 0;
  failed += drawCheck(boxes[0], heavy, 8, inks[0], "heavy P8", &heavyP, 0, 240, 320);
  failed += drawCheck(boxes[1], heavy, 8, inks[0], "heavy L8", &heavyL, 0, 320, 240);
  const int prim8 = heavyP > heavyL ? heavyP : heavyL;
  printf("flood primitives n=8 portrait=%d landscape=%d (plain %d/%d) max=%d\n", heavyP, heavyL, prim8P, prim8L, prim8);
  if (prim8 > 250) {
    printf("primitive budget exceeded: %d > 250\n", prim8);
    failed++;
  }
  printf("flood checks %d failures %d\n", checks, failed);

  if (svgPath) {
    page += "</body></html>\n";
    FILE* fp = fopen(svgPath, "wb");
    if (!fp) {
      printf("could not write %s\n", svgPath);
      return 1;
    }
    fputs(page.c_str(), fp);
    fclose(fp);
    printf("wrote %s\n", svgPath);
  }
  return failed ? 1 : 0;
}
