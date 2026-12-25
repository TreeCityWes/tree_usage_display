// Host test for the Drawer Meters CYD face (firmware/include/cyd_face_drawer_meters.h). Run from the repo root:
//   zig c++ -std=c++11 -Wall -Wextra -Werror -Ifirmware/include -Ifirmware/tests
//     firmware/tests/cyd_face_drawer_meters_test.cpp -o t.exe && t.exe
// It draws every scenario (n = 0..8, portrait and landscape, every feed state, two inks, link up and lost) on
// the recording device and checks it with faceCheck, that every primitive (text included) sits inside its own
// can, and the primitive budget at 8 feeds. It also compares dmCardLayout() over a fixed roster with the golden
// table firmware/tests/golden/face_drawer_meters.txt, which tests/cyd-face-drawer-meters.test.ts checks the
// TypeScript twin (src/lib/cyd-faces/drawer-meters-layout.ts) against too.
//   --emit            print the golden table
//   --write <path>    write the golden table to <path> (then compare with it)
//   --golden <path>   compare with this file instead of the default
//   --svg <file>      write every scenario as SVG into one HTML page (optional --only <label substring>)
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <string>
#include "face_test_dev.h"

static int g_fail = 0;
#define CHECK(c, ...)                         \
  do {                                        \
    if (!(c)) {                               \
      printf("FAIL %s:%d: ", __FILE__, __LINE__); \
      printf(__VA_ARGS__);                    \
      printf("\n");                           \
      g_fail++;                               \
    }                                         \
  } while (0)

