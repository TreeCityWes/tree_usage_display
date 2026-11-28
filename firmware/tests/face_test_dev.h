// Host-only recording device for the CYD face tests (cyd_face_*_test.cpp). It offers the same primitives as
// main.cpp's BandDev, records each one with its pixel box and colours, measures text with TFT_eSPI's FONT2 / FONT4
// width tables, and can dump the recording as an SVG for a visual check in a browser (fonts approximate).
#pragma once
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <string.h>
#include <string>
#include <vector>
#include "cyd_band.h"
#include "cyd_face.h"
#include "cyd_raster.h"
#include "tft_font_widths.h"

// TFT_eSPI datums (cyd_band.h CYD_*_DATUM follow them).
#ifndef TL_DATUM
#define TL_DATUM CYD_TL_DATUM
#define TC_DATUM CYD_TC_DATUM
#define TR_DATUM CYD_TR_DATUM
#define ML_DATUM CYD_ML_DATUM
#define MC_DATUM CYD_MC_DATUM
#define MR_DATUM CYD_MR_DATUM
#define BL_DATUM CYD_BL_DATUM
#define BC_DATUM CYD_BC_DATUM
#define BR_DATUM CYD_BR_DATUM
#endif

enum FacePrimKind { FP_RECT, FP_HLINE, FP_VLINE, FP_ARC, FP_LINE, FP_TEXT };

struct FacePrim {
  FacePrimKind kind;
  CydRect box;      // the pixels it may touch
  uint16_t fg, bg;  // bg: text background (or the arc / line blend target); hasBg false for transparent text
  bool hasBg;
  // Shape details for the SVG dump.
  int32_t x, y, w, h, r, ir, a0, a1;
  float ax, ay, bx, by, wd;
  uint8_t font, datum;
  std::string text;
};

struct FaceTestDev {
  std::vector<FacePrim> prims;
  std::vector<uint16_t> blends;  // alphaBlend results of two allowed colours (allowed too)
  uint8_t datum = TL_DATUM;
  uint16_t textFg = 0, textBg = 0;
  bool textHasBg = false;

  static int fontH(uint8_t font) { return font == 4 ? 26 : 16; }
  int16_t textWidth(const char* s, uint8_t font) { return (int16_t)(font == 4 ? kFont4(s) : kFont2(s)); }
  void setTextDatum(uint8_t d) { datum = d; }
  void setTextColor(uint16_t fg, uint16_t bg) { textFg = fg, textBg = bg, textHasBg = true; }
  void setTextColor(uint16_t fg) { textFg = fg, textHasBg = false; }
  uint16_t alphaBlend(uint8_t a, uint16_t fg, uint16_t bg) {
    const uint16_t c = cydBlend565(a, fg, bg);
    blends.push_back(c);
    return c;
  }
  FacePrim base(FacePrimKind k, CydRect box, uint16_t fg) {
    FacePrim p{};
    p.kind = k, p.box = box, p.fg = fg;
    return p;
  }
  void fillScreen(uint32_t c) { prims.push_back(base(FP_RECT, CydRect{0, 0, 0, 0}, (uint16_t)c)); }
  void fillRect(int32_t x, int32_t y, int32_t w, int32_t h, uint32_t c) {
    FacePrim p = base(FP_RECT, CydRect{(int16_t)x, (int16_t)y, (int16_t)w, (int16_t)h}, (uint16_t)c);
    p.x = x, p.y = y, p.w = w, p.h = h;
    prims.push_back(p);
  }
  void drawFastHLine(int32_t x, int32_t y, int32_t w, uint32_t c) {
    FacePrim p = base(FP_HLINE, CydRect{(int16_t)x, (int16_t)y, (int16_t)w, 1}, (uint16_t)c);
    p.x = x, p.y = y, p.w = w, p.h = 1;
    prims.push_back(p);
  }
  void drawFastVLine(int32_t x, int32_t y, int32_t h, uint32_t c) {
    FacePrim p = base(FP_VLINE, CydRect{(int16_t)x, (int16_t)y, 1, (int16_t)h}, (uint16_t)c);
    p.x = x, p.y = y, p.w = 1, p.h = h;
    prims.push_back(p);
  }
  // Angles as TFT_eSPI: degrees clockwise from 6 o'clock (0 = down, 90 = left, 180 = up, 270 = right).
  void drawSmoothArc(int32_t x, int32_t y, int32_t r, int32_t ir, uint32_t a0, uint32_t a1, uint32_t fg, uint32_t bg,
                     bool roundEnds = false) {
    (void)roundEnds;
    FacePrim p = base(FP_ARC, cydArcBox(x, y, r, ir, (int)a0, (int)a1), (uint16_t)fg);
    p.bg = (uint16_t)bg, p.hasBg = true;
    p.x = x, p.y = y, p.r = r, p.ir = ir, p.a0 = (int32_t)a0, p.a1 = (int32_t)a1;
    prims.push_back(p);
  }
  void drawWideLine(float ax, float ay, float bx, float by, float wd, uint32_t fg, uint32_t bg) {
    FacePrim p = base(FP_LINE, cydLineBox(ax, ay, bx, by, wd), (uint16_t)fg);
    p.bg = (uint16_t)bg, p.hasBg = true;
    p.ax = ax, p.ay = ay, p.bx = bx, p.by = by, p.wd = wd;
    prims.push_back(p);
  }
  int16_t drawString(const char* s, int32_t x, int32_t y, uint8_t font) {
    const int16_t w = textWidth(s, font);
    FacePrim p = base(FP_TEXT, cydTextBox(x, y, w, fontH(font), datum), textFg);
    p.bg = textBg, p.hasBg = textHasBg;
    p.x = x, p.y = y, p.font = font, p.datum = datum, p.text = s;
    prims.push_back(p);
    return w;
  }
};

