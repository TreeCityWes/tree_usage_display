/**
 * Canopy: every plan is a tree in one landscape, and what is left of the
 * allowance is its foliage.
 *
 * GRAMMAR (what every mark means; a port to another screen keeps these)
 *
 * - **Tree**: one feed on the roster, drawn for its worst live window
 *   (`dialWindow`). In the single view, one window. The species and the shape
 *   of the branches come from the feed id, so a provider always has the same
 *   tree (`canopy-trees.ts`). They carry no reading.
 * - **Leaves on the tree**: allowance left. The crown has 20 equal bands of
 *   leaves; band `i` has fallen once usage reaches `5 * (i + 1)` percent. Full
 *   crown = under 5% used, bare branches = at or over the limit.
 * - **Leaves on the ground**: the bands that fell, thinned to a third. They say
 *   the same thing as the bare branches, from the other side.
 * - **Leaf colour (season)**: `glow` ok, `warn` at the warn mark, `crit` at the
 *   crit mark. Three tones of it (shade, middle, sunlit) only model the light.
 * - **Number**: percent used, plainly written, in the season's colour from warn up.
 * - **Mark by the number**: triangle = warn, diamond = crit, so the level never
 *   rests on colour. None when ok.
 * - **Arc**: the window's length, from its start at the left horizon to its
 *   reset at the right. **Sun** (`accent`): now. The solid part of the arc,
 *   ahead of the sun, is the time left; the dotted part is gone. When the sun
 *   sets the window resets and the tree is in full leaf again. No arc for a
 *   balance, an idle window or an unknown window length.
 * - **Ground line**: the horizon all trees in a row share. **Hills**: scenery.
 * - **Pace** (single view): percent used minus the share of the window gone.
 * - **Lines of text**: name; window code with time to reset (or the projected
 *   time it fills); then the feed's other windows, each code with its percent.
 * - **Falling leaf**: scenery with a hint, only on a warn or crit tree while
 *   ambient motion runs.
 *
 * States: stale, tracked (ghost) and link lost draw the same picture with every
 * colour in `dim`, sun included; stale and tracked say so in words. Idle keeps a full crown in `dim`
 * and prints "idle" instead of a percent. Waiting (no reading yet) is a
 * seedling with "--".
 *
 * Pure functions, checked by tests/face-canopy.test.ts.
 */

import { resetDuration } from "@/lib/display";
import { etaBare, etaForms, etaParts } from "@/lib/faces/plain-words";
import { clamp, estW, fitEst, numText, orderedWindows, paceText, windowElapsed } from "@/lib/faces/meridian-layout";
import type { ThemeSpec } from "@/lib/theme";
import { etaTone, feedState, hasReset, IDLE_WORD, isIdle, pctText, type Box } from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

/** Atkinson Hyperlegible Next, bold: advance of the percent sign, in em, and the height of a digit. */
export const PERCENT_W = 0.97;
export const DIGIT_H = 0.69;
/** The percent sign's size beside the number. */
export const PERCENT_SCALE = 0.4;
/** Estimated advance of the small text, em: capitals, and sentence-case lines. */
const CAPS_W = 0.62;
const LINE_W = 0.53;
/** A run-out is mostly capitals and figures, in a heavier cut. */
const ETA_W = 0.62;

const MONTH_MIN = 30 * 1440;

/** Share of the window already gone, 0-1, or null when there is no countdown to draw. A month counts as 30 days. */
export function sunPosition(w: DeviceWindow | null): number | null {
  if (!w || !hasReset(w)) return null;
  if (w.k === "M") return w.r < 0 ? null : clamp(1 - w.r / MONTH_MIN, 0, 1);
  return windowElapsed(w);
}

/** A point on the sun's arc at `share` of the way from the left horizon to the right. */
export function sunPoint(arc: CanopyCell["arc"], ground: number, share: number): { x: number; y: number } {
  const a = Math.PI * (1 - clamp(share, 0, 1));
  return { x: arc.cx + Math.cos(a) * arc.rx, y: ground - Math.sin(a) * arc.ry };
}

export type CanopyRow = { y: number; h: number; ground: number };

