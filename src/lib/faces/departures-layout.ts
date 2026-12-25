/**
 * Departures: a split-flap station board. Every feed is a service, and the
 * board says how full it is, when the next one leaves, and whether you can
 * still get on.
 *
 * GRAMMAR (what every mark means; a port to another screen keeps these)
 *
 * - **Row**: one feed on the roster, read from its worst live window
 *   (`dialWindow`). In the single view, one window.
 * - **Big flaps**: percent used, three cells, right-aligned, over 999 shown as
 *   999. The small `%` beside them is printed, not a flap. Dashes = no number:
 *   the window is idle, or there is no reading yet.
 * - **Name flaps**: the feed. In the single view, the window's length.
 * - **Window flaps** (3 cells): the window's code: 5H, W, M, BAL.
 * - **Reset flaps** (7 cells): "resets in". For a balance, the money left.
 *   Blank when nothing is counting down.
 * - **Status flaps** (9 cells) and the **mark** before them, one shape per word:
 *   disc ON TIME (ok), triangle BUSY (warn), diamond LAST CALL (crit), barred
 *   square CLOSED (at or over the limit), ring for no live reading: IDLE, STALE,
 *   TRACKED, WAITING, NO LINK. Shape and word carry the level; colour repeats it
 *   (`glow`, `warn`, `crit`, `dim`).
 * - **Printed text** beside or under the flaps: the feed's other windows, each code with
 *   its percent, and in `warn` the projected time the worst one fills.
 * - **Route line** (single view, and the roster when a row is tall enough): the
 *   allowance as a line with four stops: ring 0, triangle at the warn mark,
 *   diamond at the crit mark, square 100. The thick part is what is used and the
 *   pointer above its head is where you are. The small tick under the line is the
 *   clock: how much of the window's time has gone. Pointer ahead of tick = using
 *   faster than time passes.
 *
 * Motion: a cell flips only when its character changes. The upper flap falls
 * forward and uncovers the next character's top half; its back carries that
 * character's lower half and lands on the old one. Drums turn one way only, so
 * a cell passes through the characters before its target, at most
 * MAX_FLIPS of them.
 *
 * Pure functions, checked by tests/face-departures.test.ts.
 */

import { resetDuration } from "@/lib/display";
import { singleLines, sunPosition } from "@/lib/faces/canopy-layout";
import { clamp, estW, orderedWindows } from "@/lib/faces/meridian-layout";
import { etaForms, etaParts } from "@/lib/faces/plain-words";
import { dialWindow, feedState, hasReset, isIdle, pctText, WINDOW_WORDS, type Box, stateText } from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

// ---------------------------------------------------------------- drums

/** The characters on a drum, in the order they come round. */
export const DRUM = " ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789$.,:~+-/&()…";
export const DIGIT_DRUM = " 0123456789-";
export const MAX_FLIPS = 4;

/**
 * The characters a cell shows on its way from `from` to `to`, ending on `to`:
 * the drum only turns forward, and a long turn skips to the last few.
 */
export function flipPath(from: string, to: string, drum: string = DRUM, max: number = MAX_FLIPS): string[] {
  if (from === to) return [];
  const a = drum.indexOf(from);
  const b = drum.indexOf(to);
  if (b < 0) return [to];
  const turn = a < 0 ? drum.length : (b - a + drum.length) % drum.length || drum.length;
  const steps = Math.min(turn, Math.max(1, max));
  return Array.from({ length: steps }, (_, i) => drum[(b - (steps - 1 - i) + drum.length) % drum.length]);
}

/** `text` in exactly `cells` cells: upper case, only characters on the drum, cut with an ellipsis. */
export function toCells(text: string, cells: number, align: "left" | "right" = "left"): string {
  const clean = [...text.toUpperCase()].map((c) => (DRUM.includes(c) ? c : c === "_" ? "-" : " ")).join("").trim();
  const n = Math.max(0, Math.floor(cells));
  const cut = clean.length > n ? (n > 1 ? `${clean.slice(0, n - 1).trimEnd()}…` : clean.slice(0, n)) : clean;
  return align === "right" ? cut.padStart(n) : cut.padEnd(n);
}

