/**
 * Geometry and text helpers for the Meridian face, plus the pieces it shares
 * with Tessera (the same designer's second face): the feed grid, the pace
 * marker's arithmetic and the drawn numerals. Pure functions, so the vitest can
 * check them without a browser.
 */

import { resetDuration } from "@/lib/display";
import { detailWindows, dialWindow, etaTone, feedState, hasReset, type Box, type StatusItem, stateText } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Rounded for markup: two decimals keep SVG attributes short and never print a float tail. */
export const r2 = (v: number) => Math.round(v * 100) / 100;
export const r3 = (v: number) => Math.round(v * 1000) / 1000;

// ---------------------------------------------------------------- grid

export type FaceGrid = { cols: number; rows: number; cells: Box[] };

/** Columns and rows for `n` feeds: 3×2 up to six and 4×2 up to eight in landscape, transposed in portrait. */
export function gridShape(n: number, landscape: boolean): { cols: number; rows: number } {
  const c = clamp(Math.floor(n) || 0, 0, 8);
  const [long, short] = c <= 1 ? [1, 1] : c === 2 ? [2, 1] : c === 3 ? [3, 1] : c === 4 ? [2, 2] : c <= 6 ? [3, 2] : [4, 2];
  return landscape ? { cols: long, rows: short } : { cols: short, rows: long };
}

/**
 * One cell per feed in a `w`×`h` box, in roster order. A last row with fewer
 * feeds than columns shares the full width, so five or seven feeds leave no hole.
 */
export function faceGrid(n: number, w: number, h: number, gap = 0): FaceGrid {
  const count = clamp(Math.floor(n) || 0, 0, 8);
  if (count === 0 || !(w > 0) || !(h > 0)) return { cols: 0, rows: 0, cells: [] };
  const { cols, rows } = gridShape(count, w > h);
  const ch = (h - gap * (rows - 1)) / rows;
  const cells: Box[] = [];
  for (let row = 0; row < rows; row += 1) {
    const inRow = Math.min(cols, count - row * cols);
    const cw = (w - gap * (inRow - 1)) / inRow;
    for (let col = 0; col < inRow; col += 1) {
      cells.push({ x: col * (cw + gap), y: row * (ch + gap), w: cw, h: ch });
    }
  }
  return { cols, rows, cells };
}

// ---------------------------------------------------------------- windows

/** A feed's windows worst first (idle ones last); empty for a waiting feed. */
export function orderedWindows(feed: DeviceFeed): DeviceWindow[] {
  const { dial, head, rows } = detailWindows(feed, feed.w.length);
  const first = dial ?? head;
  return first ? [first, ...rows] : [];
}

/** A window's length in minutes from its code (`5H`, `H`, `D`, `W`), or null when the code does not say (`M`, `BAL`). */
export function windowMinutes(code: string): number | null {
  const m = /^(\d{0,3})([HDW])$/.exec(code);
  if (!m) return null;
  const count = m[1] ? Number(m[1]) : 1;
  if (!(count > 0)) return null;
  return count * (m[2] === "H" ? 60 : m[2] === "D" ? 1440 : 10080);
}

/**
 * The share of a window's time already gone (0-1), from its reset countdown and
 * its length: the pace marker. Null when either is unknown, so no marker is drawn.
 */
export function windowElapsed(w: DeviceWindow): number | null {
  if (!hasReset(w)) return null;
  const len = windowMinutes(w.k);
  if (len === null || w.r < 0 || w.r > len * 1.02) return null;
  return clamp(1 - w.r / len, 0, 1);
}

/** Percent used minus percent of the window elapsed, as `+7` / `-12` / `0`; null without a pace. */
export function paceText(w: DeviceWindow): string | null {
  const el = windowElapsed(w);
  if (el === null || !Number.isFinite(w.p)) return null;
  const d = Math.round(w.p - el * 100);
  return `${d > 0 ? "+" : d < 0 ? "-" : ""}${Math.abs(d)}`;
}

