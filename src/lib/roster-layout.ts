/**
 * Roster layout A ("full-width rows") in CYD pixels: a line-for-line mirror of
 * firmware/include/cyd_roster.h, which the device draws with. Pure, so vitest
 * checks it without a browser, and `tests/roster-golden.test.ts` prints the
 * same golden table as `cyd_roster_test` (firmware/tests/golden/roster_a.txt).
 * If either side changes a rule, that table stops matching on the other side.
 * Change both sides together and regenerate the file with
 * `cyd_roster_test --write firmware/tests/golden/roster_a.txt`.
 *
 * One row per feed. The rows split the content area (y 26 to H-26) by integer
 * division, and every row but the first gets a 1 px `panel` separator on its
 * first pixel row, from x 8 to W-8. One page template, sized for the shortest
 * row, places every row's parts:
 *
 * - **portrait** ("beside"): the name with the status right-aligned at W-8 on
 *   its line, then the window line under it across [8, W-8).
 * - **landscape**: a name column at x 8-92, and the window line [98, W-8)
 *   centred in the row. The status goes under the name ("stack"), at a 13 px
 *   pitch drawn transparent ("stack-tight", 6 feeds), or on the name's line in
 *   a short form ("beside-col", 7-8 feeds; dropped rather than cut the name).
 *
 * Each window gets a slot: code (accent), bar (2 px cells or wider, at most
 * 20, 1 px gaps, no threshold ticks), and percent (right-aligned). Text widths
 * come from TFT_eSPI's own tables (FONT2 / FONT4 `textWidth`), so "fits" here
 * means fits on the panel.
 */

import type { DeviceFeed, DeviceWindow } from "@/lib/types";

export type Rect = { x: number; y: number; w: number; h: number };
export type TftFont = 2 | 4;

/** C integer division (truncates toward zero), so negative intermediates match the firmware. */
const idiv = (a: number, b: number): number => Math.trunc(a / b);

// ------------------------------------------------------------------ fonts

/** TFT_eSPI widtbl_f16 (FONT2), chars 32-127. Same table as firmware/tests/tft_font_widths.h. */
const FONT2_W = [
  6, 3, 4, 9, 8, 9, 9, 3, 7, 7, 8, 6, 3, 6, 5, 7, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 3, 3, 6, 6, 6, 8,
  9, 8, 8, 8, 8, 8, 8, 8, 8, 4, 8, 8, 7, 10, 8, 8, 8, 8, 8, 8, 8, 8, 8, 10, 8, 8, 8, 4, 7, 4, 7, 9,
  5, 7, 7, 7, 7, 7, 6, 7, 7, 4, 5, 6, 4, 8, 7, 8, 7, 8, 6, 6, 5, 7, 8, 8, 6, 7, 7, 5, 3, 5, 8, 6,
];

/** TFT_eSPI widtbl_f32 (FONT4), chars 32-127. */
const FONT4_W = [
  5, 8, 8, 19, 14, 21, 17, 6, 8, 8, 12, 10, 7, 8, 7, 8, 14, 14, 14, 14, 14, 14, 14, 14,
  14, 14, 7, 7, 14, 9, 14, 13, 25, 16, 17, 18, 18, 16, 15, 19, 18, 6, 13, 17, 13, 21, 18, 19,
  16, 19, 17, 16, 14, 18, 15, 23, 15, 16, 16, 9, 13, 9, 12, 13, 9, 14, 15, 13, 15, 14, 8, 15,
  15, 6, 6, 12, 6, 22, 15, 15, 15, 15, 8, 12, 7, 14, 12, 18, 13, 13, 12, 13, 13, 13, 15, 1,
];

/** Line heights in px: FONT2 (16 px cell), FONT4 (26 px cell). */
export const FONT_H: Record<TftFont, number> = { 2: 16, 4: 26 };

/** TFT_eSPI textWidth for FONT2/4: the table widths, any char outside 32-127 counted as a space. */
export function tftWidth(text: string, font: TftFont): number {
  const table = font === 4 ? FONT4_W : FONT2_W;
  let w = 0;
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    w += table[c > 31 && c < 128 ? c - 32 : 0];
  }
  return w;
}

