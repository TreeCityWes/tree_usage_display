// Drawer Meters on the CYD: a rack of VU-meter cans (src/components/faces/drawer-meters.tsx, re-thought for the
// 240x320 panel). Each feed is a `panel` can with a `line` edge: its name and a peak lamp on top, then a printed
// card (the `text` role, inked in `bg`, so it reads on dark and light colorways alike) with a scale arc, warn and
// crit bands, ticks, the lead window's needle (f.dial), a thin needle for the next window, and a digit window
// (`bg`) with the lead percent. Captions under the card carry the other windows, the reset, dollars and the ETA
// when the can has room. Included by cyd_face.h after the shared types.
//
// dmCardLayout() is the pure geometry (no device); src/lib/cyd-faces/drawer-meters-layout.ts mirrors it integer
// for integer, and firmware/tests/golden/face_drawer_meters.txt pins both (cyd_face_drawer_meters_test.cpp).
#pragma once
#include <math.h>
#include "segments.h"

// Scale: TFT angles (clockwise from 6 o'clock). 0 % sits upper-left, 100 % upper-right, 50 % straight up.
#define DM_A0 125
#define DM_A1 235
#define DM_SWEEP 110
#define DM_PARK_DEG 121  // an empty needle rests just left of the 0 tick
#define DM_GAP 4         // between cans
#define DM_PAD 3         // can edge to card
#define DM_CAP_H 16      // caption pitch (FONT2 line)
#define DM_CAP_MAX 4
#define DM_R_MAX 96
#define DM_R_MIN 20
#define DM_LABEL_R 25    // lead code beside or inside the readout
#define DM_SCALE_R 70    // scale endpoints below the sweep
#define DM_FINE_R 50     // 11 ticks, thicker needle and hub from this radius
#define DM_ITEM_GAP 8
#define DM_ITEMS 8

#define DM_WIN_F2 1
#define DM_WIN_F4 2
#define DM_WIN_SEG 3

struct DmCard {
  CydRect cell, plate, lamp, win;
  int16_t nameX, nameY, nameW;
  uint8_t big;  // FONT4 name row, 12 px lamp, corner screws
  uint8_t side;  // digit window right of the dial (else under the pivot)
  uint8_t winKind, segH;
  int16_t cx, cy, r;
  uint8_t lines;
  int16_t capX, capY, capW;
  uint8_t label;  // the lead window's code at the readout
};

static inline CydRect dmRect(int x, int y, int w, int h) {
  return CydRect{(int16_t)x, (int16_t)y, (int16_t)w, (int16_t)h};
}
static inline int dmMin(int a, int b) { return a < b ? a : b; }
static inline int dmMax(int a, int b) { return a > b ? a : b; }

// The digit window for a kind: FONT2 / FONT4 hold `WAITING` in FONT2; a seven-segment window holds 999+.
static inline void dmWinSize(int kind, int segH, int* w, int* h) {
  if (kind == DM_WIN_SEG) {
    const SegDigitSize* s = segDigitSize(segH);
    *w = 3 * s->cell + 2 * s->gap + s->pctGap + s->pctW + 8;
    *h = segH + 6;
  } else {
    *w = 52;
    *h = kind == DM_WIN_F4 ? 28 : 18;
  }
}

