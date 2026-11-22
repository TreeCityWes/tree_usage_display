// CYD dial raster (Day 8 band fix A1): the two TFT_eSPI 2.5.43 routines the dial uses, drawSmoothArc with square
// ends (and the drawArc ring inside it) and drawWedgeLine (the square ends and the threshold ticks), ported from
// TFT_eSPI.cpp so a band render and a full render give the same pixels.
//
// Why: the band draws the page translated by -y. TFT_eSPI's drawWedgeLine seeds its scan from a truncated
// endpoint (int32_t ys = ay) and carries its left edge (xs) from row to row, and clips its box to the sprite, so
// translating the endpoints moves the seed and changes which pixels the scan visits: the same panel pixel came
// out different in a strip than in the full frame (review-astra.md 1, review-sol.md 1).
//
// Here every scan seed, endpoint, distance and coverage value is computed in panel coordinates, against the
// full panel as the clip window (what a direct full-screen draw does). Only the final write goes through the
// sink, which translates it into the band and drops what falls outside the band or the region. The draw order,
// the square ends, the explicit background blend and the blend maths (fastBlend / alphaBlend) are the library's,
// line for line. The one addition is a row skip that cannot change a written pixel: drawArc's rows that land
// outside the sink's rows are not scanned (nothing in a ring row carries over to the next except xs, which is
// still advanced), and drawWedgeLine stops scanning once its rows have left the sink's rows (rows before that
// are still scanned, because xs carries over).
//
// Validated against bodmer/TFT_eSPI 2.5.43 (pinned in platformio.ini). Host-checked by
// firmware/tests/cyd_band_test.cpp: full frame vs strips vs dirty boxes at arbitrary origins, both dials.
//
// The sink (a template parameter, so the host test can use a RAM buffer):
//   int32_t panelW, panelH;      the panel: the clip window of the scan (TFT_eSPI clipWindow)
//   int32_t rowLo, rowHi;        panel rows [rowLo, rowHi) a write can land in (a hint; writes outside are dropped)
//   void pixel(int32_t x, int32_t y, uint16_t c);
//   void hline(int32_t x, int32_t y, int32_t w, uint16_t c);
//   void vline(int32_t x, int32_t y, int32_t h, uint16_t c);
//
// ---- Licence of the ported code ------------------------------------------------------------------------------
// The routines below (cydBlend565, cydSqrtFraction, cydWedgeDistance, cydRaWedgeLine, cydRaWideLine, cydRaArc,
// cydRaSmoothArc) and the constants above them are derived from TFT_eSPI 2.5.43 by Bodmer
// (https://github.com/Bodmer/TFT_eSPI: TFT_eSPI.cpp and TFT_eSPI.h, alphaBlend / fastBlend, sqrt_fraction,
// wedgeLineDistance, drawWedgeLine, drawWideLine, drawArc, drawSmoothArc), changed as described above. That code
// is under the FreeBSD licence, reproduced here from the library's license.txt as its first condition requires:
//
//   Software License Agreement (FreeBSD License)
//
//   Copyright (c) 2023 Bodmer (https://github.com/Bodmer)
//
//   All rights reserved.
//
//   Redistribution and use in source and binary forms, with or without
//   modification, are permitted provided that the following conditions are met:
//
//   1. Redistributions of source code must retain the above copyright notice, this
//      list of conditions and the following disclaimer.
//   2. Redistributions in binary form must reproduce the above copyright notice,
//      this list of conditions and the following disclaimer in the documentation
//      and/or other materials provided with the distribution.
//
//   THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
//   ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
//   WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
//   DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
//   ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
//   (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
//   LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
//   ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
//   (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
//   SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
//
//   The views and conclusions contained in the software and documentation are those
//   of the authors and should not be interpreted as representing official policies,
//   either expressed or implied, of the FreeBSD Project.
//
// The rest of this project is MIT licensed (LICENSE); THIRD_PARTY_NOTICES.md lists this port.
#pragma once
#include <math.h>
#include <stdint.h>

// TFT_eSPI.cpp's smooth-graphics constants (the same narrowing from double).
static const float CYD_RA_PIXEL_ALPHA_GAIN = 255.0;
static const float CYD_RA_LO_ALPHA = 1.0 / 32.0;
static const float CYD_RA_HI_ALPHA = 1.0 - 1.0 / 32.0;
static const float CYD_RA_DEG2RAD = 3.14159265359 / 180.0;

