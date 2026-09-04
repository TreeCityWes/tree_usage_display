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

  it("aligns a solitary weekly/monthly meter with the long window of a pair", () => {
    const right = meterColumn([win("5H"), win("W")], 1);
    expect(meterColumn([win("W")], 0)).toEqual(right);
    expect(meterColumn([win("M")], 0)).toEqual(right);
    expect(right).toEqual({ left: 226, width: 90 });
    expect(meterColumn([win("BAL")], 0)).toEqual({ left: 128, width: 188 });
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