// Fit the dial and its window into a card. side: window to the right of the dial, else under the pivot.
// Returns the radius, or -1 when the arrangement does not fit. The dial spans cx +- 0.82 r (the 125..235 sweep)
// and cy - r .. cy + 3 (the hub).
static inline int dmFitDial(const CydRect& p, bool side, DmCard* c) {
  int kind, segH = 0, ww, wh;
  if (!side) {
    if (p.h >= 160 && p.w >= 120) kind = DM_WIN_SEG, segH = 40;
    else if (p.h >= 110 && p.w >= 100) kind = DM_WIN_SEG, segH = 24;
    else if (p.h >= 90) kind = DM_WIN_F4;
    else kind = DM_WIN_F2;
    dmWinSize(kind, segH, &ww, &wh);
    if (kind != DM_WIN_SEG) ww = 68;  // space for a code and a percent on the same line
    if (ww > p.w - 6) ww = p.w - 6;
    const int rH = p.h - 12 - wh;
    const int rW = (p.w / 2 - 3) * 100 / 82;
    const int r = dmMin(dmMin(rH, rW), DM_R_MAX);
    if (r < 1 || ww < 1) return -1;
    const int total = r + 6 + wh;
    const int top = p.y + (p.h - total) / 2;
    c->cx = (int16_t)(p.x + p.w / 2);
    c->cy = (int16_t)(top + r);
    c->r = (int16_t)r;
    c->win = dmRect(c->cx - ww / 2, c->cy + 6, ww, wh);
  } else {
    if (p.h >= 60 && p.w >= 220) kind = DM_WIN_SEG, segH = 40;
    else if (p.h >= 40 && p.w >= 160) kind = DM_WIN_SEG, segH = 24;
    else if (p.h >= 34) kind = DM_WIN_F4;
    else kind = DM_WIN_F2;
    dmWinSize(kind, segH, &ww, &wh);
    const int aw = p.w - ww - 7;
    if (aw < 40 || wh > p.h - 4) return -1;
    const int rW = (aw / 2 - 2) * 100 / 82;
    const int rH = p.h - 9;
    const int r = dmMin(dmMin(rW, rH), DM_R_MAX);
    if (r < 1) return -1;
    const int top = p.y + (p.h - (r + 3)) / 2;
    c->cx = (int16_t)(p.x + 2 + aw / 2);
    c->cy = (int16_t)(top + r);
    c->r = (int16_t)r;
    c->win = dmRect(p.x + p.w - 3 - ww, p.y + (p.h - wh) / 2, ww, wh);
  }
  c->side = side ? 1 : 0;
  c->winKind = (uint8_t)kind;
  c->segH = (uint8_t)segH;
  return c->r;
}

// The better of the two arrangements for a card (ties: under).
static inline int dmFitBest(const CydRect& p, DmCard* c) {
  DmCard u = *c, s = *c;
  const int ru = dmFitDial(p, false, &u);
  const int rs = dmFitDial(p, true, &s);
  if (ru < 0 && rs < 0) {
    // Nothing fits (a sliver): a 1 px dial, no window.
    c->cx = (int16_t)(p.x + p.w / 2), c->cy = (int16_t)(p.y + p.h / 2), c->r = 1;
    c->win = dmRect(c->cx, c->cy, 0, 0);
    c->side = 0, c->winKind = DM_WIN_F2, c->segH = 0;
    return -1;
  }
  *c = rs > ru ? s : u;
  return c->r;
}

// One can's geometry. wantLines: caption lines the feed could fill at this width (dmPack). A caption line is
// kept only while the dial keeps at least 70 % of the radius it has with no captions (and DM_R_MIN).
// keep: a feed on the page runs out, so a card that gave up every caption gives the dial's height for one after all.
static inline DmCard dmCardLayout(const CydRect& cell, int wantLines, bool keep = false) {
  DmCard c;
  memset(&c, 0, sizeof(c));
  c.cell = cell;
  c.big = cell.w >= 150 && cell.h >= 120;
  const int hdrH = c.big ? 30 : 18;
  const int lampS = c.big ? 12 : 8;
  const int edge = c.big ? 8 : 4;
  c.lamp = dmRect(cell.x + cell.w - edge - lampS, cell.y + (hdrH - lampS) / 2, lampS, lampS);
  c.nameX = (int16_t)(cell.x + edge);
  c.nameY = (int16_t)(cell.y + (c.big ? 3 : 2));
  c.nameW = (int16_t)dmMax(0, c.lamp.x - 4 - c.nameX);
  const int x0 = cell.x + DM_PAD, w0 = cell.w - 2 * DM_PAD;
  const int base = cell.h - hdrH - DM_PAD;
  c.capX = (int16_t)(x0 + 1);
  c.capW = (int16_t)(w0 - 2);
  CydRect plate = dmRect(x0, cell.y + hdrH, w0, base);
  const int r0 = dmFitBest(plate, &c);
  c.plate = plate;
  c.lines = 0;
  const int want = dmMin(wantLines, DM_CAP_MAX);
  for (int lines = want; lines >= 1; lines--) {
    const int need = lines == 1 && keep ? DM_R_MIN : dmMax(DM_R_MIN, r0 * 70 / 100);
    const int ph = base - lines * DM_CAP_H - 1;
    if (ph < 22) continue;
    DmCard t = c;
    const CydRect p = dmRect(x0, cell.y + hdrH, w0, ph);
    if (dmFitBest(p, &t) >= need) {
      c = t;
      c.plate = p;
      c.lines = (uint8_t)lines;
      break;
    }
  }
  c.capY = (int16_t)(c.plate.y + c.plate.h + 1);
  c.label = c.r >= DM_LABEL_R;
  return c;
}

