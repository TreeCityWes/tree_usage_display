/**
 * Canopy on the CYD, a mirror of firmware/include/cyd_face_canopy.h (which documents the grammar). Both print
 * firmware/tests/golden/face_canopy.txt; change both together.
 */
import { etaFit, etaKey, etaShort } from "@/lib/roster-layout";
import { cydFaceCell, cydFaceGrid, type CydFaceGrid, type CydRect } from "@/lib/cyd-face";
import {
  clampPct, CydScene, idiv, INK, isBal, kitDisc, kitEta, kitEtaInk, kitFigure, kitFit, kitLead, kitLevelInk, kitLevelMark, kitMuted, kitNext, kitOut, kitPct,
  kitStateWord, kitText, kitWidth, L, M, S, SUN_STEPS, sunStep, XN, type KitFeed,
} from "@/lib/cyd-faces/kit";

const GAP = 4;
const PITCH = 14;

const PUFF: readonly (readonly (readonly [number, number, number])[])[] = [
  [
    [16, 47, 7], [22, 50, 7], [13, 38, 7], [35, 52, 7], [42, 50, 8], [38, 38, 8], [27, 44, 8], [31, 30, 8], [24, 32, 8],
    [43, 42, 8], [51, 39, 7], [21, 40, 8], [38, 31, 7], [35, 45, 8], [17, 33, 8], [46, 33, 8], [28, 52, 8], [13, 43, 8],
    [49, 47, 7], [30, 37, 8],
  ],
  [
    [35, 47, 4], [29, 45, 5], [36, 40, 5], [37, 27, 6], [24, 33, 5], [18, 22, 6], [28, 28, 6], [31, 17, 7], [32, 34, 5],
    [22, 17, 7], [40, 18, 7], [26, 22, 6], [44, 26, 6], [21, 27, 6], [40, 34, 5], [27, 39, 5], [47, 18, 7], [15, 17, 7],
    [32, 52, 4], [33, 23, 6],
  ],
  [
    [35, 53, 7], [38, 48, 7], [27, 49, 7], [32, 47, 7], [28, 23, 6], [36, 23, 6], [39, 38, 7], [33, 27, 7], [38, 32, 7],
    [26, 32, 7], [34, 36, 7], [32, 41, 7], [26, 37, 7], [27, 27, 7], [38, 27, 7], [26, 43, 7], [32, 20, 6], [38, 43, 7],
    [30, 55, 7], [31, 32, 7],
  ],
  [
    [21, 44, 6], [29, 50, 6], [12, 44, 5], [40, 42, 6], [37, 45, 6], [41, 49, 6], [26, 46, 6], [32, 46, 6], [18, 49, 6],
    [50, 44, 6], [29, 42, 6], [47, 49, 6], [17, 44, 6], [36, 50, 6], [24, 41, 6], [44, 43, 6], [24, 50, 6], [54, 46, 5],
    [11, 48, 5], [34, 42, 6],
  ],
];
const LIMB: readonly (readonly (readonly [number, number, number, number, number])[])[] = [
  [
    [32, 0, 32, 24, 6], [32, 14, 14, 35, 3], [33, 16, 50, 36, 3], [32, 22, 23, 48, 3], [33, 22, 41, 50, 3],
    [17, 31, 7, 38, 2], [47, 32, 58, 40, 2], [26, 40, 17, 50, 2], [38, 42, 48, 50, 2], [32, 24, 32, 56, 2],
  ],
  [
    [32, 0, 32, 58, 4], [32, 12, 14, 18, 2], [32, 12, 50, 18, 2], [32, 21, 18, 27, 2], [32, 21, 46, 27, 2],
    [32, 30, 22, 36, 2], [32, 30, 42, 36, 2], [32, 39, 26, 44, 2], [32, 39, 38, 44, 2],
  ],
  [
    [32, 0, 32, 60, 4], [32, 10, 23, 28, 2], [32, 13, 41, 31, 2], [32, 22, 23, 40, 2], [32, 25, 41, 43, 2],
    [32, 34, 25, 50, 2], [32, 37, 39, 53, 2],
  ],
  [
    [32, 0, 30, 20, 5], [30, 18, 11, 44, 3], [31, 18, 51, 44, 3], [21, 31, 25, 48, 2], [41, 31, 37, 48, 2],
    [14, 40, 5, 47, 2], [48, 40, 59, 47, 2], [30, 20, 31, 48, 2],
  ],
];
const LEAF = [[-5, -5], [0, -6], [-6, 0], [-1, -1], [3, -3]] as const;
const TUFT = [[-4, 2], [4, 1], [0, -4]] as const;

