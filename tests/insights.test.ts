import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  aroundWords,
  bestToUse,
  dailyBudget,
  dailyBudgetText,
  clockWords,
  durationWords,
  feedOutlook,
  screenTone,
  summary,
  upcomingResets,
  whenWords,
  windowOutlook,
  windowStart,
  windowTone,
} from "@/lib/insights";
import { applyCollectorWindows, buildSnapshots, formatEta } from "@/lib/quotas";
import { createDefaultStore } from "@/lib/seed";
import type { FeedSnapshot, WindowKey, WindowSnapshot } from "@/lib/types";

const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/New_York";
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Wednesday, 10:00 AM in New York. */
const NOW = Date.parse("2026-12-09T15:00:00Z");

function win(key: WindowKey, code: string, pct: number, leftMs: number, more: Partial<WindowSnapshot> = {}): WindowSnapshot {
  const whole = Math.round(pct);
  return {
    key, code, pct, used: pct, limit: 100, remaining: 100 - pct, resetAt: NOW + leftMs, metered: true,
    level: whole >= 90 ? "crit" : whole >= 70 ? "warn" : "ok", ...more,
  };
}
const off = (key: WindowKey): WindowSnapshot => ({ ...win(key, "H", 0, 0), metered: false });

function feed(id: string, windows: WindowSnapshot[], more: Partial<FeedSnapshot> = {}): FeedSnapshot {
  const at = (key: WindowKey) => windows.find((w) => w.key === key) ?? off(key);
  return {
    id, label: id, short: id.toUpperCase(), unit: "%", color: "#ffffff", worstPct: 0, level: "ok", ghost: false, group: "sub",
    configured: true, enabled: true, stale: false, checkedAt: NOW - 60_000,
    windows: { hour: at("hour"), day: at("day"), week: at("week") }, ...more,
  };
}
const look = (w: WindowSnapshot, more: Partial<FeedSnapshot> = {}, now = NOW) => windowOutlook(feed("x", [w], more), w, now);

describe("words", () => {
  it("names durations", () => {
    expect([1, 45, 59, 60, 89, 300].map((m) => durationWords(m * 60_000))).toEqual(["a minute", "45 minutes", "59 minutes", "an hour", "an hour", "five hours"]);
    expect([35, 36, 47, 72, 24 * 12].map((h) => durationWords(h * HOUR))).toEqual(["35 hours", "two days", "two days", "three days", "12 days"]);
  });

  it("names times by local day", () => {
    expect(clockWords(NOW)).toBe("10 AM");
    expect(whenWords(NOW + 100 * 60_000, NOW)).toBe("at 11:40 AM");
    expect(whenWords(NOW + 14 * HOUR, NOW)).toBe("tomorrow at 12 AM");
    expect(whenWords(NOW + 2 * DAY + 5 * HOUR, NOW)).toBe("Friday at 3 PM");
    expect(whenWords(NOW + 7 * DAY, NOW)).toBe("December 16 at 10 AM");
    expect(whenWords(NOW - DAY, NOW)).toBe("yesterday at 10 AM");
  });

  it("rounds estimates without moving them to another day", () => {
    expect(aroundWords(NOW + 100 * 60_000 + 59_000, NOW)).toBe("around 11:40 AM");
    expect(aroundWords(NOW + 2 * DAY + 4.7 * HOUR, NOW)).toBe("Friday around 3 PM");
    expect(aroundWords(NOW + 2 * DAY + 13.7 * HOUR, NOW)).toBe("late Friday");
    expect(aroundWords(NOW + 2 * DAY + 14.2 * HOUR, NOW)).toBe("early Saturday");
  });

  it("counts calendar days across both clock changes", () => {
    // 11:30 PM the day before clocks go forward; 23.5 hours later it is already two dates on.
    const spring = Date.parse("2027-03-14T04:30:00Z");
    expect(whenWords(spring + 23.5 * HOUR, spring)).toBe("Monday at 12 AM");
    // 12:30 AM on the 25-hour day; 24 hours later is still the same date.
    const autumn = Date.parse("2026-11-01T04:30:00Z");
    expect(whenWords(autumn + 24 * HOUR, autumn)).toBe("at 11:30 PM");
    // The hour that happens twice.
    expect(aroundWords(Date.parse("2026-11-01T06:10:00Z"), autumn)).toBe("around 1:10 AM");
  });
});