const tw2 = (s: string) => tftWidth(s, 2);
const tw4 = (s: string) => tftWidth(s, 4);

/**
 * cydFitText: the text when it fits `maxW`, else its longest prefix (trailing
 * spaces dropped) that fits with `.` appended, else "". `outN` is the C buffer
 * size: text that would not fit the buffer counts as too wide.
 */
export function fitTft(text: string, maxW: number, font: TftFont, outN = 48): string {
  const out = text.slice(0, outN - 1);
  if (text.length < outN && tftWidth(out, font) <= maxW) return out;
  for (let len = out.length - 1; len > 0; len -= 1) {
    let cut = len;
    while (cut > 0 && out[cut - 1] === " ") cut -= 1;
    if (cut === 0 || cut + 2 > outN || cut + 2 > 48) continue;
    const buf = `${out.slice(0, cut)}.`;
    if (tftWidth(buf, font) <= maxW) return buf;
  }
  return "";
}

// ------------------------------------------------------------------ constants (cyd_roster.h CYD_RA_*)

export const CYD_EDGE = 8;
export const CONTENT_TOP = 26;
export const CONTENT_BOTTOM_INSET = 26;
export const FEEDS_MIN = 2;
export const FEEDS_MAX = 8;
export const WINS_MAX = 3;
const SEP_H = 1;
const FONT4_SLACK = 6;
const TIGHT_PITCH = 13;
const TIGHT_H = TIGHT_PITCH + FONT_H[2];
const P_GAP_MAX = 12;
const L_GAP_MAX = 6;
export const L_NAME_W = 84;
const COL_GAP = 6;
const BESIDE_GAP = 4;
const P_STATUS_W = 104;
const L_BESIDE_STATUS_W = 44;
export const SLOT_GAP = 6;
const CODE_GAP = 2;
const PCT_GAP = 3;
export const BAR_MIN_W = 11;
const CELL_MIN = 2;
const BAR_GAP = 1;
export const BAR_CELLS_MAX = 20;
const CODE_MIN = "5H";
const PCT_MIN = "99%";
export const IDLE_WORD = "idle";
const NAME_N = 24;
const STATUS_N = 32;
const TEXT_N = 8;

export type RosterMode = "beside" | "stack" | "stack-tight" | "beside-col";
export type StatusKind = "none" | "state" | "bal" | "reset" | "spend" | "eta";

export function screenSize(landscape: boolean): { w: number; h: number } {
  return landscape ? { w: 320, h: 240 } : { w: 240, h: 320 };
}

// ------------------------------------------------------------------ rows

/** cydRaFeeds: the count the rows are laid out for, 2-8. */
export const rosterFeeds = (n: number): number => Math.min(FEEDS_MAX, Math.max(FEEDS_MIN, n));
export const contentH = (h: number): number => h - CONTENT_BOTTOM_INSET - CONTENT_TOP;

/** Row i's top (row n's top is the content bottom): content top + floor(i * contentH / n). */
export function rowTop(h: number, n: number, i: number): number {
  const nn = rosterFeeds(n);
  const ii = Math.min(nn, Math.max(0, i));
  return CONTENT_TOP + idiv(ii * contentH(h), nn);
}

/** Row i, from the left text edge to the right one (x 8 to W-8). */
export function rosterRow(w: number, h: number, n: number, i: number): Rect {
  const top = rowTop(h, n, i);
  return { x: CYD_EDGE, y: top, w: w - 2 * CYD_EDGE, h: rowTop(h, n, i + 1) - top };
}

export const sepY = (h: number, n: number, i: number): number => (i > 0 ? rowTop(h, n, i) : -1);
export const innerMin = (h: number, n: number): number => idiv(contentH(h), rosterFeeds(n)) - SEP_H;
export const font4Fits = (inner: number): boolean => inner >= FONT_H[4] + FONT_H[2] + FONT4_SLACK;
export const barHeight = (inner: number): number => (inner < 40 ? 8 : inner < 64 ? 10 : 12);

// ------------------------------------------------------------------ page template

