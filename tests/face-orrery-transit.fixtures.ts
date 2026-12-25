import { expect } from "vitest";
import { THEME_ROLES, type ThemeSpec } from "@/lib/theme";
import type { Box } from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

export const win = (k: string, p: number, lv: AlertLevel = "ok", r?: number, d?: string): DeviceWindow => ({ k, u: p, l: 100, p, lv, ...(r === undefined ? {} : { r }), ...(d ? { d } : {}) });
export const idle = (k: string): DeviceWindow => ({ k, u: 0, l: 100, p: 0, lv: "ok", i: 1 });
export function feed(id: string, w: DeviceWindow[], extra: Partial<DeviceFeed> = {}): DeviceFeed {
  const worst = w.filter((x) => x.i !== 1).reduce<DeviceWindow | undefined>((a, b) => (!a || b.p > a.p ? b : a), undefined);
  return { id, n: id.toUpperCase(), u: "%", p: worst?.p ?? 0, lv: worst?.lv ?? "ok", g: 0, wa: 70, ca: 90, w, ...extra };
}

/** Eight live plans, one per kind of window. */
export const ROSTER: DeviceFeed[] = [
  feed("claude", [win("5H", 62, "ok", 134), win("W", 48, "ok", 5860)]),
  feed("fable", [win("W", 83, "warn", 2860)], { eta: "FULL ~2:35AM" }),
  feed("codex", [win("5H", 18, "ok", 220), win("W", 94, "crit", 2860)]),
  feed("cursor", [win("M", 37, "ok", 20000)]),
  feed("openai", [win("BAL", 48, "ok", undefined, "$24.10")], { u: "usd", pd: "$24.10" }),
  feed("opencode", [win("5H", 12, "ok", 250), win("W", 33, "ok", 5000), win("M", 51, "ok", 30000)]),
  feed("grok", [win("W", 0, "ok", 10080)]),
  feed("kimi", [win("5H", 100, "crit", 40)]),
];
/** Eight awkward ones. */
export const EDGES: DeviceFeed[] = [
  feed("waiting", []),
  feed("stale", [win("5H", 66, "ok", 100)], { st: 1 }),
  feed("ghost", [win("W", 81, "warn", 900)], { g: 1 }),
  feed("idle", [idle("5H"), win("W", 44, "ok", 2000)]),
  feed("all-idle", [idle("5H")]),
  feed("over", [win("5H", 140, "crit", 30), win("W", 1250, "crit", 400)], { wa: 50, ca: 80, eta: "FULL NOW" }),
  feed("antigravity third party models", [win("SPRINT", 30, "ok", 500)]),
  feed("odd", [win("5H", Number.NaN, "ok", 900)], { wa: 95, ca: 100 }),
];

/** Content boxes: 844x390, 640x360, a tablet, then portrait phones. */
export const SIZES: [number, number][] = [[820, 311], [616, 281], [1400, 900], [366, 765], [336, 560]];

export const inside = (b: Box, w: number, h: number) => b.x >= -0.01 && b.y >= -0.01 && b.x + b.w <= w + 0.01 && b.y + b.h <= h + 0.01;
export const overlaps = (a: Box, b: Box) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;
export const BAD = /NaN|undefined|Infinity/;

/** Every colour in the markup is a role, or one of `derived`. */
export function expectRoleColours(html: string, spec: ThemeSpec, derived: string[]) {
  const allowed = new Set([...THEME_ROLES.map((r) => spec[r]), ...derived].map((c) => c.toLowerCase()));
  const found = html.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
  expect(found.length).toBeGreaterThan(0);
  for (const c of found) expect(allowed.has(c.toLowerCase()), `${c} in ${spec.key}`).toBe(true);
  expect(html).not.toMatch(/rgba?\(|hsla?\(/);
}
