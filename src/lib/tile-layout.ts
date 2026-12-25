/**
 * Phone `/display` tile geometry (spec §2). A pure function of the feed count,
 * the content box and the feeds, so the vitest can check every case without a
 * browser and the component only draws what this returns.
 *
 * The grid table in the spec is normative. Its sizes are for the nominal
 * Pixel 5 content box (827×311 landscape, 369×769 portrait, with 12 px insets).
 * A larger box scales the whole table up. A smaller one keeps the table's sizes
 * wherever the tiles still fit: the spec's drop chain first gives up the reset
 * lines, then the name row. Only below that does it leave the table:
 *
 * 1. **table**: the table's grid, with a slightly smaller dial (at most 25%),
 *    which runs the drop chain again at each size and gives up only what it must.
 * 2. **fit**: the spec's off-table rule. Any column count; each tile is wide
 *    when w/h ≥ 1.2, compact when min(w, h) < 200, else tall; the largest dial
 *    that fits wins.
 * 3. **scroll**: minimum-size tiles in a grid taller (or wider) than the box,
 *    so every feed stays on screen and readable. The component scrolls it.
 *
 * Every returned geometry has a positive dial and digits that pass the chord test.
 */

import { resetDuration } from "@/lib/display";
import {
  BAR_CELLS,
  BAR_GAP,
  barTrim,
  chordCheck,
  digitCells,
  groupWidth,
  PHONE_INNER_RATIO,
  TICK_BAR_OVERHANG,
  TICK_DIAL_OUT,
  TICK_WIDTH,
} from "@/lib/segments";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

export type Box = { x: number; y: number; w: number; h: number };
export type Variant = "tall" | "wide" | "compact";
/** How the layout was found: from the table, by the off-table fit, or as a scrolling grid. */
export type LayoutMode = "table" | "fit" | "scroll";

/** The nominal content boxes the grid table was drawn for. */
export const NOMINAL = { landscape: { w: 827, h: 311 }, portrait: { w: 369, h: 769 } } as const;
/** The nominal viewport (Pixel 5, CSS px), for the one-feed portrait dial `min(80vw, 45vh)`. */
export const NOMINAL_VIEWPORT = { landscape: { w: 851, h: 393 }, portrait: { w: 393, h: 851 } } as const;
export const GRID_GAP = 8;
/** Space inside a tile's edge kept clear for its 1 px border. */
export const TILE_PAD = 2;
/** Rows beside a wide dial never get wider than this many CSS px, at any scale. */
export const MAX_ROWS_W = 220;
/** The same for `count` feeds in a box `w` wide: one plan alone has the room to use. */
export const maxRowsW = (count: number, w: number): number => (count === 1 ? Math.max(400, 0.42 * w) : MAX_ROWS_W);
/** Gap between a wide dial's box and its rows; it may close to the minimum before anything shrinks. */
const ROWS_GAP = 12;
const MIN_ROWS_GAP = 4;
/** Narrowest row: `BAL` and `999+` side by side at 12 px, over a bar of 2 px cells (20 × 2 + 19). */
export const MIN_ROWS_W = 59;
/** A table dial may shrink this far (to 75%) before the layout leaves the table. */
const MIN_TABLE_SHRINK = 0.75;
/** Off-table floors: the smallest dial and digits the fit and scroll layouts draw. */
export const MIN_DIAL = 48;
export const MIN_DIGITS = 12;
/** Off-table digits: the 7–8 feed table's ratio (36 px on a 112 px dial). */
const FIT_DIGIT_RATIO = 36 / 112;
/** "Dial = height − name": what the one-feed landscape tile keeps for the name and status (311 − 259). */
const FILL_WIDE_RESERVE = 52;

/** Text sizes (px) at scale 1. Nothing on the phone is smaller than 11 px; `textGrowth` takes what room is left. */
export const TEXT = {
  name: 14,
  nameCompact: 13,
  word: 11,
  status: 11,
  rowLabel: 12,
  rowReset: 11,
} as const;
export const MIN_TEXT = 11;

/**
 * How much larger than the table the words may get, by feed count. The table
 * was drawn for eight feeds' worth of words, so with fewer the small text sat
 * in empty space, too small to read from across a desk. The dial keeps its size.
 */
export function textGrowth(count: number, landscape: boolean): number {
  if (count === 1) return landscape ? 1.8 : 2;
  if (count <= 3) return landscape && count === 2 ? 1.25 : 1.5;
  return 1.25;
}

const NAME_ROW = 18;
const NAME_ROW_COMPACT = 13;
const WORD_H = 12;
const STATUS_GAP = 2;
const STATUS_H = 11;
const ROW_GAP = 4;
const ROW_BAR_GAP = 2;
const ROW_BAR_H = 5;