export type RosterPage = {
  w: number;
  h: number;
  n: number;
  land: boolean;
  font: TftFont;
  mode: RosterMode;
  transparent: boolean;
  innerMin: number;
  nameX: number;
  nameDy: number;
  statusX: number;
  statusDy: number;
  statusRoom: number;
  statusRight: boolean;
  statusShort: boolean;
  /** Offer `RESET 4H 59M` (rosterLayout clears it page-wide: a row misses it, or it costs FONT4 or a whole name). */
  resetWord: boolean;
  slotX0: number;
  slotX1: number;
  slotDy: number;
  barH: number;
};

/** cydRaPage: font 2 or 4; 4 falls back to 2 when the rows are too short for it. */
export function rosterPage(w: number, h: number, n: number, font: TftFont): RosterPage {
  const nn = rosterFeeds(n);
  const inner = innerMin(h, nn);
  const f: TftFont = font === 4 && font4Fits(inner) ? 4 : 2;
  const fh = FONT_H[f];
  const base = {
    w,
    h,
    n: nn,
    land: w > h,
    font: f,
    innerMin: inner,
    barH: barHeight(inner),
    nameX: CYD_EDGE,
    slotX1: w - CYD_EDGE,
    resetWord: true,
  };
  if (!base.land) {
    const free = Math.max(0, inner - fh - FONT_H[2]);
    const gap = Math.min(idiv(free, 3), P_GAP_MAX);
    const pad = idiv(free - gap, 2);
    return {
      ...base,
      mode: "beside",
      transparent: false,
      nameDy: pad,
      statusDy: pad + idiv(fh - FONT_H[2], 2),
      slotDy: pad + fh + gap,
      statusX: w - CYD_EDGE,
      statusRight: true,
      statusRoom: P_STATUS_W,
      statusShort: false,
      slotX0: CYD_EDGE,
    };
  }
  const land = { ...base, slotX0: CYD_EDGE + L_NAME_W + COL_GAP, slotDy: idiv(inner - FONT_H[2], 2) };
  if (inner >= fh + FONT_H[2]) {
    const free = inner - fh - FONT_H[2];
    const gap = Math.min(idiv(free, 3), L_GAP_MAX);
    const nameDy = idiv(inner - (fh + gap + FONT_H[2]), 2);
    return {
      ...land,
      mode: "stack",
      transparent: false,
      nameDy,
      statusDy: nameDy + fh + gap,
      statusX: CYD_EDGE,
      statusRight: false,
      statusRoom: L_NAME_W,
      statusShort: false,
    };
  }
  if (inner >= TIGHT_H) {
    const nameDy = idiv(inner - TIGHT_H, 2);
    return {
      ...land,
      mode: "stack-tight",
      transparent: true,
      nameDy,
      statusDy: nameDy + TIGHT_PITCH,
      statusX: CYD_EDGE,
      statusRight: false,
      statusRoom: L_NAME_W,
      statusShort: false,
    };
  }
  return {
    ...land,
    mode: "beside-col",
    transparent: false,
    nameDy: land.slotDy,
    statusDy: land.slotDy,
    statusX: CYD_EDGE + L_NAME_W,
    statusRight: true,
    statusRoom: L_BESIDE_STATUS_W,
    statusShort: true,
  };
}

/** cydRaNameRoom: the name's width beside a status `statusW` px wide (0 = none). */
export function nameRoom(p: RosterPage, statusW: number): number {
  if (!p.land) return p.w - 2 * CYD_EDGE - (statusW > 0 ? statusW + COL_GAP : 0);
  if (p.mode === "beside-col") return L_NAME_W - (statusW > 0 ? statusW + BESIDE_GAP : 0);
  return L_NAME_W;
}

/** cydRaStatusKept: in beside-col rows the name wins, and a status that would cut it is dropped (0). */
export function statusKept(p: RosterPage, nameW: number, statusW: number): number {
  if (p.mode === "beside-col" && statusW > 0 && nameW > nameRoom(p, statusW)) return 0;
  return statusW;
}

export const statusLeft = (p: RosterPage, statusW: number): number => (p.statusRight ? p.statusX - statusW : p.statusX);

/** cydRaChooseFont: FONT4 when the rows are tall enough and every name fits its room in FONT4. */
export function chooseFont(w: number, h: number, n: number, names: string[], statusW: number[]): TftFont {
  if (!font4Fits(innerMin(h, n))) return 2;
  const p = rosterPage(w, h, n, 4);
  for (let i = 0; i < n && i < FEEDS_MAX; i += 1) {
    if (tw4(names[i] ?? "") > nameRoom(p, statusW[i])) return 2;
  }
  return 4;
}

