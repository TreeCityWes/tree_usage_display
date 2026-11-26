import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MeridianFace, MeridianSingleView } from "@/components/faces/meridian";
import { groundInk, plateInk, tweenOf } from "@/components/faces/meridian-tessera-shared";
import type { FaceProps } from "@/components/faces/types";
import { dimText } from "@/components/phone-tile";
import {
  faceGrid,
  fitEst,
  gridShape,
  meridianCell,
  meridianSingle,
  noteItem,
  numText,
  orderedWindows,
  paceText,
  windowElapsed,
  windowMinutes,
} from "@/lib/faces/meridian-layout";
import { faceColorways, THEME_PRESETS, type ThemeSpec } from "@/lib/theme";
import type { Box } from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

const win = (k: string, p: number, lv: AlertLevel = "ok", r?: number, d?: string): DeviceWindow => ({ k, u: p, l: 100, p, lv, ...(r === undefined ? {} : { r }), ...(d ? { d } : {}) });
const idleWin = (k: string): DeviceWindow => ({ k, u: 0, l: 100, p: 0, lv: "ok", i: 1 });
function feed(id: string, w: DeviceWindow[], extra: Partial<DeviceFeed> = {}): DeviceFeed {
  const live = w.filter((x) => x.i !== 1);
  const worst = live.reduce<DeviceWindow | undefined>((a, b) => (!a || b.p > a.p ? b : a), undefined);
  return { id, n: id.toUpperCase(), u: "pct", p: worst?.p ?? 0, lv: worst?.lv ?? "ok", g: 0, wa: 70, ca: 90, w, ...extra };
}

const ROSTER: DeviceFeed[] = [
  feed("claude", [win("5H", 62, "ok", 134), win("W", 41, "ok", 4000)]),
  feed("codex", [win("5H", 78, "warn", 80), win("W", 55, "ok", 7000)], { eta: "FULL ~3:40PM" }),
  feed("antigravity", [win("5H", 23, "ok", 200), win("W", 64, "ok", 3000)]),
  feed("grok-sub", [win("W", 94, "crit", 1500)], { eta: "FULL ~9:10AM" }),
  feed("cursor", [win("M", 37, "ok", 20000)]),
  feed("openai", [win("BAL", 48, "ok", undefined, "$24.10")], { u: "usd", pd: "$24.10" }),
  feed("opencode", [win("5H", 12, "ok", 250), win("W", 33, "ok", 5000), win("M", 51, "ok", 30000)]),
  feed("kimi", [win("W", 20, "ok", 3000)]),
];
const WAITING = feed("zai", []);
const STALE = feed("stale", [win("5H", 66, "ok", 100), win("W", 30, "ok", 900)], { st: 1 });
const GHOST = feed("ghost", [win("W", 81, "warn", 900)], { g: 1 });
const IDLE = feed("idle", [idleWin("5H"), win("W", 44, "ok", 2000)]);
const ALL_IDLE = feed("allidle", [idleWin("5H")]);
const OVER = feed("over", [win("5H", 140, "crit", 30), win("W", 1250, "crit", 400)], { eta: "FULL NOW" });

const SIZES: [number, number][] = [
  [827, 311],
  [369, 769],
  [320, 200],
];
const SNAP = { snap: true, selfTest: false, startAt: null };
const TWEEN = { snap: false, selfTest: false, startAt: null };
const PHOSPHOR = THEME_PRESETS[0] as ThemeSpec;

function render(feeds: DeviceFeed[], width: number, height: number, extra: Partial<FaceProps> = {}): string {
  return renderToStaticMarkup(createElement(MeridianFace, { feeds, spec: PHOSPHOR, width, height, offline: false, ambient: "static", motion: SNAP, fontEpoch: 0, ...extra }));
}
function single(f: DeviceFeed, width: number, height: number, extra: Partial<{ spec: ThemeSpec; offline: boolean; ambient: FaceProps["ambient"]; snap: boolean }> = {}): string {
  return renderToStaticMarkup(createElement(MeridianSingleView, { feed: f, spec: PHOSPHOR, width, height, offline: false, ambient: "static", snap: true, ...extra }));
}

const BAD = /NaN|undefined|Infinity/;
const ROLES = ["bg", "panel", "line", "dim", "text", "glow", "accent", "warn", "crit"] as const;