// ---- Checks ---------------------------------------------------------------------
static inline bool faceInkAllowed(const FaceTestDev& d, const CydFaceInk& k, uint16_t c) {
  const uint16_t roles[] = {k.bg, k.panel, k.line, k.dim, k.text, k.glow, k.accent, k.warn, k.crit, k.unlit};
  for (uint16_t r : roles)
    if (c == r) return true;
  for (uint16_t b : d.blends)
    if (c == b) return true;
  return false;
}
static inline bool faceRectInside(const CydRect& outer, const CydRect& b) {
  if (b.w <= 0 || b.h <= 0) return true;  // draws nothing
  return b.x >= outer.x && b.y >= outer.y && b.x + b.w <= outer.x + outer.w && b.y + b.h <= outer.y + outer.h;
}
// Every primitive inside box, every colour a role (or a blend of drawn colours), fonts 2 or 4 only, no empty or
// "nan"/"inf" text. Returns the number of problems and prints each.
static inline int faceCheck(const FaceTestDev& d, const CydRect& box, const CydFaceInk& ink, const char* what) {
  int bad = 0;
  for (size_t i = 0; i < d.prims.size(); i++) {
    const FacePrim& p = d.prims[i];
    const char* kinds[] = {"rect", "hline", "vline", "arc", "line", "text"};
    if (!faceRectInside(box, p.box)) {
      printf("%s: %s #%zu outside the box: {%d,%d,%d,%d} not in {%d,%d,%d,%d} %s\n", what, kinds[p.kind], i, p.box.x,
             p.box.y, p.box.w, p.box.h, box.x, box.y, box.w, box.h, p.text.c_str());
      bad++;
    }
    if (!faceInkAllowed(d, ink, p.fg) || (p.hasBg && !faceInkAllowed(d, ink, p.bg))) {
      printf("%s: %s #%zu colour %04x/%04x is not a role\n", what, kinds[p.kind], i, p.fg, p.bg);
      bad++;
    }
    if (p.kind == FP_TEXT) {
      if (p.font != 2 && p.font != 4) printf("%s: text #%zu font %d\n", what, i, p.font), bad++;
      if (p.text.empty() || strstr(p.text.c_str(), "nan") || strstr(p.text.c_str(), "inf") ||
          strstr(p.text.c_str(), "NAN") || strstr(p.text.c_str(), "INF"))
        printf("%s: text #%zu '%s'\n", what, i, p.text.c_str()), bad++;
    }
  }
  return bad;
}

