import { describe, expect, it } from "vitest";
import { glyphInk, motionInk, rowResetText } from "@/components/phone-tile";
import { headline } from "@/lib/alert-message";
import { alertTransitions, allIdle, windowEvent } from "@/lib/alerts";
import { parseClaudeWindows } from "@/lib/collectors/claude";
import { alphaBlend, blend565, css565, rgb565 } from "@/lib/contrast";
import {
  applyCollectorWindows,
  buildSnapshots,
  countAlerts,
  demoStore,
  readingKeys,
  toDevicePayload,
} from "@/lib/quotas";
import { DEFAULT_FEEDS } from "@/lib/seed";
import { THEME_PRESETS, themeFromWire, UNLIT_ALPHA, unlitColor } from "@/lib/theme";
import { detailWindows, dialWindow, hasReset, isIdle, rowLabelText, rowWindows, statusItem, tileDescription } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow, FeedSnapshot, FeedSource, Store } from "@/lib/types";

const NOW = Date.parse("2026-11-22T14:00:00Z");
const WEEK_RESET = NOW + 3 * 24 * 60 * 60 * 1000;

function baseStore(): Store {
  return {
    title: "T",
    simulate: false,
    pollIntervalMs: 8000,
    feeds: DEFAULT_FEEDS.map((f) => ({ ...f, enabled: f.id === "claude" })),
    state: {},
    lastTickAt: NOW,
  };
}

/**
 * A feed with an idle 5H beside a running weekly meter. Claude no longer reports one (plans without a
 * 5-hour limit send no meter, and the window is left out), so the idle state is built directly: the
 * store, alert and payload rules for idle windows stay in place for any collector that sends one.
 */
function idleStore(now = NOW): Store {
  return applyCollectorWindows(
    baseStore(),
    "claude",
    { hour: { used: 0, code: "5H", idle: true }, week: { used: 93, resetAt: WEEK_RESET } },
    now,
  );
}

/** The alert headline for a snapshot of baseStore's Claude feed. */
const message = (snap: FeedSnapshot, kind: "crit" | "recover") =>
  headline(windowEvent(kind, baseStore().feeds.find((f) => f.id === snap.id)!, undefined, snap, NOW));

function claudeDevice(store: Store, now = NOW): DeviceFeed {
  const feed = toDevicePayload(store, now, new Set(["claude"])).f.find((f) => f.id === "claude");
  if (!feed) throw new Error("claude not on the roster");
  return feed;
}

describe("parseClaudeWindows", () => {
  it("keeps a running 5H meter as a normal window", () => {
    const w = parseClaudeWindows({
      five_hour: { utilization: 12, resets_at: "2026-11-22T16:00:00Z" },
      seven_day: { utilization: 40 },
    });
    expect(w?.hour).toEqual({ used: 12, resetAt: Date.parse("2026-11-22T16:00:00Z"), code: "5H" });
    expect(w?.hour?.idle).toBeUndefined();
    expect(w?.week).toMatchObject({ used: 40 });
  });

  it("leaves the 5H out when five_hour is null, missing, or has no utilization", () => {
    for (const body of [
      { five_hour: null, seven_day: { utilization: 5 } },
      { seven_day: { utilization: 5 } },
      { five_hour: { utilization: null }, seven_day: { utilization: 5 } },
    ]) {
      const w = parseClaudeWindows(body);
      expect(w).not.toHaveProperty("hour");
      expect(w?.week).toMatchObject({ used: 5 });
    }
  });

  it("puts Claude on the roster with its weekly row alone when the plan has no 5-hour limit", () => {
    const body = { five_hour: null, seven_day: { utilization: 93, resets_at: new Date(WEEK_RESET).toISOString() } };
    const store = applyCollectorWindows(baseStore(), "claude", parseClaudeWindows(body)!, NOW);
    expect(store.state.claude.metered).toEqual(["week"]);
    expect(claudeDevice(store).w.map((w) => w.k)).toEqual(["W"]);
  });

  it("returns null when neither meter is present", () => {
    expect(parseClaudeWindows({})).toBeNull();
    expect(parseClaudeWindows({ five_hour: null, seven_day: null })).toBeNull();
    expect(parseClaudeWindows(null)).toBeNull();
  });
});

