/**
 * The CYD face contract, mirrored from firmware/include/cyd_face.h: the box a face draws in, its cell grid,
 * and the shared ink rules. The /config and dashboard LCD preview (lcd-screen.tsx) draws a face's roster page
 * with these, in panel pixels, so it matches the panel.
 */
import type { ThemeSpec } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";

/** Panel sizes: portrait 240x320 (default), landscape 320x240. */
export function panelSize(landscape: boolean): { w: number; h: number } {
  return landscape ? { w: 320, h: 240 } : { w: 240, h: 320 };
}

/** A panel rectangle (CydRect). */
export type CydRect = { x: number; y: number; w: number; h: number };

/** cyd_layout.h: content band [26, H-26). */
export const CYD_CONTENT_TOP = 26;
export const CYD_FACE_INSET = 2;

/** cydFaceBox: the content band, 2 px clear of the corner brackets. */
export function cydFaceBox(landscape: boolean): CydRect {
  const { w, h } = panelSize(landscape);
  const top = CYD_CONTENT_TOP + CYD_FACE_INSET;
  const bottom = h - 26 - CYD_FACE_INSET;
  return { x: CYD_FACE_INSET, y: top, w: w - 2 * CYD_FACE_INSET, h: bottom - top };
}

export type CydFaceGrid = { cols: number; rows: number; cellW: number; cellH: number; gap: number };

/** cydFaceGrid: 1; 2 side by side (landscape) or stacked; 3-4 2x2; 5-6 3x2 / 2x3; 7-8 4x2 / 2x4. */
export function cydFaceGrid(box: CydRect, n: number, gap: number): CydFaceGrid {
  const land = box.w > box.h;
  let cols = 1;
  let rows = 1;
  if (n <= 1) {
    cols = rows = 1;
  } else if (n === 2) {
    cols = land ? 2 : 1;
    rows = land ? 1 : 2;
  } else if (n <= 4) {
    cols = rows = 2;
  } else if (n <= 6) {
    cols = land ? 3 : 2;
    rows = land ? 2 : 3;
  } else {
    cols = land ? 4 : 2;
    rows = land ? 2 : 4;
  }
  // C integer division truncates toward zero; every operand here is non-negative.
  return {
    cols,
    rows,
    gap,
    cellW: Math.trunc((box.w - (cols - 1) * gap) / cols),
    cellH: Math.trunc((box.h - (rows - 1) * gap) / rows),
  };
}

/** cydFaceCell: cell i, row-major. */
export function cydFaceCell(box: CydRect, g: CydFaceGrid, i: number): CydRect {
  const c = i % g.cols;
  const r = Math.trunc(i / g.cols);
  return { x: box.x + c * (g.cellW + g.gap), y: box.y + r * (g.cellH + g.gap), w: g.cellW, h: g.cellH };
}

/** cydFaceMuted: stale or tracked, or any feed while the link is lost. */
export function cydFaceMuted(feed: DeviceFeed, offline: boolean): boolean {
  return offline || feed.st === 1 || feed.g === 1;
}

/** cydFaceLevelInk: glow / warn / crit, or dim when muted. */
export function cydFaceLevelInk(spec: ThemeSpec, lv: DeviceFeed["lv"], muted: boolean): string {
  if (muted) return spec.dim;
  return lv === "crit" ? spec.crit : lv === "warn" ? spec.warn : spec.glow;
}

/** cydFaceEta: the run-out to print in the reset's place; only a live reading has one. */
export const cydFaceEta = (feed: DeviceFeed): string => (feed.w.length === 0 || feed.st === 1 || feed.g === 1 ? "" : (feed.eta ?? "").slice(0, 17));

/** cydFaceEtaInk: crit within a day, else warn. */
export const cydFaceEtaInk = (spec: ThemeSpec, feed: Pick<DeviceFeed, "ol">, offline: boolean): string =>
  offline ? spec.dim : feed.ol === "crit" ? spec.crit : spec.warn;

/** cydFaceTextInk: text, or dim while the link is lost. */
export function cydFaceTextInk(spec: ThemeSpec, offline: boolean): string {
  return offline ? spec.dim : spec.text;
}

/** cydFaceClampPct: [0, 100]. */
export function cydFaceClampPct(pct: number): number {
  return pct < 0 ? 0 : pct > 100 ? 100 : pct;
}

/** Props of a face's LCD preview: it draws the roster page's box in panel pixels (absolute, inside the screen). */
export type CydFacePreviewProps = {
  feeds: readonly DeviceFeed[];
  spec: ThemeSpec;
  landscape: boolean;
  /** Link lost: values dim (the preview shows LINK DOWN instead today, so this is normally false). */
  offline: boolean;
};

/**
 * cydFaceHit: the feed under a tap at panel pixel (x, y), or -1. A face not laid out by cydFaceGrid has a case
 * here and in firmware/include/cyd_face.h. `stage`: the plan Numerals shows large, which its stage opens.
 */
export function cydFaceHit(face: string, box: CydRect, feeds: number, x: number, y: number, stage = -1): number {
  const n = Math.min(8, feeds);
  if (n <= 0) return -1;
  const land = box.w > box.h;
  let { cols, rows } = cydFaceGrid(box, n, 0);
  if (face === "canopy" && n === 3) [cols, rows] = land ? [3, 1] : [1, 3];
  if (face === "departures") [cols, rows] = [1, n];
  if (face === "numerals") {
    rows = !land && n > 6 ? 3 : n > (land ? 4 : 3) ? 2 : 1;
    cols = Math.ceil(n / rows);
    const h = rows * (rows === 3 || (land && rows === 2) ? 28 : n === 4 && !land ? 30 : land ? 40 : 42);
    const top = box.y + box.h - h;
    if (y < top) return stage;
    box = { x: box.x, y: top, w: cols * Math.trunc(box.w / cols), h };
  }
  const cell = (v: number, from: number, size: number, count: number) =>
    Math.min(count - 1, Math.max(0, Math.trunc(((v - from) * count) / size)));
  const i = cell(y, box.y, box.h, rows) * cols + cell(x, box.x, box.w, cols);
  return i < n ? i : -1;
}
