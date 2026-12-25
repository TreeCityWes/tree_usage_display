// Canopy on the CYD: every plan is a tree, and its leaves are the allowance left.
// Mirrored by src/lib/cyd-faces/canopy.ts; both print firmware/tests/golden/face_canopy.txt.
//
// The phone's grammar (src/lib/faces/canopy-layout.ts), cut down to what reads from a metre at 60 px:
//   crown    20 clusters of leaves; cluster i falls once usage reaches 5 * (i + 1) percent. Bare = at the limit.
//   colour   the lead window's level. The number carries the same level, with a triangle (warn) or diamond (crit).
//   ground   the lead window's time: the bright part is what is left, and the sun on it is now. At the right end the
//            window resets. No sun: no countdown. The phone's arc needs headroom a 60 px tree does not have.
//   litter   one fleck per fallen cluster.
//   species  from the feed's name, so a provider keeps its tree. It carries no reading.
// Idle keeps a full crown in `dim` and says IDLE; waiting is a seedling and "--"; stale, tracked and link lost draw in
// `dim`. Under the horizon: the name. Beside or under it: percent used, then code and reset (or money), then the
// other windows where there is room.
//
// Cost: the tree is const tables in 1/64 units scaled with integers, so a tree is about 300 small rectangles and no
// trigonometry. Nothing moves; a changed feed repaints its own cell (cyd_face_patch.h).
#pragma once
#include "cyd_face_kit.h"

#define CYD_CANOPY_GAP 4
#define CYD_CANOPY_PUFFS 20
#define CYD_CANOPY_LIMBS 10
#define CYD_CANOPY_PITCH 14

// {x, y up from the ground, radius}, in fall order: the last ones to go are spread over the whole crown.
static const uint8_t CYD_CANOPY_PUFF[4][CYD_CANOPY_PUFFS][3] = {
    // Oak
    {{16, 47, 7}, {22, 50, 7}, {13, 38, 7}, {35, 52, 7}, {42, 50, 8}, {38, 38, 8}, {27, 44, 8}, {31, 30, 8}, {24, 32, 8}, {43, 42, 8},
     {51, 39, 7}, {21, 40, 8}, {38, 31, 7}, {35, 45, 8}, {17, 33, 8}, {46, 33, 8}, {28, 52, 8}, {13, 43, 8}, {49, 47, 7}, {30, 37, 8}},
    // Pine
    {{35, 47, 4}, {29, 45, 5}, {36, 40, 5}, {37, 27, 6}, {24, 33, 5}, {18, 22, 6}, {28, 28, 6}, {31, 17, 7}, {32, 34, 5}, {22, 17, 7},
     {40, 18, 7}, {26, 22, 6}, {44, 26, 6}, {21, 27, 6}, {40, 34, 5}, {27, 39, 5}, {47, 18, 7}, {15, 17, 7}, {32, 52, 4}, {33, 23, 6}},
    // Poplar
    {{35, 53, 7}, {38, 48, 7}, {27, 49, 7}, {32, 47, 7}, {28, 23, 6}, {36, 23, 6}, {39, 38, 7}, {33, 27, 7}, {38, 32, 7}, {26, 32, 7},
     {34, 36, 7}, {32, 41, 7}, {26, 37, 7}, {27, 27, 7}, {38, 27, 7}, {26, 43, 7}, {32, 20, 6}, {38, 43, 7}, {30, 55, 7}, {31, 32, 7}},
    // Acacia
    {{21, 44, 6}, {29, 50, 6}, {12, 44, 5}, {40, 42, 6}, {37, 45, 6}, {41, 49, 6}, {26, 46, 6}, {32, 46, 6}, {18, 49, 6}, {50, 44, 6},
     {29, 42, 6}, {47, 49, 6}, {17, 44, 6}, {36, 50, 6}, {24, 41, 6}, {44, 43, 6}, {24, 50, 6}, {54, 46, 5}, {11, 48, 5}, {34, 42, 6}}};
