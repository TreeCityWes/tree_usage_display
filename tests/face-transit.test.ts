import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { groundInk } from "@/components/faces/meridian-tessera-shared";
import { lineInks, TransitFace, TransitSingleView } from "@/components/faces/transit";
import type { FaceProps } from "@/components/faces/types";
import { contrastRatio } from "@/lib/contrast";
import { between, inkOver, plateGeom } from "@/lib/faces/reading";
import { bundles, makeRoute, routeAt, trainHalf, transitLayout, transitSingle, type Marks, type Route } from "@/lib/faces/transit-layout";
import { faceColorways, THEME_PRESETS, type ThemeSpec } from "@/lib/theme";
import type { Box } from "@/lib/tile-layout";
import type { DeviceFeed } from "@/lib/types";
import { BAD, EDGES, expectRoleColours, inside, overlaps, ROSTER, SIZES } from "./face-orrery-transit.fixtures";

const SPEC = faceColorways("transit")[0] as ThemeSpec;
const SNAP = { snap: true, selfTest: false, startAt: null };
const TWEEN = { ...SNAP, snap: false };
const render = (feeds: readonly DeviceFeed[], [width, height]: [number, number], extra: Partial<FaceProps> = {}) =>
  renderToStaticMarkup(createElement(TransitFace, { feeds, spec: SPEC, width, height, offline: false, ambient: "static", motion: SNAP, fontEpoch: 0, ...extra }));

const STANDARD: Marks = { wa: 70, ca: 90 };
const ODD: Marks[] = [{ wa: 1, ca: 2 }, { wa: 50, ca: 80 }, { wa: 95, ca: 100 }, { wa: 70, ca: 71 }, { wa: 90, ca: 60 }, { wa: 100, ca: 100 }, STANDARD, { wa: 25, ca: 75 }];

function expectOctilinear(route: Route, tag: string) {
  for (let i = 1; i < route.pts.length; i += 1) {
    const dx = route.pts[i].x - route.pts[i - 1].x;
    const dy = Math.abs(route.pts[i].y - route.pts[i - 1].y);
    expect(dx, `${tag}: runs left to right`).toBeGreaterThan(-0.01);
    expect(dy < 0.01 || Math.abs(dx - dy) < 0.01, `${tag}: 0 or 45 degrees`).toBe(true);
  }
}
/** The ground a route covers, with its track and train. */
const swept = (route: Route, lw: number): Box => {
  const half = (lw + 6) / 2 + 2;
  const ys = route.pts.map((p) => p.y);
  const x0 = route.pts[0].x - trainHalf(lw) - 2;
  return { x: x0, y: Math.min(...ys) - half, w: route.pts[route.pts.length - 1].x + trainHalf(lw) + 2 - x0, h: Math.max(...ys) - Math.min(...ys) + 2 * half };
};

describe("transit routes", () => {
  it("measures along the track, bends included", () => {
    const route = makeRoute([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 60, y: 20 }, { x: 100, y: 20 }]);
    expect(route.pts).toHaveLength(4);
    expect(route.len).toBeCloseTo(80 + 20 * Math.SQRT2);
    expect(routeAt(route, 0)).toEqual({ x: 0, y: 0, s: 0 });
    expect(routeAt(route, 50)).toMatchObject({ x: 50, y: 10 });
    expect(routeAt(route, 50).s).toBeCloseTo(40 + 10 * Math.SQRT2);
    expect(routeAt(route, 140)).toMatchObject({ x: 100, y: 20 });
    expect(routeAt(route, Number.NEGATIVE_INFINITY).x).toBe(0);
  });

  it("splits the lines into even bundles", () => {
    expect(bundles(8, 4)).toEqual([4, 4]);
    expect(bundles(7, 4)).toEqual([4, 3]);
    expect(bundles(5, 2)).toEqual([2, 2, 1]);
    expect(bundles(0, 4)).toEqual([]);
  });

  it("is octilinear, never crosses a label or another line, and stays in the box", () => {
    for (const [w, h] of SIZES) {
      for (let n = 1; n <= 8; n += 1) {
        for (const marks of [Array<Marks>(n).fill(STANDARD), ODD.slice(0, n)]) {
          const tag = `${n} lines ${w}x${h}`;
          const L = transitLayout(w, h, marks);
          expect(L.lines).toHaveLength(n);
          const plate = plateGeom("100", L.digits, true);
          L.lines.forEach((line, i) => {
            expectOctilinear(line.route, tag);
            const ground = swept(line.route, L.lw);
            expect(inside(ground, w, h), `${tag} line ${i} in the box`).toBe(true);
            for (const other of L.lines) {
              expect(overlaps(ground, other.label), `${tag} line ${i} clear of names`).toBe(false);
              expect(overlaps(ground, other.plate), `${tag} line ${i} clear of percents`).toBe(false);
              expect(ground.x + ground.w, `${tag} clear of terminus labels`).toBeLessThanOrEqual(other.end.x + 0.01);
              expect(other.end.x + other.end.w).toBeLessThanOrEqual(L.mode === "side" ? other.plate.x + 0.01 : w + 0.01);
            }
            expect(plate.w, tag).toBeLessThanOrEqual(line.plate.w + 0.01);
            expect(plate.h + 2 * plate.padY, tag).toBeLessThanOrEqual(line.plate.h + 0.01);
            for (let j = i + 1; j < n; j += 1) expect(overlaps(line.hit, L.lines[j].hit), tag).toBe(false);
            const next = L.lines[i + 1];
            if (next) for (let p = 0; p <= 100; p += 2) expect(routeAt(next.route, p).y - routeAt(line.route, p).y, `${tag} at ${p}%`).toBeGreaterThan(L.lw * 1.4);
          });
          expect(L.digits, tag).toBeGreaterThanOrEqual(20);
        }
      }
    }
  });

  it("actually bends: standard marks give every bundle a trunk", () => {
    const L = transitLayout(820, 311, Array<Marks>(8).fill(STANDARD));
    const spread = (p: number) => routeAt(L.lines[3].route, p).y - routeAt(L.lines[0].route, p).y;
    expect(spread(50)).toBeLessThan(spread(0) * 0.6);
    expect(spread(100)).toBeCloseTo(spread(0));
  });

  it("lays out one plan's strip map without overlap", () => {
    for (const [w, h] of SIZES) {
      for (let n = 1; n <= 3; n += 1) {
        const L = transitSingle(w, h, n);
        L.rows.forEach((row, i) => {
          expectOctilinear(row.route, `${w}x${h}`);
          const ground = swept(row.route, L.lw);
          expect(inside(ground, w, h)).toBe(true);
          for (const b of [L.head, row.label, row.plate]) expect(overlaps(ground, b), `${w}x${h} n${n}`).toBe(false);
          expect(ground.x + ground.w).toBeLessThanOrEqual(row.end.x + 0.01);
          if (i) expect(overlaps(row.box, L.rows[i - 1].box)).toBe(false);
        });
      }
    }
  });
});

