import { bankShape } from "@/lib/faces/bank-shape";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FLOOD_RETURN_MS, FloodFace, FloodSingleView } from "@/components/faces/flood";
import type { FaceProps } from "@/components/faces/types";
import { dimText } from "@/components/phone-tile";
import {
  boxInside,
  boxesOverlap,
  floodNote,
  floodCells,
  floodSingle,
  gaugeLabel,
  type Box,
} from "@/lib/faces/flood-layout";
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
  return NAMES.slice(0, n).map((name, i) =>
    feed(name, i % 3 === 0 ? [win("5H", 10 + i * 8, 90), win("W", 30 + i, 3000), win("M", 8, 8000)] : [win("5H", 15 + i * 9, 70), win("W", 22, 2000)]),
  );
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
  return html(createElement(FloodFace, props(partial)));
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

describe("flood layout", () => {
  it("uses a full grid for 4–8 and lets 1–3 grow", () => {
    expect(bankShape(1, false)).toEqual({ cols: 1, rows: 1 });
    expect(bankShape(2, true)).toEqual({ cols: 2, rows: 1 });
    expect(bankShape(6, true)).toEqual({ cols: 3, rows: 2 });
    expect(bankShape(6, false)).toEqual({ cols: 2, rows: 3 });
    expect(bankShape(8, true)).toEqual({ cols: 4, rows: 2 });
    expect(bankShape(8, false)).toEqual({ cols: 2, rows: 4 });
  });

  it("keeps vials and capsules inside the cell and off each other", () => {
    for (const [w, h] of SIZES) {
      for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const cells = floodCells(w, h, Array.from({ length: n }, () => (n > 6 ? 2 : 3)));
        expect(cells).toHaveLength(n);
        const pieces: Box[] = [];
        cells.forEach((cell, i) => {
          expect(boxInside(page(w, h), cell.box), `${w}x${h} n=${n} cell ${i}`).toBe(true);
          expect(cell.box.w).toBeGreaterThanOrEqual(44);
          expect(cell.box.h).toBeGreaterThanOrEqual(44);
          const own = { x: 0, y: 0, w: cell.box.w, h: cell.box.h };
          const parts = [cell.hero, ...cell.capsules.flatMap((item) => [item.label, item.bar])];
          if (cell.vial) parts.push(cell.vial);
          parts.forEach((part) => {
            expect(boxInside(own, part), `${w}x${h} n=${n} part`).toBe(true);
            expect(part.w).toBeGreaterThan(0);
            expect(part.h).toBeGreaterThan(0);
          });
          if (n >= 7) expect(cell.vial).toBeNull();
          if (n <= 6 && w === 827 && h === 311) expect(cell.vial).not.toBeNull();
          const content = [cell.hero, ...(cell.vial ? [cell.vial] : []), ...cell.capsules.flatMap((item) => [item.label, item.bar])];
          for (let a = 0; a < content.length; a += 1) {
            for (let b = a + 1; b < content.length; b += 1) {
              expect(boxesOverlap(content[a], content[b]), `${w}x${h} n=${n}`).toBe(false);
            }
          }
          pieces.push(cell.box);
        });
        for (let a = 0; a < pieces.length; a += 1) {
          for (let b = a + 1; b < pieces.length; b += 1) expect(boxesOverlap(pieces[a], pieces[b])).toBe(false);
        }
      }
    }
  });

  it("keeps single-view vials off the readout", () => {
    for (const [w, h] of SIZES) {
      for (const windows of [1, 2, 3]) {
        const plan = floodSingle(w, h, windows);
        expect(plan.vials).toHaveLength(windows);
        expect(boxInside(page(w, h), plan.card)).toBe(true);
        plan.vials.forEach((vial) => {
          expect(boxInside(page(w, h), vial)).toBe(true);
          expect(boxesOverlap(vial, plan.card)).toBe(false);
        });
        for (let a = 0; a < plan.vials.length; a += 1) {
          for (let b = a + 1; b < plan.vials.length; b += 1) expect(boxesOverlap(plan.vials[a], plan.vials[b])).toBe(false);
        }
        expect(plan.rows).toHaveLength(windows);
        plan.rows.forEach((row) => expect(boxInside(plan.card, row)).toBe(true));
      }
    }
  });

  it("prints the real percent and never calls idle a zero", () => {
    expect(gaugeLabel(150, false, false)).toBe("150%");
    expect(gaugeLabel(Number.NaN, false, false)).toBe("0%");
    expect(gaugeLabel(4, true, false)).toBe("idle");
    expect(gaugeLabel(0, false, true)).toBe("WAITING");
  });
});