describe("windowStart", () => {
  it("uses the real length of each meter", () => {
    expect(NOW - windowStart("hour", "5H", NOW)!).toBe(5 * HOUR);
    expect(NOW - windowStart("hour", "H", NOW)!).toBe(HOUR);
    expect(NOW - windowStart("day", "D", NOW)!).toBe(DAY);
    expect(NOW - windowStart("day", "W", NOW)!).toBe(7 * DAY);
    expect(windowStart("week", "Q", NOW)).toBeNull();
  });
  it("goes back one calendar month, whatever its length", () => {
    const start = (iso: string) => new Date(windowStart("week", "M", Date.parse(iso))!).toISOString().slice(0, 10);
    expect(start("2026-03-01T00:00:00Z")).toBe("2026-02-01");
    expect(start("2026-03-31T00:00:00Z")).toBe("2026-02-28");
    expect(start("2027-01-15T00:00:00Z")).toBe("2026-12-15");
  });
});

describe("windowOutlook", () => {
  it("projects the average since the window started", () => {
    // Half of the week gone, 30% used: 60% at the reset.
    const w = look(win("week", "W", 30, 3.5 * DAY));
    expect(w).toMatchObject({ state: "lasts", level: "ok", confidence: "high", basis: "average", elapsed: 0.5, runsOutAt: null });
    expect(w.pace).toBeCloseTo(-20);
    expect(w.projected).toBeCloseTo(60);
  });

  it("says when it runs out", () => {
    // 4 days gone, 80% used: 20% a day, so one more day; the reset is three days away.
    const w = look(win("week", "W", 80, 3 * DAY));
    expect(w.state).toBe("runs-out");
    expect(w.runsOutAt).toBeCloseTo(NOW + DAY, -3);
    expect(w.projected).toBeCloseTo(140);
    // Red is for what stops you within a day.
    expect(w.level).toBe("warn");
    expect(look(win("week", "W", 90, 3 * DAY)).level).toBe("crit");
  });

  it("takes the time the screens show when there is one", () => {
    const w = look(win("week", "W", 40, 3.5 * DAY, { fullAt: NOW + 2 * HOUR }));
    expect(w).toMatchObject({ state: "runs-out", basis: "recent", runsOutAt: NOW + 2 * HOUR, confidence: "low", level: "warn" });
    // 60 points in 2 hours is 30 an hour, for 84 hours.
    expect(w.projected).toBeCloseTo(40 + 2520);
    // The average agrees here, so the same time is worth more.
    expect(look(win("week", "W", 60, 3.5 * DAY, { fullAt: NOW + 2 * HOUR }))).toMatchObject({ confidence: "high", level: "crit" });
    // A time already gone by says nothing.
    expect(look(win("week", "W", 40, 3.5 * DAY, { fullAt: NOW - 1 })).basis).toBe("average");
  });

  it("does not stretch a busy half hour over the rest of a long limit", () => {
    // A real one: 3% used five hours into the week, and a burst that would have filled it by the next evening.
    expect(look(win("week", "W", 3, 7 * DAY - 5.4 * HOUR, { fullAt: NOW + 23 * HOUR }))).toMatchObject({ state: "too-early", runsOutAt: null, level: "ok" });
    // The day after, at 50%, the average carries the warning.
    const next = look(win("week", "W", 50, 7 * DAY - 25.4 * HOUR, { fullAt: NOW + 8 * HOUR }));
    expect(next).toMatchObject({ state: "runs-out", basis: "average", confidence: "medium" });
    expect(next.runsOutAt).toBeCloseTo(NOW + 25.4 * HOUR, -3);
    // Limits of a day or less still follow the half hour, however far it reaches.
    expect(look(win("hour", "5H", 20, 4.5 * HOUR, { fullAt: NOW + 4 * HOUR })).basis).toBe("recent");
  });

  it("does not judge a window that has just reset", () => {
    expect(look(win("week", "W", 3, 7 * DAY - 3 * HOUR))).toMatchObject({ state: "too-early", level: "ok", projected: null, confidence: "none" });
    // 8% six minutes into an hour is one request, not a pace.
    expect(look(win("hour", "H", 8, 54 * 60_000)).state).toBe("too-early");
    expect(look(win("hour", "H", 8, 50 * 60_000)).state).toBe("lasts");
    // A month of 31 days never counts as more than whole.
    expect(look({ ...win("week", "M", 1, 0), resetAt: NOW + 31 * DAY })).toMatchObject({ state: "too-early", elapsed: 0 });
  });

  it("handles a limit that is used up, also when it only prints as 100%", () => {
    expect(look(win("week", "W", 100, DAY))).toMatchObject({ state: "used-up", level: "crit", projected: null, runsOutAt: null });
    expect(look(win("week", "W", 99.6, DAY)).state).toBe("used-up");
    expect(look(win("week", "W", 99.4, DAY / 100)).state).toBe("lasts");
  });

  it("keeps a critical reading at a warning, and calms a warning that will last", () => {
    expect(look(win("hour", "5H", 92, 10 * 60_000))).toMatchObject({ state: "lasts", level: "warn" });
    expect(look(win("hour", "5H", 75, 10 * 60_000))).toMatchObject({ state: "lasts", level: "ok" });
  });

  it("says unknown rather than guess", () => {
    const cases: [WindowSnapshot, Partial<FeedSnapshot>][] = [
      [win("week", "W", 40, DAY), { stale: true }],
      [win("week", "W", 40, DAY, { noReset: true }), {}],
      [win("week", "Q", 40, DAY), {}],
      [win("week", "W", 40, -1), {}],
      [win("week", "W", 40, DAY, { metered: false }), {}],
    ];
    for (const [w, more] of cases) {
      const o = look(w, more);
      expect(o).toMatchObject({ state: "unknown", level: "unknown", projected: null, runsOutAt: null, confidence: "none" });
      expect(o.reason).toBeTruthy();
    }
    // Still worth a warning when the reading itself is critical.
    expect(look(win("week", "W", 95, DAY, { noReset: true })).level).toBe("warn");
  });

  it("has no pace for a balance or an idle window", () => {
    expect(look(win("week", "BAL", 40, DAY, { noReset: true }))).toMatchObject({ state: "balance", resetAt: null, projected: null });
    expect(look(win("hour", "5H", 0, 0, { idle: true }))).toMatchObject({ state: "idle", pct: 0, resetAt: null, level: "ok" });
  });

  it("holds its invariants everywhere", () => {
    for (const code of ["5H", "W", "M"] as const) {
      const key = code === "5H" ? "hour" : "week";
      const length = { "5H": 5 * HOUR, W: 7 * DAY, M: 30 * DAY }[code];
      for (let used = 0; used <= 100; used += 4) {
        for (let left = 0.01; left < 1; left += 0.07) {
          const o = look(win(key, code, used, left * length));
          if (o.projected !== null) expect(o.projected).toBeGreaterThanOrEqual(used - 1e-9);
          expect(o.runsOutAt !== null).toBe(o.state === "runs-out");
          if (o.runsOutAt !== null) {
            expect(o.runsOutAt).toBeGreaterThanOrEqual(NOW);
            expect(o.runsOutAt).toBeLessThan(o.resetAt!);
            // Carrying on at the average since the start lands on exactly 100% then.
            const start = o.resetAt! - (o.resetAt! - NOW) / (1 - o.elapsed!);
            expect((used / (NOW - start)) * (o.runsOutAt - start)).toBeCloseTo(100, 5);
          }
        }
      }
    }
  });
});

