/**
 * Departures on the CYD, a mirror of firmware/include/cyd_face_departures.h (which documents the grammar and the
 * motion). Both print firmware/tests/golden/face_departures.txt, turning flaps included; change both together.
 */
import type { CydRect } from "@/lib/cyd-face";
import {
  clampInt, CydScene, glyphOf, idiv, INK, kitDisc, kitEta, kitEtaInk, kitFitCells, kitGlyph, kitInkW, kitLead, kitLevelInk, kitLevelMark, kitMoneyCells,
  kitMuted, kitNext, kitOut, kitPct, kitStateWord, kitText, kitWidth, L, M, S, XN, type KitFeed,
} from "@/lib/cyd-faces/kit";
import { etaKey } from "@/lib/roster-layout";

export const FLAP_STEP_MS = 33;
const FLIPS = 3;
export const FLAP_ROW_MS = 99;
const BOARD_CELLS = 41;
const NAME = 0;
const WIN = 1;
const NEXT = 2;
const STATUS = 3;
const PCT = 4;
const FIRST = [0, 19, 22, 29, 38] as const;
const DRUM = " ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789$.,:~+-/&()";
const DIGIT_DRUM = " 0123456789-";

/** kind: 0 S, 1 M, 2 L, 3 figure. cells 0: the row has no such group. */
export type FlapGroup = { x: number; y: number; cells: number; w: number; h: number; gap: number; kind: number; first: number };
export type BoardRow = {
  row: CydRect;
  g: FlapGroup[];
  markX: number;
  markY: number;
  signX: number;
  signY: number;
  noteX: number;
  noteY: number;
  noteW: number;
  notes: number;
};

function flapGroup(group: number, kind: number, x: number, y: number, cells: number): FlapGroup {
  return { x, y, cells, w: [10, 15, 18][kind], h: [15, 23, 31][kind], gap: 1, kind, first: FIRST[group] };
}
const groupW = (g: FlapGroup): number => (g.cells ? g.cells * (g.w + g.gap) - g.gap : 0);

/** cydBoardRow. */
export function boardRow(box: CydRect, n: number, i: number): BoardRow {
  const { x, w } = box;
  const y0 = box.y + idiv(i * box.h, n);
  const y1 = box.y + idiv((i + 1) * box.h, n);
  const rh = idiv(box.h, n);
  const sign = 11;
  const land = box.w > box.h;
  const none: FlapGroup = { x: 0, y: 0, cells: 0, w: 0, h: 0, gap: 0, kind: 0, first: 0 };
  const g = [none, none, none, none, none];
  const base = { row: { x, y: y0, w, h: y1 - y0 }, g, noteX: 0, noteY: 0, noteW: 0, notes: 0 };
  if (land && rh < 34) {
    const y = y0 + idiv(rh - 21, 2);
    const s = y + 3;
    g[NAME] = flapGroup(NAME, 0, x, s, 11);
    g[NEXT] = flapGroup(NEXT, 0, x + 216, s, 4);
    g[STATUS] = flapGroup(STATUS, 0, x + 135, s, 7);
    g[PCT] = { x: x + 262, y, cells: 3, w: 13, h: 21, gap: 1, kind: 1, first: FIRST[PCT] };
    return { ...base, markX: x + 124, markY: s + 3, signX: x + 305, signY: y + 2 };
  }
  if (rh < 60) {
    const note = rh >= 47;
    const y = y0 + idiv(rh - 31 - (note ? 13 : 0), 2);
    const px = x + w - sign - 2 - 56;
    g[NAME] = flapGroup(NAME, 0, x, y, land ? 18 : 15);
    if (land) g[WIN] = flapGroup(WIN, 0, px - 4 - 32, y, 3);
    g[STATUS] = flapGroup(STATUS, 0, x + 11, y + 16, 9);
    g[NEXT] = land ? flapGroup(NEXT, 0, px - 4 - 76, y + 16, 7) : flapGroup(NEXT, 0, px - 3 - 43, y + 16, 4);
    g[PCT] = flapGroup(PCT, 2, px, y, 3);
    const o = { ...base, markX: x, markY: y + 16 + 3, signX: px + 58, signY: y + 3 };
    return note ? { ...o, noteX: x + 1, noteY: y + 34, noteW: w - 2, notes: 1 } : o;
  }
  const pad = rh < 66 ? 0 : rh < 90 ? 2 : 4;
  const room = rh - 2 * pad - 26;
  let pct = flapGroup(PCT, 2, 0, 0, 3);
  if (room >= 46) {
    const cap = Math.min(Math.min(room - 10, 64), idiv((idiv(w - sign - 3 - 112, 3) - 8) * 10, 6));
    pct = { x: 0, y: 0, cells: 3, w: idiv(cap * 6, 10) + 6, h: cap + 10, gap: 2, kind: 3, first: FIRST[PCT] };
  }
  const y = y0 + Math.max(pad, idiv(rh - 26 - Math.max(pct.h, 64), 2));
  const lower = y + 26;
  g[NAME] = flapGroup(NAME, 1, x, y, Math.min(19, idiv(w + 1, 16)));
  pct = { ...pct, y: lower, x: x + w - sign - 2 - groupW(pct) };
  g[PCT] = pct;
  g[STATUS] = flapGroup(STATUS, 0, x + 11, lower, 9);
  const left = pct.x - 3 - x;
  let next = lower + 18;
  if (left >= 164) {
    const cells = left >= 197 ? 7 : 4;
    g[NEXT] = flapGroup(NEXT, 0, x + left - (cells * 11 - 1), lower, cells);
  } else {
    g[WIN] = flapGroup(WIN, 0, x, next, 3);
    g[NEXT] = flapGroup(NEXT, 0, x + 37, next, Math.min(7, idiv(left - 37 + 1, 11)));
    next += 18;
  }
  return {
    ...base, signX: x + w - sign, signY: lower + 3, markX: x, markY: lower + 3,
    noteX: x + 1, noteY: next + 1, noteW: left - 1, notes: Math.min(3, idiv(y0 + rh - next + 1, 14)),
  };
}

