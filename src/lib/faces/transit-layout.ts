/**
 * Transit geometry, and the grammar of its marks.
 *
 * A metro map. Every plan is a line that runs left to right from 0 to 100
 * percent of its worst window's limit.
 *
 * - **Route bullet** (numbered, beside the name): which plan. Lines 1-4 are a
 *   filled circle, square, diamond and hexagon in four inks; 5-8 repeat them
 *   outlined, and their track carries a pale centre stripe. Shape, number and
 *   stripe each tell lines apart without colour.
 * - **Solid track**: used. **Hollow track**: still to run, as a planned line is
 *   drawn on a map. **Train**: where usage is now.
 * - **Stations** (small dots): 25, 50 and 75 percent. The bars at the ends are
 *   0 and 100.
 * - **Interchanges** (large rings): the warn mark, and with a dot inside, the
 *   crit mark. Neighbouring lines that share a mark are joined by a corridor.
 * - **Shaded zones** behind the track: past warn, and past crit, when the lines
 *   of a bundle agree on both.
 * - **Terminus label**: when the window resets, or what is left of a balance.
 *   No label means the payload gives no reset.
 * - **Train colour** follows the window's level. The percent also gets a plate:
 *   outlined at warn, solid at crit, so colour is never alone.
 * - **Dashed track, no train**: no reading yet. **Hollow track, no train**: no
 *   session running. **Dim line**: stale, tracked only, or the link is lost.
 *
 * Track is strictly octilinear: horizontal, with 45 degree bends. x is linear
 * in percent, so the same percent lines up on every line even across a bend.
 * Lines never cross labels because the two never share ground: names, percents
 * and terminus labels have boxes of their own outside the track field, and the
 * lines of a bundle draw together inside it, never out of it.
 *
 * Opening a plan gives each window a line, with every station named and a
 * pointer above the track at the percent an even spend would have reached.
 */

import { clamp, r2 } from "@/lib/faces/meridian-layout";
import { plateGeom, plateHeight } from "@/lib/faces/reading";
import type { Box } from "@/lib/tile-layout";

export type Pt = { x: number; y: number };

export type Route = {
  pts: Pt[];
  /** SVG path. */
  d: string;
  /** Path length, px. */
  len: number;
};

export function makeRoute(raw: readonly Pt[]): Route {
  const pts = raw.filter((p, i) => i === 0 || Math.hypot(p.x - raw[i - 1].x, p.y - raw[i - 1].y) > 0.01);
  let len = 0;
  for (let i = 1; i < pts.length; i += 1) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return { pts, d: pts.map((p, i) => `${i ? "L" : "M"}${r2(p.x)} ${r2(p.y)}`).join(""), len };
}

/** The point on a route at `pct` of its x run, and how far along the track that is. */
export function routeAt(route: Route, pct: number): Pt & { s: number } {
  const { pts } = route;
  const x0 = pts[0].x;
  const x = x0 + ((pts[pts.length - 1].x - x0) * clamp(pct, 0, 100)) / 100;
  let s = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const [a, b] = [pts[i - 1], pts[i]];
    const run = Math.hypot(b.x - a.x, b.y - a.y);
    if (x <= b.x || i === pts.length - 1) {
      const t = b.x > a.x ? clamp((x - a.x) / (b.x - a.x), 0, 1) : 1;
      return { x, y: a.y + (b.y - a.y) * t, s: s + run * t };
    }
    s += run;
  }
  return { x, y: pts[0].y, s: 0 };
}

export type Marks = { wa: number; ca: number };

export type TransitLine = {
  route: Route;
  /** The whole tappable strip, label to percent. Strips never overlap. */
  hit: Box;
  label: Box;
  plate: Box;
  /** Left edge and middle of the terminus label. */
  end: Pt & { w: number };
  /** Index into `groups`. */
  group: number;
};

export type TransitGroup = {
  first: number;
  count: number;
  /** Ground the group's track may use: zones are shaded over it. */
  band: Box;
  /** Baseline for the station numbers above the bundle, or null without room. */
  scaleY: number | null;
};

export type TransitLayout = {
  mode: "side" | "stack";
  x0: number;
  x1: number;
  /** Track weight. */
  lw: number;
  lines: TransitLine[];
  groups: TransitGroup[];
  bullet: number;
  nameSize: number;
  noteSize: number;
  noteLines: number;
  digits: number;
};

/** Half the length of a train on track `lw` wide. */
export const trainHalf = (lw: number) => (lw + 6) * 0.95;
/** Terminus to its label: clear of a train standing at 100. */
const END_GAP = 23;

/** Bundles of at most four lines side by side, and at most two when labels sit above and below. */
export function bundles(n: number, max: number): number[] {
  const count = clamp(Math.floor(n) || 0, 0, 8);
  const groups = Math.ceil(count / max);
  return Array.from({ length: groups }, (_, i) => Math.floor(count / groups) + (i < count % groups ? 1 : 0));
}