describe("feedOutlook", () => {
  it("writes the sentence for the window that binds", () => {
    // Weekly: started Saturday, 4.2 days gone at 65%.
    const elapsed = 4.2 * DAY;
    const f = feed("Claude", [win("hour", "5H", 20, 2 * HOUR), win("week", "W", 65, 7 * DAY - elapsed)]);
    const o = feedOutlook(f, NOW);
    const out = NOW - elapsed + elapsed / 0.65;
    expect(o.binding?.code).toBe("W");
    expect(o.binding?.runsOutAt).toBeCloseTo(out, -3);
    expect(new Date(out).toString()).toContain("Fri Dec 11 2026 16:16");
    expect(o.sentence).toBe("At this pace the weekly limit runs out Friday around 4 PM, 13 hours before it resets.");
    expect(o.windows.map((w) => w.code)).toEqual(["5H", "W"]);
  });

  it("agrees with the ETA on the screens", () => {
    let store = createDefaultStore(NOW - DAY);
    for (let i = 10; i >= 0; i -= 1) {
      const t = NOW - i * 3 * 60_000;
      store = applyCollectorWindows(store, "claude", { hour: { used: 60 - i, resetAt: NOW + 3 * HOUR, code: "5H" }, week: { used: 40, resetAt: NOW + 3 * DAY, code: "W" } }, t);
    }
    const snap = buildSnapshots(store, NOW).feeds.find((f) => f.id === "claude")!;
    // One point every 3 minutes, 40 to go.
    expect(snap.windows.hour.fullAt).toBe(NOW + 2 * HOUR);
    expect(snap.eta).toBe(formatEta(NOW + 2 * HOUR));
    expect(snap.eta).toBe("OUT ~12:00PM");
    const o = feedOutlook(snap, NOW);
    expect(o.sentence).toBe("At the current rate the 5-hour limit runs out around 12 PM, an hour before it resets.");
    expect(snap).toMatchObject({ source: "claude", warnAt: 70, critAt: 90 });
    expect(snap.windows.week.fullAt).toBeUndefined();
  });

  it("marks a reset time the provider did not give", () => {
    const store = applyCollectorWindows(createDefaultStore(NOW), "claude", { week: { used: 40, code: "W" } }, NOW);
    const snap = buildSnapshots(store, NOW).feeds.find((f) => f.id === "claude")!;
    expect(snap.windows.week.noReset).toBe(true);
    expect(snap.windows.hour.noReset).toBeUndefined();
    expect(feedOutlook(snap, NOW).sentence).toBe("40% of the weekly limit is used, but the pace is unknown because the provider gives no reset time.");
  });

  it("covers every other state in plain words", () => {
    const say = (w: WindowSnapshot[], more: Partial<FeedSnapshot> = {}) => feedOutlook(feed("x", w, more), NOW).sentence;
    expect(say([win("week", "W", 100, 2 * DAY + 5 * HOUR), win("hour", "5H", 100, HOUR)])).toBe("The weekly limit is used up until it resets Friday at 3 PM.");
    expect(say([win("week", "W", 30, 3.5 * DAY)])).toBe("At this pace the weekly limit lasts, with about 60% used when it resets Saturday at 10 PM.");
    expect(say([win("week", "W", 48, 3.5 * DAY)])).toContain("only just lasts, with about 96% used");
    expect(say([win("week", "W", 0, 3.5 * DAY)])).toBe("Nothing of the weekly limit is used yet, and it resets Saturday at 10 PM.");
    expect(say([win("week", "W", 1, 6.9 * DAY)])).toBe("The weekly limit has only just started over, so it is too early to judge the pace.");
    expect(say([win("week", "W", 71, 6.9 * DAY)])).toBe("71% of the weekly limit is used already, and it has only just started over.");
    expect(look(win("week", "W", 71, 6.9 * DAY)).level).toBe("warn");
    expect(say([win("week", "BAL", 40, 0)])).toBe("60% of the balance is left, and a balance never resets.");
    expect(say([win("hour", "5H", 0, 0, { idle: true })])).toBe("The 5-hour limit is not running and starts with your next use.");
    expect(say([win("week", "W", 10, DAY)], { stale: true, checkedAt: NOW - 3 * HOUR })).toBe("The last reading came today at 7 AM, so the pace is unknown.");
    expect(say([win("week", "W", 10, DAY)], { stale: true, checkedAt: undefined })).toContain("not reported yet");
    expect(say([])).toBe("Waiting for the first reading.");
    expect(say([], { configured: false })).toContain("not connected");
    expect(say([], { enabled: false })).toContain("turned off");
  });
});