// ------------------------------------------------------------------ slots and bars

export const barCells = (w: number): number => Math.min(BAR_CELLS_MAX, Math.max(1, idiv(w + BAR_GAP, CELL_MIN + BAR_GAP)));
export function barCell(w: number, cells: number): number {
  const c = Math.max(1, cells);
  return Math.max(1, idiv(w - (c - 1) * BAR_GAP, c));
}
export const barTrim = (w: number, cells: number): number => Math.max(1, cells) * barCell(w, cells) + (Math.max(1, cells) - 1) * BAR_GAP;
/** segLitCount, in integers: ceil(p * n / 100), capped at n. */
export function litCells(pct: number, n: number): number {
  if (pct <= 0) return 0;
  if (pct >= 100) return n;
  return idiv(pct * n + 99, 100);
}

export type RosterSlot = {
  x0: number;
  x1: number;
  codeX: number;
  codeW: number;
  barX: number;
  barW: number;
  cells: number;
  pctRight: number;
  pctW: number;
  textDy: number;
  barDy: number;
  barH: number;
};

/** cydRaSlot: window k of m on the page's window line. */
export function rosterSlot(p: RosterPage, k: number, m: number, code: string, pct: string): RosterSlot {
  const mm = Math.min(WINS_MAX, Math.max(1, m));
  const kk = Math.min(mm - 1, Math.max(0, k));
  const span = p.slotX1 - p.slotX0 + SLOT_GAP;
  const x0 = p.slotX0 + idiv(kk * span, mm);
  const x1 = p.slotX0 + idiv((kk + 1) * span, mm) - SLOT_GAP;
  const pctW = Math.max(tw2(pct), tw2(PCT_MIN));
  let codeW = code ? Math.max(tw2(code), tw2(CODE_MIN)) : 0;
  const barRight = x1 - pctW - PCT_GAP;
  let barX = x0 + codeW + (codeW > 0 ? CODE_GAP : 0);
  if (barRight - barX < BAR_MIN_W && codeW > 0) {
    codeW = Math.max(0, barRight - BAR_MIN_W - CODE_GAP - x0);
    barX = x0 + codeW + (codeW > 0 ? CODE_GAP : 0);
  }
  const barW = barRight - barX;
  return {
    x0,
    x1,
    codeX: x0,
    codeW,
    barX,
    barW,
    cells: barCells(barW),
    pctRight: x1,
    pctW,
    textDy: p.slotDy,
    barDy: p.slotDy + idiv(FONT_H[2] - p.barH, 2),
    barH: p.barH,
  };
}

// ------------------------------------------------------------------ the feed as the firmware parses it

/** One window as main.cpp holds it (WinData). */
export type RosterWinIn = { k: string; pct: number; resetMin: number; idle: boolean; disp: string };
/** One feed as main.cpp holds it (FeedData): what the layout reads. */
export type RosterFeedIn = { name: string; stale: boolean; ghost: boolean; pd: string; eta: string; w: RosterWinIn[] };

/** cydAsciiFold: every code point outside printable ASCII becomes one `?`, at most outN - 1 chars. */
export function asciiFold(text: string, outN: number): string {
  let out = "";
  for (const ch of text) {
    if (out.length + 1 >= outN) break;
    const c = ch.codePointAt(0) ?? 0;
    out += c >= 0x20 && c < 0x7f ? ch : "?";
  }
  return out;
}

const intOr = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : fallback);

/** main.cpp's payload parse, field for field: name folded to 19 chars, k 3, d 7, pd 9, at most 3 windows. */
export function rosterFeedIn(feed: DeviceFeed): RosterFeedIn {
  return {
    name: asciiFold(feed.n ?? "FEED", 20),
    stale: !!feed.st,
    ghost: !!feed.g,
    pd: (feed.pd ?? "").slice(0, 9),
    eta: (feed.eta ?? "").slice(0, 17),
    w: feed.w.slice(0, WINS_MAX).map((w) => ({
      k: (w.k ?? "?").slice(0, 3),
      pct: intOr(w.p, 0),
      resetMin: intOr(w.r, -1),
      idle: !!w.i,
      disp: (w.d ?? "").slice(0, 7),
    })),
  };
}

