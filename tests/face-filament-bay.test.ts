import { bankShape } from "@/lib/faces/bank-shape";
import { dimText } from "@/components/phone-tile";
import { FilamentBayFace } from "@/components/faces/filament-bay";
import {
  barSlots,
  detailFrames,
  digitSegs,
  filamentCan,
  litBars,
  percentTubes,
  placeDigits,
  rackSlots,
  type Box,
} from "@/lib/faces/filament-bay-layout";
import { faceColorways, findThemePreset, THEME_PRESETS, THEME_ROLES, type ThemeSpec } from "@/lib/theme";
import { pctText, tileDescription } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

const Face = FilamentBayFace as ComponentType<Record<string, unknown>>;

function win(partial: Partial<DeviceWindow> & Pick<DeviceWindow, "k" | "p">): DeviceWindow {
  return { u: partial.p, l: 100, lv: "ok", ...partial };
}

function feed(partial: Partial<DeviceFeed> & Pick<DeviceFeed, "id">): DeviceFeed {
  return { n: partial.id.toUpperCase(), u: "%", p: 0, lv: "ok", g: 0, w: [], ...partial };
}

const reading = feed({
  id: "meter",
  n: "METER",
  p: 123,
  lv: "crit",
  w: [win({ k: "M", p: 123, lv: "crit", r: 40 })],
});

const detailFeed = feed({
  id: "claude",
  n: "CLAUDE",
  p: 62,
  lv: "ok",
  eta: "OUT ~3:40PM",
  pd: "$12 LEFT",
  w: [
    win({ k: "5H", p: 62, r: 130 }),
    win({ k: "W", p: 41, lv: "warn", d: "$9.60" }),
    win({ k: "M", p: 12, r: 4000 }),
  ],
});

function render(
  feeds: DeviceFeed[],
  width = 827,
  height = 311,
  offline = false,
  spec: ThemeSpec = THEME_PRESETS[0],
  extra: Record<string, unknown> = {},
) {
  return renderToStaticMarkup(createElement(Face, {
    feeds,
    spec,
    width,
    height,
    offline,
    ambient: extra.ambient ?? "off",
    motion: extra.motion ?? { snap: true, selfTest: false, startAt: null },
    fontEpoch: 0,
    ...extra,
  }));
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;
}

function inside(box: Box, w: number, h: number): boolean {
  return box.w > 0 && box.h > 0 && box.x >= -0.01 && box.y >= -0.01 && box.x + box.w <= w + 0.01 && box.y + box.h <= h + 0.01;
}

function palette(spec: ThemeSpec): Set<string> {
  return new Set([...THEME_ROLES.map((role) => spec[role].toLowerCase()), dimText(spec).toLowerCase()]);
}

function litIds(w: number, h: number, ch: string): string {
  return (digitSegs(w, h, ch) ?? []).filter((seg) => seg.lit).map((seg) => seg.id).sort().join("");
}

const SIZES: [number, number][] = [[827, 311], [369, 769], [320, 200]];

for (const [width, height] of SIZES) {
  it.each([0, 1, 2, 6, 7, 8])(`fits %i feeds at ${width}x${height}`, (count) => {
    const html = render(Array.from({ length: count }, (_, i) => ({ ...reading, id: String(i), n: `FEED${i}` })), width, height);
    expect(html.match(/<button/g) ?? []).toHaveLength(count);
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
    const rack = rackSlots(count, width, height);
    const boxes = [...rack.cells, ...rack.empties];
    expect(rack.cells).toHaveLength(count === 0 ? 0 : count);
    for (const box of boxes) {
      expect(inside(box, width, height)).toBe(true);
      expect(Math.min(box.w, box.h)).toBeGreaterThanOrEqual(44);
    }
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) expect(overlaps(boxes[i], boxes[j])).toBe(false);
    }
  });
}

it("uses a full rack for 3–6 and a grown rack for 1–2", () => {
  expect(bankShape(6, true)).toEqual({ cols: 3, rows: 2 });
  expect(bankShape(8, true)).toEqual({ cols: 4, rows: 2 });
  expect(bankShape(6, false)).toEqual({ cols: 2, rows: 3 });
  expect(bankShape(8, false)).toEqual({ cols: 2, rows: 4 });
  expect(rackSlots(1, 369, 769).cells[0]).toEqual({ x: 0, y: 0, w: 369, h: 769 });
  expect(rackSlots(4, 827, 311).empties).toHaveLength(0);
  expect(rackSlots(5, 827, 311).empties).toHaveLength(1);
  expect(render([])).toContain("EMPTY");
  expect(render([])).not.toContain("<button");
  expect(render([reading, { ...reading, id: "b" }])).not.toContain("EMPTY");
});