type GridEntry = {
  cols: number;
  rows: number;
  variant: Variant;
  /** Outer diameter in px, or a rule for the one-feed layouts. */
  dial: number | "fill-wide" | "fill-tall";
  /** Inner diameter when the table states one; otherwise 0.83 × outer. */
  inner?: number;
  /** Two-digit height in px. */
  digits: number;
  /** Window rows beside or under the dial (windows other than the dial's). */
  maxRows: number;
  resets: boolean;
  /** Rows use the payload code (W, 5H) instead of the full word. */
  shortCodes?: boolean;
};

/** The spec §2 grid table, by orientation and feed count. */
export function gridEntry(n: number, landscape: boolean): GridEntry {
  const c = Math.max(1, Math.min(8, Math.floor(n) || 1));
  if (landscape) {
    if (c === 1) return { cols: 1, rows: 1, variant: "wide", dial: "fill-wide", digits: 104, maxRows: 3, resets: true };
    if (c === 2) return { cols: 2, rows: 1, variant: "wide", dial: 250, digits: 96, maxRows: 3, resets: true };
    if (c === 3) return { cols: 3, rows: 1, variant: "tall", dial: 200, digits: 64, maxRows: 1, resets: true };
    if (c === 4) return { cols: 4, rows: 1, variant: "tall", dial: 180, digits: 56, maxRows: 1, resets: true };
    if (c <= 6) return { cols: 3, rows: 2, variant: "wide", dial: 112, inner: 92, digits: 36, maxRows: 2, resets: true };
    return { cols: 4, rows: 2, variant: "wide", dial: 112, inner: 92, digits: 36, maxRows: 2, resets: false, shortCodes: true };
  }
  if (c === 1) return { cols: 1, rows: 1, variant: "tall", dial: "fill-tall", digits: 96, maxRows: 3, resets: true };
  if (c === 2) return { cols: 1, rows: 2, variant: "tall", dial: 240, digits: 72, maxRows: 3, resets: true };
  if (c === 3) return { cols: 1, rows: 3, variant: "wide", dial: 180, digits: 56, maxRows: 3, resets: true };
  if (c === 4) return { cols: 1, rows: 4, variant: "wide", dial: 150, digits: 44, maxRows: 3, resets: true };
  if (c <= 6) return { cols: 2, rows: 3, variant: "tall", dial: 148, digits: 44, maxRows: 2, resets: false };
  return { cols: 2, rows: 4, variant: "compact", dial: 116, inner: 96, digits: 36, maxRows: 1, resets: true };
}

/** Phone three-digit size: 0.75 × the two-digit size, never below 36 px (or the two-digit size, if that is smaller). */
export function threeDigitH(h2: number): number {
  return Math.max(Math.min(36, h2), Math.round(0.75 * h2));
}

// ---------------------------------------------------------------- feed content

export type FeedState = "waiting" | "stale" | "tracked" | null;

/** The state word a feed shows, in the status-slot priority order. */
export function feedState(feed: DeviceFeed): FeedState {
  if (feed.w.length === 0) return "waiting";
  if (feed.st === 1) return "stale";
  if (feed.g === 1) return "tracked";
  return null;
}

/** The state as a display prints it. A feed that waits for its owner to sign in says so, instead of only that it is old. */
export function stateText(feed: DeviceFeed): string {
  const state = feedState(feed);
  return state === "stale" && feed.login === 1 ? "SIGN IN" : (state ?? "").toUpperCase();
}

/** An idle window (`i: 1`): shown as an empty bar and `idle`, never the dial, the worst value or a reset. */
export function isIdle(w: DeviceWindow): boolean {
  return w.i === 1;
}

/** Whether a window carries a reset countdown: an idle window never does (the server omits `r`). */
export function hasReset(w: DeviceWindow): w is DeviceWindow & { r: number } {
  return !isIdle(w) && typeof w.r === "number" && Number.isFinite(w.r);
}

/** The dial's window: the worst one (highest %), first on ties. Idle windows never take the dial. */
export function dialWindow(feed: DeviceFeed): DeviceWindow | undefined {
  return feed.w.reduce<DeviceWindow | undefined>(
    (worst, w) => (isIdle(w) ? worst : !worst || w.p > worst.p ? w : worst),
    undefined,
  );
}

/** The word an idle window prints in place of a percent (firmware `CYD_IDLE_WORD`). */
export const IDLE_WORD = "idle";

export type DetailWindows = {
  /** The worst live window, or undefined: a waiting feed, or every window idle (the dial then draws as waiting). */
  dial?: DeviceWindow;
  /** Every window idle: the first one, shown in the vacant dial area as its label and `idle`. */
  head?: DeviceWindow;
  /** The windows left over: live ones next-worst first, then idle ones, payload order on ties. */
  rows: DeviceWindow[];
};

/**
 * A feed's windows as its tile or detail page places them: one selection for
 * the drawing, the geometry and the spoken description (firmware
 * `cydDetailPick`, which the CYD's drawer and `labelSig` share). No window is
 * ever in two places, and none is dropped while a slot is free.
 */
export function detailWindows(feed: DeviceFeed, max: number): DetailWindows {
  const dial = dialWindow(feed);
  const head = dial ? undefined : feed.w[0];
  const rows = feed.w
    .filter((w) => w !== dial && w !== head)
    .sort((a, b) => Number(isIdle(a)) - Number(isIdle(b)) || (isIdle(a) ? 0 : b.p - a.p))
    .slice(0, Math.max(0, max));
  return { dial, head, rows };
}

