import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { dimText, glyphInk, PhoneTile, rowResetText } from "@/components/phone-tile";
import { contrastRatio, readableOn } from "@/lib/contrast";
import { deriveCustomTheme, THEME_PRESETS, type ThemeSpec } from "@/lib/theme";
import { tileLayout } from "@/lib/tile-layout";
import type { DeviceFeed } from "@/lib/types";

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
    expect(glyphInk(spec, "ok", null).ghost).toMatch(/^#[0-9a-f]{8}$/i);
    expect(glyphInk(spec, "crit", "stale").level).toBe(spec.dim);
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