/** Clear track kept either side of a station or interchange before a bend. */
const CLEAR = 13;

/**
 * Tracks for one bundle: out from each row, 45 degrees in to a shared trunk
 * before the 25 station, and back out either between the warn and crit marks or
 * after crit, wherever there is more room.
 */
function bundleRoutes(rows: number[], x0: number, x1: number, lw: number, marks: readonly Marks[]): Route[] {
  const g = rows.length;
  const xAt = (p: number) => x0 + ((x1 - x0) * p) / 100;
  const wa = clamp(Math.max(...marks.map((m) => m.wa)), 0, 100);
  const caLo = clamp(Math.min(...marks.map((m) => m.ca)), 0, 100);
  const caHi = clamp(Math.max(...marks.map((m) => m.ca)), 0, 100);
  const inEnd = xAt(25) - CLEAR;
  // Where the lines part again: [from, to] is clear of every mark in the bundle.
  const gaps = [
    [Math.max(xAt(50), xAt(wa)) + CLEAR, xAt(caLo) - CLEAR],
    [Math.max(xAt(75), xAt(caHi)) + CLEAR, x1 - 8],
  ].sort((a, b) => b[1] - b[0] - (a[1] - a[0]));
  const [outFrom, outTo] = gaps[0];
  const reach = Math.max(0, Math.min(inEnd - x0 - 8, outTo - outFrom));
  // Marks so close to the end that the lines could draw together but not part: run straight.
  if (reach < 3) return rows.map((y) => makeRoute([{ x: x0, y }, { x: x1, y }]));
  const centre = rows.reduce((a, b) => a + b, 0) / g;
  const pitch = g > 1 ? rows[1] - rows[0] : 0;
  const trunkPitch = g > 1 ? Math.min(pitch, Math.max(lw * 2.4, pitch - (2 * reach) / (g - 1))) : 0;
  return rows.map((y, i) => {
    // A line alone still bends: up onto its own trunk and down again.
    const ty = g > 1 ? centre + (i - (g - 1) / 2) * trunkPitch : y - Math.min(reach, lw * 1.4);
    const dy = Math.abs(ty - y);
    return makeRoute([
      { x: x0, y },
      { x: inEnd - dy, y },
      { x: inEnd, y: ty },
      { x: outFrom, y: ty },
      { x: outFrom + dy, y },
      { x: x1, y },
    ]);
  });
}

export function transitLayout(w: number, h: number, marks: readonly Marks[]): TransitLayout {
  const n = clamp(marks.length, 1, 8);
  const side = w > h * 1.15;
  const sizes = bundles(n, side ? 4 : 2);
  const lines: TransitLine[] = [];
  const groups: TransitGroup[] = [];
  const endW = 60;

  if (side) {
    const row = Math.min(h / n, 100);
    const top = (h - row * n) / 2;
    const labelW = clamp(w * 0.215, 128, 260);
    const digits = plateHeight("100", Math.min(row * 0.64, 60), clamp(w * 0.17, 84, 200));
    const plateW = Math.ceil(plateGeom("100", digits, true).w) + 2;
    const lw = clamp(row * 0.19, 6, 13);
    const x0 = labelW + trainHalf(lw) + 5;
    const x1 = w - plateW - endW - END_GAP - 4;
    let first = 0;
    sizes.forEach((count, gi) => {
      const rows = Array.from({ length: count }, (_, i) => top + (first + i + 0.5) * row);
      const routes = bundleRoutes(rows, x0, x1, lw, marks.slice(first, first + count));
      const band: Box = { x: x0, y: top + first * row + 2, w: x1 - x0, h: count * row - 4 };
      const trunkTop = routeAt(routes[0], 50).y;
      const scaleY = trunkTop - lw / 2 - 8;
      groups.push({ first, count, band, scaleY: scaleY - 10 >= band.y ? scaleY : null });
      routes.forEach((route, i) => {
        const y = top + (first + i) * row;
        lines.push({
          route,
          hit: { x: 0, y, w, h: row },
          label: { x: 0, y, w: labelW, h: row },
          plate: { x: w - plateW, y, w: plateW, h: row },
          end: { x: x1 + END_GAP, y: rows[i], w: endW },
          group: gi,
        });
      });
      first += count;
    });
    const nameSize = clamp(row * 0.36, 13, 24);
    const noteSize = clamp(row * 0.2, 11, 14);
    return { mode: "side", x0, x1, lw, lines, groups, bullet: clamp(row * 0.27, 9, 17), nameSize, noteSize, noteLines: clamp(Math.floor((row - 4 - nameSize * 1.1) / (noteSize * 1.35)), 0, 3), digits };
  }

  const between = 10;
  const unit = Math.min((h - between * (sizes.length - 1)) / n, 200);
  const top = (h - unit * n - between * (sizes.length - 1)) / 2;
  const labelH = unit * 0.56;
  const lw = clamp(unit * 0.09, 7, 13);
  const x0 = trainHalf(lw) + 3;
  const x1 = w - endW - END_GAP;
  const plateW = w * 0.37;
  let first = 0;
  sizes.forEach((count, gi) => {
    const y = top + first * unit + gi * between;
    // Labels sit outside the pair: the first line's above its track, the second's below.
    const band: Box = { x: x0, y: y + labelH, w: x1 - x0, h: count * (unit - labelH) };
    const edge = Math.min(17, band.h * 0.3);
    const rows = count === 2 ? [band.y + edge, band.y + band.h - edge] : [band.y + band.h * 0.6];
    const routes = bundleRoutes(rows, x0, x1, lw, marks.slice(first, first + count));
    const scaleY = routeAt(routes[0], 50).y - lw / 2 - 8;
    groups.push({ first, count, band, scaleY: scaleY - 10 >= band.y ? scaleY : null });
    routes.forEach((route, i) => {
      const labelY = i === 0 ? y : band.y + band.h;
      lines.push({
        route,
        hit: { x: 0, y: y + i * unit, w, h: unit },
        label: { x: 0, y: labelY, w: w - plateW - 10, h: labelH },
        plate: { x: w - plateW, y: labelY, w: plateW, h: labelH },
        end: { x: x1 + END_GAP, y: rows[i], w: endW },
        group: gi,
      });
    });
    first += count;
  });
  const nameSize = clamp(labelH * 0.34, 15, 26);
  const noteSize = clamp(labelH * 0.2, 11, 15);
  return { mode: "stack", x0, x1, lw, lines, groups, bullet: clamp(labelH * 0.24, 10, 18), nameSize, noteSize, noteLines: clamp(Math.floor((labelH - 4 - nameSize * 1.1) / (noteSize * 1.35)), 0, 3), digits: plateHeight("100", Math.min(labelH * 0.64, 72), plateW) };
}