/** Windows for the rows: every window but the dial's (or the all-idle head), next-worst first, idle ones last. */
export function rowWindows(feed: DeviceFeed, max: number): DeviceWindow[] {
  return detailWindows(feed, max).rows;
}

/**
 * The all-idle head's label in the window-word slot: the full word where it
 * fits beside ` idle`, else the payload code (firmware `cydIdleHead`).
 */
export function idleHeadLabel(code: string, maxW: number, px: number = TEXT.word): string {
  return windowWord(code, maxW - textWidth(` ${IDLE_WORD}`, px), px);
}

export const WINDOW_WORDS: Record<string, string> = {
  H: "HOUR",
  "5H": "5 HOUR",
  D: "DAY",
  W: "WEEK",
  M: "MONTH",
  BAL: "BALANCE",
};

/** Share Tech Mono advance, as a fraction of the font size. Slightly generous so estimates never under-measure. */
const MONO_ADVANCE = 0.6;
/** Letter spacing used for chrome text, in em. */
export const TRACKING = 0.1;

/** Estimated width of mono text at `px`, with `tracking` em between letters. */
export function textWidth(text: string, px: number, tracking = TRACKING): number {
  return text.length * px * (MONO_ADVANCE + tracking);
}

/** The full window word where it fits in `maxW`, else the payload code. */
export function windowWord(code: string, maxW: number, px: number = TEXT.word): string {
  const word = WINDOW_WORDS[code] ?? code;
  return textWidth(word, px) <= maxW ? word : code;
}

/** Shortens `text` with an ellipsis until it fits `maxW` at `px`. */
export function fitText(text: string, maxW: number, px: number, tracking = TRACKING): string {
  if (textWidth(text, px, tracking) <= maxW) return text;
  // A forecast that names its limit keeps its time and drops a word: `M ~THU 12AM`.
  const forecast = text.replace(/^(\w+) OUT ~/, "$1 ~");
  if (forecast !== text) return fitText(forecast, maxW, px, tracking);
  for (let n = text.length - 1; n > 0; n -= 1) {
    const cut = `${text.slice(0, n).trimEnd()}…`;
    if (textWidth(cut, px, tracking) <= maxW) return cut;
  }
  return "";
}

/** A whole-percent value as rows print it: `93%`, `999+`. */
export function pctText(p: number): string {
  const v = Math.max(0, Math.round(Number.isFinite(p) ? p : 0));
  return v > 999 ? "999+" : `${v}%`;
}

export type StatusItem = { text: string; tone: "dim" | "warn" | "crit" };

/** The colour of a feed's run-out time, the same as the dashboard's badge. */
export const etaTone = (feed: DeviceFeed): "warn" | "crit" => (feed.ol === "crit" ? "crit" : "warn");

/** A limit that lasts, but only just: no alert, and still worth an amber lamp. */
export const isTight = (feed: DeviceFeed): boolean => feed.g !== 1 && feedState(feed) === null && feed.lv === "ok" && !feed.eta && feed.ol === "warn";

/** What a lamp shows: the worse of how full the feed is and how it is going. A run-out lights it however low the needle still is. */
export function lampLevel(feed: DeviceFeed): AlertLevel {
  if (feed.lv === "crit" || feed.ol === "crit") return "crit";
  return feed.lv === "warn" || feed.ol === "warn" || feed.eta ? "warn" : "ok";
}

/**
 * The status slot under the window word (spec §1): one item, in priority order:
 * the state word, the ETA, the dial window's reset (never for BAL), then the
 * feed's dollar text.
 */
export function statusItem(feed: DeviceFeed): StatusItem | null {
  const state = feedState(feed);
  if (state) return { text: stateText(feed), tone: "dim" };
  if (feed.eta) return { text: feed.eta, tone: etaTone(feed) };
  const dial = dialWindow(feed);
  if (dial && dial.k !== "BAL" && hasReset(dial)) return { text: `RESET ${resetDuration(dial.r)}`, tone: "dim" };
  if (feed.pd) return { text: `${feed.pd} ${dial?.k === "BAL" ? "LEFT" : "SPENT"}`, tone: "dim" };
  return null;
}

/** A row's first line as drawn: the code (the full word where it fits) and the value. */
export function rowLabelText(w: DeviceWindow, labelW: number, px: number, shortCodes: boolean) {
  const value = isIdle(w) ? IDLE_WORD : pctText(w.p);
  // The value is drawn without tracking; a quarter em keeps it off the code.
  const valueW = textWidth(value, px, 0);
  const room = labelW - valueW - 0.25 * px;
  const code = shortCodes ? w.k : windowWord(w.k, room, px);
  return { code, value, fits: textWidth(code, px) <= room };
}