describe("a second run-out", () => {
  // Half the 5 hours gone with 80% used; half the week gone with 60% used.
  const both = feed("x", [win("hour", "5H", 80, 2.5 * HOUR), win("week", "W", 60, 3.5 * DAY)]);

  it("is named after the first", () => {
    expect(feedOutlook(both, NOW).sentence).toMatch(/^At this pace the 5-hour limit runs out around .+ before it resets\. The weekly limit runs out too, \w+ around \d+ [AP]M\.$/);
    expect(feedOutlook(feed("x", [win("hour", "5H", 80, 2.5 * HOUR), win("week", "W", 20, 3.5 * DAY)]), NOW).sentence).not.toContain("too,");
  });
});

describe("windowTone", () => {
  it("is the worse of how full a window is and how it is going", () => {
    const tone = (w: WindowSnapshot) => [windowTone(w, look(w)), screenTone(feed("x", [w]), w, NOW)];
    expect(tone(win("hour", "5H", 60, 2.5 * HOUR))).toEqual(["crit", "crit"]); // out in 1 h 40
    expect(tone(win("week", "W", 48, 3.5 * DAY))).toEqual(["warn", "warn"]); // only just lasts
    expect(tone(win("week", "W", 20, 3.5 * DAY))).toEqual(["ok", "ok"]);
    expect(tone(win("week", "W", 75, DAY / 2))).toEqual(["warn", "warn"]); // past its threshold, though it lasts
    // A rough guess colours the dashboard, which says "may", and not the screens.
    expect(tone(win("week", "W", 25, 6.2 * DAY))).toEqual(["warn", "ok"]);
  });
});

