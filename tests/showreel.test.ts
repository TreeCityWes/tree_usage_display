import { describe, expect, it } from "vitest";
import { countAlerts, formatEta, toDevicePayload } from "@/lib/quotas";
import {
  SHOWREEL_EARLY_MS,
  SHOWREEL_PERIOD_MS,
  SHOWREEL_STEP_MS,
  backgroundPercent,
  showreelFeeds,
  showreelLevel,
  showreelStep,
} from "@/lib/showreel";
import type { DeviceFeed, FeedConfig, FeedState, Store } from "@/lib/types";

const ORIGIN = 1_700_000_000_000;
const at = (step: number) => ORIGIN + step * SHOWREEL_STEP_MS + 150;
const eta = (t: number) => `ETA@${t}`;

function demoStore(overrides: Partial<Store> = {}): Store {
  return {
    title: "USAGE MONITOR",
    simulate: false,
    pollIntervalMs: 8_000,
    feeds: [],
    state: {},
    lastTickAt: ORIGIN,
    demo: true,
    demoOrigin: ORIGIN,
    ...overrides,
  };
}

describe("showreel story", () => {
  it("plays the climb 58 → 74 → 84 → 93 → 93 → 3 → 8 → 14 on the first feed, then loops", () => {
    const climb = Array.from({ length: 8 }, (_, k) => showreelFeeds(at(k), ORIGIN, eta)[0].p);
    expect(climb).toEqual([58, 74, 84, 93, 93, 3, 8, 14]);
    expect(showreelFeeds(at(8), ORIGIN, eta)[0].p).toBe(58);
    expect(showreelFeeds(ORIGIN + SHOWREEL_PERIOD_MS + 150, ORIGIN, eta)[0].p).toBe(58);
  });

  it("crosses warn at step 1 and crit at step 3, with levels from the 70/90 thresholds", () => {
    const levels = Array.from({ length: 8 }, (_, k) => showreelFeeds(at(k), ORIGIN, eta)[0].lv);
    expect(levels).toEqual(["ok", "warn", "warn", "crit", "crit", "ok", "ok", "ok"]);
    expect(showreelLevel(69)).toBe("ok");
    expect(showreelLevel(70)).toBe("warn");
    expect(showreelLevel(90)).toBe("crit");
  });

  it("shows one step-anchored ETA during the crit approach and hold", () => {
    const etas = Array.from({ length: 8 }, (_, k) => showreelFeeds(at(k), ORIGIN, eta)[0].eta);
    expect(etas.map((e) => e !== undefined)).toEqual([false, false, false, true, true, false, false, false]);
    // Same text on both steps and on any poll within them, so two screens never disagree.
    const anchored = `ETA@${ORIGIN + 3 * SHOWREEL_STEP_MS + 6 * 60_000}`;
    expect(etas[3]).toBe(anchored);
    expect(etas[4]).toBe(anchored);
    expect(showreelFeeds(at(4) + 7_000, ORIGIN, eta)[0].eta).toBe(anchored);
    // The next loop anchors to its own step 3.
    expect(showreelFeeds(at(11), ORIGIN, eta)[0].eta).toBe(
      `ETA@${ORIGIN + 11 * SHOWREEL_STEP_MS + 6 * 60_000}`,
    );
  });

  it("counts the climbing window's reset down and wraps it at the reset step", () => {
    const resets = Array.from({ length: 8 }, (_, k) => showreelFeeds(at(k), ORIGIN, eta)[0].w[0].r);
    expect(resets).toEqual([50, 40, 30, 20, 10, 1440, 1439, 1438]);
  });

  it("projects full in the future and before the window resets, for any poll in the step", () => {
    // Read the projected instant back out of the payload, so this checks what
    // the screens print against the reset they print beside it.
    for (const k of [3, 4, 11, 12]) {
      for (const offset of [-SHOWREEL_EARLY_MS + 1, 150, SHOWREEL_STEP_MS - SHOWREEL_EARLY_MS - 1]) {
        const now = ORIGIN + k * SHOWREEL_STEP_MS + offset;
        const climber = showreelFeeds(now, ORIGIN, eta)[0];
        const fullAt = Number(climber.eta!.slice("ETA@".length));
        expect(fullAt).toBeGreaterThan(now);
        expect(fullAt).toBeLessThan(now + (climber.w[0].r ?? 0) * 60_000);
      }
    }
  });

  it("serves one identical frame to every poll inside a step, so the two screens agree", () => {
    // The real formatter prints minutes, so this also covers a minute rollover mid-step.
    for (let k = 0; k < 24; k++) {
      const start = ORIGIN + k * SHOWREEL_STEP_MS;
      const first = showreelFeeds(start - SHOWREEL_EARLY_MS, ORIGIN, formatEta);
      for (const offset of [0, 150, 4_000, SHOWREEL_STEP_MS - SHOWREEL_EARLY_MS - 1]) {
        expect(showreelFeeds(start + offset, ORIGIN, formatEta)).toEqual(first);
      }
      // ...and the next poll after the boundary is a different frame.
      expect(showreelFeeds(start + SHOWREEL_STEP_MS - SHOWREEL_EARLY_MS, ORIGIN, formatEta)).not.toEqual(first);
    }
  });

  it("keeps used / limit equal to the printed percent", () => {
    for (let k = 0; k < 8; k++) {
      showreelFeeds(at(k), ORIGIN, eta).forEach((f) =>
        f.w.forEach((w) => {
          expect(Number.isInteger(w.u)).toBe(true);
          // Integer form, so 58/100*100 floating error cannot creep in.
          expect(w.u * 100).toBe(w.p * w.l);
        }),
      );
    }
  });

  it("tolerates polls slightly early, but not a whole step early", () => {
    const boundary = ORIGIN + 3 * SHOWREEL_STEP_MS;
    expect(showreelStep(boundary - SHOWREEL_EARLY_MS + 100, ORIGIN).step).toBe(3);
    expect(showreelStep(boundary - SHOWREEL_EARLY_MS - 100, ORIGIN).step).toBe(2);
    expect(showreelStep(boundary + 150, ORIGIN).step).toBe(3);
    expect(showreelStep(boundary + SHOWREEL_STEP_MS - SHOWREEL_EARLY_MS - 100, ORIGIN).step).toBe(3);
  });

  it("keeps the dial window the worst one, so p always tracks windows[0]", () => {
    for (let k = 0; k < 8; k++) {
      showreelFeeds(at(k), ORIGIN, eta).forEach((feed) => {
        expect(feed.p).toBe(feed.w[0].p);
        feed.w.forEach((w) => expect(w.p).toBeLessThanOrEqual(feed.p));
      });
    }
  });

  it("moves exactly one background feed by 2 points per poll", () => {
    const backgrounds = (k: number) => showreelFeeds(at(k), ORIGIN, eta).slice(1).map((f) => f.p);
    // The opening frame shows the bases; the first move is at the next boundary.
    expect(backgrounds(0)).toEqual([41, 23, 12]);
    expect(backgrounds(1)).toEqual([43, 23, 12]);
    expect(backgrounds(2)).toEqual([43, 25, 12]);
    expect(backgrounds(3)).toEqual([43, 25, 14]);
    expect(backgrounds(4)).toEqual([41, 25, 14]);
    for (let k = 1; k < 24; k++) {
      const prev = backgrounds(k - 1);
      const next = backgrounds(k);
      const changed = next.filter((p, j) => p !== prev[j]);
      expect(changed).toHaveLength(1);
      next.forEach((p, j) => expect(Math.abs(p - prev[j])).toBeLessThanOrEqual(2));
    }
    expect(backgroundPercent(41, 0, 0)).toBe(41);
    expect(backgroundPercent(41, 0, 1)).toBe(43);
    expect(backgroundPercent(41, 0, 4)).toBe(41);
    expect(backgroundPercent(23, 1, 1)).toBe(23);
  });

  it("depends only on time since the origin, clamped before it", () => {
    // Same offset from two different origins gives the same frame.
    const other = ORIGIN + 1_234_567;
    const shift = (t: number) => t - ORIGIN + other;
    expect(showreelFeeds(shift(at(2)), other, () => "x")).toEqual(showreelFeeds(at(2), ORIGIN, () => "x"));
    expect(showreelStep(ORIGIN - 5_000, ORIGIN)).toEqual({ global: 0, step: 0 });
    expect(showreelStep(at(9), ORIGIN)).toEqual({ global: 9, step: 1 });
    expect(showreelStep(Number.NaN, ORIGIN)).toEqual({ global: 0, step: 0 });
  });

  it("trails the secondary windows at 40% of the dial window", () => {
    const climber = showreelFeeds(at(3), ORIGIN, eta)[0];
    expect(climber.w.map((w) => [w.k, w.p])).toEqual([["D", 93], ["W", 37], ["M", 37]]);
    const openai = showreelFeeds(at(1), ORIGIN, eta)[1];
    expect(openai.w.map((w) => [w.k, w.p])).toEqual([["D", 43], ["W", 25]]);
    // The spec's "Others" column, step by step.
    const others = Array.from({ length: 8 }, (_, k) => showreelFeeds(at(k), ORIGIN, eta)[0].w[1].p);
    expect(others).toEqual([23, 29, 33, 37, 37, 1, 3, 5]);
  });

  it("gives every window a level that matches its printed percent and the feed's ticks", () => {
    for (let k = 0; k < 24; k++) {
      showreelFeeds(at(k), ORIGIN, eta).forEach((f) => {
        const level = (p: number) => (p >= f.ca! ? "crit" : p >= f.wa! ? "warn" : "ok");
        expect(f.lv).toBe(level(f.p));
        f.w.forEach((w) => expect(w.lv).toBe(level(w.p)));
        // Background feeds never raise an alert.
        if (f.id !== "anthropic") expect(f.p).toBeLessThan(f.wa!);
      });
    }
  });

  it("uses only published-API feeds with dollar displays and the default thresholds", () => {
    const feeds = showreelFeeds(at(0), ORIGIN, eta);
    expect(feeds.map((f) => f.id)).toEqual(["anthropic", "openai", "grok", "kimi-api"]);
    feeds.forEach((f) => {
      expect(f.pg).toBe("A");
      expect(f.u).toBe("usd");
      expect(f.pd).toMatch(/^\$\d/);
      expect(f).toMatchObject({ wa: 70, ca: 90, g: 0 });
    });
    // BAL shows what is left: 12% of $100 spent leaves $88.00.
    expect(feeds[3].w[0].d).toBe("$88.00");
  });
});