export type CanopyCydCell = {
  cell: CydRect;
  size: number;
  cx: number;
  ground: number;
  /** 0 M, 1 L, 2 figure. */
  numKind: number;
  numX: number;
  numY: number;
  numW: number;
  numH: number;
  nameY: number;
  nameBig: boolean;
  lineX: number;
  lineY: number;
  lineW: number;
  lines: number;
};

export function canopyGrid(box: CydRect, n: number): CydFaceGrid {
  const g = cydFaceGrid(box, n, GAP);
  if (n !== 3) return g;
  const land = box.w > box.h;
  const cols = land ? 3 : 1;
  const rows = land ? 1 : 3;
  return { cols, rows, gap: GAP, cellW: idiv(box.w - (cols - 1) * GAP, cols), cellH: idiv(box.h - (rows - 1) * GAP, rows) };
}

export function canopyCell(box: CydRect, n: number, i: number): CanopyCydCell {
  const cell = cydFaceCell(box, canopyGrid(box, n), i);
  const { x, y, w, h } = cell;
  if (w * 4 >= h * 5) {
    const nameBig = h >= 110;
    const up = h - (nameBig ? 17 : 11) - 8;
    const size = Math.min(up - 1, w - 70);
    const numX = x + size + 3;
    const numW = x + w - 2 - numX;
    const numKind = up >= 90 && numW >= 100 ? 2 : 1;
    const numH = numKind === 2 ? 46 : 27;
    const lines = Math.min(4, idiv(up - numH - 3, PITCH));
    const numY = y + Math.max(0, idiv(up - numH - 3 - lines * PITCH, 2));
    return {
      cell, size, cx: x + 1 + idiv(size, 2), ground: y + up, numKind, numX, numY, numW, numH,
      nameY: y + up + 6, nameBig, lineX: numX, lineY: numY + numH + 3, lineW: numW, lines,
    };
  }
  const nameBig = w >= 150;
  const nameH = nameBig ? 17 : 11;
  const tall = h >= 110;
  const numKind = !tall ? 0 : w >= 150 ? 2 : 1;
  const numH = numKind === 0 ? 17 : numKind === 1 ? 27 : 46;
  const base = 6 + nameH + 5 + numH + (tall ? 5 : 2);
  const size = Math.min(w - 2, h - base - 1 - (tall ? PITCH : 0));
  const lines = tall ? Math.min(4, idiv(h - size - 1 - base, PITCH)) : 0;
  const ground = y + h - base - lines * PITCH;
  const numY = ground + 6 + nameH + 5;
  return {
    cell, size, cx: x + idiv(w, 2), ground, numKind, numX: x + 3, numY, numW: w - 6, numH,
    nameY: ground + 6, nameBig, lineX: x + 3, lineY: numY + numH + 5, lineW: w - 6, lines,
  };
}

function limb(d: CydScene, x0: number, y0: number, x1: number, y1: number, w: number, ink: number): void {
  const dx = x1 - x0;
  const up = y0 - y1;
  const run = Math.abs(dx);
  const half = idiv(w, 2);
  if (up >= run) {
    let from = 0;
    let at = x0;
    for (let k = 1; k <= up + 1; k += 1) {
      const px = k <= up && up > 0 ? x0 + idiv(dx * k, up) : at + 1;
      if (px === at) continue;
      d.fill(at - half, y0 - k + 1, w, k - from, ink);
      from = k;
      at = px;
    }
    return;
  }
  let from = 0;
  let at = y0;
  for (let k = 1; k <= run + 1; k += 1) {
    const py = k <= run ? y0 - idiv(up * k, run) : at + 1;
    if (py === at) continue;
    d.fill(dx >= 0 ? x0 + from : x0 - k + 1, at - half, k - from, w, ink);
    from = k;
    at = py;
  }
}

/** cydCanopySpecies: 0 oak, 1 pine, 2 poplar, 3 acacia, from the name. */
export function canopySpecies(name: string): number {
  let h = 0;
  for (const ch of name) h = (Math.imul(h, 7) + ch.charCodeAt(0)) >>> 0;
  return (h >>> 8) & 3;
}

