import { expect } from "vitest";
import type { FaceProps } from "@/components/faces/types";
import { groundInk } from "@/components/faces/meridian-tessera-shared";
import { contrastRatio } from "@/lib/contrast";
import { THEME_PRESETS, type ThemeSpec } from "@/lib/theme";
import type { Box } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

/** Content boxes of a phone on its side, upright, and a small phone on its side. */
export const SIZES = [
  [820, 308],
  [366, 762],
  [616, 278],
] as const;

export const win = (k: string, p: number, r: number | undefined = 180, extra: Partial<DeviceWindow> = {}): DeviceWindow => ({
  k, u: p, l: 100, p, lv: p >= 90 ? "crit" : p >= 70 ? "warn" : "ok", ...(r === undefined ? {} : { r }), ...extra,
});
export const idleWin = (k: string): DeviceWindow => ({ k, u: 0, l: 100, p: 0, lv: "ok", i: 1 });
export const feed = (id: string, w: DeviceWindow[], extra: Partial<DeviceFeed> = {}): DeviceFeed => {
  const p = Math.max(0, ...w.filter((x) => x.i !== 1).map((x) => x.p));
  return { id, n: id.toUpperCase(), u: "%", p, lv: p >= 90 ? "crit" : p >= 70 ? "warn" : "ok", g: 0, wa: 70, ca: 90, w, ...extra };
};

/** Eight feeds that between them are in every state a face must draw. */
export const EVERY_STATE: DeviceFeed[] = [
  feed("opencode", [win("5H", 100, 133), win("W", 88, 2000), win("M", 120, 14000)]),
  feed("claude", [win("5H", 62, 161), win("W", 48, 5861)], { eta: "FULL ~3:40PM" }),
  feed("openai", [win("BAL", 41, undefined, { d: "$8.85" })], { pd: "$8.85" }),
  feed("kimi", [idleWin("5H")]),
  feed("nightly", [win("H", 0, 41), win("D", 40, 1421), win("W", 61, 10061)], { n: "NIGHTLY BUILD MINUTES" }),
  feed("grok-sub", [win("W", 95, 8261)], { st: 1, age: 42 }),
  feed("zai", [win("5H", 91, 100)], { g: 1 }),
  feed("cursor", []),
];

export function faceProps(partial: Partial<FaceProps> & { feeds: readonly DeviceFeed[] }): FaceProps {
  return { spec: THEME_PRESETS[0], width: 820, height: 308, offline: false, ambient: "off", motion: { snap: true, selfTest: false, startAt: null }, fontEpoch: 1, ...partial };
}

export function expectApart(boxes: readonly Box[]) {
  for (let a = 0; a < boxes.length; a += 1) {
    for (let b = a + 1; b < boxes.length; b += 1) {
      const x = Math.min(boxes[a].x + boxes[a].w, boxes[b].x + boxes[b].w) - Math.max(boxes[a].x, boxes[b].x);
      const y = Math.min(boxes[a].y + boxes[a].h, boxes[b].y + boxes[b].h) - Math.max(boxes[a].y, boxes[b].y);
      expect(x > 0.5 && y > 0.5, `boxes ${a} and ${b} overlap`).toBe(false);
    }
  }
}

export function expectInside(outer: Box, box: Box, label = "") {
  expect(box.w, label).toBeGreaterThan(0);
  expect(box.h, label).toBeGreaterThan(0);
  expect(box.x, label).toBeGreaterThanOrEqual(outer.x - 0.5);
  expect(box.y, label).toBeGreaterThanOrEqual(outer.y - 0.5);
  expect(box.x + box.w, label).toBeLessThanOrEqual(outer.x + outer.w + 0.5);
  expect(box.y + box.h, label).toBeLessThanOrEqual(outer.y + outer.h + 0.5);
}

/** Every small-text ink these faces derive reads on both grounds. */
export function expectReadable(spec: ThemeSpec) {
  for (const role of ["text", "dim", "glow", "accent", "warn", "crit"] as const) {
    for (const ground of [spec.bg, spec.panel]) {
      expect(contrastRatio(groundInk(spec, spec[role]), ground), `${spec.key} ${role} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  }
}