// ---------------------------------------------------------------- words

export const NAME_CELLS = 14;
export const WINDOW_CELLS = 3;
export const RESET_CELLS = 7;
export const STATUS_CELLS = 9;

export type Mark = "disc" | "triangle" | "diamond" | "barred" | "ring";
export type BoardStatus = { word: string; mark: Mark; tone: AlertLevel | "quiet" };

/** What the status flaps say about a window of a feed. `win` null = no reading. */
export function boardStatus(feed: DeviceFeed, win: DeviceWindow | null, offline: boolean): BoardStatus {
  const quiet = (word: string): BoardStatus => ({ word, mark: "ring", tone: "quiet" });
  const state = feedState(feed);
  if (state === "waiting" || !win) return quiet("WAITING");
  if (offline) return quiet("NO LINK");
  if (state === "stale") return quiet(stateText(feed));
  if (state === "tracked") return quiet("TRACKED");
  if (isIdle(win)) return quiet("IDLE");
  if (Math.round(win.p) >= 100) return { word: "CLOSED", mark: "barred", tone: "crit" };
  if (win.lv === "crit") return { word: "LAST CALL", mark: "diamond", tone: "crit" };
  // A plan that runs out before its reset is not on time, however little is used.
  const early = feed.eta ? (etaParts(feed.eta)?.window ?? dialWindow(feed)?.k) : undefined;
  const goes = early !== undefined && (win.k === early || win.k === dialWindow(feed)?.k);
  if (goes && feed.ol === "crit") return { word: "LAST CALL", mark: "diamond", tone: "crit" };
  if (win.lv === "warn" || goes) return { word: "BUSY", mark: "triangle", tone: "warn" };
  return { word: "ON TIME", mark: "disc", tone: "ok" };
}

/** The big cells: ` 62`, `100`, `999`, or dashes when there is no number. */
export function pctCells(win: DeviceWindow | null): string {
  if (!win || isIdle(win)) return " --";
  const v = clamp(Math.round(Number.isFinite(win.p) ? win.p : 0), 0, 999);
  return String(v).padStart(3);
}

/** Money in at most RESET_CELLS cells: cents go first. */
function shortMoney(text: string): string {
  if (text.length <= RESET_CELLS) return text;
  const whole = text.replace(/\.\d+/, "");
  return whole.length <= RESET_CELLS ? whole : whole.slice(0, RESET_CELLS);
}

/** The reset cells: `2H 14M`, or the money left for a balance. */
export function resetText(win: DeviceWindow | null): string {
  if (!win || isIdle(win)) return "";
  if (win.k === "BAL") return win.d ? shortMoney(win.d) : "";
  if (hasReset(win)) return resetDuration(Math.max(0, Math.round(win.r))).replace(/ 0[HM]$/, "").slice(0, RESET_CELLS);
  return "";
}

export const windowTitle = (win: DeviceWindow | null) => (win ? (WINDOW_WORDS[win.k] ?? win.k) : "NO READING");

export type Aside = { code: string; value: string; tone: AlertLevel | "quiet" };

/** The feed's other windows as printed text, as many as fit `w`. */
export function asides(feed: DeviceFeed, w: number, size: number): Aside[] {
  const out = orderedWindows(feed)
    .slice(1)
    .map((o): Aside => ({ code: o.k, value: isIdle(o) ? "idle" : pctText(o.p), tone: isIdle(o) ? "quiet" : o.lv }));
  while (out.length && estW(out.map((o) => `${o.code} ${o.value}`).join("  "), size, 0.62) > w) out.pop();
  return out;
}

/** The projection as printed text, in the longest form that fits, or "". */
export function etaPrinted(feed: DeviceFeed, w: number, size: number): string {
  if (!feed.eta || feedState(feed)) return "";
  const words = etaForms(feed.eta);
  const forms = words.length > 1 ? [...words, words[1].replace(/^Out /, "").replace(" out ", " ")] : words;
  return forms.find((t) => estW(t, size, 0.58) <= w) ?? "";
}