// ---------------------------------------------------------------- what the board says

type Mark = "disc" | "triangle" | "diamond" | "barred" | "ring";
/** tone: 0 ok, 1 warn, 2 crit, 3 quiet. */
export function boardStatus(f: KitFeed, linkUp: boolean, cells: number): { word: string; mark: Mark; tone: number } {
  const w = kitLead(f);
  if (!f.w.length) return { word: "WAITING", mark: "ring", tone: 3 };
  if (!linkUp) return { word: "NO LINK", mark: "ring", tone: 3 };
  const state = kitStateWord(f.state);
  if (state) return { word: state, mark: "ring", tone: 3 };
  if (!w) return { word: "IDLE", mark: "ring", tone: 3 };
  if (w.pct >= 100) return { word: "CLOSED", mark: "barred", tone: 2 };
  if (kitOut(f)) {
    const key = etaKey(f.eta);
    const known = ["H", "5H", "D", "W", "M"].includes(key);
    return { word: !known ? "OUT IN" : cells >= 9 ? `${key} OUT IN` : `${key} OUT`, mark: f.ol >= 2 ? "diamond" : "triangle", tone: f.ol >= 2 ? 2 : 1 };
  }
  if (w.lv >= 2) return { word: cells >= 9 ? "LAST CALL" : "CLOSING", mark: "diamond", tone: 2 };
  if (w.lv === 1 || kitEta(f)) return { word: "BUSY", mark: "triangle", tone: 1 };
  return { word: "ON TIME", mark: "disc", tone: 0 };
}

/** The row's 41 characters, group by group (cydBoardText). */
export function boardText(b: BoardRow, f: KitFeed, linkUp: boolean): string {
  const row = Array<string>(BOARD_CELLS).fill(" ");
  const put = (g: FlapGroup, s: string, right: boolean) => {
    if (!g.cells) return;
    const cut = s.slice(0, g.cells);
    const at = g.first + (right ? g.cells - cut.length : 0);
    [...cut].forEach((ch, i) => (row[at + i] = ch));
  };
  const w = kitLead(f);
  put(b.g[NAME], kitFitCells(f.name, b.g[NAME].cells), false);
  if (w) put(b.g[WIN], w.k, false);
  let next = (w && w.pct < 100 && kitOut(f)) || kitNext(f, w);
  if (next[0] === "$") next = kitMoneyCells(next, b.g[NEXT].cells);
  if (next.length <= b.g[NEXT].cells) put(b.g[NEXT], next, true);
  put(b.g[STATUS], boardStatus(f, linkUp, b.g[STATUS].cells).word, false);
  put(b.g[PCT], w ? String(kitPct(w.pct)) : "--", true);
  return row.join("");
}

