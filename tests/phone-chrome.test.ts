import { describe, expect, it } from "vitest";
import {
  ambientMode,
  auraPlan,
  beatFrames,
  chromeState,
  clockPx,
  CLOCK_W,
  CRIT_BEAT_MS,
  CRIT_PEAKS,
  eligibleFeeds,
  fitTitle,
  fitTracking,
  footerLeft,
  footerRight,
  haloPlan,
  haloRings,
  HALO_PEAK,
  hhmm,
  LINK_W,
  linkLabel,
  phaseAt,
  sineFrames,
  TITLE_MAX_PX,
  TITLE_MIN_PX,
  worstLevel,
  type ChromeInput,
  type Frame,
  type LightPlan,
  countAlerts,
  headerClock,
} from "@/lib/phone-chrome";
import { textWidth } from "@/lib/tile-layout";
import type { DeviceFeed } from "@/lib/types";

function feed(id: string, overrides: Partial<DeviceFeed> = {}): DeviceFeed {
  return {
    id,
    n: "FEED",
    u: "pct",
    p: 40,
    lv: "ok",
    g: 0,
    w: [{ k: "W", u: 40, l: 100, p: 40, lv: "ok", r: 600 }],
    ...overrides,
  };
}

const ok = feed("ok");
const warn = feed("warn", { lv: "warn", p: 75 });
const crit = feed("crit", { lv: "crit", p: 95 });
const staleCrit = feed("stale", { lv: "crit", st: 1 });
const ghostCrit = feed("ghost", { lv: "crit", g: 1 });
const waiting = feed("waiting", { w: [] });

/** Opacity of a keyframe list at a phase in [0, 1), interpolating linearly like WAAPI. */
function sample(frames: Frame[], at: number): number {
  for (let i = 1; i < frames.length; i += 1) {
    const a = frames[i - 1];
    const b = frames[i];
    if (at <= b.offset) return b.offset === a.offset ? b.opacity : a.opacity + ((b.opacity - a.opacity) * (at - a.offset)) / (b.offset - a.offset);
  }
  return frames[frames.length - 1].opacity;
}

const loop = (plan: LightPlan) => {
  if (plan.kind !== "loop") throw new Error(`expected a loop, got ${plan.kind}`);
  return plan;
};

describe("severity", () => {
  it("counts only fresh, metered, non-ghost feeds", () => {
    expect(eligibleFeeds([ok, staleCrit, ghostCrit, waiting]).map((f) => f.id)).toEqual(["ok"]);
    expect(worstLevel([ok, warn, staleCrit])).toBe("warn");
    expect(worstLevel([ok, crit, warn])).toBe("crit");
    expect(worstLevel([staleCrit, ghostCrit, waiting])).toBeNull();
  });
});

