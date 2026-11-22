import { describe, expect, it } from "vitest";
import { DEVICE_FEEDS_MAX } from "@/lib/display";
import { feedThresholds, toDevicePayload, toSnapshot } from "@/lib/quotas";
import { migrateStore } from "@/lib/seed";
import { SHOWREEL_PERIOD_MS } from "@/lib/showreel";
import { WINDOW_KEYS, type FeedConfig, type FeedState, type Store } from "@/lib/types";

const T0 = 1_700_000_000_000;
const MINUTE = 60_000;

function feed(id: string, overrides: Partial<FeedConfig> = {}): FeedConfig {
  return {
    id,
    label: id,
    short: id.toUpperCase(),
    unit: "%",
    color: "#000000",
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    ...overrides,
  };
}

/** Every window at `used` of 100; metered so live feeds count as reported. */
function state(used: number): FeedState {
  return {
    windows: {
      hour: { used, startedAt: T0 },
      day: { used, startedAt: T0 },
      week: { used, startedAt: T0 },
    },
    metered: [...WINDOW_KEYS],
  };
}

function store(feeds: FeedConfig[], states: Record<string, FeedState>, extra: Partial<Store> = {}): Store {
  return { title: "T", simulate: false, pollIntervalMs: 8000, feeds, state: states, lastTickAt: T0, ...extra };
}

describe("levels agree with the printed percent", () => {
  it("rounds before comparing with the thresholds, for feeds and windows", () => {
    const s = store([feed("a"), feed("b"), feed("c")], { a: state(69.6), b: state(89.5), c: state(69.4) });
    const byId = new Map(toDevicePayload(s, T0).f.map((f) => [f.id, f]));
    expect(byId.get("a")).toMatchObject({ p: 70, lv: "warn", wa: 70 });
    expect(byId.get("a")!.w.every((w) => w.p === 70 && w.lv === "warn")).toBe(true);
    expect(byId.get("b")).toMatchObject({ p: 90, lv: "crit", ca: 90 });
    expect(byId.get("c")).toMatchObject({ p: 69, lv: "ok" });
  });

  it("sends whole-percent thresholds and falls back when rounding collapses them", () => {
    expect(feedThresholds(feed("x", { warnAt: 70.4, critAt: 85.6 }))).toEqual({ warnAt: 70, critAt: 86 });
    expect(feedThresholds(feed("x", { warnAt: 70.1, critAt: 70.4 }))).toEqual({ warnAt: 70, critAt: 90 });
    const s = store([feed("x", { warnAt: 49.6, critAt: 74.5 })], { x: state(50) });
    expect(toDevicePayload(s, T0).f[0]).toMatchObject({ wa: 50, ca: 75, lv: "warn" });
  });

  it("falls back to 70/90 for an inverted pair through the payload", () => {
    const s = store([feed("x", { warnAt: 90, critAt: 60 })], { x: state(80) });
    expect(toDevicePayload(s, T0).f[0]).toMatchObject({ wa: 70, ca: 90, lv: "warn" });
  });
});

describe("alert count", () => {
  it("counts only the displayed eight: a crit ninth feed stays out", () => {
    const feeds = Array.from({ length: DEVICE_FEEDS_MAX + 1 }, (_, i) => feed(`f${i}`));
    const states = Object.fromEntries(feeds.map((f, i) => [f.id, state(i === DEVICE_FEEDS_MAX ? 99 : 10)]));
    const payload = toDevicePayload(store(feeds, states), T0);
    expect(payload.f).toHaveLength(DEVICE_FEEDS_MAX);
    expect(payload.f.some((f) => f.id === `f${DEVICE_FEEDS_MAX}`)).toBe(false);
    expect(payload.a).toBe(0);
  });

  it("does not count a stale feed even at crit", () => {
    const live = feed("claude", { source: "claude" });
    const s = store([live], { claude: state(95) }, {
      collectors: { firstRunAt: T0 - 60 * MINUTE, lastRunAt: T0, okAt: { claude: T0 - 30 * MINUTE } },
    });
    const payload = toDevicePayload(s, T0);
    expect(payload.f[0]).toMatchObject({ st: 1, lv: "crit" });
    expect(payload.a).toBe(0);
  });

  it("does not count a ghost at crit", () => {
    const payload = toDevicePayload(store([feed("g", { ghost: true })], { g: state(95) }), T0);
    expect(payload.f[0]).toMatchObject({ g: 1, lv: "crit" });
    expect(payload.a).toBe(0);
  });
});