describe("idle window in the store", () => {
  it("stores the idle 5H as metered with used 0, no resetAt and no sample", () => {
    const store = idleStore();
    const state = store.state.claude;
    expect(state.metered).toContain("hour");
    expect(state.windows.hour).toEqual({ used: 0, startedAt: NOW, code: "5H", idle: true });
    expect(state.samples?.hour ?? []).toEqual([]);
    expect(state.samples?.week?.map((s) => s.used)).toEqual([93]);
  });

  it("drops the idle flag when the 5H meter starts again", () => {
    const idle = idleStore();
    const next = applyCollectorWindows(
      idle,
      "claude",
      parseClaudeWindows({ five_hour: { utilization: 4, resets_at: new Date(NOW + 4 * 3600_000).toISOString() }, seven_day: { utilization: 93 } })!,
      NOW + 60_000,
    );
    expect(next.state.claude.windows.hour.idle).toBeUndefined();
    expect(claudeDevice(next, NOW + 60_000).w.find((w) => w.k === "5H")).not.toHaveProperty("i");
  });

  it("leaves the idle 5H out of the worst value, level and alert text", () => {
    const store = idleStore();
    const snap = buildSnapshots(store, NOW, new Set(["claude"])).feeds.find((f) => f.id === "claude")!;
    expect(snap.windows.hour.idle).toBe(true);
    expect(snap.windows.hour.level).toBe("ok");
    expect(readingKeys(snap.windows)).toEqual(["week"]);
    expect(snap.worstPct).toBe(93);
    expect(snap.level).toBe("crit");
    expect(message(snap, "crit")).toBe("Claude at 93% of its weekly limit");
  });

  it("a feed whose only reading is idle reads 0% and never alerts", () => {
    // A 5H-only Claude body is impossible, so build the idle state directly.
    const store = applyCollectorWindows(baseStore(), "claude", { hour: { used: 0, code: "5H", idle: true } }, NOW);
    const snap = buildSnapshots(store, NOW, new Set(["claude"])).feeds.find((f) => f.id === "claude")!;
    expect(snap.worstPct).toBe(0);
    expect(snap.level).toBe("ok");
    expect(snap.eta).toBeUndefined();
    expect(message(snap, "recover")).toBe("Claude recovered, now 0%");
  });
});

describe("idle window on the device payload", () => {
  it("sends the idle 5H as u 0, p 0, lv ok and i 1, with no reset", () => {
    const feed = claudeDevice(idleStore());
    const five = feed.w.find((w) => w.k === "5H");
    // No `r`: an idle window has no reset, and a countdown that slid forward every poll would read as one.
    expect(five).toEqual({ k: "5H", u: 0, l: 100, p: 0, lv: "ok", i: 1 });
    expect(five).not.toHaveProperty("r");
    // Later polls send the same thing: nothing counts down while the window stays idle.
    const later = claudeDevice(idleStore(), NOW + 47 * 60_000).w.find((w) => w.k === "5H");
    expect(later).toEqual(five);
    // The payload is JSON, so the key is absent on the wire too (firmware reads a missing `r` as -1, no reset).
    expect(JSON.stringify(five)).not.toContain('"r"');
    const week = feed.w.find((w) => w.k === "W");
    expect(week).not.toHaveProperty("i");
    expect(week?.r).toBe(3 * 24 * 60);
    // The feed's worst value and level come from the week alone.
    expect(feed.p).toBe(93);
    expect(feed.lv).toBe("crit");
    expect(countAlerts([feed])).toBe(1);
  });

  it("never draws pd or d from an idle window", () => {
    const store = applyCollectorWindows(baseStore(), "claude", { hour: { used: 0, code: "5H", idle: true } }, NOW);
    const feed = claudeDevice(store);
    expect(feed.w[0]).toMatchObject({ k: "5H", i: 1 });
    expect(feed.w[0]).not.toHaveProperty("d");
    expect(feed.pd).toBeUndefined();
    expect(feed.lv).toBe("ok");
    expect(countAlerts([feed])).toBe(0);
  });

  it("the demo roster never carries an idle window", () => {
    const store = idleStore();
    const demo = toDevicePayload({ ...demoStore(store, NOW), demo: true }, NOW, new Set(["claude"]));
    expect(demo.f.flatMap((f) => f.w).some((w) => w.i === 1)).toBe(false);
  });
});