describe("header", () => {
  it("shows the link state, with the last good poll time when lost", () => {
    expect(linkLabel("live", "12:34:56")).toEqual({ text: "LINK UP", tone: "dim" });
    expect(linkLabel("loading", undefined)).toEqual({ text: "SYNCING", tone: "dim" });
    expect(linkLabel("error", "12:34:56")).toEqual({ text: "LINK LOST 12:34", tone: "warn" });
    expect(linkLabel("error", undefined).text).toBe("LINK LOST");
    expect(linkLabel("locked", "12:34:56")).toEqual({ text: "LOCKED", tone: "warn" });
    expect(hhmm("bad")).toBe("--:--");
  });

  it("fits the longest link state into its 110 px at 11 px", () => {
    const text = "LINK LOST 23:59";
    expect(textWidth(text, 11, fitTracking(text, LINK_W))).toBeLessThanOrEqual(LINK_W);
    // Short states keep the full chrome tracking.
    expect(fitTracking("LINK UP", LINK_W)).toBe(0.1);
  });

  it("fits against the measured face, not only the estimate", () => {
    // A face 10% wider than the 0.6 em estimate needs tighter tracking and a smaller clock.
    const wide = (t: string, px: number, tr: number) => 1.1 * textWidth(t, px, tr);
    const text = "LINK LOST 23:59";
    const tr = fitTracking(text, LINK_W, 11, wide);
    expect(wide(text, 11, tr)).toBeLessThanOrEqual(LINK_W);
    expect(tr).toBeLessThan(fitTracking(text, LINK_W));
    for (const landscape of [false, true]) {
      const px = clockPx(landscape, 22, wide);
      const w = landscape ? CLOCK_W.landscape : CLOCK_W.portrait;
      expect(wide(landscape ? "00:00:00" : "00:00", px, 0)).toBeLessThanOrEqual(w);
      expect(px).toBeLessThanOrEqual(clockPx(landscape));
    }
  });

  it("sizes the clock to its reserved width: HH:MM in 60 px, HH:MM:SS in 106 px", () => {
    expect(textWidth("00:00", clockPx(false), 0)).toBeLessThanOrEqual(CLOCK_W.portrait);
    expect(textWidth("00:00:00", clockPx(true), 0)).toBeLessThanOrEqual(CLOCK_W.landscape);
  });

  it("prints the clock as the clock setting says, with room for AM or PM", () => {
    expect(headerClock(true)).toEqual({ w: CLOCK_W.landscape, short: false });
    expect(headerClock(false)).toEqual({ w: CLOCK_W.portrait, short: true });
    expect(headerClock(true, "24s").short).toBe(true);
    expect(headerClock(true, "12").w).toBeGreaterThan(CLOCK_W.landscape);
    expect(headerClock(false, "12s").w).toBeGreaterThan(CLOCK_W.portrait);
    const lost = linkLabel("error", "14:02:56", "12").text;
    expect(lost).toBe("LOST 2:02 PM");
    expect(textWidth(lost, 11, fitTracking(lost, LINK_W))).toBeLessThanOrEqual(LINK_W);
  });

  it("sizes the title clamp(14, 5.2vw, 26), shrinking to 14 before it ellipsizes", () => {
    const measure = (text: string, px: number) => textWidth(text, px, 0.12);
    // Plenty of room: the clamp decides.
    expect(fitTitle("Tree city", 1000, 393, measure)).toEqual({ text: "TREE CITY", px: 20 });
    expect(fitTitle("TREE CITY", 1000, 2000, measure).px).toBe(TITLE_MAX_PX);
    expect(fitTitle("TREE CITY", 1000, 100, measure).px).toBe(TITLE_MIN_PX);
    // Tight: shrinks until it fits, never below 14.
    const tight = fitTitle("USAGE MONITOR", measure("USAGE MONITOR", 16), 851, measure);
    expect(tight).toEqual({ text: "USAGE MONITOR", px: 16 });
    // Too tight even at 14: ellipsized at 14.
    const cut = fitTitle("USAGE MONITOR", 60, 851, measure);
    expect(cut.px).toBe(TITLE_MIN_PX);
    expect(cut.text.endsWith("…")).toBe(true);
    expect(measure(cut.text, cut.px)).toBeLessThanOrEqual(60);
    // At most 14 characters.
    expect(fitTitle("A VERY LONG HEADER TITLE", 5000, 851, measure).text).toBe("A VERY LONG H…");
    expect(fitTitle("TREE CITY USAGE", 5000, 851, measure).text).toBe("TREE CITY USA…");
    expect(fitTitle("FOURTEEN CHARS", 5000, 851, measure).text).toBe("FOURTEEN CHARS");
  });

  it("leaves room for the title on the nominal portrait header", () => {
    // 393 − 2 × 12 inset = 369; minus the link state, the clock and two gaps.
    const room = 369 - LINK_W - CLOCK_W.portrait - 16;
    const fit = fitTitle("USAGE MONITOR", room, 393, (t, px) => textWidth(t, px, 0.12));
    expect(fit.text.length).toBeGreaterThan(0);
    expect(fit.px).toBeGreaterThanOrEqual(TITLE_MIN_PX);
  });
});