// {x0, y0, x1, y1, width}: the trunk first. y1 >= y0. A zero width ends the list.
static const uint8_t CYD_CANOPY_LIMB[4][CYD_CANOPY_LIMBS][5] = {
    {{32, 0, 32, 24, 6}, {32, 14, 14, 35, 3}, {33, 16, 50, 36, 3}, {32, 22, 23, 48, 3}, {33, 22, 41, 50, 3}, {17, 31, 7, 38, 2}, {47, 32, 58, 40, 2},
     {26, 40, 17, 50, 2}, {38, 42, 48, 50, 2}, {32, 24, 32, 56, 2}},
    {{32, 0, 32, 58, 4}, {32, 12, 14, 18, 2}, {32, 12, 50, 18, 2}, {32, 21, 18, 27, 2}, {32, 21, 46, 27, 2}, {32, 30, 22, 36, 2}, {32, 30, 42, 36, 2},
     {32, 39, 26, 44, 2}, {32, 39, 38, 44, 2}, {0, 0, 0, 0, 0}},
    {{32, 0, 32, 60, 4}, {32, 10, 23, 28, 2}, {32, 13, 41, 31, 2}, {32, 22, 23, 40, 2}, {32, 25, 41, 43, 2}, {32, 34, 25, 50, 2}, {32, 37, 39, 53, 2},
     {0, 0, 0, 0, 0}, {0, 0, 0, 0, 0}, {0, 0, 0, 0, 0}},
    {{32, 0, 30, 20, 5}, {30, 18, 11, 44, 3}, {31, 18, 51, 44, 3}, {21, 31, 25, 48, 2}, {41, 31, 37, 48, 2}, {14, 40, 5, 47, 2}, {48, 40, 59, 47, 2},
     {30, 20, 31, 48, 2}, {0, 0, 0, 0, 0}, {0, 0, 0, 0, 0}}};

// Flecks of light in a cluster, in eighths of its radius.
static const int8_t CYD_CANOPY_LEAF[5][2] = {{-5, -5}, {0, -6}, {-6, 0}, {-1, -1}, {3, -3}};
static const int8_t CYD_CANOPY_TUFT[3][2] = {{-4, 2}, {4, 1}, {0, -4}};

struct CydCanopyCell {
  CydRect cell;
  bool side;              // the tree on the left and the numbers on its right; else the numbers under it
  int16_t size, cx;       // the tree's square, and its middle
  int16_t ground;         // the horizon's first row
  uint8_t numKind;        // 0 M, 1 L, 2 figure (numH px high)
  int16_t numX, numY, numW, numH;
  int16_t nameY;
  bool nameBig;
  int16_t lineX, lineY, lineW, lines;
};

// Three trees read best as one row of three (landscape) or three full-width terraces (portrait); else cydFaceGrid.
static inline CydFaceGrid cydCanopyGrid(const CydRect& box, int n) {
  CydFaceGrid g = cydFaceGrid(box, n, CYD_CANOPY_GAP);
  if (n != 3) return g;
  const bool land = box.w > box.h;
  g.cols = land ? 3 : 1;
  g.rows = land ? 1 : 3;
  g.cellW = (int16_t)((box.w - (g.cols - 1) * g.gap) / g.cols);
  g.cellH = (int16_t)((box.h - (g.rows - 1) * g.gap) / g.rows);
  return g;
}

