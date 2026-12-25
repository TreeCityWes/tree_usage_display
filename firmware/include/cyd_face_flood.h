// Flood on the CYD: every plan is a tank, and the level in it is what has been used.
// Mirrored by src/lib/cyd-faces/flood.ts; both print firmware/tests/golden/face_flood.txt.
//
//   head     the name, on the cell's own ground above the tank, so no mark ever runs through it.
//   tank     filled to the lead window's percent in its level's colour. The number stands in front of it in one
//            ink with a dark edge, so it reads whole at any level. The two thresholds are notches in the right wall.
//   foot     under the tank: the run-out (or the reset, or the money), then the other windows. Every tank on a page has
//            the same height, so equal readings stand equally high.
#pragma once
#include "cyd_face_kit.h"

#define CYD_FLOOD_GAP 3
#define CYD_FLOOD_PITCH 14

struct CydFloodCell {
  CydRect cell, tank;
  bool big;  // the name in the larger letters
  int16_t numH, numY, rows;
};
static inline CydFloodCell cydFloodCell(const CydRect& box, int n, int i) {
  CydFloodCell o;
  o.cell = cydFaceCell(box, cydFaceGrid(box, n, CYD_FLOOD_GAP), i);
  const CydRect& c = o.cell;
  o.big = c.w >= 150 && c.h >= 120;
  const int head = o.big ? 25 : 17;
  o.rows = (int16_t)cydKitMin(3, (c.h - head - 32) / CYD_FLOOD_PITCH);
  o.tank = CydRect{(int16_t)(c.x + 3), (int16_t)(c.y + head), (int16_t)(c.w - 6),
                   (int16_t)(c.h - head - 3 - (o.rows ? o.rows * CYD_FLOOD_PITCH + 1 : 0))};
  o.numH = (int16_t)(o.tank.h < 56 ? CYD_FONT_L.cap : cydKitMin(96, o.tank.h * 6 / 10));
  o.numY = (int16_t)(o.tank.y + (o.tank.h - o.numH) / 2);
  return o;
}
// The first row the liquid covers: the tank's foot when it is empty, its top at the limit.
static inline int cydFloodSurface(const CydRect& tank, int pct) {
  const int p = cydFaceClampPct(pct);
  return tank.y + tank.h - (p ? cydKitMax(2, tank.h * p / 100) : 0);
}

// Draws through to `dev` with every rectangle grown by `g` on all sides, inside `clip`: a glyph's edge.
template <typename D>
struct CydGrown {
  D& dev;
  int g;
  CydRect clip;
  void fillRect(int x, int y, int w, int h, uint16_t ink) {
    const int x0 = cydKitMax(x - g, clip.x), x1 = cydKitMin(x + w + g, clip.x + clip.w);
    const int y0 = cydKitMax(y - g, clip.y), y1 = cydKitMin(y + h + g, clip.y + clip.h);
    if (x1 > x0 && y1 > y0) dev.fillRect(x0, y0, x1 - x0, y1 - y0, ink);
  }
};

// The number, its sign and its level mark.
template <typename D>
static void cydFloodNumber(D&& dev, const CydFloodCell& c, int pct, uint8_t lv, uint16_t ink) {
  char d[8];
  snprintf(d, sizeof(d), "%d", cydKitPct(pct));
  const int n = (int)strlen(d), gap = 3, room = c.tank.w - 12 - 14 - n * gap;
  int x = c.tank.x + 5;
  if (c.numH == CYD_FONT_L.cap) {
    for (const char* p = d; *p; p++) {
      cydKitGlyph(dev, CYD_FONT_L, *p, x, c.numY, c.tank, ink);
      x += cydGlyphAdv(CYD_FONT_L, *p);
    }
    x += 1;
  } else {
    int nat = 0;
    for (const char* p = d; *p; p++) nat += cydKitInkW(CYD_FONT_XN, *p);
    const int all = cydKitMin(room, nat * c.numH / CYD_FONT_XN.cap);
    for (const char* p = d; *p; p++) {
      const int w = cydKitInkW(CYD_FONT_XN, *p) * all / nat;
      cydKitFigure(dev, CYD_FONT_XN, *p, x, c.numY, w, c.numH, ink);
      x += w + gap;
    }
  }
  cydKitGlyph(dev, CYD_FONT_S, '%', x, c.numY, c.tank, ink);
  for (int i = 0, y = c.numY + c.numH - 11; lv && i < 11; i++, y++) {
    const int half = lv >= 2 ? (i <= 5 ? i : 10 - i) : i / 2;
    dev.fillRect(x + 5 - half, y, 2 * half + 1, 1, ink);
  }
}