/** Under the route line: what is left and the pace, in the longest form that fits `w`. The reset is already on the flaps. */
export function routeCaption(feed: DeviceFeed, win: DeviceWindow, w: number, size: number): string {
  const forms = [400, 125, 80].map((room) => {
    const words = singleLines(feed, win, room, 14).lines.map((l) => l.text);
    const last = words.length > 1 ? words[words.length - 1] : "";
    return last && !/^Resets|^\d+[dhm]/.test(last) ? `${words[0]}, ${last.charAt(0).toLowerCase()}${last.slice(1)}` : (words[0] ?? "");
  });
  const left = singleLines(feed, win, w, size).lines[0]?.text ?? "";
  return forms.find((t) => estW(t, size, 0.56) <= w) ?? left;
}

/** The same line for a feed that runs out early and has no room to say so by its flaps: the run-out, then the pace. */
export function routeRunOut(feed: DeviceFeed, win: DeviceWindow, w: number, size: number): { out: string; rest: string } {
  const out = etaPrinted(feed, w, size);
  if (!out) return { out, rest: "" };
  const short = etaForms(feed.eta ?? "").at(-1) ?? out;
  // The pace belongs to the flaps' window, so it says nothing about another one's run-out.
  const pace = etaParts(feed.eta)?.window ? "" : singleLines(feed, win, 125, 14).lines.at(-1)?.text ?? "";
  const rest = /pace$/i.test(pace) ? `, ${pace.charAt(0).toLowerCase()}${pace.slice(1)}` : "";
  return estW(short + rest, size, 0.56) <= w ? { out: short, rest } : { out, rest: "" };
}

// ---------------------------------------------------------------- geometry

/** A run of `n` flaps: `w` by `h` each, `gap` apart, from `x`, `y`. */
export type FlapRun = { x: number; y: number; w: number; h: number; n: number; gap: number };

export const runWidth = (r: FlapRun) => r.n * r.w + Math.max(0, r.n - 1) * r.gap;

export type BoardRow = {
  box: Box;
  pct: FlapRun;
  sign: { x: number; y: number; size: number };
  name: FlapRun;
  window: FlapRun | null;
  reset: FlapRun;
  mark: { x: number; y: number; size: number };
  status: FlapRun;
  /** Printed text: `aside` is the other windows (in the single view, what the reset flaps count), `eta` the projection. Baselines. */
  aside: { x: number; y: number; w: number; size: number } | null;
  eta: { x: number; y: number; w: number; size: number } | null;
  route: Box | null;
  /** `aside` and `eta` share one line under the flaps, so `eta` moves over when there is no `aside`. */
  oneLine?: boolean;
};

export type BoardCaption = { x: number; text: string; anchor: "start" | "end" };
export type BoardPlan = {
  /** `list`: one line per feed under printed column captions. `block`: the number beside three lines. */
  mode: "list" | "block";
  rows: BoardRow[];
  captions: { y: number; items: BoardCaption[] } | null;
};

const PCT_RATIO = 0.68;
const CELL_RATIO = 0.7;
const SIGN_RATIO = 0.36;

function run(x: number, y: number, h: number, n: number, room: number, ratio = CELL_RATIO): FlapRun {
  const gap = clamp(h * 0.05, 1, 3);
  const w = Math.min(h * ratio, (room - gap * (n - 1)) / n);
  return { x, y, w: Math.max(4, w), h, n, gap };
}

function pctRun(x: number, y: number, h: number): FlapRun {
  return { x, y, w: h * PCT_RATIO, h, n: 3, gap: clamp(h * 0.035, 1.5, 4) };
}