describe("TransitFace", () => {
  it("renders 0-8 feeds and every edge state at every size, one button per plan", () => {
    for (const size of SIZES) {
      for (const list of [ROSTER, EDGES]) {
        for (let n = 0; n <= 8; n += 1) {
          const html = render(list.slice(0, n), size);
          expect(html, `${n} at ${size}`).not.toMatch(BAD);
          expect(html.match(/<button/g) ?? []).toHaveLength(n === 1 ? 0 : n);
        }
      }
    }
  });

  it("runs trains only for live readings", () => {
    const trains = (feeds: DeviceFeed[]) => (render(feeds, SIZES[0]).match(/offset-path/g) ?? []).length;
    expect(trains(ROSTER)).toBe(8);
    // Waiting and all-idle plans have none.
    expect(trains(EDGES)).toBe(6);
  });

  it("labels the terminus with the reset, or the balance", () => {
    const html = render(ROSTER, SIZES[0]);
    expect(html).toContain("2h 14m");
    expect(html).toContain(">Left<");
    expect(html).toContain("$24.10");
  });

  it("shades zones only when a bundle agrees on its marks", () => {
    const zone = `fill="${between(SPEC.line, SPEC.panel)}"`;
    expect(render(ROSTER.slice(0, 3), SIZES[0])).toContain(zone);
    expect(render([ROSTER[0], EDGES[5]], SIZES[0])).not.toContain(zone);
  });

  it("drops level and line colours when offline", () => {
    const html = render(ROSTER, SIZES[0], { offline: true, ambient: "off" });
    for (const role of ["glow", "accent", "warn", "crit"] as const) expect(html, role).not.toContain(SPEC[role]);
  });

  it("uses role colours in every palette, lines at 3:1 or better", () => {
    for (const spec of [...THEME_PRESETS, ...faceColorways("transit"), ...faceColorways("orrery")] as ThemeSpec[]) {
      const inks = lineInks(spec);
      for (const ink of inks) expect(contrastRatio(ink, spec.bg)).toBeGreaterThanOrEqual(3);
      const derived = [...inks, ...inks.map((c) => inkOver(spec, c)), groundInk(spec), groundInk(spec, spec.accent), groundInk(spec, spec.warn), between(spec.line, spec.panel)];
      for (const list of [ROSTER, EDGES, ROSTER.slice(5, 6)]) expectRoleColours(render(list, SIZES[0], { spec, ambient: "live", motion: TWEEN }), spec, derived);
    }
  });

  it("tells its own colorways' four line inks apart", () => {
    for (const spec of faceColorways("transit")) expect(new Set(lineInks(spec)).size).toBe(4);
  });

  it("moves only by CSS, and not at all when values snap", () => {
    expect(render(ROSTER, SIZES[0], { ambient: "live" })).not.toMatch(/animation|@keyframes|\d+ms/);
    expect(render(ROSTER, SIZES[0], { ambient: "live", motion: TWEEN })).toContain("offset-distance 700ms");
  });
});

describe("TransitSingleView", () => {
  it("names stations, windows and pace, and offers a way back", () => {
    for (const [width, height] of SIZES) {
      const html = renderToStaticMarkup(createElement(TransitSingleView, { feed: ROSTER[5], index: 5, spec: SPEC, width, height, offline: false, ambient: "static", snap: true, onClose: () => undefined }));
      expect(html).not.toMatch(BAD);
      for (const text of ["Month", "5 hours", "70%", "90%", "Critical", "~20% over pace", "4h 10m", "All plans"]) expect(html, `${text} at ${width}x${height}`).toContain(text);
    }
  });
});