describe("demo flags", () => {
  const feeds = [feed("anthropic"), feed("openai")];
  const states = { anthropic: state(10), openai: state(20) };

  it("sends do only for the showreel, never for the full-roster QA demo", () => {
    const origin = T0 - 10_000;
    const showreel = toDevicePayload(store(feeds, states, { demo: true, demoOrigin: origin }), T0);
    expect(showreel.do).toBe(origin);
    const full = toDevicePayload(store(feeds, states, { demo: true, demoMode: "full", demoOrigin: origin }), T0);
    expect(full.demo).toBe(1);
    expect(full.do).toBeUndefined();
  });

  it("never sends do: 0 for a legacy store with no origin", () => {
    const legacy = store(feeds, states, { demo: true });
    const now = T0 + 12_345;
    const payload = toDevicePayload(legacy, now);
    expect(payload.do).toBe(Math.floor(now / SHOWREEL_PERIOD_MS) * SHOWREEL_PERIOD_MS);
    expect(payload.do).toBeGreaterThan(0);
  });

  it("migration backfills the origin for a store already in demo, and only then", () => {
    const migrated = migrateStore(store([], {}, { demo: true }), T0);
    expect(migrated.demoOrigin).toBe(T0);
    const kept = migrateStore(store([], {}, { demo: true, demoOrigin: T0 - 5 }), T0);
    expect(kept.demoOrigin).toBe(T0 - 5);
    expect(migrateStore(store([], {}, { demo: false }), T0).demoOrigin).toBeUndefined();
  });
});

/** Only the given windows metered, each at `used` of 100. */
function meters(used: number, keys: (typeof WINDOW_KEYS)[number][]): FeedState {
  return { ...state(used), metered: keys };
}

describe("API feeds on the screens", () => {
  const feeds = [feed("sub"), feed("api", { group: "api", unit: "usd" })];
  const states = { sub: state(10), api: state(20) };

  it("are shown by default and when switched on", () => {
    expect(toDevicePayload(store(feeds, states), T0).f.map((f) => f.id)).toEqual(["sub", "api"]);
    expect(toDevicePayload(store(feeds, states, { apiOnScreens: true }), T0).f.map((f) => f.id)).toEqual([
      "sub",
      "api",
    ]);
  });

  it("stay off the device roster and its alert count when switched off", () => {
    const payload = toDevicePayload(store(feeds, { sub: state(10), api: state(95) }, { apiOnScreens: false }), T0);
    expect(payload.f.map((f) => f.id)).toEqual(["sub"]);
    expect(payload.a).toBe(0);
  });

  it("still count on the dashboard badge when switched off, since the dashboard lists them", () => {
    const hot = { sub: state(10), api: state(95) };
    const hidden = toSnapshot(store(feeds, hot, { apiOnScreens: false }), T0);
    expect(hidden.device.a).toBe(0);
    expect(hidden.alerts).toBe(1);
    expect(hidden.feeds.map((f) => f.id)).toEqual(["sub", "api"]);
    // Shown: badge and device footer are the same count.
    const shown = toSnapshot(store(feeds, hot), T0);
    expect(shown.alerts).toBe(shown.device.a);
    expect(shown.alerts).toBe(1);
  });

  it("still show in the full-roster demo with the switch off", () => {
    const payload = toDevicePayload(
      store(feeds, states, { apiOnScreens: false, demo: true, demoMode: "full", demoOrigin: T0 }),
      T0,
    );
    expect(payload.f.map((f) => f.id)).toContain("api");
  });
});

describe("one subscription's feeds stack", () => {
  const configured = new Set(["claude", "claude-fable", "codex", "opencode", "antigravity", "antigravity-3p"] as const);
  const src = (id: string, source: FeedConfig["source"]) => feed(id, { source });

  it("puts Fable directly under Claude when Claude has no 5H meter", () => {
    const feeds = [src("claude", "claude"), src("opencode", "opencode"), src("codex", "codex"), src("claude-fable", "claude-fable")];
    const states = {
      claude: meters(54, ["week"]),
      opencode: meters(64, ["hour", "week"]),
      codex: meters(51, ["week"]),
      "claude-fable": meters(29, ["week"]),
    };
    const ids = toDevicePayload(store(feeds, states), T0, new Set(configured)).f.map((f) => f.id);
    expect(ids).toEqual(["opencode", "claude", "claude-fable", "codex"]);
  });

  it("pulls Fable up from a lower tier when Claude has a 5H meter", () => {
    const feeds = [src("claude", "claude"), src("codex", "codex"), src("claude-fable", "claude-fable")];
    const states = {
      claude: meters(10, ["hour", "week"]),
      codex: meters(51, ["week"]),
      "claude-fable": meters(29, ["week"]),
    };
    const ids = toDevicePayload(store(feeds, states), T0, new Set(configured)).f.map((f) => f.id);
    expect(ids).toEqual(["claude", "claude-fable", "codex"]);
  });

  it("keeps a follower in place when its leader is not on the roster, and stacks Antigravity too", () => {
    const feeds = [
      src("codex", "codex"),
      src("claude-fable", "claude-fable"),
      src("antigravity-3p", "antigravity-3p"),
      src("antigravity", "antigravity"),
    ];
    const states = {
      codex: meters(51, ["week"]),
      "claude-fable": meters(29, ["week"]),
      "antigravity-3p": meters(5, ["hour", "week"]),
      antigravity: meters(7, ["hour", "week"]),
    };
    const ids = toDevicePayload(store(feeds, states), T0, new Set(configured)).f.map((f) => f.id);
    expect(ids).toEqual(["antigravity", "antigravity-3p", "codex", "claude-fable"]);
  });
});