describe("bestToUse", () => {
  it("leaves out feeds it cannot vouch for", () => {
    const w = [win("week", "W", 10, 3 * DAY)];
    const feeds = [
      feed("ok", w), feed("stale", w, { stale: true }), feed("ghost", w, { ghost: true }), feed("off", w, { enabled: false }),
      feed("keyless", w, { configured: false }), feed("api", w, { group: "api" }), feed("silent", []), feed("balance", [win("week", "BAL", 10, 0)]),
      feed("overdue", [win("week", "W", 10, -HOUR)]),
    ];
    expect(bestToUse(feeds, NOW).map((s) => s.feedId)).toEqual(["ok"]);
  });

  it("ranks by the share left for the time left, in the tightest window", () => {
    const feeds = [
      feed("even", [win("week", "W", 50, 3.5 * DAY)]), // 50% for 50%: 1
      feed("behind", [win("week", "W", 80, 3.5 * DAY)]), // 20% for 50%: 0.4
      feed("roomy", [win("week", "W", 20, 3.5 * DAY)]), // 80% for 50%: 1.6
      feed("short", [win("week", "W", 20, 3.5 * DAY), win("hour", "5H", 70, 3 * HOUR)]), // 30% for 60%: 0.5
      feed("empty", [win("week", "W", 100, DAY)]),
      feed("nearly", [win("week", "W", 95, HOUR)]),
    ];
    const list = bestToUse(feeds, NOW);
    expect(list.map((s) => s.feedId)).toEqual(["roomy", "even", "short", "behind", "nearly", "empty"]);
    expect(list.map((s) => Number(s.spare.toFixed(2))).slice(0, 4)).toEqual([1.6, 1, 0.5, 0.4]);
    expect(list.map((s) => s.status)).toEqual(["ready", "ready", "ready", "ready", "low", "out"]);
    expect(list[2].reason).toBe("30% of the 5-hour limit is left, but at this pace it runs out around 10:51 AM.");
    expect(list[4].reason).toBe("Only 5% of the weekly limit is left until it resets at 11 AM.");
  });

  it("prefers a plan that is not running out, and never tells the best one to go easy", () => {
    // Plenty left for its time, but the last half hour would finish it by noon.
    const racing = feed("racing", [win("week", "W", 20, DAY, { fullAt: NOW + 2 * HOUR })]);
    const even = feed("even", [win("week", "W", 50, 3.5 * DAY)]);
    const list = bestToUse([racing, even], NOW);
    expect(list.map((s) => [s.feedId, s.tight, s.expiring])).toEqual([["even", true, false], ["racing", true, false]]);
    expect(list[0].reason).toMatch(/^50% of the weekly limit is left, and at this pace it only just lasts until it resets \w+ at 10 PM\.$/);
    expect(list[1].reason).toBe("80% of the weekly limit is left, but at the current rate it runs out around 12 PM.");
    // Three hours into a week with 10% used says nothing about running out, only that it is less than an even pace.
    const young = feed("young", [win("week", "W", 15, 6.8 * DAY)]);
    expect(bestToUse([young], NOW)[0].reason).toBe("85% of the weekly limit is left for the next seven days, less than an even pace needs.");
  });

  it("puts a share about to expire first", () => {
    const list = bestToUse([
      feed("fresh", [win("week", "W", 2, 6.5 * DAY)]),
      feed("expiring", [win("week", "W", 40, DAY), win("hour", "5H", 0, 0, { idle: true })]),
      feed("blocked", [win("week", "W", 40, DAY), win("hour", "5H", 60, 4 * HOUR)]),
    ], NOW);
    // 40% in six of seven days: 46.7% by the reset, so 53% is lost.
    expect(list[0]).toMatchObject({ feedId: "expiring", expiring: true, left: 60, reason: "Use it or lose it: about 53% of the weekly limit would go unused when it resets tomorrow at 10 AM." });
    expect(list.find((s) => s.feedId === "blocked")?.expiring).toBe(false);
    // A 5-hour window always resets soon: no reason to hurry.
    expect(bestToUse([feed("s", [win("hour", "5H", 10, HOUR)])], NOW)[0].expiring).toBe(false);
  });

  it("counts Claude's limits against Fable", () => {
    const claude = feed("claude", [win("week", "W", 100, DAY)], { source: "claude", label: "Claude" });
    const fable = feed("claude-fable", [win("week", "W", 10, DAY)], { source: "claude-fable", label: "Fable" });
    expect(bestToUse([fable, claude], NOW).map((s) => s.status)).toEqual(["out", "out"]);
    expect(bestToUse([fable, claude], NOW).find((s) => s.feedId === "claude-fable")?.reason).toBe("Claude’s weekly limit is used up until it resets tomorrow at 10 AM.");
    expect(bestToUse([fable], NOW)[0].status).toBe("ready");
  });
});

