import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/contrast";
import { parseSavedThemes } from "@/lib/saved-themes";
import { COLORWAYS, findThemePreset, THEME_PRESETS, THEME_ROLES } from "@/lib/theme";
import {
  checkTheme,
  codeToTheme,
  colorDistance,
  deriveTheme,
  fixRole,
  fixTheme,
  hexToOklch,
  isLight,
  normalizeSeed,
  oklchToHex,
  picksFromPixels,
  randomSeed,
  readable,
  surpriseTheme,
  themeToCode,
  type Roles,
} from "@/lib/theme-tools";

const rolesOf = (spec: Roles): Roles => Object.fromEntries(THEME_ROLES.map((r) => [r, spec[r]])) as Roles;
const phosphor = rolesOf(findThemePreset("phosphor")!);

/** A small deterministic generator, so a failure names a palette that can be looked at. */
function lcg(seed: number) {
  let s = seed;
  return () => (s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
}
function anyHex(rnd: () => number) {
  return `#${Array.from({ length: 3 }, () => Math.floor(rnd() * 256).toString(16).padStart(2, "0")).join("")}`;
}

describe("OKLCH", () => {
  it("round-trips screen colours", () => {
    const rnd = lcg(7);
    for (let i = 0; i < 400; i += 1) {
      const hex = anyHex(rnd);
      expect(oklchToHex(hexToOklch(hex))).toBe(hex);
    }
    for (const hex of ["#000000", "#ffffff", "#ff0000", "#00ff00", "#0000ff"]) expect(oklchToHex(hexToOklch(hex))).toBe(hex);
  });

  it("matches the published value for red", () => {
    const red = hexToOklch("#ff0000");
    expect(red.l).toBeCloseTo(0.628, 3);
    expect(red.c).toBeCloseTo(0.2577, 3);
    expect(red.h).toBeCloseTo(29.23, 1);
  });

  it("keeps lightness and hue when a colour is too strong for the screen", () => {
    const got = hexToOklch(oklchToHex({ l: 0.8, c: 0.4, h: 200 }));
    expect(got.l).toBeCloseTo(0.8, 1);
    expect(got.h).toBeGreaterThan(195);
    expect(got.h).toBeLessThan(205);
    expect(got.c).toBeLessThan(0.2);
  });
});

describe("checkTheme", () => {
  it("passes the default palette", () => {
    expect(checkTheme(phosphor)).toEqual([]);
  });

  it("names the colour, the surface and the shortfall", () => {
    const issues = checkTheme({ ...phosphor, text: "#1a2a3a" });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ kind: "contrast", role: "text", on: "panel", min: 4.5 });
  });

  it("reports levels that look alike and lines that vanish", () => {
    const issues = checkTheme({ ...phosphor, crit: "#ffae50", line: phosphor.bg });
    expect(issues).toContainEqual({ kind: "alike", role: "crit", other: "warn" });
    expect(issues.some((i) => i.kind === "contrast" && i.role === "line")).toBe(true);
  });
});

describe("fixTheme", () => {
  it("leaves a passing palette exactly as it is", () => {
    expect(fixTheme(phosphor)).toEqual(phosphor);
  });

  it("repairs every shipped palette, and any nine colours at all", () => {
    for (const spec of [...THEME_PRESETS, ...COLORWAYS]) expect(checkTheme(fixTheme(rolesOf(spec))), spec.key).toEqual([]);
    const rnd = lcg(42);
    for (let i = 0; i < 600; i += 1) {
      const roles = Object.fromEntries(THEME_ROLES.map((r) => [r, anyHex(rnd)])) as Roles;
      expect(checkTheme(fixTheme(roles)), JSON.stringify(roles)).toEqual([]);
    }
  });

  it("repairs palettes made of one colour", () => {
    for (const hex of ["#000000", "#ffffff", "#808080", "#777777", "#ff0000", "#ff8800", "#00ff00", "#0000ff"]) {
      const roles = Object.fromEntries(THEME_ROLES.map((r) => [r, hex])) as Roles;
      expect(checkTheme(fixTheme(roles)), hex).toEqual([]);
    }
  });

  it("changes only what was wrong", () => {
    const broken = { ...phosphor, dim: "#22303c" };
    const fixed = fixTheme(broken);
    expect({ ...fixed, dim: broken.dim }).toEqual(broken);
    expect(contrastRatio(fixed.dim, broken.panel)).toBeGreaterThanOrEqual(4.5);
    // The hue stays: it is still the same blue-grey, only lighter.
    expect(Math.abs(hexToOklch(fixed.dim).h - hexToOklch(broken.dim).h)).toBeLessThan(6);
  });

  it("turns an amber critical red again instead of moving high", () => {
    const fixed = fixTheme({ ...phosphor, crit: "#ffb040" });
    expect(fixed.warn).toBe(phosphor.warn);
    expect(hexToOklch(fixed.crit).h).toBeLessThan(40);
  });

  it("fixes one role without touching another broken one", () => {
    const broken = { ...phosphor, dim: "#22303c", accent: "#101820" };
    const fixed = fixRole(broken, "dim");
    expect(checkTheme(fixed).map((i) => i.role)).toEqual(["accent"]);
    expect(fixed.accent).toBe(broken.accent);
  });
});

describe("readable", () => {
  it("moves toward the readable side of the surface", () => {
    expect(isLight(readable("#777777", ["#111111"], 7))).toBe(true);
    expect(isLight(readable("#777777", ["#eeeeee"], 7))).toBe(false);
  });
});