// ------------------------------------------------------------------ windows and text

export type FeedStateWord = "" | "WAITING" | "STALE" | "TRACKED";
/** cydFeedState + cydStateWord. */
export function feedStateWord(f: RosterFeedIn): FeedStateWord {
  if (f.w.length === 0) return "WAITING";
  if (f.stale) return "STALE";
  if (f.ghost) return "TRACKED";
  return "";
}

/** cydRaDialWindow: the highest live percent, first on ties; -1 when every window is idle. */
export function dialWindow(w: RosterWinIn[]): number {
  let best = -1;
  w.slice(0, WINS_MAX).forEach((x, i) => {
    if (x.idle) return;
    if (best < 0 || x.pct > w[best].pct) best = i;
  });
  return best;
}

/** cydRaSoonestReset: the smallest reset among windows that are not idle, not BAL and sent one; first on ties. */
export function soonestReset(w: RosterWinIn[]): number {
  let best = -1;
  w.slice(0, WINS_MAX).forEach((x, i) => {
    if (x.idle || x.resetMin < 0 || x.k === "BAL") return;
    if (best < 0 || x.resetMin < w[best].resetMin) best = i;
  });
  return best;
}

/** cydRaBalWindow: the first live BAL window, or -1. */
export const balWindow = (w: RosterWinIn[]): number => w.slice(0, WINS_MAX).findIndex((x) => !x.idle && x.k === "BAL");

/** cydPctText / cydRaPctText: `47%`, `999+`, `idle` or `--`. */
export function pctText(pct: number, idle: boolean, waiting: boolean): string {
  if (waiting) return "--";
  if (idle) return IDLE_WORD;
  const p = Math.max(0, pct);
  return p > 999 ? "999+" : `${p}%`;
}

/** cydEtaShort: a run-out without its word, `~SUN 4AM`; a window's code stays, `W ~SAT 11PM`. */
export const etaShort = (eta: string): string => eta.replace("OUT ", "");
/** cydEtaBrief: where that is still too long, a later day keeps its day (`W ~SAT`) and a time today loses its `~` (`5H 10:40PM`). */
export const etaBrief = (eta: string): string => etaShort(eta).replace(/~(\S+) \S+$|~/, (_, day?: string) => (day ? `~${day}` : ""));

/** cydEtaHour: a time today without its minutes, `5H ~10PM`. */
const etaHour = (eta: string): string => (etaShort(eta).includes(":") ? etaShort(eta).replace(/:\d+/, "") : etaBrief(eta));
/** cydEtaFit: the longest form that fits maxW, else "". */
export const etaFit = (eta: string, maxW: number, measure: (s: string) => number): string =>
  [eta, etaShort(eta), etaBrief(eta), etaHour(eta)].find((t) => measure(t) <= maxW) ?? "";
/** cydEtaKey: the code of the window it belongs to when that is not the fullest one. */
export const etaKey = (eta: string): string => (eta.includes(" OUT ") ? eta.slice(0, eta.indexOf(" OUT ")) : "");

/** cydDurFull, the phone's resetDuration: `32M`, `4H 59M`, `3D 13H`. */
export function durFull(min: number): string {
  const m = Math.max(0, min);
  if (m >= 1440) return `${idiv(m, 1440)}D ${idiv(m % 1440, 60)}H`;
  if (m >= 60) return `${idiv(m, 60)}H ${m % 60}M`;
  return `${m}M`;
}

/** cydDurShort: `32M`, `6H`, `3D`. */
export function durShort(min: number): string {
  const m = Math.max(0, min);
  if (m < 100) return `${m}M`;
  if (m < 6000) return `${idiv(m, 60)}H`;
  return `${idiv(m, 1440)}D`;
}

/** cydRaDollarText: the BAL window's `d`, else the feed's `pd`; null when neither was sent. */
function dollarText(disp: string, pd: string, word: string): string | null {
  const src = disp || pd;
  if (!src) return null;
  return word ? `${src} ${word}` : src;
}

