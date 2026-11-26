import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { groundInk, plateInk } from "@/components/faces/meridian-tessera-shared";
import { TesseraFace, TesseraSingleView } from "@/components/faces/tessera";
import type { FaceProps } from "@/components/faces/types";
import { dimText } from "@/components/phone-tile";
import { faceGrid } from "@/lib/faces/meridian-layout";
import { gaugeFor, TESSERA_GAUGES, tesseraSingle, tesseraTile } from "@/lib/faces/tessera-layout";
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

// One feed per gauge among the first six: ring, bar, thermo, dial, arc, number.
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
const STALE = feed("claude", [win("5H", 66, "ok", 100), win("W", 30, "ok", 900)], { st: 1 });
const GHOST = feed("codex", [win("W", 81, "warn", 900)], { g: 1 });
const IDLE = feed("claude-fable", [idleWin("5H"), win("W", 44, "ok", 2000)]);
const ALL_IDLE = feed("grok-sub", [idleWin("5H")]);
const OVER = feed("antigravity-3p", [win("5H", 140, "crit", 30), win("W", 1250, "crit", 400)], { eta: "FULL NOW" });
/** The over-100% feed under every gauge (unknown ids take a gauge by index). */
const overAs = (i: number) => feed(`over-${i}`, OVER.w, { eta: "FULL NOW" });

const SIZES: [number, number][] = [
  [827, 311],
  [369, 769],
  [320, 200],
];
const SNAP = { snap: true, selfTest: false, startAt: null };
const TWEEN = { snap: false, selfTest: false, startAt: null };
const PHOSPHOR = THEME_PRESETS[0] as ThemeSpec;

function render(feeds: DeviceFeed[], width: number, height: number, extra: Partial<FaceProps> = {}): string {
  return renderToStaticMarkup(createElement(TesseraFace, { feeds, spec: PHOSPHOR, width, height, offline: false, ambient: "static", motion: SNAP, fontEpoch: 0, ...extra }));
}
function single(f: DeviceFeed, width: number, height: number, extra: Partial<{ index: number; spec: ThemeSpec; offline: boolean; ambient: FaceProps["ambient"]; snap: boolean }> = {}): string {
  return renderToStaticMarkup(createElement(TesseraSingleView, { feed: f, index: 0, spec: PHOSPHOR, width, height, offline: false, ambient: "static", snap: true, ...extra }));
}

const BAD = /NaN|undefined|Infinity/;
const ROLES = ["bg", "panel", "line", "dim", "text", "glow", "accent", "warn", "crit"] as const;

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

/** Gauges clamp: no fill scaled past 1, no negative dash offset. */
function expectClamped(html: string) {
  expect(html).not.toMatch(/stroke-dashoffset="-/);
  for (const m of html.matchAll(/scale[XY]\(([^)]+)\)/g)) {
    expect(Number(m[1])).toBeGreaterThanOrEqual(0);
    expect(Number(m[1])).toBeLessThanOrEqual(1);
  }
}

const overlap = (a: Box, b: Box) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;
const inside = (b: Box, w: number, h: number) => b.x >= -0.01 && b.y >= -0.01 && b.x + b.w <= w + 0.01 && b.y + b.h <= h + 0.01;

