import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/contrast";
import { COLORWAYS, deriveCustomTheme, phosphor, THEME_PRESETS, THEME_ROLES, FEED_COLORS } from "@/lib/theme";
import { inkOn, shadeOn, UI_TOKENS, uiTheme, uiVars } from "@/lib/ui-theme";

const ALL = [...THEME_PRESETS, ...COLORWAYS, deriveCustomTheme("#ffffff", "#ffee00"), deriveCustomTheme("#808080", "#777777")];
const get = (key: string) => uiTheme(ALL.find((t) => t.key === key)!);

describe("uiTheme", () => {
  it.each(ALL.map((t) => [t.key, t] as const))("%s: text reads on every surface it is used on", (_key, spec) => {
    const { tokens: t } = uiTheme(spec);
    const base = [t.bg, t.panel, t.well, t.raised];
    for (const surface of base) {
      for (const ink of ["ink-text", "ink-dim", "ink-glow", "ink-accent", "ink-warn", "ink-crit"] as const) {
        expect(contrastRatio(t[ink], surface), `${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(t.edge, surface)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(t.focus, surface)).toBeGreaterThanOrEqual(3);
    }
    expect(contrastRatio(t["ink-glow"], t["soft-ok"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t["ink-accent"], t["soft-accent"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t["ink-warn"], t["soft-warn"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t["ink-crit"], t["soft-crit"])).toBeGreaterThanOrEqual(4.5);
    for (const tint of ["soft-ok", "soft-warn", "soft-crit", "soft-accent"] as const) {
      expect(contrastRatio(t["ink-text"], t[tint]), tint).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t["soft-dim"], t[tint]), tint).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(t["on-primary"], t.primary)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t["on-crit"], t.crit)).toBeGreaterThanOrEqual(4.5);
  });

  it("knows the light palettes", () => {
    expect(get("meridian-bone").light).toBe(true);
    expect(get("tessera-riso").light).toBe(true);
    expect(get("phosphor").light).toBe(false);
    expect(get("matrix").light).toBe(false);
  });

  it("publishes the nine roles unchanged, except on an ink-on-panel card", () => {
    for (const spec of ALL) {
      if ("inkOnPanel" in spec || spec.key === "custom") continue;
      const { tokens } = uiTheme(spec);
      for (const role of THEME_ROLES) expect(tokens[role]).toBe(spec[role]);
    }
    const deck = COLORWAYS.find((c) => c.key === "flight-deck-night")!;
    expect(uiTheme(deck).tokens.bg).toBe(deck.panel);
    expect(uiTheme(deck).light).toBe(true);
  });

  it("matches the :root defaults in globals.css", () => {
    const css = readFileSync(path.resolve(import.meta.dirname, "../src/app/globals.css"), "utf8");
    const block = css.split("/* ui-theme:start */")[1].split("/* ui-theme:end */")[0];
    const found = Object.fromEntries([...block.matchAll(/(--ui-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
    expect(found).toEqual(uiVars(uiTheme(THEME_PRESETS[0])));
    expect(found["--ui-well"]).toBe(phosphor.well);
  });

  it("has exactly the listed tokens", () => {
    expect(Object.keys(get("phosphor").tokens).sort()).toEqual([...UI_TOKENS].sort());
  });

  it("keeps feed colours apart on a light palette", () => {
    const { tokens: t } = get("meridian-bone");
    const base = [t.bg, t.panel, t.well, t.raised];
    const inks = Object.values(FEED_COLORS).map((c) => shadeOn(c, base, true));
    for (const c of inks) expect(contrastRatio(c, t.panel)).toBeGreaterThanOrEqual(3);
    expect(shadeOn("#ff9e64", base, true)).toMatch(/^#[c-f]/);
    expect(shadeOn("#36ff9a", ["#040a12"], false)).toBe("#36ff9a");
    expect(shadeOn("nope", base, true)).toBe("#000000");
  });

  it("leaves a readable ink alone and never emits a bad colour for bad input", () => {
    expect(inkOn("#ffffff", ["#000000"], "#ffffff")).toBe("#ffffff");
    expect(inkOn("red; } body {", ["#000000"], "#ffffff")).toBe("#ffffff");
  });
});