describe("summary", () => {
  const fine = feed("Codex", [win("week", "W", 30, 3.5 * DAY)]);
  const hot = feed("Claude", [win("hour", "5H", 50, 3 * HOUR, { fullAt: NOW + 100 * 60_000 })]);
  const out = feed("Kimi", [win("week", "W", 100, 2 * DAY + 5 * HOUR)]);
  const quiet = feed("Grok", [win("week", "W", 30, DAY)], { stale: true });
  const say = (...feeds: FeedSnapshot[]) => summary(feeds, NOW).sentence;

  it("leads with the worst news", () => {
    expect(say(fine, hot)).toBe("Claude is on course to run out around 11:40 AM; everything else lasts.");
    expect(say(fine, hot, out)).toBe("Kimi is used up until it resets Friday at 3 PM, and Claude is on course to run out.");
    expect(say(fine, fine)).toBe("You are fine: every limit lasts until it resets.");
    expect(say(fine, quiet)).toBe("You are fine: every limit lasts until it resets, and Grok cannot be judged.");
    expect(say(hot, feed("Z", [win("week", "W", 80, 3 * DAY)]))).toBe("Two feeds are on course to run out before they reset: Claude first, around 11:40 AM.");
    expect(say(quiet)).toContain("Nothing has reported recently");
    expect(say({ ...fine, configured: false }, { ...hot, ghost: true })).toBe("No feeds are connected yet.");
  });

  it("does not call a window that just started safe", () => {
    const young = feed("New", [win("week", "W", 1, 6.9 * DAY)]);
    expect(say(fine, young)).toBe("Nothing is on course to run out.");
    expect(say(hot, young)).toBe("Claude is on course to run out around 11:40 AM.");
  });

  it("does not lead with a rough guess", () => {
    // Six minutes into an hour with 37% used.
    const early = feed("Cursor", [win("hour", "H", 37, 54 * 60_000)]);
    expect(feedOutlook(early, NOW).binding).toMatchObject({ state: "runs-out", confidence: "low", level: "warn" });
    expect(say(fine, early)).toBe("Cursor may run out early, but it is too soon to be sure.");
    expect(say(hot, early)).toBe("Claude is on course to run out around 11:40 AM.");
    // The firm estimate speaks for the feed even when the rough one is sooner.
    expect(feedOutlook(feed("x", [win("hour", "H", 37, 54 * 60_000), win("week", "W", 80, 3 * DAY)]), NOW).binding?.code).toBe("W");
  });

  it("carries the worst level", () => {
    expect(summary([fine], NOW).level).toBe("ok");
    expect(summary([fine, out], NOW).level).toBe("crit");
    expect(summary([quiet], NOW).level).toBe("unknown");
  });
});