const win = (k: string, p: number, extra: Partial<DeviceWindow> = {}): DeviceWindow => ({
  k,
  u: p,
  l: 100,
  p,
  lv: p >= 90 ? "crit" : p >= 70 ? "warn" : "ok",
  r: 120,
  ...extra,
});
/** An idle window exactly as the server sends it: no `r`. */
const idle5h: DeviceWindow = { k: "5H", u: 0, l: 100, p: 0, lv: "ok", i: 1 };
const idleWin = (k: string): DeviceWindow => ({ ...idle5h, k });
const feedOf = (w: DeviceWindow[], extra: Partial<DeviceFeed> = {}): DeviceFeed => ({
  id: "claude",
  n: "CLAUDE",
  u: "%",
  p: Math.max(0, ...w.filter((x) => !x.i).map((x) => x.p)),
  lv: "ok",
  g: 0,
  w,
  ...extra,
});

describe("idle window on the phone", () => {
  it("isIdle reads the i marker", () => {
    expect(isIdle(idle5h)).toBe(true);
    expect(isIdle(win("5H", 0))).toBe(false);
  });

  it("never picks the idle window for the dial, and lists it last in the rows", () => {
    const feed = feedOf([idle5h, win("W", 40)]);
    expect(dialWindow(feed)?.k).toBe("W");
    const three = feedOf([idle5h, win("W", 40), win("M", 20)]);
    expect(dialWindow(three)?.k).toBe("W");
    expect(rowWindows(three, 2).map((w) => w.k)).toEqual(["M", "5H"]);
  });

  it("labels the idle row `idle` and gives it no reset text", () => {
    expect(rowLabelText(idle5h, 200, 12, true)).toMatchObject({ code: "5H", value: "idle" });
    expect(rowResetText(idle5h, null, 200, 12)).toBe("");
    expect(rowResetText(win("5H", 10, { r: 90 }), null, 200, 12)).not.toBe("");
  });

  it("says idle to a screen reader", () => {
    expect(tileDescription(feedOf([idle5h, win("W", 40)]))).toMatch(/5 hour idle/i);
  });

  it("an idle window never has a reset, even if a stray r arrives", () => {
    expect(hasReset(idle5h)).toBe(false);
    expect(hasReset({ ...idle5h, r: 300 })).toBe(false);
    expect(hasReset(win("5H", 10))).toBe(true);
    expect(rowResetText({ ...idle5h, r: 300 }, null, 200, 12)).toBe("");
  });
});

describe("detailWindows: one selection for the tile, its geometry and its description", () => {
  const keys = (feed: DeviceFeed, max = 2) => {
    const pick = detailWindows(feed, max);
    return { dial: pick.dial?.k, head: pick.head?.k, rows: pick.rows.map((w) => w.k) };
  };

  it("gives the worst live window the dial and lists the rest, live before idle", () => {
    expect(keys(feedOf([win("5H", 20), win("W", 40)]))).toEqual({ dial: "W", head: undefined, rows: ["5H"] });
    expect(keys(feedOf([idle5h, win("W", 40), win("M", 20)]))).toEqual({ dial: "W", head: undefined, rows: ["M", "5H"] });
    // Ties keep payload order, on the dial and in the rows.
    expect(keys(feedOf([win("5H", 40), win("W", 40), win("M", 40)]))).toEqual({ dial: "5H", head: undefined, rows: ["W", "M"] });
  });

  // The firmware's cydDetailPick cases, window for window (cyd_layout_test.cpp).
  it.each([
    [1, { dial: undefined, head: "5H", rows: [] }],
    [2, { dial: undefined, head: "5H", rows: ["W"] }],
    [3, { dial: undefined, head: "5H", rows: ["W", "M"] }],
  ] as const)("with %i idle windows and none live, the first is the head and no window is dropped", (n, want) => {
    const feed = feedOf([idle5h, idleWin("W"), idleWin("M")].slice(0, n));
    expect(keys(feed)).toEqual(want);
    expect(dialWindow(feed)).toBeUndefined();
    // rowWindows is the same selection, so the geometry plans exactly the rows that are drawn.
    expect(rowWindows(feed, 2).map((w) => w.k)).toEqual(want.rows);
    // Nothing reads as a number: no reset, no dollar text, and every window spoken as idle.
    expect(statusItem(feed)).toBeNull();
    const spoken = tileDescription(feed);
    expect(spoken.match(/idle/g)).toHaveLength(n);
    expect(spoken).not.toMatch(/percent|resets/);
  });

  it("a waiting feed has neither a dial window nor a head", () => {
    expect(keys(feedOf([]))).toEqual({ dial: undefined, head: undefined, rows: [] });
  });
});