// ---- Captions -----------------------------------------------------------------------
#define DM_IT_LEAD 0    // the lead code, when the readout has no room for it
#define DM_IT_STATE 1   // STALE / TRACKED
#define DM_IT_WIN 2     // another window: code (accent) and percent or `idle`
#define DM_IT_RESET 3   // the lead window's reset
#define DM_IT_DOLLAR 4  // the lead window's dollar text, else the feed's
#define DM_IT_ETA 5

struct DmCap {
  uint8_t kind, win, line;
  int16_t x;
};

static inline bool dmLeadReset(const CydFaceFeed& f) {
  if (f.dial < 0 || f.dial >= f.nW) return false;
  const CydFaceWin& w = f.w[f.dial];
  return !w.idle && w.resetMin >= 0 && strcmp(w.k, "BAL") != 0;
}
static inline const char* dmDollar(const CydFaceFeed& f) {
  if (f.dial >= 0 && f.dial < f.nW && f.w[f.dial].disp && f.w[f.dial].disp[0]) return f.w[f.dial].disp;
  return f.pd ? f.pd : "";
}
static inline void dmWinValue(const CydFaceWin& w, char* out, size_t n) {
  if (w.idle) snprintf(out, n, "idle");
  else cydPctText(out, n, w.pct);
}

// A single-segment item's text, fitted to maxW (the reset takes its longest form that fits).
template <typename M>
void dmItemText(const CydFaceFeed& f, const DmCap& it, int maxW, M m2, char* out, size_t n) {
  char raw[32];
  raw[0] = 0;
  if (it.kind == DM_IT_LEAD) snprintf(raw, sizeof(raw), "%s", f.w[it.win].k);
  else if (it.kind == DM_IT_STATE) snprintf(raw, sizeof(raw), "%s", cydStateWord(f.state));
  else if (it.kind == DM_IT_DOLLAR) snprintf(raw, sizeof(raw), "%s", dmDollar(f));
  else if (it.kind == DM_IT_ETA) {  // win: without its word, to leave room for the other window
    if (it.win) cydEtaShort(raw, sizeof(raw), f.eta);
    else cydEtaFit(raw, sizeof(raw), f.eta, maxW, m2);
  }
  else if (it.kind == DM_IT_RESET) {
    char d[16];
    cydDurFull(d, sizeof(d), f.w[f.dial].resetMin);
    snprintf(raw, sizeof(raw), "RESET %s", d);
    if (m2(raw) > maxW) snprintf(raw, sizeof(raw), "%s", d);
    if (m2(raw) > maxW) cydDurShort(raw, sizeof(raw), f.w[f.dial].resetMin);
  }
  cydFitText(raw, maxW, m2, out, n);
}
// A window item's width: code, 4 px, value.
template <typename M>
int dmWinItemW(const CydFaceWin& w, M m2) {
  char v[8];
  dmWinValue(w, v, sizeof(v));
  return m2(w.k) + 4 + m2(v);
}

