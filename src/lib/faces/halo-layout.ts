/**
 * Halo geometry. Pure functions of the content box so the tests can check that
 * cells, rings and the single-view card stay inside the box and never overlap.
 * The component only draws what this returns.
 *
 * Grid: 1 cell grows; 2 sit side by side (or stacked in portrait); 3 fill one
 * row or column; 4–6 are 3×2 landscape / 2×3 portrait; 7–8 are 4×2 / 2×4.
 */

import type { ThemeSpec } from "@/lib/theme";
import { feedState, isIdle, pctText } from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

export type Box = { x: number; y: number; w: number; h: number };

export type HaloRing = {
  /** Centreline radius, CSS px. */
  r: number;
  thick: number;
  /** Segment count. The ring opens at 12 o'clock; the component cuts the gaps. */
  segments: number;
};

export type HaloCellPlan = {
  /** Cell box in content-box coordinates. */
  box: Box;
  /** Ring centre, relative to the cell's top-left. */
  cx: number;
  cy: number;
  rings: HaloRing[];
  /** Percent sits in the hole. Otherwise the readout sits to the right of the rings. */
  stacked: boolean;
  /** Readout column, relative to the cell. Null when the type lives in the hole. */
  readout: Box | null;
  /** A line under the ring for the other windows, when the cell is tall enough. */
  caption: Box | null;
  nameSize: number;
  heroSize: number;
  labelSize: number;
};

export type HaloSinglePlan = {
  cx: number;
  cy: number;
  rings: HaloRing[];
  card: Box;
  /** One row per window, inside the card, below the card's title block. */
  rows: Box[];
  titleH: number;
};

const TAU = Math.PI * 2;

export function haloGridShape(count: number, landscape: boolean): { cols: number; rows: number } {
  const n = Math.max(0, Math.floor(count));
  if (n <= 1) return { cols: 1, rows: 1 };
  if (n === 2) return landscape ? { cols: 2, rows: 1 } : { cols: 1, rows: 2 };
  if (n === 3) return landscape ? { cols: 3, rows: 1 } : { cols: 1, rows: 3 };
  if (n <= 6) return landscape ? { cols: 3, rows: 2 } : { cols: 2, rows: 3 };
  return landscape ? { cols: 4, rows: 2 } : { cols: 2, rows: 4 };
}

function gridMetrics(cols: number, rows: number, width: number, height: number) {
  let pad = 8;
  let gap = 8;
  const cellW = () => (width - pad * 2 - gap * (cols - 1)) / cols;
  const cellH = () => (height - pad * 2 - gap * (rows - 1)) / rows;
  while ((cellW() < 44 || cellH() < 44) && (pad > 2 || gap > 2)) {
    if (gap > 2) gap -= 1;
    else pad -= 1;
  }
  return { pad, gap, cw: cellW(), ch: cellH() };
}

/** One box per feed, in roster order. Empty when there is nothing to draw. */
export function haloGrid(count: number, width: number, height: number): Box[] {
  const n = Math.max(0, Math.floor(count));
  if (n === 0 || !(width > 0) || !(height > 0)) return [];
  const { cols, rows } = haloGridShape(n, width > height);
  const { pad, gap, cw, ch } = gridMetrics(cols, rows, width, height);
  const boxes: Box[] = [];
  for (let i = 0; i < n; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    boxes.push({ x: pad + col * (cw + gap), y: pad + row * (ch + gap), w: cw, h: ch });
  }
  return boxes;
}

function ringStack(outerR: number, count: number): HaloRing[] {
  const n = Math.max(1, Math.min(3, Math.floor(count) || 1));
  let thick = outerR * (n === 1 ? 0.2 : n === 2 ? 0.15 : 0.12);
  thick = Math.max(2.5, Math.min(18, thick));
  let gap = Math.max(2, thick * 0.4);
  const span = (t: number, g: number) => n * t + (n - 1) * g;
  while (span(thick, gap) > outerR * 0.7 && thick > 2.5) {
    thick = Math.max(2.5, thick - 0.35);
    gap = Math.max(1.5, thick * 0.34);
  }
  const rings: HaloRing[] = [];
  let r = outerR;
  for (let i = 0; i < n; i += 1) {
    if (r < 8) break;
    rings.push({
      r,
      thick: Math.min(thick, r * 0.55),
      segments: Math.max(14, Math.min(36, Math.round(r * 0.5))),
    });
    r -= thick + gap;
  }
  return rings.length ? rings : [{ r: Math.max(8, outerR), thick: 3, segments: 14 }];
}

