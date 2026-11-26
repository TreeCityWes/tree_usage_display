/**
 * Filament Bay geometry. Digit rectangles match the corrected `drawDigit` in
 * design-council/day10-styles/grok-a/filament-bay.html: verticals fill the
 * space between the horizontals, inset by `gap`, so 6, 8 and 0 stay distinct.
 */

export type Box = { x: number; y: number; w: number; h: number };

/** Seven-segment masks. "6" has no top-right stroke; "0" has no middle bar. */
export const SEGMENT_MASK: Record<string, string> = {
  "0": "abcdef",
  "1": "bc",
  "2": "abdeg",
  "3": "abcdg",
  "4": "bcfg",
  "5": "acdfg",
  "6": "acdefg",
  "7": "abc",
  "8": "abcdefg",
  "9": "abcdfg",
  "-": "g",
  " ": "",
};

export type DigitSeg = {
  id: "a" | "b" | "c" | "d" | "e" | "f" | "g";
  x: number;
  y: number;
  w: number;
  h: number;
  horiz: boolean;
  lit: boolean;
};

/**
 * Segment rectangles for one digit of size w×h, origin at the digit's top-left.
 * Returns null when the digit is too small for the corrected gaps (the face
 * prints the percent as text instead of a smashed filament).
 */
export function digitSegs(w: number, h: number, ch: string): DigitSeg[] | null {
  if (!(w > 0) || !(h > 0)) return null;
  const t = Math.max(4, Math.round(Math.min(w, h) * 0.14));
  const gap = Math.max(1, Math.round(t * 0.3));
  const mid = Math.round((h - t) / 2);
  // Verticals fill the space between their horizontals (a–g above, g–d below).
  const upper = mid - t - gap * 2;
  const lower = h - t * 2 - mid - gap * 2;
  const hlen = w - t * 2;
  // Under this, a chamfered filament (stroke at least 4px) reads as a blob. The face prints the percent instead.
  if (upper < 4 || lower < 4 || hlen < 6) return null;
  const lit = SEGMENT_MASK[ch] ?? "";
  const parts: Omit<DigitSeg, "lit">[] = [
    { id: "a", x: t, y: 0, w: hlen, h: t, horiz: true },
    { id: "b", x: w - t, y: t + gap, w: t, h: upper, horiz: false },
    { id: "c", x: w - t, y: mid + t + gap, w: t, h: lower, horiz: false },
    { id: "d", x: t, y: h - t, w: hlen, h: t, horiz: true },
    { id: "e", x: 0, y: mid + t + gap, w: t, h: lower, horiz: false },
    { id: "f", x: 0, y: t + gap, w: t, h: upper, horiz: false },
    { id: "g", x: t, y: mid, w: hlen, h: t, horiz: true },
  ];
  return parts.map((seg) => ({ ...seg, lit: lit.includes(seg.id) }));
}

/** Chamfered filament (phone). A firmware port can fill the same rectangle. */
export function segPoints(seg: Pick<DigitSeg, "x" | "y" | "w" | "h" | "horiz">): string {
  const { x, y, w, h, horiz } = seg;
  const pts: number[][] = horiz
    ? (() => {
        const nose = Math.min(h * 0.85, Math.max(0, w / 2 - 0.25));
        const midY = y + h / 2;
        return [
          [x + nose, y],
          [x + w - nose, y],
          [x + w, midY],
          [x + w - nose, y + h],
          [x + nose, y + h],
          [x, midY],
        ];
      })()
    : (() => {
        const nose = Math.min(w * 0.85, Math.max(0, h / 2 - 0.25));
        const midX = x + w / 2;
        return [
          [midX, y],
          [x + w, y + nose],
          [x + w, y + h - nose],
          [midX, y + h],
          [x, y + h - nose],
          [x, y + nose],
        ];
      })();
  return pts.map(([px, py]) => `${px.toFixed(2)},${py.toFixed(2)}`).join(" ");
}

export function clampPct(p: number): number {
  if (!Number.isFinite(p)) return 0;
  return Math.max(0, Math.min(100, p));
}

