// Numerals on the CYD: one plan's percent as large as the panel allows, and a strip with every plan.
// Mirrored by src/lib/cyd-faces/numerals.ts; both print firmware/tests/golden/face_numerals.txt.
//
// The phone's grammar (src/lib/faces/numerals-layout.ts):
//   stage    the most urgent plan: used up, then the soonest to run out within a day, then by level, any other run-out
//            and percent; stale,
//            tracked, idle and waiting plans only when nothing is live. The phone walks through its plans on a timer;
//            here the most urgent one keeps the stage (a glance from across the room should never land on the wrong
//            one) and a tap turns to each plan's detail page as on every face.
//   figure   fills its box in both directions: the digits widen or narrow.
//   level    form as well as colour: ok is plain, warn stands in a frame, crit is cut out of a solid block, and the
//            words say it too (GETTING CLOSE, NEARLY OUT, USED UP).
//   words    whose percent, of what, and how long until it resets (or the money).
//   strip    every plan in its fixed place: name, percent, bar with its level. A bar over the name marks the one on
//            stage. With one plan the strip holds that plan's windows.
#pragma once
#include "cyd_face_kit.h"

struct CydNumeralsPlan {
  bool land;
  uint8_t cols, rows;
  CydRect stage, strip;
  int16_t cellW, cellH;
  CydRect block;          // the figure with its frame
  int16_t nameX, nameY, nameW;
  int16_t wordX, wordY, wordW;
  int16_t nextX, nextY;   // landscape: left edge; portrait: right edge
};
static inline CydNumeralsPlan cydNumeralsPlan(const CydRect& box, int items) {
  CydNumeralsPlan p;
  p.land = box.w > box.h;
  // Portrait has no room for four names abreast: four plans take two short rows, seven and eight three of them.
  p.rows = (uint8_t)(!p.land && items > 6 ? 3 : items > (p.land ? 4 : 3) ? 2 : items > 0 ? 1 : 0);
  p.cols = (uint8_t)(p.rows == 3 ? 3 : p.rows == 2 ? (items + 1) / 2 : cydKitMax(1, items));
  p.cellH = (int16_t)(p.rows == 3 || (p.land && p.rows == 2) ? 28 : items == 4 && !p.land ? 30 : p.land ? 40 : 42);
  p.cellW = (int16_t)(box.w / p.cols);
  const int stripH = p.rows * p.cellH;
  p.strip = CydRect{box.x, (int16_t)(box.y + box.h - stripH), box.w, (int16_t)stripH};
  const int h = box.h - stripH - 4;
  p.stage = CydRect{box.x, box.y, box.w, (int16_t)(h + 4)};  // the gap too: a $ hangs below its line
  if (p.land) {
    p.block = CydRect{box.x, box.y, 202, (int16_t)h};
    p.nameX = p.wordX = p.nextX = (int16_t)(box.x + 210);
    p.nameW = p.wordW = (int16_t)(box.w - 210);
    p.nameY = (int16_t)(box.y + 2);
    p.nextY = (int16_t)(box.y + h - 27);
    p.wordY = (int16_t)(p.nameY + 24);
  } else {
    p.nameX = p.wordX = (int16_t)(box.x + 2);
    p.nameW = (int16_t)(box.w - 4);
    p.nameY = box.y;
    p.block = CydRect{box.x, (int16_t)(box.y + 22), box.w, (int16_t)(h - 22 - 33)};
    p.wordY = (int16_t)(box.y + h - 28);
    p.wordW = (int16_t)(box.w - 4);
    p.nextX = (int16_t)(box.x + box.w - 2);
    p.nextY = p.wordY;
  }
  return p;
}
static inline CydRect cydNumeralsItem(const CydNumeralsPlan& p, int i) {
  return CydRect{(int16_t)(p.strip.x + i % p.cols * p.cellW), (int16_t)(p.strip.y + i / p.cols * p.cellH), p.cellW, p.cellH};
}

