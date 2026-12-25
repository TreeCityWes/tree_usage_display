import { describe, expect, it } from "vitest";
import {
  alertLevel,
  appendSample,
  demoPercent,
  feedSnapshot,
  feedThresholds,
  formatEta,
  isQuietHour,
  isStaleFeed,
  projectFullAt,
  toDevicePayload,
  toSnapshot,
} from "@/lib/quotas";
import type { FeedConfig, FeedState, Store, UsageSample } from "@/lib/types";

const MINUTE = 60_000;
/** Built from local parts on purpose: quiet hours and the ETA clock are local-time features. */
const T0 = new Date(2026, 0, 15, 15, 15, 0).getTime();

function makeFeed(overrides: Partial<FeedConfig> = {}): FeedConfig {
  return {
    id: "feed-a",
    label: "Feed A",
    short: "FA",
    unit: "%",
    color: "#ff0000",
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    ...overrides,
  };
}

function makeState(used: number, extra: Partial<FeedState> = {}): FeedState {
  return {
    windows: {
      hour: { used, startedAt: T0 - 30 * MINUTE, resetAt: T0 + 30 * MINUTE },
      day: { used: 0, startedAt: T0 },
      week: { used: 0, startedAt: T0 },
    },
    ...extra,
  };
}

function makeStore(overrides: Partial<Store> = {}): Store {
  return {
    title: "USAGE MONITOR",
    simulate: false,
    pollIntervalMs: 5_000,
    feeds: [],
    state: {},
    lastTickAt: T0,
    ...overrides,
  };
}

describe("per-feed alert thresholds", () => {
  it("keeps the 70/90 defaults when a feed sets nothing", () => {
    expect(feedThresholds(makeFeed())).toEqual({ warnAt: 70, critAt: 90 });
    expect(alertLevel(70)).toBe("warn");
    expect(alertLevel(90)).toBe("crit");
  });

  it("honours explicit thresholds at their exact boundaries", () => {
    expect(alertLevel(49.99, 50, 60)).toBe("ok");
    expect(alertLevel(50, 50, 60)).toBe("warn");
    expect(alertLevel(59.99, 50, 60)).toBe("warn");
    expect(alertLevel(60, 50, 60)).toBe("crit");
  });

  it("falls back to the defaults for out-of-range or inverted pairs", () => {
    expect(feedThresholds(makeFeed({ warnAt: 0, critAt: 120 }))).toEqual({ warnAt: 70, critAt: 90 });
    expect(feedThresholds(makeFeed({ warnAt: 95, critAt: 40 }))).toEqual({ warnAt: 70, critAt: 90 });
  });

  it("drives window, worst, alert-count, and payload levels", () => {
    const feed = makeFeed({ warnAt: 20, critAt: 40 });
    const snapshot = feedSnapshot(feed, makeState(45), T0);
    expect(snapshot.windows.hour.level).toBe("crit");
    expect(snapshot.level).toBe("crit");

    const store = makeStore({ feeds: [feed], state: { "feed-a": makeState(45) } });
    const payload = toDevicePayload(store, T0);
    expect(payload.f[0].lv).toBe("crit");
    expect(payload.a).toBe(1);
    // Same 45% under the defaults is not an alert at all.
    const relaxed = makeStore({ feeds: [makeFeed()], state: { "feed-a": makeState(45) } });
    expect(toDevicePayload(relaxed, T0).f[0].lv).toBe("ok");
    expect(toSnapshot(relaxed, T0).alerts).toBe(0);
  });
});