describe("alerts for a feed whose every window is idle", () => {
  const SOURCES = new Set<FeedSource>(["claude"]);
  /** A 5H-only Claude store (built directly: the real body always carries the week). */
  const fiveHour = (prev: Store, patch: { used: number; idle?: true }, now: number): Store =>
    applyCollectorWindows(prev, "claude", { hour: { ...patch, code: "5H", ...(patch.idle ? {} : { resetAt: NOW + 4 * 3600_000 }) } }, now);
  /** One alert pass, as notifyAlerts runs it: returns the messages and the store with the new alert state. */
  const pass = (store: Store, now: number) => {
    const { alerts, events } = alertTransitions(store, now, { configured: SOURCES });
    return { store: { ...store, alerts }, sent: events.map(headline) };
  };

  it("keeps the alert state through an all-idle spell: no false recovery, no repeat crit", () => {
    // Live at 95%: the crit alert goes out once.
    let step = pass(fiveHour(baseStore(), { used: 95 }, NOW), NOW);
    expect(step.sent).toEqual(["Claude at 95% of its 5-hour limit"]);
    expect(step.store.alerts?.claude).toEqual({ level: "crit", notifiedAt: NOW });

    // The session ends and the only window goes idle. The snapshot reads 0% ok, but nothing recovered.
    const idleAt = NOW + 10 * 60_000;
    const idleStore = fiveHour(step.store, { used: 0, idle: true }, idleAt);
    const snap = buildSnapshots(idleStore, idleAt, SOURCES).feeds.find((f) => f.id === "claude")!;
    expect(snap.level).toBe("ok");
    expect(allIdle(snap)).toBe(true);
    step = pass(idleStore, idleAt);
    expect(step.sent).toEqual([]);
    expect(step.store.alerts?.claude).toEqual({ level: "crit", notifiedAt: NOW });

    // Live again and still crit, two hours on (past the cooldown): the feed never left crit, so nothing is sent.
    const backAt = NOW + 2 * 3600_000;
    step = pass(fiveHour(step.store, { used: 96 }, backAt), backAt);
    expect(step.sent).toEqual([]);
    expect(step.store.alerts?.claude?.level).toBe("crit");

    // A real recovery, from a live reading, still goes out.
    const okAt = backAt + 60_000;
    step = pass(fiveHour(step.store, { used: 12 }, okAt), okAt);
    expect(step.sent).toEqual(["Claude recovered, now 12% of its 5-hour limit"]);
    expect(step.store.alerts?.claude).toEqual({ level: "ok", notifiedAt: okAt });
  });

  it("recovers from a live reading that follows the idle spell", () => {
    let step = pass(fiveHour(baseStore(), { used: 95 }, NOW), NOW);
    step = pass(fiveHour(step.store, { used: 0, idle: true }, NOW + 60_000), NOW + 60_000);
    expect(step.sent).toEqual([]);
    step = pass(fiveHour(step.store, { used: 3 }, NOW + 120_000), NOW + 120_000);
    expect(step.sent).toEqual(["Claude recovered, now 3% of its 5-hour limit"]);
  });

  it("is not all-idle while one window still reads, or before any window is metered", () => {
    const mixed = buildSnapshots(idleStore(), NOW, SOURCES).feeds.find((f) => f.id === "claude")!;
    expect(allIdle(mixed)).toBe(false);
    const waiting = buildSnapshots(baseStore(), NOW, SOURCES).feeds.find((f) => f.id === "claude")!;
    expect(allIdle(waiting)).toBe(false);
    // The idle 5H beside a crit week alerts on the week as before.
    expect(pass(idleStore(), NOW).sent).toEqual(["Claude at 93% of its weekly limit"]);
  });
});

