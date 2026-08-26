import { describe, expect, it } from "vitest";
import {
  alertLevel,
  applyBurn,
  buildSnapshots,
  clamp,
  ingestUsage,
  rolloverWindows,
  slugify,
  tickStore,
  toDevicePayload,
  uniqueId,
} from "@/lib/quotas";
import {
  WINDOW_KEYS,
  type FeedConfig,
  type FeedState,
  type Store,
  type WindowKey,
} from "@/lib/types";

const T0 = 1_700_000_000_000;
const MINUTE = 60_000;
const HOUR_MS = 60 * MINUTE;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

function makeFeed(overrides: Partial<FeedConfig> = {}): FeedConfig {
  return {
    id: "feed-a",
    label: "Feed A",
    short: "FA",
    unit: "req",
    color: "#ff0000",
    limits: { hour: 100, day: 1000, week: 7000 },
    burnPerMinute: 10,
    ...overrides,
  };
}

function makeWindows(now: number, used = 0): FeedState["windows"] {
  return {
    hour: { used, startedAt: now },
    day: { used, startedAt: now },
    week: { used, startedAt: now },
  };
}

function makeState(now: number, used = 0): FeedState {
  return { windows: makeWindows(now, used) };
}

function makeStore(overrides: Partial<Store> = {}): Store {
  return {
    simulate: true,
    pollIntervalMs: 5_000,
    autoFocus: true,
    focusedFeedId: null,
    feeds: [],
    state: {},
    lastTickAt: T0,
    ...overrides,
  };
}

describe("clamp", () => {
  it("returns the value itself when within range", () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(0, 0, 10)).toBe(0);
    expect(clamp(10, 0, 10)).toBe(10);
  });

  it("clamps values below the minimum", () => {
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clamp(-0.001, 0, 10)).toBe(0);
  });

  it("clamps values above the maximum", () => {
    expect(clamp(42, 0, 10)).toBe(10);
    expect(clamp(10.001, 0, 10)).toBe(10);
  });
});

describe("alertLevel", () => {
  it("maps percentages to levels with exact boundaries", () => {
    expect(alertLevel(69.99)).toBe("ok");
    expect(alertLevel(70)).toBe("warn");
    expect(alertLevel(89.99)).toBe("warn");
    expect(alertLevel(90)).toBe("crit");
  });

  it("covers extremes", () => {
    expect(alertLevel(0)).toBe("ok");
    expect(alertLevel(100)).toBe("crit");
  });
});

describe("rolloverWindows", () => {
  it("resets a window whose startedAt is older than its span", () => {
    const feed = makeFeed();
    const state: FeedState = {
      windows: {
        hour: { used: 55, startedAt: T0 - HOUR_MS - 1 },
        day: { used: 500, startedAt: T0 - 1_000 },
        week: { used: 900, startedAt: T0 - 1_000 },
      },
    };
    const rolled = rolloverWindows(feed, state, T0);
    expect(rolled.windows.hour).toEqual({ used: 0, startedAt: T0 });
    expect(rolled.windows.day).toEqual({ used: 500, startedAt: T0 - 1_000 });
    expect(rolled.windows.week).toEqual({ used: 900, startedAt: T0 - 1_000 });
  });

  it("leaves windows younger than their span untouched", () => {
    const feed = makeFeed();
    const state: FeedState = {
      windows: {
        hour: { used: 12, startedAt: T0 - HOUR_MS + 1 },
        day: { used: 34, startedAt: T0 - DAY_MS + 1 },
        week: { used: 56, startedAt: T0 - WEEK_MS + 1 },
      },
    };
    const rolled = rolloverWindows(feed, state, T0);
    WINDOW_KEYS.forEach((key) => {
      expect(rolled.windows[key]).toEqual(state.windows[key]);
    });
  });

  it("rolls each of hour/day/week independently", () => {
    const feed = makeFeed();
    const state: FeedState = {
      windows: {
        hour: { used: 30, startedAt: T0 - HOUR_MS - 1 },
        day: { used: 400, startedAt: T0 - 1_000 },
        week: { used: 2_000, startedAt: T0 - WEEK_MS - 7 },
      },
    };
    const rolled = rolloverWindows(feed, state, T0);
    expect(rolled.windows.hour).toEqual({ used: 0, startedAt: T0 });
    expect(rolled.windows.day).toEqual({ used: 400, startedAt: T0 - 1_000 });
    expect(rolled.windows.week).toEqual({ used: 0, startedAt: T0 });
  });

  it("resets exactly at the span boundary (now - startedAt == span)", () => {
    const feed = makeFeed();
    const spans: Record<WindowKey, number> = {
      hour: T0 - HOUR_MS,
      day: T0 - DAY_MS,
      week: T0 - WEEK_MS,
    };
    const state: FeedState = {
      windows: {
        hour: { used: 1, startedAt: spans.hour },
        day: { used: 2, startedAt: spans.day },
        week: { used: 3, startedAt: spans.week },
      },
    };
    const rolled = rolloverWindows(feed, state, T0);
    WINDOW_KEYS.forEach((key) => {
      expect(rolled.windows[key]).toEqual({ used: 0, startedAt: T0 });
    });
  });

  it("never rolls over live feeds, even when expired", () => {
    const feed = makeFeed({ source: "openai" });
    const state: FeedState = {
      windows: {
        hour: { used: 99, startedAt: T0 - HOUR_MS - 1 },
        day: { used: 88, startedAt: T0 - DAY_MS - 1 },
        week: { used: 77, startedAt: T0 - WEEK_MS - 1 },
      },
    };
    expect(rolloverWindows(feed, state, T0)).toEqual(state);
  });
});