/** A reset as a screen reader should say it: `4 days 4 hours`, not the display's `4D 4H`. */
export function spokenDuration(minutes: number): string {
  const m = Number.isFinite(minutes) ? Math.max(0, Math.round(minutes)) : 0;
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const pair = (big: number, bigWord: string, small: number, smallWord: string) =>
    small ? `${unit(big, bigWord)} ${unit(small, smallWord)}` : unit(big, bigWord);
  if (m >= 1440) return pair(Math.floor(m / 1440), "day", Math.floor((m % 1440) / 60), "hour");
  if (m >= 60) return pair(Math.floor(m / 60), "hour", m % 60, "minute");
  return unit(m, "minute");
}

/** The level as a word, so severity never rests on colour alone. */
const LEVEL_WORDS: Record<AlertLevel, string> = { ok: "ok", warn: "warning", crit: "critical" };

/**
 * A spoken description of a feed for its tile's accessible name: the name, the
 * dial window with its value and level, the status item, and every other
 * window with its value, level and reset (or balance).
 */
export function tileDescription(feed: DeviceFeed): string {
  const state = feedState(feed);
  if (state === "waiting") return `${feed.n}: waiting for first reading`;
  const pct = (p: number) => (pctText(p) === "999+" ? "over 999 percent" : `${pctText(p).replace("%", "")} percent`);
  const windowText = (w: DeviceWindow) => {
    const word = WINDOW_WORDS[w.k] ?? w.k;
    if (isIdle(w)) return `${word} idle`;
    const tail =
      w.k === "BAL" ? (w.d ? `, ${w.d} left` : "") : hasReset(w) ? `, resets in ${spokenDuration(w.r)}` : "";
    return `${word} ${pct(w.p)}, ${LEVEL_WORDS[w.lv] ?? w.lv}${tail}`;
  };
  const { dial, head, rows } = detailWindows(feed, feed.w.length);
  const parts = [feed.n];
  if (state) parts.push(stateText(feed).toLowerCase());
  if (dial) parts.push(windowText(dial));
  if (head) parts.push(windowText(head));
  if (feed.eta) parts.push(feed.eta);
  if (feed.pd) parts.push(`${feed.pd} ${dial?.k === "BAL" ? "left" : "spent"}`);
  for (const w of rows) parts.push(windowText(w));
  return parts.join(". ");
}

// ---------------------------------------------------------------- geometry

export type DialGeom = {
  cx: number;
  cy: number;
  /** Outer and inner radius of the segment ring. */
  r: number;
  ir: number;
  /** The dial box: the ring plus its tick ring, down to the lowest ink of the open bottom. */
  box: Box;
};

export type DigitsGeom = {
  /** Digit heights for two- and three-digit values. */
  h2: number;
  h3: number;
  /** Digit groups are centred on the dial centre. */
  cy: number;
  /** The widest group either size can draw (three cells at h3, or two at h2), centred on cx. */
  box: Box;
};

export type RowGeom = {
  box: Box;
  /** Code and value line. */
  label: Box;
  /** The bar, already trimmed to 20 whole cells (its width is the row's width). */
  bar: Box;
  /** Reset line, or the window's state word in its place. Absent when resets are dropped. */
  reset?: Box;
};

export type TileGeom = {
  index: number;
  variant: Variant;
  /** True for a last tile that spans the grid's leftover columns (5 and 7 feeds in the table). */
  span: boolean;
  mode: LayoutMode;
  tile: Box;
  name: Box;
  nameSize: number;
  dial: DialGeom;
  digits: DigitsGeom;
  /** The window word, in the dial's open bottom gap. */
  word: Box;
  wordSize: number;
  status: Box;
  statusSize: number;
  rows: RowGeom[];
  rowLabelSize: number;
  rowResetSize: number;
  /** Rows print the payload code instead of the full word. */
  shortCodes: boolean;
  /** The table's sizes for this layout (outer dial, two- and three-digit heights), before any fit. */
  listed: { dial: number; digits: number; digits3: number };
  /** Dial size relative to the table's listed dial: 1 on the nominal screen. */
  scale: number;
  resets: boolean;
};

/** The largest digit height whose group, centred on the dial, passes the chord test (0 if none does). */
export function chordMaxH(innerR: number, cells: number): number {
  for (let h = Math.floor(2 * innerR); h >= 1; h -= 1) {
    if (chordCheck({ innerR, cy: 0, digitCy: 0, h, cells }).ok) return h;
  }
  return 0;
}

/** Lowest ink below the dial centre: the tick ends at the open gap's edges, or the window word. */
function dialBottom(r: number, wordH: number): number {
  const tickEnd = Math.SQRT1_2 * (r + TICK_DIAL_OUT) + TICK_WIDTH / 2;
  return Math.max(tickEnd, 0.6 * r + wordH);
}

/** Everything one layout attempt shares across its tiles. */
type Plan = {
  mode: LayoutMode;
  variant: Variant;
  outer: number;
  ir: number;
  h2: number;
  h3: number;
  maxRows: number;
  resets: boolean;
  compactName: boolean;
  shortCodes: boolean;
  /** Text and chrome scale. */
  ts: number;
  maxRowsW: number;
  scale: number;
  listed: TileGeom["listed"];
};

