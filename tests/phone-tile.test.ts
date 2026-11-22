import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { dimText, glyphInk, motionEntries, PhoneTile, rowResetText } from "@/components/phone-tile";
import { MotionStore, type MotionEntry } from "@/components/use-motion";
import { contrastRatio, readableOn } from "@/lib/contrast";
import { deriveCustomTheme, THEME_PRESETS, unlitColor, type ThemeSpec } from "@/lib/theme";
import { NOMINAL, NOMINAL_VIEWPORT, tileLayout } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

const PRESETS = THEME_PRESETS as unknown as ThemeSpec[];

describe("contrast", () => {
  it("measures the WCAG extremes", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#777777")).toBeCloseTo(1, 5);
    expect(contrastRatio("not-a-colour", "#ffffff")).toBe(1);
  });

  it("leaves a colour that already reads untouched", () => {
    expect(readableOn("#ffffff", "#000000", "#ff0000")).toBe("#ffffff");
  });

  it.each(PRESETS.map((p) => [p.key, p] as const))("lifts %s dim text to 4.5:1 on the tile panel", (_key, spec) => {
    const quiet = dimText(spec);
    expect(contrastRatio(quiet, spec.panel)).toBeGreaterThanOrEqual(4.5);
    // The tile's gradient runs from the panel to the background, so the text must read on both ends.
    expect(contrastRatio(quiet, spec.bg)).toBeGreaterThanOrEqual(4.5);
    // Never further from the theme than it needs to be: an untouched dim, or a mix toward text.
    if (contrastRatio(spec.dim, spec.panel) >= 4.5) expect(quiet).toBe(spec.dim);
  });

  it("never makes custom-theme dim text harder to read", () => {
    for (const [bg, glow] of [
      ["#000000", "#39ff5a"],
      ["#101010", "#ff4d5e"],
      ["#f4f4f4", "#2050c0"],
      ["#202a40", "#ffd060"],
    ]) {
      const spec = deriveCustomTheme(bg, glow);
      const quiet = dimText(spec);
      expect(contrastRatio(quiet, spec.panel)).toBeGreaterThanOrEqual(
        Math.min(4.5, contrastRatio(spec.dim, spec.panel), contrastRatio(spec.text, spec.panel)) - 1e-9,
      );
    }
  });
});

describe("glyph ink", () => {
  const spec = PRESETS[0];
  it("drops ghost segments for a waiting feed only", () => {
    expect(glyphInk(spec, "ok", "waiting").ghost).toBeNull();
    expect(glyphInk(spec, "crit", "stale").level).toBe(spec.dim);
  });

  it("draws ghost segments in the unlit ink at every level, like the CYD's COL_UNLIT", () => {
    for (const lv of ["ok", "warn", "crit"] as const) {
      const ink = glyphInk(spec, lv, null);
      expect(ink.ghost).toBe(unlitColor(spec));
      expect(ink.ghost).toBe(ink.unlit);
    }
    expect(glyphInk(spec, "crit", "stale").ghost).toBe(unlitColor(spec));
    expect(glyphInk(spec, "ok", null, true).ghost).toBe(unlitColor(spec));
  });

  it("writes a row's reset line from its state, balance or reset", () => {
    const w = { k: "5H", u: 1, l: 100, p: 1, lv: "ok" as const, r: 50 };
    expect(rowResetText(w, "stale", 200, 11)).toBe("STALE");
    expect(rowResetText({ ...w, k: "BAL", d: "$8.10" }, null, 200, 11)).toBe("$8.10 LEFT");
    expect(rowResetText({ ...w, r: Number.NaN }, null, 200, 11)).toBe("");
    expect(rowResetText(w, null, 200, 11)).toMatch(/^RESET /);
  });
});

function feed(id: string, overrides: Partial<DeviceFeed> = {}): DeviceFeed {
  return {
    id,
    n: "ANTIGRAVITY GEMINI",
    u: "usd",
    p: 999,
    lv: "crit",
    g: 0,
    wa: 50,
    ca: 100,
    pd: "$12.40",
    eta: "FULL ~12:40PM",
    w: [
      { k: "5H", u: 999, l: 100, p: 1200, lv: "crit", r: 50, d: "$12.40" },
      { k: "W", u: 41, l: 100, p: 41, lv: "ok", r: 6000 },
      { k: "BAL", u: 20, l: 100, p: 80, lv: "warn", r: 0, d: "$8.10" },
    ],
    ...overrides,
  };
}

