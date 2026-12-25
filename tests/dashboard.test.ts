import { describe, expect, it } from "vitest";
import { ageFeeds, ago, arrange, countdown, demoFeeds, entries, firstToRunOut, freshness, grouped, mainWindow, nextAnswer, tabTitle, windowText } from "@/components/dashboard/glance";
import { DEFAULT_PREFS, parsePrefs } from "@/components/dashboard/prefs";
import { summary } from "@/lib/insights";
import { toDevicePayload } from "@/lib/quotas";
import { createDefaultStore } from "@/lib/seed";
import { SHOWREEL_STEP_MS } from "@/lib/showreel";
import type { FeedSnapshot, WindowKey, WindowSnapshot } from "@/lib/types";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-09T15:00:00Z");

function win(key: WindowKey, code: string, pct: number, leftMs: number, more: Partial<WindowSnapshot> = {}): WindowSnapshot {
  return { key, code, pct, used: pct, limit: 100, remaining: 100 - pct, resetAt: NOW + leftMs, metered: true, level: pct >= 90 ? "crit" : pct >= 70 ? "warn" : "ok", ...more };
}
function feed(id: string, windows: WindowSnapshot[], more: Partial<FeedSnapshot> = {}): FeedSnapshot {
  const at = (key: WindowKey) => windows.find((w) => w.key === key) ?? { ...win(key, "H", 0, 0), metered: false };
  const worst = Math.max(0, ...windows.filter((w) => !w.idle).map((w) => w.pct));
  return {
    id, label: id, short: id, unit: "%", color: "#ffffff", worstPct: worst, level: worst >= 90 ? "crit" : worst >= 70 ? "warn" : "ok", ghost: false, group: "sub",
    configured: true, enabled: true, stale: false, checkedAt: NOW - MIN, source: "codex", windows: { hour: at("hour"), day: at("day"), week: at("week") }, ...more,
  };
}

/** Half a week gone in each: `calm` lasts, `soon` and `sooner` run out, `out` is out. */
const half = 3.5 * DAY;
const calm = feed("calm", [win("week", "W", 30, half)]);
const soon = feed("soon", [win("week", "W", 60, half, { fullAt: NOW + 20 * HOUR })]);
const sooner = feed("sooner", [win("hour", "5H", 40, 2 * HOUR, { fullAt: NOW + HOUR })]);
const out = feed("out", [win("week", "W", 100, DAY)]);
const old = feed("old", [win("week", "W", 99, half)], { stale: true, checkedAt: NOW - DAY });
const dim = feed("dim", [win("week", "W", 100, half)], { ghost: true });
const ids = (list: { feed: FeedSnapshot }[]) => list.map((e) => e.feed.id);

describe("dashboard words", () => {
  it("counts down without rounding up", () => {
    const plain = (ms: number) => countdown(ms).replaceAll(" ", " ");
    expect([30_000, 12.9 * MIN, HOUR, 133 * MIN, 24 * HOUR, 97.9 * HOUR].map(plain)).toEqual(["under 1 min", "12 min", "1 h", "2 h 13 min", "1 d", "4 d 1 h"]);
    expect(countdown(133 * MIN)).not.toContain(" ");
  });

  it("says how old a reading is and who sent it", () => {
    expect([10_000, 3 * MIN, 5 * HOUR, 3 * DAY].map(ago)).toEqual(["just now", "3 min ago", "5 h ago", "3 d ago"]);
    expect(freshness(calm, NOW)).toBe("Checked 1 min ago");
    expect(freshness({ ...calm, from: "Miner" }, NOW)).toBe("Sent by Miner 1 min ago");
    expect(freshness(old, NOW)).toBe("Last reading 24 h ago");
    expect(freshness({ ...calm, checkedAt: undefined }, NOW)).toBe("No reading yet");
    expect(freshness({ ...calm, source: undefined, checkedAt: undefined }, NOW)).toBe("Manual feed");
  });

  it("keeps the honest-dollar rule of the device", () => {
    const balance = win("week", "BAL", 12, 0, { used: 1.2, remaining: 8.8 });
    expect(windowText(calm, balance)).toBe("$8.80 left");
    expect(windowText({ ...calm, unit: "usd" }, win("day", "D", 40, 0, { used: 140 }))).toBe("$140 spent");
    expect(windowText(calm, win("day", "D", 40.4, 0))).toBe("40%");
  });
});