describe("footer", () => {
  it("counts alerts as the server does: fresh, metered and not ghosted", () => {
    expect(countAlerts([ok, warn, crit, staleCrit, ghostCrit, waiting])).toBe(2);
  });

  it("puts DEMO or the feed count on the left", () => {
    expect(footerLeft(true, 4)).toBe("DEMO");
    expect(footerLeft(false, 1)).toBe("1 FEED");
    expect(footerLeft(false, 6)).toBe("6 FEEDS");
  });

  it("orders the right side CACHED > NO FRESH DATA > N ALERTS > NOMINAL", () => {
    expect(footerRight(true, [crit], 1)).toEqual({ text: "CACHED", tone: "dim" });
    expect(footerRight(false, [staleCrit, ghostCrit, waiting], 0)).toEqual({ text: "NO FRESH DATA", tone: "dim" });
    expect(footerRight(false, [ok, warn], 1)).toEqual({ text: "1 ALERT", tone: "warn" });
    expect(footerRight(false, [ok, warn, crit], 2)).toEqual({ text: "2 ALERTS", tone: "crit" });
    expect(footerRight(false, [ok], 0)).toEqual({ text: "NOMINAL", tone: "dim" });
  });
});

describe("edge states", () => {
  it("takes precedence quiet > offline > reduced motion, and no fresh data turns the light off", () => {
    const base = { quiet: false, offline: false, noFresh: false, reduced: false };
    expect(ambientMode(base)).toBe("live");
    expect(ambientMode({ ...base, reduced: true })).toBe("static");
    expect(ambientMode({ ...base, reduced: true, offline: true })).toBe("off");
    expect(ambientMode({ ...base, reduced: true, quiet: true })).toBe("off");
    expect(ambientMode({ ...base, noFresh: true })).toBe("off");
  });
});

describe("aura", () => {
  it("is off with no eligible feed or when the mode is off", () => {
    expect(auraPlan(null, "live", false)).toEqual({ kind: "off" });
    expect(auraPlan("crit", "off", false)).toEqual({ kind: "off" });
  });

  it("breathes ok 0.05–0.12 over 6 s and warn 0.10–0.22 over 2.4 s", () => {
    const okPlan = loop(auraPlan("ok", "live", false));
    expect(okPlan.period).toBe(6000);
    const okValues = okPlan.frames.map((f) => f.opacity);
    expect(Math.min(...okValues)).toBeCloseTo(0.05, 3);
    expect(Math.max(...okValues)).toBeCloseTo(0.12, 3);
    const warnPlan = loop(auraPlan("warn", "live", false));
    expect(warnPlan.period).toBe(2400);
    expect(Math.min(...warnPlan.frames.map((f) => f.opacity))).toBeCloseTo(0.1, 3);
    expect(Math.max(...warnPlan.frames.map((f) => f.opacity))).toBeCloseTo(0.22, 3);
  });

  it("holds crit at 0.15 with 0.35 peaks on the crit beat", () => {
    const plan = loop(auraPlan("crit", "live", false));
    // The spec's numbers, not the module's constants: 1,400 ms, peaks 0–120 and 200–320.
    expect(plan.period).toBe(1400);
    expect(CRIT_PEAKS).toEqual([
      [0, 120],
      [200, 320],
    ]);
    // The trough between the two peaks is real (a merged 0–320 pulse would fail).
    expect(sample(plan.frames, 160 / 1400)).toBeCloseTo(0.15, 6);
    for (const [start, end] of CRIT_PEAKS) {
      for (let ms = start; ms <= end; ms += 10) expect(sample(plan.frames, ms / CRIT_BEAT_MS)).toBeCloseTo(0.35, 6);
    }
    for (const ms of [360, 500, 800, 1200, 1370]) expect(sample(plan.frames, ms / CRIT_BEAT_MS)).toBeCloseTo(0.15, 6);
  });

  it("multiplies by 1.5 in demo, capped at 0.5", () => {
    const plan = loop(auraPlan("crit", "live", true));
    const values = plan.frames.map((f) => f.opacity);
    expect(Math.max(...values)).toBe(0.5);
    expect(Math.min(...values)).toBeCloseTo(0.225, 3);
    expect(Math.max(...loop(auraPlan("ok", "live", true)).frames.map((f) => f.opacity))).toBeCloseTo(0.18, 3);
  });

  it("starts the ok and warn breathing at its low point, high at half period", () => {
    for (const level of ["ok", "warn"] as const) {
      const plan = loop(auraPlan(level, "live", false));
      const values = plan.frames.map((f) => f.opacity);
      expect(sample(plan.frames, 0)).toBeCloseTo(Math.min(...values), 6);
      expect(sample(plan.frames, 0.5)).toBeCloseTo(Math.max(...values), 6);
    }
  });

  it("applies the demo gain under reduced motion too", () => {
    expect(auraPlan("crit", "static", true)).toEqual({ kind: "static", opacity: 0.363 });
  });

  it("holds the midpoint under reduced motion", () => {
    expect(auraPlan("ok", "static", false)).toEqual({ kind: "static", opacity: 0.085 });
    expect(auraPlan("warn", "static", false)).toEqual({ kind: "static", opacity: 0.16 });
    expect(auraPlan("crit", "static", false)).toEqual({ kind: "static", opacity: 0.25 });
  });
});