/** A percent as the drawn numerals print it: `62`, `140`, `999+`. */
export function numText(p: number): string {
  const v = Math.max(0, Math.round(Number.isFinite(p) ? p : 0));
  return v > 999 ? "999+" : String(v);
}

/**
 * The one-line note beside a feed: its state word, its ETA, then (when asked)
 * the worst window's reset, then its dollar text. The faces print resets in
 * their window rows, so they usually leave the reset out here.
 */
export function noteItem(feed: DeviceFeed, withReset: boolean): StatusItem | null {
  const state = feedState(feed);
  if (state) return { text: stateText(feed), tone: "dim" };
  if (feed.eta) return { text: feed.eta, tone: etaTone(feed) };
  const dial = dialWindow(feed);
  if (withReset && dial && dial.k !== "BAL" && hasReset(dial)) return { text: `RESET ${resetDuration(dial.r)}`, tone: "dim" };
  if (feed.pd) return { text: `${feed.pd} ${dial?.k === "BAL" ? "LEFT" : "SPENT"}`, tone: "dim" };
  return null;
}

/** What a window prints beside its percent: the balance or spend, else its reset countdown. */
export function windowTail(w: DeviceWindow): string {
  if (w.i === 1) return "";
  if (w.k === "BAL") return w.d ? `${w.d} LEFT` : "";
  if (hasReset(w)) return resetDuration(w.r);
  return w.d ?? "";
}

// ---------------------------------------------------------------- text estimates

/** Estimated width of sans text at `px` (`k` em per glyph, `ls` px of letter spacing). Generous for capitals. */
export function estW(text: string, px: number, k = 0.62, ls = 0): number {
  return text.length * (px * k + ls);
}

/** `text`, ellipsized until its estimate fits `maxW`. */
export function fitEst(text: string, maxW: number, px: number, k = 0.62, ls = 0): string {
  if (estW(text, px, k, ls) <= maxW) return text;
  for (let n = text.length - 1; n > 0; n -= 1) {
    const cut = `${text.slice(0, n).trimEnd()}…`;
    if (estW(cut, px, k, ls) <= maxW) return cut;
  }
  return "";
}

// ---------------------------------------------------------------- drawn numerals

/** A canvas-style pen that writes an SVG path, so the mock's glyph recipes port line for line. */
class Pen {
  private d: string[] = [];
  private open = false;
  moveTo(x: number, y: number) {
    this.d.push(`M${r3(x)} ${r3(y)}`);
    this.open = true;
    return this;
  }
  lineTo(x: number, y: number) {
    this.d.push(`${this.open ? "L" : "M"}${r3(x)} ${r3(y)}`);
    this.open = true;
    return this;
  }
  quad(cx: number, cy: number, x: number, y: number) {
    this.d.push(`Q${r3(cx)} ${r3(cy)} ${r3(x)} ${r3(y)}`);
    return this;
  }
  /** Canvas `arc`: a line to the arc's start, then the arc (clockwise unless `ccw`). */
  arc(cx: number, cy: number, r: number, a0: number, a1: number, ccw = false) {
    const TAU = Math.PI * 2;
    this.lineTo(cx + r * Math.cos(a0), cy + r * Math.sin(a0));
    let delta = a1 - a0;
    if (!ccw) {
      if (delta >= TAU) delta = TAU;
      else {
        delta %= TAU;
        if (delta < 0) delta += TAU;
      }
    } else if (delta <= -TAU) delta = -TAU;
    else {
      delta %= TAU;
      if (delta > 0) delta -= TAU;
    }
    const steps = Math.max(1, Math.ceil(Math.abs(delta) / (TAU / 3) - 1e-9));
    for (let i = 1; i <= steps; i += 1) {
      const a = a0 + (delta * i) / steps;
      this.d.push(`A${r3(r)} ${r3(r)} 0 0 ${delta > 0 ? 1 : 0} ${r3(cx + r * Math.cos(a))} ${r3(cy + r * Math.sin(a))}`);
    }
    return this;
  }
  close() {
    this.d.push("Z");
    return this;
  }
  path() {
    return this.d.join("");
  }
}