// Lay the caption items onto at most maxLines lines of capW px, in order; an item that misses the line starts
// the next one, and what misses the last line is dropped. lead: list the lead code first. Returns the count and
// sets *used to the lines filled.
template <typename M>
int dmPack(const CydFaceFeed& f, int capW, int maxLines, bool lead, M m2, DmCap* out, int* used) {
  DmCap cand[DM_ITEMS];
  int nc = 0;
  const bool hasDial = f.dial >= 0 && f.dial < f.nW;
  if (lead && hasDial) cand[nc++] = DmCap{DM_IT_LEAD, (uint8_t)f.dial, 0, 0};
  if (f.state == CYD_STATE_STALE || f.state == CYD_STATE_TRACKED) cand[nc++] = DmCap{DM_IT_STATE, 0, 0, 0};
  // The run-out comes first and takes the reset's place.
  const bool runs = hasDial && *cydFaceEta(f);
  if (runs) {
    // On one line the lead code goes before the run-out loses a letter: `OUT` reads the same on every can.
    if (maxLines == 1 && nc && m2(f.w[f.dial].k) + DM_ITEM_GAP + m2(f.eta) > capW) nc = 0;
    cand[nc++] = DmCap{DM_IT_ETA, 0, 0, 0};
  }
  for (int k = 0; k < f.nW && k < 3; k++)
    if (k != f.dial) cand[nc++] = DmCap{DM_IT_WIN, (uint8_t)k, 0, 0};
  if (!runs && dmLeadReset(f)) cand[nc++] = DmCap{DM_IT_RESET, 0, 0, 0};
  if (dmDollar(f)[0]) cand[nc++] = DmCap{DM_IT_DOLLAR, 0, 0, 0};
  int n = 0, line = 0, x = 0;
  *used = 0;
  char buf[32];
  for (int i = 0; i < nc; i++) {
    int w;
    if (cand[i].kind == DM_IT_WIN) w = dmWinItemW(f.w[cand[i].win], m2);
    else {
      dmItemText(f, cand[i], capW, m2, buf, sizeof(buf));
      if (!buf[0]) continue;
      w = m2(buf);
    }
    int px = x ? x + DM_ITEM_GAP : 0;
    if (x && px + w > capW) line++, px = 0;
    if (line >= maxLines) break;
    if (w > capW) continue;  // a window item wider than the line (never at these sizes)
    out[n] = cand[i];
    out[n].line = (uint8_t)line;
    out[n].x = (int16_t)px;
    n++;
    x = px + w;
    *used = line + 1;
  }
  return n;
}

// ---- Drawing ------------------------------------------------------------------------
static inline float dmDeg(int pct) { return DM_A0 + DM_SWEEP * (float)cydFaceClampPct(pct) / 100.0f; }
static inline int dmDegI(int pct) { return DM_A0 + (DM_SWEEP * cydFaceClampPct(pct) + 50) / 100; }

template <typename D>
void dmNeedle(D& dev, const DmCard& c, float deg, float reach, float wd, uint16_t col, uint16_t outline, bool ring,
              uint16_t plateCol) {
  const float t = deg * 3.14159265f / 180.0f;
  const float bx = c.cx - sinf(t) * reach, by = c.cy + cosf(t) * reach;
  if (ring) dev.drawWideLine((float)c.cx, (float)c.cy, bx, by, wd + 2.0f, outline, plateCol);
  dev.drawWideLine((float)c.cx, (float)c.cy, bx, by, wd, col, plateCol);
}

template <typename D>
void dmTick(D& dev, const DmCard& c, int pct, int len, float wd, uint16_t col, uint16_t plateCol) {
  const float t = dmDeg(pct) * 3.14159265f / 180.0f;
  const float s = sinf(t), k = cosf(t);
  const float r0 = (float)c.r - 1.0f, r1 = r0 - (float)len;
  dev.drawWideLine(c.cx - s * r0, c.cy + k * r0, c.cx - s * r1, c.cy + k * r1, wd, col, plateCol);
}

// The name as drawn: FONT4 on a big can when it fits whole, else FONT2 (cut with `.`). m(s, font) measures.
// *y: the text's top.
template <typename M>
uint8_t dmNameText(const DmCard& c, const char* name, M m, char* out, size_t n, int* y) {
  const char* nm = name ? name : "";
  uint8_t font = 2;
  *y = c.nameY;
  if (c.big && m(nm, 4) <= c.nameW) font = 4;
  else if (c.big) *y = c.cell.y + 7;
  const uint8_t ft = font;
  cydFitText(nm, c.nameW, [&m, ft](const char* t) { return m(t, ft); }, out, n);
  return font;
}

