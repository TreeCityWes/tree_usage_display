// What the Canopy, Departures and Numerals faces share: baked glyphs, text fitting, small shapes and the drawing
// skip. Everything these faces draw is dev.fillRect(), so the panel and the LCD preview (src/lib/cyd-faces/kit.ts,
// which mirrors this file function for function) produce the same rectangles, and the golden test compares them all.
// Integer maths only, no heap; the tables are const (flash).
#pragma once
#include <ctype.h>
#include <stdint.h>
#include <string.h>
#include "cyd_glyphs.h"

// ---- Skipping what a band draw cannot show ---------------------------------------
// main.cpp's BandDev answers meets(); a device without it (the direct panel, the host's recorder) draws everything.
template <typename D>
static inline auto cydKitSees(D& dev, int x, int y, int w, int h, int) -> decltype(dev.meets(x, y, w, h)) {
  return dev.meets(x, y, w, h);
}
template <typename D>
static inline bool cydKitSees(D&, int, int, int, int, long) { return true; }

static inline int cydKitMin(int a, int b) { return a < b ? a : b; }
static inline int cydKitMax(int a, int b) { return a > b ? a : b; }
static inline int cydKitClamp(int v, int lo, int hi) { return v < lo ? lo : v > hi ? hi : v; }

// ---- Glyphs ----------------------------------------------------------------------
static inline const CydGlyph* cydGlyph(const CydGlyphFont& f, char ch) {
  if (ch >= 'a' && ch <= 'z') ch = (char)(ch - 32);  // the server sends capitals; anything else still reads
  int lo = 0, hi = f.count - 1;
  while (lo <= hi) {
    const int mid = (lo + hi) / 2;
    if (f.glyph[mid].ch == ch) return &f.glyph[mid];
    if (f.glyph[mid].ch < ch) lo = mid + 1;
    else hi = mid - 1;
  }
  return nullptr;
}
// A space, or a character the font does not have, advances a third of the cap height.
static inline int cydGlyphAdv(const CydGlyphFont& f, char ch) {
  const CydGlyph* g = cydGlyph(f, ch);
  return g ? g->adv : f.cap / 3;
}
// Ink width: the last glyph's one pixel of spacing is not ink.
static inline int cydKitWidth(const CydGlyphFont& f, const char* s) {
  int w = 0;
  for (; *s; s++) w += cydGlyphAdv(f, *s);
  return w > 0 ? w - 1 : 0;
}
// One glyph with its pen at x and its cap line at y, clipped to `clip`.
template <typename D>
static void cydKitGlyph(D& dev, const CydGlyphFont& f, char ch, int x, int y, const CydRect& clip, uint16_t ink) {
  const CydGlyph* g = cydGlyph(f, ch);
  if (!g) return;
  for (int i = 0; i < g->n; i++) {
    const uint8_t* r = f.rect[g->first + i];
    const int x0 = cydKitMax(x + r[0], clip.x), x1 = cydKitMin(x + r[0] + r[2], clip.x + clip.w);
    const int y0 = cydKitMax(y + r[1], clip.y), y1 = cydKitMin(y + r[1] + r[3], clip.y + clip.h);
    if (x1 > x0 && y1 > y0) dev.fillRect(x0, y0, x1 - x0, y1 - y0, ink);
  }
}
// Text with its cap line at y. Descenders hang below the cap height, so the clip has cap / 4 more rows.
template <typename D>
static void cydKitText(D& dev, const CydGlyphFont& f, const char* s, int x, int y, uint16_t ink) {
  const int w = cydKitWidth(f, s), h = f.cap + f.cap / 4;
  if (!w || !cydKitSees(dev, x, y, w, h, 0)) return;
  const CydRect clip = {(int16_t)x, (int16_t)y, (int16_t)w, (int16_t)h};
  for (; *s; s++) {
    cydKitGlyph(dev, f, *s, x, y, clip, ink);
    x += cydGlyphAdv(f, *s);
  }
}
// The longest form of s that fits maxW. A short last word stays ("ANTIGRAVITY 3P" -> "ANTIGR. 3P"): it is what tells
// two feeds of one provider apart, and the point says the word before it was cut; a word of letters goes down to its
// initial first ("CURSOR PRO" -> "CURSOR P."). Text cut at its end has no mark.
static inline void cydKitFit(const CydGlyphFont& f, const char* s, int maxW, char* out, size_t outN) {
  if (outN < 24) { if (outN) out[0] = 0; return; }
  strncpy(out, s ? s : "", outN - 1);
  out[outN - 1] = 0;
  if (cydKitWidth(f, out) <= maxW) return;
  if (*out == '$' && strchr(out, '.')) {  // money loses its cents, never a digit of the dollars
    *strchr(out, '.') = 0;
    if (cydKitWidth(f, out) > maxW) out[0] = 0;
    return;
  }
  const int len = (int)strlen(out);
  int sp = len - 1;
  while (sp > 0 && out[sp] != ' ') sp--;
  char tail[8] = ".";
  int head = 0;
  if (sp > 0 && len - sp <= 4) {
    strcpy(tail + 1, out + sp);
    head = sp;
  }
  char buf[48];
  if (head >= 3 && len - sp == 4 && isalpha((unsigned char)out[sp + 1]) && isalpha((unsigned char)out[sp + 2])) {
    memcpy(buf, out, sp + 2);
    strcpy(buf + sp + 2, ".");
    if (cydKitWidth(f, buf) <= maxW) { strcpy(out, buf); return; }
  }
  for (int pass = head ? 0 : 1; pass < 2; pass++) {
    const char* end = pass ? "" : tail;
    for (int k = (pass ? len : head) - 1; k >= (pass ? 1 : 3); k--) {
      if (out[k - 1] == ' ') continue;
      memcpy(buf, out, k);
      strcpy(buf + k, end);
      if (cydKitWidth(f, buf) <= maxW) { strcpy(out, buf); return; }
    }
  }
  out[0] = 0;
}
// The same rule in flap cells: at most `cells` characters.
static inline void cydKitFitCells(const char* s, int cells, char* out, size_t outN) {
  strncpy(out, s ? s : "", outN - 1);
  out[outN - 1] = 0;
  const int len = (int)strlen(out);
  if (len <= cells) return;
  int sp = len - 1;
  while (sp > 0 && out[sp] != ' ') sp--;
  const int tail = len - sp;
  if (sp > 0 && tail <= 4 && cells - tail >= 3) {
    int k = cells - tail;
    while (k > 0 && out[k - 1] == ' ') k--;
    memmove(out + k, out + sp, tail + 1);
  } else {
    out[cells] = 0;
  }
}