describe("burn-rate ETA", () => {
  const samples = (points: [number, number][]): UsageSample[] =>
    points.map(([minutesAgo, used]) => ({ t: T0 - minutesAgo * MINUTE, used }));

  it("projects the fill time when usage is rising fast enough", () => {
    // 10 -> 50 over 20 minutes = 2/min, 50 left, so full 25 minutes after T0 (15:40).
    const at = projectFullAt(samples([[20, 10], [0, 50]]), 100, T0 + 30 * MINUTE, T0);
    expect(at).toBe(T0 + 25 * MINUTE);
    expect(formatEta(at!)).toBe("FULL ~3:40PM");
  });

  it("formats midnight and noon without a leading zero", () => {
    expect(formatEta(new Date(2026, 0, 15, 0, 5).getTime())).toBe("FULL ~12:05AM");
    expect(formatEta(new Date(2026, 0, 15, 12, 0).getTime())).toBe("FULL ~12:00PM");
    expect(formatEta(new Date(2026, 0, 15, 9, 7).getTime()).length).toBeLessThanOrEqual(16);
  });

  it("names the day once a bare time could be read as today", () => {
    const now = new Date(2026, 0, 15, 14, 0).getTime(); // a Thursday
    const eta = (...at: [number, number, number, number, number]) => formatEta(new Date(...at).getTime(), now);
    expect(eta(2026, 0, 15, 23, 50)).toBe("FULL ~11:50PM"); // today
    expect(eta(2026, 0, 16, 1, 30)).toBe("FULL ~1:30AM"); // tonight, under 12 hours away
    expect(eta(2026, 0, 16, 17, 10)).toBe("FULL ~FRI 5PM");
    expect(eta(2026, 0, 19, 23, 40)).toBe("FULL ~MON 11PM"); // Monday 11:40PM rounds into Tuesday
    expect(eta(2026, 0, 21, 13, 0)).toBe("FULL ~WED 1PM");
    expect(eta(2026, 0, 22, 14, 0)).toBe("FULL ~JAN 22"); // a week out: THU would read as today
    // Early morning to late evening is over 12 hours, but it is still today.
    const early = new Date(2026, 0, 15, 6, 0).getTime();
    expect(formatEta(new Date(2026, 0, 15, 21, 5).getTime(), early)).toBe("FULL ~9:05PM");
  });

  it("puts the day in the payload for a weekly window", () => {
    const DAY = 24 * 60 * MINUTE;
    // 1% an hour with 50 left: full in 50 hours, before the reset five days out.
    const state = makeState(50, {
      windows: { ...makeState(50).windows, hour: { used: 50, startedAt: T0, resetAt: T0 + 5 * DAY } },
      samples: { hour: samples([[120, 48], [0, 50]]) },
    });
    const eta = toDevicePayload(makeStore({ feeds: [makeFeed()], state: { "feed-a": state } }), T0).f[0].eta!;
    expect(eta).toBe(formatEta(T0 + 50 * 60 * MINUTE, T0));
    expect(eta).toMatch(/^FULL ~(SUN|MON|TUE|WED|THU|FRI|SAT) \d{1,2}[AP]M$/);
  });

  it("stays silent on flat, falling, thin, or short history", () => {
    const reset = T0 + 30 * MINUTE;
    expect(projectFullAt(samples([[20, 40], [0, 40]]), 100, reset, T0)).toBeNull();
    expect(projectFullAt(samples([[20, 60], [0, 40]]), 100, reset, T0)).toBeNull();
    expect(projectFullAt(samples([[5, 10], [0, 50]]), 100, reset, T0)).toBeNull();
    expect(projectFullAt(samples([[0, 50]]), 100, reset, T0)).toBeNull();
    expect(projectFullAt(undefined, 100, reset, T0)).toBeNull();
  });

  it("stays silent when the window resets before it would fill", () => {
    // 0.5/min with 50 left needs 100 minutes, but the window resets in 30.
    expect(projectFullAt(samples([[20, 40], [0, 50]]), 100, T0 + 30 * MINUTE, T0)).toBeNull();
  });

  it("reaches the device payload as `eta` on the soonest window", () => {
    const state = makeState(50, { samples: { hour: samples([[20, 10], [0, 50]]) } });
    const store = makeStore({ feeds: [makeFeed()], state: { "feed-a": state } });
    expect(toDevicePayload(store, T0).f[0].eta).toBe("FULL ~3:40PM");
    expect(feedSnapshot(makeFeed(), state, T0).eta).toBe("FULL ~3:40PM");
  });

  it("omits `eta` when there is no history", () => {
    const store = makeStore({ feeds: [makeFeed()], state: { "feed-a": makeState(50) } });
    expect(toDevicePayload(store, T0).f[0].eta).toBeUndefined();
  });

  it("ranks visible windows before rounding, even when the dial is a different window", () => {
    const feeds = ["a", "b", "c"].map((id) => makeFeed({ id }));
    const a = makeState(50, { samples: { hour: samples([[20, 10], [0, 50]]) } });
    const b = makeState(90, { samples: { week: samples([[20, 9], [0, 50]]) } });
    b.windows.week.used = 50; // 24.39 min, printed as 25 like feed A.
    const store = makeStore({ face: "drawer-meters", feeds, state: { a, b, c: makeState(0) } });
    const read = () => toDevicePayload(store, T0).f.map((f) => f.rw);
    // At 90% by half time, B's hour is out in 4 minutes on average: sooner than its week's recent rate.
    expect(read()).toEqual([undefined, { k: "H", m: 4 }, undefined]);
    b.windows.hour.used = 40;
    expect(read()).toEqual([undefined, { k: "W", m: 25 }, undefined]);
    b.windows.hour.used = 90;
    b.windows.week.idle = true;
    feeds[1].source = "codex";
    b.metered = ["hour", "week"];
    // B's hour is 90% used at half time, so at that pace it is out in under 4 minutes, before A.
    expect(read()[1]).toEqual({ k: "H", m: 4 });
    b.windows.hour.used = 10;
    expect(read()[0]).toEqual({ k: "H", m: 25 });
    b.windows.hour.used = 100;
    expect(read()[1]).toEqual({ k: "H", m: 0 });
    store.collectors = { firstRunAt: T0, lastRunAt: T0, okAt: { codex: T0 }, health: { codex: { code: "login-expired", since: T0 } } };
    const payload = toDevicePayload(store, T0);
    expect(payload.f[1]).toMatchObject({ st: 1, login: 1 });
    expect(payload.a).toBe(1); // A, on course to run out; B is behind its login.
    expect(read()[0]).toEqual({ k: "H", m: 25 });
    delete store.collectors;
    feeds[1].ghost = true;
    expect(read()[0]).toEqual({ k: "H", m: 25 });
    feeds.push(makeFeed({ id: "d" }));
    expect(read().every((rw) => !rw)).toBe(true);
  });

  it("does not predict a shortage exactly at reset", () => {
    expect(projectFullAt(samples([[20, 10], [0, 50]]), 100, T0 + 25 * MINUTE, T0)).toBeNull();
  });

  it("keeps the last 12 readings and drops anything from a previous window", () => {
    let kept: UsageSample[] = [];
    for (let i = 0; i < 20; i += 1) kept = appendSample(kept, { t: T0 + i * MINUTE, used: i }, T0);
    expect(kept).toHaveLength(12);
    expect(kept[0].used).toBe(8);

    const rolled = appendSample(kept, { t: T0 + 30 * MINUTE, used: 0 }, T0 + 25 * MINUTE);
    expect(rolled).toEqual([{ t: T0 + 30 * MINUTE, used: 0 }]);
  });
});