// ---------------------------------------------------------------- turning

/** phase: 0 upper leaf edge-on, 1 lower leaf edge-on, 2 at rest on `to`. */
export type Flap = { from: string; to: string; phase: number };

export function flapTurns(drum: string, was: string, to: string): number {
  if (was === to) return 0;
  const a = drum.indexOf(was);
  const b = drum.indexOf(to);
  if (b < 0) return 1;
  return Math.min(a < 0 ? drum.length : (b - a + drum.length) % drum.length, FLIPS);
}
function flapChar(drum: string, to: string, turns: number, k: number): string {
  const b = drum.indexOf(to);
  return b < 0 ? to : drum[(b - (turns - 1 - k) + drum.length) % drum.length];
}
/** cydFlapAt: the cell `ms` after its row began to turn. */
export function flapAt(drum: string, was: string, to: string, ms: number): Flap {
  const turns = flapTurns(drum, was, to);
  if (!turns) return { from: to, to, phase: 2 };
  if (ms < 0) return { from: was, to: was, phase: 2 };
  const step = idiv(ms, FLAP_STEP_MS);
  if (step >= 3 * turns) return { from: to, to, phase: 2 };
  const k = idiv(step, 3);
  return { from: k ? flapChar(drum, to, turns, k - 1) : was, to: flapChar(drum, to, turns, k), phase: step % 3 };
}
/** How long a board of n rows can take to settle. */
export const flapsMs = (n: number): number => (n - 1) * FLAP_ROW_MS + 3 * FLIPS * FLAP_STEP_MS;

// ---------------------------------------------------------------- drawing

function flapGlyph(d: CydScene, g: FlapGroup, ch: string, x: number, y0: number, y1: number, ink: number): void {
  if (ch === " " || y1 <= y0) return;
  if (g.kind === 3) {
    const q = glyphOf(XN, ch);
    if (!q) return;
    const cap = g.h - 10;
    const ink0 = kitInkW(XN, ch);
    const full = kitInkW(XN, "0");
    const gw = Math.min(g.w - 6, Math.max(1, idiv(ink0 * (g.w - 6), full)));
    const gx = x + idiv(g.w - gw, 2);
    const gy = g.y + 5;
    for (const r of q.rects) {
      const a = gx + idiv((r[0] - q.lo) * gw, ink0);
      const b = gx + idiv((r[0] + r[2] - q.lo) * gw, ink0);
      const c = Math.max(y0, gy + idiv(Math.min(r[1], XN.cap) * cap, XN.cap));
      const e = Math.min(y1, gy + idiv(Math.min(r[1] + r[3], XN.cap) * cap, XN.cap));
      if (b > a && e > c) d.fill(a, c, b - a, e - c, ink);
    }
    return;
  }
  const f = [S, M, L][g.kind];
  const q = glyphOf(f, ch);
  if (!q) return;
  const clip = { x, y: y0, w: g.w, h: y1 - y0 };
  kitGlyph(d, f, ch, x + idiv(g.w + 1 - (q.hi - q.lo), 2) - q.lo, g.y + idiv(g.h - f.cap, 2), clip, ink);
}

