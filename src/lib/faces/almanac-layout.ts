/**
 * Almanac: a printed page of usage, read like the daily entries of an almanac.
 *
 * The grammar:
 *   - No gauges. A figure is a percent used, set large; the sentence under it
 *     finishes the thought ("62%" / "used this week, resets in 3 h").
 *   - Position is importance. From four plans up, the most urgent one leads the
 *     page in a column of its own; the others keep the server's order.
 *   - Hairlines divide, they never box. The lead is set off by an ink rule,
 *     the entries by the paler `line`.
 *   - Small multiples: a plan's other windows are table rows (name, percent,
 *     time to reset), and full entries of the same shape in the single view.
 *   - Ink says ordinary. A second ink is a red-letter day: `warn` sets the
 *     figure in ochre and says "Getting close", `crit` sets it in red, says
 *     "Nearly out" and reverses the name out of a solid block, so the level
 *     never rests on colour.
 *   - Italic is the editor speaking: states and warnings. Values that are no
 *     longer live print in the faded `dim` ink with the reason in words.
 *
 * Pure geometry, checked by tests/face-almanac.test.ts. Sizes are CSS px.
 */

import type { Box } from "@/lib/tile-layout";

/** Old Standard TT, per em: digits are tabular; ascent plus descent is exactly one em. */
export const FIGURE = { digit: 0.56, percent: 0.86, percentScale: 0.4, cap: 0.704, capTop: 0.058 } as const;
/** Mean advance of running text, per em, with a little slack. */
const TEXT_EM = 0.45;
const LEADING = 1.25;

export type AlmanacCell = {
  /** Text area, already clear of the rules around it. */
  box: Box;
  /** A column of its own: larger type, two-unit durations and the pace sentence. */
  large: boolean;
  nameSize: number;
  nameH: number;
  /** Font size of the figure, for `digits` digits plus the percent sign. */
  figure: number;
  figureH: number;
  textSize: number;
  /** Lines the sentence may take. */
  lines: number;
  textH: number;
  /** Table rows for the other windows that fit under the sentence. */
  rows: number;
  /** Two windows share the single row there is room for. */
  shared: boolean;
  rowH: number;
};

export type AlmanacRule = Box & { ink: "text" | "line" };
export type AlmanacPage = { cells: AlmanacCell[]; rules: AlmanacRule[] };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Width of a figure per em of font size, percent sign included. */
export function figureEm(digits: number): number {
  return Math.max(1, digits) * FIGURE.digit + 0.02 + FIGURE.percent * FIGURE.percentScale;
}

export type CellInput = {
  digits: number;
  /** Other windows wanted as table rows. */
  rows: number;
  /** Longest sentence, in characters. */
  chars: number;
};

/** Sizes the type of one entry. Rows are given up before the figure drops under its minimum. */
export function almanacCell(box: Box, { digits, rows, chars }: CellInput): AlmanacCell {
  const large = box.w >= 200 && box.h >= 200;
  const tight = box.w < 130 || box.h < 120;
  const nameSize = large ? 17 : tight ? 12 : 14;
  const nameH = Math.round(nameSize * 1.5);
  const textSize = large ? clamp(Math.round(box.w / 17), 15, 20) : tight ? 13 : 14;
  // Broken lines run short, so a sentence of more than one gets part of a line extra.
  const run = (chars * TEXT_EM * textSize) / Math.max(1, box.w);
  const lines = clamp(Math.ceil(run > 1 ? run + 0.4 : run), 1, large ? 5 : 4);
  const textH = Math.ceil(lines * textSize * LEADING);
  const rowH = Math.round(textSize * 1.6);
  const floor = large ? 88 : 54;
  const byWidth = box.w / figureEm(digits);
  let fit = Math.max(0, Math.floor(rows));
  const heightFor = (n: number) => box.h - nameH - textH - n * rowH - 10;
  const sizeFor = (n: number) => Math.min(byWidth, heightFor(n) / (FIGURE.cap + 0.1), large ? 260 : 128);
  while (fit > 0 && sizeFor(fit) < Math.min(floor, byWidth)) fit -= 1;
  const figure = Math.max(20, Math.floor(sizeFor(fit)));
  return { box, large, nameSize, nameH, figure, figureH: figureHeight(figure), textSize, lines, textH, rows: fit, shared: rows >= 2 && fit === 1 && box.w >= 150, rowH };
}

/** Line height of a figure: its cap height and a little air below. */
export function figureHeight(size: number): number {
  return Math.ceil(size * (FIGURE.cap + 0.1));
}

/** Gives entries of equal standing the smallest figure among them, so a row of figures stands on one line. */
export function levelFigures(cells: AlmanacCell[]): AlmanacCell[] {
  const figure = Math.min(...cells.map((c) => c.figure));
  return cells.map((c) => ({ ...c, figure, figureH: figureHeight(figure) }));
}

/** How many entries each row of the page takes. */
export function almanacRows(count: number, wide: boolean): number[] {
  const n = Math.max(0, Math.floor(count));
  if (n === 0) return [];
  const cols = wide ? (n <= 3 ? n : n === 4 ? 2 : n <= 6 ? 3 : 4) : n === 1 || (n === 3 && !wide) ? 1 : 2;
  const rows: number[] = [];
  for (let left = n; left > 0; left -= cols) rows.push(Math.min(cols, left));
  return rows;
}