function tree(d: CydScene, c: CanopyCydCell, species: number, fallen: number, bark: number, leaf: number): void {
  const s = c.size;
  const left = c.cx - idiv(s, 2);
  const foot = c.ground - 1;
  const u = (v: number) => idiv(v * s, 64);
  for (const l of LIMB[species]) limb(d, left + u(l[0]), foot - u(l[1]), left + u(l[2]), foot - u(l[3]), Math.max(1, u(l[4])), bark);
  const mid = d.blend(176, leaf, INK.bg);
  const far = d.blend(112, leaf, INK.bg);
  const shade = d.day ? leaf : far;
  const light = d.day ? far : leaf;
  const puffs = PUFF[species].slice(fallen).map((p) => ({ r: Math.max(2, u(p[2])), x: left + u(p[0]), y: foot - u(p[1]) }));
  for (const top of [false, true]) {
    for (const { r, x, y } of puffs) {
      const e = Math.max(1, idiv(r, 4));
      const tone = top ? mid : shade;
      const ox = top ? x - idiv(e, 2) : x + idiv(e, 2);
      const oy = top ? y - idiv(e, 2) : y + idiv(e, 2);
      const rr = top ? r - e : r;
      if (s < 64) kitDisc(d, ox, oy, rr, tone);
      else for (const t of TUFT) kitDisc(d, ox + idiv(t[0] * r, 8), oy + idiv(t[1] * r, 8), idiv(rr * 5, 8), tone);
    }
  }
  const leafW = Math.max(2, idiv(s, 28));
  const leafH = Math.max(1, idiv(s, 45));
  puffs.forEach(({ r, x, y }, j) => {
    for (let k = (fallen + j) & 1; k < 5; k += 1) d.fill(x + idiv(LEAF[k][0] * r, 8), y + idiv(LEAF[k][1] * r, 8), leafW, leafH, light);
  });
  const fleck = Math.min(3, Math.max(2, idiv(s, 26)));
  const each = 1 + idiv(s, 70);
  for (let i = 0; i < fallen * each; i += 1) {
    d.fill(left + 2 + idiv(((i * 37 + species * 11) % 61) * (s - fleck - 2), 61), c.ground - fleck + (i & 1), fleck, fleck, mid);
  }
}

function seedling(d: CydScene, c: CanopyCydCell, ink: number): void {
  const u = Math.max(3, idiv(c.size, 12));
  d.fill(c.cx, c.ground - 3 * u, Math.max(1, idiv(u, 2)), 3 * u, ink);
  kitDisc(d, c.cx - u, c.ground - 3 * u, u - 1, ink);
  kitDisc(d, c.cx + u + 1, c.ground - 3 * u - idiv(u, 2), u - 1, ink);
}

function ground(d: CydScene, cell: CydRect, y: number, sun: number, muted: boolean): void {
  d.fill(cell.x, y + 2, cell.w, cell.y + cell.h - y - 2, INK.panel);
  d.fill(cell.x, y, cell.w, 2, INK.line);
  if (sun < 0) return;
  const r = cell.h >= 110 ? 3 : 2;
  const x = cell.x + r + 1 + idiv((cell.w - 2 * r - 3) * sun, SUN_STEPS);
  d.fill(x, y, cell.x + cell.w - x, 2, INK.dim);
  kitDisc(d, x, y + 1, r + 1, INK.bg);
  kitDisc(d, x, y + 1, r, muted ? INK.dim : INK.accent);
}

function number(d: CydScene, c: CanopyCydCell, pct: number, lv: number, num: number, mark: number): number {
  const digits = String(kitPct(pct));
  const sign = kitWidth(S, "%");
  let x = c.numX;
  let kind = c.numKind;
  if (kind === 1 && kitWidth(L, digits) + 2 + sign > c.numW) kind = 0;
  if (kind === 2) {
    const n = digits.length;
    const w = Math.min(28, idiv(c.numW - sign - 3 - 3 * n, n));
    for (const ch of digits) {
      const gw = ch === "1" ? idiv(w * 3, 4) : w;
      kitFigure(d, XN, ch, x, c.numY, gw, c.numH, num);
      x += gw + 3;
    }
  } else {
    const f = kind ? L : M;
    kitText(d, f, digits, x, c.numY + idiv(c.numH - f.cap, 2), num);
    x += kitWidth(f, digits) + 2;
  }
  if (kind === 0) {
    const y = c.numY + idiv(c.numH - 17, 2);
    kitText(d, S, "%", x, y + 6, num);
    x += sign + 2;
    if (lv) {
      kitLevelMark(d, lv, x, y + 7, 9, mark);
      x += 11;
    }
    return x;
  }
  kitText(d, S, "%", x, c.numY, num);
  kitLevelMark(d, lv, x, c.numY + c.numH - 11, 11, mark);
  return x + sign + 2;
}