describe("quiet unlit marks", () => {
  // Vectors shared with firmware/tests/cyd_band_test.cpp blends(): the same RGB565 numbers are asserted on
  // cydBlend565 there, so the phone's unlit ink and the panel's cannot drift apart.
  it("blend565 is TFT_eSPI's packed alphaBlend, bit for bit", () => {
    expect(blend565(96, 0xffff, 0x0000)).toBe(0x5aeb); // white over black at the unlit alpha
    expect(blend565(255, 0xffff, 0x0000)).toBe(0xf7de); // alpha 255 stops one step short of fg
    expect(blend565(0, 0xffff, 0x0042)).toBe(0x0042);
    expect(blend565(128, 0xf800, 0x0000)).toBe(0x7800);
    // A darker fg than bg wraps through uint32 on the way, as it does in C.
    expect(blend565(96, 0x0000, 0xffff)).toBe(0x9cf3);
  });

  it("quantises to RGB565 like the firmware's C565 and expands by repeating the high bits", () => {
    expect(rgb565("#ffffff")).toBe(0xffff);
    expect(rgb565("#040a12")).toBe(0x0042); // default bg
    expect(rgb565("#12344c")).toBe(0x11a9); // default line
    expect(rgb565("#104D2E")).toBe(0x1265); // live custom line
    expect(rgb565("nope")).toBeNull();
    expect(css565(0xffff)).toBe("#ffffff");
    expect(css565(0x0000)).toBe("#000000");
    expect(css565(0x5aeb)).toBe("#5a5d5a");
  });

  it("alphaBlend gives the colour the panel shows, not an 8-bit mix", () => {
    expect(alphaBlend(96, "#ffffff", "#000000")).toBe("#5a5d5a"); // RGB565 0x5AEB; an 8-bit mix would say #606060
    expect(alphaBlend(255, "#ffffff", "#000000")).toBe("#f7fbf7");
    expect(alphaBlend(0, "#ffffff", "#000000")).toBe("#000000");
    expect(alphaBlend(96, "not-a-colour", "#000000")).toBe("not-a-colour");
  });

  it("unlitColor is the firmware's COL_UNLIT for the default theme and the live custom theme", () => {
    expect(UNLIT_ALPHA).toBe(96);
    // Default (phosphor): line #12344c over bg #040a12 -> RGB565 0x00C4.
    expect(blend565(96, 0x11a9, 0x0042)).toBe(0x00c4);
    expect(unlitColor(THEME_PRESETS[0])).toBe(css565(0x00c4));
    expect(unlitColor(THEME_PRESETS[0])).toBe("#001821");
    // The custom theme on the bench device, as its `th` wire string.
    const custom = themeFromWire("000000 092919 104D2E 38A280 80EFD2 36FF9A 3BDDC7 FFB347 FF4D5E");
    expect(custom.line).toBe("#104d2e");
    expect(blend565(96, 0x1265, 0x0000)).toBe(0x00e1);
    expect(unlitColor(custom)).toBe(css565(0x00e1));
    expect(unlitColor(custom)).toBe("#001c08");
  });

  it("unlitColor is the panel blend on every preset, and darker than line", () => {
    for (const spec of THEME_PRESETS) {
      const unlit = unlitColor(spec);
      expect(unlit).toBe(alphaBlend(96, spec.line, spec.bg));
      expect(unlit).toBe(css565(blend565(96, rgb565(spec.line)!, rgb565(spec.bg)!)));
      expect(unlit).not.toBe(spec.line);
    }
  });

  it("glyph ink and the flash OFF phase use the quiet unlit colour", () => {
    const spec = THEME_PRESETS[0];
    const ink = glyphInk(spec, "ok", null);
    expect(ink.unlit).toBe(unlitColor(spec));
    expect(motionInk(ink, { ink: "off" }, spec)).toMatchObject({ level: unlitColor(spec), needle: unlitColor(spec) });
  });
});