describe("crit halo", () => {
  it("beats at most 0.35 for a fresh crit feed only", () => {
    const plan = loop(haloPlan(crit, "live"));
    expect(Math.max(...plan.frames.map((f) => f.opacity))).toBe(HALO_PEAK);
    expect(sample(plan.frames, 60 / CRIT_BEAT_MS)).toBeCloseTo(HALO_PEAK, 6);
    expect(sample(plan.frames, 700 / CRIT_BEAT_MS)).toBe(0);
    for (const f of [ok, warn, staleCrit, ghostCrit, waiting]) expect(haloPlan(f, "live")).toEqual({ kind: "off" });
    expect(haloPlan(crit, "off")).toEqual({ kind: "off" });
    expect(haloPlan(crit, "static")).toEqual({ kind: "static", opacity: HALO_PEAK / 2 });
  });

  it("follows the level the dial draws, not the feed's, and is off for no level (the self-test)", () => {
    // Mid-tween a crit feed's needle may still be in warn; a falling feed may still draw crit.
    expect(haloPlan(crit, "live", "warn")).toEqual({ kind: "off" });
    expect(haloPlan(warn, "live", "crit").kind).toBe("loop");
    expect(haloPlan(crit, "live", null)).toEqual({ kind: "off" });
    // A muted feed never beats, whatever it draws.
    expect(haloPlan(staleCrit, "live", "crit")).toEqual({ kind: "off" });
  });
});

describe("halo shape", () => {
  it("leaves the digit field clear and blooms from the ring past the ticks", () => {
    const ring = haloRings(100, 83, 8);
    expect(ring.clear).toBeLessThan(83);
    expect(ring.clear).toBeGreaterThan(60);
    expect(ring.peak).toBe(100);
    expect(ring.outer).toBeGreaterThan(108);
  });
});