// Keep all type outside the needle sweep. Use a separate label when the plate has space.
static inline bool dmSeparateLabel(const DmCard& c) {
  return c.side ? c.win.y - c.plate.y >= 16 : c.win.x - c.plate.x >= 30;
}

// Whether the digit window names its limit (`5H 89`), so no caption has to.
template <typename M>
bool dmTagged(const DmCard& c, const CydFaceFeed& f, M m) {
  if (c.win.w <= 0 || c.winKind == DM_WIN_SEG || f.dial < 0 || f.dial >= f.nW || f.login || f.state == CYD_STATE_STALE) return false;
  if (c.label && dmSeparateLabel(c)) return false;
  const int p = f.w[f.dial].pct;
  char tagged[12];
  snprintf(tagged, sizeof(tagged), p > 999 ? "%.3s 999+" : "%.3s %d", f.w[f.dial].k, p < 0 ? 0 : p > 999 ? 999 : p);
  return m(tagged, 2) <= c.win.w - 2;
}

// The digit window's text and font: the lead percent (999+ above 999), or the empty dial's word
// (WAITING / idle). FONT4 when it fits the window, else FONT2. Returns 0 when the window draws seven segments.
template <typename M>
uint8_t dmWinText(const DmCard& c, const CydFaceFeed& f, M m, char* out, size_t n) {
  out[0] = 0;
  if (c.win.w <= 0) return 2;
  const bool hasDial = f.dial >= 0 && f.dial < f.nW;
  char s[12];
  if (f.login || f.state == CYD_STATE_STALE) {
    snprintf(s, sizeof(s), "%s", f.login ? "SIGN IN" : "STALE");
  } else if (hasDial) {
    if (c.winKind == DM_WIN_SEG) return 0;
    const int p = f.w[f.dial].pct;
    if (p > 999) snprintf(s, sizeof(s), "999+");
    else snprintf(s, sizeof(s), "%d", p < 0 ? 0 : p);
    if (dmTagged(c, f, m)) {
      char tagged[12];
      snprintf(tagged, sizeof(tagged), "%.3s %.4s", f.w[f.dial].k, s);
      strcpy(s, tagged);
    }
    if (p <= 999 && m(s, 2) + m("%", 2) <= c.win.w - 2) strcat(s, "%");
  } else {
    snprintf(s, sizeof(s), "%s", f.state == CYD_STATE_WAITING ? "WAITING" : "idle");
  }
  const uint8_t font = c.winKind != DM_WIN_F2 && m(s, 4) <= c.win.w - 4 ? 4 : 2;
  cydFitText(s, c.win.w - 2, [&m, font](const char* t) { return m(t, font); }, out, n);
  return font;
}

// The lead percent in the digit window: seven segments in a seg window (999+ as 999 and a plus), else the text
// from dmWinText, in the level colour (`dim` when muted or empty).
template <typename D>
void dmWindow(D& dev, const DmCard& c, const CydFaceFeed& f, const CydFaceInk& ink, bool muted) {
  if (c.win.w <= 0) return;
  dev.fillRect(c.win.x, c.win.y, c.win.w, c.win.h, ink.bg);
  const bool hasDial = f.dial >= 0 && f.dial < f.nW;
  uint16_t col = ink.dim;
  if (f.login && ink.linkUp) col = ink.warn;
  if (hasDial && !f.login && f.state != CYD_STATE_STALE) {
    const CydFaceWin& w = f.w[f.dial];
    col = cydFaceLevelInk(ink, w.lv, muted);
    if (c.winKind == DM_WIN_SEG) {
      const SegDigitSize* z = segDigitSize(c.segH);
      SegDigitLayout L;
      segDigitLayout(z, w.pct, false, 0, &L);
      const bool plus = L.suffix == SEG_SUFFIX_PLUS;
      const int gw = L.cells * z->cell + (L.cells - 1) * z->gap + (plus ? z->pctGap + z->pctW : 0);
      const int gx = c.win.x + (c.win.w - gw) / 2, gy = c.win.y + 3;
      for (int i = 0; i < L.cells; i++)
        for (int b = 0; b < 7; b++) {
          const SegRect& q = z->seg[b];
          dev.fillRect(gx + L.cellX[i] + q.x, gy + q.y, q.w, q.h, (L.mask[i] >> b) & 1 ? col : ink.unlit);
        }
      if (plus)
        for (int b = 0; b < 2; b++) {
          const SegRect& q = z->plus[b];
          dev.fillRect(gx + L.suffixX + q.x, gy + L.suffixY + q.y, q.w, q.h, col);
        }
      return;
    }
  }
  char fit[12];
  const uint8_t font =
      dmWinText(c, f, [&dev](const char* t, int ft) { return (int)dev.textWidth(t, (uint8_t)ft); }, fit, sizeof(fit));
  if (!fit[0] || font == 0) return;
  dev.setTextDatum(CYD_MC_DATUM);
  dev.setTextColor(col, ink.bg);
  dev.drawString(fit, c.win.x + c.win.w / 2, c.win.y + c.win.h / 2, font);
}

