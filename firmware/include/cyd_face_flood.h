// Flood on the CYD. The lead window fills its cell from the bottom like a tank (level colour,
// the rest panel). The name and the percent sit on panel plates so they stay legible on light
// colorways when the level rises behind them. The other windows are slim capsules along the bottom.
// Geometry is floodCydPlan: pure, no device. cydFaceFlood paints that plan.
#pragma once
#include <string.h>

#define FLOOD_GAP 3

struct FloodCydCap {
  int16_t x, y, w, h;          // capsule rim
  int16_t fw;                  // inner fill width (0 = empty)
  int16_t codeX, codeY;        // codeX < 0: no labels
  int16_t pctX, pctY;
  char code[6];
  char pct[8];
};

struct FloodCydPlan {
  CydRect cell, vessel, liquid;  // liquid.h == 0: empty mark
  int16_t nameX, nameY;
  int16_t heroX, heroY;
  int16_t underX, underY, underW;  // underW == 0: no underline
  int16_t noteX, noteY;            // noteX < 0: none
  int16_t tagX, tagY;              // tagX < 0: none
  int16_t waY, caY;                // < 0: no tick
  uint8_t nameFont, heroFont, noteFont, tagFont, nCap;
  char name[20];
  char hero[12];
  char note[16];
  char tag[12];
  FloodCydCap cap[2];
};

static inline void floodCydCopy(char* dst, int n, const char* src) {
  int i = 0;
  if (n <= 0) return;
  if (src) {
    for (; src[i] && i + 1 < n; i++) dst[i] = src[i];
  }
  dst[i] = 0;
}