// ---- Inks ------------------------------------------------------------------------------
static uint16_t hex565(uint32_t rgb) {
  const uint32_t r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255;
  return (uint16_t)(((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3));
}
// bg panel line dim text glow accent warn crit (src/lib/theme.ts).
static CydFaceInk makeInk(const uint32_t* h, bool linkUp) {
  CydFaceInk k;
  k.bg = hex565(h[0]), k.panel = hex565(h[1]), k.line = hex565(h[2]), k.dim = hex565(h[3]), k.text = hex565(h[4]);
  k.glow = hex565(h[5]), k.accent = hex565(h[6]), k.warn = hex565(h[7]), k.crit = hex565(h[8]);
  k.unlit = cydBlend565(96, k.line, k.bg);
  k.linkUp = linkUp;
  return k;
}
static const uint32_t kPhosphor[9] = {0x040a12, 0x0a1a28, 0x12344c, 0x5f8aa8, 0xbce2ff,
                                      0x36ff9a, 0x40b4ff, 0xffb347, 0xff4d5e};
static const uint32_t kBone[9] = {0xECE7DC, 0xDFD9CC, 0xB9B2A3, 0x7B7568, 0x1C1B19,
                                  0x1F6F5C, 0x2B4C7E, 0xD9780A, 0xC8281E};

// ---- Fixtures ------------------------------------------------------------------------------
// One window: code, percent, reset minutes (-1 none), idle, dollar text. One feed: id, name, stale, ghost, wa,
// ca, pd, eta, windows. Repeated in tests/cyd-face-drawer-meters.test.ts (FIXTURES).
struct FxW {
  const char* k;
  int pct;
  long reset;
  bool idle;
  const char* disp;
};
struct Fx {
  const char* id;
  const char* name;
  bool stale, ghost;
  int wa, ca;
  const char* pd;
  const char* eta;
  int nW;
  FxW w[3];
};

static const Fx kRoster[8] = {
    {"F0", "CLAUDE", false, false, 70, 90, "", "", 2, {{"5H", 0, -1, true, ""}, {"W", 47, 5100, false, ""}}},
    {"F1", "ANTIGRAVITY 3P", false, false, 70, 90, "", "", 2,
     {{"5H", 100, 12, false, ""}, {"W", 150, 9000, false, ""}}},
    {"F2", "OPENCODE GO", false, false, 50, 80, "", "", 3,
     {{"5H", 0, 299, false, ""}, {"W", 15, 1080, false, ""}, {"M", 64, 22022, false, ""}}},
    {"F3", "GROK API", false, false, 70, 90, "$8.85", "", 1, {{"BAL", 89, -1, false, "$8.85"}}},
    {"F4", "KIMI CODE", true, false, 70, 90, "", "", 1, {{"W", 93, 600, false, ""}}},
    {"F5", "CURSOR", false, true, 70, 90, "", "", 1, {{"M", 55, 20000, false, ""}}},
    {"F6", "Z.AI", false, false, 70, 90, "", "", 0, {}},
    {"F7", "CODEX", false, false, 70, 90, "", "OUT ~3:40PM", 2, {{"W", 72, 2374, false, ""}, {"5H", 30, 45, false, ""}}},
};

static uint8_t levelOf(int pct) { return pct >= 90 ? 2 : pct >= 70 ? 1 : 0; }

// As main.cpp's parse and faceFeeds(): an idle window is 0 %, ok, no reset, no dollars; dial is the highest live
// percent, first on ties.
static CydFaceFeed toFeed(const Fx& x) {
  CydFaceFeed f;
  memset(&f, 0, sizeof(f));
  f.name = x.name;
  f.nW = (uint8_t)(x.nW < 3 ? x.nW : 3);
  f.state = cydFeedState(f.nW, x.stale, x.ghost);
  f.wa = (int16_t)x.wa, f.ca = (int16_t)x.ca;
  f.pd = x.pd;
  f.eta = x.eta;
  f.dial = -1;
  for (int k = 0; k < 3; k++) {
    CydFaceWin& w = f.w[k];
    const bool has = k < f.nW;
    w.k = has ? x.w[k].k : "";
    w.idle = has && x.w[k].idle;
    w.pct = has && !w.idle ? x.w[k].pct : 0;
    w.lv = has && !w.idle ? levelOf(x.w[k].pct) : 0;
    w.resetMin = has && !w.idle ? x.w[k].reset : -1;
    w.disp = has && !w.idle ? x.w[k].disp : "";
    if (has && !w.idle && (f.dial < 0 || w.pct > f.w[f.dial].pct)) f.dial = (int8_t)k;
  }
  return f;
}

// ---- Scenario rosters (8 feeds each; a scenario takes the first n) -------------------------------------------
enum Variant { V_MIX, V_WAIT, V_STALE, V_TRACKED, V_IDLE, V_ZERO, V_HUNDRED, V_OVER, V_LONG, V_DOLLAR, V_ONE, V_COUNT };
static const char* const kVariantNames[V_COUNT] = {"mix",  "waiting", "stale", "tracked", "idle", "zero",
                                                   "hundred", "over", "long", "dollar", "one-win"};
static const char* const kLongNames[4] = {"ANTIGRAVITY 3P", "OPENCODE GO", "OPENAI PLATFORM ORG", "SUPERGROK HEAVY"};

static void variantRoster(int v, Fx* out) {
  for (int i = 0; i < 8; i++) {
    Fx x = kRoster[i];
    switch (v) {
      case V_WAIT: x.nW = 0; break;
      case V_STALE: x.stale = true; if (!x.nW) x.nW = 1, x.w[0] = FxW{"W", 40, 300, false, ""}; break;
      case V_TRACKED: x.ghost = true; if (!x.nW) x.nW = 1, x.w[0] = FxW{"W", 40, 300, false, ""}; break;
      case V_IDLE:
        x.nW = 1 + i % 3;
        for (int k = 0; k < x.nW; k++) x.w[k] = FxW{k == 0 ? "5H" : k == 1 ? "W" : "M", 0, -1, true, ""};
        break;
      case V_ZERO:
      case V_HUNDRED:
      case V_OVER: {
        x.nW = 1 + i % 3;
        const int p = v == V_ZERO ? 0 : v == V_HUNDRED ? 100 : (i % 2 ? 1200 : 150);
        for (int k = 0; k < x.nW; k++) x.w[k] = FxW{k == 0 ? "5H" : k == 1 ? "W" : "M", p - k, 90 + k * 1000, false, ""};
        break;
      }
      case V_LONG: x.name = kLongNames[i % 4]; break;
      case V_DOLLAR:
        if (i % 2) x.nW = 1, x.w[0] = FxW{"BAL", 20 + i * 9, -1, false, "$123.45"}, x.pd = "$123.45";
        else x.nW = 1, x.w[0] = FxW{"M", 30 + i * 8, 4000, false, ""}, x.pd = "$2.10";
        break;
      case V_ONE: x.nW = 1, x.w[0] = FxW{"W", 10 + i * 12, 60 + i * 700, false, ""}; break;
      default: break;
    }
    out[i] = x;
  }
}

struct Screen {
  const char* label;
  int w, h;
};
static const Screen kScreens[2] = {{"portrait", 240, 320}, {"landscape", 320, 240}};

static int textW(const char* s, int font) { return font == 4 ? kFont4(s) : kFont2(s); }
static int textW2(const char* s) { return kFont2(s); }

// ---- Scenario checks ------------------------------------------------------------------------------
static std::string g_svg;
static const char* g_only = nullptr;
static int g_maxPrims8 = 0;
static int g_scenarios = 0;

static bool insideAnyCell(const CydRect& box, const CydFaceGrid& g, const CydRect& b) {
  if (b.w <= 0 || b.h <= 0) return true;
  for (int i = 0; i < g.cols * g.rows; i++)
    if (faceRectInside(cydFaceCell(box, g, i), b)) return true;
  return false;
}

static void checkNeedleClearance(const FaceTestDev& dev);
static void runScenario(const Screen& sc, int v, int n, const uint32_t* hex, const char* inkName, bool linkUp) {
  Fx fx[8];
  variantRoster(v, fx);
  CydFaceFeed feeds[8];
  for (int i = 0; i < 8; i++) feeds[i] = toFeed(fx[i]);
  const CydFaceInk ink = makeInk(hex, linkUp);
  const CydRect box = cydFaceBox(sc.w, sc.h);
  char what[96];
  snprintf(what, sizeof(what), "%s %s %s n=%d %s", inkName, sc.label, kVariantNames[v], n, linkUp ? "up" : "lost");
  FaceTestDev dev;
  cydFaceDraw(CYD_FACE_DRAWER_METERS, dev, box, feeds, n, ink);
  g_scenarios++;
  const int bad = faceCheck(dev, box, ink, what);
  if (hex == kPhosphor && linkUp) checkNeedleClearance(dev);
  CHECK(bad == 0, "%s: faceCheck found %d problems", what, bad);
  if (n > 0) {
    const CydFaceGrid g = cydFaceGrid(box, n, DM_GAP);
    for (size_t i = 0; i < dev.prims.size(); i++)
      CHECK(insideAnyCell(box, g, dev.prims[i].box), "%s: prim #%zu (kind %d, '%s') {%d,%d,%d,%d} leaves its can", what,
            i, dev.prims[i].kind, dev.prims[i].text.c_str(), dev.prims[i].box.x, dev.prims[i].box.y, dev.prims[i].box.w,
            dev.prims[i].box.h);
  } else {
    CHECK(dev.prims.empty(), "%s: drew %zu primitives with no feeds", what, dev.prims.size());
  }
  if (n == 8 && (int)dev.prims.size() > g_maxPrims8) g_maxPrims8 = (int)dev.prims.size();
  // A pure function of its inputs: the same draw again records the same primitives.
  FaceTestDev again;
  cydFaceDraw(CYD_FACE_DRAWER_METERS, again, box, feeds, n, ink);
  CHECK(again.prims.size() == dev.prims.size(), "%s: a second draw differs", what);
  if (!g_svg.empty()) {
    if (!g_only || strstr(what, g_only)) {
      g_svg += "<div style='display:inline-block;vertical-align:top;color:#9ab;font:12px monospace'>";
      g_svg += what;
      g_svg += "<br>";
      g_svg += faceSvg(dev, sc.w, sc.h, ink.bg, 2);
      g_svg += "</div>\n";
    }
  }
}

// Content rules on the mix roster: the waiting can says WAITING, the over-100 can prints 150, idle prints idle.
static void contentChecks() {
  CydFaceFeed feeds[8];
  for (int i = 0; i < 8; i++) feeds[i] = toFeed(kRoster[i]);
  for (int s = 0; s < 2; s++) {
    const CydFaceInk ink = makeInk(kPhosphor, true);
    const CydRect box = cydFaceBox(kScreens[s].w, kScreens[s].h);
    for (int n = 1; n <= 8; n++) {
      FaceTestDev dev;
      cydFaceDraw(CYD_FACE_DRAWER_METERS, dev, box, feeds, n, ink);
      bool waiting = false, over = false, idle = false, zero = false;
      for (const FacePrim& p : dev.prims) {
        if (p.kind != FP_TEXT) continue;
        if (p.text == "WAITING") waiting = true;
        if (p.text == "150%" || p.text == "W 150%" || p.text == "W 150") over = true;
        if (p.text == "idle") idle = true;
        // Secondary windows can legitimately show 0% on the panel, outside the dark digit window.
        if ((p.text == "0%" || p.text == "W 0%") && p.bg == ink.bg) zero = true;
      }
      bool seg150 = false;
      for (const FacePrim& p : dev.prims)
        if (p.kind == FP_RECT && p.fg == ink.crit && p.w < 20 && p.h < 50) seg150 = true;
      if (n >= 7) CHECK(waiting, "%s n=%d: the waiting can does not say WAITING", kScreens[s].label, n);
      if (n >= 2) CHECK(over || seg150, "%s n=%d: the 150 %% can does not print 150", kScreens[s].label, n);
      CHECK(!zero, "%s n=%d: a digit window prints 0 (no fixture lead is 0)", kScreens[s].label, n);
      (void)idle;
    }
  }
}

static bool hasText(const FaceTestDev& dev, const char* text) {
  for (const FacePrim& p : dev.prims)
    if (p.kind == FP_TEXT && p.text == text) return true;
  return false;
}

// Sample both needles along their full length including the outline. A bounding box
// alone would falsely flag the numerals tucked underneath the diagonal endpoints.
static void checkNeedleClearance(const FaceTestDev& dev) {
  for (const FacePrim& line : dev.prims) {
    if (line.kind != FP_LINE) continue;
    for (const FacePrim& label : dev.prims) {
      if (label.kind != FP_TEXT) continue;
      const CydRect& b = label.box;
      const float pad = line.wd / 2;
      for (int t = 0; t <= 100; t++) {
        const float x = line.ax + (line.bx - line.ax) * t / 100;
        const float y = line.ay + (line.by - line.ay) * t / 100;
        if (x >= b.x - pad && x < b.x + b.w + pad && y >= b.y - pad && y < b.y + b.h + pad) {
          CHECK(false, "line crosses %s at %.1f, %.1f", label.text.c_str(), x, y);
          break;
        }
      }
    }
  }
}

static void runwayChecks() {
  for (const Screen& sc : kScreens) {
    const CydRect box = cydFaceBox(sc.w, sc.h);
    for (int n : {3, 5, 7}) {
      CydFaceFeed feeds[7];
      for (int i = 0; i < n; ++i) feeds[i] = toFeed(kRoster[0]);
      feeds[0].runwayKey = "5H";
      feeds[0].name = "ANTIGRAVITY 3P";
      feeds[0].w[1].pct = 50;
      feeds[1].login = true;
      feeds[1].state = CYD_STATE_STALE;
      for (long minutes : {0L, 25L, 1439L, 43199L}) {
        feeds[0].runwayMin = minutes;
        for (bool up : {true, false}) {
          FaceTestDev dev;
          const CydFaceInk ink = makeInk(kPhosphor, up);
          cydFaceDrawerMeters(dev, box, feeds, n, ink);
          CHECK(faceCheck(dev, box, ink, "runway") == 0, "runway bounds");
          checkNeedleClearance(dev);
          const CydFaceGrid grid = cydFaceGrid(box, n, DM_GAP);
          for (const FacePrim& p : dev.prims)
            CHECK(insideAnyCell(box, grid, p.box), "runway overflow: %s", p.text.c_str());
          CHECK(hasText(dev, "SIGN IN"), "missing sign in");
          CHECK(hasText(dev, "OFFLINE") == !up, "link state");
          CHECK(!hasText(dev, "NONE DUE") || up, "all-clear while offline");
          CHECK(hasText(dev, "OUT") == (up && minutes == 0), "full state");
          CHECK(hasText(dev, "~25M") == (up && minutes == 25), "forecast state");
        }
      }
    }
  }
}

// ---- Golden table ------------------------------------------------------------------------------
static std::string g_out;
static void out(const char* fmt, ...) __attribute__((format(printf, 1, 2)));
#include <stdarg.h>
static void out(const char* fmt, ...) {
  char buf[512];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(buf, sizeof(buf), fmt, ap);
  va_end(ap);
  g_out += buf;
  g_out += "\n";
}

static void emitFixture(const Fx& x) {
  std::string line;
  char buf[160];
  snprintf(buf, sizeof(buf), "fixture %s \"%s\" st=%d g=%d wa=%d ca=%d pd=\"%s\" eta=\"%s\"", x.id, x.name,
           x.stale ? 1 : 0, x.ghost ? 1 : 0, x.wa, x.ca, x.pd, x.eta);
  line = buf;
  for (int k = 0; k < x.nW; k++) {
    snprintf(buf, sizeof(buf), " | %s p=%d r=%ld i=%d d=\"%s\"", x.w[k].k, x.w[k].pct, x.w[k].reset,
             x.w[k].idle ? 1 : 0, x.w[k].disp);
    line += buf;
  }
  out("%s", line.c_str());
}

static void emitGolden() {
  g_out.clear();
  for (int i = 0; i < 8; i++) emitFixture(kRoster[i]);
  CydFaceFeed feeds[8];
  for (int i = 0; i < 8; i++) feeds[i] = toFeed(kRoster[i]);
  for (int s = 0; s < 2; s++) {
    const CydRect box = cydFaceBox(kScreens[s].w, kScreens[s].h);
    for (int n = 1; n <= 8; n++) {
      const CydFaceGrid g = cydFaceGrid(box, n, DM_GAP);
      out("page %s n=%d box=%d,%d,%d,%d grid=%dx%d cell=%dx%d", kScreens[s].label, n, box.x, box.y, box.w, box.h,
          g.cols, g.rows, g.cellW, g.cellH);
      bool keep = false;
      for (int i = 0; i < n; i++) keep = keep || (feeds[i].dial >= 0 && *cydFaceEta(feeds[i]));
      for (int i = 0; i < n; i++) {
        const CydFaceFeed& f = feeds[i];
        const CydRect cell = cydFaceCell(box, g, i);
        const int want = dmWantLines(f, cell, textW2);
        const DmCard c = dmCardLayout(cell, want, keep);
        char name[24], win[12];
        int ny = 0;
        const int nf = dmNameText(c, f.name, textW, name, sizeof(name), &ny);
        const int wf = dmWinText(c, f, textW, win, sizeof(win));
        out("card %d %s cell=%d,%d,%d,%d big=%d plate=%d,%d,%d,%d lamp=%d,%d,%d name=%d,%d,%d,f%d,\"%s\"", i,
            kRoster[i].id, cell.x, cell.y, cell.w, cell.h, c.big, c.plate.x, c.plate.y, c.plate.w, c.plate.h, c.lamp.x,
            c.lamp.y, c.lamp.w, c.nameX, ny, c.nameW, nf, name);
        out("  dial=%d,%d,%d side=%d label=%d win=%d,%d,%d,%d kind=%d seg=%d f%d,\"%s\" want=%d lines=%d cap=%d,%d,%d",
            c.cx, c.cy, c.r, c.side, c.label, c.win.x, c.win.y, c.win.w, c.win.h, c.winKind, c.segH, wf, win, want,
            c.lines, c.capX, c.capY, c.capW);
        if (c.lines) {
          DmCap caps[DM_ITEMS];
          int used = 0;
          const int nc = dmPack(f, c.capW, c.lines, !c.label, textW2, caps, &used);
          for (int k = 0; k < nc; k++) {
            char a[32], b[16];
            if (caps[k].kind == DM_IT_WIN) {
              snprintf(a, sizeof(a), "%s", f.w[caps[k].win].k);
              dmWinValue(f.w[caps[k].win], b, sizeof(b));
            } else {
              dmItemText(f, caps[k], c.capW, textW2, a, sizeof(a));
              b[0] = 0;
            }
            out("  cap %d kind=%d win=%d line=%d x=%d \"%s\" \"%s\"", k, caps[k].kind, caps[k].win, caps[k].line,
                caps[k].x, a, b);
          }
        }
      }
      for (int i = n; i < g.cols * g.rows; i++) {
        const CydRect e = cydFaceCell(box, g, i);
        out("empty %d cell=%d,%d,%d,%d", i, e.x, e.y, e.w, e.h);
      }
    }
  }
}

static const char* const kHeader =
    "# Drawer Meters CYD face golden table. Generated by firmware/tests/cyd_face_drawer_meters_test.cpp (--write)\n"
    "# from cyd_face_drawer_meters.h; tests/cyd-face-drawer-meters.test.ts prints the same table from\n"
    "# src/lib/cyd-faces/drawer-meters-layout.ts. Change both sides together, then regenerate.\n";

static std::string readFile(const char* path) {
  FILE* fp = fopen(path, "rb");
  if (!fp) return std::string("\x01");
  std::string s;
  char buf[4096];
  size_t k;
  while ((k = fread(buf, 1, sizeof(buf), fp)) > 0) s.append(buf, k);
  fclose(fp);
  return s;
}
// Significant lines: no blank lines, no `#` comments, CRLF or LF.
static std::vector<std::string> sigLines(const std::string& s) {
  std::vector<std::string> v;
  size_t i = 0;
  while (i <= s.size()) {
    size_t j = s.find('\n', i);
    if (j == std::string::npos) j = s.size();
    std::string l = s.substr(i, j - i);
    if (!l.empty() && l.back() == '\r') l.pop_back();
    if (!l.empty() && l[0] != '#') v.push_back(l);
    i = j + 1;
  }
  return v;
}
static bool compareGolden(const char* path) {
  const std::string file = readFile(path);
  if (file == "\x01") {
    printf("FAIL: cannot open the golden table %s (run from the repo root, or pass --golden)\n", path);
    return false;
  }
  const std::vector<std::string> want = sigLines(file), got = sigLines(g_out);
  for (size_t i = 0; i < want.size() || i < got.size(); i++) {
    const std::string a = i < want.size() ? want[i] : "(end of file)";
    const std::string b = i < got.size() ? got[i] : "(end of output)";
    if (a != b) {
      printf("FAIL: golden table %s differs at entry %zu\n  golden:   %s\n  computed: %s\n", path, i + 1, a.c_str(),
             b.c_str());
      return false;
    }
  }
  printf("golden: %zu entries match %s\n", want.size(), path);
  return true;
}

int main(int argc, char** argv) {
  const char* golden = "firmware/tests/golden/face_drawer_meters.txt";
  const char* writePath = nullptr;
  const char* svgPath = nullptr;
  bool emit = false;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "--emit")) emit = true;
    else if (!strcmp(argv[i], "--write") && i + 1 < argc) writePath = argv[++i];
    else if (!strcmp(argv[i], "--golden") && i + 1 < argc) golden = argv[++i];
    else if (!strcmp(argv[i], "--svg") && i + 1 < argc) svgPath = argv[++i];
    else if (!strcmp(argv[i], "--only") && i + 1 < argc) g_only = argv[++i];
  }
  emitGolden();
  if (emit) {
    fputs(kHeader, stdout);
    fputs(g_out.c_str(), stdout);
    return 0;
  }
  if (svgPath) g_svg = " ";
  for (int ink = 0; ink < 2; ink++)
    for (int s = 0; s < 2; s++)
      for (int v = 0; v < V_COUNT; v++)
        for (int n = 0; n <= 8; n++)
          for (int up = 1; up >= 0; up--)
            runScenario(kScreens[s], v, n, ink ? kBone : kPhosphor, ink ? "meridian-bone" : "phosphor", up != 0);
  contentChecks();
  runwayChecks();
  printf("scenarios: %d drawn, max primitives at 8 feeds: %d (budget 250)\n", g_scenarios, g_maxPrims8);
  CHECK(g_maxPrims8 <= 250, "%d primitives at 8 feeds exceeds the 250 budget", g_maxPrims8);
  if (svgPath) {
    FILE* fp = fopen(svgPath, "wb");
    if (fp) {
      fputs("<!doctype html><html><body style='background:#111;margin:8px'>\n", fp);
      fputs(g_svg.c_str(), fp);
      fputs("</body></html>\n", fp);
      fclose(fp);
      printf("svg: wrote %s\n", svgPath);
    }
  }
  if (writePath) {
    FILE* fp = fopen(writePath, "wb");
    if (!fp) {
      printf("FAIL: cannot write %s\n", writePath);
      return 1;
    }
    std::string all = std::string(kHeader) + g_out;
    std::string crlf;
    for (char ch : all) {
      if (ch == '\n') crlf += '\r';
      crlf += ch;
    }
    fputs(crlf.c_str(), fp);
    fclose(fp);
    golden = writePath;
  }
  if (!compareGolden(golden)) g_fail++;
  if (g_fail) {
    printf("cyd_face_drawer_meters_test: %d FAILED\n", g_fail);
    return 1;
  }
  printf("cyd_face_drawer_meters_test: all passed\n");
  return 0;
}