function drawGroup(d: CydScene, g: FlapGroup, was: string | null, now: string, ms: number, drum: string, ink: number, body: number): void {
  if (!g.cells) return;
  const w = groupW(g);
  const mid = g.y + idiv(g.h, 2);
  d.fill(g.x, g.y, w, g.h, body);
  for (let c = 1; c < g.cells; c += 1) d.fill(g.x + c * (g.w + g.gap) - g.gap, g.y, g.gap, g.h, INK.bg);
  if (g.kind < 2) d.fill(g.x, mid, w, 1, INK.bg);
  for (let c = 0; c < g.cells; c += 1) {
    const x = g.x + c * (g.w + g.gap);
    const to = now[g.first + c];
    const p = was === null ? { from: to, to, phase: 2 } : flapAt(drum, was[g.first + c], to, ms);
    if (p.phase === 2) {
      flapGlyph(d, g, p.to, x, g.y, g.y + g.h, ink);
      continue;
    }
    flapGlyph(d, g, p.to, x, g.y, mid, ink);
    flapGlyph(d, g, p.from, x, mid, g.y + g.h, ink);
    const leaf = idiv(g.h, 4);
    d.fill(x, p.phase ? mid + 1 : mid - leaf, g.w, leaf, INK.dim);
  }
  if (g.kind >= 2) d.fill(g.x, mid, w, 1, INK.bg);
}

function drawMark(d: CydScene, mark: Mark, x: number, y: number, ink: number): void {
  if (mark === "triangle" || mark === "diamond") kitLevelMark(d, mark === "diamond" ? 2 : 1, x, y, 9, ink);
  else if (mark === "barred") {
    d.fill(x, y, 9, 9, ink);
    d.fill(x + 2, y + 3, 5, 3, INK.bg);
  } else {
    kitDisc(d, x + 4, y + 4, 4, ink);
    if (mark === "ring") kitDisc(d, x + 4, y + 4, 2, INK.bg);
  }
}

function drawFeed(d: CydScene, r: BoardRow, f: KitFeed, was: string | null, now: string, ms: number): void {
  const w = kitLead(f);
  const muted = kitMuted(f, d.linkUp);
  const body = d.blend(112, INK.line, INK.panel);
  const text = d.linkUp ? INK.text : INK.dim;
  const st = boardStatus(f, d.linkUp, r.g[STATUS].cells);
  const tone = st.tone === 3 ? INK.dim : kitLevelInk(st.tone, false);
  const num = !w || muted ? INK.dim : w.lv ? kitLevelInk(w.lv, false) : text;
  const inks = [text, muted ? INK.dim : INK.accent, muted ? INK.dim : w && w.pct < 100 && kitOut(f) ? tone : text, tone, num];
  r.g.forEach((g, k) => drawGroup(d, g, was, now, ms, k === PCT ? DIGIT_DRUM : DRUM, inks[k], body));
  if (w) kitText(d, S, "%", r.signX, r.signY, num);
  drawMark(d, st.mark, r.markX, r.markY, tone);

  let x = r.noteX;
  let line = 0;
  const end = r.noteX + r.noteW;
  const put = (a: string, ai: number, b: string, bi: number) => {
    const aw = a ? kitWidth(S, a) + 4 : 0;
    const all = aw + kitWidth(S, b);
    if (x > r.noteX && x + all > end) {
      x = r.noteX;
      line += 1;
    }
    if (line >= r.notes || x + all > end) return;
    const y = r.noteY + 14 * line;
    kitText(d, S, a, x, y, ai);
    kitText(d, S, b, x + aw, y, bi);
    x += all + 12;
  };
  for (const o of f.w) {
    if (o === w) continue;
    put(o.k, muted ? INK.dim : INK.accent, o.idle ? "IDLE" : `${kitPct(o.pct)}%`, o.idle || muted ? INK.dim : o.lv ? kitLevelInk(o.lv, false) : text);
  }
  if (w && kitEta(f)) put("", INK.dim, f.eta, kitEtaInk(f, d.linkUp));
}

/** The rows' characters: what a turn starts from. */
export function boardTexts(box: CydRect, feeds: readonly KitFeed[], linkUp: boolean): string[] {
  const n = clampInt(feeds.length, 0, 8);
  return feeds.slice(0, n).map((f, i) => boardText(boardRow(box, n, i), f, linkUp));
}

/** cydFaceDepartures. turn: the characters the board turns from, and the ms since the turn began. */
export function drawDepartures(d: CydScene, box: CydRect, feeds: readonly KitFeed[], turn?: { was: readonly string[]; ms: number }): void {
  const now = boardTexts(box, feeds, d.linkUp);
  now.forEach((text, i) =>
    drawFeed(d, boardRow(box, now.length, i), feeds[i], turn?.was[i] ?? null, text, turn ? turn.ms - i * FLAP_ROW_MS : 0),
  );
}