/** Where one tree and its text go. Coordinates are relative to `box`. */
export type CanopyCell = {
  box: Box;
  /**
   * `under`: text centred under the tree (narrow columns). `beside`: under the
   * ground, the title across, then the number with the lines on its right.
   * `side`: the tree on the left, all the text to its right.
   */
  mode: "under" | "beside" | "side";
  /** The horizon. */
  ground: number;
  tree: { cx: number; w: number; h: number };
  arc: { cx: number; rx: number; ry: number; sun: number };
  /** Baseline and largest size of the number; `w` is the room it may fill. */
  number: { x: number; y: number; w: number; size: number };
  title: { x: number; y: number; w: number; size: number };
  /** Lines under the title: line `i` has its baseline at `y + i * pitch`. */
  text: { x: number; y: number; w: number; size: number; pitch: number; lines: number };
  anchor: "start" | "middle";
};

export type CanopyPlan = { cells: CanopyCell[]; rows: CanopyRow[] };

/** Trees per row, top row first. Landscape is one row, one horizon; portrait stacks terraces. */
export function canopyRows(n: number, w: number, h: number): number[] {
  const count = clamp(Math.floor(n) || 0, 0, 8);
  if (count === 0) return [];
  const landscape = w > h;
  let cols = landscape ? count : count <= 3 ? 1 : 2;
  // Too narrow for a tree and a number: fold the row.
  while (cols > 1 && w / cols < 62) cols = Math.ceil(cols / 2);
  const rows = Math.ceil(count / cols);
  const out: number[] = [];
  let left = count;
  for (let i = 0; i < rows; i += 1) {
    const take = Math.ceil(left / (rows - i));
    out.push(take);
    left -= take;
  }
  return out;
}

const DIGIT_EM: Readonly<Record<string, number>> = { "0": 0.66, "1": 0.44, "2": 0.58, "3": 0.6, "4": 0.63, "5": 0.6, "6": 0.62, "7": 0.53, "8": 0.62, "9": 0.57 };

/** Drawn width of a run of digits, em: a 1 is much narrower than the rest. */
export const digitsEm = (digits: string) => [...digits].reduce((sum, d) => sum + (DIGIT_EM[d] ?? 0.66), 0);

/** Width of `digits` with its percent sign, em. */
export const numberEm = (digits: string) => digitsEm(digits) + 0.04 + PERCENT_W * PERCENT_SCALE;

/** The size at which `text` (digits, `--` or a word) fits `w`, at most `size`. */
export function fitNumber(text: string, w: number, size: number, sign: boolean): number {
  const em = sign ? numberEm(text) : text.length * 0.58;
  return Math.max(11, Math.min(size, w / em));
}

