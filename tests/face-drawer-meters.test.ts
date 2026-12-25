import { bankShape } from "@/lib/faces/bank-shape";
import { dimText } from "@/components/phone-tile";
import { DrawerMetersFace } from "@/components/faces/drawer-meters";
import {
  canChrome,
  detailFrames,
  meterAngle,
  meterDial,
  numeralBox,
  polar,
  rackSlots,
  type Box,
} from "@/lib/faces/drawer-meters-layout";
import { faceColorways, findThemePreset, THEME_PRESETS, THEME_ROLES, type ThemeSpec } from "@/lib/theme";
import { pctText, tileDescription } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

const Face = DrawerMetersFace as ComponentType<Record<string, unknown>>;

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
  eta: "FULL ~3:40PM",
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

it("grows the rack to fill the screen, and leaves a place only for 5 and 7", () => {
  expect(bankShape(3, true)).toEqual({ cols: 3, rows: 1 });
  expect(bankShape(3, false)).toEqual({ cols: 1, rows: 3 });
  expect(bankShape(4, true)).toEqual({ cols: 2, rows: 2 });
  expect(bankShape(4, false)).toEqual({ cols: 2, rows: 2 });
  expect(bankShape(6, true)).toEqual({ cols: 3, rows: 2 });
  expect(bankShape(8, true)).toEqual({ cols: 4, rows: 2 });
  expect(bankShape(7, false)).toEqual({ cols: 2, rows: 4 });
  expect(bankShape(6, false)).toEqual({ cols: 2, rows: 3 });
  expect(bankShape(2, true)).toEqual({ cols: 2, rows: 1 });
  expect(bankShape(2, false)).toEqual({ cols: 1, rows: 2 });
  expect(rackSlots(1, 827, 311).cells[0]).toEqual({ x: 0, y: 0, w: 827, h: 311 });
  expect(rackSlots(5, 827, 311).empties).toHaveLength(1);
  expect(rackSlots(0, 827, 311).cells).toHaveLength(0);
  expect(render([])).toContain("EMPTY");
  expect(render([])).not.toContain("<button");
  expect(render([reading, { ...reading, id: "b" }, { ...reading, id: "c" }])).not.toContain("RUNWAY");
  expect(render(["a", "b", "c", "d", "e"].map((id) => ({ ...reading, id })))).toContain("RUNWAY");
  expect(render([reading, { ...reading, id: "b" }])).not.toContain("RUNWAY");
});

it("keeps the dial, the numeral and the can chrome on the card", () => {
  for (const [w, h] of [[270, 151], [200, 151], [104, 98], [77, 98], [180, 251], [827, 280]] as const) {
    const chrome = canChrome(w, h, h > 160 ? 4 : 2);
    const parts = [chrome.name, chrome.lamp, chrome.plate, chrome.captions];
    for (const part of parts) expect(inside(part, w, h), `${w}x${h}`).toBe(true);
    for (let i = 0; i < parts.length; i += 1) {
      for (let j = i + 1; j < parts.length; j += 1) expect(overlaps(parts[i], parts[j])).toBe(false);
    }
    expect(chrome.nameSize).toBeGreaterThanOrEqual(11);
    expect(chrome.captionSize).toBeGreaterThanOrEqual(11);
    const dial = meterDial(chrome.plate.w, chrome.plate.h);
    expect(dial.cy - dial.r).toBeGreaterThanOrEqual(-0.01);
    expect(polar(dial.cx, dial.cy, dial.r, 0).x).toBeGreaterThanOrEqual(-0.01);
    expect(polar(dial.cx, dial.cy, dial.r, 1).x).toBeLessThanOrEqual(chrome.plate.w + 0.01);
    if (dial.readout) {
      expect(inside(dial.readout, chrome.plate.w, chrome.plate.h)).toBe(true);
      expect(dial.readout.x).toBeGreaterThan(polar(dial.cx, dial.cy, dial.r, 1).x);
    }
    expect(dial.r).toBeGreaterThan(4);
    const numeral = numeralBox(chrome.plate.w, chrome.plate.h, dial.cx, dial.cy);
    if (numeral) {
      expect(inside(numeral, chrome.plate.w, chrome.plate.h)).toBe(true);
      expect(numeral.y).toBeGreaterThan(dial.cy);
    }
  }
  for (const windows of [1, 2, 3]) {
    for (const [w, h] of SIZES) {
      const detail = detailFrames(windows, w, h);
      const parts = [detail.header, ...detail.frames];
      expect(detail.frames.length).toBe(windows);
      for (const part of parts) expect(inside(part, w, h)).toBe(true);
      for (let i = 0; i < parts.length; i += 1) {
        for (let j = i + 1; j < parts.length; j += 1) expect(overlaps(parts[i], parts[j])).toBe(false);
      }
    }
  }
});

it("sweeps the needle from lower-left, through the top, to lower-right", () => {
  expect(meterAngle(0)).toBeLessThan(meterAngle(0.5));
  expect(meterAngle(0.5)).toBeLessThan(meterAngle(1));
  const up = polar(100, 100, 40, 0.5);
  expect(up.y).toBeLessThan(100);
  expect(up.x).toBeCloseTo(100, 0);
  const left = polar(100, 100, 40, 0);
  const right = polar(100, 100, 40, 1);
  expect(left.x).toBeLessThan(100);
  expect(right.x).toBeGreaterThan(100);
  expect(left.y).toBeLessThan(100);
  expect(right.y).toBeLessThan(100);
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
  expect(html).toContain("FULL ~3:40PM");
  expect(html).toContain(pctText(62));
  expect(html).not.toContain("METER");
});

it("paints cards with palette roles, including the light colorways", () => {
  const specs = [
    ...THEME_PRESETS,
    ...faceColorways("drawer-meters"),
    findThemePreset("meridian-bone"),
    findThemePreset("tessera-riso"),
  ].filter((spec): spec is ThemeSpec => Boolean(spec));
  expect(specs.length).toBe(THEME_PRESETS.length + faceColorways("drawer-meters").length + 2);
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

it("snaps the needle and holds a crit lamp still", () => {
  const live = render([reading], 827, 311, false, THEME_PRESETS[0], { ambient: "live", motion: { snap: false, selfTest: false, startAt: null } });
  expect(live).toContain("700ms");
  expect(live).toContain("560ms");
  const snapped = render([reading], 827, 311, false, THEME_PRESETS[0], { ambient: "live", motion: { snap: true, selfTest: false, startAt: null } });
  expect(snapped).not.toContain("700ms");
  expect(snapped).not.toContain("560ms");
  expect(snapped).toContain("transition:none");
  const held = render([reading], 827, 311, false, THEME_PRESETS[0], { ambient: "static", motion: { snap: false, selfTest: false, startAt: null } });
  expect(held).toContain("opacity:0.5");
  expect(held).not.toContain("560ms");
});