/** A dial with its digits, or null when the digits would be unreadable or fail the chord test. */
function dialPlan(outer: number, inner: number | undefined, h2Want: number, h3Want: number) {
  if (!(outer > 0)) return null;
  const ir = inner ?? (outer / 2) * PHONE_INNER_RATIO;
  const h2 = Math.min(Math.round(h2Want), chordMaxH(ir, 2));
  const h3 = Math.min(Math.round(h3Want), chordMaxH(ir, 3));
  if (h2 < MIN_DIGITS || h3 < MIN_DIGITS) return null;
  return { outer, ir, h2, h3 };
}

/** The narrowest trimmed bar (20 whole cells and 19 gaps) at least `minW` wide. */
function trimUp(minW: number): number {
  const cell = Math.max(1, Math.ceil((minW - (BAR_CELLS - 1) * BAR_GAP) / BAR_CELLS));
  return BAR_CELLS * cell + (BAR_CELLS - 1) * BAR_GAP;
}

/** A row's height. Without a reset line it still keeps room for the threshold ticks' overhang below the bar. */
function rowHeight(withReset: boolean, ts: number): number {
  const base = (TEXT.rowLabel + ROW_BAR_GAP + ROW_BAR_H) * ts;
  return withReset ? base + (ROW_BAR_GAP + TEXT.rowReset) * ts : base + TICK_BAR_OVERHANG;
}

function contains(outer: Box, inner: Box, eps = 0.01): boolean {
  return (
    inner.x >= outer.x - eps &&
    inner.y >= outer.y - eps &&
    inner.x + inner.w <= outer.x + outer.w + eps &&
    inner.y + inner.h <= outer.y + outer.h + eps
  );
}