// TFT_eSPI's fastBlend (TFT_eSPI.h) and alphaBlend: the same maths.
static inline uint16_t cydBlend565(uint8_t alpha, uint32_t fgc, uint32_t bgc) {
  uint32_t rxb = bgc & 0xF81F;
  rxb += ((fgc & 0xF81F) - rxb) * (alpha >> 2) >> 6;
  uint32_t xgx = bgc & 0x07E0;
  xgx += ((fgc & 0x07E0) - xgx) * alpha >> 8;
  return (uint16_t)((rxb & 0xF81F) | (xgx & 0x07E0));
}

// TFT_eSPI::sqrt_fraction: the 8 most significant fraction bits of sqrt(num).
static inline uint8_t cydSqrtFraction(uint32_t num) {
  if (num > (0x40000000)) return 0;
  uint32_t bsh = 0x00004000;
  uint32_t fpr = 0;
  uint32_t osh = 0;
  while (num > bsh) {
    bsh <<= 2;
    osh++;
  }
  do {
    uint32_t bod = bsh + fpr;
    if (num >= bod) {
      num -= bod;
      fpr = bsh + bod;
    }
    num <<= 1;
  } while (bsh >>= 1);
  return (uint8_t)(fpr >> osh);
}

static inline bool cydRaRowIn(int32_t lo, int32_t hi, int32_t y) { return y >= lo && y < hi; }

// TFT_eSPI::wedgeLineDistance.
static inline float cydWedgeDistance(float xpax, float ypay, float bax, float bay, float dr) {
  float h = fmaxf(fminf((xpax * bax + ypay * bay) / (bax * bax + bay * bay), 1.0f), 0.0f);
  float dx = xpax - bax * h, dy = ypay - bay * h;
  return sqrtf(dx * dx + dy * dy) + h * dr;
}

// TFT_eSPI::drawWedgeLine with a background colour (never the 0x00FFFFFF read-back), in panel coordinates.
template <typename S>
void cydRaWedgeLine(S& out, float ax, float ay, float bx, float by, float ar, float br, uint32_t fg_color,
                    uint32_t bg_color) {
  if ((ar < 0.0) || (br < 0.0)) return;
  if ((fabsf(ax - bx) < 0.01f) && (fabsf(ay - by) < 0.01f)) bx += 0.01f;  // Avoid divide by zero

  int32_t x0 = (int32_t)floorf(fminf(ax - ar, bx - br));
  int32_t x1 = (int32_t)ceilf(fmaxf(ax + ar, bx + br));
  int32_t y0 = (int32_t)floorf(fminf(ay - ar, by - br));
  int32_t y1 = (int32_t)ceilf(fmaxf(ay + ar, by + br));

  // clipWindow against the whole panel (viewport 0, 0, W, H; its `> W` test kept as is).
  if ((x0 >= out.panelW) || (y0 >= out.panelH)) return;
  if ((x1 < 0) || (y1 < 0)) return;
  if (x0 < 0) x0 = 0;
  if (y0 < 0) y0 = 0;
  if (x1 > out.panelW) x1 = out.panelW - 1;
  if (y1 > out.panelH) y1 = out.panelH - 1;
  // Nothing of the box lands in the sink's rows: no pixel is written, so the scan can be skipped whole.
  if (y1 < out.rowLo || y0 >= out.rowHi) return;

  int32_t ys = ay;
  if ((ax - ar) > (bx - br)) ys = by;

  float rdt = ar - br;
  float alpha = 1.0f;
  ar = (float)(ar + 0.5);

  const uint16_t bg = (uint16_t)bg_color;
  float xpax, ypay, bax = bx - ax, bay = by - ay;

  int32_t xs = x0;
  // Scan from ys down. Rows only move away from the sink's rows once past rowHi.
  for (int32_t yp = ys; yp <= y1; yp++) {
    if (yp >= out.rowHi) break;
    bool endX = false;
    ypay = yp - ay;
    for (int32_t xp = xs; xp <= x1; xp++) {
      if (endX)
        if (alpha <= CYD_RA_LO_ALPHA) break;
      xpax = xp - ax;
      alpha = ar - cydWedgeDistance(xpax, ypay, bax, bay, rdt);
      if (alpha <= CYD_RA_LO_ALPHA) continue;
      if (!endX) {
        endX = true;
        xs = xp;
      }
      if (alpha > CYD_RA_HI_ALPHA) {
        out.pixel(xp, yp, (uint16_t)fg_color);
        continue;
      }
      out.pixel(xp, yp, cydBlend565((uint8_t)(alpha * CYD_RA_PIXEL_ALPHA_GAIN), fg_color, bg));
    }
  }

  xs = x0;
  // Scan from ys - 1 up.
  for (int32_t yp = ys - 1; yp >= y0; yp--) {
    if (yp < out.rowLo) break;
    bool endX = false;
    ypay = yp - ay;
    for (int32_t xp = xs; xp <= x1; xp++) {
      if (endX)
        if (alpha <= CYD_RA_LO_ALPHA) break;
      xpax = xp - ax;
      alpha = ar - cydWedgeDistance(xpax, ypay, bax, bay, rdt);
      if (alpha <= CYD_RA_LO_ALPHA) continue;
      if (!endX) {
        endX = true;
        xs = xp;
      }
      if (alpha > CYD_RA_HI_ALPHA) {
        out.pixel(xp, yp, (uint16_t)fg_color);
        continue;
      }
      out.pixel(xp, yp, cydBlend565((uint8_t)(alpha * CYD_RA_PIXEL_ALPHA_GAIN), fg_color, bg));
    }
  }
}