/** Every hex in the markup is a role of `spec`, or one of the readable inks derived from a role. */
function expectRoleColours(html: string, spec: ThemeSpec) {
  const allowed = new Set<string>(ROLES.map((r) => spec[r].toLowerCase()));
  for (const c of [spec.dim, spec.accent, spec.warn]) {
    allowed.add(groundInk(spec, c).toLowerCase());
    allowed.add(plateInk(spec, c).toLowerCase());
  }
  allowed.add(dimText(spec).toLowerCase());
  const found = html.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
  expect(found.length).toBeGreaterThan(0);
  for (const c of found) expect(allowed.has(c.toLowerCase()), `${c} in ${spec.key}`).toBe(true);
  expect(html).not.toMatch(/rgba?\(|hsla?\(/);
}

const overlap = (a: Box, b: Box) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;
const inside = (b: Box, w: number, h: number) => b.x >= -0.01 && b.y >= -0.01 && b.x + b.w <= w + 0.01 && b.y + b.h <= h + 0.01;

describe("faceGrid", () => {
  it("follows the brief's grid shapes", () => {
    expect(gridShape(6, true)).toEqual({ cols: 3, rows: 2 });
    expect(gridShape(6, false)).toEqual({ cols: 2, rows: 3 });
    expect(gridShape(5, true)).toEqual({ cols: 3, rows: 2 });
    expect(gridShape(8, true)).toEqual({ cols: 4, rows: 2 });
    expect(gridShape(7, false)).toEqual({ cols: 2, rows: 4 });
    expect(gridShape(1, true)).toEqual({ cols: 1, rows: 1 });
    expect(gridShape(2, true)).toEqual({ cols: 2, rows: 1 });
    expect(gridShape(2, false)).toEqual({ cols: 1, rows: 2 });
  });

  it("gives every feed a cell that stays in the box and overlaps no other", () => {
    for (const [w, h] of [...SIZES, [1400, 900], [900, 1400]] as [number, number][]) {
      for (const gap of [0, 6]) {
        for (let n = 0; n <= 8; n += 1) {
          const { cells } = faceGrid(n, w, h, gap);
          expect(cells).toHaveLength(n);
          cells.forEach((c, i) => {
            expect(inside(c, w, h), `${n} feeds ${w}x${h}`).toBe(true);
            expect(c.w).toBeGreaterThanOrEqual(44);
            expect(c.h).toBeGreaterThanOrEqual(44);
            for (let j = i + 1; j < n; j += 1) expect(overlap(c, cells[j])).toBe(false);
          });
        }
      }
    }
  });

  it("handles a zero box and too many feeds", () => {
    expect(faceGrid(3, 0, 0).cells).toEqual([]);
    expect(faceGrid(12, 800, 300).cells).toHaveLength(8);
  });
});

describe("meridian layout helpers", () => {
  it("keeps the ring, name and rows of a cell inside it", () => {
    for (const [w, h] of [...SIZES, [1400, 900]] as [number, number][]) {
      for (let n = 1; n <= 8; n += 1) {
        const c = faceGrid(n, w, h).cells[0];
        for (let wins = 0; wins <= 3; wins += 1) {
          const L = meridianCell(c.w, c.h, wins);
          const reach = L.ring.r + L.ring.out;
          const tag = `${n} feeds ${w}x${h} ${wins} windows`;
          expect(L.ring.r, tag).toBeGreaterThan(8);
          expect(L.ring.cx - reach, tag).toBeGreaterThanOrEqual(-0.01);
          expect(L.ring.cx + reach, tag).toBeLessThanOrEqual(c.w + 0.01);
          expect(L.ring.cy - reach, tag).toBeGreaterThanOrEqual(-0.01);
          expect(L.ring.cy + reach, tag).toBeLessThanOrEqual(c.h + 0.01);
          expect(L.name.y - L.name.size * 0.84, tag).toBeGreaterThanOrEqual(-0.01);
          expect(L.name.x + L.name.w, tag).toBeLessThanOrEqual(c.w + 0.01);
          expect(L.name.size).toBeGreaterThanOrEqual(11);
          expect(L.rows.size).toBeGreaterThanOrEqual(11);
          expect(L.rows.count).toBeLessThanOrEqual(wins);
          if (L.rows.count > 0) expect(L.rows.y + (L.rows.count - 1) * L.rows.pitch, tag).toBeLessThanOrEqual(c.h + 0.01);
          if (L.mode === "side") expect(L.name.x, tag).toBeGreaterThanOrEqual(L.ring.cx + reach);
          else if (L.rows.count > 0) expect(L.rows.y - L.rows.size, tag).toBeGreaterThanOrEqual(L.ring.cy + reach - 0.01);
        }
      }
    }
  });

  it("lays the single view out without overlap, inside the box", () => {
    for (const [w, h] of [...SIZES, [1400, 900], [200, 320]] as [number, number][]) {
      for (let n = 0; n <= 3; n += 1) {
        const L = meridianSingle(w, h, n);
        const reach = L.ring.r + L.ring.out;
        const ring: Box = { x: L.ring.cx - reach, y: L.ring.cy - reach, w: 2 * reach, h: 2 * reach };
        expect(L.blocks).toHaveLength(n);
        expect(inside(ring, w, h), `ring ${w}x${h}`).toBe(true);
        expect(inside(L.head, w, h)).toBe(true);
        const boxes = [ring, L.head, ...L.blocks];
        boxes.forEach((b, i) => {
          expect(inside(b, w, h), `${w}x${h} n${n} box ${i}`).toBe(true);
          for (let j = i + 1; j < boxes.length; j += 1) expect(overlap(b, boxes[j]), `${w}x${h} n${n} ${i}/${j}`).toBe(false);
        });
      }
    }
  });

  it("orders windows worst first with idle ones last", () => {
    expect(orderedWindows(ROSTER[2]).map((w) => w.k)).toEqual(["W", "5H"]);
    expect(orderedWindows(IDLE).map((w) => w.k)).toEqual(["W", "5H"]);
    expect(orderedWindows(WAITING)).toEqual([]);
    expect(orderedWindows(ALL_IDLE)).toHaveLength(1);
  });

  it("derives the pace marker only where the window length is known", () => {
    expect(windowMinutes("5H")).toBe(300);
    expect(windowMinutes("H")).toBe(60);
    expect(windowMinutes("W")).toBe(10080);
    expect(windowMinutes("M")).toBeNull();
    expect(windowMinutes("BAL")).toBeNull();
    expect(windowElapsed(win("5H", 50, "ok", 150))).toBeCloseTo(0.5);
    expect(windowElapsed(win("5H", 50))).toBeNull();
    expect(windowElapsed(win("5H", 50, "ok", 9999))).toBeNull();
    expect(windowElapsed(win("M", 50, "ok", 150))).toBeNull();
    expect(paceText(win("5H", 62, "ok", 150))).toBe("+12");
    expect(paceText(win("5H", 40, "ok", 150))).toBe("-10");
    expect(paceText(win("5H", 50, "ok", 150))).toBe("0");
    expect(paceText(win("M", 50, "ok", 150))).toBeNull();
  });

  it("prints numbers, notes and fitted text", () => {
    expect(numText(62.4)).toBe("62");
    expect(numText(140)).toBe("140");
    expect(numText(1250)).toBe("999+");
    expect(numText(Number.NaN)).toBe("0");
    expect(noteItem(WAITING, true)?.text).toBe("WAITING");
    expect(noteItem(ROSTER[1], true)).toEqual({ text: "FULL ~3:40PM", tone: "warn" });
    expect(noteItem(ROSTER[0], true)?.text).toMatch(/^RESET /);
    expect(noteItem(ROSTER[0], false)).toBeNull();
    expect(noteItem(ROSTER[5], false)?.text).toBe("$24.10 LEFT");
    expect(fitEst("CLAUDE", 500, 12)).toBe("CLAUDE");
    expect(fitEst("ANTIGRAVITY THIRD PARTY", 60, 12)).toMatch(/…$/);
    expect(fitEst("CLAUDE", 2, 12)).toBe("");
  });
});

describe("MeridianFace multi view", () => {
  it("renders 0, 1, 2, 6, 7 and 8 feeds at every size, one button per feed", () => {
    for (const [w, h] of SIZES) {
      for (const n of [0, 1, 2, 6, 7, 8]) {
        const html = render(ROSTER.slice(0, n), w, h);
        expect(html, `${n} feeds ${w}x${h}`).not.toMatch(BAD);
        expect(html.match(/<button/g) ?? []).toHaveLength(n);
        expect(html.match(/type="button"/g) ?? []).toHaveLength(n);
        expect(html.match(/aria-hidden="true"/g)?.length ?? 0).toBeGreaterThanOrEqual(n);
      }
    }
  });

  it("holds up at the large end of the range", () => {
    expect(render(ROSTER, 1400, 900)).not.toMatch(BAD);
    expect(render(ROSTER, 900, 1400)).not.toMatch(BAD);
  });

  it("labels each cell with the tile description", () => {
    const html = render(ROSTER.slice(0, 2), 827, 311);
    expect(html).toContain('aria-label="CLAUDE');
    expect(html).toContain('aria-label="CODEX');
  });

  it("draws waiting, stale, ghost, idle and over-100% feeds", () => {
    for (const [w, h] of SIZES) {
      const html = render([WAITING, STALE, GHOST, IDLE, ALL_IDLE, OVER], w, h);
      expect(html).not.toMatch(BAD);
      expect(html.match(/<button/g)).toHaveLength(6);
    }
    const waiting = render([WAITING], 827, 311);
    expect(waiting).toContain("WAITING");
    expect(waiting).toContain('stroke-dasharray="7 8"');
    expect(waiting).not.toContain(PHOSPHOR.glow);
    expect(render([STALE], 827, 311)).toContain("STALE");
    expect(render([GHOST], 827, 311)).toContain("TRACKED");
    expect(render([IDLE], 827, 311)).toContain(">idle<");
    const over = render([OVER], 827, 311);
    expect(over).toContain("140%");
    // The gauge clamps: a full ring, never a negative dash offset.
    expect(over).not.toMatch(/stroke-dashoffset="-/);
    expect(over).toContain('stroke-dashoffset="0"');
  });

  it("keeps alert colour off muted feeds and off everything when offline", () => {
    const live = render(ROSTER.slice(0, 6), 827, 311);
    expect(live).toContain(PHOSPHOR.warn);
    expect(live).toContain(PHOSPHOR.crit);
    const offline = render(ROSTER.slice(0, 6), 827, 311, { offline: true });
    expect(offline).not.toMatch(BAD);
    for (const role of ["warn", "crit", "glow", "accent"] as const) expect(offline, role).not.toContain(PHOSPHOR[role]);
    const ghost = render([GHOST], 827, 311);
    expect(ghost).not.toContain(PHOSPHOR.warn);
    expect(ghost).not.toContain(PHOSPHOR.glow);
  });

  it("uses only spec roles on the classic presets and its own colorways", () => {
    const specs = [...THEME_PRESETS, ...faceColorways("meridian"), ...faceColorways("tessera")] as ThemeSpec[];
    expect(faceColorways("meridian").length).toBeGreaterThan(0);
    for (const spec of specs) {
      for (const [w, h] of SIZES) {
        expectRoleColours(render([...ROSTER.slice(0, 5), OVER], w, h, { spec, ambient: "live", motion: TWEEN }), spec);
        expectRoleColours(render([WAITING, STALE, GHOST, IDLE], w, h, { spec }), spec);
        expectRoleColours(render(ROSTER.slice(0, 6), w, h, { spec, offline: true }), spec);
      }
    }
  });

  it("has no transition or animation when values snap, and tweens otherwise", () => {
    const snap = render([...ROSTER.slice(0, 5), OVER], 827, 311, { ambient: "live", motion: SNAP });
    expect(snap).not.toMatch(/animation|@keyframes|\d+ms/);
    const tween = render([...ROSTER.slice(0, 5), OVER], 827, 311, { ambient: "live", motion: TWEEN });
    expect(tween).toContain("stroke-dashoffset 700ms");
    expect(tween).toContain("var(--face-tween-delay, 0ms)");
    expect(tween).toContain("@keyframes meridian-breathe");
    expect(tween).toMatch(/animation:meridian-breathe/);
    expect(tweenOf(true, "transform")).toBe("none");
  });

  it("breathes on crit only when the ambient light is live", () => {
    const still = render([OVER], 827, 311, { ambient: "static", motion: TWEEN });
    expect(still).not.toMatch(/animation|@keyframes/);
    expect(still).toContain('opacity="0.22"');
    const off = render([OVER], 827, 311, { ambient: "off", motion: TWEEN });
    expect(off).not.toMatch(/animation|@keyframes/);
    expect(off).not.toContain('opacity="0.22"');
  });
});

describe("MeridianSingleView", () => {
  it("shows every window with its percent, reset, dollars and the ETA", () => {
    const three = feed("opencode", [win("5H", 12, "ok", 250), win("W", 33, "ok", 5000, "$3.20"), win("M", 51, "ok", 30000)], { eta: "FULL ~3:40PM" });
    for (const [w, h] of [...SIZES, [1400, 900]] as [number, number][]) {
      const html = single(three, w, h);
      expect(html, `${w}x${h}`).not.toMatch(BAD);
      for (const text of ["12%", "33%", "51%", "FULL ~3:40PM", "4H 10M", "$3.20"]) expect(html, `${text} at ${w}x${h}`).toContain(text);
      expect(html.match(/<button/g)).toHaveLength(1);
      expect(html).toContain("Tap to go back");
    }
  });

  it("draws every state without bad numbers, in role colours", () => {
    const specs = [PHOSPHOR, ...faceColorways("meridian")] as ThemeSpec[];
    for (const spec of specs) {
      for (const f of [...ROSTER, WAITING, STALE, GHOST, IDLE, ALL_IDLE, OVER]) {
        for (const [w, h] of SIZES) {
          for (const offline of [false, true]) {
            const html = single(f, w, h, { spec, offline, ambient: "live", snap: false });
            expect(html, `${f.id} ${w}x${h}`).not.toMatch(BAD);
            expectRoleColours(html, spec);
          }
        }
      }
    }
    expect(single(OVER, 827, 311)).toContain("140%");
    expect(single(IDLE, 827, 311)).toContain(">idle<");
    expect(single(WAITING, 827, 311)).toContain("WAITING");
    expect(single(OVER, 827, 311, { offline: true })).not.toContain(PHOSPHOR.crit);
    expect(single(OVER, 827, 311)).not.toMatch(/animation|\d+ms/);
  });
});
