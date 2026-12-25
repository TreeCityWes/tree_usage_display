#include "face_test_dev.h"
#include <fstream>
#include <iostream>
#include <sstream>

static const char* names[] = {"ANTIGRAVITY 3P", "OPENCODE GO", "CLAUDE", "CODEX", "GROK API", "KIMI", "CURSOR", "FABLE"};
static const int values[] = {85, 0, 100, 150, 66, 1200, 47, 92};

static CydFaceFeed fixture(int i) {
  return {names[i], CYD_STATE_NONE, 1, 70, 90, "", "", 0,
          {{"W", values[i], 2, 150, "", false}, {}, {}}, false, "", -1, 0, -1};
}

static std::string golden() {
  std::ostringstream out;
  for (int land = 0; land <= 1; ++land) {
    const auto box = land ? cydFaceBox(320, 240) : cydFaceBox(240, 320);
    for (int n = 1; n <= 8; ++n) {
      for (int i = 0; i < n; ++i) {
        const auto g = cydFilamentBayLayout(box, n, i);
        const auto f = fixture(i);
        SegDigitLayout d;
        segDigitLayout(segDigitSize(g.digitH), f.w[0].pct, false, 2, &d);
        const int fields[] = {land, n, i, g.cell.x, g.cell.y, g.cell.w, g.cell.h, g.x, g.nameY,
                              g.digitY, g.digitH, g.frameW, g.barY, g.lampW, g.lamps, g.captionY, g.rows,
                              f.w[0].pct, d.cells, d.suffixX, d.mask[0], d.mask[1], d.mask[2]};
        for (int field : fields) out << field << ' ';
        out << f.name << '\n';
      }
    }
  }
  return out.str();
}

static uint16_t rgb565(unsigned rgb) {
  return static_cast<uint16_t>(((rgb >> 8) & 0xf800) | ((rgb >> 5) & 0x7e0) | ((rgb >> 3) & 0x1f));
}

static CydFaceInk theme(bool light, bool online) {
  const unsigned dark[] = {0x040a12, 0x0a1a28, 0x12344c, 0x5f8aa8, 0xbce2ff, 0x36ff9a, 0x40b4ff, 0xffb347, 0xff4d5e};
  const unsigned bone[] = {0xece7dc, 0xdfd9cc, 0xb9b2a3, 0x7b7568, 0x1c1b19, 0x1f6f5c, 0x2b4c7e, 0xd9780a, 0xc8281e};
  const unsigned* c = light ? bone : dark;
  return {rgb565(c[0]), rgb565(c[1]), rgb565(c[2]), rgb565(c[3]), rgb565(c[4]), rgb565(c[5]), rgb565(c[6]),
          rgb565(c[7]), rgb565(c[8]), cydBlend565(96, rgb565(c[2]), rgb565(c[0])), online};
}

enum Scenario { MIX, WAITING, STALE, TRACKED, IDLE, ZERO, FULL, OVER, OFFLINE, DOLLARS, OVERFLOW, SCENARIOS };

static void configure(CydFaceFeed& f, int i, Scenario scenario) {
  if (scenario == WAITING) {
    f.nW = 0;
    f.dial = -1;
    f.state = CYD_STATE_WAITING;
    return;
  }
  if (scenario == DOLLARS || (scenario == MIX && i == 4)) {
    f.w[0] = {"BAL", 66, 0, -1, "$8.85", false};
    f.pd = "$8.85";
    return;
  }
  f.nW = scenario == MIX ? 1 + i % 3 : 3;
  if (scenario == STALE || (scenario == MIX && i == 6)) f.state = CYD_STATE_STALE;
  if (scenario == TRACKED || (scenario == MIX && i == 7)) f.state = CYD_STATE_TRACKED;
  if ((scenario >= STALE && scenario <= OFFLINE && scenario != ZERO) || scenario == OVERFLOW) f.w[0].pct = 150;
  if (scenario == ZERO) f.w[0].pct = 0;
  if (scenario == FULL) f.w[0].pct = 100;
  if (scenario == OVERFLOW) f.w[0].pct = 1234;
  if (f.nW >= 2) f.w[1] = {"5H", f.w[0].pct / 2, 0, 35, "", false};
  if (f.nW == 3) f.w[2] = {"M", f.w[0].pct / 3, 0, 4000, "", false};
  if (scenario == MIX && i == 2) {
    f.w[1].pct = 150;
    f.w[1].lv = 2;
    f.dial = 1;
    f.w[2].idle = true;
  }
  if (scenario == IDLE) {
    f.dial = -1;
    for (int j = 0; j < f.nW; ++j) {
      f.w[j].idle = true;
      f.w[j].pct = 0;
    }
  }
}