// One cell. measure(text, font) is TFT_eSPI textWidth for FONT2 / FONT4.
template <typename Measure>
void floodCydPlan(const CydRect& cell, const CydFaceFeed& f, Measure measure, FloodCydPlan* o) {
  memset(o, 0, sizeof(*o));
  o->noteX = -1;
  o->tagX = -1;
  o->waY = -1;
  o->caY = -1;
  o->nameFont = 2;
  o->heroFont = 2;
  o->noteFont = 2;
  o->tagFont = 2;
  o->cell = cell;
  o->vessel = CydRect{(int16_t)(cell.x + 1), (int16_t)(cell.y + 1), (int16_t)(cell.w - 2), (int16_t)(cell.h - 2)};
  if (o->vessel.w < 0) o->vessel.w = 0;
  if (o->vessel.h < 0) o->vessel.h = 0;
  for (int i = 0; i < 2; i++) o->cap[i].codeX = -1;

  const int textX = cell.x + 2;
  const int textY = cell.y + 2;
  const int maxW = cell.w - 4;
  const int avail = cell.h - 4;
  if (maxW < 8 || avail < 16 || o->vessel.w <= 0 || o->vessel.h <= 0) return;

  const int nW = f.nW < 0 ? 0 : f.nW > 3 ? 3 : f.nW;
  const bool waiting = f.state == CYD_STATE_WAITING || nW == 0;
  int dial = f.dial;
  if (waiting || dial < 0 || dial >= nW) dial = -1;

  const char* name = f.name ? f.name : "";
  const char* pd = f.pd ? f.pd : "";
  const char* stateWord =
      f.state == CYD_STATE_STALE || f.state == CYD_STATE_TRACKED ? cydStateWord(f.state) : "";

  auto m2 = [&](const char* s) { return measure(s, 2); };

  if (stateWord[0]) {
    const int tw = measure(stateWord, 2);
    const int nw = measure(name, 2);
    if (tw + 4 + nw <= maxW) {
      o->tagX = (int16_t)(textX + maxW - tw);
      o->tagY = (int16_t)textY;
      floodCydCopy(o->tag, (int)sizeof(o->tag), stateWord);
      cydFitText(name, maxW - tw - 4, m2, o->name, sizeof(o->name));
    }
  }
  if (!o->name[0]) cydFitText(name, maxW, m2, o->name, sizeof(o->name));
  o->nameX = (int16_t)textX;
  o->nameY = (int16_t)textY;

  char hero[12];
  if (waiting) floodCydCopy(hero, (int)sizeof(hero), "WAITING");
  else if (dial < 0) floodCydCopy(hero, (int)sizeof(hero), "idle");
  else cydPctText(hero, sizeof(hero), f.w[dial].pct);

  const int underH = (!waiting && dial >= 0) ? 2 : 0;
  int heroFont = 4;
  int heroH = 26;
  if (16 + 26 + underH > avail || measure(hero, 4) > maxW) {
    heroFont = 2;
    heroH = 16;
    if (measure(hero, 2) > maxW) {
      char src[12];
      floodCydCopy(src, (int)sizeof(src), hero);
      cydFitText(src, maxW, m2, hero, sizeof(hero));
    }
  }
  floodCydCopy(o->hero, (int)sizeof(o->hero), hero);
  o->heroFont = (uint8_t)heroFont;
  o->heroX = (int16_t)textX;
  o->heroY = (int16_t)(textY + 16);
  if (underH) {
    int uw = measure(o->hero, heroFont);
    if (uw > maxW) uw = maxW;
    if (uw > 0) {
      o->underX = (int16_t)textX;
      o->underY = (int16_t)(o->heroY + heroH);
      o->underW = (int16_t)uw;
    }
  }

  // Note (state, dollar, or the lead reset) only when it does not demote the capsules.
  char note[16];
  note[0] = 0;
  if (o->tagX < 0 && stateWord[0] && measure(stateWord, 2) <= maxW) {
    floodCydCopy(note, (int)sizeof(note), stateWord);
  } else if (pd[0]) {
    cydFitText(pd, maxW, m2, note, sizeof(note));
  } else if (dial >= 0 && !f.w[dial].idle && f.w[dial].resetMin >= 0 && f.w[dial].k &&
             strcmp(f.w[dial].k, "BAL") != 0) {
    char dur[8];
    cydDurShort(dur, sizeof(dur), f.w[dial].resetMin);
    char rst[16];
    snprintf(rst, sizeof(rst), "RST %s", dur);
    if (measure(rst, 2) <= maxW) floodCydCopy(note, (int)sizeof(note), rst);
  }

  int ids[2];
  int nOther = 0;
  if (!waiting) {
    for (int i = 0; i < nW && nOther < 2; i++) {
      if (i == dial) continue;
      ids[nOther++] = i;
    }
  }

  const int rest = avail - (16 + heroH + underH);
  const bool wide = maxW >= 68;
  auto rowsH = [](int n, bool labels) {
    if (n <= 0) return 0;
    const int h = labels ? 16 : 6;
    return n * h + (n - 1) * 2;
  };
  auto pick = [&](int space, bool* labels) {
    int n = 0;
    *labels = false;
    if (nOther <= 0 || space < 6) return 0;
    if (wide && space >= rowsH(nOther, true)) {
      *labels = true;
      n = nOther;
    } else if (space >= rowsH(nOther, false)) {
      n = nOther;
    } else if (wide && space >= 16) {
      *labels = true;
      n = 1;
    } else {
      n = 1;
    }
    return n;
  };

  bool labels = false;
  int nCap = pick(rest, &labels);
  bool noteOn = false;
  if (note[0] && rest >= 16) {
    bool labels2 = false;
    const int n2 = pick(rest - 16, &labels2);
    if (n2 == nCap && labels2 == labels) noteOn = true;
  }
  if (noteOn) {
    o->noteX = (int16_t)textX;
    o->noteY = (int16_t)(o->heroY + heroH + underH);
    floodCydCopy(o->note, (int)sizeof(o->note), note);
  }

  // Inline labels whose bar would vanish fall back to slim tracks.
  if (labels && nCap > 0) {
    int narrow = 0;
    for (int i = 0; i < nCap; i++) {
      const CydFaceWin& w = f.w[ids[i]];
      char code[6], pct[8];
      floodCydCopy(code, (int)sizeof(code), w.k ? w.k : "");
      if (w.idle) floodCydCopy(pct, (int)sizeof(pct), "idle");
      else cydPctText(pct, sizeof(pct), w.pct);
      const int barW = maxW - measure(code, 2) - measure(pct, 2) - 6;
      if (barW < 4) narrow = 1;
    }
    if (narrow) labels = false;
  }

  o->nCap = (uint8_t)nCap;
  if (nCap > 0) {
    const int rh = labels ? 16 : 6;
    const int block = rowsH(nCap, labels);
    const int top = cell.y + cell.h - 2 - block;
    for (int i = 0; i < nCap; i++) {
      const CydFaceWin& w = f.w[ids[i]];
      FloodCydCap& c = o->cap[i];
      const int ry = top + i * (rh + 2);
      floodCydCopy(c.code, (int)sizeof(c.code), w.k ? w.k : "");
      if (w.idle) floodCydCopy(c.pct, (int)sizeof(c.pct), "idle");
      else cydPctText(c.pct, sizeof(c.pct), w.pct);
      const int clamped = w.idle ? 0 : cydFaceClampPct(w.pct);
      if (labels) {
        const int codeW = measure(c.code, 2);
        const int pctW = measure(c.pct, 2);
        const int barX = textX + codeW + 3;
        const int barR = textX + maxW - pctW - 3;
        int barW = barR - barX;
        if (barW < 1) barW = 1;
        c.x = (int16_t)barX;
        c.y = (int16_t)(ry + 5);
        c.w = (int16_t)barW;
        c.h = 6;
        c.codeX = (int16_t)textX;
        c.codeY = (int16_t)ry;
        c.pctX = (int16_t)(textX + maxW - pctW);
        c.pctY = (int16_t)ry;
      } else {
        c.x = (int16_t)textX;
        c.y = (int16_t)ry;
        c.w = (int16_t)maxW;
        c.h = 6;
        c.codeX = -1;
      }
      const int innerW = c.w > 2 ? c.w - 2 : 0;
      int fw = innerW * clamped / 100;
      if (clamped >= 100) fw = innerW;
      else if (clamped > 0 && fw < 1 && innerW > 0) fw = 1;
      c.fw = (int16_t)fw;
    }
  }

  if (!waiting && dial >= 0) {
    const int clamped = cydFaceClampPct(f.w[dial].pct);
    int lh = o->vessel.h * clamped / 100;
    if (clamped >= 100) lh = o->vessel.h;
    else if (clamped > 0 && lh < 2) lh = 2;
    if (lh > 0) {
      o->liquid = CydRect{(int16_t)o->vessel.x, (int16_t)(o->vessel.y + o->vessel.h - lh), o->vessel.w,
                          (int16_t)lh};
    }
    if (o->vessel.h >= 70) {
      auto tickY = [&](int pct) {
        int p = pct < 0 ? 0 : pct > 100 ? 100 : pct;
        int y = o->vessel.y + o->vessel.h - 1 - (o->vessel.h - 1) * p / 100;
        if (y < o->vessel.y) y = o->vessel.y;
        if (y > o->vessel.y + o->vessel.h - 1) y = o->vessel.y + o->vessel.h - 1;
        return y;
      };
      o->waY = (int16_t)tickY(f.wa);
      o->caY = (int16_t)tickY(f.ca);
      if (o->waY == o->caY && o->caY > o->vessel.y) o->caY = (int16_t)(o->caY - 1);
    }
  }
}

