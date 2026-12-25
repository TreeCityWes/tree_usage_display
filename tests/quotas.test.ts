import { describe, expect, it } from "vitest";
import { DEFAULT_TITLE } from "@/lib/seed";
import {
  alertLevel,
  applyBurn,
  buildSnapshots,
  ingestUsage,
  rolloverWindows,
  slugify,
  tickStore,
  toDevicePayload,
  toSnapshot,
  uniqueId,
} from "@/lib/quotas";
import { clamp } from "@/lib/utils";
import {
  WINDOW_KEYS,
  type FeedConfig,
  type FeedSource,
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

/** A live feed's state after its first good collector reading. */
function reportedState(now: number, used = 0): FeedState {
  return { ...makeState(now, used), metered: [...WINDOW_KEYS] };
}

function makeStore(overrides: Partial<Store> = {}): Store {
  return {
    title: "USAGE MONITOR",
    simulate: true,
    pollIntervalMs: 5_000,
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

  it("rolls over an explicitly manual feed, disabled or not", () => {
    const state: FeedState = {
      windows: {
        hour: { used: 42, startedAt: T0 - HOUR_MS - 1 },
        day: { used: 42, startedAt: T0 - 1_000 },
        week: { used: 42, startedAt: T0 - 1_000 },
      },
    };
    for (const feed of [
      makeFeed({ source: "manual" }),
      makeFeed({ source: "manual", enabled: false }),
    ]) {
      expect(rolloverWindows(feed, state, T0).windows.hour).toEqual({ used: 0, startedAt: T0 });
    }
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
  it("snapshots every feed in store order with per-feed usage", () => {
    const a = makeFeed({ id: "a", label: "Alpha", short: "AL", unit: "u1", color: "#111111" });
    const b = makeFeed({ id: "b", label: "Beta", short: "BE", unit: "u2", color: "#222222" });
    const store = makeStore({
      feeds: [a, b],
      state: { a: makeState(T0, 10), b: makeState(T0, 90) },
    });
    const { feeds } = buildSnapshots(store, T0);
    expect(feeds.map((f) => f.id)).toEqual(["a", "b"]);
    expect(feeds[1].worstPct).toBe(90);
  });

  it("returns an empty list for a store with no feeds", () => {
    const { feeds } = buildSnapshots(makeStore({ feeds: [], state: {} }), T0);
    expect(feeds).toEqual([]);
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

  it("never hands out a name every object already has", () => {
    expect(uniqueId(slugify("Constructor"), [])).toBe("constructor-2");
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
    return { store: makeStore({ simulate: false, feeds, state }) };
  }

  it("emits the full shape with ordered window codes and integer percentages", () => {
    const { store } = payloadFixture();
    const payload = toDevicePayload(store, T0);

    expect(payload.i).toBe(5_000);
    expect(typeof payload.t).toBe("string");
    expect(payload.t).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(payload.a).toBe(2);

    const f5 = payload.f.find((f) => f.id === "f5");
    expect(f5).toBeDefined();
    expect(f5?.n).toBe("F5");
    expect(f5?.w.map((w) => w.k)).toEqual(["H", "D", "W"]);

    const byKey = new Map(f5!.w.map((w) => [w.k, w]));
    expect(byKey.get("H")).toMatchObject({ u: 123, l: 300, p: 41, lv: "ok" });
    expect(byKey.get("D")).toMatchObject({ u: 1_501, l: 3_000, p: 50, lv: "ok" });
    expect(byKey.get("W")).toMatchObject({ u: 19_950, l: 21_000, p: 95, lv: "crit" });
    payload.f.forEach((f) => {
      expect(Number.isInteger(f.p)).toBe(true);
      f.w.forEach((w) => {
        expect(typeof w.u).toBe("number");
        expect(typeof w.l).toBe("number");
        expect(Number.isInteger(w.p)).toBe(true);
      });
    });
  });

  it("carries the store title as an upper-cased 14-char header", () => {
    const { store } = payloadFixture();
    expect(toDevicePayload(store, T0).hdr).toBe("USAGE MONITOR");
    expect(toDevicePayload({ ...store, title: "wes rig" }, T0).hdr).toBe("WES RIG");
    expect(toDevicePayload({ ...store, title: "a very long title indeed" }, T0).hdr).toBe(
      "A VERY LONG TI",
    );
  });

  it("falls back to the default title when the title is empty", () => {
    const { store } = payloadFixture();
    expect(toDevicePayload({ ...store, title: "" }, T0).hdr).toBe(DEFAULT_TITLE);
  });

  it("degrades gracefully for a store with no feeds", () => {
    const payload = toDevicePayload(makeStore({ feeds: [], state: {}, simulate: false }), T0);
    expect(payload.f).toEqual([]);
    expect(payload.a).toBe(0);
  });

  it("drops disabled feeds from the roster and alert count", () => {
    const { store } = payloadFixture();
    const feeds = store.feeds.map((feed) =>
      feed.id === "f3" || feed.id === "f5" ? { ...feed, enabled: false } : feed,
    );
    const payload = toDevicePayload({ ...store, feeds }, T0);

    // Config order holds within a tier; usage never re-sorts the roster.
    expect(payload.f.map((f) => f.id)).toEqual(["f1", "f2", "f4"]);
    // f5 (crit) and f3 (warn) were the only alerts.
    expect(payload.a).toBe(0);
  });

  it("orders the roster: plan meters in config order, then usd feeds, ghosts last", () => {
    const feeds: FeedConfig[] = [
      makeFeed({ id: "ghosty", unit: "usd", ghost: true }),
      makeFeed({ id: "cool", unit: "%" }),
      makeFeed({ id: "balance", unit: "usd" }),
      makeFeed({ id: "hot", unit: "%" }),
    ];
    const at = (used: number) => ({ used, startedAt: T0 });
    const state: Record<string, FeedState> = {
      ghosty: { windows: { hour: at(99), day: at(990), week: at(6_930) } },
      cool: { windows: { hour: at(5), day: at(50), week: at(350) } },
      balance: { windows: { hour: at(50), day: at(500), week: at(3_500) } },
      hot: { windows: { hour: at(80), day: at(800), week: at(5_600) } },
    };
    const store: Store = {
      simulate: false,
      pollIntervalMs: 8000,
      title: "USAGE MONITOR",
      feeds,
      state,
      lastTickAt: T0,
    };
    const payload = toDevicePayload(store, T0);
    // cool before hot (config order, despite 5% < 80%), then the usd feed, then the ghost despite 99%.
    expect(payload.f.map((f) => f.id)).toEqual(["cool", "hot", "balance", "ghosty"]);
  });

  it("places week/month-only plans below subscription feeds with short windows", () => {
    const feeds: FeedConfig[] = [
      makeFeed({ id: "codex", unit: "%", source: "codex", group: "sub" }),
      makeFeed({ id: "claude", unit: "%", source: "claude", group: "sub" }),
      makeFeed({ id: "cursor", unit: "%", source: "cursor", group: "sub" }),
      makeFeed({ id: "kimi", unit: "%", source: "kimi", group: "sub" }),
    ];
    const at = (used: number, code?: string) => ({ used, startedAt: T0, code });
    const state: Record<string, FeedState> = {
      codex: {
        windows: { hour: at(0), day: at(0), week: at(99) },
        metered: ["week"],
      },
      claude: {
        windows: { hour: at(10, "5H"), day: at(0), week: at(10) },
        metered: ["hour", "week"],
      },
      cursor: {
        windows: { hour: at(0), day: at(0), week: at(98, "M") },
        metered: ["week"],
      },
      kimi: {
        windows: { hour: at(20, "5H"), day: at(0), week: at(20) },
        metered: ["hour", "week"],
      },
    };

    const payload = toDevicePayload(makeStore({ simulate: false, feeds, state }), T0);
    // Short-window plans first (config order: claude, kimi), then week/month-only plans.
    expect(payload.f.map((f) => f.id)).toEqual(["claude", "kimi", "codex", "cursor"]);
  });

  it("renders a BAL-coded window as dollars even on a percent feed", () => {
    // Moonshot Open Platform: the kimi feed stays unit "%" (seed migration pins
    // it there), but the collector marks the balance window code "BAL" — the
    // device must show remaining dollars, not a fake percent.
    const feed = makeFeed({ id: "kimi", unit: "%", source: "kimi", limits: { hour: 100, day: 100, week: 100 } });
    const state: Record<string, FeedState> = {
      kimi: {
        windows: {
          hour: { used: 0, startedAt: T0 },
          day: { used: 0, startedAt: T0 },
          week: { used: 38.5, startedAt: T0, code: "BAL" },
        },
        metered: ["week"],
      },
    };
    const payload = toDevicePayload(makeStore({ simulate: false, feeds: [feed], state }), T0);
    const entry = payload.f.find((f) => f.id === "kimi");
    expect(entry).toBeDefined();
    expect(entry?.w).toHaveLength(1);
    expect(entry?.w[0].k).toBe("BAL");
    // BAL shows remaining: limit 100 - used 38.5.
    expect(entry?.w[0].d).toBe("$61.50");
    expect(entry?.pd).toBe("$61.50");
  });

  it("tags every roster entry with its page and orders SUBSCRIPTION before API", () => {
    const feeds: FeedConfig[] = [
      makeFeed({ id: "spend", unit: "usd", group: "api" }),
      makeFeed({ id: "plan", unit: "%", group: "sub" }),
      makeFeed({ id: "untagged" }),
    ];
    const state: Record<string, FeedState> = {
      spend: makeState(T0, 90),
      plan: makeState(T0, 10),
      untagged: makeState(T0, 50),
    };
    const payload = toDevicePayload(makeStore({ simulate: false, feeds, state }), T0);
    // Untagged feeds default to the SUBSCRIPTION page; API feeds sort below the
    // whole sub block even when hotter, so the device pages stay contiguous.
    expect(payload.f.map((f) => [f.id, f.pg])).toEqual([
      ["plan", "S"],
      ["untagged", "S"],
      ["spend", "A"],
    ]);
  });

  it("emits the orientation flag for the firmware", () => {
    const { store } = payloadFixture();
    expect(toDevicePayload(store, T0).o).toBe(0);
    expect(toDevicePayload({ ...store, orientation: "portrait" }, T0).o).toBe(0);
    expect(toDevicePayload({ ...store, orientation: "landscape" }, T0).o).toBe(1);
  });

  it("drops collector feeds whose credential is missing, except in demo mode", () => {
    const feeds: FeedConfig[] = [
      makeFeed({ id: "claude", source: "claude", unit: "%" }),
      makeFeed({ id: "openai", source: "openai", unit: "usd" }),
      makeFeed({ id: "hand", source: "manual" }),
    ];
    const state: Record<string, FeedState> = {
      claude: reportedState(T0, 95),
      openai: reportedState(T0, 95),
      hand: makeState(T0, 10),
    };
    const store = makeStore({ simulate: false, feeds, state });
    const configured = new Set<FeedSource>(["claude"]);

    const payload = toDevicePayload(store, T0, configured);
    // Manual feeds never need a credential; keyless openai is left off entirely
    // — no ghost row — and its crit state stays out of the alert count.
    expect(payload.f.map((f) => f.id).sort()).toEqual(["claude", "hand"]);
    expect(payload.a).toBe(1);

    const demo = toDevicePayload({ ...store, demo: true, demoMode: "full" }, T0, configured);
    expect(demo.f.map((f) => f.id).sort()).toEqual(["claude", "hand", "openai"]);
  });

  it("sends no windows for a live feed that has never reported, instead of a fake 0%", () => {
    const feeds: FeedConfig[] = [makeFeed({ id: "claude", source: "claude", unit: "%" })];
    const store = makeStore({ simulate: false, feeds, state: { claude: makeState(T0, 0) } });

    const waiting = toDevicePayload(store, T0, new Set<FeedSource>(["claude"])).f[0];
    // The device draws WAITING for an empty window list; 0% would read as "plenty left".
    expect(waiting.w).toEqual([]);
    expect(waiting.lv).toBe("ok");
    expect(buildSnapshots(store, T0).feeds[0].windows.hour.metered).toBe(false);

    // After the first reading the provider's own windows show up.
    const reported = makeStore({
      simulate: false,
      feeds,
      state: { claude: { ...makeState(T0, 40), metered: ["hour", "week"] } },
    });
    expect(toDevicePayload(reported, T0).f[0].w).toHaveLength(2);

    // Demo recordings still synthesize every window for a feed that never reported.
    expect(toDevicePayload({ ...store, demo: true, demoMode: "full" }, T0).f[0].w).toHaveLength(3);
  });

  it("shows the true balance above the budget and pins overdraft at $0 left", () => {
    const feed = makeFeed({ id: "grok", unit: "usd", source: "grok", limits: { hour: 5, day: 20, week: 80 } });
    const balState = (used: number): FeedState => ({
      windows: {
        hour: { used: 0, startedAt: T0 },
        day: { used: 0, startedAt: T0 },
        week: { used, startedAt: T0, code: "BAL" },
      },
      metered: ["week"],
    });

    const above = toDevicePayload(
      makeStore({ simulate: false, feeds: [feed], state: { grok: balState(-20) } }),
      T0,
    ).f[0];
    // $100 in the account against an $80 budget: bar pins at 0%, dollars stay honest.
    expect(above.w[0]).toMatchObject({ k: "BAL", p: 0, d: "$100" });
    expect(above.lv).toBe("ok");

    const overdrawn = toDevicePayload(
      makeStore({ simulate: false, feeds: [feed], state: { grok: balState(92.5) } }),
      T0,
    ).f[0];
    // Overdraft: used runs past the cap (crit) and remaining clamps to $0 — no Math.abs.
    expect(overdrawn.w[0]).toMatchObject({ k: "BAL", d: "$0.00" });
    expect(overdrawn.w[0].p).toBeGreaterThan(100);
    expect(overdrawn.lv).toBe("crit");
  });
});

describe("toSnapshot", () => {
  it("keeps disabled feeds flagged for /config but out of the alert count and device payload", () => {
    const feeds: FeedConfig[] = [
      makeFeed({ id: "on" }),
      makeFeed({ id: "off", enabled: false }),
    ];
    const store = makeStore({
      simulate: false,
      feeds,
      state: { on: makeState(T0, 10), off: makeState(T0, 95) },
    });
    const snapshot = toSnapshot(store, T0);

    expect(snapshot.feeds.map((f) => f.id)).toEqual(["on", "off"]);
    expect(snapshot.feeds.map((f) => f.enabled)).toEqual([true, false]);
    expect(snapshot.alerts).toBe(0);
    expect(snapshot.device.f.map((f) => f.id)).toEqual(["on"]);
  });

  it("mirrors the device alert count even when configured filtering shrinks the roster", () => {
    const feeds: FeedConfig[] = [
      makeFeed({ id: "claude", source: "claude", unit: "%" }),
      makeFeed({ id: "openai", source: "openai", unit: "usd" }),
    ];
    const store = makeStore({
      simulate: false,
      feeds,
      state: { claude: reportedState(T0, 95), openai: reportedState(T0, 95) },
    });
    const snapshot = toSnapshot(store, T0, new Set<FeedSource>(["claude"]));
    // Both feeds sit at crit, but only the configured one is on the device — the
    // dashboard badge counts the same roster, so the two can never disagree.
    expect(snapshot.device.a).toBe(1);
    expect(snapshot.alerts).toBe(1);
    // /config still sees everything, flagged rather than filtered.
    expect(snapshot.feeds).toHaveLength(2);
    expect(snapshot.feeds.map((f) => f.configured)).toEqual([true, false]);
  });
});
