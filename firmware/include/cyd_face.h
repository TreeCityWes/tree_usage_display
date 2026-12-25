// Display faces on the CYD (src/lib/faces.ts, the faces marked cyd: true). The payload's `fc` names the face;
// none, or a key this build does not draw, is classic (roster layout A). A face replaces only the roster page's
// content box: the header, the brackets, the footer and the detail pages stay classic. Pure arithmetic and
// templated draw code over a TFT_eSPI-like device, so a host test can check it (firmware/tests/cyd_face_*_test.cpp).
//
// The device D is main.cpp's BandDev (or the host's recording device): it offers exactly
//   fillRect, drawFastHLine, drawFastVLine, drawSmoothArc (square ends), drawWideLine, drawString (fonts 2 and 4),
//   setTextDatum, setTextColor(fg, bg), setTextColor(fg), textWidth(s, font), alphaBlend(a, fg, bg).
// A face draws its marks at the payload's values (no tween; the classic roster keeps the §4 tween), paints every
// pixel it owns (a full render starts from `bg` only inside the dirty strip), and stays inside its box.
#pragma once
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#include "cyd_band.h"    // CYD_*_DATUM (the faces name datums by these, never by TFT_eSPI's macros)
#include "cyd_layout.h"
#include "cyd_motion.h"  // CydRect
#include "cyd_touch.h"   // cydTouchCell

#define CYD_FACE_CLASSIC 0
#define CYD_FACE_SIGNAL_PLAN 1
#define CYD_FACE_DRAWER_METERS 2
#define CYD_FACE_FILAMENT_BAY 3
#define CYD_FACE_FLOOD 4
#define CYD_FACE_CANOPY 5
#define CYD_FACE_DEPARTURES 6
#define CYD_FACE_NUMERALS 7
#define CYD_FACE_COUNT 8

static const char* const CYD_FACE_KEYS[CYD_FACE_COUNT] = {"classic", "signal-plan", "drawer-meters", "filament-bay",
                                                          "flood",   "canopy",      "departures",    "numerals"};

// The payload's `fc` (absent for classic) to a face id; unknown keys are classic, as cydFace() in faces.ts.
static inline uint8_t cydFaceFromKey(const char* fc) {
  if (!fc || !*fc) return CYD_FACE_CLASSIC;
  for (uint8_t i = 1; i < CYD_FACE_COUNT; i++)
    if (!strcmp(fc, CYD_FACE_KEYS[i])) return i;
  return CYD_FACE_CLASSIC;
}

// ---- The box -------------------------------------------------------------------
// Inside the content band [26, H-26) and 2 px clear of the corner brackets' lines (x 0 and W-1, y 26 and H-27):
// portrait {2, 28, 236, 264}, landscape {2, 28, 316, 184}.
#define CYD_FACE_INSET 2
static inline CydRect cydFaceBox(int scrW, int scrH) {
  const int top = CYD_CONTENT_TOP + CYD_FACE_INSET;
  const int bottom = cydContentBottom(scrH) - CYD_FACE_INSET;
  return CydRect{(int16_t)CYD_FACE_INSET, (int16_t)top, (int16_t)(scrW - 2 * CYD_FACE_INSET), (int16_t)(bottom - top)};
}

// ---- Inputs --------------------------------------------------------------------
// One window as the payload sends it (parseFeeds already forced an idle window to 0 %, ok and no reset).
struct CydFaceWin {
  const char* k;     // "5H", "W", "M", "BAL", "H"
  int pct;           // may exceed 100: clamp the mark, print the real number
  uint8_t lv;        // 0 ok, 1 warn, 2 crit
  long resetMin;     // minutes to reset, -1 none
  const char* disp;  // dollar text ("$9.60"), "" none
  bool idle;         // empty mark, the word `idle` in dim, never the worst window
};

// One feed. `dial` is the worst live window (cydRaDialWindow: highest percent among windows that are not idle),
// -1 for a waiting feed or one whose every window is idle. Lead with it, as the classic roster and phone faces do.
struct CydFaceFeed {
  const char* name;  // ASCII, upper case, at most 19 characters
  uint8_t state;     // CYD_STATE_NONE / WAITING (no windows) / STALE / TRACKED
  uint8_t nW;        // 0..3
  int16_t wa, ca;    // warn and crit thresholds, percent (ticks, where the face has a scale)
  const char* pd;    // the worst window's dollar text, "" none
  const char* eta;   // "OUT ~3:40PM", "" none
  int8_t dial;
  CydFaceWin w[3];
  bool login;
  const char* runwayKey;
  long runwayMin;  // 0 = full now, absent key = no forecast for this feed
  uint8_t ol;      // how the forecast goes: 0 it lasts, 1 it only just lasts or runs out later on, 2 out within a day
  long em;         // minutes until the run-out in `eta`, -1 none
};

// The panel's nine roles in RGB565, plus `unlit` (line at alpha 96 over bg: an empty cell or segment).
// linkUp false: the link is lost and the frame is last-known, so every mark and text goes `dim` (no level colour).
struct CydFaceInk {
  uint16_t bg, panel, line, dim, text, glow, accent, warn, crit, unlit;
  bool linkUp;
};