// ---- SVG dump (visual check only) -------------------------------------------------
static inline void faceHex(uint16_t c, char* out) {
  const int r = ((c >> 11) & 31) * 255 / 31, g = ((c >> 5) & 63) * 255 / 63, b = (c & 31) * 255 / 31;
  snprintf(out, 8, "#%02x%02x%02x", r, g, b);
}
static inline void faceEsc(const std::string& s, std::string& out) {
  for (char ch : s) {
    if (ch == '<') out += "&lt;";
    else if (ch == '>') out += "&gt;";
    else if (ch == '&') out += "&amp;";
    else out += ch;
  }
}
// One <svg> of scrW x scrH at `scale`, bg first, then the recording in order.
static inline std::string faceSvg(const FaceTestDev& d, int scrW, int scrH, uint16_t bg, int scale = 2) {
  std::string s;
  char buf[512], c[8];
  faceHex(bg, c);
  snprintf(buf, sizeof(buf),
           "<svg xmlns='http://www.w3.org/2000/svg' width='%d' height='%d' viewBox='0 0 %d %d' "
           "shape-rendering='crispEdges' style='background:%s;margin:6px'>",
           scrW * scale, scrH * scale, scrW, scrH, c);
  s += buf;
  for (const FacePrim& p : d.prims) {
    faceHex(p.fg, c);
    switch (p.kind) {
      case FP_RECT:
      case FP_HLINE:
      case FP_VLINE:
        if (p.box.w <= 0) break;
        snprintf(buf, sizeof(buf), "<rect x='%d' y='%d' width='%d' height='%d' fill='%s'/>", p.x, p.y, p.w, p.h, c);
        s += buf;
        break;
      case FP_ARC: {
        // TFT angle t (clockwise from down) -> point (cx - sin t * r, cy + cos t * r).
        const int steps = (p.a1 - p.a0) / 3 + 2;
        std::string path;
        for (int k = 0; k <= steps; k++) {
          const float t = (p.a0 + (p.a1 - p.a0) * (float)k / steps) * 3.14159265f / 180.f;
          snprintf(buf, sizeof(buf), "%s%.2f %.2f ", k ? "L" : "M", p.x - sinf(t) * p.r, p.y + cosf(t) * p.r);
          path += buf;
        }
        for (int k = steps; k >= 0; k--) {
          const float t = (p.a0 + (p.a1 - p.a0) * (float)k / steps) * 3.14159265f / 180.f;
          snprintf(buf, sizeof(buf), "L%.2f %.2f ", p.x - sinf(t) * p.ir, p.y + cosf(t) * p.ir);
          path += buf;
        }
        s += "<path shape-rendering='geometricPrecision' d='" + path + "Z' fill='" + c + "'/>";
        break;
      }
      case FP_LINE:
        snprintf(buf, sizeof(buf),
                 "<line shape-rendering='geometricPrecision' x1='%.2f' y1='%.2f' x2='%.2f' y2='%.2f' stroke='%s' "
                 "stroke-width='%.2f'/>",
                 p.ax, p.ay, p.bx, p.by, c, p.wd);
        s += buf;
        break;
      case FP_TEXT: {
        if (p.hasBg) {
          char b2[8];
          faceHex(p.bg, b2);
          snprintf(buf, sizeof(buf), "<rect x='%d' y='%d' width='%d' height='%d' fill='%s'/>", p.box.x, p.box.y,
                   p.box.w, p.box.h, b2);
          s += buf;
        }
        const int px = p.font == 4 ? 22 : 13;
        snprintf(buf, sizeof(buf),
                 "<text x='%d' y='%d' font-family='Arial,sans-serif' font-size='%d' textLength='%d' "
                 "lengthAdjust='spacingAndGlyphs' fill='%s' dominant-baseline='text-before-edge'>",
                 p.box.x, p.box.y + (p.font == 4 ? 2 : 1), px, p.box.w, c);
        s += buf;
        faceEsc(p.text, s);
        s += "</text>";
        break;
      }
    }
  }
  s += "</svg>";
  return s;
}