static inline CydCanopyCell cydCanopyCell(const CydRect& box, int n, int i) {
  CydCanopyCell o;
  o.cell = cydFaceCell(box, cydCanopyGrid(box, n), i);
  const int x = o.cell.x, y = o.cell.y, w = o.cell.w, h = o.cell.h;
  o.side = w * 4 >= h * 5;
  o.nameBig = o.side ? h >= 110 : w >= 150;
  const int nameH = o.nameBig ? 17 : 11;
  if (o.side) {
    const int ground = h - nameH - 8;
    o.size = (int16_t)cydKitMin(ground - 1, w - 70);  // beside it, `5H 3:44AM` fits whole
    o.cx = (int16_t)(x + 1 + o.size / 2);
    o.ground = (int16_t)(y + ground);
    o.nameY = (int16_t)(o.ground + 6);
    o.numX = (int16_t)(x + o.size + 3);
    o.numW = (int16_t)(x + w - 2 - o.numX);
    o.numKind = ground >= 90 && o.numW >= 100 ? 2 : 1;
    o.numH = o.numKind == 2 ? 46 : 27;
    o.lines = (int16_t)cydKitMin(4, (ground - o.numH - 3) / CYD_CANOPY_PITCH);
    o.numY = (int16_t)(y + cydKitMax(0, (ground - o.numH - 3 - o.lines * CYD_CANOPY_PITCH) / 2));
    o.lineX = o.numX;
    o.lineW = o.numW;
    o.lineY = (int16_t)(o.numY + o.numH + 3);
    return o;
  }
  o.numKind = h < 110 ? 0 : w >= 150 ? 2 : 1;
  o.numH = o.numKind == 0 ? 17 : o.numKind == 1 ? 27 : 46;
  const int base = 6 + nameH + 5 + o.numH + (h >= 110 ? 5 : 2);
  const int tall = h >= 110 ? 1 : 0;  // a short cell prints the reset beside the number instead
  o.size = (int16_t)cydKitMin(w - 2, h - base - 1 - tall * CYD_CANOPY_PITCH);
  o.lines = (int16_t)(tall ? cydKitMin(4, (h - o.size - 1 - base) / CYD_CANOPY_PITCH) : 0);
  o.cx = (int16_t)(x + w / 2);
  o.ground = (int16_t)(y + h - base - o.lines * CYD_CANOPY_PITCH);
  o.nameY = (int16_t)(o.ground + 6);
  o.numX = (int16_t)(x + 3);
  o.numW = (int16_t)(w - 6);
  o.numY = (int16_t)(o.nameY + nameH + 5);
  o.lineX = o.numX;
  o.lineW = o.numW;
  o.lineY = (int16_t)(o.numY + o.numH + 5);
  return o;
}

// A limb: a run of rectangles along the longer axis, equal neighbours merged.
template <typename D>
static void cydCanopyLimb(D& dev, int x0, int y0, int x1, int y1, int w, uint16_t ink) {
  const int dx = x1 - x0, up = y0 - y1, run = dx < 0 ? -dx : dx;  // y1 is above y0
  if (up >= run) {
    int from = 0, at = x0;
    for (int k = 1; k <= up + 1; k++) {
      const int px = k <= up && up > 0 ? x0 + dx * k / up : at + 1;
      if (px == at) continue;
      dev.fillRect(at - w / 2, y0 - k + 1, w, k - from, ink);
      from = k;
      at = px;
    }
    return;
  }
  const int step = dx < 0 ? -1 : 1;
  int from = 0, at = y0;
  for (int k = 1; k <= run + 1; k++) {
    const int py = k <= run ? y0 - up * k / run : at + 1;
    if (py == at) continue;
    dev.fillRect(step > 0 ? x0 + from : x0 - k + 1, at - w / 2, k - from, w, ink);
    from = k;
    at = py;
  }
}

static inline int cydCanopySpecies(const char* name) {
  uint32_t h = 0;
  for (; *name; name++) h = h * 7 + (uint8_t)*name;
  return (int)(h >> 8 & 3);
}