const PI = Math.PI;
const pen = () => new Pen();

/**
 * Numerals built from lines and circular arcs in a 6×10 box (the mock's `GLY`
 * table), stroked at any size: no font, so they look the same on every phone.
 */
export const GLYPHS: Readonly<Record<string, string>> = {
  "0": pen().moveTo(0, 3).arc(3, 3, 3, PI, 0).lineTo(6, 7).arc(3, 7, 3, 0, PI).close().path(),
  "1": pen().moveTo(1.2, 2.4).lineTo(3.6, 0).lineTo(3.6, 10).path(),
  "2": pen().arc(3, 3, 3, PI, 0.7).lineTo(0, 10).lineTo(6, 10).path(),
  "3": pen().arc(3, 2.5, 2.5, -PI * 0.9, PI / 2).arc(3, 7.5, 2.5, -PI / 2, PI * 0.9).path(),
  "4": pen().moveTo(4.6, 10).lineTo(4.6, 0).lineTo(0, 7).lineTo(6, 7).path(),
  "5": pen().moveTo(5.4, 0).lineTo(1, 0).lineTo(0.83, 4.59).arc(2.9, 6.9, 3.1, -2.3, 2.5).path(),
  "6": pen().moveTo(4.8, 0).quad(0, 3, 0, 7).arc(3, 7, 3, PI, PI * 3).path(),
  "7": pen().moveTo(0, 0).lineTo(6, 0).lineTo(2.2, 10).path(),
  "8": pen().arc(3, 2.4, 2.4, PI / 2, PI * 2.5).arc(3, 7.4, 2.6, -PI / 2, PI * 1.5).path(),
  "9": pen().moveTo(1.2, 10).quad(6, 7, 6, 3).arc(3, 3, 3, 0, PI * 2).path(),
  "%": pen().moveTo(3, 2).arc(1.5, 2, 1.5, 0, PI * 2).moveTo(6, 8).arc(4.5, 8, 1.5, 0, PI * 2).moveTo(5.6, 0.4).lineTo(0.4, 9.6).path(),
  "-": pen().moveTo(0.8, 5).lineTo(5.2, 5).path(),
  "+": pen().moveTo(0.8, 5).lineTo(5.2, 5).moveTo(3, 2.8).lineTo(3, 7.2).path(),
};

/** Advance of one numeral `h` tall, stroked `lw` wide. */
export function numAdv(h: number, lw: number): number {
  const u = h / 10;
  return 6 * u + Math.max(2.4 * u, lw * 1.5 + 1);
}

/** Width of a numeral string (without the last glyph's side bearing). */
export function numW(s: string, h: number, lw: number): number {
  if (!s) return 0;
  return s.length * numAdv(h, lw) - (numAdv(h, lw) - (6 * h) / 10);
}

/**
 * The tallest numeral height at or under `h` whose string fits `maxW`, with the
 * stroke scaled by `lwOf`. Never below `minH`.
 */
export function fitNum(s: string, h: number, maxW: number, lwOf: (h: number) => number, minH = 10): number {
  let size = Math.max(minH, h);
  while (size > minH && numW(s, size, lwOf(size)) > maxW) size = Math.max(minH, size * 0.94);
  return size;
}

// ---------------------------------------------------------------- polar

/** A point `r` from the centre at `deg`, 0 = 12 o'clock, clockwise. */
export function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const a = ((deg - 90) * Math.PI) / 180;
  return [r2(cx + r * Math.cos(a)), r2(cy + r * Math.sin(a))];
}

/** An SVG arc path from `d0` to `d1` degrees (clockwise, under a full turn). */
export function arcPath(cx: number, cy: number, r: number, d0: number, d1: number): string {
  const [x0, y0] = polar(cx, cy, r, d0);
  const [x1, y1] = polar(cx, cy, r, d1);
  return `M${x0} ${y0}A${r2(r)} ${r2(r)} 0 ${d1 - d0 > 180 ? 1 : 0} 1 ${x1} ${y1}`;
}

