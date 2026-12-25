/**
 * Orrery geometry, and the grammar of its marks.
 *
 * One dial for every plan. The outermost ring is the first plan in the key
 * beside it, the next ring in is the second, and so on; the planet on a ring
 * and the mark in the key are the same engraving.
 *
 * - **Angle** means the same thing for time and for usage: the top is the
 *   start, a full turn is the whole window, the small index at 12 o'clock is
 *   the reset. The bezel reads 25, 50 and 75 percent of either.
 * - **Planet**: how much of the window's time has gone. It comes round to the
 *   index when the window resets. Its arm is a hairline from the centre.
 * - **Ink** (the solid arc from the top): how much of the limit is used.
 * - **Planet ahead of the ink**: under pace. A dotted line joins the ink to the
 *   planet: usage still in hand at this point in the window.
 * - **Ink ahead of the planet**: over pace. The ink swells to a broad line for
 *   the stretch past the planet, as an engraver leans on the burin.
 * - **Hairlines across a ring**: one at the warn mark, a pair at the crit mark.
 * - **Ink colour** is the window's level. In the key the percent also gets a
 *   plate: outlined at warn, solid at crit, none below, so colour is never alone.
 * - **No planet**: the window has no clock to read (a balance, or a length the
 *   payload does not say). A short bar closes the ink instead.
 * - **Broken ring**: no reading yet, or no session running. Nothing is inked.
 * - **All in the dim role**: stale, tracked only, or the link is lost.
 *
 * The dial shows each plan's worst window. Opening a plan gives every window a
 * ring of its own, its planet lettered with the window's code.
 */

import { clamp } from "@/lib/faces/meridian-layout";
import { plateHeight, textW } from "@/lib/faces/reading";
import type { Box } from "@/lib/tile-layout";

export type OrreryDial = {
  cx: number;
  cy: number;
  /** Outer edge of the bezel. */
  R: number;
  /** Width of the graduated bezel, inside R. */
  band: number;
  /** Ring centrelines, outermost first. */
  rings: number[];
  pitch: number;
  /** Planet radius. */
  planet: number;
  /** Ink width, and the swollen width past the planet. */
  ink: number;
  swell: number;
  /** Clear radius inside the innermost ring. */
  hub: number;
};

/**
 * How a key cell is set: `row` puts the percent beside the name and small print;
 * `corner` gives the name the full width and the percent the lower right;
 * `stack` runs name, percent, small print down a narrow cell.
 */
export type KeyMode = "row" | "corner" | "stack";
export type OrreryKey = {
  mode: KeyMode;
  cols: number;
  cells: Box[];
  /** Radius of the plan's mark. */
  mark: number;
  nameSize: number;
  noteSize: number;
  /** Digit height of the percent. */
  digits: number;
  /** Lines of small print. */
  lines: number;
};

export type OrreryLayout = { dial: OrreryDial; key: OrreryKey };

/** A dial of radius `R` with `n` rings; `hubShare` keeps the middle clear. */
export function orreryDial(cx: number, cy: number, R: number, n: number, hubShare: number): OrreryDial {
  const count = clamp(Math.floor(n) || 0, 1, 8);
  const band = clamp(R * 0.105, 13, 28);
  const room = R - band;
  const hubMin = R * hubShare;
  // The outer ring sits 0.72 of a pitch inside the bezel and the inner one half a pitch off the hub.
  const pitch = Math.min((room - hubMin) / (count - 1 + 1.22), R * 0.24);
  const first = room - pitch * 0.72;
  const rings = Array.from({ length: count }, (_, i) => first - i * pitch);
  const planet = clamp(pitch * 0.46, 4, R * 0.062);
  return {
    cx,
    cy,
    R,
    band,
    rings,
    pitch,
    planet,
    ink: clamp(pitch * 0.25, 2.2, 6),
    swell: clamp(pitch * 0.48, 4.5, 15),
    hub: Math.max(0, rings[count - 1] - pitch / 2),
  };
}

/** The mark's radius in a key cell. */
const markFor = (nameSize: number) => clamp(nameSize * 0.55, 7, 13);

function keyFor(area: Box, n: number, cols: number, mode: KeyMode): OrreryKey & { nameRoom: number } {
  const rows = Math.ceil(n / cols);
  const gap = cols > 1 ? clamp(area.w * 0.05, 12, 32) : 0;
  const w = (area.w - gap * (cols - 1)) / cols;
  const h = Math.min(area.h / rows, 150);
  const top = area.y + (area.h - h * rows) / 2;
  const cells = Array.from({ length: n }, (_, i) => ({ x: area.x + Math.floor(i / rows) * (w + gap), y: top + (i % rows) * h, w, h }));
  const noteSize = clamp(h * 0.15, 11, 15);
  if (mode === "row") {
    const nameSize = clamp(h * 0.27, 13, 26);
    const mark = markFor(nameSize);
    const digits = plateHeight("100", Math.min(h * 0.6, 84), w * 0.44);
    const lines = clamp(Math.floor((h - 5 - nameSize * 1.1) / (noteSize * 1.35)), 0, 3);
    return { mode, cols, cells, mark, nameSize, noteSize, digits, lines, nameRoom: w * 0.56 - 2 * mark - 16 };
  }
  const nameSize = clamp(h * (mode === "corner" ? 0.2 : 0.16), 13, 22);
  const mark = markFor(nameSize);
  if (mode === "corner") {
    const under = h - 12 - nameSize * 1.25;
    const lines = clamp(Math.floor((under + 4) / (noteSize * 1.35)), 1, 3);
    return { mode, cols, cells, mark, nameSize, noteSize, digits: plateHeight("100", clamp(under / 1.4, 10, 84), w * 0.46), lines, nameRoom: w - 2 * mark - 8 };
  }
  const lines = h >= 104 ? 2 : 1;
  const left = h - 10 - nameSize * 1.25 - lines * noteSize * 1.35;
  const digits = plateHeight("100", clamp(left / 1.4, 10, 84), w);
  return { mode, cols, cells, mark, nameSize, noteSize, digits, lines, nameRoom: w - 2 * mark - 8 };
}