describe("chrome state", () => {
  const live: ChromeInput = {
    link: "live",
    hasPayload: true,
    feeds: [ok, crit],
    alerts: 1,
    quiet: false,
    demo: false,
    reduced: false,
    lostExpired: false,
  };

  it("runs everything while live", () => {
    const c = chromeState(live);
    expect(c).toMatchObject({ offline: false, quiet: false, worst: "crit", ambient: "live", hairline: "drain", centre: null });
    expect(c.aura.kind).toBe("loop");
    expect(c.footerLeft).toBe("2 FEEDS");
    expect(c.footerRight).toEqual({ text: "1 ALERT", tone: "crit" });
  });

  it("mutes a cached payload when the link is lost, then gives way to the note after 10 minutes", () => {
    const lost = chromeState({ ...live, link: "error" });
    expect(lost).toMatchObject({ offline: true, ambient: "off", hairline: "empty", centre: null });
    expect(lost.aura).toEqual({ kind: "off" });
    expect(lost.footerRight.text).toBe("CACHED");
    expect(chromeState({ ...live, link: "error", lostExpired: true }).centre).toBe("lost-expired");
    // The next good poll restores everything.
    expect(chromeState(live).hairline).toBe("drain");
  });

  it("shows no readings when locked or lost before the first payload", () => {
    for (const link of ["locked", "error", "loading"] as const) {
      const c = chromeState({ ...live, link, hasPayload: false, feeds: [] });
      expect(c.hairline).toBe("empty");
      expect(c.aura).toEqual({ kind: "off" });
      expect(c.footerLeft).toBe("");
      expect(c.footerRight.text).toBe("");
      expect(c.quiet).toBe(false);
    }
    expect(chromeState({ ...live, link: "locked", hasPayload: false }).centre).toBe("locked");
    expect(chromeState({ ...live, link: "error", hasPayload: false }).centre).toBe("lost");
    expect(chromeState({ ...live, link: "loading", hasPayload: false }).centre).toBe("syncing");
    // Locked with a payload still in hand (if a caller keeps it): no lights, no alerts, no quiet layer.
    const held = chromeState({ ...live, link: "locked", quiet: true });
    expect(held).toMatchObject({ centre: "locked", quiet: false, hairline: "empty" });
    expect(held.aura).toEqual({ kind: "off" });
    expect(held.footerRight.text).toBe("");
  });

  it("takes precedence quiet > offline > reduced motion", () => {
    const quiet = chromeState({ ...live, quiet: true, reduced: true });
    expect(quiet).toMatchObject({ quiet: true, ambient: "off", hairline: "full" });
    // Quiet and lost: still dark, and the hairline is at 0, not held full.
    expect(chromeState({ ...live, quiet: true, link: "error" })).toMatchObject({ quiet: true, offline: true, hairline: "empty" });
    const reduced = chromeState({ ...live, reduced: true });
    expect(reduced).toMatchObject({ ambient: "static", hairline: "full" });
    expect(reduced.aura).toEqual({ kind: "static", opacity: 0.25 });
  });

  it("turns the lights off with no fresh data and says so", () => {
    const c = chromeState({ ...live, feeds: [staleCrit, waiting], alerts: 0 });
    expect(c).toMatchObject({ worst: null, ambient: "off" });
    expect(c.footerRight.text).toBe("NO FRESH DATA");
    expect(chromeState({ ...live, feeds: [] }).centre).toBe("no-feeds");
  });

  it("colours the aura from the committed roster, so it changes when the tweens land", () => {
    // The new poll is crit, but the tiles are still tweening from an ok roster.
    const c = chromeState({ ...live, auraFeeds: [ok] });
    expect(c).toMatchObject({ worst: "crit", auraLevel: "ok" });
    expect(Math.max(...loop(c.aura).frames.map((f) => f.opacity))).toBeLessThan(0.35);
    expect(chromeState(live).auraLevel).toBe("crit");
    expect(chromeState({ ...live, link: "locked", auraFeeds: [crit] }).auraLevel).toBeNull();
  });

  it("follows demo on and off", () => {
    const on = chromeState({ ...live, demo: true });
    expect(on.footerLeft).toBe("DEMO");
    expect(Math.max(...loop(on.aura).frames.map((f) => f.opacity))).toBe(0.5);
    expect(Math.max(...loop(chromeState(live).aura).frames.map((f) => f.opacity))).toBe(0.35);
  });
});

describe("keyframes", () => {
  it("are ordered, start at 0 and end at 1", () => {
    for (const frames of [beatFrames(0.15, 0.35), sineFrames(0.05, 0.12)]) {
      expect(frames[0].offset).toBe(0);
      expect(frames[frames.length - 1].offset).toBe(1);
      for (let i = 1; i < frames.length; i += 1) expect(frames[i].offset).toBeGreaterThanOrEqual(frames[i - 1].offset);
      // Looping is seamless.
      expect(frames[0].opacity).toBe(frames[frames.length - 1].opacity);
    }
  });

  it("phase locks to the wall clock", () => {
    expect(phaseAt(1_400_000 + 250, CRIT_BEAT_MS)).toBe(250);
    expect(phaseAt(-100, CRIT_BEAT_MS)).toBe(1300);
  });
});