describe("staleness", () => {
  const live = makeFeed({ id: "claude", source: "claude" });
  const log = (overrides: Partial<NonNullable<Store["collectors"]>> = {}) => ({
    firstRunAt: T0 - 60 * MINUTE,
    lastRunAt: T0,
    okAt: {},
    ...overrides,
  });

  it("flags a live feed whose provider has been quiet for 10 minutes", () => {
    const store = makeStore({ feeds: [live], collectors: log({ okAt: { claude: T0 - 11 * MINUTE } }) });
    expect(isStaleFeed(store, live, T0)).toBe(true);
    expect(toDevicePayload(store, T0).f[0].st).toBe(1);
  });

  it("leaves a freshly reported feed unflagged", () => {
    const store = makeStore({ feeds: [live], collectors: log({ okAt: { claude: T0 - 4 * MINUTE } }) });
    expect(isStaleFeed(store, live, T0)).toBe(false);
    expect(toDevicePayload(store, T0).f[0].st).toBeUndefined();
  });

  it("measures a never-successful provider from the first run", () => {
    const store = makeStore({ feeds: [live], collectors: log() });
    expect(isStaleFeed(store, live, T0)).toBe(true);
    expect(isStaleFeed(makeStore({ feeds: [live], collectors: log({ firstRunAt: T0 }) }), live, T0)).toBe(
      false,
    );
  });

  it("never flags manual feeds or a store that has not collected yet", () => {
    const manual = makeFeed({ id: "manual", source: "manual" });
    expect(isStaleFeed(makeStore({ collectors: log() }), manual, T0)).toBe(false);
    expect(isStaleFeed(makeStore(), live, T0)).toBe(false);
  });
});