// The phone's byUrgency, as one integer.
static inline int cydNumeralsUrgency(const CydFaceFeed& f) {
  const CydFaceWin* w = cydKitLead(f);
  if (!f.nW) return 0;
  const int p = w ? cydKitMin(998, cydKitPct(w->pct)) : 0;
  if (f.state == CYD_STATE_TRACKED) return 1000 + p;
  if (f.state == CYD_STATE_STALE) return 2000 + p;
  if (!w) return 3000;
  if (w->pct >= 100) return 70000 + p;
  if (f.ol >= 2 && *cydFaceEta(f)) return 50000 + 10 * (1440 - (int)(f.em < 0 || f.em > 1440 ? 1440 : f.em)) + p / 100;
  return 10000 * (w->lv + 1) + (*cydFaceEta(f) ? 2000 : 0) + p;
}
static inline int cydNumeralsStage(const CydFaceFeed* f, int n) {
  int best = 0;
  for (int i = 1; i < n; i++)
    if (cydNumeralsUrgency(f[i]) > cydNumeralsUrgency(f[best])) best = i;
  return best;
}

static inline const char* cydNumeralsLimit(const char* k) {
  return !strcmp(k, "H") ? "HOUR LIMIT" : !strcmp(k, "5H") ? "5 HOUR LIMIT" : !strcmp(k, "D") ? "DAY LIMIT"
       : !strcmp(k, "W") ? "WEEK LIMIT" : !strcmp(k, "M") ? "MONTH LIMIT" : !strcmp(k, "BAL") ? "BALANCE" : k;
}

// The figure in `block`: digits (or a word) and the sign, as wide as the width allows and never wider than tall digits
// can carry. ink on ground.
template <typename D>
static void cydNumeralsFigure(D& dev, const CydRect& b, const char* s, bool sign, uint16_t ink) {
  const int n = (int)strlen(s), h = b.h - 16, gap = n > 2 ? 5 : 7, avail = b.w - 16;
  if (n < 1 || h < 8) return;
  const int signW = sign ? 30 : 0, room = avail - (sign ? signW + 5 : 0) - (n - 1) * gap;
  // Natural ink widths decide how the width is shared (a 1 is narrow); the wide master when it suits the shape.
  int nat = 0, wide = 0;
  for (const char* p = s; *p; p++) nat += cydKitInkW(CYD_FONT_XN, *p), wide += cydKitInkW(CYD_FONT_XW, *p);
  if (!nat) return;
  const bool useWide = sign && room * CYD_FONT_XW.cap >= wide * h * 9 / 10;
  const CydGlyphFont& f = useWide ? CYD_FONT_XW : CYD_FONT_XN;
  const int sum = useWide ? wide : nat;
  // At most 15 % wider than drawn: past that the stems look inflated.
  const int total = cydKitMin(room, sum * h / f.cap * 115 / 100);
  int x = b.x + (b.w - total - (n - 1) * gap - (sign ? signW + 5 : 0)) / 2;
  const int y = b.y + 8;
  for (const char* p = s; *p; p++) {
    const int w = cydKitInkW(f, *p) * total / sum;
    cydKitFigure(dev, f, *p, x, y, w, h, ink);
    x += w + gap;
  }
  if (sign) cydKitFigure(dev, CYD_FONT_XN, '%', x - gap + 5, y, signW, 34, ink);
}

template <typename D>
static void cydNumeralsItemDraw(D& dev, const CydNumeralsPlan& p, int i, const char* name, const CydFaceWin* w, bool waiting, bool muted,
                                bool onStage, const CydFaceInk& ink) {
  const CydRect c = cydNumeralsItem(p, i);
  if (!cydKitSees(dev, c.x, c.y, c.w, c.h, 0)) return;
  const int x = c.x + 2, iw = c.w - 4;
  const bool live = w && !w->idle;
  const uint16_t text = cydFaceTextInk(ink), num = !live || muted ? ink.dim : w->lv ? cydFaceLevelInk(ink, w->lv, false) : text;
  const uint16_t level = live ? cydFaceLevelInk(ink, w->lv, muted) : ink.dim;
  if (onStage) dev.fillRect(c.x, c.y, c.w - 1, c.h - 1, ink.panel);
  dev.fillRect(c.x, c.y, c.w - 1, 2, onStage ? text : ink.line);
  char s[24], v[8];
  cydKitFit(CYD_FONT_S, name, iw + 1, s, sizeof(s));
  cydKitText(dev, CYD_FONT_S, s, x, c.y + 4, text);
  if (live) snprintf(v, sizeof(v), "%d", cydKitPct(w->pct));
  else snprintf(v, sizeof(v), waiting ? "--" : "IDLE");
  const int fill = live ? cydFaceClampPct(w->pct) : 0;
  const uint8_t mark = live && !muted ? w->lv : 0;
  if (c.h >= 40) {
    // Name, percent, bar.
    const CydGlyphFont& f = live ? CYD_FONT_M : CYD_FONT_S;
    const int y = c.y + 17, vw = cydKitWidth(f, v), sw = cydKitWidth(CYD_FONT_S, "%");
    cydKitText(dev, f, v, x, live ? y : y + 3, num);
    if (live && vw + 2 + sw <= iw) cydKitText(dev, CYD_FONT_S, "%", x + vw + 2, y + 6, num);
    if (vw + 2 + sw + 11 <= iw) cydKitLevelMark(dev, mark, x + vw + sw + 4, y + 7, 9, num);
    dev.fillRect(x, c.y + 36, iw - 1, 3, ink.unlit);
    if (fill) dev.fillRect(x, c.y + 36, cydKitMax(1, (iw - 1) * fill / 100), 3, level);
    return;
  }
  // Short cells: the bar beside the percent.
  if (live) strcat(v, "%");
  const int vw = cydKitWidth(CYD_FONT_S, v), right = x + iw - 1, y = c.y + 16;
  cydKitText(dev, CYD_FONT_S, v, right - vw, y, num);
  cydKitLevelMark(dev, mark, right - vw - 11, y + 1, 9, num);
  const int bw = right - vw - 14 - x;
  if (bw < 8) return;
  dev.fillRect(x, y + 3, bw, 5, ink.unlit);
  if (fill) dev.fillRect(x, y + 3, cydKitMax(1, bw * fill / 100), 5, level);
}