/** Number, `%`, name, window, reset and status on one line. */
function listRow(box: Box): BoardRow {
  const { w, h } = box;
  const pad = clamp(w * 0.012, 6, 14);
  const gap = clamp(w * 0.02, 10, 20);
  const bigH = Math.min(h - 14, w * 0.085);
  const printed = clamp(Math.round(h * 0.17), 12, 14);
  const nameN = w >= 760 ? 12 : 10;
  const pct = pctRun(pad, (h - bigH) / 2, bigH);
  const signSize = bigH * SIGN_RATIO;
  const x0 = pct.x + runWidth(pct) + 4 + signSize + gap;
  const markW = clamp(h * 0.24, 14, 22);
  const room = w - pad - x0 - gap * 3 - markW - 6;
  const cells = nameN + WINDOW_CELLS + RESET_CELLS + STATUS_CELLS;
  const cw = room / cells;
  const ch = Math.min(bigH * 0.62, cw / 0.62);
  const y = (h - ch) / 2 - printed * 0.62;
  const cell = (x: number, n: number) => run(x, y, ch, n, cw * n, cw / ch);
  const name = cell(x0, nameN);
  const win = cell(x0 + cw * nameN + gap, WINDOW_CELLS);
  const reset = cell(win.x + cw * WINDOW_CELLS + gap, RESET_CELLS);
  const mx = reset.x + cw * RESET_CELLS + gap;
  const status = cell(mx + markW + 6, STATUS_CELLS);
  const by = y + ch + printed * 1.25;
  return {
    box,
    pct,
    sign: { x: pct.x + runWidth(pct) + 4, y: pct.y + bigH * 0.86, size: signSize },
    name,
    window: win,
    reset,
    mark: { x: mx + markW / 2, y: y + ch / 2, size: markW },
    status,
    aside: { x: x0, y: by, w: win.x - x0 + cw * 3, size: printed },
    eta: { x: mx + markW + 6, y: by, w: w - pad - mx - markW - 6, size: printed },
    route: null,
  };
}

