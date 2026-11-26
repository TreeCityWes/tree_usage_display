import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FloodCydFace } from "@/components/cyd-faces/flood";
import { cydFaceBox, cydFaceCell, cydFaceGrid, type CydRect } from "@/lib/cyd-face";
import {
  FLOOD_GAP,
  floodCydGolden,
  floodCydPlan,
  floodFixture,
  type FloodCydPlan,
} from "@/lib/cyd-faces/flood-layout";
import { tftWidth, type TftFont } from "@/lib/roster-layout";
import { COLORWAYS, THEME_PRESETS, THEME_ROLES, unlitColor, type ThemeSpec } from "@/lib/theme";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

const GOLDEN = path.resolve(import.meta.dirname, "../firmware/tests/golden/face_flood.txt");

function norm(s: string): string {
  return s.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function inside(outer: CydRect, inner: CydRect): boolean {
  if (inner.w <= 0 || inner.h <= 0) return true;
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

function textBox(x: number, y: number, text: string, font: TftFont): CydRect {
  return { x: x - 1, y: y - 1, w: tftWidth(text, font) + 2, h: (font === 4 ? 26 : 16) + 2 };
}

function assertPlanInside(cell: CydRect, plan: FloodCydPlan) {
  expect(inside(cell, plan.vessel)).toBe(true);
  expect(inside(plan.vessel, plan.liquid)).toBe(true);
  if (plan.name) expect(inside(cell, textBox(plan.nameX, plan.nameY, plan.name, plan.nameFont))).toBe(true);
  if (plan.hero) expect(inside(cell, textBox(plan.heroX, plan.heroY, plan.hero, plan.heroFont))).toBe(true);
  if (plan.noteX >= 0 && plan.note) expect(inside(cell, textBox(plan.noteX, plan.noteY, plan.note, plan.noteFont))).toBe(true);
  if (plan.tagX >= 0 && plan.tag) expect(inside(cell, textBox(plan.tagX, plan.tagY, plan.tag, plan.tagFont))).toBe(true);
  if (plan.underW > 0) expect(inside(cell, { x: plan.underX, y: plan.underY, w: plan.underW, h: 2 })).toBe(true);
  for (let i = 0; i < plan.nCap; i += 1) {
    const cap = plan.cap[i];
    expect(inside(cell, cap)).toBe(true);
    if (cap.codeX >= 0 && cap.code) expect(inside(cell, textBox(cap.codeX, cap.codeY, cap.code, 2))).toBe(true);
    if (cap.codeX >= 0 && cap.pct) expect(inside(cell, textBox(cap.pctX, cap.pctY, cap.pct, 2))).toBe(true);
  }
}

const win = (k: string, p: number, extra: Partial<DeviceWindow> = {}): DeviceWindow => ({
  k,
  u: p,
  l: 100,
  p,
  lv: p >= 90 ? "crit" : p >= 70 ? "warn" : "ok",
  r: 120,
  ...extra,
});

const feed = (n: string, w: DeviceWindow[], extra: Partial<DeviceFeed> = {}): DeviceFeed => ({
  id: n.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "feed",
  n,
  u: extra.pd ? "usd" : "%",
  p: 0,
  lv: "ok",
  g: 0,
  wa: 70,
  ca: 90,
  w,
  ...extra,
});

const ROSTER: DeviceFeed[] = [
  feed("CLAUDE", [win("5H", 73), win("W", 40, { r: 5100 }), win("M", 12)]),
  feed("ANTIGRAVITY 3P", [win("BAL", 150, { r: Number.NaN, d: "$9.60", lv: "crit" })], { pd: "$9.60", u: "usd" }),
  feed("OPENCODE GO", [win("H", 55, { lv: "warn" }), win("D", 10)], { st: 1 }),
  feed("CURSOR", []),
  feed("GEMINI", [win("W", 100, { lv: "warn" })], { g: 1 }),
  feed("KIRO", [win("5H", 0, { i: 1, r: Number.NaN }), win("W", 0, { i: 1, r: Number.NaN })]),
  feed("OPENAI", [win("H", 0)]),
  feed("GROK", [win("M", 20), win("5H", 0, { i: 1, r: Number.NaN }), win("W", 88, { lv: "crit" })]),
];

describe("flood cyd layout", () => {
  it("matches the firmware golden table", () => {
    const file = norm(readFileSync(GOLDEN, "utf8"));
    expect(norm(floodCydGolden())).toBe(file);
  });

  it("keeps every mark and text inside its cell", () => {
    const feeds = floodFixture();
    for (const land of [false, true]) {
      const box = cydFaceBox(land);
      for (let n = 1; n <= 8; n += 1) {
        const grid = cydFaceGrid(box, n, FLOOD_GAP);
        for (let i = 0; i < n; i += 1) {
          const cell = cydFaceCell(box, grid, i);
          assertPlanInside(cell, floodCydPlan(cell, feeds[i]));
        }
      }
    }
  });
});

describe("flood cyd preview", () => {
  const specs: ThemeSpec[] = [
    THEME_PRESETS[0],
    COLORWAYS.find((c) => c.key === "meridian-bone") as ThemeSpec,
    COLORWAYS.find((c) => c.key === "flood-volt") as ThemeSpec,
    COLORWAYS.find((c) => c.key === "tessera-riso") as ThemeSpec,
  ];

  function allowed(spec: ThemeSpec): Set<string> {
    const colors = new Set(THEME_ROLES.map((role) => spec[role].toLowerCase()));
    colors.add(unlitColor(spec).toLowerCase());
    return colors;
  }

  it("renders n = 0..8 in both orientations with spec colours only", () => {
    for (const spec of specs) {
      const palette = allowed(spec);
      for (const landscape of [false, true]) {
        for (let n = 0; n <= 8; n += 1) {
          const markup = renderToStaticMarkup(
            createElement(FloodCydFace, { feeds: ROSTER.slice(0, n), spec, landscape, offline: n === 3 }),
          );
          expect(markup).not.toMatch(/NaN|undefined|Infinity/);
          const found = markup.match(/#[0-9a-fA-F]{3,8}/g) ?? [];
          for (const color of found) expect(palette.has(color.toLowerCase())).toBe(true);
        }
      }
    }
  });
});
