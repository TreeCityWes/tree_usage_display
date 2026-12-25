import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { groundInk } from "@/components/faces/meridian-tessera-shared";
import { OrreryFace, OrrerySingleView } from "@/components/faces/orrery";
import type { FaceProps } from "@/components/faces/types";
import { contrastRatio } from "@/lib/contrast";
import { orreryLayout, orrerySingle, ringAt } from "@/lib/faces/orrery-layout";
import { inkOver, plateGeom } from "@/lib/faces/reading";
import { faceColorways, THEME_PRESETS, type ThemeSpec } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";
import { BAD, EDGES, expectRoleColours, feed, inside, overlaps, ROSTER, SIZES, win } from "./face-orrery-transit.fixtures";

const SPEC = faceColorways("orrery")[0] as ThemeSpec;
const SNAP = { snap: true, selfTest: false, startAt: null };
const TWEEN = { ...SNAP, snap: false };
const render = (feeds: readonly DeviceFeed[], [width, height]: [number, number], extra: Partial<FaceProps> = {}) =>
  renderToStaticMarkup(createElement(OrreryFace, { feeds, spec: SPEC, width, height, offline: false, ambient: "static", motion: SNAP, fontEpoch: 0, ...extra }));
const single = (f: DeviceFeed, [width, height]: [number, number], onClose?: () => void) =>
  renderToStaticMarkup(createElement(OrrerySingleView, { feed: f, index: 0, spec: SPEC, width, height, offline: false, ambient: "static", snap: true, onClose }));
const derived = (spec: ThemeSpec) => [groundInk(spec), groundInk(spec, spec.accent), groundInk(spec, spec.warn), inkOver(spec, spec.crit)];

describe("orrery layout", () => {
  it("keeps the dial, its rings and the key apart and in the box", () => {
    for (const [w, h] of SIZES) {
      for (let n = 1; n <= 8; n += 1) {
        const tag = `${n} feeds ${w}x${h}`;
        const { dial, key } = orreryLayout(w, h, n);
        const box = { x: dial.cx - dial.R, y: dial.cy - dial.R, w: 2 * dial.R, h: 2 * dial.R };
        expect(inside(box, w, h), tag).toBe(true);
        expect(dial.rings).toHaveLength(n);
        // Planets stay inside the bezel, and neighbours meet but do not cover each other's rings.
        expect(dial.rings[0] + dial.planet, tag).toBeLessThanOrEqual(dial.R - dial.band);
        expect(dial.planet, tag).toBeLessThan(dial.pitch);
        expect(dial.rings[n - 1] - dial.planet, tag).toBeGreaterThan(dial.R * 0.15);
        expect(key.cells).toHaveLength(n);
        key.cells.forEach((c, i) => {
          expect(inside(c, w, h), tag).toBe(true);
          expect(overlaps(c, box), tag).toBe(false);
          // Eight rows on a small phone are 35 px, but full width; everything else has 40.
          expect(c.h, `${tag}: room to tap`).toBeGreaterThanOrEqual(n >= 7 ? 35 : 40);
          for (let j = i + 1; j < n; j += 1) expect(overlaps(c, key.cells[j]), tag).toBe(false);
        });
        const plate = plateGeom("100", key.digits, true);
        expect(plate.w, tag).toBeLessThanOrEqual(key.cells[0].w);
        expect(plate.h + 2 * plate.padY, tag).toBeLessThanOrEqual(key.cells[0].h);
        expect(key.digits, tag).toBeGreaterThanOrEqual(20);
        expect(Math.min(key.nameSize, key.noteSize)).toBeGreaterThanOrEqual(11);
      }
    }
  });

  it("lays out one plan without overlap", () => {
    for (const [w, h] of SIZES) {
      for (let n = 0; n <= 3; n += 1) {
        const { dial, head, blocks } = orrerySingle(w, h, n);
        const boxes = [{ x: dial.cx - dial.R, y: dial.cy - dial.R, w: 2 * dial.R, h: 2 * dial.R }, head, ...blocks];
        expect(blocks).toHaveLength(n);
        boxes.forEach((b, i) => {
          expect(inside(b, w, h), `${w}x${h} n${n} box ${i}`).toBe(true);
          for (let j = i + 1; j < boxes.length; j += 1) expect(overlaps(b, boxes[j]), `${w}x${h} n${n} ${i}/${j}`).toBe(false);
        });
      }
    }
  });

  it("finds the ring under a tap", () => {
    const { dial } = orreryLayout(820, 311, 5);
    dial.rings.forEach((r, i) => expect(ringAt(dial, dial.cx + r, dial.cy)).toBe(i));
    expect(ringAt(dial, dial.cx, dial.cy)).toBe(-1);
    expect(ringAt(dial, dial.cx + dial.R + 5, dial.cy)).toBe(-1);
  });
});