describe("dashboard order", () => {
  const list = entries([dim, calm, old, soon, sooner, out], NOW);

  it("keeps the user's order but puts dimmed feeds last", () => {
    expect(ids(arrange(list, "order", NOW))).toEqual(["calm", "old", "soon", "sooner", "out", "dim"]);
  });
  it("sorts by urgency: out, then the soonest to run out, unknown after the calm ones", () => {
    expect(ids(arrange(list, "urgent", NOW))).toEqual(["out", "sooner", "soon", "calm", "old", "dim"]);
  });
  it("sorts by the soonest reset, feeds without one last", () => {
    const none = feed("none", [win("week", "BAL", 10, 0)]);
    expect(ids(arrange(entries([none, calm, out, sooner], NOW), "reset", NOW))).toEqual(["sooner", "out", "calm", "none"]);
  });
  it("only separates plans from paid feeds when there are both", () => {
    const api = entries([{ ...calm, id: "api", group: "api" }], NOW);
    expect(grouped(list, true)).toHaveLength(1);
    expect(grouped([...api, ...list], true).map((g) => g.title)).toEqual(["Plans", "Paid by use"]);
    expect(grouped([...api, ...list], false)).toHaveLength(1);
  });
  it("lists limits shortest first whatever slot they ride in", () => {
    const [entry] = entries([feed("x", [win("hour", "M", 10, 9 * DAY), win("day", "D", 10, HOUR), win("week", "W", 10, DAY)])], NOW);
    expect(entry.outlook.windows.map((w) => w.code)).toEqual(["D", "W", "M"]);
  });
});

describe("dashboard answers", () => {
  it("names the next feed to run out before one that is out already", () => {
    expect(firstToRunOut(entries([out, soon, sooner], NOW))).toMatchObject({ state: "runs-out", entry: { feed: { id: "sooner" } } });
    expect(firstToRunOut(entries([calm, out], NOW))).toMatchObject({ state: "used-up", entry: { feed: { id: "out" } } });
    expect(firstToRunOut(entries([calm, dim, old], NOW))).toBeNull();
  });
  it("never says nothing is in sight under a headline that says something may run out", () => {
    // Every mix of three windows, from fresh to nearly over and from empty to full.
    const shapes = [0, 4, 22, 45, 71, 92, 100].flatMap((pct) =>
      [0.3, 3, 5, 6.2, 6.8].flatMap((days) => [undefined, NOW + 90 * MIN].map((fullAt, i) => feed(`p${pct}d${days}r${i}`, [win("week", "W", pct, days * DAY, fullAt && pct < 100 ? { fullAt } : {})]))),
    );
    for (let i = 0; i < shapes.length; i += 1) {
      const roster = [shapes[i], shapes[(i * 7 + 3) % shapes.length], shapes[(i * 13 + 5) % shapes.length]];
      const list = entries(roster, NOW);
      const { sentence } = summary(roster, NOW);
      const first = firstToRunOut(list);
      const said = /used up/.test(sentence) ? "used-up" : /may run out/.test(sentence) ? "may-run-out" : /(is|are) on course to run out/.test(sentence) && !/^Nothing/.test(sentence) ? "runs-out" : null;
      // A feed still running leads the card even when the headline opens with one that is out.
      expect([said, said === "used-up" ? "runs-out" : said], sentence).toContain(first?.state ?? null);
      const next = nextAnswer(list, NOW);
      // A plan about to stop is never offered as the comfortable choice.
      if (next.tone === "ok") expect(["lasts", "too-early"]).toContain(list.find((e) => e.feed.id === next.feedId)?.outlook.binding?.state);
    }
  });
  it("names a feed that may run out, without promising a time", () => {
    const rough = feed("rough", [win("week", "W", 25, 6.2 * DAY)]);
    expect(firstToRunOut(entries([calm, rough], NOW))).toMatchObject({ state: "may-run-out", entry: { feed: { id: "rough" } } });
    expect(entries([rough], NOW)[0].outlook.sentence).toContain("too soon to be sure");
    expect(firstToRunOut(entries([rough, out], NOW))?.state).toBe("used-up");
  });
  it("does not call a nearly full limit safe because its time has only just started", () => {
    const early = entries([calm, feed("early", [win("hour", "5H", 96, 4.95 * HOUR)])], NOW);
    expect(firstToRunOut(early)).toMatchObject({ state: "may-run-out", entry: { feed: { id: "early" } }, window: { runsOutAt: null } });
    expect(summary(early.map((e) => e.feed), NOW).sentence).toBe("early may run out early, but it is too soon to be sure.");
    expect(firstToRunOut(entries([calm, feed("fresh", [win("hour", "5H", 5, 4.95 * HOUR)])], NOW))).toBeNull();
  });

  it("suggests a plan with room, else the one that is back first", () => {
    expect(nextAnswer(entries([out, calm], NOW), NOW)).toMatchObject({ feedId: "calm", value: "1.4× even pace", tone: "ok" });
    const later = feed("later", [win("week", "W", 100, 2 * DAY)]);
    expect(nextAnswer(entries([later, out], NOW), NOW)).toMatchObject({ feedId: "out", value: `back in ${countdown(DAY)}` });
    expect(nextAnswer(entries([old], NOW), NOW).feedId).toBeNull();
  });
  it("picks the fullest running window as the feed's number", () => {
    expect(mainWindow(feed("x", [win("hour", "5H", 0, 0, { idle: true }), win("week", "W", 5, DAY)]))?.code).toBe("W");
    expect(mainWindow(feed("x", []))).toBeNull();
  });
  it("puts the most urgent percent in the tab", () => {
    expect(tabTitle(entries([calm, old, dim, soon], NOW), NOW, "live")).toBe("60% soon");
    expect(tabTitle(entries([calm], NOW), NOW, "demo")).toBe("Demo: 30% calm");
    expect(tabTitle(entries([old], NOW), NOW, "live")).toBe("No fresh readings");
    expect(tabTitle(entries([calm], NOW), NOW, "down")).toBe("No connection");
  });
});