function drawFeed(d: CydScene, c: CanopyCydCell, f: KitFeed): void {
  const w = kitLead(f);
  const muted = kitMuted(f, d.linkUp);
  const quiet = INK.dim;
  const text = d.linkUp ? INK.text : INK.dim;
  const code = muted ? INK.dim : INK.accent;
  ground(d, c.cell, c.ground, w && !isBal(w) ? sunStep(w.k, w.resetMin) : -1, muted);

  if (!f.w.length) seedling(d, c, quiet);
  else {
    tree(d, c, canopySpecies(f.name), w ? idiv(clampPct(w.pct), 5) : 0, muted ? INK.line : INK.dim, w ? kitLevelInk(w.lv, muted) : quiet);
  }

  const nameW = c.cell.w - 2;
  const cap = c.nameBig ? M.cap : S.cap;
  const name = c.nameBig && kitWidth(M, f.name) <= nameW ? M : S;
  const shown = kitFit(name, f.name, nameW);
  kitText(d, name, shown, c.cell.x + 2, c.nameY + idiv(cap - name.cap, 2), text);

  // On one row with it the run-out's words stand in for the level mark, whose room they need.
  const runs = w !== null && kitEta(f) !== "";
  let end = c.numX;
  if (w) end = number(d, c, w.pct, muted || (runs && !c.lines) ? 0 : w.lv, muted ? quiet : w.lv ? kitLevelInk(w.lv, false) : text, kitLevelInk(w.lv, muted));
  else kitText(d, M, f.w.length ? "IDLE" : "--", c.numX, c.numY + idiv(c.numH - 17, 2), quiet);

  const state = kitStateWord(f.state);
  const next = kitNext(f, w);
  const measure = (t: string) => kitWidth(S, t);
  const etaInk = kitEtaInk(f, d.linkUp);
  if (!c.lines) {
    const room = c.numX + c.numW - end - 2;
    if (runs) {
      // How long is left is the one form that fits beside every number, so a page never mixes it with clock times.
      // Another window's code always stays, or its time would read as the number's own.
      const key = etaKey(f.eta);
      const left = kitOut(f);
      let eta = [key, "OUT", left].filter(Boolean).join(" ");
      if (left && measure(eta) > room) eta = key ? `${key} ${left}` : "OUT";
      if (measure(eta) <= room) kitText(d, S, eta, c.numX + c.numW - measure(eta), c.numY + idiv(c.numH - 17, 2) + 6, etaInk);
      return;
    }
    let note = state || next;
    if (note[0] === "$") note = kitFit(S, next, room);
    const nw = kitWidth(S, note);
    if (note && nw <= room) kitText(d, S, note, c.numX + c.numW - nw, c.numY + idiv(c.numH - 17, 2) + 6, quiet);
    return;
  }
  let row = 0;
  const line = (a: string, ai: number, b: string, bi: number) => {
    if (row >= c.lines) return;
    const y = c.lineY + PITCH * row;
    const aw = a ? kitWidth(S, a) + 5 : 0;
    kitText(d, S, a, c.lineX, y, ai);
    kitText(d, S, kitFit(S, b, c.lineW - aw), c.lineX + aw, y, bi);
    row += 1;
  };
  if (state) line("", quiet, state, quiet);
  // The run-out takes its own line, or the reset's where there is none to spare. The lead's code goes in front of it if
  // it fits; another window's code always stays.
  const swap = runs && c.lines <= f.w.length;
  const own = swap && f.eta.startsWith("OUT ") && measure(w.k) + 5 + measure(etaShort(f.eta)) <= c.lineW ? w.k : "";
  if (runs) line(own, code, own ? etaShort(f.eta) : etaFit(f.eta, c.lineW, measure), etaInk);
  if (w && !swap) line(w.k, code, next, quiet);
  for (const o of f.w) {
    if (o === w) continue;
    line(o.k, code, o.idle ? "IDLE" : `${kitPct(o.pct)}%`, o.idle || muted ? quiet : o.lv ? kitLevelInk(o.lv, false) : text);
  }
}

/** cydFaceCanopy. */
export function drawCanopy(d: CydScene, box: CydRect, feeds: readonly KitFeed[]): void {
  const n = Math.min(8, feeds.length);
  if (n <= 0) return;
  const g = canopyGrid(box, n);
  for (let i = 0; i < g.cols * g.rows; i += 1) {
    const c = canopyCell(box, n, i);
    if (i < n) drawFeed(d, c, feeds[i]);
    else ground(d, c.cell, c.ground, -1, false);
  }
}