int main(int argc, char** argv) {
  const auto table = golden();
  if (argc == 2 && strcmp(argv[1], "--emit") == 0) {
    std::cout << table;
    return 0;
  }

  std::ifstream file("firmware/tests/golden/face_filament_bay.txt");
  std::string expected, line;
  while (std::getline(file, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    expected += line + '\n';
  }
  if (table != expected) {
    fprintf(stderr, "Filament Bay geometry differs from golden\n");
    return 1;
  }

  std::ofstream html;
  if (argc == 3 && strcmp(argv[1], "--svg") == 0) {
    html.open(argv[2]);
    if (!html) return 1;
    html << "<!doctype html><meta charset=utf-8><title>Filament Bay</title>"
            "<body style='background:#131313;color:#eee;font:16px Arial'>";
  }

  int bad = 0, cases = 0;
  size_t peak[2] = {};
  const auto run = [&](int land, int light, Scenario scenario, int n) {
    const int w = land ? 320 : 240, h = land ? 240 : 320;
    const auto box = cydFaceBox(w, h);
    const auto ink = theme(light, scenario != OFFLINE);
    CydFaceFeed feeds[8];
    for (int i = 0; i < n; ++i) {
      feeds[i] = fixture(i);
      configure(feeds[i], i, scenario);
    }
    FaceTestDev dev;
    cydFaceFilamentBay(dev, box, feeds, n, ink);
    ++cases;
    bad += faceCheck(dev, box, ink, "Filament Bay");
    if (n == 8 && dev.prims.size() > peak[land]) peak[land] = dev.prims.size();
    bool haveState = false;
    int cellIndex = -1;
    CydRect cell{};
    for (const auto& prim : dev.prims) {
      if (prim.kind == FP_RECT && prim.fg == ink.panel && cellIndex + 1 < n) {
        ++cellIndex;
        cell = cydFilamentBayLayout(box, n, cellIndex).cell;
      }
      if (prim.kind != FP_TEXT) continue;
      if (cellIndex < 0 || !faceRectInside(cell, prim.box)) {
        fprintf(stderr, "Text outside its cell: %s\n", prim.text.c_str());
        ++bad;
      }
      if (prim.text == "WAITING" || prim.text == "idle") haveState = true;
      if ((scenario == WAITING || scenario == IDLE) && prim.text == "%") ++bad;
    }
    if (cellIndex + 1 != n) ++bad;
    if (n && (scenario == WAITING || scenario == IDLE) && !haveState) ++bad;
    if (html.is_open()) {
      html << "<section style='display:inline-block;vertical-align:top'><div>"
           << (land ? "Landscape" : "Portrait") << " / " << (light ? "Bone" : "Phosphor")
           << " / scenario " << scenario << " / " << n << " feeds</div>"
           << faceSvg(dev, w, h, ink.bg, 2) << "</section>";
    }
  };

  // Put the dense mixed rosters first in the visual sheet.
  for (int land = 0; land <= 1; ++land)
    for (int light = 0; light <= 1; ++light)
      for (int n = 8; n >= 6; n -= 2) run(land, light, MIX, n);
  for (int land = 0; land <= 1; ++land)
    for (int light = 0; light <= 1; ++light)
      for (int s = 0; s < SCENARIOS; ++s)
        for (int n = 0; n <= 8; ++n)
          if (s != MIX || (n != 6 && n != 8)) run(land, light, static_cast<Scenario>(s), n);
  printf("%d scenarios, eight-feed peak %zu portrait / %zu landscape\n", cases, peak[0], peak[1]);
  return bad || peak[0] > 250 || peak[1] > 250;
}