// The tree standing on row `ground`, `fallen` of its clusters gone.
template <typename D>
static void cydCanopyTree(D& dev, const CydCanopyCell& c, int species, int fallen, uint16_t bark, uint16_t leaf, uint16_t bg) {
  const int s = c.size, left = c.cx - s / 2, foot = c.ground - 1;
  if (!cydKitSees(dev, left, c.ground - s, s + 1, s, 0)) return;
  for (int i = 0; i < CYD_CANOPY_LIMBS; i++) {
    const uint8_t* l = CYD_CANOPY_LIMB[species][i];
    if (!l[4]) break;
    cydCanopyLimb(dev, left + l[0] * s / 64, foot - l[1] * s / 64, left + l[2] * s / 64, foot - l[3] * s / 64,
                  cydKitMax(1, l[4] * s / 64), bark);
  }
  // Shade low and to the right, then the body, make one lit mass of the crown; flecks of light break it into leaves.
  // On a light background the tones run the other way, so the lit side is still the lighter one.
  const uint16_t mid = dev.alphaBlend(176, leaf, bg), far = dev.alphaBlend(112, leaf, bg);
  const bool day = (bg >> 5 & 63) >= 32;
  const uint16_t shade = day ? leaf : far, light = day ? far : leaf;
  for (int pass = 0; pass < 2; pass++) {
    for (int i = fallen; i < CYD_CANOPY_PUFFS; i++) {
      const uint8_t* p = CYD_CANOPY_PUFF[species][i];
      const int r = cydKitMax(2, p[2] * s / 64), px = left + p[0] * s / 64, py = foot - p[1] * s / 64, d = cydKitMax(1, r / 4);
      const uint16_t tone = pass ? mid : shade;
      const int ox = pass ? px - d / 2 : px + d / 2, oy = pass ? py - d / 2 : py + d / 2, rr = pass ? r - d : r;
      if (s < 64) cydKitDisc(dev, ox, oy, rr, tone);
      else  // near enough to see: a tuft of three, not a ball
        for (int k = 0; k < 3; k++)
          cydKitDisc(dev, ox + CYD_CANOPY_TUFT[k][0] * r / 8, oy + CYD_CANOPY_TUFT[k][1] * r / 8, rr * 5 / 8, tone);
    }
  }
  const int leafW = cydKitMax(2, s / 28), leafH = cydKitMax(1, s / 45);
  for (int i = fallen; i < CYD_CANOPY_PUFFS; i++) {
    const uint8_t* p = CYD_CANOPY_PUFF[species][i];
    const int r = cydKitMax(2, p[2] * s / 64), px = left + p[0] * s / 64, py = foot - p[1] * s / 64;
    for (int k = i & 1; k < 5; k++)
      dev.fillRect(px + CYD_CANOPY_LEAF[k][0] * r / 8, py + CYD_CANOPY_LEAF[k][1] * r / 8, leafW, leafH, light);
  }
  // The litter: spread by a fixed stride, so a fleck never moves once it has landed.
  const int fleck = cydKitMin(3, cydKitMax(2, s / 26)), each = 1 + s / 70;
  for (int i = 0; i < fallen * each; i++)
    dev.fillRect(left + 2 + (i * 37 + species * 11) % 61 * (s - fleck - 2) / 61, c.ground - fleck + (i & 1), fleck, fleck, mid);
}

template <typename D>
static void cydCanopySeedling(D& dev, const CydCanopyCell& c, uint16_t ink) {
  const int u = cydKitMax(3, c.size / 12);
  dev.fillRect(c.cx, c.ground - 3 * u, cydKitMax(1, u / 2), 3 * u, ink);
  cydKitDisc(dev, c.cx - u, c.ground - 3 * u, u - 1, ink);
  cydKitDisc(dev, c.cx + u + 1, c.ground - 3 * u - u / 2, u - 1, ink);
}

// The horizon and the terrace under it. sun -1: no clock on it.
template <typename D>
static void cydCanopyGround(D& dev, const CydRect& cell, int ground, int sun, const CydFaceInk& ink, bool muted) {
  dev.fillRect(cell.x, ground + 2, cell.w, cell.y + cell.h - ground - 2, ink.panel);
  dev.fillRect(cell.x, ground, cell.w, 2, ink.line);
  if (sun < 0) return;
  const int r = cell.h >= 110 ? 3 : 2, x = cell.x + r + 1 + (cell.w - 2 * r - 3) * sun / CYD_SUN_STEPS;
  dev.fillRect(x, ground, cell.x + cell.w - x, 2, ink.dim);
  cydKitDisc(dev, x, ground + 1, r + 1, ink.bg);
  cydKitDisc(dev, x, ground + 1, r, muted ? ink.dim : ink.accent);
}