const GUTTER = 14;

/** Splits `area` into rows of columns, returning the text boxes and the hairlines between them. */
function columns(area: Box, rows: number[], gutter: number): { boxes: Box[]; rules: AlmanacRule[] } {
  const boxes: Box[] = [];
  const rules: AlmanacRule[] = [];
  const half = gutter / 2;
  const rh = area.h / Math.max(1, rows.length);
  rows.forEach((n, r) => {
    const top = area.y + r * rh;
    const y = top + (r > 0 ? 7 : 0);
    const h = rh - (r > 0 ? 7 : 0) - (r < rows.length - 1 ? 7 : 0);
    if (r > 0) rules.push({ x: area.x, y: top, w: area.w, h: 1, ink: "line" });
    const cw = area.w / n;
    for (let c = 0; c < n; c += 1) {
      const x0 = area.x + c * cw + (c > 0 ? half : 0);
      const x1 = area.x + (c + 1) * cw - (c < n - 1 ? half : 0);
      boxes.push({ x: x0, y, w: x1 - x0, h });
      if (c > 0) rules.push({ x: area.x + c * cw, y, w: 1, h, ink: "line" });
    }
  });
  return { boxes, rules };
}

/** The page's text boxes in reading order. With four or more plans the first is the lead. */
export function almanacBoxes(count: number, width: number, height: number): { boxes: Box[]; rules: AlmanacRule[] } {
  const n = Math.max(0, Math.floor(count));
  if (n === 0 || !(width > 0) || !(height > 0)) return { boxes: [], rules: [] };
  const wide = width > height;
  const gutter = width < 700 ? 14 : 22;
  const area: Box = { x: 2, y: 10, w: width - 4, h: height - 16 };
  if (n < 4) {
    if (wide) return columns(area, [n], gutter);
    return columns(area, Array.from({ length: n }, () => 1), gutter);
  }
  if (wide) {
    const leadW = clamp(area.w * 0.33, 190, 380);
    const rest = columns({ x: area.x + leadW, y: area.y, w: area.w - leadW, h: area.h }, almanacRows(n - 1, true), gutter);
    const lead: Box = { x: area.x, y: area.y, w: leadW - gutter, h: area.h };
    // The first column of entries starts a gutter clear of the lead's rule.
    const boxes = rest.boxes.map((b) => (b.x === area.x + leadW ? { ...b, x: b.x + gutter / 2, w: b.w - gutter / 2 } : b));
    const rules = rest.rules.map((r) => (r.x === area.x + leadW ? { ...r, x: r.x + gutter / 2, w: r.w - gutter / 2 } : r));
    return { boxes: [lead, ...boxes], rules: [{ x: area.x + leadW - gutter / 2, y: area.y, w: 1, h: area.h, ink: "text" }, ...rules] };
  }
  const leadH = clamp(area.h * (n >= 7 ? 0.29 : 0.34), 180, 320);
  const rest = columns({ x: area.x, y: area.y + leadH + 10, w: area.w, h: area.h - leadH - 10 }, almanacRows(n - 1, false), gutter);
  return {
    boxes: [{ x: area.x, y: area.y, w: area.w, h: leadH - 6 }, ...rest.boxes],
    rules: [{ x: area.x, y: area.y + leadH + 1, w: area.w, h: 1, ink: "text" }, ...rest.rules],
  };
}

/** Height of the single view's masthead: the plan's name and the way back. */
export const MASTHEAD_H = 44;

/** The single view: the headline window, then one entry per other window. */
export function almanacSingle(windows: number, width: number, height: number): { boxes: Box[]; rules: AlmanacRule[] } {
  const n = clamp(Math.floor(windows) || 1, 1, 3);
  const wide = width > height;
  const top = MASTHEAD_H + 12;
  const area: Box = { x: 2, y: top, w: Math.max(1, width - 4), h: Math.max(1, height - top - 4) };
  if (n === 1) return { boxes: [area], rules: [] };
  if (wide) {
    const leadW = area.w * (n === 2 ? 0.5 : 0.44);
    const rest = columns({ x: area.x + leadW + GUTTER, y: area.y, w: area.w - leadW - GUTTER, h: area.h }, [n - 1], GUTTER * 1.6);
    return {
      boxes: [{ x: area.x, y: area.y, w: leadW - GUTTER, h: area.h }, ...rest.boxes],
      rules: [{ x: area.x + leadW, y: area.y, w: 1, h: area.h, ink: "text" }, ...rest.rules],
    };
  }
  const leadH = area.h * 0.52;
  const rest = columns({ x: area.x, y: area.y + leadH + 12, w: area.w, h: area.h - leadH - 12 }, [n - 1], GUTTER * 1.6);
  return {
    boxes: [{ x: area.x, y: area.y, w: area.w, h: leadH - 8 }, ...rest.boxes],
    rules: [{ x: area.x, y: area.y + leadH, w: area.w, h: 1, ink: "text" }, ...rest.rules],
  };
}