describe("OrreryFace", () => {
  it("renders 0-8 feeds and every edge state at every size, one button per plan", () => {
    for (const size of SIZES) {
      for (const list of [ROSTER, EDGES]) {
        for (let n = 0; n <= 8; n += 1) {
          const html = render(list.slice(0, n), size);
          expect(html, `${n} at ${size}`).not.toMatch(BAD);
          // One plan has nothing to go back to: its detail is the view.
          expect(html.match(/<button/g) ?? []).toHaveLength(n === 1 ? 0 : n);
        }
      }
    }
  });

  it("swells the ink past the planet, dots the gap up to it, and draws no planet without a clock", () => {
    const over = render([feed("a", [win("5H", 80, "ok", 150)])], SIZES[0]);
    expect(over).toContain("stroke-dasharray:30 200");
    expect(over).not.toContain('stroke-dasharray="0.1 5"');
    const under = render([feed("a", [win("5H", 20, "ok", 150)])], SIZES[0]);
    expect(under).toContain("stroke-dasharray:0 200");
    expect(under).toContain('stroke-dasharray="0.1 5"');
    const balance = render([feed("a", [win("BAL", 48, "ok", undefined, "$24.10")])], SIZES[0]);
    expect(balance).not.toContain("translate(0px,");
    expect(balance).toContain("$24.10 left");
  });

  it("inks nothing for a plan with no reading, and nothing in level colours when offline", () => {
    const waiting = render([EDGES[0], EDGES[4]], SIZES[0]);
    expect(waiting).toContain("No reading yet");
    expect(waiting).not.toContain(`stroke="${SPEC.glow}"`);
    const offline = render(ROSTER, SIZES[0], { offline: true, ambient: "off" });
    for (const role of ["glow", "warn", "crit"] as const) expect(offline, role).not.toContain(SPEC[role]);
    expect(offline).toContain("Cached reading, link lost");
  });

  it("puts warn and crit on plates, not only in colour", () => {
    expect(render(ROSTER.slice(1, 3), SIZES[0])).toMatch(new RegExp(`<rect[^>]*fill="none" stroke="${SPEC.warn}"`));
    expect(render(ROSTER.slice(1, 3), SIZES[0])).toMatch(new RegExp(`<rect[^>]*fill="${SPEC.crit}"`));
  });

  it("speaks the pace", () => {
    expect(render(ROSTER.slice(0, 2), SIZES[0])).toMatch(/aria-label="CLAUDE[^"]*7% over pace"/);
  });

  it("uses role colours in every palette, with readable small print", () => {
    for (const spec of [...THEME_PRESETS, ...faceColorways("orrery"), ...faceColorways("transit")] as ThemeSpec[]) {
      expect(contrastRatio(groundInk(spec), spec.bg)).toBeGreaterThanOrEqual(4.5);
      for (const list of [ROSTER, EDGES, ROSTER.slice(5, 6)]) expectRoleColours(render(list, SIZES[0], { spec, ambient: "live", motion: TWEEN }), spec, derived(spec));
    }
  });

  it("moves only by CSS, and not at all when values snap", () => {
    expect(render(ROSTER, SIZES[0], { ambient: "live" })).not.toMatch(/animation|@keyframes|\d+ms/);
    const live = render(ROSTER, SIZES[0], { ambient: "live", motion: TWEEN });
    expect(live).toContain("transform 700ms");
    expect(live).toContain("@keyframes orrery-breathe");
  });
});

describe("OrrerySingleView", () => {
  it("names every window with its percent, reset and pace, and offers a way back", () => {
    for (const size of SIZES) {
      const html = single(ROSTER[5], size, () => undefined);
      expect(html).not.toMatch(BAD);
      for (const text of ["Month", "Week", "5 hours", "4h 10m", "~20% over pace", "All plans", "Tap to go back"]) expect(html, `${text} at ${size}`).toContain(text);
    }
    expect(single(ROSTER[5], SIZES[0])).not.toContain("<button");
  });
});