/** The number on the left; name, window with reset, and status on three lines beside it. */
function blockRow(box: Box, nameMax: number, detail: boolean, share = 0.44): BoardRow {
  const { w, h } = box;
  const pad = clamp(Math.min(w * 0.02, h * 0.09), 4, 14);
  // The number may take `share` of the row; a taller row gives the rest to the route line.
  const signEm = SIGN_RATIO * 0.95;
  const bigMax = (w * share) / (PCT_RATIO * 3 + 0.08 + signEm);
  const bh = Math.min(h - pad * 2, bigMax, 150);
  const under = h - pad * 2 - bh >= 40;
  const routeH = under ? Math.min(h - pad * 2 - bh, 64) : 0;
  const top = pad + Math.max(0, (h - pad * 2 - bh - routeH) / 2);
  const pct = pctRun(pad, top, bh);
  const signSize = bh * SIGN_RATIO;
  const signX = pct.x + runWidth(pct) + 3;
  const x = signX + signSize * 0.9 + clamp(w * 0.022, 7, 18);
  const right = Math.max(40, w - pad - x);
  const gap = clamp(bh * 0.065, 3, 9);
  // The lines may stand a little taller than the number. A tall, narrow row prints its small text on a fourth line.
  const tall = under ? bh : Math.min(h - pad * 2, bh * 1.32);
  const fourth = !detail && right < 200 && tall >= 74;
  const lineH = fourth ? 17 : 0;
  const u = (tall - lineH - gap * 2) / 3.2;
  // Name cells keep a readable width: fewer cells before narrower ones.
  let nameH = Math.min(u * 1.2, bh * 0.44);
  const nameN = clamp(Math.floor(right / (nameH * 0.56)), 8, nameMax);
  const name = run(x, 0, nameH, nameN, right);
  if (name.w / nameH < 0.52) {
    nameH = name.w / 0.52;
    name.h = nameH;
  }
  const split = clamp(u * 0.3, 4, 12);
  // Room beside the flaps for the printed text, when there is a side to print on.
  const aside = right >= 200 && !detail ? 94 : 0;
  const pairN = WINDOW_CELLS + RESET_CELLS;
  const small = run(0, 0, u, detail ? RESET_CELLS : pairN, right - aside - (detail ? 0 : split));
  let sh = Math.min(u, small.w / 0.52, bh * 0.36);
  const markW = sh * 0.8;
  const st = run(0, 0, sh, STATUS_CELLS, right - aside - markW - 6);
  const cw = Math.min(small.w, st.w);
  sh = Math.min(sh, cw / 0.52);
  const used = nameH + sh * 2 + gap * 2 + lineH;
  const y1 = top + (bh - used) / 2;
  const y2 = y1 + nameH + gap;
  const y3 = y2 + sh + gap;
  name.y = y1;
  const mk = (cx: number, y: number, n: number): FlapRun => ({ x: cx, y, w: cw, h: sh, n, gap: small.gap });
  const win = detail ? null : mk(x, y2, WINDOW_CELLS);
  const reset = mk(win ? win.x + runWidth(win) + split : x, y2, RESET_CELLS);
  const status = mk(x + markW + 6, y3, STATUS_CELLS);
  const printed = clamp(Math.round(sh * 0.7), 12, 16);
  type Printed = BoardRow["aside"];
  const beside = (from: number, y: number): Printed => {
    const ax = from + clamp(w * 0.016, 7, 14);
    return w - pad - ax >= 34 ? { x: ax, y: y + sh / 2 + printed * 0.35, w: w - pad - ax, size: printed } : null;
  };
  const below = (from: number, room: number): Printed => ({ x: from, y: y3 + sh + 4 + 11, w: room, size: 12 });
  const asideAt = fourth ? below(x, right * 0.48) : beside(reset.x + runWidth(reset), y2);
  const etaAt = fourth ? below(x + right * 0.5, right * 0.5) : beside(status.x + runWidth(status), y3);
  const textEnd = Math.max(reset.x + runWidth(reset), status.x + runWidth(status), name.x + runWidth(name), reset.x + runWidth(reset) + 72);
  const wide = detail && !under && w - pad - textEnd >= 190;
  const route: Box | null = under
    ? { x: pad + 6, y: top + bh + 6, w: w - pad * 2 - 12, h: routeH - 6 }
    : wide
      ? { x: textEnd + 28, y: top + bh * 0.16, w: w - pad - textEnd - 40, h: bh * 0.68 }
      : null;
  // A detail row always has its route line: make the number smaller until there is room for one.
  if (detail && !route && share > 0.24) return blockRow(box, nameMax, detail, share - 0.04);
  return {
    box,
    pct,
    sign: { x: signX, y: pct.y + bh * 0.86, size: signSize },
    name,
    window: win,
    reset,
    mark: { x: x + markW / 2, y: y3 + sh / 2, size: markW },
    status,
    aside: asideAt,
    eta: detail ? null : etaAt,
    route,
    oneLine: fourth,
  };
}

/** A window on a tall, narrow row (the single view in portrait): window and status, a wider number with its reset, the route line. */
function towerRow(box: Box): BoardRow {
  const { w, h } = box;
  const pad = 7;
  const inner = w - pad * 2;
  const gap = clamp(h * 0.04, 8, 18);
  const lineH = clamp(h * 0.12, 20, 30);
  const routeH = 62;
  // The reset flaps keep 104 px beside the number.
  const bh = Math.min(h - pad * 2 - lineH - routeH - gap * 2, (inner - 114) / (PCT_RATIO * 3 + 0.07 + SIGN_RATIO));
  const top = (h - (lineH + bh + routeH + gap * 2)) / 2;
  const markW = lineH * 0.7;
  const cw = Math.min(lineH * CELL_RATIO, (inner - markW - 24) / 16);
  const ch = Math.min(lineH, cw / 0.55);
  const y = top + (lineH - ch) / 2;
  const cell = (x: number, at: number, n: number, cellW = cw, cellH = ch): FlapRun => ({ x, y: at, w: cellW - 1.5, h: cellH, n, gap: 1.5 });
  const name = cell(pad, y, 7);
  const status = cell(w - pad - cw * STATUS_CELLS, y, STATUS_CELLS);
  const pct = pctRun(pad, top + lineH + gap, bh);
  const signX = pct.x + runWidth(pct) + 3;
  const size = bh * SIGN_RATIO;
  const rx = signX + size * 0.95 + 8;
  const rw = Math.min((w - pad - rx) / RESET_CELLS, 22);
  const rh = Math.min(rw / 0.6, 30);
  const reset = cell(rx, pct.y + bh * 0.5 - rh, RESET_CELLS, rw, rh);
  return {
    box,
    pct,
    sign: { x: signX, y: pct.y + bh * 0.86, size },
    name,
    window: null,
    reset,
    mark: { x: status.x - 6 - markW / 2, y: top + lineH / 2, size: markW },
    status,
    aside: { x: rx, y: reset.y + rh + 18, w: w - pad - rx, size: 14 },
    eta: null,
    route: { x: pad + 6, y: pct.y + bh + gap, w: inner - 12, h: routeH },
  };
}

