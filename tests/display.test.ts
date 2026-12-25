import { describe, expect, it } from "vitest";
import { themeFromWire, themeWireHex, THEME_PRESETS, THEME_ROLES } from "@/lib/theme";
import { checkedLabel, displayScale, meterColumn } from "@/lib/display";
import { toDevicePayload, toSnapshot } from "@/lib/quotas";
import { createDefaultStore } from "@/lib/seed";
import type { DeviceWindow } from "@/lib/types";

const win = (k: string): DeviceWindow => ({ k, u: 10, l: 100, p: 10, lv: "ok", r: 90 });

describe("display protocol", () => {
  it("round-trips every palette through the actual firmware wire format", () => {
    for (const theme of THEME_PRESETS) {
      const colors = Object.fromEntries(THEME_ROLES.map(role => [role, theme[role]]));
      expect(themeFromWire(themeWireHex(theme))).toMatchObject(colors);
    }
    expect(themeFromWire("#abcdef broken").bg).toBe("#abcdef");
    expect(themeFromWire("broken").bg).toBe(THEME_PRESETS[0].bg);
  });

  it("uses the full meter area for one tracker and splits it for a pair", () => {
    for (const code of ["W", "M", "5H", "BAL"]) {
      expect(meterColumn([win(code)], 0)).toEqual({ left: 128, width: 188 });
    }
    expect(meterColumn([win("5H"), win("W")], 0)).toEqual({ left: 128, width: 90 });
    expect(meterColumn([win("5H"), win("W")], 1)).toEqual({ left: 226, width: 90 });
  });

  it("ages the last successful result even when a later collection ran", () => {
    const now = 1_800_000_000_000;
    const store = createDefaultStore(now);
    store.collectors = { firstRunAt: now - 600000, lastRunAt: now, okAt: { codex: now - 300000 } };
    expect(toSnapshot(store, now).feeds.find(f => f.id === "codex")?.checkedAt).toBe(now - 300000);
    expect(toDevicePayload(store, now).f.find(f => f.id === "codex")?.age).toBe(5);
    expect(toDevicePayload(store, now).f.find(f => f.id === "claude")?.age).toBeUndefined();
    expect(checkedLabel(5)).toBe("CHECKED 5M AGO");
    expect(checkedLabel()).toBe("NOT CHECKED");
  });
});

describe("phone display", () => {
  it("drifts ±8 px on a 3×3 walk, one step every 2 min, and visits every offset", async () => {
    const { burnInOffset, displayScale, BURN_IN_SHIFT_PX, BURN_IN_STEP_MS } = await import("@/lib/display");
    expect(BURN_IN_SHIFT_PX).toBe(8);
    expect(BURN_IN_STEP_MS).toBe(120_000);
    const seen = new Set<string>();
    for (let step = 0; step < 9; step++) {
      const { x, y } = burnInOffset(step * BURN_IN_STEP_MS + 1);
      expect(Math.abs(x)).toBeLessThanOrEqual(BURN_IN_SHIFT_PX);
      expect(Math.abs(y)).toBeLessThanOrEqual(BURN_IN_SHIFT_PX);
      seen.add(`${x},${y}`);
    }
    expect(seen.size).toBe(9);
    // Steady within one step.
    expect(burnInOffset(5)).toEqual(burnInOffset(BURN_IN_STEP_MS - 1));
  });
});

describe("displayScale", () => {
  it("leaves phones alone, either way up", () => {
    for (const [w, h] of [[390, 844], [844, 390], [932, 430], [360, 640], [0, 0]]) expect(displayScale(w, h)).toBe(1);
  });
  it("enlarges bigger screens, but never leaves a face less room than a phone has", () => {
    for (const [w, h] of [[1024, 768], [768, 1024], [1280, 800], [1920, 1080]]) {
      const k = displayScale(w, h);
      expect(k).toBeGreaterThan(1.3);
      expect(Math.max(w, h) / k).toBeGreaterThanOrEqual(719.9);
      expect(Math.min(w, h) / k).toBeGreaterThanOrEqual(439.9);
    }
    expect(displayScale(3840, 2160)).toBe(3);
  });
});