template <typename D>
static void cydFloodFeed(D& dev, const CydFloodCell& c, const CydFaceFeed& f, const CydFaceInk& ink) {
  if (!cydKitSees(dev, c.cell.x, c.cell.y, c.cell.w, c.cell.h, 0)) return;
  const CydFaceWin* w = cydKitLead(f);
  const bool muted = cydFaceMuted(f, ink);
  const uint16_t text = cydFaceTextInk(ink), code = muted ? ink.dim : ink.accent;
  const CydRect &b = c.cell, &t = c.tank;
  dev.fillRect(b.x, b.y, b.w, b.h, ink.panel);
  char s[32], v[24];
  const CydGlyphFont& name = c.big && cydKitWidth(CYD_FONT_M, f.name) <= b.w - 8 ? CYD_FONT_M : CYD_FONT_S;
  cydKitFit(name, f.name, b.w - 8, s, sizeof(s));
  cydKitText(dev, name, s, b.x + 4, t.y - 3 - name.cap, text);

  dev.fillRect(t.x, t.y, t.w, t.h, ink.bg);
  if (w) {
    const int surface = cydFloodSurface(t, w->pct), foot = t.y + t.h;
    if (surface < foot) dev.fillRect(t.x, surface, t.w, foot - surface, cydFaceLevelInk(ink, w->lv, muted));
    const int at[2] = {f.wa, f.ca};
    for (int k = 0; k < 2; k++) {
      const int y = foot - 1 - (t.h - 2) * cydFaceClampPct(at[k]) / 100;
      dev.fillRect(t.x + t.w - 7, y, 7, 2, y >= surface ? ink.bg : muted ? ink.dim : k ? ink.crit : ink.warn);
    }
    const uint8_t lv = muted ? 0 : w->lv;
    // Above the surface the edge is the ground itself, so only a number standing in the liquid needs it.
    if (surface < c.numY + c.numH + 2) cydFloodNumber(CydGrown<D>{dev, 2, t}, c, w->pct, lv, ink.bg);
    cydFloodNumber(dev, c, w->pct, lv, muted ? ink.dim : text);
  } else {
    cydKitText(dev, CYD_FONT_M, f.nW ? "IDLE" : "--", t.x + 5, t.y + (t.h - CYD_FONT_M.cap) / 2, ink.dim);
  }

  const int x = b.x + 4, right = b.x + b.w - 4;
  int row = 0;
  auto rowY = [&](int k) { return t.y + t.h + 3 + k * CYD_FLOOD_PITCH; };
  auto line = [&](const char* a, const char* q, uint16_t qi) {
    if (row >= c.rows || (!*a && !*q)) return;
    const int aw = *a ? cydKitWidth(CYD_FONT_S, a) + 5 : 0;
    char cut[32];
    cydKitText(dev, CYD_FONT_S, a, x, rowY(row), code);
    cydKitFit(CYD_FONT_S, q, right - x - aw, cut, sizeof(cut));
    cydKitText(dev, CYD_FONT_S, cut, x + aw, rowY(row), qi);
    row++;
  };
  auto next = [&]() {  // the lead window's reset, or a balance's money
    cydKitNext(f, w, v, sizeof(v));
    if (!*v) return;
    if (*v == '$') snprintf(s, sizeof(s), "%s %s", v, cydKitIsBal(w) ? "LEFT" : "SPENT");
    else snprintf(s, sizeof(s), "RESETS %s", v);
    const int room = right - x - cydKitWidth(CYD_FONT_S, w->k) - 5;
    line(w->k, cydKitWidth(CYD_FONT_S, s) <= room ? s : v, ink.dim);
  };
  const char* state = !f.nW ? "WAITING" : cydStateWord(f.state);
  const bool runs = w && *cydFaceEta(f);
  if (*state) line("", state, ink.dim);
  else if (runs) {
    cydEtaFit(v, sizeof(v), f.eta, right - x, [](const char* q) { return cydKitWidth(CYD_FONT_S, q); });
    line("", v, cydFaceEtaInk(ink, f));
  } else if (w) next();

  // The other windows: a line with a bar each, or two on one line where there is one line left.
  const int others = w ? f.nW - 1 : 0, left = c.rows - row;
  int px = x;
  for (int k = 0; k < f.nW && k < 3 && w; k++) {
    const CydFaceWin& o = f.w[k];
    if (&o == w || row >= c.rows) continue;
    if (o.idle) snprintf(v, sizeof(v), "IDLE");
    else snprintf(v, sizeof(v), "%d%%", cydKitPct(o.pct));
    const uint16_t num = o.idle || muted ? ink.dim : o.lv ? cydFaceLevelInk(ink, o.lv, false) : text;
    const int kw = cydKitWidth(CYD_FONT_S, o.k) + 4, vw = cydKitWidth(CYD_FONT_S, v), y = rowY(row);
    if (others > left) {
      if (px + kw + vw > right) continue;
      cydKitText(dev, CYD_FONT_S, o.k, px, y, code);
      cydKitText(dev, CYD_FONT_S, v, px + kw, y, num);
      px += kw + vw + 8;
      continue;
    }
    cydKitText(dev, CYD_FONT_S, o.k, x, y, code);
    cydKitText(dev, CYD_FONT_S, v, right - vw, y, num);
    const int bx = x + 22, bw = right - 34 - bx;  // the bars of a page line up
    if (bw >= 8) {
      dev.fillRect(bx, y + 3, bw, 5, ink.unlit);
      const int fill = o.idle ? 0 : cydFaceClampPct(o.pct);
      if (fill) dev.fillRect(bx, y + 3, cydKitMax(1, bw * fill / 100), 5, cydFaceLevelInk(ink, o.lv, muted));
    }
    row++;
  }
  if (runs && px == x) next();
}

template <typename D>
void cydFaceFlood(D& dev, const CydRect& box, const CydFaceFeed* f, int n, const CydFaceInk& ink) {
  if (n <= 0 || !f) return;
  if (n > 8) n = 8;
  for (int i = 0; i < n; i++) cydFloodFeed(dev, cydFloodCell(box, n, i), f[i], ink);
}