/**
 * cydRaStatusText: the state word, the run-out (`OUT ~SUN 4AM`, `~SUN 4AM`), a live BAL window's dollar text, the
 * soonest reset (idle and BAL skipped), then the spend. Forms longest first,
 * the first that fits the page's status room wins (`RESET 4H 59M`, `4H 59M`,
 * `4H`; `$8.85 LEFT`, `$8.85`; `$2.10 SPENT`, `$2.10`); short-form pages skip
 * the long ones; if none fits, the shortest is cut with `.`.
 */
export function rosterStatusText(p: RosterPage, f: RosterFeedIn): { text: string; kind: StatusKind } {
  const cand: string[] = [];
  let kind: StatusKind;
  const state = feedStateWord(f);
  if (state) {
    kind = "state";
    cand.push(state);
  } else if (f.eta) {
    kind = "eta";
    if (!p.statusShort && p.resetWord) cand.push(f.eta);
    cand.push(etaShort(f.eta), etaBrief(f.eta));
  } else {
    const bal = balWindow(f.w);
    const soon = soonestReset(f.w);
    const plain = bal >= 0 ? dollarText(f.w[bal].disp, f.pd, "") : null;
    if (bal >= 0 && plain) {
      kind = "bal";
      if (!p.statusShort) cand.push(dollarText(f.w[bal].disp, f.pd, "LEFT")!);
      cand.push(plain);
    } else if (soon >= 0) {
      kind = "reset";
      const full = durFull(f.w[soon].resetMin);
      if (!p.statusShort) cand.push(...(p.resetWord ? [`RESET ${full}`] : []), full);
      cand.push(durShort(f.w[soon].resetMin));
    } else if (f.pd) {
      kind = "spend";
      if (!p.statusShort) cand.push(`${f.pd} SPENT`);
      cand.push(f.pd);
    } else {
      return { text: "", kind: "none" };
    }
  }
  for (const c of cand) {
    if (tw2(c) <= p.statusRoom && c.length < STATUS_N) return { text: c, kind };
  }
  return { text: fitTft(cand[cand.length - 1], p.statusRoom, 2, STATUS_N), kind };
}

// ------------------------------------------------------------------ the whole page (cydRaLayout)

export type RosterSlotGeom = RosterSlot & {
  /** The window, or null for a waiting feed's empty slot. */
  win: DeviceWindow | null;
  /** The code as drawn, fitted to codeW (FONT2, top-left at codeX, top + textDy). */
  code: string;
  /** `47%`, `999+`, `idle` or `--` (FONT2, right-aligned at pctRight). */
  pct: string;
  /** Cells lit at the reading: 0 when idle or waiting. */
  lit: number;
  idle: boolean;
  waiting: boolean;
  /** Drawn bar: `cells` cells `cell` px wide with 1 px gaps, `drawn` px in all, at (barX, top + barDy). */
  cell: number;
  drawn: number;
};

export type RosterRowGeom = {
  feed: DeviceFeed;
  row: Rect;
  /** The separator's y (x 8 to W-8, 1 px, `panel`), -1 on row 0. */
  sepY: number;
  top: number;
  /** Fitted name, top-left at (page.nameX, nameY), in page.font. */
  name: string;
  nameY: number;
  /** The room the name was fitted to (cydRaNameRoom); the preview clips its CSS font there. */
  nameRoom: number;
  /** "" when there is none (or it was dropped to keep the name whole). Top-left at (statusX, statusY), FONT2. */
  status: string;
  statusKind: StatusKind;
  statusX: number;
  statusY: number;
  statusW: number;
  slots: RosterSlotGeom[];
};

export type RosterGeom = { page: RosterPage; rows: RosterRowGeom[] };