// ---- Shared helpers (both sides: src/lib/cyd-face.ts mirrors these) ---------------
// A stale or tracked feed, or any feed while the link is lost: values draw `dim` (main.cpp marksMuted).
static inline bool cydFaceMuted(const CydFaceFeed& f, const CydFaceInk& ink) {
  return !ink.linkUp || f.state == CYD_STATE_STALE || f.state == CYD_STATE_TRACKED;
}
// The level colour (glow / warn / crit), or `dim` when muted.
static inline uint16_t cydFaceLevelInk(const CydFaceInk& ink, uint8_t lv, bool muted) {
  if (muted) return ink.dim;
  return lv >= 2 ? ink.crit : lv == 1 ? ink.warn : ink.glow;
}
// Text ink: `text`, or `dim` while the link is lost.
static inline uint16_t cydFaceTextInk(const CydFaceInk& ink) { return ink.linkUp ? ink.text : ink.dim; }
// The run-out to print in the reset's place ("" none): only a live reading has one. Red within a day, else amber.
static inline const char* cydFaceEta(const CydFaceFeed& f) { return f.eta && f.state == CYD_STATE_NONE ? f.eta : ""; }
static inline uint16_t cydFaceEtaInk(const CydFaceInk& ink, const CydFaceFeed& f) {
  return !ink.linkUp ? ink.dim : f.ol >= 2 ? ink.crit : ink.warn;
}
// What a lamp shows: the worse of how full the lead window is and how it is going.
static inline uint8_t cydFaceLamp(const CydFaceFeed& f) {
  const uint8_t lv = f.dial >= 0 && f.dial < f.nW ? f.w[f.dial].lv : 0, go = f.ol ? f.ol : *cydFaceEta(f) ? 1 : 0;
  return lv > go ? lv : go;
}
// A percent clamped for a mark: [0, 100].
static inline int cydFaceClampPct(int pct) { return pct < 0 ? 0 : pct > 100 ? 100 : pct; }

// Grid of n cells (0..8) in box: 1 feed one cell; 2 side by side (landscape) or stacked (portrait); 3-4 a 2x2;
// 5-6 3x2 landscape / 2x3 portrait; 7-8 4x2 landscape / 2x4 portrait. gap px between cells. Cells fill the box
// row-major; the last row may be short (its cells keep the grid's width, left-aligned).
struct CydFaceGrid {
  uint8_t cols, rows;
  int16_t cellW, cellH, gap;
};
static inline CydFaceGrid cydFaceGrid(const CydRect& box, int n, int gap) {
  const bool land = box.w > box.h;
  int cols = 1, rows = 1;
  if (n <= 1) cols = rows = 1;
  else if (n == 2) { cols = land ? 2 : 1; rows = land ? 1 : 2; }
  else if (n <= 4) cols = rows = 2;
  else if (n <= 6) { cols = land ? 3 : 2; rows = land ? 2 : 3; }
  else { cols = land ? 4 : 2; rows = land ? 2 : 4; }
  CydFaceGrid g;
  g.cols = (uint8_t)cols;
  g.rows = (uint8_t)rows;
  g.gap = (int16_t)gap;
  g.cellW = (int16_t)((box.w - (cols - 1) * gap) / cols);
  g.cellH = (int16_t)((box.h - (rows - 1) * gap) / rows);
  return g;
}
static inline CydRect cydFaceCell(const CydRect& box, const CydFaceGrid& g, int i) {
  const int c = i % g.cols, r = i / g.cols;
  return CydRect{(int16_t)(box.x + c * (g.cellW + g.gap)), (int16_t)(box.y + r * (g.cellH + g.gap)), g.cellW, g.cellH};
}

// Faces. Each draws every feed of f[0..n) into box. n is 0..8 (main.cpp shows NO FEEDS itself for 0).
#include "cyd_face_signal_plan.h"
#include "cyd_face_drawer_meters.h"
#include "cyd_face_filament_bay.h"
#include "cyd_face_flood.h"
#include "cyd_face_canopy.h"
#include "cyd_face_departures.h"
#include "cyd_face_numerals.h"

template <typename D>
void cydFaceDraw(uint8_t face, D& dev, const CydRect& box, const CydFaceFeed* f, int n, const CydFaceInk& ink) {
  switch (face) {
    case CYD_FACE_SIGNAL_PLAN: cydFaceSignalPlan(dev, box, f, n, ink); break;
    case CYD_FACE_DRAWER_METERS: cydFaceDrawerMeters(dev, box, f, n, ink); break;
    case CYD_FACE_FILAMENT_BAY: cydFaceFilamentBay(dev, box, f, n, ink); break;
    case CYD_FACE_FLOOD: cydFaceFlood(dev, box, f, n, ink); break;
    case CYD_FACE_CANOPY: cydFaceCanopy(dev, box, f, n, ink); break;
    case CYD_FACE_DEPARTURES: cydFaceDepartures(dev, box, f, n, ink); break;
    case CYD_FACE_NUMERALS: cydFaceNumerals(dev, box, f, n, ink); break;
    default: break;
  }
}

// The feed under a tap at panel pixel (x, y), or -1. A face not laid out by cydFaceGrid has a case here, and in
// cydFaceHit in src/lib/cyd-face.ts. stage: the plan Numerals shows large (cydNumeralsStage), which its stage opens.
static inline int cydFaceHit(uint8_t face, const CydRect& box, int n, int x, int y, int stage = -1) {
  if (n > 8) n = 8;
  CydFaceGrid g = cydFaceGrid(box, n, 0);
  if (face == CYD_FACE_CANOPY) g = cydCanopyGrid(box, n);
  if (face == CYD_FACE_DEPARTURES) g.cols = 1, g.rows = (int16_t)n;
  if (face == CYD_FACE_NUMERALS && n > 0) {
    const CydNumeralsPlan p = cydNumeralsPlan(box, n);
    if (y < p.strip.y) return stage;
    return cydTouchCell(x, y, p.strip.x, p.strip.y, p.cols * p.cellW, p.strip.h, p.cols, p.rows, n);
  }
  return cydTouchCell(x, y, box.x, box.y, box.w, box.h, g.cols, g.rows, n);
}