describe("dashboard without a server, and in demo mode", () => {
  it("marks readings held too long as stale, but never a manual feed", () => {
    const manual = { ...calm, id: "manual", source: undefined };
    expect(ageFeeds([calm, manual], NOW + 5 * MIN).map((f) => f.stale)).toEqual([false, false]);
    expect(ageFeeds([calm, manual], NOW + 10 * MIN).map((f) => f.stale)).toEqual([true, false]);
  });
  it.each(["showreel", "full"] as const)("shows the %s demo's own numbers", (demoMode) => {
    const store = { ...createDefaultStore(NOW), demo: true, demoMode, demoOrigin: NOW };
    const device = toDevicePayload(store, NOW);
    const feeds = demoFeeds(device, [], NOW);
    expect(feeds.map((f) => Math.round(f.worstPct))).toEqual(device.f.map((f) => f.p));
    for (const [i, f] of feeds.entries()) {
      expect(Object.values(f.windows).filter((w) => w.metered).map((w) => w.code).sort()).toEqual(device.f[i].w.map((w) => w.k).sort());
    }
  });
});

describe("the demo story on the dashboard", () => {
  it.each(["drawer-meters", "classic"])("runs out when the %s screens say so", (face) => {
    const at = NOW + 3 * SHOWREEL_STEP_MS;
    const store = { ...createDefaultStore(NOW), face, demo: true, demoOrigin: NOW };
    const device = toDevicePayload(store, at);
    expect(device.f[0].eta).toBeDefined();
    const feeds = demoFeeds(device, [], at);
    expect(feeds.flatMap((f) => Object.values(f.windows)).flatMap((w) => w.fullAt ?? [])).toEqual([at + 6 * MIN]);
    expect(firstToRunOut(entries(feeds, at))?.entry.feed.id).toBe(device.f[0].id);
  });
});

describe("dashboard preferences", () => {
  it("falls back member by member", () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("{oops")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("[1]")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{"sort":"urgent","density":"huge","preview":false,"keys":"no"}')).toEqual({ ...DEFAULT_PREFS, sort: "urgent", preview: false });
  });
});