it("keeps each bay's tubes, bar and captions inside the can", () => {
  for (const [w, h] of [[270, 151], [200, 151], [104, 98], [77, 98], [180, 251], [827, 280]] as const) {
    const can = filamentCan(w, h);
    const parts = [can.name, can.lamp, can.digits, can.bar, can.foot];
    for (const part of parts) expect(inside(part, w, h), `${w}x${h} ${part.w}x${part.h}`).toBe(true);
    for (let i = 0; i < parts.length; i += 1) {
      for (let j = i + 1; j < parts.length; j += 1) expect(overlaps(parts[i], parts[j]), `${w}x${h}`).toBe(false);
    }
    expect(can.nameSize).toBeGreaterThanOrEqual(11);
  }
  for (const windows of [1, 2, 3]) {
    for (const [w, h] of SIZES) {
      const detail = detailFrames(windows, w, h);
      const parts = [detail.header, ...detail.frames];
      expect(detail.frames).toHaveLength(windows);
      for (const part of parts) expect(inside(part, w, h)).toBe(true);
      for (let i = 0; i < parts.length; i += 1) {
        for (let j = i + 1; j < parts.length; j += 1) expect(overlaps(parts[i], parts[j])).toBe(false);
      }
    }
  }
});

it("draws 6, 8 and 0 with verticals between the horizontals", () => {
  for (const [w, h] of [[28, 48], [40, 70]] as const) {
    const segs = digitSegs(w, h, "8");
    expect(segs).toHaveLength(7);
    const byId = Object.fromEntries((segs ?? []).map((seg) => [seg.id, seg]));
    expect(byId.b.y).toBeGreaterThanOrEqual(byId.a.y + byId.a.h);
    expect(byId.b.y + byId.b.h).toBeLessThanOrEqual(byId.g.y);
    expect(byId.c.y).toBeGreaterThanOrEqual(byId.g.y + byId.g.h);
    expect(byId.c.y + byId.c.h).toBeLessThanOrEqual(byId.d.y);
    expect(byId.f.y).toBeGreaterThanOrEqual(byId.a.y + byId.a.h);
    expect(byId.e.y + byId.e.h).toBeLessThanOrEqual(byId.d.y);
    for (const seg of segs ?? []) expect(seg.w).toBeGreaterThanOrEqual(2);
  }
  expect(litIds(28, 48, "0")).toBe("abcdef");
  expect(litIds(28, 48, "6")).toBe("acdefg");
  expect(litIds(28, 48, "8")).toBe("abcdefg");
  expect(litIds(28, 48, "-")).toBe("g");
  expect(digitSegs(4, 8, "8")).toBeNull();
  expect(percentTubes(5)).toEqual([" ", "5"]);
  expect(percentTubes(42)).toEqual(["4", "2"]);
  expect(percentTubes(100)).toEqual(["1", "0", "0"]);
  expect(percentTubes(121)).toEqual(["1", "2", "1"]);
  expect(percentTubes(Number.NaN).join("")).not.toMatch(/NaN/);
  const slots = barSlots(180, 12, 2);
  expect(slots.length).toBe(12);
  for (let i = 0; i < slots.length; i += 1) {
    expect(slots[i].x + slots[i].w).toBeLessThanOrEqual(180);
    for (let j = i + 1; j < slots.length; j += 1) expect(overlaps({ ...slots[i], h: 8 }, { ...slots[j], h: 8 })).toBe(false);
  }
  expect(litBars(10, 150)).toBe(10);
  expect(litBars(10, -4)).toBe(0);
  expect(litBars(10, Number.NaN)).toBe(0);
  const group = placeDigits(220, 90, 2, false, true);
  expect(group).not.toBeNull();
  expect(group && group.groupW).toBeLessThanOrEqual(220);
  expect(group && group.groupH).toBeLessThanOrEqual(90);
});