template <typename D>
void dmDrawCard(D& dev, const DmCard& c, const CydFaceFeed& f, const CydFaceInk& ink) {
  const bool muted = cydFaceMuted(f, ink);
  const uint16_t txt = cydFaceTextInk(ink);
  const uint16_t plateCol = muted ? ink.dim : ink.text;
  const uint16_t mark = ink.bg;
  const bool hasDial = f.dial >= 0 && f.dial < f.nW;
  auto m = [&dev](const char* s, int font) { return (int)dev.textWidth(s, (uint8_t)font); };
  auto m2 = [&m](const char* s) { return m(s, 2); };
  const CydRect& b = c.cell;

  // The can, its screws, the name and the peak lamp.
  dev.fillRect(b.x, b.y, b.w, b.h, ink.line);
  dev.fillRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2, ink.panel);
  if (c.big) {
    dev.fillRect(b.x + 2, b.y + 2, 3, 3, ink.line);
    dev.fillRect(b.x + b.w - 5, b.y + 2, 3, 3, ink.line);
    dev.fillRect(b.x + 2, b.y + b.h - 5, 3, 3, ink.line);
    dev.fillRect(b.x + b.w - 5, b.y + b.h - 5, 3, 3, ink.line);
  }
  char name[24];
  int ny = 0;
  const uint8_t nf =
      dmNameText(c, f.name, [&dev](const char* t, int ft) { return (int)dev.textWidth(t, (uint8_t)ft); }, name,
                 sizeof(name), &ny);
  if (name[0]) {
    dev.setTextDatum(CYD_TL_DATUM);
    dev.setTextColor(txt, ink.panel);
    dev.drawString(name, c.nameX, ny, nf);
  }
  uint16_t lampCol = ink.bg;
  if (muted || !hasDial) lampCol = ink.dim;
  else if (cydFaceLamp(f)) lampCol = cydFaceLamp(f) >= 2 ? ink.crit : ink.warn;
  dev.fillRect(c.lamp.x, c.lamp.y, c.lamp.w, c.lamp.h, ink.line);
  dev.fillRect(c.lamp.x + 1, c.lamp.y + 1, c.lamp.w - 2, c.lamp.h - 2, lampCol);

  // The printed card: scale, bands, ticks, endpoint numerals and window code.
  dev.fillRect(c.plate.x, c.plate.y, c.plate.w, c.plate.h, plateCol);
  const bool fine = c.r >= DM_FINE_R;
  if (c.r >= 6) {
    dev.drawSmoothArc(c.cx, c.cy, c.r, c.r - 2, DM_A0, DM_A1, mark, plateCol, false);
    const int bw = fine ? 4 : 3;
    const int wa = f.wa, ca = f.ca;
    const int caEnd = ca > 0 && ca < 100 ? ca : 100;
    if (wa > 0 && wa < caEnd && dmDegI(wa) < dmDegI(caEnd))
      dev.drawSmoothArc(c.cx, c.cy, c.r, c.r - bw, dmDegI(wa), dmDegI(caEnd), muted ? mark : ink.warn, plateCol, false);
    if (ca > 0 && ca < 100 && dmDegI(ca) < DM_A1)
      dev.drawSmoothArc(c.cx, c.cy, c.r, c.r - bw, dmDegI(ca), DM_A1, muted ? mark : ink.crit, plateCol, false);
    if (fine) {
      for (int i = 0; i <= 10; i++) dmTick(dev, c, i * 10, i % 5 ? 4 : 7, i % 5 ? 1.0f : 2.0f, mark, plateCol);
    } else {
      for (int i = 0; i <= 4; i++) dmTick(dev, c, i * 25, c.r >= 30 ? 5 : 3, 1.5f, mark, plateCol);
    }
    dev.setTextColor(mark, plateCol);
    if (c.r >= DM_SCALE_R) {
      dev.setTextDatum(CYD_MC_DATUM);
      const int dx = c.r * 60 / 100;
      dev.drawString("0", c.cx - dx, c.cy - 4, 2);
      dev.drawString("100", c.cx + dx, c.cy - 4, 2);
    }
    if (c.label && hasDial && !f.login && f.state != CYD_STATE_STALE && dmSeparateLabel(c)) {
      dev.setTextDatum(CYD_MC_DATUM);
      const int x = c.side ? c.win.x + c.win.w / 2 : (c.plate.x + c.win.x) / 2;
      const int y = c.side ? c.win.y - 8 : c.win.y + c.win.h / 2;
      dev.drawString(f.w[f.dial].k, x, y, 2);
    }
  }

  dmWindow(dev, c, f, ink, muted);

  // Needles: the thin one first, so the lead lies on top; then the hub.
  if (c.r >= 6) {
    const float thick = fine ? 3.0f : 2.0f, thin = 1.5f;
    const float reach = (float)(c.r - 3), park = (float)(c.r * 80 / 100);
    int second = -1;
    if (hasDial)
      for (int k = 0; k < f.nW && k < 3; k++)
        if (k != f.dial) {
          second = k;
          break;
        }
    if (second >= 0) {
      const CydFaceWin& w = f.w[second];
      const float thinReach = (float)dmMax(4, c.r - 8);
      if (w.idle) dmNeedle(dev, c, DM_PARK_DEG, park, thin, muted ? mark : ink.line, mark, false, plateCol);
      else if (muted || w.lv == 0)
        dmNeedle(dev, c, dmDeg(w.pct), thinReach, thin, muted ? mark : ink.line, mark, false, plateCol);
      else dmNeedle(dev, c, dmDeg(w.pct), thinReach, thin, cydFaceLevelInk(ink, w.lv, false), mark, true, plateCol);
    }
    if (!hasDial) dmNeedle(dev, c, DM_PARK_DEG, park, thick, muted ? mark : ink.line, mark, false, plateCol);
    else {
      const CydFaceWin& w = f.w[f.dial];
      if (muted || w.lv == 0) dmNeedle(dev, c, dmDeg(w.pct), reach, thick, mark, mark, false, plateCol);
      else dmNeedle(dev, c, dmDeg(w.pct), reach, thick, cydFaceLevelInk(ink, w.lv, false), mark, true, plateCol);
    }
    const int hub = fine ? 3 : 2;
    dev.fillRect(c.cx - hub, c.cy - hub, 2 * hub + 1, 2 * hub + 1, mark);
  }

  // Captions on the can.
  if (c.lines == 0) return;
  DmCap caps[DM_ITEMS];
  int used = 0;
  const int nc = dmPack(f, c.capW, c.lines, !c.label && !dmTagged(c, f, m), m2, caps, &used);
  char buf[32];
  dev.setTextDatum(CYD_TL_DATUM);
  for (int i = 0; i < nc; i++) {
    const DmCap& it = caps[i];
    const int x = c.capX + it.x, y = c.capY + it.line * DM_CAP_H;
    if (it.kind == DM_IT_WIN) {
      const CydFaceWin& w = f.w[it.win];
      dev.setTextColor(muted ? ink.dim : ink.accent, ink.panel);
      dev.drawString(w.k, x, y, 2);
      dmWinValue(w, buf, sizeof(buf));
      dev.setTextColor(w.idle ? ink.dim : cydFaceLevelInk(ink, w.lv, muted), ink.panel);
      dev.drawString(buf, x + m2(w.k) + 4, y, 2);
      continue;
    }
    dmItemText(f, it, c.capW, m2, buf, sizeof(buf));
    uint16_t col = ink.dim;
    if (it.kind == DM_IT_LEAD) col = muted ? ink.dim : ink.accent;
    else if (it.kind == DM_IT_ETA) col = cydFaceEtaInk(ink, f);
    dev.setTextColor(col, ink.panel);
    dev.drawString(buf, x, y, 2);
  }
}