/** One cell with `lines` lines of text under its title. */
export function canopyCell(box: Box, lines: number, detail: boolean): CanopyCell {
  const { w, h } = box;
  const count = clamp(lines, 1, 4);
  const pad = clamp(w * 0.03, 3, 14);
  const sun = clamp(Math.min(w * 0.05, h * 0.03), 4.5, 12);
  if (w >= 300 && w / h >= 1.25) {
    // The tree has the left side, from the ground to the top; the text stands on the same ground.
    const treeW = Math.min(w * 0.52, h * 1.55);
    const ground = h - clamp(h * 0.06, 8, 18);
    const rx = treeW / 2 - sun * 2;
    const ry = ground - sun * 2 - 2;
    const cx = pad + treeW / 2;
    const x = pad + treeW + clamp(w * 0.04, 10, 36);
    const tw = Math.max(20, w - x - pad);
    const size = clamp(Math.round(h * 0.058), 13, 18);
    const pitch = Math.round(size * 1.42);
    const room = ground - 16 - size * 1.6 - pitch * count;
    const num = clamp(Math.min(room / DIGIT_H, tw / numberEm("88")), 24, 190);
    const block = size * 1.5 + num * DIGIT_H + pitch * count + 4;
    const top = Math.max(4, (ground - block) / 2);
    const base = top + size * 1.5 + num * DIGIT_H;
    return {
      box,
      mode: "side",
      ground,
      tree: { cx, w: rx * 1.75, h: ry * 0.88 },
      arc: { cx, rx, ry, sun },
      number: { x, y: base, w: tw, size: num },
      title: { x, y: top + size * 0.8, w: tw, size: size + 1 },
      text: { x, y: base + 4 + pitch, w: tw, size, pitch, lines: count },
      anchor: "start",
    };
  }
  const beside = w >= 168;
  const size = beside ? clamp(Math.round(Math.min(h * 0.045, w * 0.062)), 12, 16) : 12;
  const pitch = Math.round(size * 1.3);
  const titleSize = beside ? size + 1 : 12.5;
  const topGap = beside ? 8 : 9;
  // `beside` puts the lines next to the number, so the band is as tall as the taller of the two.
  const num = beside ? clamp(Math.min(h * (detail ? 0.3 : 0.26), (w * 0.5) / numberEm("88")), 24, 130) : clamp(Math.min(h * 0.2, (w - 8) / numberEm("88")), 18, 72);
  const titleH = beside ? titleSize * 1.5 : 0;
  const band = beside ? topGap + titleH + Math.max(num * DIGIT_H, pitch * count) + 6 : topGap + num * DIGIT_H + 5 + titleSize * 1.25 + pitch * count + 1;
  // A very short cell gives up its last line before the tree.
  if (count > 1 && h - band < 34) return canopyCell(box, count - 1, detail);
  const ground = Math.max(30, h - band);
  const rx = Math.max(10, w / 2 - sun * 1.9 - 1);
  const ry = Math.max(16, ground - sun * 1.9 - 2);
  const treeH = Math.min(ry * 0.88, w * 1.9);
  const cx = w / 2;
  const top = ground + topGap;
  const base = top + titleH + num * DIGIT_H;
  const numW = beside ? numberEm("88") * num + 2 : w - 6;
  const tx = pad + numW + clamp(w * 0.03, 6, 16);
  // The lines sit level with the number, centred on its height.
  const lift = beside ? Math.max(0, (num * DIGIT_H - pitch * count) / 2) : 0;
  return {
    box,
    mode: beside ? "beside" : "under",
    ground,
    tree: { cx, w: rx * 1.72, h: treeH },
    arc: { cx, rx, ry, sun },
    number: { x: beside ? pad : cx, y: base, w: numW, size: num },
    title: beside ? { x: pad, y: top + titleSize * 0.9, w: w - pad * 2, size: titleSize } : { x: cx, y: base + 5 + titleSize * 0.9, w: w - 6, size: titleSize },
    text: beside
      ? { x: tx, y: top + titleH + lift + size * 0.86, w: Math.max(20, w - tx - 1), size, pitch, lines: count }
      : { x: cx, y: base + 5 + titleSize * 1.1 + pitch, w: w - 3, size, pitch, lines: count },
    anchor: beside ? "start" : "middle",
  };
}

/** The roster: rows of trees on shared horizons. `lines` is the most lines any feed needs under its name. */
export function canopyPlan(n: number, w: number, h: number, lines: number): CanopyPlan {
  if (!(w > 0) || !(h > 0)) return { cells: [], rows: [] };
  const perRow = canopyRows(n, w, h);
  const gap = perRow.length > 1 ? clamp(h * 0.014, 4, 12) : 0;
  const rh = (h - gap * (perRow.length - 1)) / Math.max(1, perRow.length);
  // Every row uses the widest row's column, so numbers are the same size throughout; a shorter row is centred.
  const cols = Math.max(1, ...perRow);
  const cw = w / cols;
  const cells: CanopyCell[] = [];
  const rows: CanopyRow[] = [];
  perRow.forEach((count, r) => {
    const y = r * (rh + gap);
    const x0 = (w - count * cw) / 2;
    for (let c = 0; c < count; c += 1) cells.push(canopyCell({ x: x0 + c * cw, y, w: cw, h: rh }, lines, false));
    rows.push({ y, h: rh, ground: cells[cells.length - 1].ground });
  });
  return { cells, rows };
}

export type CanopySingle = CanopyPlan & {
  /** The header: a back mark, the name and the feed's note. */
  head: { h: number; size: number; note: number; y: number };
};

/** The single view: a header, then one tree per window; columns in landscape, terraces in portrait. */
export function canopySingle(windows: number, w: number, h: number, lines: number): CanopySingle {
  const n = clamp(Math.floor(windows) || 1, 1, 3);
  const headH = clamp(h * 0.12, 32, 48);
  const head = { h: headH, size: clamp(headH * 0.56, 17, 26), note: clamp(headH * 0.36, 13, 16), y: headH * 0.7 };
  if (!(w > 0) || !(h > 0)) return { head, cells: [], rows: [] };
  const landscape = w > h;
  const bh = h - headH;
  const cells: CanopyCell[] = [];
  const rows: CanopyRow[] = [];
  const cw = landscape ? w / n : w;
  const ch = landscape ? bh : bh / n;
  for (let i = 0; i < n; i += 1) {
    const box: Box = { x: landscape ? i * cw : 0, y: headH + (landscape ? 0 : i * ch), w: cw, h: ch };
    const cell = canopyCell(box, lines, true);
    cells.push(cell);
    if (!landscape || i === 0) rows.push({ y: box.y, h: ch, ground: cell.ground });
  }
  return { head, cells, rows };
}