describe("upcomingResets", () => {
  it("lists real resets in order", () => {
    const feeds = [
      feed("a", [win("week", "W", 30, 3 * DAY), win("hour", "5H", 10, HOUR)]),
      feed("b", [win("week", "M", 30, 12 * DAY), win("hour", "5H", 0, 0, { idle: true })]),
      feed("c", [win("week", "W", 30, 2 * DAY)], { stale: true }),
      feed("d", [win("week", "W", 30, DAY, { noReset: true })]),
      feed("e", [win("week", "BAL", 30, DAY)]),
      feed("f", [win("week", "W", 30, DAY)], { ghost: true }),
    ];
    expect(upcomingResets(feeds, NOW).map((r) => [r.feedId, r.code, r.at - NOW, r.pct])).toEqual([
      ["a", "5H", HOUR, 10], ["c", "W", 2 * DAY, null], ["a", "W", 3 * DAY, 30],
    ]);
  });
});

describe("daily usage budgets", () => {
  it("allocates remaining points by the fraction of time until local midnight", () => {
    const w = win("week", "W", 40, 5 * DAY);
    const budget = dailyBudget(feed("x", [w]), w, NOW)!;
    expect(budget.points).toBeCloseTo(7);
    expect(dailyBudgetText(budget)).toBe("7 points more today · aim for 47% used by midnight");
  });

  it("uses actual reset times for each meter and caps at what remains", () => {
    const weekly = win("day", "W", 83, 3 * HOUR);
    const monthly = win("week", "M", 30, 7 * DAY);
    const f = feed("opencode", [weekly, monthly]);
    expect(dailyBudgetText(dailyBudget(f, weekly, NOW)!)).toBe("17 points left until reset");
    expect(dailyBudget(f, monthly, NOW)?.points).toBeCloseTo(70 * 14 / 168);
    expect(dailyBudget(f, { ...weekly, pct: 103 }, NOW)?.points).toBe(0);
  });

  it("handles a 23-hour local day", () => {
    const now = Date.parse("2027-03-14T05:00:00Z");
    const w = win("week", "W", 52, 0, { resetAt: now + 2 * DAY });
    expect(dailyBudget(feed("x", [w]), w, now)?.points).toBeCloseTo(23);
  });

  it("withholds unreliable, very short and non-percentage budgets", () => {
    const w = win("week", "W", 10, DAY);
    for (const flags of [{ stale: true }, { ghost: true }, { configured: false }, { enabled: false }, { unit: "usd" }]) {
      expect(dailyBudget(feed("x", [w], flags), w, NOW)).toBeNull();
    }
    for (const flags of [{ noReset: true as const }, { idle: true }, { metered: false }, { code: "BAL" }, { code: "5H" }, { resetAt: NOW }]) {
      expect(dailyBudget(feed("x", [w]), { ...w, ...flags }, NOW)).toBeNull();
    }
  });
});