describe("PhoneTile render", () => {
  const feeds = [
    feed("fresh"),
    feed("stale", { st: 1 }),
    feed("tracked", { g: 1, w: [{ k: "W", u: 41, l: 100, p: 41, lv: "ok", r: 6000 }] }),
    feed("waiting", { w: [] }),
  ];
  const tiles = tileLayout(feeds.length, 819, 277, feeds, { viewport: { w: 851, h: 393 } });

  it.each(feeds.map((f, i) => [f.id, i] as const))("renders a %s tile with its description and no NaN", (_id, i) => {
    const html = renderToStaticMarkup(createElement(PhoneTile, { geom: tiles[i], feed: feeds[i], spec: PRESETS[0] }));
    expect(html).toContain('role="group"');
    expect(html).toContain("aria-label=");
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
  });

  it("describes waiting and 999+ feeds in words", () => {
    const waiting = renderToStaticMarkup(createElement(PhoneTile, { geom: tiles[3], feed: feeds[3], spec: PRESETS[0] }));
    expect(waiting).toContain("waiting for first reading");
    const fresh = renderToStaticMarkup(createElement(PhoneTile, { geom: tiles[0], feed: feeds[0], spec: PRESETS[0] }));
    expect(fresh).toContain("over 999 percent");
    expect(fresh).toContain("$8.10 left");
  });

  it("draws the rows the geometry lists, with a state word on a stale feed's row", () => {
    const html = (i: number) => renderToStaticMarkup(createElement(PhoneTile, { geom: tiles[i], feed: feeds[i], spec: PRESETS[0] }));
    // Landscape 4 lists one row: the next-worst window (BAL at 80%), with its balance in the reset's place.
    expect(tiles[0].rows).toHaveLength(1);
    const fresh = html(0);
    expect(fresh).toContain(">80%<");
    expect(fresh).toContain(">$8.10 LEFT<");
    expect(fresh).not.toContain(">41%<");
    // A stale feed prints STALE in the status slot and again under its row's bar.
    expect(html(1).match(/>STALE</g)).toHaveLength(2);
    // One window: no rows.
    expect(tiles[2].rows).toHaveLength(0);
    expect(html(2)).toContain(">TRACKED<");
    // Waiting: no rows, and a bare `--`: two strokes, with no ghost segments, bar cells or suffix behind them.
    const waiting = html(3);
    expect(waiting).toContain(">WAITING<");
    expect(waiting.match(/<rect/g)).toHaveLength(2);
  });

  it("mutes every mark while the link is lost, and drops the halo", () => {
    const spec = PRESETS[0];
    const live = renderToStaticMarkup(createElement(PhoneTile, { geom: tiles[0], feed: feeds[0], spec, ambient: "static" }));
    const lost = renderToStaticMarkup(
      createElement(PhoneTile, { geom: tiles[0], feed: feeds[0], spec, offline: true, ambient: "static" }),
    );
    // A fresh crit feed draws in crit with a halo; the same feed offline draws no crit and no halo.
    expect(live).toContain(spec.crit);
    expect(live).toContain("radial-gradient");
    expect(lost).not.toContain(spec.crit);
    expect(lost).not.toContain(spec.warn);
    expect(lost).not.toContain("radial-gradient");
    expect(glyphInk(spec, "crit", null, true).level).toBe(spec.dim);
  });

  it("draws a halo only behind a fresh crit dial", () => {
    const spec = PRESETS[0];
    const render = (i: number) =>
      renderToStaticMarkup(createElement(PhoneTile, { geom: tiles[i], feed: feeds[i], spec, ambient: "live" }));
    expect(render(0)).toContain("radial-gradient");
    expect(render(1)).not.toContain("radial-gradient"); // stale
    expect(render(3)).not.toContain("radial-gradient"); // waiting
    // No ambient light by default (quiet, or a caller that does not pass it).
    expect(renderToStaticMarkup(createElement(PhoneTile, { geom: tiles[0], feed: feeds[0], spec }))).not.toContain("radial-gradient");
  });
});