// ---------------------------------------------------------------- words

/** `2H 14M` as the lines print it: `2h 14m`. */
export const softDuration = (minutes: number) => resetDuration(Math.max(0, Math.round(minutes))).toLowerCase().replace(/ 0[hm]$/, "");

const WINDOW_NAMES: Record<string, string> = {
  H: "1 hour window",
  "5H": "5 hour window",
  D: "Daily window",
  W: "Weekly window",
  M: "Monthly window",
  BAL: "Balance",
};

export type CanopyLine = { text: string; level: AlertLevel | "quiet" | "note" };

/** The window whose tree the roster draws: the worst live one, else the first idle one. */
export function treeWindow(feed: DeviceFeed): DeviceWindow | null {
  return orderedWindows(feed)[0] ?? null;
}

/** The first of `options` that fits `w`, else the last one cut to fit. */
export function firstFit(options: string[], w: number, size: number, em = LINE_W): string {
  const kept = options.filter(Boolean);
  return kept.find((t) => estW(t, size, em) <= w) ?? fitEst(kept[kept.length - 1] ?? "", w, size, em);
}

export const fitName = (name: string, w: number, size: number) => fitEst(name, w, size, CAPS_W);

const moneyText = (w: DeviceWindow) => (w.d ? `${w.d} ${w.k === "BAL" ? "left" : "spent"}` : "");

/** How a feed that is not live says so. */
export function stateWord(feed: DeviceFeed): string | null {
  const state = feedState(feed);
  if (state === "waiting") return "Waiting";
  if (state === "stale" && feed.login === 1) return "Sign in";
  if (state === "stale") return typeof feed.age === "number" && feed.age >= 1 ? `Stale, ${softDuration(feed.age).split(" ")[0]} old` : "Stale";
  if (state === "tracked") return "Tracked only";
  return null;
}

/** Lines a feed wants under its name on the roster. */
export function rosterLineCount(feeds: readonly DeviceFeed[]): number {
  return feeds.some((f) => f.w.length > 1) ? 2 : 1;
}

/** The roster lines under the name: the tree's window, then the other windows. */
export function rosterLines(feed: DeviceFeed, w: number, size: number): { first: CanopyLine; others: { code: string; value: string; level: AlertLevel | "quiet" }[] } {
  const [win, ...rest] = orderedWindows(feed);
  const others = rest.map((o) => ({ code: o.k, value: isIdle(o) ? IDLE_WORD : pctText(o.p), level: isIdle(o) ? ("quiet" as const) : o.lv }));
  while (others.length > 1 && estW(others.map((o) => `${o.code} ${o.value}`).join("  "), size, 0.62) > w) others.pop();
  const state = stateWord(feed);
  if (state || !win) return { first: { text: firstFit([state ?? "Waiting", (state ?? "Waiting").split(/[, ]/)[0]], w, size), level: "quiet" }, others };
  if (isIdle(win)) return { first: { text: firstFit([`${win.k}, not running`, win.k], w, size), level: "quiet" }, others };
  if (feed.eta) return { first: { text: firstFit([...etaForms(feed.eta).map((t) => (etaParts(feed.eta)?.window ? t : `${win.k} · ${t}`)), etaForms(feed.eta).at(-1) ?? "", ...etaBare(feed.eta)], w - 6, size, ETA_W), level: etaTone(feed) }, others };
  if (win.k !== "BAL" && hasReset(win)) {
    const left = softDuration(win.r);
    return { first: { text: firstFit([`${win.k} · resets in ${left}`, `${win.k} · ${left}`, left], w, size), level: "quiet" }, others };
  }
  return { first: { text: firstFit([moneyText(win), win.d ?? "", win.k], w, size), level: "quiet" }, others };
}

/** Lines under a window's name in the single view. */
export const SINGLE_LINES = 3;