describe("quiet hours", () => {
  const at = (h: number, m = 0) => new Date(2026, 0, 15, h, m).getTime();

  it("dims inside a same-day window only", () => {
    const quiet = { start: "09:00", end: "17:00" };
    expect(isQuietHour(quiet, at(8, 59))).toBe(false);
    expect(isQuietHour(quiet, at(9))).toBe(true);
    expect(isQuietHour(quiet, at(16, 59))).toBe(true);
    expect(isQuietHour(quiet, at(17))).toBe(false);
  });

  it("wraps past midnight when start is after end", () => {
    const quiet = { start: "23:00", end: "07:00" };
    expect(isQuietHour(quiet, at(22, 59))).toBe(false);
    expect(isQuietHour(quiet, at(23))).toBe(true);
    expect(isQuietHour(quiet, at(3))).toBe(true);
    expect(isQuietHour(quiet, at(6, 59))).toBe(true);
    expect(isQuietHour(quiet, at(7))).toBe(false);
  });

  it("is off for missing, malformed, or zero-length windows", () => {
    expect(isQuietHour(null, at(3))).toBe(false);
    expect(isQuietHour(undefined, at(3))).toBe(false);
    expect(isQuietHour({ start: "25:00", end: "07:00" }, at(3))).toBe(false);
    expect(isQuietHour({ start: "7:00", end: "09:00" }, at(8))).toBe(false);
    expect(isQuietHour({ start: "07:00", end: "07:00" }, at(8))).toBe(false);
  });

  it("rides to the device as dim", () => {
    const base = makeStore({ feeds: [makeFeed()], state: { "feed-a": makeState(10) } });
    expect(toDevicePayload(base, at(3)).dim).toBe(0);
    expect(toDevicePayload({ ...base, quiet: { start: "23:00", end: "07:00" } }, at(3)).dim).toBe(1);
    expect(toDevicePayload({ ...base, quiet: { start: "23:00", end: "07:00" } }, at(12)).dim).toBe(0);
  });
});

describe("demo mode", () => {
  const feeds = [
    makeFeed({ id: "claude", short: "CLAUDE", unit: "%", source: "claude" }),
    makeFeed({ id: "openai", short: "OPENAI API", unit: "usd", source: "openai", ghost: true, limits: { hour: 5, day: 20, week: 80 } }),
  ];
  const real = makeStore({
    feeds,
    state: { claude: makeState(0), openai: makeState(0) },
    collectors: { firstRunAt: T0 - 60 * MINUTE, lastRunAt: T0, okAt: {} },
  });

  it("flags itself and synthesizes non-zero numbers over the real zeroes", () => {
    expect(toDevicePayload(real, T0).demo).toBe(0);
    const payload = toDevicePayload({ ...real, demo: true }, T0);
    expect(payload.demo).toBe(1);
    expect(payload.f.some((f) => f.p > 0)).toBe(true);
    payload.f.forEach((f) => {
      expect(f.p).toBeGreaterThanOrEqual(0);
      expect(f.p).toBeLessThanOrEqual(100);
      expect(f.st).toBeUndefined();
    });
  });

  it("keeps the real names, units, ghosting, and dollar rendering in the full-roster demo", () => {
    const payload = toDevicePayload({ ...real, demo: true, demoMode: "full" }, T0);
    const byId = new Map(payload.f.map((f) => [f.id, f]));
    expect([...byId.keys()].sort()).toEqual(["claude", "openai"]);
    expect(byId.get("claude")?.n).toBe("CLAUDE");
    expect(byId.get("openai")?.u).toBe("usd");
    expect(byId.get("openai")?.g).toBe(1);
    expect(byId.get("openai")?.pd).toMatch(/^\$/);
    // Ghosts still sort last.
    expect(payload.f[payload.f.length - 1].id).toBe("openai");
  });

  it("is deterministic for a given instant but wanders over time in the full-roster demo", () => {
    const demo = { ...real, demo: true, demoMode: "full" as const };
    expect(toDevicePayload(demo, T0)).toEqual(toDevicePayload(demo, T0));

    const walk = Array.from(
      { length: 40 },
      (_, i) => toDevicePayload(demo, T0 + i * 5 * MINUTE).f.find((f) => f.id === "claude")!.p,
    );
    expect(new Set(walk).size).toBeGreaterThan(3);
    expect(demoPercent("claude:hour", T0)).toBe(demoPercent("claude:hour", T0));
    expect(demoPercent("claude:hour", T0)).not.toBe(demoPercent("openai:hour", T0));
  });

  it("leaves the real store and the snapshot feeds alone", () => {
    const before = JSON.stringify(real);
    const snapshot = toSnapshot({ ...real, demo: true }, T0);
    expect(JSON.stringify(real)).toBe(before);
    // The bench keeps reading real usage; only the embedded device payload is faked.
    expect(snapshot.demo).toBe(true);
    expect(snapshot.feeds.every((f) => f.worstPct === 0)).toBe(true);
    expect(snapshot.device.demo).toBe(1);
    expect(toDevicePayload(real, T0).f.every((f) => f.p === 0)).toBe(true);
  });
});