function ringsFit(cx: number, cy: number, rings: HaloRing[], bounds: Box, margin: number): boolean {
  const outer = rings[0];
  if (!outer) return true;
  const reach = outer.r + outer.thick / 2 + margin;
  return (
    cx - reach >= bounds.x - 0.01 &&
    cy - reach >= bounds.y - 0.01 &&
    cx + reach <= bounds.x + bounds.w + 0.01 &&
    cy + reach <= bounds.y + bounds.h + 0.01
  );
}

/** Shrink the stack until the outer ring, its stroke and a tick margin sit inside `bounds`. */
function containRings(cx: number, cy: number, want: number, count: number, bounds: Box, margin: number): HaloRing[] {
  let outer = Math.max(8, want);
  let rings = ringStack(outer, count);
  while (!ringsFit(cx, cy, rings, bounds, margin) && outer > 8) {
    outer -= 1;
    rings = ringStack(outer, count);
  }
  return rings;
}

function wantsStack(box: Box, feedCount: number): boolean {
  if (feedCount >= 7) return true;
  if (box.w < 210) return true;
  return box.w < box.h * 1.15;
}

function planCell(box: Box, windows: number, feedCount: number): HaloCellPlan {
  const stacked = wantsStack(box, feedCount);
  const nameSize = box.w < 120 || box.h < 100 ? 11 : 13;
  const labelSize = 11;
  const nameH = nameSize + 10;
  const windowsN = Math.max(1, Math.min(3, windows || 1));
  if (stacked) {
    const captionH = box.h >= 150 ? Math.min(36, box.h * 0.16) : 0;
    // No caption band: keep one text line free under the ring for the reset/status line.
    const statusH = captionH === 0 && box.h >= 90 ? 15 : 0;
    const bounds: Box = { x: 4, y: nameH, w: Math.max(8, box.w - 8), h: Math.max(8, box.h - nameH - captionH - statusH - 4) };
    const cx = bounds.x + bounds.w / 2;
    const cy = bounds.y + bounds.h / 2;
    const want = Math.min(168, bounds.w / 2 - 6, bounds.h / 2 - 6);
    const rings = containRings(cx, cy, want, windowsN, bounds, 3);
    const heroSize = Math.max(11, Math.min(48, Math.round((rings[rings.length - 1]?.r ?? 16) * 0.72)));
    const caption: Box | null =
      captionH > 0
        ? { x: 8, y: box.h - captionH - 4, w: box.w - 16, h: captionH }
        : null;
    return { box, cx, cy, rings, stacked, readout: null, caption, nameSize, heroSize, labelSize };
  }
  const bounds: Box = {
    x: 4,
    y: nameH,
    w: Math.max(8, box.w * 0.46),
    h: Math.max(8, box.h - nameH - 6),
  };
  const want = Math.min(132, bounds.w / 2 - 6, bounds.h / 2 - 4);
  const cx = bounds.x + bounds.w / 2;
  const cy = bounds.y + bounds.h / 2;
  const rings = containRings(cx, cy, want, windowsN, bounds, 3);
  const readX = bounds.x + bounds.w + 6;
  const readout: Box = { x: readX, y: nameH, w: Math.max(8, box.w - readX - 8), h: Math.max(8, box.h - nameH - 8) };
  const heroSize = Math.max(16, Math.min(64, Math.round(Math.min(readout.h * 0.42, readout.w * 0.62))));
  return { box, cx, cy, rings, stacked, readout, caption: null, nameSize, heroSize, labelSize };
}

/** Multi-view cells. `windows` is each feed's window count (a waiting feed is 0 and still gets one empty ring). */
export function haloCells(width: number, height: number, windows: readonly number[]): HaloCellPlan[] {
  return haloGrid(windows.length, width, height).map((box, i) => planCell(box, windows[i] ?? 0, windows.length));
}

function rowsIn(card: Box, titleH: number, count: number): Box[] {
  const n = Math.max(1, Math.min(3, count || 1));
  const pad = 10;
  const gap = 6;
  const top = card.y + titleH;
  const avail = card.y + card.h - pad - top;
  const h = (avail - gap * (n - 1)) / n;
  if (!(h > 1) || !(card.w > pad * 2)) return [];
  const rows: Box[] = [];
  for (let i = 0; i < n; i += 1) {
    rows.push({ x: card.x + pad, y: top + i * (h + gap), w: card.w - pad * 2, h });
  }
  return rows;
}