describe("tessera layout helpers", () => {
  it("gives each known feed its gauge and cycles the rest", () => {
    expect(gaugeFor(ROSTER[0], 3)).toBe("ring");
    expect(gaugeFor(ROSTER[1], 0)).toBe("bar");
    expect(gaugeFor(ROSTER[2], 0)).toBe("thermo");
    expect(gaugeFor(feed("antigravity-3p", []), 0)).toBe("thermo");
    expect(gaugeFor(ROSTER[5], 0)).toBe("number");
    expect(gaugeFor(feed("mystery", [win("BAL", 10)]), 0)).toBe("number");
    expect(TESSERA_GAUGES.map((_, i) => gaugeFor(feed("mystery", [win("W", 10)]), i))).toEqual([...TESSERA_GAUGES]);
    expect(gaugeFor(feed("mystery", []), Number.NaN)).toBe("ring");
  });

  it("keeps a tile's name, gauge and rows inside it, without overlap", () => {
    for (const [w, h] of [...SIZES, [1400, 900], [900, 1400]] as [number, number][]) {
      for (let n = 1; n <= 8; n += 1) {
        const c = faceGrid(n, w, h, 6).cells[0];
        for (const gauge of TESSERA_GAUGES) {
          for (let wins = 0; wins <= 3; wins += 1) {
            const L = tesseraTile(c.w, c.h, wins, gauge);
            const tag = `${n} feeds ${w}x${h} ${gauge} ${wins}`;
            const nameBox: Box = { x: L.name.x, y: L.name.y - L.name.size * 0.84, w: L.name.w, h: L.name.size };
            expect(inside(nameBox, c.w, c.h), tag).toBe(true);
            expect(inside(L.gauge, c.w, c.h), tag).toBe(true);
            expect(inside(L.rows, c.w, c.h), tag).toBe(true);
            expect(L.gauge.h, tag).toBeGreaterThanOrEqual(30);
            expect(L.gauge.w, tag).toBeGreaterThanOrEqual(40);
            expect(overlap(nameBox, L.gauge), tag).toBe(false);
            if (L.rows.max > 0 && L.rows.h > 0) {
              expect(overlap(L.rows, L.gauge), tag).toBe(false);
              expect(overlap(L.rows, nameBox), tag).toBe(false);
              expect(L.rows.max * L.rows.pitch - 5, tag).toBeLessThanOrEqual(L.rows.h + 0.01);
            }
            expect(L.rows.size).toBeGreaterThanOrEqual(11);
            expect(L.name.size).toBeGreaterThanOrEqual(11);
            if (L.multi) expect(L.gauge.w / wins, tag).toBeGreaterThanOrEqual(20);
          }
        }
      }
    }
  });

  it("falls back from thermometer tubes to a bar when they cannot fit", () => {
    expect(tesseraTile(77, 97, 3, "thermo").kind).toBe("bar");
    expect(tesseraTile(271, 151, 2, "thermo").kind).toBe("thermo");
    expect(tesseraTile(271, 151, 2, "thermo").multi).toBe(true);
    expect(tesseraTile(271, 151, 1, "thermo").multi).toBe(false);
  });

  it("splits the single view into plates that stay in the box and never overlap", () => {
    for (const [w, h] of [...SIZES, [1400, 900], [200, 320]] as [number, number][]) {
      for (let n = 0; n <= 3; n += 1) {
        const L = tesseraSingle(w, h, n);
        expect(L.plates).toHaveLength(Math.max(1, n));
        const boxes = [L.head, ...L.plates];
        boxes.forEach((b, i) => {
          expect(inside(b, w, h), `${w}x${h} n${n} box ${i}`).toBe(true);
          expect(b.w).toBeGreaterThan(40);
          expect(b.h).toBeGreaterThan(30);
          for (let j = i + 1; j < boxes.length; j += 1) expect(overlap(b, boxes[j]), `${w}x${h} n${n} ${i}/${j}`).toBe(false);
        });
      }
    }
  });
});

