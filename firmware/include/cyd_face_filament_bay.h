#pragma once
#include "segments.h"

// One glass well per bay. At seven and eight feeds, four chunky lamps leave
// enough of the draw budget for three fully drawn digits in every bay.
struct CydFilamentBayLayout {
  CydRect cell;
  int x, nameY, digitY, digitH, frameW, barY, lampW, lamps, captionY, rows;
};

static inline CydFilamentBayLayout cydFilamentBayLayout(const CydRect& box, int n, int i) {
  const CydRect c = cydFaceCell(box, cydFaceGrid(box, n, 4), i);
  const int h = c.h >= 115 && c.w >= 108 ? 48 : c.h >= 87 ? 30 : 24;
  const int lamps = n >= 7 ? 4 : 8;
  const int barY = c.y + 19 + h;
  const int captionY = barY + 2 + (n < 7 ? 2 : 0);
  return {c, c.x + 3, c.y + 1, c.y + 18, h, c.w - 6, barY,
          (c.w - 6 - 2 * (lamps - 1)) / lamps, lamps, captionY,
          n >= 7 ? 1 : (c.y + c.h - captionY - 1) / 16};
}

template <typename D>
static void cydFilamentText(D& dev, const char* text, int x, int y, int width, uint16_t ink) {
  char fitted[40];
  cydFitText(text, width, [&](const char* s) { return dev.textWidth(s, 2); }, fitted, sizeof(fitted));
  if (!*fitted) return;
  dev.setTextColor(ink);
  dev.drawString(fitted, x, y, 2);
}

template <typename D>
void cydFaceFilamentBay(D& dev, const CydRect& box, const CydFaceFeed* feeds, int n, const CydFaceInk& ink) {
  // No box fill: the page drawer's fillScreen already left `bg` under the box, and every bay paints its cell.
  if (n <= 0 || !feeds) return;
  if (n > 8) n = 8;
  dev.setTextDatum(CYD_TL_DATUM);
  for (int i = 0; i < n; ++i) {
    const auto g = cydFilamentBayLayout(box, n, i);
    const auto c = g.cell;
    const auto& f = feeds[i];
    const auto* lead = f.dial >= 0 && f.dial < f.nW && f.dial < 3 ? &f.w[f.dial] : nullptr;
    const bool muted = cydFaceMuted(f, ink);
    const uint16_t on = lead ? cydFaceLevelInk(ink, lead->lv, muted) : ink.dim;
    const uint16_t unlit = ink.unlit;
    const uint16_t code = muted ? ink.dim : ink.accent;
    dev.fillRect(c.x, c.y, c.w, c.h, ink.panel);
    cydFilamentText(dev, f.name, g.x, g.nameY, g.frameW, cydFaceTextInk(ink));
    dev.fillRect(g.x, g.digitY - 1, g.frameW, g.digitH + 2, ink.linkUp ? ink.line : ink.dim);
    dev.fillRect(g.x + 1, g.digitY, g.frameW - 2, g.digitH, ink.bg);

    if (lead && lead->pct > 999) {
      char value[16];
      snprintf(value, sizeof(value), "%d%%", lead->pct);
      cydFilamentText(dev, value, g.x + 3, g.digitY + (g.digitH - 16) / 2, g.frameW - 6, on);
    } else {
      const auto* size = segDigitSize(g.digitH);
      SegDigitLayout digits;
      segDigitLayout(size, lead ? lead->pct : 0, !lead, 2, &digits);
      const int start = g.x + (g.frameW - digits.suffixX - (lead ? 10 : 0)) / 2;
      for (int j = 0; j < digits.cells; ++j) {
        for (int s = 0; s < 7; ++s) {
          const auto& r = size->seg[s];
          dev.fillRect(start + digits.cellX[j] + r.x, g.digitY + r.y, r.w, r.h,
                       digits.mask[j] & (1 << s) ? on : unlit);
        }
      }
      if (lead) cydFilamentText(dev, "%", start + digits.suffixX, g.digitY + g.digitH - 16, 10, on);
    }

    const int lit = lead ? segLitCount(lead->pct, g.lamps) : 0;
    const int trim = g.lamps * (g.lampW + 2) - 2;
    const int barX = g.x + (g.frameW - trim) / 2;
    for (int j = 0; j < g.lamps; ++j) {
      dev.fillRect(barX + j * (g.lampW + 2), g.barY, g.lampW, n < 7 ? 3 : 2, j < lit ? on : unlit);
    }
    if (lead && n < 7) {
      dev.fillRect(barX + (trim - 1) * cydFaceClampPct(f.wa) / 100, g.barY + 3, 1, 1, muted ? ink.dim : ink.warn);
      dev.fillRect(barX + (trim - 1) * cydFaceClampPct(f.ca) / 100, g.barY + 3, 1, 1, muted ? ink.dim : ink.crit);
    }

    char caption[40];
    int row = 0;
    const char* state = !f.nW ? "WAITING" : cydStateWord(f.state);
    if (!lead && f.nW) {
      cydFilamentText(dev, "idle", g.x, g.captionY + 16 * row++, g.frameW, ink.dim);
    }
    if (*state && row < g.rows) cydFilamentText(dev, state, g.x, g.captionY + 16 * row++, g.frameW, ink.dim);

    const bool runs = lead && *cydFaceEta(f);
    if (runs && row < g.rows) {
      cydEtaFit(caption, sizeof(caption), f.eta, g.frameW, [&](const char* s) { return dev.textWidth(s, 2); });
      cydFilamentText(dev, caption, g.x, g.captionY + 16 * row++, g.frameW, cydFaceEtaInk(ink, f));
    }
    for (int j = 0; j < f.nW && row < g.rows; ++j) {
      if (j == f.dial) continue;
      const auto& w = f.w[j];
      if (w.idle) snprintf(caption, sizeof(caption), "%s idle", w.k);
      else snprintf(caption, sizeof(caption), "%s %d%%", w.k, w.pct);
      const int y = g.captionY + 16 * row++;
      const bool shortBar = !w.idle && n < 7 && dev.textWidth(caption, 2) + 26 <= g.frameW;
      cydFilamentText(dev, caption, g.x, y, g.frameW, w.idle ? ink.dim : code);
      if (shortBar) {
        const int jLit = segLitCount(w.pct, 4);
        for (int k = 0; k < 4; ++k) {
          dev.fillRect(g.x + g.frameW - 23 + 6 * k, y + 7, 5, 3,
                       k < jLit ? cydFaceLevelInk(ink, w.lv, muted) : unlit);
        }
      }
    }
    if (lead && row < g.rows) {
      char detail[16] = "";
      const char* spend = *lead->disp ? lead->disp : f.pd;
      if (*spend) snprintf(detail, sizeof(detail), "%s", spend);
      else if (lead->resetMin >= 0) cydDurShort(detail, sizeof(detail), lead->resetMin);
      snprintf(caption, sizeof(caption), "%s%s%s", lead->k, *detail ? " " : "", detail);
      cydFilamentText(dev, caption, g.x, g.captionY + 16 * row, g.frameW, code);
    }
  }
}