// TFT_eSPI::drawWideLine: a wedge with equal round ends.
template <typename S>
void cydRaWideLine(S& out, float ax, float ay, float bx, float by, float wd, uint32_t fg_color, uint32_t bg_color) {
  cydRaWedgeLine(out, ax, ay, bx, by, (float)(wd / 2.0), (float)(wd / 2.0), fg_color, bg_color);
}

// TFT_eSPI::drawArc, smooth (anti-aliased sides), in panel coordinates; an integer centre, so it is the same at
// any origin, and the row skip only saves time.
template <typename S>
void cydRaArc(S& out, int32_t x, int32_t y, int32_t r, int32_t ir, uint32_t startAngle, uint32_t endAngle,
              uint32_t fg_color, uint32_t bg_color, bool smooth = true) {
  if (endAngle > 360) endAngle = 360;
  if (startAngle > 360) startAngle = 360;
  if (startAngle == endAngle) return;
  if (r < ir) {
    const int32_t t = r;
    r = ir;
    ir = t;
  }
  if (r <= 0 || ir < 0) return;

  if (endAngle < startAngle) {
    if (startAngle < 360) cydRaArc(out, x, y, r, ir, startAngle, 360, fg_color, bg_color, smooth);
    if (endAngle == 0) return;
    startAngle = 0;
  }

  int32_t xs = 0;
  uint8_t alpha = 0;

  uint32_t r2 = r * r;
  if (smooth) r++;
  uint32_t r1 = r * r;
  int16_t w = r - ir;
  uint32_t r3 = ir * ir;
  if (smooth) ir--;
  uint32_t r4 = ir * ir;

  uint32_t startSlope[4] = {0, 0, 0xFFFFFFFF, 0};
  uint32_t endSlope[4] = {0, 0xFFFFFFFF, 0, 0};

  const float minDivisor = 1.0f / 0x8000;

  float fabscos = fabsf(cosf(startAngle * CYD_RA_DEG2RAD));
  float fabssin = fabsf(sinf(startAngle * CYD_RA_DEG2RAD));
  uint32_t slope = (uint32_t)((fabscos / (fabssin + minDivisor)) * (float)(1UL << 16));

  if (startAngle <= 90) {
    startSlope[0] = slope;
  } else if (startAngle <= 180) {
    startSlope[1] = slope;
  } else if (startAngle <= 270) {
    startSlope[1] = 0xFFFFFFFF;
    startSlope[2] = slope;
  } else {
    startSlope[1] = 0xFFFFFFFF;
    startSlope[2] = 0;
    startSlope[3] = slope;
  }

  fabscos = fabsf(cosf(endAngle * CYD_RA_DEG2RAD));
  fabssin = fabsf(sinf(endAngle * CYD_RA_DEG2RAD));
  slope = (uint32_t)((fabscos / (fabssin + minDivisor)) * (float)(1UL << 16));

  if (endAngle <= 90) {
    endSlope[0] = slope;
    endSlope[1] = 0;
    startSlope[2] = 0;
  } else if (endAngle <= 180) {
    endSlope[1] = slope;
    startSlope[2] = 0;
  } else if (endAngle <= 270) {
    endSlope[2] = slope;
  } else {
    endSlope[3] = slope;
  }

  for (int32_t cy = r - 1; cy > 0; cy--) {
    uint32_t len[4] = {0, 0, 0, 0};
    int32_t xst[4] = {-1, -1, -1, -1};
    uint32_t dy2 = (r - cy) * (r - cy);

    while ((r - xs) * (r - xs) + dy2 >= r1) xs++;

    // The row skip: this ring row writes only panel rows yb (bottom quadrants) and yt (top quadrants).
    const int32_t yb = y - cy + r, yt = y + cy - r;
    if (!cydRaRowIn(out.rowLo, out.rowHi, yb) && !cydRaRowIn(out.rowLo, out.rowHi, yt)) continue;

    for (int32_t cx = xs; cx < r; cx++) {
      uint32_t hyp = (r - cx) * (r - cx) + dy2;
      if (hyp > r2) {
        alpha = ~cydSqrtFraction(hyp);
      } else if (hyp >= r3) {
        slope = ((r - cy) << 16) / (r - cx);
        if (slope <= startSlope[0] && slope >= endSlope[0]) {
          xst[0] = cx;
          len[0]++;
        }
        if (slope >= startSlope[1] && slope <= endSlope[1]) {
          xst[1] = cx;
          len[1]++;
        }
        if (slope <= startSlope[2] && slope >= endSlope[2]) {
          xst[2] = cx;
          len[2]++;
        }
        if (slope <= endSlope[3] && slope >= startSlope[3]) {
          xst[3] = cx;
          len[3]++;
        }
        continue;
      } else {
        if (hyp <= r4) break;
        alpha = cydSqrtFraction(hyp);
      }

      if (alpha < 16) continue;

      uint16_t pcol = cydBlend565(alpha, fg_color, bg_color);
      slope = ((r - cy) << 16) / (r - cx);
      if (slope <= startSlope[0] && slope >= endSlope[0]) out.pixel(x + cx - r, y - cy + r, pcol);  // BL
      if (slope >= startSlope[1] && slope <= endSlope[1]) out.pixel(x + cx - r, y + cy - r, pcol);  // TL
      if (slope <= startSlope[2] && slope >= endSlope[2]) out.pixel(x - cx + r, y + cy - r, pcol);  // TR
      if (slope <= endSlope[3] && slope >= startSlope[3]) out.pixel(x - cx + r, y - cy + r, pcol);  // BR
    }
    if (len[0]) out.hline(x + xst[0] - (int32_t)len[0] + 1 - r, y - cy + r, (int32_t)len[0], (uint16_t)fg_color);
    if (len[1]) out.hline(x + xst[1] - (int32_t)len[1] + 1 - r, y + cy - r, (int32_t)len[1], (uint16_t)fg_color);
    if (len[2]) out.hline(x - xst[2] + r, y + cy - r, (int32_t)len[2], (uint16_t)fg_color);
    if (len[3]) out.hline(x - xst[3] + r, y - cy + r, (int32_t)len[3], (uint16_t)fg_color);
  }

  if (startAngle == 0 || endAngle == 360) out.vline(x, y + r - w, w, (uint16_t)fg_color);
  if (startAngle <= 90 && endAngle >= 90) out.hline(x - r + 1, y, w, (uint16_t)fg_color);
  if (startAngle <= 180 && endAngle >= 180) out.vline(x, y - r + 1, w, (uint16_t)fg_color);
  if (startAngle <= 270 && endAngle >= 270) out.hline(x + r - w, y, w, (uint16_t)fg_color);
}

