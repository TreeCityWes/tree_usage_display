import { describe, expect, it } from "vitest";
import { entries, screenOrder } from "@/components/dashboard/glance";
import { pill } from "@/components/insights/outlook";
import { etaForms, etaParts, etaSentence, shortNote } from "@/lib/faces/plain-words";
import { bestToUse, summary } from "@/lib/insights";
import { countAlerts as phoneAlerts } from "@/lib/phone-chrome";
import { applyCollectorWindows, toDevicePayload, toSnapshot, type CollectorWindowPatch } from "@/lib/quotas";
import { createDefaultStore } from "@/lib/seed";
import type { FeedSource, Store, WindowKey } from "@/lib/types";

const NOW = new Date(2026, 11, 16, 12).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type Windows = Partial<Record<WindowKey, CollectorWindowPatch>>;

function store(readings: Partial<Record<FeedSource, Windows>>): { store: Store; on: Set<FeedSource> } {
  let s = createDefaultStore(NOW);
  for (const [source, windows] of Object.entries(readings)) s = applyCollectorWindows(s, source, windows, NOW);
  const okAt = Object.fromEntries(Object.keys(readings).map((k) => [k, NOW]));
  return { store: { ...s, collectors: { firstRunAt: NOW, lastRunAt: NOW, okAt } }, on: new Set(Object.keys(readings) as FeedSource[]) };
}
const week = (used: number, left: number): CollectorWindowPatch => ({ used, resetAt: NOW + left, code: "W" });

describe("one forecast for every screen", () => {
  it("warns on the displays whenever the dashboard says a feed runs out", () => {
    // 38% used with a fifth of the week gone: green by level, but out days early.
    const { store: s, on } = store({ "grok-sub": { week: week(38, 5.6 * DAY) }, claude: { week: week(20, 2 * DAY) } });
    const snapshot = toSnapshot(s, NOW, on);
    const [grok] = snapshot.device.f.filter((f) => f.id === "grok-sub");
    expect(grok.lv).toBe("ok");
    expect(grok.eta).toMatch(/^OUT ~/);
    expect(snapshot.device.a).toBe(1);
    expect(phoneAlerts(snapshot.device.f)).toBe(1);
    expect(summary(snapshot.feeds.filter((f) => f.configured), NOW).sentence).toMatch(/^SuperGrok.* is on course to run out/);
  });

  it("names the window when the time is not the fullest one's", () => {
    const { store: s, on } = store({ opencode: { hour: { used: 61, resetAt: NOW + HOUR, code: "5H" }, week: { used: 57, resetAt: NOW + 17 * DAY, code: "M" } } });
    const { eta } = toDevicePayload(s, NOW, on).f[0];
    expect(eta).toMatch(/^M OUT ~/);
    expect(eta!.length).toBeLessThanOrEqual(17);
  });

  it("gives a second limit that runs out a time of its own", () => {
    const { store: s, on } = store({ opencode: { hour: { used: 80, resetAt: NOW + 2.5 * HOUR, code: "5H" }, week: { used: 57, resetAt: NOW + 17 * DAY, code: "M" } } });
    const [feed] = toDevicePayload(s, NOW, on).f;
    expect(feed.eta).toMatch(/^OUT ~/);
    const [hour, month] = feed.w;
    // `eta` speaks for the first; only the other needs its own.
    expect(hour.o).toBeUndefined();
    expect(month.o).toMatch(/^OUT ~/);
    expect(month.lv).not.toBe("ok");
    expect(month.r).toBeGreaterThan(0);
  });

  it("sends no reset for an old reading whose reset has passed", () => {
    const { store: s, on } = store({ claude: { week: week(20, HOUR) } });
    const later = toDevicePayload(s, NOW + 2 * HOUR, on).f[0];
    expect(later.st).toBe(1);
    expect(later.w[0].r).toBeUndefined();
    expect(later.w[0].o).toBeUndefined();
  });
});

describe("a forecast with its window", () => {
  it("reads in words", () => {
    expect(etaParts("M OUT ~THU 12AM")).toEqual({ window: "M", day: "Thu", clock: "12", half: "AM" });
    expect(etaForms("M OUT ~THU 12AM")).toEqual(["Month out about Thu 12AM", "M out ~Thu 12AM"]);
    expect(etaSentence("5H OUT ~3:40PM")).toBe("At this pace, 5-hour limit out around 3:40 pm");
  });
  it("never loses the window when it is cut short", () => {
    expect(shortNote("M OUT ~THU 12AM")).toBe("M ~THU 12AM");
    expect(shortNote("OUT ~3:40PM")).toBe("~3:40PM");
    expect(shortNote("RESET 3D 2H")).toBe("3D 2H");
  });
});

describe("the dashboard's words", () => {
  it("shows the share left of the limit the sentence names", () => {
    const { store: s, on } = store({
      codex: { hour: { used: 36, resetAt: NOW + 4.5 * HOUR, code: "5H" }, week: week(76, 5 * HOUR) },
    });
    const [best] = bestToUse(toSnapshot(s, NOW, on).feeds, NOW);
    expect(best.reason).toContain(`${Math.round(best.left)}% of the ${best.limit} limit`);
  });

  it("says how soon in the badge, and keeps red for the next day", () => {
    const at = (used: number, left: number) => {
      const { store: s, on } = store({ claude: { week: week(used, left) } });
      const [{ outlook }] = entries(toSnapshot(s, NOW, on).feeds.filter((f) => f.configured), NOW);
      return pill(outlook, NOW);
    };
    expect(at(95, 3 * DAY)).toEqual({ state: "crit", word: "Out in 5 h" });
    expect(at(60, 4 * DAY).word).toBe("Out Friday");
    expect(at(60, 4 * DAY).state).toBe("warn");
  });

  it("does not call a feed at half its limit close to it", () => {
    const { store: s, on } = store({ claude: { week: week(52, 3.1 * DAY) } });
    const { level, sentence } = summary(toSnapshot(s, NOW, on).feeds.filter((f) => f.configured), NOW);
    expect(level).toBe("ok");
    expect(sentence).toMatch(/^Nothing is set to run out early, but Claude will only just last: about 93% used by /);
  });

  it("lists feeds in the displays' order", () => {
    const { store: s, on } = store({ "grok-sub": { week: week(10, DAY) }, claude: { hour: { used: 5, resetAt: NOW + HOUR, code: "5H" }, week: week(10, DAY) }, opencode: { hour: { used: 5, resetAt: NOW + HOUR, code: "5H" } } });
    const snapshot = toSnapshot(s, NOW, on);
    const shown = screenOrder(snapshot.feeds.filter((f) => f.configured), snapshot.device).map((f) => f.id);
    expect(shown).toEqual(snapshot.device.f.map((f) => f.id));
  });
});