describe("ingestUsage", () => {
  it("adds the amount to all three windows and keeps startedAt", () => {
    const state = makeState(T0 - 5_000, 1);
    state.windows.day.used = 2;
    state.windows.week.used = 3;
    const next = ingestUsage(state, 10);
    expect(next.windows.hour).toEqual({ used: 11, startedAt: T0 - 5_000 });
    expect(next.windows.day).toEqual({ used: 12, startedAt: T0 - 5_000 });
    expect(next.windows.week).toEqual({ used: 13, startedAt: T0 - 5_000 });
  });

  it("treats negative amounts as 0", () => {
    const state = makeState(T0, 7);
    const next = ingestUsage(state, -5);
    WINDOW_KEYS.forEach((key) => {
      expect(next.windows[key].used).toBe(7);
    });
  });
});

describe("applyBurn", () => {
  it("no-ops when burnPerMinute <= 0", () => {
    const state = makeState(T0, 5);
    expect(applyBurn(makeFeed({ burnPerMinute: 0 }), state, 10)).toEqual(state);
    expect(applyBurn(makeFeed({ burnPerMinute: -1 }), state, 10)).toEqual(state);
  });

  it("no-ops when minutes <= 0", () => {
    const state = makeState(T0, 5);
    const feed = makeFeed({ burnPerMinute: 10 });
    expect(applyBurn(feed, state, 0)).toEqual(state);
    expect(applyBurn(feed, state, -3)).toEqual(state);
  });

  it("adds burnPerMinute * minutes additively across every window", () => {
    const feed = makeFeed({ burnPerMinute: 2 });
    const state = makeState(T0 - 1_000, 4);
    const next = applyBurn(feed, state, 5);
    WINDOW_KEYS.forEach((key) => {
      expect(next.windows[key]).toEqual({ used: 14, startedAt: T0 - 1_000 });
    });
  });
});