function layoutOne(tile: Box, plan: Plan, feed: DeviceFeed, index: number, span: boolean): TileGeom | null {
  const { ts } = plan;
  const inner: Box = { x: tile.x + TILE_PAD, y: tile.y + TILE_PAD, w: tile.w - 2 * TILE_PAD, h: tile.h - 2 * TILE_PAD };
  const compactName = plan.variant === "compact" || plan.compactName;
  const nameH = (compactName ? NAME_ROW_COMPACT : NAME_ROW) * ts;
  const nameSize = (compactName ? TEXT.nameCompact : TEXT.name) * ts;
  const wordH = WORD_H * ts;
  const statusBlock = (STATUS_GAP + STATUS_H) * ts;

  const r = plan.outer / 2;
  const top = r + TICK_DIAL_OUT;
  const bottom = dialBottom(r, wordH);
  const dialW = 2 * (r + TICK_DIAL_OUT);
  const dialH = top + bottom;

  const state = feedState(feed);
  const rowsWanted = rowWindows(feed, plan.maxRows);
  // A state word takes the reset line's place even where resets are dropped.
  const withReset = plan.resets || state !== null;
  const rowH = rowHeight(withReset, ts);
  const rowsH = rowsWanted.length ? rowsWanted.length * rowH + (rowsWanted.length - 1) * ROW_GAP * ts : 0;

  const name: Box = { x: inner.x, y: inner.y, w: inner.w, h: nameH };
  const area: Box = { x: inner.x, y: inner.y + nameH, w: inner.w, h: inner.h - nameH };
  let cx: number;
  let cy: number;
  const rows: RowGeom[] = [];
  const makeRow = (x: number, y: number, w: number): RowGeom => {
    const label: Box = { x, y, w, h: TEXT.rowLabel * ts };
    const bar: Box = { x, y: y + (TEXT.rowLabel + ROW_BAR_GAP) * ts, w, h: ROW_BAR_H * ts };
    const row: RowGeom = { box: { x, y, w, h: rowH }, label, bar };
    if (withReset) row.reset = { x, y: bar.y + bar.h + ROW_BAR_GAP * ts, w, h: TEXT.rowReset * ts };
    return row;
  };

  const sideways = plan.variant === "wide" || span;
  if (sideways) {
    // Dial (with its window word and status line) on the left, rows on the right, centred as one group.
    const leftH = dialH + statusBlock;
    if (leftH > area.h + 0.01 || dialW > area.w + 0.01) return null;
    let rowsW = 0;
    let gap = ROWS_GAP * ts;
    if (rowsWanted.length) {
      if (rowsH > area.h + 0.01) return null;
      // The bar trims to whole cells; the row is the bar's width, so the value lines up with the bar's end.
      rowsW = barTrim(Math.min(Math.max(plan.maxRowsW, MIN_ROWS_W * ts), area.w - dialW - gap));
      if (rowsW < MIN_ROWS_W * ts) {
        // Close the gutter before giving up on the rows.
        rowsW = trimUp(MIN_ROWS_W * ts);
        gap = area.w - dialW - rowsW;
        if (gap < MIN_ROWS_GAP * ts) return null;
      }
    }
    const groupW = dialW + (rowsW ? gap + rowsW : 0);
    const x0 = area.x + (area.w - groupW) / 2;
    cx = x0 + dialW / 2;
    cy = area.y + (area.h - leftH) / 2 + top;
    if (rowsW) {
      const rx = x0 + dialW + gap;
      let ry = area.y + (area.h - rowsH) / 2;
      for (let i = 0; i < rowsWanted.length; i += 1) {
        rows.push(makeRow(rx, ry, rowsW));
        ry += rowH + ROW_GAP * ts;
      }
    }
  } else {
    // Tall and compact: dial, window word and status line, then the rows, centred under the name.
    const rowsBlock = rowsWanted.length ? ROW_GAP * ts + rowsH : 0;
    const stackH = dialH + statusBlock + rowsBlock;
    if (stackH > area.h + 0.01 || dialW > area.w + 0.01) return null;
    cx = area.x + area.w / 2;
    const y0 = area.y + (area.h - stackH) / 2;
    cy = y0 + top;
    let rowsW = barTrim(Math.min(area.w, Math.max(dialW, 140 * ts)));
    if (rowsW < MIN_ROWS_W * ts) rowsW = trimUp(MIN_ROWS_W * ts);
    if (rowsWanted.length && rowsW > area.w + 0.01) return null;
    let ry = y0 + dialH + statusBlock + ROW_GAP * ts;
    for (let i = 0; i < rowsWanted.length; i += 1) {
      rows.push(makeRow(cx - rowsW / 2, ry, rowsW));
      ry += rowH + ROW_GAP * ts;
    }
  }

  const dialBox: Box = { x: cx - dialW / 2, y: cy - top, w: dialW, h: dialH };
  const wordW = Math.max(0, 1.2 * r - 4);
  const word: Box = { x: cx - wordW / 2, y: cy + 0.6 * r, w: wordW, h: wordH };
  // Beside rows the status line keeps to the dial's column; a tall tile can give it more room.
  const statusW = sideways ? dialW : Math.min(area.w, Math.max(dialW, 128 * ts));
  const status: Box = { x: cx - statusW / 2, y: dialBox.y + dialBox.h + STATUS_GAP * ts, w: statusW, h: STATUS_H * ts };
  const groupW = Math.max(groupWidth(plan.h2, 2), groupWidth(plan.h3, 3));
  const groupH = Math.max(plan.h2, plan.h3);
  const digitsBox: Box = { x: cx - groupW / 2, y: cy - groupH / 2, w: groupW, h: groupH };

  const geom: TileGeom = {
    index,
    variant: span ? "wide" : plan.variant,
    span,
    mode: plan.mode,
    tile,
    name,
    nameSize,
    dial: { cx, cy, r, ir: plan.ir, box: dialBox },
    digits: { h2: plan.h2, h3: plan.h3, cy, box: digitsBox },
    word,
    wordSize: TEXT.word * ts,
    status,
    statusSize: TEXT.status * ts,
    rows,
    rowLabelSize: TEXT.rowLabel * ts,
    rowResetSize: TEXT.rowReset * ts,
    shortCodes: plan.shortCodes,
    listed: plan.listed,
    scale: plan.scale,
    resets: plan.resets,
  };
  // Every box inside the tile.
  for (const b of [name, dialBox, status, ...rows.map((row) => row.box)]) if (!contains(inner, b)) return null;
  return geom;
}

/** Where tile `i` of `n` sits in a cols×rows grid of `tileW`×`tileH` cells; the last tile spans the leftover columns. */
function tileBoxes(n: number, cols: number, tileW: number, tileH: number): { box: Box; span: boolean }[] {
  const rows = Math.ceil(n / cols);
  const free = cols * rows - n;
  const out: { box: Box; span: boolean }[] = [];
  for (let i = 0; i < n; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const spanCols = i === n - 1 && free > 0 ? free + 1 : 1;
    out.push({
      box: {
        x: col * (tileW + GRID_GAP),
        y: row * (tileH + GRID_GAP),
        w: spanCols * tileW + (spanCols - 1) * GRID_GAP,
        h: tileH,
      },
      span: spanCols > 1,
    });
  }
  return out;
}

/** Tiles of a cols-wide grid that fills a w×h box. */
function fillBoxes(n: number, cols: number, w: number, h: number) {
  const rows = Math.ceil(n / cols);
  return tileBoxes(n, cols, (w - GRID_GAP * (cols - 1)) / cols, (h - GRID_GAP * (rows - 1)) / rows);
}

/** The spec's variant rule for a size the table doesn't list. */
export function fallbackVariant(w: number, h: number): Variant {
  if (w / h >= 1.2) return "wide";
  if (Math.min(w, h) < 200) return "compact";
  return "tall";
}

function layoutAll(boxes: { box: Box; span: boolean }[], plan: Plan, feeds: readonly DeviceFeed[]): TileGeom[] | null {
  const out: TileGeom[] = [];
  for (let i = 0; i < boxes.length; i += 1) {
    const g = layoutOne(boxes[i].box, plan, feeds[i], i, boxes[i].span);
    if (!g) return null;
    out.push(g);
  }
  return out;
}

