// Repainting part of a face page. Canopy, Departures and Numerals draw each feed in its own cells, so a payload that
// changed two feeds repaints two cells instead of the panel. main.cpp keeps one CydFaceShown for the frame on the
// panel and one for the new payload; cydFacePatch turns the difference into dirty rects for flushRects. The faces
// not listed here return false and render in full, as before. Checked pixel for pixel by cyd_face_patch_test.cpp.
#pragma once
#include "cyd_face.h"

struct CydFaceShown {
  uint32_t page;     // everything outside the cells that a patch cannot fix: face, size, link, count, theme, title
  uint32_t foot;     // the footer
  uint32_t cell[8];  // each feed's drawn inputs
  uint8_t n;
  uint8_t stage;     // Numerals: the plan on stage
};

// Whether the reset clock is drawn as well as printed (Canopy's sun), so its step belongs in the cell's signature.
static inline bool cydFaceHasSun(uint8_t face) { return face == CYD_FACE_CANOPY; }

// One dirty rect per changed cell; false when the page needs a full render. A changed Departures row starts to turn.
template <typename Add>
static bool cydFacePatch(uint8_t face, int scrW, int scrH, const CydFaceFeed* f, bool linkUp, const CydFaceShown& was,
                         const CydFaceShown& now, uint32_t nowMs, Add add) {
  if (face != CYD_FACE_CANOPY && face != CYD_FACE_DEPARTURES && face != CYD_FACE_NUMERALS) return false;
  if (was.page != now.page || was.n != now.n || !now.n || now.n > 8) return false;
  const CydRect box = cydFaceBox(scrW, scrH);
  const int n = now.n;
  if (was.foot != now.foot) add(CydRect{0, (int16_t)cydContentBottom(scrH), (int16_t)scrW, (int16_t)(scrH - cydContentBottom(scrH))});
  if (face == CYD_FACE_DEPARTURES) cydFlapsStart(box, f, n, linkUp, nowMs);
  const CydNumeralsPlan p = cydNumeralsPlan(box, n);
  if (face == CYD_FACE_NUMERALS && (n == 1 || was.stage != now.stage || was.cell[now.stage] != now.cell[now.stage])) {
    if (n == 1) return false;  // its strip follows the windows; the device pins one feed to its detail page anyway
    add(p.stage);
  }
  for (int i = 0; i < n; i++) {
    const bool changed = was.cell[i] != now.cell[i];
    if (face == CYD_FACE_CANOPY && changed) add(cydCanopyCell(box, n, i).cell);
    if (face == CYD_FACE_DEPARTURES && changed) add(cydBoardRow(box, n, i).row);
    if (face == CYD_FACE_NUMERALS && (changed || (was.stage != now.stage && (i == was.stage || i == now.stage))))
      add(cydNumeralsItem(p, i));
  }
  return true;
}