/** The roster: a list with captions for three or four feeds on a wide screen, blocks (one or two columns) otherwise. */
export function boardPlan(n: number, w: number, h: number, longest: number = NAME_CELLS): BoardPlan {
  const nameMax = clamp(longest, 8, NAME_CELLS);
  const count = clamp(Math.floor(n) || 0, 0, 8);
  if (count === 0 || !(w > 0) || !(h > 0)) return { mode: "block", rows: [], captions: null };
  if (w > h && w >= 560 && (count === 3 || count === 4)) {
    const head = 22;
    const rh = (h - head) / count;
    const rows = Array.from({ length: count }, (_, i) => listRow({ x: 0, y: head + i * rh, w, h: rh }));
    const r = rows[0];
    return {
      mode: "list",
      rows,
      captions: {
        y: 15,
        items: [
          { x: r.pct.x, text: "Used", anchor: "start" },
          { x: r.name.x, text: "Plan", anchor: "start" },
          { x: (r.window ?? r.reset).x, text: "Window", anchor: "start" },
          { x: r.reset.x, text: "Resets in", anchor: "start" },
          { x: r.status.x, text: "Status", anchor: "start" },
        ],
      },
    };
  }
  const cols = w > h && count > 2 ? 2 : 1;
  const rows = Math.ceil(count / cols);
  const gutter = cols > 1 ? clamp(w * 0.012, 6, 12) : 0;
  const cw = (w - gutter) / cols;
  const rh = h / rows;
  // Down the first panel, then the second, as a station's boards read.
  return {
    mode: "block",
    captions: null,
    rows: Array.from({ length: count }, (_, i) => blockRow({ x: Math.floor(i / rows) * (cw + gutter), y: (i % rows) * rh, w: cw, h: rh }, nameMax, false)),
  };
}

export type BoardSingle = { head: { h: number; name: FlapRun; note: { x: number; y: number; w: number; size: number } | null; back: number }; rows: BoardRow[] };

/** The single view: the feed's name in flaps, then a block per window with its route line. */
export function boardSingle(windows: number, w: number, h: number, nameLength: number, withBack = true): BoardSingle {
  const n = clamp(Math.floor(windows) || 1, 1, 3);
  const landscape = w > h;
  const headH = clamp(h * (landscape ? 0.15 : 0.085), 38, 62);
  const fh = headH - 14;
  const back = withBack ? 30 : 6;
  const cells = clamp(nameLength, 6, 24);
  const name = run(back, 5, fh, cells, landscape ? w * 0.64 - back : w - back - 6);
  if (name.w / fh < 0.5) {
    name.h = name.w / 0.5;
    name.y = 5 + (fh - name.h) / 2;
  }
  const nx = name.x + runWidth(name) + 14;
  const note = w - 10 - nx >= 90 ? { x: w - 10, y: 5 + fh / 2 + 5, w: w - 10 - nx, size: 15 } : null;
  const rh = (h - headH) / n;
  const rows = Array.from({ length: n }, (_, i) => {
    const box: Box = { x: 0, y: headH + i * rh, w, h: rh };
    return w < 560 && rh >= 190 ? towerRow(box) : blockRow(box, 8, true);
  });
  return { head: { h: headH, name, note, back }, rows };
}

/** Where the clock tick stands on the route line, 0-1, or null without a countdown. */
export const clockShare = (win: DeviceWindow | null) => sunPosition(win);