describe("TesseraFace multi view", () => {
  it("renders 0, 1, 2, 6, 7 and 8 feeds at every size, one button per feed", () => {
    for (const [w, h] of SIZES) {
      for (const n of [0, 1, 2, 6, 7, 8]) {
        const html = render(ROSTER.slice(0, n), w, h);
        expect(html, `${n} feeds ${w}x${h}`).not.toMatch(BAD);
        expect(html.match(/<button/g) ?? []).toHaveLength(n);
        expect(html.match(/type="button"/g) ?? []).toHaveLength(n);
        expect(html.match(/aria-hidden="true"/g)?.length ?? 0).toBeGreaterThanOrEqual(Math.max(1, n));
        expectClamped(html);
      }
    }
    expect(render([], 827, 311)).toContain("WAITING FOR FEEDS");
  });

  it("holds up at the large end of the range", () => {
    expect(render(ROSTER, 1400, 900)).not.toMatch(BAD);
    expect(render(ROSTER, 900, 1400)).not.toMatch(BAD);
  });

  it("labels each tile with the tile description", () => {
    const html = render(ROSTER.slice(0, 2), 827, 311);
    expect(html).toContain('aria-label="CLAUDE');
    expect(html).toContain('aria-label="CODEX');
  });

  it("draws waiting, stale, ghost, idle and over-100% feeds", () => {
    for (const [w, h] of SIZES) {
      const html = render([WAITING, STALE, GHOST, IDLE, ALL_IDLE, OVER], w, h);
      expect(html).not.toMatch(BAD);
      expect(html.match(/<button/g)).toHaveLength(6);
      expectClamped(html);
      const overs = render(TESSERA_GAUGES.map((_, i) => overAs(i)), w, h);
      expect(overs).not.toMatch(BAD);
      expectClamped(overs);
    }
    const waiting = render([WAITING], 827, 311);
    expect(waiting).toContain("WAITING");
    expect(waiting).not.toContain(PHOSPHOR.glow);
    expect(render([STALE], 827, 311)).toContain("STALE");
    expect(render([GHOST], 827, 311)).toContain("TRACKED");
    expect(render([IDLE], 827, 311)).toContain(">idle<");
    expect(render([ALL_IDLE], 827, 311)).toContain(">idle<");
    // Tubes print the real number over a full tube.
    expect(render([OVER], 827, 311)).toContain("140%");
  });

  it("puts the ETA, reset and dollars in the small print", () => {
    const html = render(ROSTER.slice(0, 6), 827, 311);
    for (const text of ["FULL ~3:40PM", "FULL ~9:10AM", "RESETS 2H 14M", "$24.10 LEFT", "41%"]) expect(html, text).toContain(text);
  });

  it("keeps alert colour off muted feeds and off everything when offline", () => {
    const live = render(ROSTER.slice(0, 6), 827, 311);
    expect(live).toContain(PHOSPHOR.warn);
    expect(live).toContain(PHOSPHOR.crit);
    const offline = render(ROSTER.slice(0, 6), 827, 311, { offline: true });
    expect(offline).not.toMatch(BAD);
    for (const role of ["warn", "crit", "glow", "accent"] as const) expect(offline, role).not.toContain(PHOSPHOR[role]);
    expect(render([GHOST], 827, 311)).not.toContain(PHOSPHOR.glow);
  });

  it("uses only spec roles on the classic presets and its own colorways", () => {
    const specs = [...THEME_PRESETS, ...faceColorways("tessera"), ...faceColorways("meridian")] as ThemeSpec[];
    expect(faceColorways("tessera").length).toBeGreaterThan(0);
    for (const spec of specs) {
      for (const [w, h] of SIZES) {
        expectRoleColours(render([...ROSTER.slice(0, 5), OVER], w, h, { spec, ambient: "live", motion: TWEEN }), spec);
        expectRoleColours(render([WAITING, STALE, GHOST, IDLE], w, h, { spec }), spec);
        expectRoleColours(render(ROSTER.slice(0, 6), w, h, { spec, offline: true }), spec);
      }
    }
  });

  it("has no transition or animation when values snap, and tweens otherwise", () => {
    const snap = render(ROSTER, 827, 311, { ambient: "live", motion: SNAP });
    expect(snap).not.toMatch(/animation|@keyframes|\d+ms/);
    const tween = render(ROSTER, 827, 311, { ambient: "live", motion: TWEEN });
    expect(tween).toContain("stroke-dashoffset 700ms");
    expect(tween).toContain("transform 700ms");
    expect(tween).toContain("var(--face-tween-delay, 0ms)");
    expect(tween).toContain("@keyframes tessera-pulse");
    expect(tween).toMatch(/animation:tessera-pulse/);
  });

  it("pulses the crit edge only when the ambient light is live", () => {
    const still = render([ROSTER[3]], 827, 311, { ambient: "static", motion: TWEEN });
    expect(still).not.toMatch(/animation|@keyframes/);
    expect(still).toContain('opacity="0.8"');
    const off = render([ROSTER[3]], 827, 311, { ambient: "off", motion: TWEEN });
    expect(off).not.toMatch(/animation|@keyframes/);
    expect(off).not.toContain('opacity="0.8"');
    expect(off).toContain(PHOSPHOR.crit);
  });
});

describe("TesseraSingleView", () => {
  it("shows every window with its reset, dollars and the ETA", () => {
    const three = feed("opencode", [win("5H", 12, "ok", 250), win("W", 33, "ok", 5000, "$3.20"), win("M", 51, "ok", 30000)], { eta: "FULL ~3:40PM" });
    for (const [w, h] of [[827, 311], [369, 769], [1400, 900]] as [number, number][]) {
      for (let i = 0; i < TESSERA_GAUGES.length; i += 1) {
        const html = single({ ...three, id: `any-${i}` }, w, h, { index: i });
        expect(html, `${w}x${h}`).not.toMatch(BAD);
        for (const text of ["FULL ~3:40PM", "RESETS 4H 10M", "$3.20", "5 HOUR", "WEEK"]) expect(html, `${text} at ${w}x${h} gauge ${i}`).toContain(text);
        expect(html.match(/<button/g)).toHaveLength(1);
        expect(html).toContain("Tap to go back");
      }
    }
    expect(single(three, 320, 200)).not.toMatch(BAD);
  });

  it("draws every state under every gauge without bad numbers, in role colours", () => {
    const specs = [PHOSPHOR, ...faceColorways("tessera")] as ThemeSpec[];
    for (const spec of specs) {
      for (const f of [...ROSTER, WAITING, STALE, GHOST, IDLE, ALL_IDLE, OVER]) {
        for (const [w, h] of SIZES) {
          for (let i = 0; i < TESSERA_GAUGES.length; i += 1) {
            const html = single({ ...f, id: `any-${i}` }, w, h, { index: i, spec, offline: i % 2 === 1, ambient: "live", snap: false });
            expect(html, `${f.id} ${w}x${h}`).not.toMatch(BAD);
            expectRoleColours(html, spec);
            expectClamped(html);
          }
        }
      }
    }
    expect(single(IDLE, 827, 311)).toContain(">idle<");
    expect(single(WAITING, 827, 311)).toContain("WAITING");
    expect(single(OVER, 827, 311, { offline: true })).not.toContain(PHOSPHOR.crit);
    expect(single(OVER, 827, 311)).not.toMatch(/animation|\d+ms/);
  });
});