describe("flood face", () => {
  it("renders every roster size and both orientations", () => {
    for (const [w, h] of SIZES) {
      for (const n of [0, 1, 2, 6, 7, 8]) {
        const markup = paint({ feeds: roster(n), width: w, height: h });
        assertClean(markup);
        expect(markup).not.toMatch(/linear-gradient|radial-gradient/);
        if (n === 0) expect(markup).toContain("NO FEEDS");
        else {
          expect(markup.match(/<button/g)).toHaveLength(n);
          expect(markup).toContain('type="button"');
          expect(markup).toContain("aria-label=");
        }
      }
    }
  });

  it("draws waiting, stale, ghost, idle, over-100 and offline as flat fills", () => {
    const spec = faceColorways("flood")[0];
    const waiting = paint({ feeds: [feed("CLAUDE", [])], spec });
    expect(waiting).toContain("WAITING");
    expect(waiting).toContain("waiting for first reading");
    assertClean(waiting);
    assertPalette(waiting, spec);

    const stale = paint({ feeds: [feed("CODEX", [win("5H", 95, 10)], { st: 1, lv: "crit" })], spec });
    expect(stale).toContain("95%");
    expect(stale).toContain("STALE");
    expect(hasColor(stale, spec.crit)).toBe(false);
    expect(hasColor(stale, spec.warn)).toBe(false);

    const ghost = paint({ feeds: [feed("GROK", [win("W", 91, 1000)], { g: 1, lv: "crit" })], spec });
    expect(ghost).toContain("TRACKED");
    expect(hasColor(ghost, spec.crit)).toBe(false);

    const idle = paint({ feeds: [feed("CLAUDE", [{ k: "5H", u: 0, l: 100, p: 0, lv: "ok", i: 1 }, win("W", 0, 10)])] });
    expect(idle).toContain("idle");
    assertClean(idle);

    const hot = paint({ feeds: [feed("OPENAI", [win("BAL", 140, 0, { d: "$8.85" })], { pd: "$8.85" })], spec });
    expect(hot).toContain("140%");
    expect(hot).not.toMatch(/linear-gradient|radial-gradient/);
    assertClean(hot);

    const offline = paint({ feeds: [feed("KIMI", [win("5H", 99, 5)], { lv: "crit" })], offline: true, spec });
    expect(offline).toContain("99%");
    expect(hasColor(offline, spec.crit)).toBe(false);
    expect(hasColor(offline, spec.warn)).toBe(false);
  });

  it("uses only the spec's roles on classic presets, flood colorways and light themes", () => {
    const light = [
      faceColorways("meridian").find((item) => item.key === "meridian-bone"),
      faceColorways("tessera").find((item) => item.key === "tessera-riso"),
    ].filter((item): item is NonNullable<typeof item> => Boolean(item));
    const specs = [...THEME_PRESETS, ...faceColorways("flood"), ...light];
    const feeds = roster(6);
    for (const spec of specs) {
      const markup = paint({ feeds, spec, width: 827, height: 311 });
      assertClean(markup);
      assertPalette(markup, spec);
      const portrait = paint({ feeds: roster(2), spec, width: 369, height: 769 });
      assertPalette(portrait, spec);
    }
  });

  it("shows every window on the single view, including reset, dollars and the ETA", () => {
    const one = feed(
      "CLAUDE",
      [win("5H", 62, 134, { d: "$4.00" }), win("W", 41, 4000), win("M", 118, 9000, { d: "$1.25" })],
      { eta: "FULL ~3:40PM", pd: "$4.00" },
    );
    const markup = html(
      createElement(FloodSingleView, {
        feed: one,
        spec: faceColorways("flood")[1],
        width: 369,
        height: 769,
        offline: false,
        ambient: "static",
        motion: snap,
      }),
    );
    assertClean(markup);
    assertPalette(markup, faceColorways("flood")[1]);
    expect(markup).toContain("62%");
    expect(markup).toContain("41%");
    expect(markup).toContain("118%");
    expect(markup).toContain("RESET");
    expect(markup).toContain("$4.00");
    expect(markup).toContain("$1.25");
    expect(markup).toContain("FULL ~3:40PM");
    expect(markup).not.toMatch(/linear-gradient|radial-gradient/);
    expect(FLOOD_RETURN_MS).toBe(60_000);
  });

  it("pulses a crit vial only while ambient is live and motion is allowed", () => {
    const feeds = [feed("GROK", [win("5H", 96, 12)])];
    const live = paint({ feeds, ambient: "live", motion: { snap: false, selfTest: false, startAt: null } });
    expect(live).toContain("flood-pulse");
    expect(live).toContain("720ms");
    const held = paint({ feeds, ambient: "live", motion: snap });
    expect(held).not.toContain("flood-pulse");
    expect(held).not.toContain("720ms");
    const off = paint({ feeds, ambient: "off", motion: { snap: false, selfTest: false, startAt: null } });
    expect(off).not.toContain("@keyframes");
  });
});

describe("floodNote", () => {
  const cell = (w: number) => ({ box: { x: 0, y: 0, w, h: 90 }, nameSize: 11, labelSize: 11 }) as Parameters<typeof floodNote>[0];
  it("shortens, then drops, a status that would touch the name", () => {
    expect(floodNote(cell(200), "BUILD MIN", "RESET 6D 23H")).toBe("RESET 6D 23H");
    expect(floodNote(cell(150), "BUILD MIN", "RESET 6D 23H")).toBe("6D 23H");
    expect(floodNote(cell(110), "BUILD MIN", "RESET 6D 23H")).toBe("");
    expect(floodNote(cell(110), "SUPERGROK", "STALE")).toBe("");
  });
});
