import { describe, expect, it } from "vitest";
import { themeFromWire, themeWireHex, THEME_PRESETS, THEME_ROLES } from "@/lib/theme";
import { checkedLabel, meterColumn } from "@/lib/display";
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
  it("fits the whole roster on one screen", async () => {
    const { phoneGrid } = await import("@/lib/display");
    expect(phoneGrid(0, true)).toEqual({ cols: 1, rows: 1, tall: true });
    expect(phoneGrid(3, true)).toEqual({ cols: 3, rows: 1, tall: true });
    expect(phoneGrid(4, true)).toEqual({ cols: 2, rows: 2, tall: false });
    expect(phoneGrid(5, true)).toEqual({ cols: 3, rows: 2, tall: false });
    expect(phoneGrid(8, true)).toEqual({ cols: 4, rows: 2, tall: false });
    // The device payload never carries more than DEVICE_FEEDS_MAX feeds.
    expect(phoneGrid(20, true)).toEqual(phoneGrid(8, true));
    expect(phoneGrid(2, false)).toEqual({ cols: 1, rows: 2, tall: true });
    expect(phoneGrid(5, false)).toEqual({ cols: 2, rows: 3, tall: false });
    for (let n = 1; n <= 8; n++) {
      for (const landscape of [true, false]) {
        const { cols, rows } = phoneGrid(n, landscape);
        expect(cols * rows).toBeGreaterThanOrEqual(n);
      }
    }
  });

  it("drifts within a few pixels and visits every offset", async () => {
    const { burnInOffset, BURN_IN_SHIFT_PX, BURN_IN_STEP_MS } = await import("@/lib/display");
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