describe("tickStore", () => {
  it("with simulate=true advances usage capped at 0.25 minutes of elapsed time", () => {
    const feed = makeFeed({ id: "cap", burnPerMinute: 100 });
    const startedAt = T0 - 10 * MINUTE;
    const store = makeStore({
      simulate: true,
      feeds: [feed],
      state: { cap: makeState(startedAt) },
      lastTickAt: startedAt,
    });
    const ticked = tickStore(store, T0);

    expect(ticked.lastTickAt).toBe(T0);
    WINDOW_KEYS.forEach((key) => {
      const win = ticked.state.cap.windows[key];
      expect(win.used).toBeCloseTo(25, 10);
      expect(win.startedAt).toBe(startedAt);
    });
  });

  it("with simulate=true burns proportionally when elapsed is under the cap", () => {
    const feed = makeFeed({ id: "prop", burnPerMinute: 100 });
    const lastTickAt = T0 - 12_000;
    const store = makeStore({
      simulate: true,
      feeds: [feed],
      state: { prop: makeState(lastTickAt) },
      lastTickAt,
    });
    const ticked = tickStore(store, T0);
    WINDOW_KEYS.forEach((key) => {
      expect(ticked.state.prop.windows[key].used).toBeCloseTo(20, 10);
    });
  });

  it("with simulate=true skips live feeds entirely", () => {
    const feed = makeFeed({ id: "live", burnPerMinute: 100, source: "claude" });
    const lastTickAt = T0 - 10 * MINUTE;
    const store = makeStore({
      simulate: true,
      feeds: [feed],
      state: { live: makeState(lastTickAt, 9) },
      lastTickAt,
    });
    const ticked = tickStore(store, T0);
    WINDOW_KEYS.forEach((key) => {
      expect(ticked.state.live.windows[key].used).toBe(9);
    });
  });

  it("with simulate=false leaves used unchanged but rolls expired windows and bumps lastTickAt", () => {
    const feed = makeFeed({ id: "r", burnPerMinute: 999 });
    const store = makeStore({
      simulate: false,
      feeds: [feed],
      state: {
        r: {
          windows: {
            hour: { used: 77, startedAt: T0 - HOUR_MS - 1 },
            day: { used: 55, startedAt: T0 - 500 },
            week: { used: 44, startedAt: T0 - 500 },
          },
        },
      },
      lastTickAt: T0 - 1_000,
    });
    const ticked = tickStore(store, T0);

    expect(ticked.lastTickAt).toBe(T0);
    expect(ticked.state.r.windows.hour).toEqual({ used: 0, startedAt: T0 });
    expect(ticked.state.r.windows.day).toEqual({ used: 55, startedAt: T0 - 500 });
    expect(ticked.state.r.windows.week).toEqual({ used: 44, startedAt: T0 - 500 });
  });

  it("initializes feeds missing from state with empty windows stamped at now", () => {
    const feed = makeFeed({ id: "ghost" });
    const store = makeStore({
      simulate: false,
      feeds: [feed],
      state: {},
      lastTickAt: T0 - 1_000,
    });
    const ticked = tickStore(store, T0);
    WINDOW_KEYS.forEach((key) => {
      expect(ticked.state.ghost.windows[key]).toEqual({ used: 0, startedAt: T0 });
    });
  });
});

describe("buildSnapshots", () => {
  function heroFixture() {
    const a = makeFeed({ id: "a", label: "Alpha", short: "AL", unit: "u1", color: "#111111" });
    const b = makeFeed({ id: "b", label: "Beta", short: "BE", unit: "u2", color: "#222222" });
    return {
      a,
      b,
      store: makeStore({
        feeds: [a, b],
        state: {
          a: makeState(T0, 10),
          b: makeState(T0, 90),
        },
      }),
    };
  }

  it("autoFocus=true picks the feed with the highest worstPct", () => {
    const { store } = heroFixture();
    const { feeds, hero } = buildSnapshots(store, T0);
    expect(feeds.map((f) => f.id)).toEqual(["a", "b"]);
    expect(hero).not.toBeNull();
    expect(hero?.id).toBe("b");
    expect(hero?.worstPct).toBe(90);
  });

  it("autoFocus=false with a valid focusedFeedId picks that feed", () => {
    const { store } = heroFixture();
    const focused = makeStore({ ...store, autoFocus: false, focusedFeedId: "a" });
    const { hero } = buildSnapshots(focused, T0);
    expect(hero?.id).toBe("a");
  });

  it("autoFocus=false with an unknown focusedFeedId falls back to the worst feed", () => {
    const { store } = heroFixture();
    const focused = makeStore({ ...store, autoFocus: false, focusedFeedId: "does-not-exist" });
    const { hero } = buildSnapshots(focused, T0);
    expect(hero?.id).toBe("b");
  });

  it("returns hero null for a store with no feeds", () => {
    const { feeds, hero } = buildSnapshots(makeStore({ feeds: [], state: {} }), T0);
    expect(feeds).toEqual([]);
    expect(hero).toBeNull();
  });
});

describe("slugify", () => {
  it("lowercases and collapses symbol runs into single dashes", () => {
    expect(slugify("Hello World!! OpenAI -- GPT")).toBe("hello-world-openai-gpt");
    expect(slugify("  Trim Me  ")).toBe("trim-me");
  });

  it("caps the result at 24 characters", () => {
    expect(slugify("Very Long Feed Name That Exceeds Limits")).toBe("very-long-feed-name-that");
    expect(slugify("abcdefghijklmnopqrstuvwxyz")).toHaveLength(24);
  });

  it("falls back to a feed-<base36> token when the result is empty", () => {
    for (const input of ["", "!!!", "---"]) {
      expect(slugify(input)).toMatch(/^feed-[a-z0-9]+$/);
    }
  });
});