// The spare bay belongs to the first limit, never at the expense of a feed.
template <typename D>
void dmDrawRunway(D& dev, const CydRect& b, const CydFaceFeed* feeds, int n, const CydFaceInk& ink) {
  const CydFaceFeed* next = nullptr;
  int live = 0;
  for (int i = 0; i < n; i++) {
    const CydFaceFeed& f = feeds[i];
    if (cydFaceMuted(f, ink) || f.login || f.dial < 0) continue;
    live++;
    if (f.runwayKey && *f.runwayKey && f.runwayMin >= 0) next = &f;
  }
  char title[16] = "RUNWAY", value[20] = "NONE DUE", detail[24];
  uint16_t col = ink.dim;
  if (next) {
    snprintf(title, sizeof(title), "RUNWAY %.3s", next->runwayKey);
    if (next->runwayMin == 0) strcpy(value, "OUT");
    else {
      value[0] = '~';
      cydDurFull(value + 1, sizeof(value) - 1, next->runwayMin);
    }
    col = next->runwayMin == 0 ? ink.crit : ink.warn;
    cydFitText(next->name, b.w - 6, [&dev](const char* t) { return dev.textWidth(t, 2); }, detail, sizeof(detail));
  } else {
    snprintf(detail, sizeof(detail), "%d LIVE", live);
    if (!ink.linkUp || !live) strcpy(value, "---");  // no live reading, no all-clear
    if (!ink.linkUp) strcpy(detail, "OFFLINE");
  }
  if (next && dev.textWidth(title, 2) > b.w - 6) snprintf(title, sizeof(title), "ETA %.3s", next->runwayKey);
  const int cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const int font = b.h >= 70 && dev.textWidth(value, 4) <= b.w - 8 ? 4 : 2;
  dev.fillRect(b.x, b.y, b.w, b.h, ink.line);
  dev.fillRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2, ink.panel);
  const int half = b.h >= 70 ? 14 : 11;
  dev.fillRect(b.x + 3, cy - half, b.w - 6, 2 * half, ink.bg);
  dev.setTextDatum(CYD_MC_DATUM);
  dev.setTextColor(ink.linkUp ? ink.accent : ink.dim, ink.panel);
  dev.drawString(title, cx, b.y + 10, 2);
  dev.setTextColor(col, ink.bg);
  dev.drawString(value, cx, cy, font);
  dev.setTextColor(cydFaceTextInk(ink), ink.panel);
  dev.drawString(detail, cx, b.y + b.h - 10, 2);
}