describe("Telegram advice", () => {
  it("excludes stale, hidden, disabled and paid feeds and suggests a safe alternative", async () => {
    const { telegramBrief } = await import("@/lib/telegram-brief");
    const hot = win("hour", "5H", 50, 3 * HOUR, { fullAt: NOW + HOUR });
    const feeds = [feed("Hot", [hot]), feed("Room", [win("week", "W", 30, 3 * DAY)]),
      feed("Unseen", [hot], { source: "codex", checkedAt: undefined }),
      feed("Old", [hot], { stale: true }), feed("Ghost", [hot], { ghost: true }),
      feed("Off", [hot], { enabled: false }), feed("Paid", [hot], { group: "api" })];
    const brief = await telegramBrief(feeds, { telegramForecast: true }, undefined, NOW, async () => { throw Error(); });
    expect(brief?.message.items.map(i => i.headline)).toEqual(["Try Room", "Hot 5H may run out around 11 AM"]);
  });

  it("lets a forecast that did not come true be followed by another before the reset", async () => {
    const { telegramBrief } = await import("@/lib/telegram-brief");
    const start = NOW - 2.5 * DAY;
    const send = (pct: number, now: number, marks?: { warnings: Record<string, number> }) =>
      telegramBrief([feed("Plan", [win("week", "W", pct, 4.5 * DAY)])], { telegramForecast: true }, marks, now, async () => { throw Error(); });
    const first = await send(80, NOW);
    const at = first!.marks.warnings['["Plan","week","W"]'];
    expect(at).toBeCloseTo(start + (2.5 * DAY) / 0.8, -3);
    expect(await send(80, NOW + HOUR, first!.marks)).toBeNull();
    expect((await send(88, at + HOUR, first!.marks))?.marks.warnings['["Plan","week","W"]']).toBeGreaterThan(at);
    // Marks saved by older versions held the reset, days away. They no longer block.
    expect(await send(80, NOW, { warnings: { '["Plan","week","W"]': NOW + 4.5 * DAY } })).not.toBeNull();
  });

  it("reports net change since the first sample, without subtracting across a reset", async () => {
    const { telegramBrief } = await import("@/lib/telegram-brief");
    const now = NOW + 10 * HOUR;
    const plan = feed("Plan", [win("week", "W", 35, 3 * DAY)]);
    const recap = (resets: number[]) => telegramBrief([plan], { telegramEvening: true }, undefined, now, async () => ({
      from: NOW, to: now, feeds: [{ ...plan, windows: [{ key: "week", code: "W", points: [[NOW, 10]], resets }] }],
    }));
    expect((await recap([]))?.message.items.at(-1)?.detail).toContain("+25 pts since 10:00");
    expect((await recap([NOW + HOUR]))?.message.items.at(-1)?.detail).toBe("W 65% left · reset today");
  });
});
