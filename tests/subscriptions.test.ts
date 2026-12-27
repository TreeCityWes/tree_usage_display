import { describe, expect, it } from "vitest";
import { createBackup, restoreBackup } from "@/lib/backup";
import { applyCollectorWindows, buildSnapshots } from "@/lib/quota-core";
import { createDefaultStore, migrateStore } from "@/lib/seed";
import { subscriptionReport } from "@/lib/subscriptions";
import type { HistoryPayload } from "@/lib/types";

const hour = 3600000;
const now = new Date(2026, 11, 28, 10).getTime();

function sample() {
  let store = createDefaultStore(now);
  for (const id of ["claude", "claude-fable", "codex"]) {
    store = applyCollectorWindows(store, id, { week: { code: "W", used: 20, resetAt: now + 160 * hour } }, now);
  }
  store.feeds = store.feeds.map(f => f.id === "claude" ? { ...f, monthlyCents: 2000 } : f);
  const { feeds } = buildSnapshots(store, now, new Set(["claude", "claude-fable", "codex", "openai"]));
  const history: HistoryPayload = {
    from: now - 350 * hour, to: now,
    feeds: feeds.filter(f => f.configured).map(f => ({
      ...f, windows: [{ key: "week", code: "W", resets: [345, 177, 9].map(n => now - n * hour),
        points: Array.from({ length: 351 }, (_, i) => [now - (350 - i) * hour, i % 168 === 5 ? 0 : 20]) }],
    })),
  };
  return { store, feeds, history, report: () => subscriptionReport(store, feeds, history) };
}

describe("subscription review", () => {
  it("counts a shared subscription once, shows missing prices and excludes API feeds", () => {
    const { report, feeds } = sample();
    expect(report()).toMatchObject({ priced: 1, totalCents: 2000, reviewCents: 2000, plans: [
      { label: "Claude", review: true, meters: [{ facts: { cycles: 2, unused: 80 } }, { peak: 20 }] },
      { cents: null, review: true },
    ] });
    expect(JSON.stringify(feeds)).not.toContain("monthlyCents");
  });

  it("never recommends a downgrade from one quiet meter, incomplete coverage or stale readings", () => {
    const { report, history, feeds } = sample();
    const secondary = history.feeds[1].windows[0];
    secondary.points.at(-1)![1] = 100;
    expect(report().plans[0].review).toBe(false);
    expect(report().plans[0].advice).toMatch(/Limit reached/);
    secondary.points.at(-1)![1] = 20;
    secondary.points.splice(210, 12);
    expect(report().plans[0].review).toBe(false);
    feeds.find(f => f.id === "codex")!.stale = true;
    expect(report().plans[1].review).toBe(false);
    expect(report().reviewCents).toBe(0);
  });

  it("requires repeated complete cycles and distinguishes free plans", () => {
    const { report, store, history } = sample();
    history.feeds[0].windows[0].resets.shift();
    store.feeds = store.feeds.map(f => f.id === "codex" ? { ...f, monthlyCents: 0 } : f);
    expect(report().plans[0].review).toBe(false);
    expect(report().priced).toBe(2);
  });

  it("round trips opt-in reports and prices, rejecting malformed cents on restore and migration", () => {
    const { store } = sample();
    const backup = createBackup({ ...store, alertPrefs: { telegramWeekly: true } }, now);
    const restored = restoreBackup(createDefaultStore(now), backup, now).store;
    expect(restored.feeds[0].monthlyCents).toBe(2000);
    expect(restored.alertPrefs?.telegramWeekly).toBe(true);
    backup.feeds[0].monthlyCents = -1;
    expect(() => restoreBackup(store, backup, now)).toThrow(/monthly/);
    store.feeds[0].monthlyCents = -1;
    expect(migrateStore(store, now).feeds[0].monthlyCents).toBeUndefined();
  });
});