export type TransitSingleRow = { route: Route; label: Box; plate: Box; end: Pt & { w: number }; box: Box };
export type TransitSingle = {
  mode: "side" | "stack";
  head: Box;
  rows: TransitSingleRow[];
  lw: number;
  nameSize: number;
  noteSize: number;
  digits: number;
};

/** One plan's strip map: a heading, then a line per window with room for its station names above and below. */
export function transitSingle(w: number, h: number, windows: number): TransitSingle {
  const n = clamp(Math.floor(windows) || 0, 1, 3);
  const side = w > h * 1.15;
  const headH = clamp(h * (side ? 0.17 : 0.09), 44, 84);
  const head: Box = { x: 0, y: 5, w, h: headH };
  const room = h - headH - 5;
  const endW = 60;
  const block = Math.min(room / n, side ? 130 : 210);
  const top = headH + 5 + (room - block * n) / 2;
  const plateW = side ? clamp(w * 0.19, 100, 220) : w * 0.4;
  const labelW = side ? clamp(w * 0.215, 128, 260) : w - plateW - 10;
  const lw = clamp(block * 0.12, 8, 15);
  const x0 = (side ? labelW + 2 : 0) + trainHalf(lw) + 3;
  const x1 = w - endW - END_GAP - (side ? plateW + 2 : 0);
  const rows = Array.from({ length: n }, (_, i): TransitSingleRow => {
    const y = top + i * block;
    const labelH = side ? block : block * 0.5;
    const band: Box = side ? { x: x0, y, w: x1 - x0, h: block } : { x: x0, y: y + labelH, w: x1 - x0, h: block - labelH };
    // Numbers go under the trunk and mark names over it, so the trunk sits in the middle of its band.
    const ty = band.y + band.h * 0.48;
    const drop = clamp(Math.min(band.h * 0.18, (x1 - x0) * 0.25 - 40), 0, 24);
    const bend = x0 + (x1 - x0) * 0.25 - 18;
    const route = makeRoute([{ x: x0, y: ty + drop }, { x: bend - drop, y: ty + drop }, { x: bend, y: ty }, { x: x1, y: ty }]);
    return {
      route,
      box: { x: 0, y, w, h: block },
      label: { x: 0, y, w: labelW, h: labelH },
      plate: { x: w - plateW, y, w: plateW, h: labelH },
      end: { x: x1 + END_GAP, y: ty, w: endW },
    };
  });
  return {
    mode: side ? "side" : "stack",
    head,
    rows,
    lw,
    nameSize: clamp(headH * 0.46, 20, 34),
    noteSize: clamp(block * 0.13, 12, 16),
    digits: plateHeight("100", side ? clamp(block * 0.5, 16, 60) : clamp(block * 0.32, 16, 68), plateW),
  };
}
