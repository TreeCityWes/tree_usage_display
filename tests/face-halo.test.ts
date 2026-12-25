import { bankShape } from "@/lib/faces/bank-shape";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HALO_RETURN_MS, HaloFace, HaloSingleView } from "@/components/faces/halo";
import type { FaceProps } from "@/components/faces/types";
import { dimText } from "@/components/phone-tile";
import {
  boxInside,
  boxesOverlap,
  gaugeLabel,
  haloCells,
  haloSingle,
  ringBounds,
  type Box,
} from "@/lib/faces/halo-layout";
import { faceColorways, THEME_PRESETS, THEME_ROLES, type ThemeSpec } from "@/lib/theme";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

const snap = { snap: true, selfTest: false, startAt: null };
const SIZES = [
  [827, 311],
  [369, 769],
  [320, 200],
] as const;

const win = (k: string, p: number, r = 120, extra: Partial<DeviceWindow> = {}): DeviceWindow => ({
  k,
  u: p,
  l: 100,
  p,
  lv: p >= 90 ? "crit" : p >= 70 ? "warn" : "ok",
  r,
  ...extra,
});

const feed = (n: string, w: DeviceWindow[], extra: Partial<DeviceFeed> = {}): DeviceFeed => ({
  id: n.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  n,
  u: "%",
  p: Math.max(0, ...w.filter((item) => item.i !== 1).map((item) => item.p), 0),
  lv: w.some((item) => item.lv === "crit") ? "crit" : w.some((item) => item.lv === "warn") ? "warn" : "ok",
  g: 0,
  wa: 70,
  ca: 90,
  w,
  ...extra,
});

const NAMES = ["CLAUDE", "CODEX", "OPENAI", "GROK", "KIMI", "Z.AI", "CURSOR", "FABLE"];

function roster(n: number): DeviceFeed[] {
  return NAMES.slice(0, n).map((name, i) => feed(name, [win("5H", 12 + i * 11, 80 + i), win("W", 20 + i * 4, 2400)]));
}

function props(partial: Partial<FaceProps> & { feeds: readonly DeviceFeed[] }): FaceProps {
  return {
    spec: THEME_PRESETS[0],
    width: 827,
    height: 311,
    offline: false,
    ambient: "off",
    motion: snap,
    fontEpoch: 1,
    ...partial,
  };
}

function html(node: ReactElement): string {
  return renderToStaticMarkup(node);
}

function paint(partial: Partial<FaceProps> & { feeds: readonly DeviceFeed[] }): string {
  return html(createElement(HaloFace, props(partial)));
}

