/**
 * Flood geometry. Flat vials and capsules: sizes a 320×240 port can fill with
 * stadiums and rects, no gradients. Cells follow the same roster grid as Halo.
 */

import { bankShape } from "./bank-shape";
import type { ThemeSpec } from "@/lib/theme";
import { feedState, isIdle, pctText } from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

export type Box = { x: number; y: number; w: number; h: number };

export type FloodCapsule = { label: Box; bar: Box };

export type FloodCellPlan = {
  box: Box;
  /** Slim vial of the hottest window. Absent on 7–8 feeds and on cells too small for glass. */
  vial: Box | null;
  hero: Box;
  capsules: FloodCapsule[];
  nameSize: number;
  heroSize: number;
  labelSize: number;
};

export type FloodSinglePlan = {
  vials: Box[];
  card: Box;
  rows: Box[];
  titleH: number;
};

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

export function floodGrid(count: number, width: number, height: number): Box[] {
  const n = Math.max(0, Math.floor(count));
  if (n === 0 || !(width > 0) || !(height > 0)) return [];
  const { cols, rows } = bankShape(n, width > height);
  const { pad, gap, cw, ch } = gridMetrics(cols, rows, width, height);
  const boxes: Box[] = [];
  for (let i = 0; i < n; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    boxes.push({ x: pad + col * (cw + gap), y: pad + row * (ch + gap), w: cw, h: ch });
  }
  return boxes;
}

function planCell(box: Box, windows: number, feedCount: number): FloodCellPlan {
  const pad = 6;
  const nameSize = box.w < 120 || box.h < 100 ? 11 : 13;
  const labelSize = 11;
  // The number needs air under the name, or the two read as one word.
  const nameH = nameSize + 13;
  const showVial = feedCount <= 6 && box.w >= 160 && box.h >= 108;
  let x = pad + 6;
  const y = nameH;
  const bottom = box.h - pad;
  let vial: Box | null = null;
  if (showVial) {
    const vw = Math.min(36, Math.max(14, box.w * 0.13));
    const vh = bottom - y;
    if (vh >= 40 && x + vw + 28 < box.w) {
      vial = { x, y, w: vw, h: vh };
      x += vw + 12;
    }
  }
  const contentW = Math.max(16, box.w - pad - x);
  const room = Math.max(16, bottom - y);
  const slotsWanted = Math.min(3, Math.max(1, windows || 1));
  const heroH = Math.min(room * 0.46, Math.max(18, showVial ? 56 : 40));
  const hero: Box = { x, y, w: contentW, h: Math.min(heroH, room - 16) };
  const top = hero.y + hero.h + 2;
  const avail = Math.max(8, bottom - top);
  const rowUnit = 20;
  const slots = Math.max(1, Math.min(slotsWanted, Math.floor(avail / rowUnit) || 1));
  const rowH = avail / slots;
  const capsules: FloodCapsule[] = [];
  for (let i = 0; i < slots; i += 1) {
    const ry = top + i * rowH;
    const labelH = Math.min(14, Math.max(11, rowH * 0.46));
    const barH = Math.max(5, Math.min(12, rowH - labelH - 2));
    capsules.push({
      label: { x, y: ry, w: contentW, h: labelH },
      bar: { x, y: Math.min(ry + labelH, bottom - barH), w: contentW, h: barH },
    });
  }
  const heroSize = Math.max(16, Math.min(showVial ? 52 : 36, Math.round(hero.h * 0.78)));
  return { box, vial, hero, capsules, nameSize, heroSize, labelSize };
}

export function floodCells(width: number, height: number, windows: readonly number[]): FloodCellPlan[] {
  return floodGrid(windows.length, width, height).map((box, i) => planCell(box, windows[i] ?? 0, windows.length));
}

function pieceWidth(avail: number, n: number, gap: number, maxEach: number): { w: number; gap: number } {
  let g = gap;
  let w = (avail - g * (n - 1)) / n;
  if (w > maxEach) w = maxEach;
  if (w < 16 && g > 4) {
    g = 4;
    w = Math.min(maxEach, (avail - g * (n - 1)) / n);
  }
  if (!(w > 0)) w = Math.max(4, avail / n);
  return { w, gap: g };
}

function rowsIn(card: Box, titleH: number, count: number): Box[] {
  const n = Math.max(1, Math.min(3, count || 1));
  const pad = 8;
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

/** Single view: one vial per window, then the numbers. Vials stay on this view even at 8-up. */
export function floodSingle(width: number, height: number, windows: number): FloodSinglePlan {
  const n = Math.max(1, Math.min(3, Math.floor(windows) || 1));
  const landscape = width > height;
  if (!(width > 0) || !(height > 0)) {
    return { vials: [], card: { x: 0, y: 0, w: 0, h: 0 }, rows: [], titleH: 36 };
  }
  if (landscape) {
    const band = Math.min(width * 0.4, 280);
    const { w, gap } = pieceWidth(band - 8, n, 10, 72);
    const vialH = Math.max(24, height - 20);
    const vials: Box[] = [];
    for (let i = 0; i < n; i += 1) vials.push({ x: 10 + i * (w + gap), y: 10, w, h: vialH });
    const cardX = 10 + n * w + (n - 1) * gap + 14;
    const card: Box = { x: cardX, y: 8, w: Math.max(40, width - cardX - 8), h: height - 16 };
    const titleH = Math.min(48, card.h * 0.24);
    return { vials, card, rows: rowsIn(card, titleH, n), titleH };
  }
  const bandH = Math.min(height * 0.36, 280);
  const { w, gap } = pieceWidth(width - 20, n, 10, 96);
  const total = n * w + (n - 1) * gap;
  const x0 = (width - total) / 2;
  const vials: Box[] = [];
  for (let i = 0; i < n; i += 1) vials.push({ x: x0 + i * (w + gap), y: 8, w, h: Math.max(24, bandH - 16) });
  const cardY = 8 + (bandH - 16) + 12;
  const card: Box = { x: 8, y: cardY, w: width - 16, h: Math.max(40, height - cardY - 8) };
  const titleH = Math.min(48, card.h * 0.18);
  return { vials, card, rows: rowsIn(card, titleH, n), titleH };
}

/** Hottest live window first, idle last. The vial and the hero follow this order. */
export function floodWindows(feed: DeviceFeed): DeviceWindow[] {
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

/** Ok liquid is glow on the hero window and accent on the next. Warn and crit replace it. */
export function floodInk(spec: ThemeSpec, w: DeviceWindow, index: number, muted: boolean): string {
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

/** The status beside a cell's name: all of it, or without its first word ("~4:24PM"), or nothing, so the two never touch. */
export function floodNote(plan: FloodCellPlan, name: string, status: string): string {
  const room = plan.box.w - 18 - 8 - name.length * plan.nameSize * 0.76;
  const fits = (text: string) => text.length * plan.labelSize * 0.5 <= room;
  const short = status.split(" ").slice(1).join(" ");
  return fits(status) ? status : short && fits(short) ? short : "";
}
