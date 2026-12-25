/**
 * Drawer Meters geometry. Pure functions so the rack can be checked without a
 * browser. Needle angle matches design-council/day10-styles/grok-a/drawer-meters.html
 * `ang()`: t=0 sits lower-left, t=0.5 is straight up, t=1 sits lower-right.
 */

import { bankShape } from "./bank-shape";

export type Box = { x: number; y: number; w: number; h: number };

/** Slightly left of the 0 tick, where an idle needle rests. */
export const IDLE_NEEDLE_T = -0.06;
/** The peg just left of the 0 tick. */
export const PEG_T = -0.05;

export function meterAngle(t: number): number {
  const u = Math.max(-0.07, Math.min(1, Number.isFinite(t) ? t : 0));
  return Math.PI + 0.62 + u * (Math.PI - 1.24);
}

export function polar(cx: number, cy: number, r: number, t: number): { x: number; y: number } {
  const a = meterAngle(t);
  return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
}

/** A polyline through the arc. Sweep is explicit, so the bow cannot flip under the pivot. */
export function arcPath(cx: number, cy: number, r: number, t0: number, t1: number, steps = 28): string {
  let d = "";
  for (let i = 0; i <= steps; i += 1) {
    const p = polar(cx, cy, r, t0 + ((t1 - t0) * i) / steps);
    d += `${i === 0 ? "M" : "L"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
  }
  return d;
}

export function clampPct(p: number): number {
  if (!Number.isFinite(p)) return 0;
  return Math.max(0, Math.min(100, p));
}

export type Rack = { cols: number; rows: number; gap: number; cells: Box[]; empties: Box[] };

/**
 * One box per feed, plus empty bays so a 3×2 or 4×2 rack still looks full.
 * Boxes tile the content box; they do not overlap and they do not hang out of it.
 */
export function rackSlots(count: number, width: number, height: number): Rack {
  const n = Math.max(0, Math.min(8, Math.floor(count) || 0));
  const shape = bankShape(n, width > height);
  if (n === 0 || !(width > 0) || !(height > 0)) return { ...shape, gap: 0, cells: [], empties: [] };
  const { cols, rows } = shape;
  let gap = Math.max(2, Math.min(8, Math.round(Math.min(width, height) / 48)));
  const sizeAt = (g: number) => ({
    w: (width - g * Math.max(0, cols - 1)) / cols,
    h: (height - g * Math.max(0, rows - 1)) / rows,
  });
  while (gap > 2 && (sizeAt(gap).w < 44 || sizeAt(gap).h < 44)) gap -= 1;
  const { w: cw, h: ch } = sizeAt(gap);
  const cells: Box[] = [];
  const empties: Box[] = [];
  const slots = cols * rows;
  for (let i = 0; i < slots; i += 1) {
    const box: Box = {
      x: (i % cols) * (cw + gap),
      y: Math.floor(i / cols) * (ch + gap),
      w: cw,
      h: ch,
    };
    if (i < n) cells.push(box);
    else empties.push(box);
  }
  return { cols, rows, gap, cells, empties };
}

export type Detail = { header: Box; frames: Box[] };

/** Single-feed frames under a name band. One window fills the box; two or three share it. */
export function detailFrames(count: number, width: number, height: number): Detail {
  const n = Math.max(1, Math.min(3, Math.floor(count) || 1));
  const wide = width > height;
  const headerH = Math.min(36, Math.max(22, Math.round(Math.min(width, height) * 0.1)));
  const header: Box = { x: 0, y: 0, w: Math.max(0, width), h: Math.min(headerH, Math.max(0, height)) };
  const gap = Math.max(4, Math.min(12, Math.round(Math.min(width, height) / 48)));
  const top = header.h;
  const innerH = Math.max(0, height - top);
  if (!(width > 0) || !(innerH > 0)) return { header, frames: [] };
  if (n === 1) return { header, frames: [{ x: 0, y: top, w: width, h: innerH }] };
  if (!wide) {
    const h = (innerH - gap * (n - 1)) / n;
    return {
      header,
      frames: Array.from({ length: n }, (_, i) => ({ x: 0, y: top + i * (h + gap), w: width, h })),
    };
  }
  if (n === 3) {
    const fw = (width - gap * 2) / 3;
    return { header, frames: [0, 1, 2].map((i) => ({ x: i * (fw + gap), y: top, w: fw, h: innerH })) };
  }
  const heroW = (width - gap) * 0.64;
  const sideW = width - gap - heroW;
  const drop = Math.min(20, innerH * 0.06);
  return {
    header,
    frames: [
      { x: 0, y: top, w: heroW, h: innerH },
      { x: heroW + gap, y: top + drop, w: sideW, h: Math.max(0, innerH - drop) },
    ],
  };
}

export type CanChrome = {
  screw: number;
  name: Box;
  nameSize: number;
  lamp: Box;
  plate: Box;
  captions: Box;
  captionSize: number;
  lines: number;
};

/** Name, peak lamp, printed face, and the caption stack inside one can. */
export function canChrome(w: number, h: number, wantedLines: number): CanChrome {
  const pad = w < 120 || h < 110 ? 4 : 8;
  const screw = w >= 68 ? (w > 160 ? 5 : 3) : 0;
  const nameSize = h < 100 || w < 110 ? 11 : w > 240 ? 16 : 13;
  const nameH = nameSize + (h < 100 ? 6 : 10);
  const captionSize = 11;
  const lineH = 14;
  let lines = Math.max(1, Math.min(4, Math.floor(wantedLines) || 1));
  const minPlate = Math.min(36, Math.max(12, h * 0.4));
  while (lines > 1 && h - nameH - lines * lineH - pad < minPlate) lines -= 1;
  const capH = lines * lineH;
  const plate: Box = { x: pad, y: nameH, w: Math.max(4, w - pad * 2), h: Math.max(4, h - nameH - capH - pad) };
  const captions: Box = { x: pad, y: plate.y + plate.h + 2, w: plate.w, h: capH };
  if (captions.y + captions.h > h) {
    captions.y = Math.max(plate.y + 4, h - capH);
    captions.h = Math.max(0, h - captions.y);
    plate.h = Math.max(4, captions.y - 2 - plate.y);
  }
  const lampS = h < 100 || w < 110 ? 8 : 12;
  const lamp: Box = {
    x: Math.max(0, w - lampS - Math.min(pad, 6)),
    y: Math.max(2, Math.round((nameH - lampS) / 2)),
    w: lampS,
    h: lampS,
  };
  if (lamp.x + lamp.w > w) lamp.x = Math.max(0, w - lamp.w);
  if (lamp.y + lamp.h > h) lamp.y = Math.max(0, h - lamp.h);
  const nameX = Math.min(screw ? screw + 4 : pad, Math.max(0, lamp.x - 12));
  const name: Box = {
    x: nameX,
    y: Math.max(1, Math.round((nameH - nameSize) / 2)),
    w: Math.max(0, lamp.x - nameX - 4),
    h: nameSize + 2,
  };
  return { screw, name, nameSize, lamp, plate, captions, captionSize, lines };
}

export type Dial = {
  cx: number;
  cy: number;
  r: number;
  fine: boolean;
  mirror: boolean;
  labels: boolean;
  /** A plate much wider than its arc: the arc moves left, and this window beside it holds the number at full size. */
  readout: Box | null;
};

/** Room above the arc for its printed numbers, which stand outside the needle's sweep. */
const LABEL_ROOM = 14;
/** How far out from the arc a printed number is centred. */
export const LABEL_OUT = 11;
/** What "100" takes beside the arc, with a little air before the plate's edge. */
const LABEL_W = 23;
/** Half the arc's width, as a share of its radius: the sweep stops 0.62 rad above level. */
const HALF_ARC = Math.cos(0.62);

/**
 * Pivot and radius inside a face plate. The sweep rises above the pivot
 * (t = 0.5 is straight up), so the radius is the room above the pivot,
 * not the few pixels left under it. A tall plate drops the pivot so a
 * numeral window can sit beneath the card, and a wide one puts it beside the arc.
 */
export function meterDial(w: number, h: number): Dial {
  const tall = h > 90;
  const room = tall ? 8 : 3;
  const wide = h >= 56 && w >= h * 2.2;
  const drop = wide ? 0 : tall ? numeralHeight(h) + 8 : 2;
  let cy = Math.max(8, h - room - drop);
  const roomy = h > 72 && w > 80;
  const top = (tall ? 8 : 3) + (roomy ? LABEL_ROOM : 0);
  // The numbers at the ends of the arc need their width too.
  const labelled = Math.min((w / 2 - LABEL_W) / HALF_ARC - LABEL_OUT, cy - top);
  const spread = Math.min(Math.max(0, w) * 0.48 - 2, cy - top);
  const labels = roomy && (wide ? spread : labelled) > 40;
  let r = labels && !wide ? Math.min(labelled, spread) : spread;
  // A plate taller than its arc can use keeps the instrument in its middle, not at its foot.
  if (tall && !wide) cy -= Math.max(0, (cy - top - r) / 2);
  const maxR = Math.max(1, Math.min(Math.max(1, cy - 1), Math.max(1, w / 2 - 1)));
  r = Math.min(Math.max(1, r), maxR);
  if (!Number.isFinite(r)) r = 1;
  if (!Number.isFinite(cy)) cy = h / 2;
  if (cy - r < 1) cy = r + 1;
  if (cy > h - 1) cy = Math.max(r + 1, h - 1);
  const half = r * HALF_ARC + (labels ? 28 : 8);
  const left = wide ? half + 2 : w / 2;
  const beside = left + half + 6;
  const readW = Math.min(w - beside - 10, Math.max(110, h * 1.1));
  // Dial and number stand together in the middle of a very wide plate.
  const shift = Math.max(0, (w - beside - readW - 10) / 2);
  const readout = wide && w - beside >= 58 ? { x: beside + shift, y: Math.round(h * 0.16), w: readW, h: Math.round(Math.min(h * 0.5, 88)) } : null;
  return {
    cx: readout ? left + shift : w / 2,
    cy,
    r,
    fine: w > 90 && r > 28,
    mirror: w > 110 && r > 36,
    labels,
    readout,
  };
}

/** The numeral window grows with its plate, so a tall card is not a small number in an empty field. */
const numeralHeight = (h: number) => Math.round(Math.max(20, Math.min(52, h * 0.19)));

/** Numeral window under the pivot, or null when the plate is too short to hold one. */
export function numeralBox(w: number, h: number, cx: number, cy: number): Box | null {
  const nh = numeralHeight(h);
  const nw = Math.min(nh * 2.7, w - 8);
  if (nw < 28 || h <= 88) return null;
  const ny = Math.min(h - nh - 2, cy + 8);
  if (!(ny > cy + 1) || ny + nh > h) return null;
  const x = Math.max(2, Math.min(w - nw - 2, cx - nw / 2));
  return { x, y: ny, w: nw, h: nh };
}