/** Blank leading tube under 10, two tubes through 99, three from 100. The printed text keeps the real number. */
export function percentTubes(p: number): string[] {
  const v = Math.max(0, Math.round(Number.isFinite(p) ? p : 0));
  if (v >= 100) return String(Math.min(v, 999)).split("");
  if (v < 10) return [" ", String(v)];
  return String(v).split("");
}

export const IDLE_TUBES = ["-", "-"] as const;

export type Rack = { cols: number; rows: number; gap: number; cells: Box[]; empties: Box[] };

export function rackShape(count: number, width: number, height: number): { cols: number; rows: number } {
  const n = Math.max(0, Math.min(8, Math.floor(count) || 0));
  const wide = width > height;
  if (n <= 1) return { cols: 1, rows: 1 };
  if (n === 2) return wide ? { cols: 2, rows: 1 } : { cols: 1, rows: 2 };
  if (wide) return { cols: n > 6 ? 4 : 3, rows: 2 };
  return { cols: 2, rows: n > 6 ? 4 : 3 };
}

export function rackSlots(count: number, width: number, height: number): Rack {
  const n = Math.max(0, Math.min(8, Math.floor(count) || 0));
  const shape = rackShape(n, width, height);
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
  for (let i = 0; i < cols * rows; i += 1) {
    const box: Box = { x: (i % cols) * (cw + gap), y: Math.floor(i / cols) * (ch + gap), w: cw, h: ch };
    if (i < n) cells.push(box);
    else empties.push(box);
  }
  return { cols, rows, gap, cells, empties };
}

export type Detail = { header: Box; frames: Box[] };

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
    const fh = (innerH - gap * (n - 1)) / n;
    return { header, frames: Array.from({ length: n }, (_, i) => ({ x: 0, y: top + i * (fh + gap), w: width, h: fh })) };
  }
  if (n === 3) {
    const fw = (width - gap * 2) / 3;
    return { header, frames: [0, 1, 2].map((i) => ({ x: i * (fw + gap), y: top, w: fw, h: innerH })) };
  }
  const heroW = (width - gap) * 0.62;
  const sideW = width - gap - heroW;
  const drop = Math.min(20, innerH * 0.08);
  return {
    header,
    frames: [
      { x: 0, y: top, w: heroW, h: innerH },
      { x: heroW + gap, y: top + drop, w: sideW, h: Math.max(0, innerH - drop) },
    ],
  };
}

export type FilamentCan = {
  screw: number;
  name: Box;
  nameSize: number;
  lamp: Box;
  digits: Box;
  bar: Box;
  foot: Box;
  ornament: boolean;
};

/** Name, lamp, digit well, lamp bar, and the caption foot inside one bay. */
export function filamentCan(w: number, h: number): FilamentCan {
  const tight = w < 120 || h < 108;
  const pad = tight ? 4 : 10;
  const screw = w >= 68 ? (tight ? 3 : 5) : 0;
  const nameSize = tight ? 11 : w > 240 ? 16 : 13;
  const nameH = tight ? 18 : 28;
  const barH = tight ? 6 : h > 200 ? 14 : 11;
  const gap = tight ? 3 : 6;
  let footH = (h > 220 ? 4 : h > 140 ? 2 : 1) * 14;
  let digitsH = h - nameH - gap - barH - gap - footH - pad;
  if (digitsH < 16 && footH > 14) {
    footH = 14;
    digitsH = h - nameH - gap - barH - gap - footH - pad;
  }
  digitsH = Math.max(8, digitsH);
  const innerW = Math.max(4, w - pad * 2);
  const digits: Box = { x: pad, y: nameH, w: innerW, h: digitsH };
  const bar: Box = { x: pad, y: digits.y + digits.h + gap, w: innerW, h: barH };
  const footY = bar.y + bar.h + gap;
  const foot: Box = { x: pad, y: footY, w: innerW, h: Math.max(0, h - pad - footY) };
  const lampS = tight ? 8 : 12;
  const lamp: Box = {
    x: Math.max(0, w - lampS - Math.min(pad, 6)),
    y: Math.max(2, Math.round((nameH - lampS) / 2)),
    w: lampS,
    h: lampS,
  };
  if (lamp.x + lamp.w > w) lamp.x = Math.max(0, w - lamp.w);
  const nameX = Math.min(screw ? screw + 4 : pad, Math.max(0, lamp.x - 12));
  const name: Box = {
    x: nameX,
    y: Math.max(1, Math.round((nameH - nameSize) / 2)),
    w: Math.max(0, lamp.x - nameX - 4),
    h: nameSize + 2,
  };
  return {
    screw,
    name,
    nameSize,
    lamp,
    digits,
    bar,
    foot,
    ornament: !tight && digits.h >= 36 && digits.w >= 70,
  };
}