// TFT_eSPI::drawSmoothArc with square ends (roundEnds false, the only form the dial draws): the two end wedges,
// then the ring.
template <typename S>
void cydRaSmoothArc(S& out, int32_t x, int32_t y, int32_t r, int32_t ir, uint32_t startAngle, uint32_t endAngle,
                    uint32_t fg_color, uint32_t bg_color) {
  if (endAngle != startAngle && (startAngle != 0 || endAngle != 360)) {
    float sx = -sinf(startAngle * CYD_RA_DEG2RAD);
    float sy = +cosf(startAngle * CYD_RA_DEG2RAD);
    float ex = -sinf(endAngle * CYD_RA_DEG2RAD);
    float ey = +cosf(endAngle * CYD_RA_DEG2RAD);

    float asx = sx * ir + x;
    float asy = sy * ir + y;
    float aex = sx * r + x;
    float aey = sy * r + y;
    cydRaWedgeLine(out, asx, asy, aex, aey, (float)0.3, (float)0.3, fg_color, bg_color);

    asx = ex * ir + x;
    asy = ey * ir + y;
    aex = ex * r + x;
    aey = ey * r + y;
    cydRaWedgeLine(out, asx, asy, aex, aey, (float)0.3, (float)0.3, fg_color, bg_color);

    cydRaArc(out, x, y, r, ir, startAngle, endAngle, fg_color, bg_color);
  } else {
    cydRaArc(out, x, y, r, ir, 0, 360, fg_color, bg_color);
  }
}