/** Single-feed view. Rings on the open side, a card of window rows on the other. */
export function haloSingle(width: number, height: number, windows: number): HaloSinglePlan {
  const n = Math.max(1, Math.min(3, Math.floor(windows) || 1));
  const landscape = width > height;
  const titleH = 52;
  if (!(width > 0) || !(height > 0)) {
    return { cx: 0, cy: 0, rings: ringStack(8, 1), card: { x: 0, y: 0, w: 0, h: 0 }, rows: [], titleH };
  }
  if (landscape) {
    const cardW = Math.min(Math.max(150, width * 0.46), width - 120);
    const card: Box = { x: width - cardW - 10, y: 8, w: cardW, h: height - 16 };
    const bounds: Box = { x: 6, y: 6, w: Math.max(20, card.x - 14), h: height - 12 };
    const cx = bounds.x + bounds.w / 2;
    const cy = bounds.y + bounds.h / 2;
    const want = Math.min(158, bounds.w / 2 - 8, bounds.h / 2 - 8);
    const rings = containRings(cx, cy, want, n, bounds, 4);
    return { cx, cy, rings, card, rows: rowsIn(card, titleH, n), titleH };
  }
  const ringH = Math.min(height * 0.46, Math.max(80, width * 0.92));
  const bounds: Box = { x: 6, y: 6, w: width - 12, h: Math.max(20, ringH - 8) };
  const cx = width / 2;
  const cy = bounds.y + bounds.h / 2;
  const want = Math.min(158, bounds.w / 2 - 10, bounds.h / 2 - 6);
  const rings = containRings(cx, cy, want, n, bounds, 4);
  const cardY = bounds.y + bounds.h + 8;
  const card: Box = { x: 8, y: cardY, w: width - 16, h: Math.max(40, height - cardY - 8) };
  return { cx, cy, rings, card, rows: rowsIn(card, Math.min(titleH, card.h * 0.28), n), titleH: Math.min(titleH, card.h * 0.28) };
}

/** The circle a ring paints, in the same coordinates as `cx`/`cy` (add the cell origin for page space). */
export function ringBounds(cx: number, cy: number, ring: HaloRing): Box {
  const reach = ring.r + ring.thick / 2;
  return { x: cx - reach, y: cy - reach, w: reach * 2, h: reach * 2 };
}

/** Live windows hottest-first, then idle windows in payload order. Idle never owns the outer ring. */
export function haloWindows(feed: DeviceFeed): DeviceWindow[] {
  const live: DeviceWindow[] = [];
  const idle: DeviceWindow[] = [];
  for (const w of feed.w) (isIdle(w) ? idle : live).push(w);
  live.sort((a, b) => b.p - a.p);
  return [...live, ...idle];
}

export function clampPct(p: number): number {
  if (!Number.isFinite(p)) return 0;
  return Math.max(0, Math.min(100, p));
}

/** Gauge label. Idle is the word, never 0%. The gauge clamps; this does not. */
export function gaugeLabel(p: number, idle: boolean, waiting: boolean): string {
  if (waiting) return "WAITING";
  if (idle) return "idle";
  return pctText(p);
}

export function feedMuted(feed: DeviceFeed, offline: boolean): boolean {
  if (offline) return true;
  const state = feedState(feed);
  return state === "stale" || state === "tracked";
}

/** Outer ring is glow, the next accent, then text. Warn and crit replace that. Muted and idle stay dim. */
export function haloInk(spec: ThemeSpec, w: DeviceWindow, index: number, muted: boolean): string {
  if (muted || isIdle(w)) return spec.dim;
  if (w.lv === "crit") return spec.crit;
  if (w.lv === "warn") return spec.warn;
  if (index <= 0) return spec.glow;
  if (index === 1) return spec.accent;
  return spec.text;
}

export function railInk(spec: ThemeSpec, level: AlertLevel, muted: boolean, waiting: boolean): string | null {
  if (muted || waiting || level === "ok") return null;
  return level === "crit" ? spec.crit : spec.warn;
}

export function thresholds(feed: DeviceFeed): { wa: number; ca: number } {
  const wa = Number.isFinite(feed.wa) ? Math.min(100, Math.max(0, feed.wa as number)) : 70;
  const ca = Number.isFinite(feed.ca) ? Math.min(100, Math.max(0, feed.ca as number)) : 90;
  return { wa, ca };
}

/** Arc length of the open ring (gap at 12 o'clock). Shared by the component's dash. */
export const HALO_GAP = 0.55;
export const HALO_SWEEP = TAU - HALO_GAP;
export const HALO_START = -Math.PI / 2 + HALO_GAP / 2;

export function boxesOverlap(a: Box, b: Box, eps = 0.5): boolean {
  const x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return x > eps && y > eps;
}

export function boxInside(outer: Box, inner: Box, eps = 0.6): boolean {
  return (
    inner.w >= -eps &&
    inner.h >= -eps &&
    inner.x >= outer.x - eps &&
    inner.y >= outer.y - eps &&
    inner.x + inner.w <= outer.x + outer.w + eps &&
    inner.y + inner.h <= outer.y + outer.h + eps
  );
}