/** cydRaLayout: every feed (at most 8), every window (at most 3), down to the drawn texts and pixels. */
export function rosterLayout(feeds: DeviceFeed[], landscape: boolean): RosterGeom {
  const { w: W, h: H } = screenSize(landscape);
  const shown = feeds.slice(0, FEEDS_MAX);
  const n = shown.length;
  const ins = shown.map(rosterFeedIn);
  let p = rosterPage(W, H, n, 2);
  const names = ins.map((f) => f.name);
  let statuses = ins.map((f) => rosterStatusText(p, f));
  const resets = () => statuses.filter((s) => s.kind === "reset" || s.kind === "eta");
  const withWord = () => resets().filter((s) => /^RESET |OUT /.test(s.text)).length;
  // The word (RESET, or a run-out's OUT) is all or nothing on a page: one reset too long for it (`RESET
  // 3D 13H` misses the 84 px landscape column, `RESET 32M` fits) drops it
  // from every row. cydRaLayout.
  if (withWord() > 0 && withWord() < resets().length) {
    p = { ...p, resetWord: false };
    statuses = ins.map((f) => rosterStatusText(p, f));
  }
  let statusW = statuses.map((s) => (s.text ? tw2(s.text) : 0));
  let font4 = n > 0 && chooseFont(W, H, n, names, statusW) === 4;
  // Big names win over the word: when the RESET word alone costs the FONT4
  // names, drop it (`4H 59M` still reads as a countdown).
  if (!font4 && withWord() > 0 && font4Fits(innerMin(H, rosterFeeds(n)))) {
    const plain = { ...p, resetWord: false };
    const plainStatuses = ins.map((f) => rosterStatusText(plain, f));
    const plainW = plainStatuses.map((s) => (s.text ? tw2(s.text) : 0));
    if (chooseFont(W, H, n, names, plainW) === 4) {
      font4 = true;
      p = plain;
      statuses = plainStatuses;
      statusW = plainW;
    }
  }
  if (font4) p = { ...rosterPage(W, H, n, 4), resetWord: p.resetWord };
  const measure = p.font === 4 ? tw4 : tw2;
  // Whole names win over the word too: when it cuts a name the plain status
  // leaves whole (a 19-letter name beside `RESET 3D 13H` in a portrait FONT2
  // row), drop it. The font stays: plain statuses are narrower. cydRaLayout.
  const cutRows = (ws: number[]) =>
    names.map((nm, i) => {
      const nameW = measure(nm);
      return nameW > nameRoom(p, statusKept(p, nameW, ws[i]));
    });
  if (p.resetWord && withWord() > 0) {
    const cutWord = cutRows(statusW);
    if (cutWord.some(Boolean)) {
      const plain = { ...p, resetWord: false };
      const plainStatuses = ins.map((f) => rosterStatusText(plain, f));
      const plainW = plainStatuses.map((s) => (s.text ? tw2(s.text) : 0));
      const cutPlain = cutRows(plainW);
      if (cutWord.some((c, i) => c && !cutPlain[i])) {
        p = plain;
        statuses = plainStatuses;
        statusW = plainW;
      }
    }
  }

  const rows = shown.map((feed, i): RosterRowGeom => {
    const f = ins[i];
    const row = rosterRow(W, H, n, i);
    const top = row.y + SEP_H;
    const kept = statusKept(p, measure(names[i]), statusW[i]);
    const status = kept ? statuses[i] : { text: "", kind: "none" as StatusKind };
    const waiting = f.w.length === 0;
    const m = waiting ? 1 : Math.min(WINS_MAX, f.w.length);
    const slots = Array.from({ length: m }, (_, k): RosterSlotGeom => {
      const win = waiting ? null : f.w[k];
      const code = win ? win.k : "";
      const idle = !!win?.idle;
      const pct = pctText(win ? win.pct : 0, idle, waiting);
      const g = rosterSlot(p, k, m, code, pct);
      return {
        ...g,
        win: waiting ? null : feed.w[k],
        code: fitTft(code, g.codeW, 2, TEXT_N),
        pct,
        lit: waiting || idle || !win ? 0 : litCells(win.pct, g.cells),
        idle,
        waiting,
        cell: barCell(g.barW, g.cells),
        drawn: barTrim(g.barW, g.cells),
      };
    });
    return {
      feed,
      row,
      sepY: sepY(H, n, i),
      top,
      name: fitTft(names[i], nameRoom(p, kept), p.font, NAME_N),
      nameY: top + p.nameDy,
      nameRoom: nameRoom(p, kept),
      status: status.text,
      statusKind: status.kind,
      statusX: statusLeft(p, kept),
      statusY: top + p.statusDy,
      statusW: kept,
      slots,
    };
  });
  return { page: p, rows };
}