// Money in at most `cells` characters: the cents go first, then the hundreds ("$1K"), never a leading digit.
static inline void cydKitMoneyCells(const char* s, int cells, char* out, size_t outN) {
  strncpy(out, s, outN - 1);
  out[outN - 1] = 0;
  if ((int)strlen(out) <= cells) return;
  if (strchr(out, '.')) *strchr(out, '.') = 0;
  int len = (int)strlen(out);
  if (len > cells && len > 5) {
    out[len - 3] = 'K';
    out[len - 2] = 0;
    len -= 2;
  } else if (len == 5 && cells == 4) {  // $1234
    out[2] = 'K';
    out[3] = 0;
    len = 3;
  }
  if (len > cells) out[0] = 0;
}

// ---- Figures: a glyph of a master (XN, XW) stretched to w x h --------------------
// Every edge maps through the same function, so rectangles that touched still touch.
template <typename D>
static void cydKitFigure(D& dev, const CydGlyphFont& f, char ch, int x, int y, int w, int h, uint16_t ink) {
  const CydGlyph* g = cydGlyph(f, ch);
  if (!g || w <= 0 || h <= 0 || !cydKitSees(dev, x, y, w, h, 0)) return;
  // The ink's own box: the advance's side bearings are the caller's gaps.
  int lo = 255, hi = 0;
  for (int i = 0; i < g->n; i++) {
    const uint8_t* r = f.rect[g->first + i];
    if (r[0] < lo) lo = r[0];
    if (r[0] + r[2] > hi) hi = r[0] + r[2];
  }
  const int span = cydKitMax(1, hi - lo);
  for (int i = 0; i < g->n; i++) {
    const uint8_t* r = f.rect[g->first + i];
    const int x0 = (r[0] - lo) * w / span, x1 = (r[0] + r[2] - lo) * w / span;
    const int y0 = y + cydKitMin(r[1], f.cap) * h / f.cap, y1 = y + cydKitMin(r[1] + r[3], f.cap) * h / f.cap;
    if (x1 > x0 && y1 > y0) dev.fillRect(x + x0, y0, x1 - x0, y1 - y0, ink);
  }
}
// Ink width of a master glyph, in its own pixels.
static inline int cydKitInkW(const CydGlyphFont& f, char ch) {
  const CydGlyph* g = cydGlyph(f, ch);
  if (!g) return 0;
  int lo = 255, hi = 0;
  for (int i = 0; i < g->n; i++) {
    const uint8_t* r = f.rect[g->first + i];
    if (r[0] < lo) lo = r[0];
    if (r[0] + r[2] > hi) hi = r[0] + r[2];
  }
  return hi > lo ? hi - lo : 0;
}