template <typename D>
void floodCydPaint(D& dev, const FloodCydPlan& p, const CydFaceFeed& f, const CydFaceInk& ink) {
  if (p.cell.w <= 0 || p.cell.h <= 0) return;
  const int nW = f.nW < 0 ? 0 : f.nW > 3 ? 3 : f.nW;
  const bool waiting = f.state == CYD_STATE_WAITING || nW == 0;
  const bool muted = cydFaceMuted(f, ink);
  int dial = f.dial;
  if (waiting || dial < 0 || dial >= nW) dial = -1;
  const uint16_t text = cydFaceTextInk(ink);
  const uint16_t level = dial >= 0 ? cydFaceLevelInk(ink, f.w[dial].lv, muted) : ink.dim;

  dev.fillRect(p.cell.x, p.cell.y, p.cell.w, p.cell.h, ink.line);
  if (p.vessel.w > 0 && p.vessel.h > 0) dev.fillRect(p.vessel.x, p.vessel.y, p.vessel.w, p.vessel.h, ink.panel);
  if (p.liquid.h > 0) dev.fillRect(p.liquid.x, p.liquid.y, p.liquid.w, p.liquid.h, level);
  if (p.waY >= 0) dev.drawFastHLine(p.vessel.x, p.waY, p.vessel.w, muted ? ink.dim : ink.warn);
  if (p.caY >= 0) dev.drawFastHLine(p.vessel.x, p.caY, p.vessel.w, muted ? ink.dim : ink.crit);

  int shown = 0;
  for (int i = 0; i < nW && shown < p.nCap; i++) {
    if (i == dial) continue;
    const FloodCydCap& c = p.cap[shown++];
    const CydFaceWin& w = f.w[i];
    if (c.w <= 0 || c.h <= 0) continue;
    dev.fillRect(c.x, c.y, c.w, c.h, ink.line);
    if (c.w > 2 && c.h > 2) {
      dev.fillRect(c.x + 1, c.y + 1, c.w - 2, c.h - 2, ink.unlit);
      if (c.fw > 0) {
        const uint16_t col = w.idle ? ink.dim : cydFaceLevelInk(ink, w.lv, muted);
        dev.fillRect(c.x + 1, c.y + 1, c.fw, c.h - 2, col);
      }
    }
  }

  dev.setTextDatum(CYD_TL_DATUM);
  if (p.name[0]) {
    dev.setTextColor(text, ink.panel);
    dev.drawString(p.name, p.nameX, p.nameY, p.nameFont);
  }
  if (p.tagX >= 0 && p.tag[0]) {
    dev.setTextColor(ink.dim, ink.panel);
    dev.drawString(p.tag, p.tagX, p.tagY, p.tagFont);
  }
  if (p.hero[0]) {
    const bool quiet = waiting || dial < 0 || muted;
    dev.setTextColor(quiet ? ink.dim : text, ink.panel);
    dev.drawString(p.hero, p.heroX, p.heroY, p.heroFont);
  }
  if (p.noteX >= 0 && p.note[0]) {
    dev.setTextColor(ink.dim, ink.panel);
    dev.drawString(p.note, p.noteX, p.noteY, p.noteFont);
  }

  shown = 0;
  for (int i = 0; i < nW && shown < p.nCap; i++) {
    if (i == dial) continue;
    const FloodCydCap& c = p.cap[shown++];
    const CydFaceWin& w = f.w[i];
    if (c.codeX < 0) continue;
    const uint16_t codeCol = muted || !ink.linkUp ? ink.dim : ink.accent;
    const uint16_t pctCol = w.idle || muted ? ink.dim : cydFaceLevelInk(ink, w.lv, false);
    if (c.code[0]) {
      dev.setTextColor(codeCol, ink.panel);
      dev.drawString(c.code, c.codeX, c.codeY, 2);
    }
    if (c.pct[0]) {
      dev.setTextColor(pctCol, ink.panel);
      dev.drawString(c.pct, c.pctX, c.pctY, 2);
    }
  }
  // After the plates, so the level mark stays visible under the hero (the text hit-box
  // hangs 1 px below the glyphs; the panel only paints the glyph cell).
  if (p.underW > 0) dev.fillRect(p.underX, p.underY, p.underW, 2, level);
}

template <typename D>
void cydFaceFlood(D& dev, const CydRect& box, const CydFaceFeed* f, int n, const CydFaceInk& ink) {
  if (n <= 0 || !f) return;
  if (n > 8) n = 8;
  dev.setTextDatum(CYD_TL_DATUM);
  const CydFaceGrid g = cydFaceGrid(box, n, FLOOD_GAP);
  auto measure = [&dev](const char* s, int font) -> int { return (int)dev.textWidth(s, (uint8_t)font); };
  for (int i = 0; i < n; i++) {
    FloodCydPlan plan;
    floodCydPlan(cydFaceCell(box, g, i), f[i], measure, &plan);
    floodCydPaint(dev, plan, f[i], ink);
  }
}