export type PlacedDigit = { x: number; y: number; w: number; h: number; cx: number; cy: number; r: number };

export type DigitGroup = {
  glass: boolean;
  groupW: number;
  groupH: number;
  gap: number;
  digits: PlacedDigit[];
};

/**
 * Fit `n` tubes into a max box. Numitron (glass false) is a bubble per digit.
 * VFD is one glass window. Returns null when even a plain digit will not fit.
 */
export function placeDigits(maxW: number, maxH: number, n: number, glass: boolean, ornament: boolean): DigitGroup | null {
  if (!(maxW >= 8) || !(maxH >= 8) || n < 1 || n > 4) return null;
  if (!glass) {
    const gap = ornament ? 8 : 3;
    let d = Math.floor((maxW - gap * (n - 1)) / n);
    d = Math.max(1, Math.min(d, Math.floor(maxH)));
    if (d < 8) return null;
    const dw = Math.max(4, Math.round(d * 0.44));
    const dh = Math.max(8, Math.round(d * 0.66));
    if (dw > d || dh > d) return null;
    const digits: PlacedDigit[] = Array.from({ length: n }, (_, i) => {
      const cx = i * (d + gap) + d / 2;
      const cy = d / 2;
      return { x: cx - dw / 2, y: cy - dh / 2, w: dw, h: dh, cx, cy, r: ornament ? d / 2 - 1 : 0 };
    });
    return { glass: false, groupW: n * d + gap * (n - 1), groupH: d, gap, digits };
  }
  const gap = maxW < 90 ? 3 : 8;
  let dw = Math.floor((maxW - gap * (n - 1)) / n);
  let dh = Math.floor(maxH);
  if (dw > dh * 0.56) dw = Math.floor(dh * 0.56);
  else dh = Math.min(dh, Math.floor(dw / 0.5));
  if (n * 6 + gap * (n - 1) <= maxW && dh >= 12) {
    dw = Math.max(6, dw);
    dh = Math.max(12, Math.min(dh, Math.floor(maxH)));
  }
  if (dw < 4 || dh < 8) return null;
  const groupW = n * dw + gap * (n - 1);
  if (groupW > maxW + 0.01) return null;
  const digits: PlacedDigit[] = Array.from({ length: n }, (_, i) => ({
    x: i * (dw + gap),
    y: 0,
    w: dw,
    h: dh,
    cx: 0,
    cy: 0,
    r: 0,
  }));
  return { glass: true, groupW, groupH: dh, gap, digits };
}

/** How many lamp cells a bar of this width should draw. */
export function barCountFor(width: number, detail: boolean): number {
  if (detail) return width < 140 ? 12 : 24;
  if (width < 90) return 8;
  if (width < 160) return 12;
  return 18;
}

export function barGap(glass: boolean): number {
  return glass ? 1 : 2;
}

/** Cell rectangles for a lamp bar. They stay inside `width` and do not overlap. */
export function barSlots(width: number, count: number, gap: number): Box[] {
  if (!(width > 0) || count < 1) return [];
  const segW = Math.floor((width - gap * (count - 1)) / count);
  if (segW < 1) return [];
  const total = count * segW + (count - 1) * gap;
  const x0 = Math.max(0, Math.floor((width - total) / 2));
  return Array.from({ length: count }, (_, i) => ({ x: x0 + i * (segW + gap), y: 0, w: segW, h: 0 }));
}

export function litBars(count: number, pct: number): number {
  if (count < 1) return 0;
  return Math.round((count * clampPct(pct)) / 100);
}