it("labels exceptional states and retains the over-limit reading", () => {
  const idle = feed({ id: "parked", n: "PARKED", w: [win({ k: "5H", p: 0, i: 1 })] });
  for (const [item, word] of [
    [feed({ id: "wait", n: "WAIT", w: [] }), "waiting"],
    [{ ...reading, st: 1 as const }, "stale"],
    [{ ...reading, g: 1 as const }, "tracked"],
    [idle, "idle"],
    [reading, "123%"],
  ] as const) {
    const html = render([item]);
    expect(html).toContain(word);
    expect(html).toContain(`aria-label="${tileDescription(item)}"`);
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
  }
  const idleText = render([idle]).replace(/<[^>]+>/g, " ");
  expect(idleText).not.toMatch(/(^|\s)0%/);
  expect(render([reading], 320, 200, true)).not.toContain(THEME_PRESETS[0].crit);
  expect(render([reading], 320, 200, true)).not.toContain(THEME_PRESETS[0].warn);
  expect(render([reading])).toContain(THEME_PRESETS[0].crit);
});

it("opens one feed across every window", () => {
  const html = render([detailFeed, reading], 827, 311, false, THEME_PRESETS[0], { selectedId: "claude" });
  expect(html.match(/<button/g) ?? []).toHaveLength(1);
  expect(html).toContain("62%");
  expect(html).toContain("41%");
  expect(html).toContain("12%");
  expect(html).toContain("2H 10M");
  expect(html).toContain("$9.60");
  expect(html).toContain("OUT ~3:40PM");
  expect(html).toContain(pctText(62));
  expect(html).not.toContain(">METER<");
});

it("paints bays with palette roles, including the light colorways", () => {
  const specs = [
    ...THEME_PRESETS,
    ...faceColorways("filament-bay"),
    findThemePreset("meridian-bone"),
    findThemePreset("tessera-riso"),
  ].filter((spec): spec is ThemeSpec => Boolean(spec));
  expect(specs.length).toBe(THEME_PRESETS.length + 2 + 2);
  for (const spec of specs) {
    const html = render([reading, { ...reading, id: "b", lv: "warn", w: [win({ k: "W", p: 80, lv: "warn" })] }], 827, 311, false, spec);
    const colors = html.match(/#[0-9a-f]{3,8}/gi) ?? [];
    expect(colors.length).toBeGreaterThan(0);
    const allowed = palette(spec);
    for (const color of colors) expect(allowed.has(color.toLowerCase()), `${spec.key} ${color}`).toBe(true);
    expect(html).not.toMatch(/rgb\(|hsl\(|color-mix\(/i);
    const quiet = render([reading], 827, 311, true, spec);
    const critShared = THEME_ROLES.some((role) => role !== "crit" && spec[role].toLowerCase() === spec.crit.toLowerCase());
    const warnShared = THEME_ROLES.some((role) => role !== "warn" && spec[role].toLowerCase() === spec.warn.toLowerCase());
    if (!critShared) expect(quiet).not.toContain(spec.crit);
    if (!warnShared) expect(quiet).not.toContain(spec.warn);
  }
});

it("snaps the bar and holds a crit lamp still", () => {
  const live = render([reading], 827, 311, false, THEME_PRESETS[0], { ambient: "live", motion: { snap: false, selfTest: false, startAt: null } });
  expect(live).toContain("700ms");
  const snapped = render([reading], 827, 311, false, THEME_PRESETS[0], { ambient: "live", motion: { snap: true, selfTest: false, startAt: null } });
  expect(snapped).not.toContain("700ms");
  const held = render([reading], 827, 311, false, THEME_PRESETS[0], { ambient: "static", motion: { snap: false, selfTest: false, startAt: null } });
  // Red is never drawn weaker than amber: no lamp blinks or dims.
  for (const html of [live, held]) expect(html).not.toMatch(/lamp|opacity:0\.[45]/);
});

it("puts the worst live window on the tubes and keeps unlit segments faint", () => {
  const mixed = feed({ id: "codex", n: "CODEX", p: 77, lv: "warn", w: [win({ k: "5H", p: 18 }), win({ k: "W", p: 77, lv: "warn" })] });
  const html = render([mixed]);
  expect(html.indexOf("77%")).toBeGreaterThan(-1);
  expect(html.indexOf("77%")).toBeLessThan(html.indexOf("18%"));
  expect(html).toContain('fill-opacity="0.4"');
  const parked = feed({ id: "agy", n: "AGY", p: 9, lv: "ok", w: [win({ k: "5H", p: 0, i: 1 }), win({ k: "W", p: 9 })] });
  const shown = render([parked]).replace(/<style>.*?<\/style>|<[^>]*>/g, " ");
  expect(shown.indexOf("9%")).toBeGreaterThan(-1);
  expect(shown.indexOf("9%")).toBeLessThan(shown.indexOf("idle"));
});