/** An idle window exactly as the server sends it: no `r`. */
const idleWin = (k: string, extra: Partial<DeviceWindow> = {}): DeviceWindow => ({ k, u: 0, l: 100, p: 0, lv: "ok", i: 1, ...extra });
const liveWin = (k: string, p: number): DeviceWindow => ({ k, u: p, l: 100, p, lv: p >= 90 ? "crit" : p >= 70 ? "warn" : "ok", r: 120 });
const claude = (w: DeviceWindow[], extra: Partial<DeviceFeed> = {}): DeviceFeed => ({
  id: "claude",
  n: "CLAUDE",
  u: "%",
  p: Math.max(0, ...w.filter((x) => !x.i).map((x) => x.p)),
  lv: "ok",
  g: 0,
  wa: 70,
  ca: 90,
  w,
  ...extra,
});

describe("idle rows never animate", () => {
  const COLD = { snap: false, selfTest: true, startAt: null };
  const LIVE = { snap: false, selfTest: false, startAt: null };
  /** A store on a hand-set clock; nothing is scheduled, so every sample is taken at retarget. */
  function store() {
    let now = 0;
    const s = new MotionStore(() => now, { frame: () => 1, cancelFrame: () => {}, after: () => 1, cancelAfter: () => {} });
    return { s, at: (t: number) => (now = t) };
  }
  const key = (entries: MotionEntry[], kind: "dial" | "bar") => entries.filter((e) => e.kind === kind).map((e) => e.key);

  it("makes no motion entry for an idle row, and none at all for an all-idle feed", () => {
    const mixed = motionEntries(claude([idleWin("5H"), liveWin("W", 47)]), 1);
    expect(mixed.map((e) => e.kind)).toEqual(["dial"]);
    expect(mixed[0].key).toMatch(/^dial\|W\|/);
    expect(motionEntries(claude([idleWin("5H"), idleWin("W"), idleWin("M")]), 2)).toEqual([]);
    // A live row beside an idle one keeps its entry.
    const three = motionEntries(claude([idleWin("5H"), liveWin("W", 47), liveWin("M", 20)]), 2);
    expect(three.map((e) => e.key.split("|").slice(0, 2).join("|"))).toEqual(["dial|W", "row|M"]);
  });

  it("the cold self-test lights the dial and leaves the idle row out", () => {
    const { s } = store();
    const feed = claude([idleWin("5H"), liveWin("W", 47)]);
    s.retarget(motionEntries(feed, 1), COLD);
    const snap = s.getSnapshot();
    expect([...snap.keys()]).toHaveLength(1);
    const [dialKey] = key(motionEntries(feed, 1), "dial");
    expect(snap.get(dialKey)?.test).toBe(true);
    expect([...snap.keys()].some((k) => k.startsWith("row|5H"))).toBe(false);
  });

  it("live -> idle -> live with W on the dial: the row's track ends at idle and starts again at rest", () => {
    const { s, at } = store();
    const live1 = claude([liveWin("5H", 35), liveWin("W", 47)]);
    s.retarget(motionEntries(live1, 1), LIVE);
    const [dialKey] = key(motionEntries(live1, 1), "dial");
    const [rowKey] = key(motionEntries(live1, 1), "bar");
    expect(dialKey).toMatch(/^dial\|W\|/);
    expect(s.getSnapshot().get(rowKey)?.shown).toBe(35);

    // 5H goes idle. W keeps the dial and its track (same key, no snap); the row's track is gone, so nothing
    // eases from 35% to zero under the word `idle`.
    at(8000);
    const idle = claude([idleWin("5H"), liveWin("W", 47)]);
    s.retarget(motionEntries(idle, 1), LIVE);
    expect(key(motionEntries(idle, 1), "dial")).toEqual([dialKey]);
    expect([...s.getSnapshot().keys()]).toEqual([dialKey]);
    expect(s.pending()).toBeNull();

    // A new session: the row comes back on a fresh track at its reading, not eased from the old 35% or from 0.
    at(16000);
    const live2 = claude([liveWin("5H", 4), liveWin("W", 47)]);
    s.retarget(motionEntries(live2, 1), LIVE);
    expect(key(motionEntries(live2, 1), "dial")).toEqual([dialKey]);
    const row = s.getSnapshot().get(rowKey);
    expect(row?.shown).toBe(4);
    expect(row?.value).toBe(4);
    expect(row?.test).toBeFalsy();
    expect(s.pending()).toBeNull();
    expect(s.getSnapshot().get(dialKey)?.shown).toBe(47);
  });

  it("draws an idle row empty and dim even if it carries a stray reading", () => {
    const spec = PRESETS[0];
    // A stray p/lv on an idle window must not reach the screen: the idle flag decides before any sample or level.
    const feed = claude([idleWin("5H", { p: 95, u: 95, lv: "crit" }), liveWin("W", 47)]);
    const [geom] = tileLayout(1, 819, 277, [feed], { viewport: { w: 851, h: 393 } });
    expect(geom.rows).toHaveLength(1);
    const html = renderToStaticMarkup(
      createElement(PhoneTile, { geom, feed, spec, motion: { snap: false, selfTest: true, startAt: null } }),
    );
    expect(html).toContain(">idle<");
    expect(html).not.toContain(">95%<");
    // The dial's two ticks are the only warn and crit ink: the idle row's ticks, cells and text are dim or unlit.
    expect(html.split(spec.crit)).toHaveLength(2);
    expect(html.split(spec.warn)).toHaveLength(2);
    // Every cell of the idle bar is unlit: 20 cells, beside the dial's ghost segments.
    const unlit = unlitColor(spec);
    expect(html.split(`fill="${unlit}"`).length - 1).toBeGreaterThanOrEqual(20);
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe("a feed whose every window is idle", () => {
  const spec = PRESETS[0];
  const shapes = [
    ["landscape", NOMINAL.landscape, NOMINAL_VIEWPORT.landscape],
    ["portrait", NOMINAL.portrait, NOMINAL_VIEWPORT.portrait],
  ] as const;
  const cases = shapes.flatMap(([name, box, viewport]) => [1, 2, 3].map((n) => [name, n, box, viewport] as const));

  it.each(cases)("%s, %i idle: a waiting dial, the first window as the head, the rest in the rows", (_name, n, box, viewport) => {
    const feed = claude([idleWin("5H"), idleWin("W"), idleWin("M")].slice(0, n));
    const [geom] = tileLayout(1, box.w, box.h, [feed], { viewport });
    // The head takes the dial area, so the geometry plans one row fewer than the windows.
    expect(geom.rows).toHaveLength(n - 1);
    const html = renderToStaticMarkup(createElement(PhoneTile, { geom, feed, spec }));
    // The head: its label (the word, or the code where the slot is narrow) and `idle`, in the window-word slot.
    expect(html).toMatch(/<tspan[^>]*>(5 HOUR|5H)<\/tspan> idle</);
    // One `idle` for the head and one per row; nothing reads as a number.
    expect(html.split("idle<").length - 1).toBe(n);
    expect(html).not.toMatch(/>\d+%</);
    expect(html).not.toContain("RESET");
    // The dial is the waiting dial: `--` without ghost eights, every segment unlit, no level, warn or crit ink.
    expect(html).not.toContain(spec.glow);
    expect(html).not.toContain(spec.warn);
    expect(html).not.toContain(spec.crit);
    // Rects: the two dashes, then 20 unlit cells and 2 dim ticks per idle row.
    expect(html.match(/<rect/g)).toHaveLength(2 + (n - 1) * 22);
    expect(html).toContain("5 HOUR idle");
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
  });

  it("keeps the state word on a stale all-idle feed", () => {
    const feed = claude([idleWin("5H"), idleWin("W")], { st: 1 });
    const [geom] = tileLayout(1, 819, 277, [feed], { viewport: { w: 851, h: 393 } });
    const html = renderToStaticMarkup(createElement(PhoneTile, { geom, feed, spec }));
    expect(html).toContain(">STALE<");
    expect(html).toMatch(/<tspan[^>]*>(5 HOUR|5H)<\/tspan> idle</);
  });
});