/** The single view's lines for one window: what is left, when it resets, and the pace or the money. */
export function singleLines(feed: DeviceFeed, win: DeviceWindow | null, w: number, size: number, titleW = w): { title: string; lines: CanopyLine[] } {
  const state = stateWord(feed);
  if (!win) return { title: "No reading yet", lines: [{ text: firstFit(["The first reading will plant it", "Waiting"], w, size), level: "quiet" }] };
  const title = firstFit([WINDOW_NAMES[win.k] ?? `${win.k} window`, win.k], titleW, size + 1);
  const line = (options: string[], level: CanopyLine["level"] = "quiet") => ({ text: firstFit(options, w, size), level });
  if (isIdle(win)) return { title, lines: [line(["Nothing running, all of it left", "Nothing running"])] };
  const lines: CanopyLine[] = [];
  const p = Math.round(Number.isFinite(win.p) ? win.p : 0);
  if (win.k === "BAL" && win.d) lines.push(line([`${win.d} left`]));
  else lines.push(line(p > 100 ? [`${p - 100}% over the limit`, `${p - 100}% over`] : p === 100 ? ["Nothing left"] : [`${100 - p}% left`]));
  if (win.k !== "BAL" && hasReset(win)) lines.push(line([`Resets in ${softDuration(win.r)}`, softDuration(win.r)]));
  if (win.k !== "BAL" && win.d) lines.push(line([`${win.d} spent`]));
  else if (!state) {
    const pace = paceText(win);
    const d = pace === null ? null : Number(pace);
    if (d !== null) lines.push(line(d > 2 ? [`${d} points ahead of pace`, `${d} ahead of pace`, `Pace +${d}`] : d < -2 ? [`${-d} points under pace`, `${-d} under pace`, `Pace ${d}`] : ["On pace"]));
  }
  return { title, lines: lines.slice(0, SINGLE_LINES) };
}

/** The single view's header note: the state, the projection, or how the feed stands. */
export function headNote(feed: DeviceFeed, offline: boolean, w: number, size: number): CanopyLine {
  const state = stateWord(feed);
  if (state) return { text: firstFit([state], w, size), level: "quiet" };
  if (offline) return { text: firstFit(["Last reading, link lost", "Link lost"], w, size), level: "quiet" };
  if (feed.eta) return { text: firstFit(etaForms(feed.eta), w, size), level: etaTone(feed) };
  if (feed.w.length > 0 && feed.w.every(isIdle)) return { text: "Idle", level: "quiet" };
  if (feed.p >= 100) return { text: firstFit(["At the limit"], w, size), level: "crit" };
  if (feed.lv === "crit") return { text: firstFit(["Nearly used up"], w, size), level: "crit" };
  if (feed.lv === "warn") return { text: firstFit(["Running low"], w, size), level: "warn" };
  return { text: firstFit(["Plenty left"], w, size), level: "ok" };
}

/** What the big number prints, and whether a percent sign follows it. */
export function numberText(win: DeviceWindow | null): { text: string; sign: boolean } {
  if (!win) return { text: "--", sign: false };
  if (isIdle(win)) return { text: IDLE_WORD, sign: false };
  const text = numText(win.p);
  return { text: text.replace("+", ""), sign: true };
}

// ---------------------------------------------------------------- colour

function channels(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace("#", ""), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** `a` moved toward `b` by `t` (0-1), as `#rrggbb`. */
export function blend(a: string, b: string, t: number): string {
  const x = channels(a);
  const y = channels(b);
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

const luma = (hex: string) => {
  const [r, g, b] = channels(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** Shade, middle and sunlit tones of a leaf colour. On a light palette shade goes toward the ink and light toward the sky. */
export function leafTones(spec: ThemeSpec, color: string): [string, string, string] {
  return luma(spec.bg) < luma(spec.text)
    ? [blend(color, spec.bg, 0.46), color, blend(color, spec.text, 0.45)]
    : [blend(color, spec.text, 0.34), color, blend(color, spec.bg, 0.36)];
}

/** Hills on the horizon: a seeded ridge `w` wide and up to `h` tall, standing on y 0, as a closed path. */
export function ridgePath(w: number, h: number, seed: number): string {
  const steps = 28;
  const pts: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const v = 0.5 + 0.26 * Math.sin(t * 5.1 + seed) + 0.15 * Math.sin(t * 11.3 + seed * 2.3) + 0.07 * Math.sin(t * 23.7 + seed * 4.1);
    pts.push(`${Math.round(t * w * 10) / 10} ${Math.round(-h * clamp(v, 0.05, 1) * 10) / 10}`);
  }
  return `M0 0L${pts.join("L")}L${Math.round(w * 10) / 10} 0Z`;
}