/** An off-table plan: a `d` px dial in `variant` tiles, digits at the 7–8 feed table's ratio. */
function fitPlan(mode: LayoutMode, variant: Variant, d: number, withRows: boolean, ts: number, listedDial: number): Plan | null {
  const dp = dialPlan(d, undefined, d * FIT_DIGIT_RATIO, threeDigitH(d * FIT_DIGIT_RATIO));
  if (!dp) return null;
  return {
    mode,
    variant,
    ...dp,
    maxRows: withRows ? (variant === "wide" ? 2 : 1) : 0,
    resets: false,
    compactName: true,
    shortCodes: true,
    ts,
    maxRowsW: MAX_ROWS_W,
    scale: d / listedDial,
    listed: { dial: d, digits: dp.h2, digits3: dp.h3 },
  };
}

export type TileLayoutOptions = {
  /** The page's viewport in CSS px, for the one-feed portrait dial `min(80vw, 45vh)`. Defaults to the nominal Pixel 5 chrome around the box. */
  viewport?: { w: number; h: number };
};

/**
 * Lays out up to eight feeds in a `w`×`h` content box (spec §2 grid table).
 * Landscape when w > h. Returns one geometry per feed, in roster order; in
 * `scroll` mode the tiles extend past the box.
 */
export function tileLayout(
  n: number,
  w: number,
  h: number,
  feeds: readonly DeviceFeed[],
  options: TileLayoutOptions = {},
): TileGeom[] {
  const count = Math.max(0, Math.min(8, Math.floor(n), feeds.length));
  if (count === 0 || !(w > 0) || !(h > 0)) return [];
  const landscape = w > h;
  const entry = gridEntry(count, landscape);
  const nominal = landscape ? NOMINAL.landscape : NOMINAL.portrait;
  const nominalVp = landscape ? NOMINAL_VIEWPORT.landscape : NOMINAL_VIEWPORT.portrait;
  const vp = options.viewport ?? { w: w + nominalVp.w - nominal.w, h: h + nominalVp.h - nominal.h };
  // Larger than the nominal screen: everything grows. Smaller: the table's sizes hold until they cannot fit.
  const grow = Math.max(1, Math.min(w / nominal.w, h / nominal.h));
  const boxes = fillBoxes(count, entry.cols, w, h);

  // The table's dial for this box (D) against its nominal size (N): fixed entries scale with the screen;
  // the one-feed dials follow their rules, and their digits grow with the dial but never fall below the table.
  let tableDial: number;
  let nominalDial: number;
  // A second, smaller dial to try when the first leaves the table (the one-feed landscape rule only).
  let fallbackDial: number | null = null;
  if (entry.dial === "fill-wide") {
    // Spec: tile height − 52. On a shorter row that formula shrinks the dial before the open-gap stack needs it
    // to, so the nominal dial is tried first and the formula is the fallback.
    nominalDial = nominal.h - FILL_WIDE_RESERVE;
    const formula = boxes[0].box.h - FILL_WIDE_RESERVE * grow;
    tableDial = Math.max(formula, nominalDial * grow);
    if (formula < tableDial) fallbackDial = formula;
  } else if (entry.dial === "fill-tall") {
    tableDial = Math.min(0.8 * vp.w, 0.45 * vp.h);
    nominalDial = Math.min(0.8 * nominalVp.w, 0.45 * nominalVp.h);
  } else {
    tableDial = entry.dial * grow;
    nominalDial = entry.dial;
  }
  let listed = {
    dial: typeof entry.dial === "number" ? entry.dial : tableDial,
    digits: entry.digits,
    digits3: threeDigitH(entry.digits),
  };
  const tablePlan = (shrink: number, resets: boolean, compactName: boolean, text = 1): Plan | null => {
    const outer = tableDial * shrink;
    // Digits keep the table's size while the dial gives up a little; the chord test caps them if it must.
    const k = Math.max(1, tableDial / nominalDial);
    const inner = entry.inner && typeof entry.dial === "number" ? ((entry.inner / entry.dial) * outer) / 2 : undefined;
    const dp = dialPlan(outer, inner, entry.digits * k, threeDigitH(entry.digits) * k);
    if (!dp) return null;
    return {
      mode: "table",
      variant: entry.variant,
      ...dp,
      maxRows: entry.maxRows,
      resets,
      compactName,
      shortCodes: entry.shortCodes === true,
      // On a big screen that still needs a smaller dial, the text gives up the same share (never below scale 1).
      ts: Math.max(1, grow * shrink) * text,
      maxRowsW: maxRowsW(count, w),
      scale: outer / nominalDial,
      listed,
    };
  };
  const tryPlan = (plan: Plan | null, b = boxes) => (plan ? layoutAll(b, plan, feeds) : null);

  // 1. The table, with the spec's drop chain: resets, then the name row (and the resets come back if that was enough).
  // All tiles of one layout share one plan, so no feed looks more important than its neighbours.
  // The dial gives way last, in 1% steps, and each step runs the whole chain again: a dial that is only too wide
  // for its tile (landscape 4 on the 22 px inset) keeps its reset lines and its full-size name.
  const chain = entry.resets
    ? ([
        [true, false],
        [false, false],
        [true, true],
        [false, true],
      ] as const)
    : ([
        [false, false],
        [false, true],
      ] as const);
  const steps = Math.round((1 - MIN_TABLE_SHRINK) * 100);
  // Where nothing had to be given up, the words grow into the room that is left, as long as every
  // tile takes the same size and no row has to shorten its label for it.
  const growText = (base: TileGeom[]): TileGeom[] => {
    const code = (g: TileGeom, i: number) => rowLabelText(rowWindows(feeds[g.index], g.rows.length)[i], g.rows[i].label.w, g.rowLabelSize, g.shortCodes);
    for (let text = textGrowth(count, landscape); text > 1.01; text -= 0.05) {
      const got = tryPlan(tablePlan(1, entry.resets, false, text));
      const kept = got?.every((g, t) => g.rows.every((_, i) => code(g, i).fits && code(g, i).code === code(base[t], i).code));
      if (got && kept) return got;
    }
    return base;
  };
  const runTable = () => {
    for (let step = 0; step <= steps; step += 1) {
      for (const [resets, compactName] of chain) {
        const got = tryPlan(tablePlan(1 - step / 100, resets, compactName));
        if (got) return step === 0 && resets === entry.resets && !compactName ? growText(got) : got;
      }
    }
    return null;
  };

  // 2. Off the table: every column count, the spec's variant rule, the largest dial that fits.
  const runFit = (): TileGeom[] | null => {
    let best: { tiles: TileGeom[]; score: number } | null = null;
    for (let cols = 1; cols <= count; cols += 1) {
      const grid = fillBoxes(count, cols, w, h);
      const cell = grid[0].box;
      const variant = fallbackVariant(cell.w, cell.h);
      const dMax = Math.floor(Math.min(cell.w - 2 * TILE_PAD - 2 * TICK_DIAL_OUT, cell.h - 2 * TILE_PAD));
      for (const withRows of [true, false]) {
        // Rows carry the other windows' readings, so a layout with them gets a 15% edge.
        const weight = withRows ? 1.15 : 1;
        for (let d = dMax; d >= MIN_DIAL; d -= 1) {
          if (best && d * weight <= best.score) break;
          const got = tryPlan(fitPlan("fit", variant, d, withRows, grow, nominalDial), grid);
          if (got) {
            best = { tiles: got, score: d * weight };
            break;
          }
        }
      }
    }
    return best?.tiles ?? null;
  };

  // The nominal one-feed dial wins unless it had to shrink below the spec formula; then the formula runs.
  const first = runTable();
  // The table is drawn for a phone's long, thin screen. On a much squarer one (a tablet) it leaves small dials in tall
  // tiles, so there a free fit with clearly larger dials wins.
  const stretch = (w / nominal.w) / (h / nominal.h);
  if (first && count > 1 && Math.max(stretch, 1 / stretch) > 1.4) {
    const free = runFit();
    if (free && free[0].dial.r >= first[0].dial.r * 1.25) return free;
  }
  if (first && (fallbackDial === null || first[0].dial.r * 2 >= fallbackDial - 0.01)) return first;
  if (fallbackDial !== null) {
    tableDial = fallbackDial;
    listed = { ...listed, dial: fallbackDial };
    const second = runTable();
    if (second) return second;
  }
  if (first) return first;

  const free = runFit();
  if (free) return free;

  // 3. Scroll: tiles at a readable minimum, in a grid that runs past the box.
  const cols = Math.max(1, Math.min(count, entry.cols, Math.floor((w + GRID_GAP) / (MIN_DIAL + 2 * TICK_DIAL_OUT + 2 * TILE_PAD + GRID_GAP))));
  const tileW = Math.max(MIN_DIAL + 2 * TICK_DIAL_OUT + 2 * TILE_PAD, (w - GRID_GAP * (cols - 1)) / cols);
  const variant: Variant = tileW < 200 ? "compact" : "tall";
  const d = Math.max(MIN_DIAL, Math.min(112, Math.floor(tileW - 2 * TILE_PAD - 2 * TICK_DIAL_OUT)));
  for (const withRows of [true, false]) {
    const plan = fitPlan("scroll", variant, d, withRows, 1, nominalDial);
    if (!plan) continue;
    for (let tileH = d; tileH <= 4 * d + 200; tileH += 2) {
      const got = tryPlan(plan, tileBoxes(count, cols, tileW, tileH));
      if (got) return got;
    }
  }
  return [];
}

/** Digit height for a value at a tile: three-digit size when either end of a tween needs three cells. */
export function digitHeight(geom: TileGeom, ...values: (number | null | undefined)[]): number {
  const cells = Math.max(...values.map((v) => digitCells(v)));
  return cells >= 3 ? geom.digits.h3 : geom.digits.h2;
}