// The caption lines a feed could fill on a can of this cell (the lead code is not counted: whether it needs a
// caption depends on the dial the lines leave).
template <typename M>
int dmWantLines(const CydFaceFeed& f, const CydRect& cell, M m2) {
  DmCap caps[DM_ITEMS];
  int used = 0;
  dmPack(f, cell.w - 2 * DM_PAD - 2, DM_CAP_MAX, false, m2, caps, &used);
  return used;
}

template <typename D>
void cydFaceDrawerMeters(D& dev, const CydRect& box, const CydFaceFeed* f, int n, const CydFaceInk& ink) {
  if (n <= 0 || !f) return;
  if (n > 8) n = 8;
  const CydFaceGrid g = cydFaceGrid(box, n, DM_GAP);
  auto m2 = [&dev](const char* s) { return (int)dev.textWidth(s, 2); };
  bool keep = false;
  for (int i = 0; i < n; i++) keep = keep || (f[i].dial >= 0 && *cydFaceEta(f[i]));
  for (int i = 0; i < n; i++) {
    const CydRect cell = cydFaceCell(box, g, i);
    const DmCard c = dmCardLayout(cell, dmWantLines(f[i], cell, m2), keep);
    dmDrawCard(dev, c, f[i], ink);
  }
  if (n < g.cols * g.rows) dmDrawRunway(dev, cydFaceCell(box, g, n), f, n, ink);
}