/** The key: one or two columns, name beside or above the percent, whichever gives the larger percent and still names the plan. */
export function orreryKey(area: Box, n: number): OrreryKey {
  const count = clamp(Math.floor(n) || 0, 1, 8);
  let best: (OrreryKey & { nameRoom: number }) | null = null;
  let bestScore = -Infinity;
  for (const cols of count > 3 ? [1, 2] : [1]) {
    for (const mode of ["row", "corner", "stack"] as const) {
      const key = keyFor(area, count, cols, mode);
      const cell = key.cells[0];
      if ((mode !== "row" && cell.h < 58) || (mode === "corner" && cell.w < 200)) continue;
      const short = Math.max(0, textW("CLAUDE API", key.nameSize) - key.nameRoom);
      // One column reads straight down the rings, so two have to earn it.
      const score = key.digits - short * 0.4 - (cols - 1) * 3 - (mode === "row" ? 0 : 2);
      if (score > bestScore) [best, bestScore] = [key, score];
    }
  }
  const { nameRoom: _room, ...key } = best!;
  void _room;
  return key;
}

/** The all-plans view: the dial to the left (landscape) or on top (portrait), the key in the rest. */
export function orreryLayout(w: number, h: number, n: number): OrreryLayout {
  const landscape = w > h;
  const gap = clamp(Math.min(w, h) * 0.07, 12, 40);
  if (landscape) {
    const side = Math.min(h, w * 0.46);
    const x = side + gap;
    return { dial: orreryDial(side / 2, h / 2, side / 2 - 3, n, 0.2), key: orreryKey({ x, y: 0, w: w - x - 2, h }, n) };
  }
  const side = Math.min(w, h * 0.47);
  const y = side + gap * 0.7;
  return { dial: orreryDial(w / 2, side / 2 + 2, side / 2 - 3, n, 0.2), key: orreryKey({ x: 0, y, w, h: h - y }, n) };
}

export type OrrerySingle = {
  dial: OrreryDial;
  head: Box;
  blocks: Box[];
  nameSize: number;
  noteSize: number;
  digits: number;
};

/** One plan: its windows as rings, a heading, and a block of words per window. */
export function orrerySingle(w: number, h: number, windows: number): OrrerySingle {
  const n = clamp(Math.floor(windows) || 0, 0, 3);
  const landscape = w > h;
  const gap = clamp(Math.min(w, h) * 0.08, 14, 44);
  const side = landscape ? Math.min(h, w * 0.44) : Math.min(w, h * 0.46);
  const dial = orreryDial(landscape ? side / 2 : w / 2, side / 2 + (landscape ? (h - side) / 2 : 2), side / 2 - 3, Math.max(1, n), 0.42);
  const area: Box = landscape ? { x: side + gap, y: 0, w: w - side - gap - 2, h } : { x: 0, y: side + gap * 0.6, w, h: h - side - gap * 0.6 };
  const headH = clamp(area.h * 0.2, 46, 84);
  const head: Box = { x: area.x, y: area.y + 4, w: area.w, h: headH };
  const roomH = area.h - headH - 4;
  const blockH = n ? Math.min(roomH / n, 150) : 0;
  const top = area.y + 4 + headH + (landscape ? (roomH - blockH * n) / 2 : 0);
  return {
    dial,
    head,
    blocks: Array.from({ length: n }, (_, i) => ({ x: area.x, y: top + i * blockH, w: area.w, h: blockH })),
    nameSize: clamp(headH * 0.42, 20, 36),
    noteSize: clamp(blockH * 0.16, 12, 16),
    digits: n ? plateHeight("100", clamp(blockH * 0.46, 14, 52), area.w * 0.4) : 14,
  };
}

/** The ring nearest a point on the dial, or -1 off the dial, so a tap on a ring opens its plan. */
export function ringAt(dial: OrreryDial, x: number, y: number): number {
  const d = Math.hypot(x - dial.cx, y - dial.cy);
  if (d > dial.R || d < dial.hub - dial.pitch * 0.5) return -1;
  let best = 0;
  dial.rings.forEach((r, i) => {
    if (Math.abs(r - d) < Math.abs(dial.rings[best] - d)) best = i;
  });
  return best;
}