// ---- Shapes ----------------------------------------------------------------------
// A disc of radius r (r >= 1) about pixel (cx, cy): one rectangle per distinct row width, nested.
template <typename D>
static void cydKitDisc(D& dev, int cx, int cy, int r, uint16_t ink) {
  if (r < 1 || !cydKitSees(dev, cx - r, cy - r, 2 * r + 1, 2 * r + 1, 0)) return;
  const int rr = r * r + r;
  int half = r, last = -1;
  for (int dy = 0; dy <= r; dy++) {  // half-widths only shrink as dy grows
    int next = half;
    while (next > 0 && next * next + (dy + 1) * (dy + 1) > rr) next--;
    if (dy == r || next != half) {
      // Rows +-dy are the last at this width: rows nearer the middle are already covered by wider rectangles.
      if (last < 0) dev.fillRect(cx - half, cy - dy, 2 * half + 1, 2 * dy + 1, ink);
      else {
        dev.fillRect(cx - half, cy - dy, 2 * half + 1, dy - last, ink);
        dev.fillRect(cx - half, cy + last + 1, 2 * half + 1, dy - last, ink);
      }
      last = dy;
      half = next;
    }
  }
}
// The level's mark, in an s x s box (s odd): triangle for warn, diamond for crit, so level never rests on colour.
template <typename D>
static void cydKitLevelMark(D& dev, uint8_t lv, int x, int y, int s, uint16_t ink) {
  if (!lv || s < 3 || !cydKitSees(dev, x, y, s, s, 0)) return;
  const int m = s / 2;
  for (int i = 0; i < s; i++) {
    const int half = lv >= 2 ? (i <= m ? i : s - 1 - i) : i / 2;
    dev.fillRect(x + m - half, y + i, 2 * half + 1, 1, ink);
  }
}

// ---- Words -----------------------------------------------------------------------
// The dial window, or nullptr (waiting, or every window idle).
static inline const CydFaceWin* cydKitLead(const CydFaceFeed& f) {
  return f.dial >= 0 && f.dial < f.nW && f.dial < 3 ? &f.w[f.dial] : nullptr;
}
// A window's money, else the feed's; "" none.
static inline const char* cydKitMoney(const CydFaceFeed& f, const CydFaceWin* w) {
  if (w && w->disp && *w->disp) return w->disp;
  return f.pd ? f.pd : "";
}
static inline bool cydKitIsBal(const CydFaceWin* w) { return w && !strcmp(w->k, "BAL"); }
// What the lead window is counting down to: the short reset, or a balance's money. "" when there is neither.
static inline void cydKitNext(const CydFaceFeed& f, const CydFaceWin* w, char* out, size_t n) {
  out[0] = 0;
  if (!w) return;
  if (!cydKitIsBal(w) && w->resetMin >= 0) cydDurShort(out, n, w->resetMin);
  else snprintf(out, n, "%s", cydKitMoney(f, w));
}
// The same for a feed that runs out: how long it has left, "" when it lasts.
static inline void cydKitOut(const CydFaceFeed& f, char* out, size_t n) {
  out[0] = 0;
  if (*cydFaceEta(f) && f.em >= 0) cydDurShort(out, n, f.em ? f.em : 1);
}
// The percent as digits only, 0-999.
static inline int cydKitPct(int pct) { return cydKitClamp(pct, 0, 999); }

// How far the clock is through the window, in 1/32: 0 just reset, 32 about to. -1: no countdown or an unknown length.
#define CYD_SUN_STEPS 32
static inline int cydFaceSunStep(const char* k, long resetMin) {
  const long len = !strcmp(k, "H") ? 60 : !strcmp(k, "5H") ? 300 : !strcmp(k, "D") ? 1440 : !strcmp(k, "W") ? 10080
                 : !strcmp(k, "M") ? 43200 : 0;
  if (!len || resetMin < 0) return -1;
  const long gone = resetMin > len ? 0 : len - resetMin;
  return (int)(gone * CYD_SUN_STEPS / len);
}