describe("deriveTheme", () => {
  it("passes for any picks, at 4.5:1 or better", () => {
    const rnd = lcg(3);
    for (let i = 0; i < 400; i += 1) {
      const picks = { bg: anyHex(rnd), glow: anyHex(rnd), ...(i % 2 ? { accent: anyHex(rnd) } : {}) };
      const roles = deriveTheme(picks);
      expect(checkTheme(roles), JSON.stringify(picks)).toEqual([]);
      for (const role of ["text", "dim", "glow", "accent", "warn", "crit"] as const) {
        for (const s of [roles.bg, roles.panel]) expect(contrastRatio(roles[role], s), `${role} ${JSON.stringify(picks)}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps picks that already work", () => {
    const picks = { bg: "#101420", glow: "#7fd6c2", accent: "#e0c48a" };
    expect(deriveTheme(picks)).toMatchObject(picks);
  });

  it("keeps a light background light", () => {
    const roles = deriveTheme({ bg: "#f6f1e6", glow: "#1f6f5c" });
    expect(isLight(roles.bg)).toBe(true);
    expect(isLight(roles.panel)).toBe(true);
    expect(isLight(roles.text)).toBe(false);
  });

  it("keeps high and critical apart from a main colour that is amber or red", () => {
    for (const glow of ["#ffb000", "#ff3030", "#ff7a3d"]) {
      const { warn, crit } = deriveTheme({ bg: "#0d0800", glow });
      expect(colorDistance(glow, warn)).toBeGreaterThanOrEqual(0.08);
      expect(colorDistance(glow, crit)).toBeGreaterThanOrEqual(0.08);
    }
  });
});

describe("surpriseTheme", () => {
  it("always passes, for 1000 seeds, with a name the server accepts", () => {
    let lights = 0;
    for (let i = 0; i < 1000; i += 1) {
      const { roles, name } = surpriseTheme(`S${i}`);
      expect(checkTheme(roles), `S${i}`).toEqual([]);
      if (isLight(roles.bg)) lights += 1;
      expect(() => parseSavedThemes([{ id: "x", name, roles }])).not.toThrow();
    }
    expect(lights).toBeGreaterThan(200);
    expect(lights).toBeLessThan(400);
  });

  it("is decided by the seed alone, read without case or spaces", () => {
    expect(surpriseTheme("k7q2m")).toEqual(surpriseTheme(" K7 Q2-M "));
    expect(surpriseTheme("K7Q2M")).not.toEqual(surpriseTheme("K7Q2N"));
    expect(normalizeSeed("a b!c")).toBe("ABC");
  });

  it("makes seeds that survive normalizing", () => {
    const seed = randomSeed(lcg(1));
    expect(seed).toMatch(/^[2-9A-Z]{5}$/);
    expect(normalizeSeed(seed)).toBe(seed);
  });
});

describe("picksFromPixels", () => {
  const picture = (...blocks: [n: number, r: number, g: number, b: number, a?: number][]) =>
    blocks.flatMap(([n, r, g, b, a = 255]) => Array.from({ length: n }, () => [r, g, b, a]).flat());

  it("takes the dark ground and the two strongest colours", () => {
    const picks = picksFromPixels(picture([800, 12, 16, 30], [60, 240, 80, 60], [40, 40, 180, 220]))!;
    expect(isLight(picks.bg)).toBe(false);
    expect(colorDistance(picks.glow, "#f0503c")).toBeLessThan(0.03);
    expect(colorDistance(picks.accent!, "#28b4dc")).toBeLessThan(0.03);
    expect(checkTheme(deriveTheme(picks))).toEqual([]);
  });

  it("keeps a pale picture pale, and copes with greys and clear pixels", () => {
    expect(isLight(picksFromPixels(picture([500, 245, 240, 230], [50, 30, 90, 160]))!.bg)).toBe(true);
    expect(checkTheme(deriveTheme(picksFromPixels(picture([100, 90, 90, 90]))!))).toEqual([]);
    expect(picksFromPixels(picture([100, 0, 0, 0, 0]))).toBeNull();
  });
});

describe("share codes", () => {
  it("round-trips roles and names", () => {
    for (const name of ["Dusk", "My + palette 100%", "Größe.v2", "a/b?c#d"]) {
      expect(codeToTheme(themeToCode(phosphor, name))).toEqual({ roles: phosphor, name });
    }
  });

  it("is short, and survives wrapping", () => {
    const code = themeToCode(phosphor, "Late Jade");
    expect(code.length).toBeLessThan(60);
    expect(codeToTheme(`  ${code.slice(0, 20)}\n ${code.slice(20)} `)).toEqual({ roles: phosphor, name: "Late Jade" });
  });

  it("refuses a cut, changed or foreign code with advice", () => {
    const code = themeToCode(phosphor, "x");
    const flipped = code.replace(/^um1\.(.{10})./, (_, head: string) => `um1.${head}${code[14] === "A" ? "B" : "A"}`);
    for (const bad of ["", "hello", code.slice(0, 30), flipped, "um1.!!!!.x"]) expect(codeToTheme(bad)).toHaveProperty("error");
  });

  it("never returns a name the server would refuse", () => {
    const long = codeToTheme(themeToCode(phosphor, "x".repeat(60)));
    expect("name" in long && long.name).toHaveLength(24);
    expect(codeToTheme(`${themeToCode(phosphor, "").replace(/\.$/, "")}.%E0%A4%A`)).toMatchObject({ name: "Shared palette" });
  });
});