// ---------------------------------------------------------------- Meridian cell

export type MeridianCell = {
  /** Ring beside the text (wide cells) or above it (tall cells). */
  mode: "side" | "stack";
  /** `out` is the room outside the ring for the pace tick. */
  ring: { cx: number; cy: number; r: number; out: number; stroke: number; step: number };
  /** Text baselines, cell coordinates. */
  name: { x: number; y: number; w: number; size: number };
  note: { x: number; y: number; w: number; size: number } | null;
  rows: { x: number; y: number; w: number; size: number; pitch: number; count: number; tail: boolean };
};

/** The largest ring radius that leaves its pace tick inside `half`. */
function ringIn(half: number): number {
  return Math.max(0, Math.min(half / 1.2, half - 6));
}

const MIN_RING = 20;
const NOTE_PX = 11;

/**
 * One Meridian multi-view cell, `w`×`h`, for a feed with `windows` windows.
 * Wide cells put the ring on the left and the name and window rows on the
 * right; tall ones stack name, ring, rows. A cell too small for everything
 * gives up the note first, then window rows, never the ring or the name.
 */
export function meridianCell(w: number, h: number, windows: number): MeridianCell {
  const n = clamp(Math.floor(windows) || 0, 0, 3);
  const pad = clamp(Math.min(w, h) * 0.07, 5, 18);
  const strokeOf = (r: number) => clamp(r * 0.09, 3, 9);
  const stepOf = (r: number) => Math.max(strokeOf(r) + 4, r * 0.19);

  if (w / h >= 1.25) {
    const half = Math.min((h - 2 * pad) / 2, w * 0.24);
    const r = ringIn(half);
    const out = half - r;
    const cx = pad + half;
    const tx = cx + half + clamp(r * 0.22, 6, 20);
    const room = w - pad - tx;
    if (room >= 56) {
      const nameSize = clamp(h * 0.11, 11, 30);
      const size = clamp(h * 0.085, 11, 20);
      const pitch = size + clamp(h * 0.05, 4, 12);
      const innerH = h - 2 * pad;
      let note = true;
      let count = n;
      const blockH = () => nameSize + (note ? 5 + NOTE_PX : 0) + (count ? 8 + count * pitch - (pitch - size) : 0);
      if (blockH() > innerH) note = false;
      while (count > 0 && blockH() > innerH) count -= 1;
      const y0 = (h - blockH()) / 2;
      const nameY = y0 + nameSize * 0.84;
      const noteY = y0 + nameSize + 5 + NOTE_PX * 0.84;
      const rowsTop = y0 + nameSize + (note ? 5 + NOTE_PX : 0) + 8;
      const rowW = Math.min(room, 320);
      // Code, percent and the reset side by side; the reset goes first when the column is narrow.
      const tail = rowW >= Math.max(26, size * 2.6) + estW("100%", size, 0.6) + 8 + estW("29D 23H", NOTE_PX);
      return {
        mode: "side",
        ring: { cx, cy: h / 2, r, out, stroke: strokeOf(r), step: stepOf(r) },
        name: { x: tx, y: nameY, w: room, size: nameSize },
        note: note ? { x: tx, y: noteY, w: room, size: NOTE_PX } : null,
        rows: { x: tx, y: rowsTop + size * 0.84, w: rowW, size, pitch, count, tail },
      };
    }
  }

  const nameSize = clamp(Math.min(w * 0.09, h * 0.075), 11, 26);
  const size = clamp(Math.min(w * 0.075, h * 0.06), 11, 18);
  const pitch = size + clamp(h * 0.025, 4, 10);
  const top = pad + nameSize + 4;
  const fit = (note: boolean, count: number) => {
    const noteH = note ? NOTE_PX + 4 : 0;
    const rowsH = count ? 6 + count * pitch - (pitch - size) : 0;
    const availH = h - top - noteH - rowsH - pad;
    const half = Math.max(0, Math.min(availH / 2, (w - 2 * pad) / 2));
    return { note, count, noteH, rowsH, availH, half, r: ringIn(half) };
  };
  const options = [fit(true, n), fit(false, n)];
  for (let count = n - 1; count >= 0; count -= 1) options.push(fit(false, count));
  const pick = options.find((o) => o.r >= MIN_RING) ?? options[options.length - 1];
  const r = pick.r;
  const half = pick.half;
  // Ring and rows are centred together under the name, so a tall cell does not strand the rows at its foot.
  const groupTop = top + pick.noteH + Math.max(0, pick.availH - 2 * half) / 2;
  const rowW = Math.min(w - 2 * pad, 280);
  return {
    mode: "stack",
    ring: { cx: w / 2, cy: groupTop + half, r, out: half - r, stroke: strokeOf(r), step: stepOf(r) },
    name: { x: pad, y: pad + nameSize * 0.84, w: w - 2 * pad, size: nameSize },
    note: pick.note ? { x: pad, y: top + NOTE_PX * 0.84, w: w - 2 * pad, size: NOTE_PX } : null,
    rows: {
      x: (w - rowW) / 2,
      y: groupTop + 2 * half + 6 + size * 0.84,
      w: rowW,
      size,
      pitch,
      count: pick.count,
      tail: rowW >= Math.max(26, size * 2.6) + estW("100%", size, 0.6) + 8 + estW("29D 23H", NOTE_PX),
    },
  };
}