// The number with its sign and level mark, left-aligned at c.numX. Returns the first free column.
template <typename D>
static int cydCanopyNumber(D& dev, const CydCanopyCell& c, int pct, uint8_t lv, uint16_t num, uint16_t mark) {
  char d[8];
  snprintf(d, sizeof(d), "%d", cydKitPct(pct));
  const int sign = cydKitWidth(CYD_FONT_S, "%");
  int x = c.numX, kind = c.numKind;
  if (kind == 1 && cydKitWidth(CYD_FONT_L, d) + 2 + sign > c.numW) kind = 0;
  if (kind == 2) {
    const int n = (int)strlen(d), w = cydKitMin(28, (c.numW - sign - 3 - 3 * n) / n);
    for (const char* p = d; *p; p++) {
      const int gw = *p == '1' ? w * 3 / 4 : w;
      cydKitFigure(dev, CYD_FONT_XN, *p, x, c.numY, gw, c.numH, num);
      x += gw + 3;
    }
  } else {
    const CydGlyphFont& f = kind ? CYD_FONT_L : CYD_FONT_M;
    cydKitText(dev, f, d, x, c.numY + (c.numH - f.cap) / 2, num);
    x += cydKitWidth(f, d) + 2;
  }
  if (kind == 0) {
    const int y = c.numY + (c.numH - 17) / 2;
    cydKitText(dev, CYD_FONT_S, "%", x, y + 6, num);
    x += sign + 2;
    if (lv) {
      cydKitLevelMark(dev, lv, x, y + 7, 9, mark);
      x += 11;
    }
    return x;
  }
  cydKitText(dev, CYD_FONT_S, "%", x, c.numY, num);
  cydKitLevelMark(dev, lv, x, c.numY + c.numH - 11, 11, mark);
  return x + sign + 2;
}