template <typename D>
static void cydNumeralsStageDraw(D& dev, const CydNumeralsPlan& p, const CydFaceFeed& f, const CydFaceInk& ink) {
  if (!cydKitSees(dev, p.stage.x, p.stage.y, p.stage.w, p.stage.h, 0)) return;
  const CydFaceWin* w = cydKitLead(f);
  const bool muted = cydFaceMuted(f, ink);
  const uint16_t text = cydFaceTextInk(ink), level = w ? cydFaceLevelInk(ink, w->lv, muted) : ink.dim;
  char s[32];

  const CydRect& b = p.block;
  if (w) {
    const uint8_t lv = muted ? 0 : w->lv;
    uint16_t fig = muted ? ink.dim : text;
    if (lv >= 2) {
      dev.fillRect(b.x, b.y, b.w, b.h, level);
      fig = ink.bg;
    } else if (lv == 1) {
      dev.fillRect(b.x, b.y, b.w, 4, level);
      dev.fillRect(b.x, b.y + b.h - 4, b.w, 4, level);
      dev.fillRect(b.x, b.y + 4, 4, b.h - 8, level);
      dev.fillRect(b.x + b.w - 4, b.y + 4, 4, b.h - 8, level);
      fig = level;
    }
    snprintf(s, sizeof(s), "%d", cydKitPct(w->pct));
    cydNumeralsFigure(dev, b, s, true, fig);
  } else {
    // Nothing to measure: the word, at a third of the height.
    const int h = b.h / 2;
    cydNumeralsFigure(dev, CydRect{b.x, (int16_t)(b.y + (b.h - h) / 2), b.w, (int16_t)h}, f.nW ? "IDLE" : "--", false, ink.dim);
  }

  const CydGlyphFont& nf = cydKitWidth(CYD_FONT_M, f.name) <= p.nameW ? CYD_FONT_M : CYD_FONT_S;
  cydKitFit(nf, f.name, p.nameW, s, sizeof(s));
  cydKitText(dev, nf, s, p.nameX, p.nameY + (17 - nf.cap), text);

  const char* state = !f.nW ? "WAITING" : *cydStateWord(f.state) ? cydStateWord(f.state) : "";
  // Below the thresholds the colour comes from the forecast: it runs out before its reset, or only just lasts.
  const char* say = !ink.linkUp && w ? "LAST READING" : *state ? state : !w ? "NOT STARTED"
                  : w->pct >= 100 ? "USED UP" : w->pct >= f.ca ? "NEARLY OUT" : w->lv && *cydFaceEta(f) ? "RUNNING OUT"
                  : w->pct >= f.wa ? "GETTING CLOSE" : w->lv ? "TIGHT" : "";
  const uint16_t sayInk = w && !muted && w->lv ? level : ink.dim;
  char next[16];
  // The run-out before the reset: a plan that stops first is not helped by one that comes later.
  if (w && w->pct < 100) cydKitOut(f, next, sizeof(next));
  else next[0] = 0;
  const bool runs = *next;
  char out[12] = "OUT";
  if (runs) {
    char key[6];
    cydEtaKey(key, sizeof(key), f.eta);
    if (*key) snprintf(out, sizeof(out), "%s OUT", key);
  } else cydKitNext(f, w, next, sizeof(next));
  const uint16_t etaInk = cydFaceEtaInk(ink, f), nextInk = runs ? etaInk : muted ? ink.dim : text, whatInk = runs ? etaInk : ink.dim;
  char outIn[16];
  snprintf(outIn, sizeof(outIn), "%s IN", out);
  const char* what = runs ? outIn : *next != '$' ? "RESETS IN" : cydKitIsBal(w) ? "LEFT" : "SPENT";
  if (p.land) {
    int y = p.wordY;
    auto line = [&](const char* t, uint16_t c) {
      if (!*t || y + 11 > p.nextY - 16) return;
      char cut[32];
      cydKitFit(CYD_FONT_S, t, p.wordW, cut, sizeof(cut));
      cydKitText(dev, CYD_FONT_S, cut, p.wordX, y, c);
      y += 15;
    };
    if (w) line(cydNumeralsLimit(w->k), muted ? ink.dim : ink.accent);
    line(say, sayInk);
    if (w) line(cydFaceEta(f), etaInk);
    if (!*next) return;
    cydKitText(dev, CYD_FONT_S, what, p.nextX, p.nextY - 15, whatInk);
    const CydGlyphFont& big = cydKitWidth(CYD_FONT_L, next) <= p.wordW ? CYD_FONT_L : CYD_FONT_M;
    cydKitText(dev, big, next, p.nextX, p.nextY + 27 - big.cap, nextInk);
    return;
  }
  // Portrait: the limit over the warning on the left, the countdown on the right.
  int right = p.nextX;
  if (*next) {
    const CydGlyphFont& big = cydKitWidth(CYD_FONT_L, next) <= 110 ? CYD_FONT_L : CYD_FONT_M;
    right -= cydKitWidth(big, next);
    cydKitText(dev, big, next, right, p.nextY + 27 - big.cap, nextInk);
    const bool two = *next != '$';  // RESETS over IN; LEFT and SPENT stand on the number's foot
    const char* head = runs ? out : "RESETS";
    const int lw = cydKitWidth(CYD_FONT_S, two ? head : what);
    right -= lw + 6;
    if (two) cydKitText(dev, CYD_FONT_S, head, right + lw - cydKitWidth(CYD_FONT_S, head), p.nextY, whatInk);
    const char* foot = two ? "IN" : what;
    cydKitText(dev, CYD_FONT_S, foot, right + lw - cydKitWidth(CYD_FONT_S, foot), p.nextY + 16, whatInk);
    right -= 8;
  }
  const char* top = w ? cydNumeralsLimit(w->k) : say;
  const bool eta = w && *cydFaceEta(f);
  const char* low = !w ? "" : eta ? f.eta : say;
  cydKitFit(CYD_FONT_S, top, right - p.wordX, s, sizeof(s));
  cydKitText(dev, CYD_FONT_S, s, p.wordX, p.wordY, w && !muted ? ink.accent : ink.dim);
  cydKitFit(CYD_FONT_S, low, right - p.wordX, s, sizeof(s));
  cydKitText(dev, CYD_FONT_S, s, p.wordX, p.wordY + 16, eta ? etaInk : sayInk);
}

template <typename D>
void cydFaceNumerals(D& dev, const CydRect& box, const CydFaceFeed* f, int n, const CydFaceInk& ink) {
  if (n <= 0 || !f) return;
  if (n > 8) n = 8;
  const int items = n == 1 ? f[0].nW : n, stage = cydNumeralsStage(f, n);
  const CydNumeralsPlan p = cydNumeralsPlan(box, items);
  cydNumeralsStageDraw(dev, p, f[stage], ink);
  for (int i = 0; i < items; i++) {
    if (n == 1) cydNumeralsItemDraw(dev, p, i, cydNumeralsLimit(f[0].w[i].k), &f[0].w[i], false, cydFaceMuted(f[0], ink), i == f[0].dial, ink);
    else cydNumeralsItemDraw(dev, p, i, f[i].name, cydKitLead(f[i]), !f[i].nW, cydFaceMuted(f[i], ink), i == stage, ink);
  }
}
