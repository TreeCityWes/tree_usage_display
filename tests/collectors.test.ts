import { describe, expect, it } from "vitest";
import { parseKimiCodeUsages } from "@/lib/collectors/kimi";
import { applyCollectorWindows } from "@/lib/quotas";
import { migrateStore } from "@/lib/seed";
import type { Store } from "@/lib/types";

describe("parseKimiCodeUsages", () => {
  it("maps weekly usage and the 5-hour window", () => {
    const windows = parseKimiCodeUsages({
      usage: { limit: "100", used: "26", remaining: "74", resetTime: "2026-08-11T15:53:05.519605Z" },
      limits: [
        {
          window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
          detail: { limit: "100", used: "27", remaining: "73", resetTime: "2026-08-08T14:53:05.519605Z" },
        },
      ],
    });
    expect(windows.hour?.used).toBe(27);
    expect(windows.week?.used).toBe(26);
    expect(windows.day).toBeUndefined();
    expect(windows.hour?.resetAt).toBe(Date.parse("2026-08-08T14:53:05.519605Z"));
  });

  it("derives percent from remaining when used is omitted", () => {
    const windows = parseKimiCodeUsages({
      usage: { limit: "100", remaining: "67", resetTime: "2026-03-08T09:20:45.248979Z" },
      limits: [],
    });
    expect(windows.week?.used).toBe(33);
  });
});

describe("applyCollectorWindows", () => {
  it("zeros windows the adapter did not send so stale seed data cannot linger", () => {
    const store: Store = {
      simulate: false,
      pollIntervalMs: 8000,
      autoFocus: true,
      focusedFeedId: "openai",
      feeds: [
        {
          id: "openai",
          label: "OpenAI API",
          short: "OPENAI",
          unit: "usd",
          color: "#ffd27a",
          limits: { hour: 5, day: 20, week: 80 },
          burnPerMinute: 0,
          source: "openai",
        },
      ],
      state: {
        openai: {
          windows: {
            hour: { used: 3, startedAt: 1 },
            day: { used: 9, startedAt: 1 },
            week: { used: 9, startedAt: 1 },
          },
        },
      },
      lastTickAt: 1,
    };
    const next = applyCollectorWindows(store, "openai", { day: { used: 0.4 }, week: { used: 1.2 } }, 2);
    expect(next.state.openai.windows.hour.used).toBe(0);
    expect(next.state.openai.windows.day.used).toBe(0.4);
    expect(next.state.openai.windows.week.used).toBe(1.2);
  });
});

describe("migrateStore", () => {
  it("converts a leftover Kimi USD feed to Code percent meters", () => {
    const store: Store = {
      simulate: false,
      pollIntervalMs: 8000,
      autoFocus: true,
      focusedFeedId: "kimi",
      feeds: [
        {
          id: "kimi",
          label: "Kimi",
          short: "KIMI",
          unit: "usd",
          color: "#ffb347",
          limits: { hour: 10, day: 25, week: 50 },
          burnPerMinute: 0,
          source: "kimi",
        },
      ],
      state: {
        kimi: {
          windows: {
            hour: { used: 10, startedAt: 1 },
            day: { used: 25, startedAt: 1 },
            week: { used: 50, startedAt: 1 },
          },
        },
      },
      lastTickAt: 1,
    };
    const next = migrateStore(store, 2);
    expect(next.feeds[0].unit).toBe("%");
    expect(next.feeds[0].limits).toEqual({ hour: 100, day: 100, week: 100 });
  });
});