template <typename D>
static void cydCanopyFeed(D& dev, const CydCanopyCell& c, const CydFaceFeed& f, const CydFaceInk& ink) {
  if (!cydKitSees(dev, c.cell.x, c.cell.y, c.cell.w, c.cell.h, 0)) return;
  const CydFaceWin* w = cydKitLead(f);
  const bool muted = cydFaceMuted(f, ink);
  const uint16_t quiet = ink.dim, text = cydFaceTextInk(ink), code = muted ? ink.dim : ink.accent;
  cydCanopyGround(dev, c.cell, c.ground, w && !cydKitIsBal(w) ? cydFaceSunStep(w->k, w->resetMin) : -1, ink, muted);

  if (!f.nW) cydCanopySeedling(dev, c, quiet);
  else
    cydCanopyTree(dev, c, cydCanopySpecies(f.name), w ? cydFaceClampPct(w->pct) / 5 : 0, muted ? ink.line : ink.dim,
                  w ? cydFaceLevelInk(ink, w->lv, muted) : quiet, ink.bg);

  char s[32], t[24];
  const CydGlyphFont& nf = c.nameBig ? CYD_FONT_M : CYD_FONT_S;
  const int nameW = c.cell.w - 2;
  const bool big = c.nameBig && cydKitWidth(nf, f.name) <= nameW;
  const CydGlyphFont& name = big ? nf : CYD_FONT_S;
  cydKitFit(name, f.name, nameW, s, sizeof(s));
  cydKitText(dev, name, s, c.cell.x + 2, c.nameY + (nf.cap - name.cap) / 2, text);

  int end = c.numX;
  if (w) end = cydCanopyNumber(dev, c, w->pct, muted ? 0 : w->lv, muted ? quiet : w->lv ? cydFaceLevelInk(ink, w->lv, false) : text,
                               cydFaceLevelInk(ink, w->lv, muted));
  else cydKitText(dev, CYD_FONT_M, f.nW ? "IDLE" : "--", c.numX, c.numY + (c.numH - 17) / 2, quiet);

  // A short cell under its tree has no lines: the state or the reset goes on the number's row, if it fits whole.
  const char* state = cydStateWord(f.state);
  cydKitNext(f, w, t, sizeof(t));
  const bool runs = w && *cydFaceEta(f);
  if (!c.lines) {
    const int room = c.numX + c.numW - end - 2;
    if (runs) {
      // Beside the number, else beside the name, else only how long is left, else just the word.
      auto width = [](const char* q) { return cydKitWidth(CYD_FONT_S, q); };
      const int over = nameW - cydKitWidth(name, s) - 8;
      const uint16_t etaInk = cydFaceEtaInk(ink, f);
      char eta[24];
      int right = c.numX + c.numW, y = c.numY + (c.numH - 17) / 2 + 6;
      cydEtaFit(eta, sizeof(eta), f.eta, room, width);
      if (!*eta) {
        cydEtaFit(eta, sizeof(eta), f.eta, over, width);
        if (*eta) right = c.cell.x + c.cell.w - 1, y = c.nameY + nf.cap - 11;
      }
      if (!*eta) {
        cydKitOut(f, t, sizeof(t));
        if (*t) snprintf(eta, sizeof(eta), "OUT %.8s", t);
        if (!*eta || width(eta) > room) snprintf(eta, sizeof(eta), "OUT");
        if (width(eta) > room) return;
      }
      cydKitText(dev, CYD_FONT_S, eta, right - width(eta), y, etaInk);
      return;
    }
    const char* note = *state ? state : t;
    if (*note == '$') cydKitFit(CYD_FONT_S, t, room, s, sizeof(s)), note = s;
    const int nw = cydKitWidth(CYD_FONT_S, note);
    if (*note && nw <= room) cydKitText(dev, CYD_FONT_S, note, c.numX + c.numW - nw, c.numY + (c.numH - 17) / 2 + 6, quiet);
    return;
  }
  int row = 0;
  auto line = [&](const char* a, uint16_t ai, const char* b, uint16_t bi) {
    if (row >= c.lines) return;
    const int y = c.lineY + CYD_CANOPY_PITCH * row, aw = *a ? cydKitWidth(CYD_FONT_S, a) + 5 : 0;
    char cut[32];
    cydKitText(dev, CYD_FONT_S, a, c.lineX, y, ai);
    cydKitFit(CYD_FONT_S, b, c.lineW - aw, cut, sizeof(cut));
    cydKitText(dev, CYD_FONT_S, cut, c.lineX + aw, y, bi);
    row++;
  };
  if (*state) line("", quiet, state, quiet);
  // The run-out takes its own line, or the reset's where there is none to spare. The lead's code goes in front of it if
  // it fits; another window's code always stays.
  char eta[24] = "";
  const bool swap = runs && c.lines <= f.nW;
  const char* own = swap && !strncmp(f.eta, "OUT ", 4) ? w->k : "";
  if (runs) {
    auto width = [](const char* q) { return cydKitWidth(CYD_FONT_S, q); };
    cydEtaShort(eta, sizeof(eta), f.eta);
    if (*own && width(own) + 5 + width(eta) > c.lineW) own = "";
    if (!*own) cydEtaFit(eta, sizeof(eta), f.eta, c.lineW, width);
  }
  if (runs) line(own, code, eta, cydFaceEtaInk(ink, f));
  if (w && !swap) line(w->k, code, t, quiet);
  for (int k = 0; k < f.nW && k < 3; k++) {
    const CydFaceWin& o = f.w[k];
    if (&o == w) continue;
    if (o.idle) snprintf(s, sizeof(s), "IDLE");
    else snprintf(s, sizeof(s), "%d%%", cydKitPct(o.pct));
    line(o.k, code, s, o.idle || muted ? quiet : o.lv ? cydFaceLevelInk(ink, o.lv, false) : text);
  }
}

template <typename D>
void cydFaceCanopy(D& dev, const CydRect& box, const CydFaceFeed* f, int n, const CydFaceInk& ink) {
  if (n <= 0 || !f) return;
  if (n > 8) n = 8;
  const CydFaceGrid g = cydCanopyGrid(box, n);
  for (int i = 0; i < g.cols * g.rows; i++) {
    const CydCanopyCell c = cydCanopyCell(box, n, i);
    if (i < n) cydCanopyFeed(dev, c, f[i], ink);
    else cydCanopyGround(dev, c.cell, c.ground, -1, ink, false);  // the row's horizon runs on
  }
}