describe("device payload: showreel and sync fields", () => {
  it("shows Runway on the five-gauge Drawer Meters demo and clears it at reset", () => {
    const store = demoStore({ face: "drawer-meters" });
    const frames = Array.from({ length: 8 }, (_, k) => toDevicePayload(store, at(k)));
    expect(frames.every(({ f }) => f.length === 5 && f[4].p === 50)).toBe(true);
    const forecast = { k: "D", m: 6 };
    expect(frames.map(({ f }) => f[0].rw)).toEqual([
      undefined, undefined, undefined, forecast, forecast, undefined, undefined, undefined,
    ]);
    expect(frames.map(({ a }) => a)).toEqual([0, 1, 1, 1, 1, 0, 0, 0]);
  });
  it("serves the showreel by default when demo is on, with e and do", () => {
    const payload = toDevicePayload(demoStore(), at(3));
    expect(payload.demo).toBe(1);
    expect(payload.e).toBe(at(3));
    expect(payload.do).toBe(ORIGIN);
    expect(payload.f.map((f) => f.id)).toEqual(["anthropic", "openai", "grok", "kimi-api"]);
    expect(payload.f[0].p).toBe(93);
    expect(payload.f[0].eta).toBe(formatEta(ORIGIN + 3 * SHOWREEL_STEP_MS + 6 * 60_000));
    expect(payload.a).toBe(1);
  });

  it("counts the showreel alert only while the climber is at warn or crit", () => {
    const alerts = Array.from({ length: 8 }, (_, k) => toDevicePayload(demoStore(), at(k)).a);
    expect(alerts).toEqual([0, 1, 1, 1, 1, 0, 0, 0]);
  });

  it("omits do outside demo mode but always sends e", () => {
    const payload = toDevicePayload(demoStore({ demo: false }), at(0));
    expect(payload.demo).toBe(0);
    expect(payload.e).toBe(at(0));
    expect(payload.do).toBeUndefined();
  });

  it("sends each real feed's own thresholds as wa/ca", () => {
    const feeds: FeedConfig[] = [
      { id: "tight", label: "Tight", short: "TIGHT", unit: "%", color: "#000", limits: { hour: 100, day: 100, week: 100 }, burnPerMinute: 0, warnAt: 50, critAt: 75 },
      { id: "plain", label: "Plain", short: "PLAIN", unit: "%", color: "#000", limits: { hour: 100, day: 100, week: 100 }, burnPerMinute: 0 },
    ];
    const windows = (used: number) => ({
      hour: { used, startedAt: ORIGIN },
      day: { used, startedAt: ORIGIN },
      week: { used, startedAt: ORIGIN },
    });
    const state: Record<string, FeedState> = { tight: { windows: windows(60) }, plain: { windows: windows(60) } };
    const payload = toDevicePayload(demoStore({ demo: false, feeds, state }), ORIGIN);
    expect(payload.f.find((f) => f.id === "tight")).toMatchObject({ wa: 50, ca: 75, lv: "warn" });
    expect(payload.f.find((f) => f.id === "plain")).toMatchObject({ wa: 70, ca: 90, lv: "ok" });
    expect(payload.a).toBe(1);
  });
});

describe("countAlerts", () => {
  const feed = (overrides: Partial<DeviceFeed>): DeviceFeed => ({
    id: "x",
    n: "X",
    u: "%",
    p: 95,
    lv: "crit",
    g: 0,
    pg: "S",
    w: [{ k: "5H", u: 95, l: 100, p: 95, lv: "crit", r: 30 }],
    ...overrides,
  });

  it("counts fresh, metered, non-ghost feeds at warn or crit", () => {
    expect(countAlerts([feed({}), feed({ lv: "warn", p: 75 })])).toBe(2);
  });

  it("ignores ok, ghost, stale and waiting (unmetered) feeds", () => {
    expect(
      countAlerts([
        feed({ lv: "ok", p: 10 }),
        feed({ g: 1 }),
        feed({ st: 1 }),
        feed({ w: [] }),
      ]),
    ).toBe(0);
  });
});