describe("uniqueId", () => {
  it("passes the base through when there is no collision", () => {
    expect(uniqueId("alpha", ["beta", "gamma"])).toBe("alpha");
    expect(uniqueId("alpha", [])).toBe("alpha");
  });

  it("suffixes -2, -3, ... until free", () => {
    expect(uniqueId("alpha", ["alpha"])).toBe("alpha-2");
    expect(uniqueId("alpha", ["alpha", "alpha-2"])).toBe("alpha-3");
    expect(uniqueId("alpha", ["alpha", "alpha-2", "alpha-3", "other"])).toBe("alpha-4");
  });
});

describe("toDevicePayload", () => {
  function payloadFixture(): { store: Store } {
    const limitsOf = (scale: number) => ({
      hour: 100 * scale,
      day: 1000 * scale,
      week: 7000 * scale,
    });
    const feeds: FeedConfig[] = [
      makeFeed({ id: "f1", label: "F One", short: "f1", unit: "tok", color: "#010101", limits: limitsOf(1) }),
      makeFeed({ id: "f2", label: "F Two", short: "f2", unit: "tok", color: "#020202", limits: limitsOf(1) }),
      makeFeed({ id: "f3", label: "F Three", short: "f3", unit: "tok", color: "#030303", limits: limitsOf(1) }),
      makeFeed({ id: "f4", label: "F Four", short: "f4", unit: "tok", color: "#040404", limits: limitsOf(1) }),
      makeFeed({
        id: "f5",
        label: "F Five",
        short: "f5",
        unit: "tokens!",
        color: "#050505",
        limits: { hour: 300, day: 3000, week: 21_000 },
      }),
    ];
    const at = (used: number) => ({ used, startedAt: T0 });
    const state: Record<string, FeedState> = {
      f1: { windows: { hour: at(1), day: at(10), week: at(70) } },
      f2: { windows: { hour: at(2), day: at(20), week: at(140) } },
      f3: { windows: { hour: at(75), day: at(750), week: at(5_250) } },
      f4: { windows: { hour: at(4), day: at(40), week: at(280) } },
      f5: {
        windows: {
          hour: { used: 123.4, startedAt: T0 },
          day: { used: 1_500.75, startedAt: T0 },
          week: { used: 19_950, startedAt: T0 },
        },
      },
    };
    return { store: makeStore({ simulate: false, autoFocus: true, focusedFeedId: null, feeds, state }) };
  }

  it("emits the full shape with ordered window codes, hero exclusion, and 3-entry cap", () => {
    const { store } = payloadFixture();
    const payload = toDevicePayload(store, T0);

    expect(payload.i).toBe(5_000);
    expect(typeof payload.t).toBe("string");
    expect(payload.t).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(payload.auto).toBe(true);
    expect(payload.focus).toBe("f5");

    expect(payload.a).toBe(2);
    expect(payload.h).not.toBeNull();
    expect(payload.h?.id).toBe("f5");
    expect(payload.h?.n).toBe("F5");
    expect(payload.h?.c).toBe("#050505");
    expect(payload.h?.w.map((w) => w.k)).toEqual(["H", "D", "W"]);

    const byKey = new Map(payload.h!.w.map((w) => [w.k, w]));
    expect(byKey.get("H")).toMatchObject({ u: 123, l: 300, p: 41, lv: "ok" });
    expect(byKey.get("D")).toMatchObject({ u: 1_501, l: 3_000, p: 50, lv: "ok" });
    expect(byKey.get("W")).toMatchObject({ u: 19_950, l: 21_000, p: 95, lv: "crit" });
    payload.h!.w.forEach((w) => {
      expect(typeof w.u).toBe("number");
      expect(typeof w.l).toBe("number");
      expect(Number.isInteger(w.p)).toBe(true);
    });

    expect(payload.s.map((entry) => entry.id)).toEqual(["f1", "f2", "f3"]);
    expect(payload.s).toHaveLength(3);
    expect(payload.s[2]).toMatchObject({ n: "F3", p: 75, lv: "warn" });
    expect(payload.s.every((entry) => entry.id !== "f5")).toBe(true);
    payload.s.forEach((entry) => {
      expect(Number.isInteger(entry.p)).toBe(true);
    });
  });

  it("degrades gracefully for a store with no feeds", () => {
    const payload = toDevicePayload(makeStore({ feeds: [], state: {}, simulate: false }), T0);
    expect(payload.focus).toBeNull();
    expect(payload.h).toBeNull();
    expect(payload.s).toEqual([]);
    expect(payload.a).toBe(0);
  });
});