// ---------------------------------------------------------------- Meridian single view

export type MeridianSingle = {
  landscape: boolean;
  /** Type scale against the nominal Pixel 5 box. */
  k: number;
  ring: { cx: number; cy: number; r: number; out: number };
  head: Box;
  /** One block per window: label, percent, ruler, caption. */
  blocks: Box[];
  /** Blocks too short for a caption line: the reset rides on the label line. */
  compact: boolean;
};

/** The single-feed view: the concentric rings, a header and one ruled block per window. */
export function meridianSingle(w: number, h: number, windows: number): MeridianSingle {
  const n = clamp(Math.floor(windows) || 0, 0, 3);
  const landscape = w > h;
  const k = clamp(landscape ? Math.min(w / 827, h / 311) : Math.min(w / 369, h / 769), 0.6, 2.2);
  const pad = clamp(Math.min(w, h) * 0.05, 8, 30);
  const ringOf = (half: number) => Math.max(0, Math.min(half / 1.17, half - 10));
  if (landscape) {
    const half = Math.min(h / 2 - pad * 0.4, w * 0.22);
    const r = ringOf(half);
    const cx = pad + half;
    const colX = cx + half + clamp(w * 0.035, 12, 44);
    const colW = w - pad - colX;
    const head: Box = { x: colX, y: pad * 0.4, w: colW, h: clamp(h * 0.2, 36, 96) };
    const avail = h - head.y - head.h - pad * 0.4;
    const blockH = n ? Math.min(avail / n, 112 * k) : 0;
    const y0 = head.y + head.h + (avail - n * blockH) / 2;
    return {
      landscape,
      k,
      ring: { cx, cy: h / 2, r, out: half - r },
      head,
      blocks: Array.from({ length: n }, (_, i) => ({ x: colX, y: y0 + i * blockH, w: colW, h: blockH })),
      compact: n > 0 && blockH < 58,
    };
  }
  const head: Box = { x: pad, y: pad * 0.4, w: w - 2 * pad, h: clamp(h * 0.09, 36, 90) };
  const half = Math.max(0, Math.min((w - 2 * pad) / 2, h * 0.22));
  const r = ringOf(half);
  const cy = head.y + head.h + 6 + half;
  const top = cy + half + 8;
  const avail = h - top - pad * 0.4;
  const blockH = n ? Math.min(avail / n, 118 * k) : 0;
  return {
    landscape,
    k,
    ring: { cx: w / 2, cy, r, out: half - r },
    head,
    blocks: Array.from({ length: n }, (_, i) => ({ x: pad, y: top + (avail - n * blockH) / 2 + i * blockH, w: w - 2 * pad, h: blockH })),
    compact: n > 0 && blockH < 58,
  };
}