function channels(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function assertPalette(markup: string, spec: ThemeSpec) {
  const allowed = new Set(THEME_ROLES.map((role) => spec[role].toLowerCase()));
  allowed.add(dimText(spec).toLowerCase());
  const rgb = [...allowed].map((hex) => channels(hex)).filter((item): item is [number, number, number] => item !== null);
  for (const match of markup.matchAll(/#([0-9a-fA-F]{3,8})\b/g)) {
    const hex = `#${match[1].toLowerCase()}`;
    expect(hex, hex).toHaveLength(7);
    expect(allowed.has(hex), hex).toBe(true);
  }
  for (const match of markup.matchAll(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g)) {
    const got = [Number(match[1]), Number(match[2]), Number(match[3])];
    const ok = rgb.some((item) => item[0] === got[0] && item[1] === got[1] && item[2] === got[2]);
    expect(ok, match[0]).toBe(true);
  }
  expect(markup).not.toMatch(/color-mix|linear-gradient|radial-gradient|hsla?\(/i);
}

function assertClean(markup: string) {
  expect(markup).not.toMatch(/NaN|undefined|Infinity/);
}

function hasColor(markup: string, hex: string): boolean {
  if (markup.toLowerCase().includes(hex.toLowerCase())) return true;
  const rgb = channels(hex);
  if (!rgb) return false;
  return new RegExp(`rgba?\\(\\s*${rgb[0]}\\s*,\\s*${rgb[1]}\\s*,\\s*${rgb[2]}\\b`).test(markup);
}

const page = (w: number, h: number): Box => ({ x: 0, y: 0, w, h });

describe("halo layout", () => {
  it("uses a full grid for 4–8 and lets 1–3 grow", () => {
    expect(bankShape(1, true)).toEqual({ cols: 1, rows: 1 });
    expect(bankShape(2, true)).toEqual({ cols: 2, rows: 1 });
    expect(bankShape(2, false)).toEqual({ cols: 1, rows: 2 });
    expect(bankShape(3, true)).toEqual({ cols: 3, rows: 1 });
    expect(bankShape(6, true)).toEqual({ cols: 3, rows: 2 });
    expect(bankShape(6, false)).toEqual({ cols: 2, rows: 3 });
    expect(bankShape(8, true)).toEqual({ cols: 4, rows: 2 });
    expect(bankShape(7, false)).toEqual({ cols: 2, rows: 4 });
  });

  it("keeps multi cells and rings inside the box without overlap", () => {
    for (const [w, h] of SIZES) {
      for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const cells = haloCells(w, h, Array.from({ length: n }, () => 2));
        expect(cells).toHaveLength(n);
        cells.forEach((cell, i) => {
          expect(boxInside(page(w, h), cell.box), `${w}x${h} n=${n} cell ${i}`).toBe(true);
          expect(cell.box.w).toBeGreaterThanOrEqual(44);
          expect(cell.box.h).toBeGreaterThanOrEqual(44);
          const rings = cell.rings.map((ring) => {
            const local = ringBounds(cell.cx, cell.cy, ring);
            return { x: cell.box.x + local.x, y: cell.box.y + local.y, w: local.w, h: local.h };
          });
          rings.forEach((ring) => expect(boxInside(cell.box, ring)).toBe(true));
          for (let a = 0; a < cell.rings.length; a += 1) {
            for (let b = a + 1; b < cell.rings.length; b += 1) {
              const outer = cell.rings[a];
              const inner = cell.rings[b];
              expect(outer.r - outer.thick / 2).toBeGreaterThanOrEqual(inner.r + inner.thick / 2 - 0.2);
            }
          }
          if (cell.readout) {
            const outer = ringBounds(cell.cx, cell.cy, cell.rings[0]);
            expect(boxesOverlap(outer, cell.readout)).toBe(false);
            expect(boxInside({ x: 0, y: 0, w: cell.box.w, h: cell.box.h }, cell.readout)).toBe(true);
          }
          if (cell.caption) expect(boxInside({ x: 0, y: 0, w: cell.box.w, h: cell.box.h }, cell.caption)).toBe(true);
        });
        for (let a = 0; a < cells.length; a += 1) {
          for (let b = a + 1; b < cells.length; b += 1) expect(boxesOverlap(cells[a].box, cells[b].box)).toBe(false);
        }
      }
    }
  });

  it("keeps the single view's rings off the card and the rows inside it", () => {
    for (const [w, h] of SIZES) {
      for (const windows of [1, 2, 3]) {
        const plan = haloSingle(w, h, windows);
        expect(boxInside(page(w, h), plan.card), `${w}x${h} windows=${windows}`).toBe(true);
        for (const ring of plan.rings) {
          const bounds = ringBounds(plan.cx, plan.cy, ring);
          expect(boxInside(page(w, h), bounds)).toBe(true);
          expect(boxesOverlap(bounds, plan.card)).toBe(false);
        }
        expect(plan.rows.length).toBeGreaterThan(0);
        plan.rows.forEach((row) => expect(boxInside(plan.card, row)).toBe(true));
        for (let a = 0; a < plan.rows.length; a += 1) {
          for (let b = a + 1; b < plan.rows.length; b += 1) expect(boxesOverlap(plan.rows[a], plan.rows[b])).toBe(false);
        }
      }
    }
  });

  it("prints the real percent, idle, and a waiting word", () => {
    expect(gaugeLabel(140, false, false)).toBe("140%");
    expect(gaugeLabel(Number.NaN, false, false)).toBe("0%");
    expect(gaugeLabel(Number.POSITIVE_INFINITY, false, false)).toBe("0%");
    expect(gaugeLabel(0, true, false)).toBe("idle");
    expect(gaugeLabel(0, false, true)).toBe("WAITING");
  });
});

describe("halo face", () => {
  it("renders every roster size and both orientations", () => {
    for (const [w, h] of SIZES) {
      for (const n of [0, 1, 2, 6, 7, 8]) {
        const markup = paint({ feeds: roster(n), width: w, height: h });
        assertClean(markup);
        expect(markup).not.toMatch(/color-mix|linear-gradient|radial-gradient/);
        if (n === 0) expect(markup).toContain("NO FEEDS");
        else {
          expect(markup.match(/<button/g)).toHaveLength(n);
          expect(markup).toContain('type="button"');
          expect(markup).toContain("aria-label=");
          expect(markup).toContain("CLAUDE");
        }
      }
    }
  });

  it("draws waiting, stale, ghost, idle, over-100 and offline without alert colour when muted", () => {
    const spec = THEME_PRESETS[0];
    const waiting = paint({ feeds: [feed("CLAUDE", [])], spec });
    expect(waiting).toContain("WAITING");
    expect(waiting).toContain("waiting for first reading");
    assertClean(waiting);

    const stale = paint({
      feeds: [feed("CODEX", [win("5H", 95, 10)], { st: 1, lv: "crit" })],
      spec,
    });
    expect(stale).toContain("95%");
    expect(stale).toContain("STALE");
    expect(hasColor(stale, spec.crit)).toBe(false);
    expect(hasColor(stale, spec.warn)).toBe(false);
    assertClean(stale);

    const ghost = paint({ feeds: [feed("GROK", [win("W", 88, 1000)], { g: 1, lv: "warn" })], spec });
    expect(ghost).toContain("TRACKED");
    expect(hasColor(ghost, spec.crit)).toBe(false);
    expect(hasColor(ghost, spec.warn)).toBe(false);

    const idle = paint({ feeds: [feed("CLAUDE", [{ k: "5H", u: 0, l: 100, p: 0, lv: "ok", i: 1 }])] });
    expect(idle).toContain("idle");
    expect(idle).not.toContain("RESET");
    assertClean(idle);

    const hot = paint({ feeds: [feed("OPENAI", [win("M", 140, 400, { d: "$2.10" })], { pd: "$2.10" })] });
    expect(hot).toContain("140%");
    assertClean(hot);

    const offline = paint({
      feeds: [feed("KIMI", [win("5H", 99, 5)], { lv: "crit" })],
      offline: true,
      spec,
    });
    expect(offline).toContain("99%");
    expect(hasColor(offline, spec.crit)).toBe(false);
    expect(hasColor(offline, spec.warn)).toBe(false);
    assertClean(offline);
  });

  it("uses only the spec's roles on classic presets, halo colorways and light themes", () => {
    const light = [
      faceColorways("meridian").find((item) => item.key === "meridian-bone"),
      faceColorways("tessera").find((item) => item.key === "tessera-riso"),
    ].filter((item): item is NonNullable<typeof item> => Boolean(item));
    const specs = [...THEME_PRESETS, ...faceColorways("halo"), ...light];
    const feeds = [
      feed("CLAUDE", [win("5H", 62, 134), win("W", 41, 4000)]),
      feed("CODEX", [win("5H", 18, 242), win("W", 77, 1800)]),
      feed("GROK", [win("5H", 96, 40)]),
    ];
    for (const spec of specs) {
      for (const [w, h] of SIZES) {
        const markup = paint({ feeds, spec, width: w, height: h });
        assertClean(markup);
        assertPalette(markup, spec);
      }
    }
  });

  it("shows every window's percent, reset, dollar text and the ETA on the single view", () => {
    const one = feed("CLAUDE", [win("5H", 62, 134, { d: "$4.00" }), win("W", 41, 4000), win("M", 12, 9000)], {
      eta: "FULL ~3:40PM",
      pd: "$9.60",
    });
    const markup = html(
      createElement(HaloSingleView, {
        feed: one,
        spec: THEME_PRESETS[0],
        width: 827,
        height: 311,
        offline: false,
        ambient: "off",
        motion: snap,
      }),
    );
    assertClean(markup);
    expect(markup).toContain("62%");
    expect(markup).toContain("41%");
    expect(markup).toContain("12%");
    expect(markup).toContain("RESET");
    expect(markup).toContain("$4.00");
    expect(markup).toContain("$9.60");
    expect(markup).toContain("FULL ~3:40PM");
    expect(markup).toContain("5 HOUR");
    expect(HALO_RETURN_MS).toBe(60_000);
  });

  it("drops motion when snap is set and breathes when the ambient is live", () => {
    const feeds = [feed("GROK", [win("5H", 96, 20)])];
    const live = paint({ feeds, ambient: "live", motion: { snap: false, selfTest: false, startAt: Date.now() + 4000 } });
    expect(live).toContain("@keyframes");
    expect(live).toContain("720ms");
    const held = paint({ feeds, ambient: "live", motion: snap });
    expect(held).not.toContain("@keyframes");
    expect(held).not.toContain("720ms");
    const idle = paint({
      feeds: [feed("CLAUDE", [{ k: "5H", u: 0, l: 100, p: 0, lv: "ok", i: 1 }])],
      ambient: "live",
      motion: { snap: false, selfTest: false, startAt: null },
    });
    expect(idle).toContain("halo-orbit");
    const quiet = paint({
      feeds: [feed("CLAUDE", [{ k: "5H", u: 0, l: 100, p: 0, lv: "ok", i: 1 }])],
      ambient: "off",
      motion: { snap: false, selfTest: false, startAt: null },
    });
    expect(quiet).not.toContain("halo-orbit");
  });
});
describe("halo 8-up", () => {
  it("keeps a text line free under the ring for the reset line", () => {
    for (const n of [7, 8]) {
      for (const cell of haloCells(827, 311, Array.from({ length: n }, () => 2))) {
        expect(cell.caption).toBeNull();
        const ring = ringBounds(cell.cx, cell.cy, cell.rings[0]);
        expect(ring.y + ring.h).toBeLessThanOrEqual(cell.box.h - 17);
      }
    }
  });
});
