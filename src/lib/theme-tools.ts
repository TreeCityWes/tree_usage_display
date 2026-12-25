/**
 * Colour maths for the theme editor: checking a palette, repairing it, growing
 * one from two or three picks, a seed or a picture, and the share code. Pure
 * functions of their arguments. They work in OKLCH, where the same step in
 * lightness looks like the same step whatever the hue.
 */

import { contrastRatio } from "@/lib/contrast";
import { SAVED_THEME_NAME_MAX } from "@/lib/saved-themes";
import { THEME_ROLES, type ThemeRole } from "@/lib/theme";

export type Roles = Record<ThemeRole, string>;

/** Lightness 0-1, chroma (0 grey, about 0.32 the strongest a screen shows), hue in degrees. */
export type Oklch = { l: number; c: number; h: number };
type Lab = [number, number, number];

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function rgbToLab(r255: number, g255: number, b255: number): Lab {
  const [r, g, b] = [r255, g255, b255].map((v) => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

function hexToLab(hex: string): Lab {
  const n = Number.parseInt(hex.slice(1), 16);
  return rgbToLab((n >> 16) & 255, (n >> 8) & 255, n & 255);
}

function labToOklch([l, a, b]: Lab): Oklch {
  return { l, c: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
}

export function hexToOklch(hex: string): Oklch {
  return labToOklch(hexToLab(hex));
}

function linearRgb({ l, c, h }: Oklch): Lab {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ];
}

/** The nearest `#rrggbb`: a colour the screen cannot show loses strength, not lightness or hue. */
export function oklchToHex({ l, c, h }: Oklch): string {
  const at = { l: clamp(l, 0, 1), c: Math.max(0, c), h };
  const fits = (rgb: Lab) => rgb.every((v) => v >= -0.0005 && v <= 1.0005);
  let rgb = linearRgb(at);
  if (!fits(rgb)) {
    let lo = 0;
    let hi = at.c;
    for (let i = 0; i < 14; i += 1) {
      const mid = (lo + hi) / 2;
      if (fits(linearRgb({ ...at, c: mid }))) lo = mid;
      else hi = mid;
    }
    rgb = linearRgb({ ...at, c: lo });
  }
  return `#${rgb.map((v) => Math.round(toGamma(clamp(v, 0, 1)) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** How different two colours look: under about 0.08 they are hard to tell apart at a glance. */
export function colorDistance(a: string, b: string): number {
  const x = hexToLab(a);
  const y = hexToLab(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** True when black reads better than white on this background. */
export function isLight(hex: string): boolean {
  return contrastRatio(hex, "#000000") > contrastRatio(hex, "#ffffff");
}

/* ---------------------------------------------------------------- checks -- */

/** Words are read; level colours and marks are large figures and bars, so 3:1 is enough. */
const MIN_CONTRAST: Partial<Record<ThemeRole, number>> = { text: 4.5, dim: 4.5, glow: 3, accent: 3, warn: 3, crit: 3 };
/** A hairline only has to be there. */
const MIN_LINE = 1.15;
export const MIN_LEVEL_DISTANCE = 0.08;
/** What every generated colour is given, more than the checks ask. */
const COMFORT = 4.5;
const LEVEL_PAIRS = [["glow", "warn"], ["warn", "crit"], ["glow", "crit"]] as const;

export type ThemeIssue =
  | { kind: "contrast"; role: ThemeRole; on: "bg" | "panel"; ratio: number; min: number }
  | { kind: "alike"; role: ThemeRole; other: ThemeRole };

/** Everything that would be hard to read or tell apart. Empty means the palette passes. */
export function checkTheme(roles: Roles): ThemeIssue[] {
  const issues: ThemeIssue[] = [];
  for (const role of THEME_ROLES) {
    const min = MIN_CONTRAST[role];
    if (!min) continue;
    // One entry per colour, for the surface it does worst on.
    const [on, ratio] = (["bg", "panel"] as const)
      .map((s) => [s, contrastRatio(roles[role], roles[s])] as const)
      .reduce((a, b) => (b[1] < a[1] ? b : a));
    if (ratio < min) issues.push({ kind: "contrast", role, on, ratio, min });
  }
  const line = contrastRatio(roles.line, roles.bg);
  if (line < MIN_LINE) issues.push({ kind: "contrast", role: "line", on: "bg", ratio: line, min: MIN_LINE });
  for (const [a, b] of LEVEL_PAIRS) {
    if (colorDistance(roles[a], roles[b]) < MIN_LEVEL_DISTANCE) issues.push({ kind: "alike", role: b, other: a });
  }
  return issues;
}

/* ----------------------------------------------------------------- fixes -- */

/** `hex` with only its lightness moved, just far enough to reach `min` on both surfaces. */
export function readable(hex: string, surfaces: readonly string[], min: number): string {
  const ok = (c: string) => surfaces.every((s) => contrastRatio(c, s) >= min);
  if (ok(hex)) return hex;
  const from = hexToOklch(hex);
  const pole = surfaces.every(isLight) ? 0 : 1;
  for (let i = 1; i <= 60; i += 1) {
    const c = oklchToHex({ ...from, l: from.l + (pole - from.l) * (i / 60) });
    if (ok(c)) return c;
  }
  return pole ? "#ffffff" : "#000000";
}

/** A surface moved away from its text until that text can reach `room`:1 on it. */
function withRoom(surface: string, light: boolean, room: number): string {
  const pole = light ? "#000000" : "#ffffff";
  const from = hexToOklch(surface);
  for (let i = 0; i <= 40; i += 1) {
    const c = i === 0 ? surface : oklchToHex({ ...from, l: from.l + ((light ? 1 : 0) - from.l) * (i / 40) });
    if (contrastRatio(c, pole) >= room) return c;
  }
  return light ? "#ffffff" : "#000000";
}

const panelFor = (bg: string, light: boolean) => {
  const { l, c, h } = hexToOklch(bg);
  return oklchToHex({ l: l + (light ? -0.04 : 0.055), c: c + 0.006, h });
};
const lineFor = (bg: string, light: boolean) => {
  const { l, c, h } = hexToOklch(bg);
  // Near black a step in lightness is worth little contrast, so there is a floor.
  return oklchToHex({ l: light ? l - 0.17 : Math.max(0.28, l + 0.18), c: c + 0.015, h });
};

/**
 * High and critical colours that keep clear of `glow` and of each other: the
 * given ones if they already do, else the closest to amber and red that do.
 */
function levels(glow: string, warn: string, crit: string, surfaces: readonly string[], min: number) {
  const gap = (w: string, c: string) =>
    Math.min(colorDistance(glow, w), colorDistance(w, c), colorDistance(glow, c));
  const given = { warn: readable(warn, surfaces, min), crit: readable(crit, surfaces, min) };
  if (gap(given.warn, given.crit) >= MIN_LEVEL_DISTANCE) return given;

  const light = surfaces.every(isLight);
  const pick = (ls: number[], c: number, hues: number[]) =>
    ls.flatMap((l) => hues.map((h) => readable(oklchToHex({ l, c, h }), surfaces, min)));
  // In order of preference; the colour that is not in the way stays.
  const warns = [given.warn, ...pick(light ? [0.5, 0.4] : [0.8, 0.9], 0.16, [72, 90, 55, 108])];
  const crits = [given.crit, ...pick(light ? [0.46, 0.36] : [0.68, 0.76, 0.6], 0.21, [25, 12, 350, 330])];
  let best = given;
  // A clash of the two is settled by critical going back to red, not by high leaving amber.
  for (const w of warns) {
    for (const c of crits) {
      if (gap(w, c) > gap(best.warn, best.crit)) best = { warn: w, crit: c };
      if (gap(best.warn, best.crit) >= MIN_LEVEL_DISTANCE) return best;
    }
  }
  return best;
}

/** The palette with every issue `checkTheme` reports repaired, each colour moved as little as possible. */
export function fixTheme(roles: Roles, min = 3): Roles {
  const light = isLight(roles.bg);
  const bg = withRoom(roles.bg, light, 5.5);
  // A card on the other side of the scale (dark case, ivory card) leaves no ink that reads on both.
  const panel = isLight(roles.panel) === light ? withRoom(roles.panel, light, 5.5) : withRoom(panelFor(bg, light), light, 5.5);
  const surfaces = [bg, panel];
  let glow = readable(roles.glow, surfaces, min);
  let pair = levels(glow, roles.warn, roles.crit, surfaces, min);
  // A glow in the middle of the reds can leave no room for critical: only then does it move too.
  for (let turn = 1; turn <= 11 && checkTheme({ ...roles, bg, panel, glow, ...pair }).some((i) => i.kind === "alike"); turn += 1) {
    const from = hexToOklch(roles.glow);
    glow = readable(oklchToHex({ ...from, c: Math.max(from.c, 0.12), h: (from.h + turn * 30) % 360 }), surfaces, min);
    pair = levels(glow, roles.warn, roles.crit, surfaces, min);
  }
  return {
    bg,
    panel,
    line: contrastRatio(roles.line, bg) >= MIN_LINE ? roles.line : lineFor(bg, light),
    dim: readable(roles.dim, surfaces, 4.5),
    text: readable(roles.text, surfaces, 4.5),
    glow,
    accent: readable(roles.accent, surfaces, min),
    ...pair,
  };
}

/** Repairs one role only (and the pair it clashes with, for a level colour). */
export function fixRole(roles: Roles, role: ThemeRole): Roles {
  const fixed = fixTheme(roles);
  const moved = fixed.bg !== roles.bg || fixed.panel !== roles.panel || fixed.glow !== roles.glow;
  // When the surfaces themselves are the problem, one colour cannot be fixed alone.
  return moved && role !== "glow" ? fixed : { ...roles, [role]: fixed[role] };
}

/* ------------------------------------------------------------ derivation -- */

export type Picks = { bg: string; glow: string; accent?: string };

/**
 * All nine roles from a background and a main colour, and an accent if given.
 * Every colour reads at 4.5:1. A pick that could not is moved just enough, so
 * compare the result with the pick to know whether to say so.
 */
export function deriveTheme(picks: Picks): Roles {
  const light = isLight(picks.bg);
  const bg = withRoom(picks.bg, light, 9);
  const panel = panelFor(bg, light);
  const surfaces = [bg, panel];
  const base = hexToOklch(bg);
  const main = hexToOklch(picks.glow);
  // Greys take their tint from the background, or from the main colour when that is a pure grey.
  const h = base.c > 0.015 ? base.h : main.h;
  const ink = (l: number, c: number, hue = h) => readable(oklchToHex({ l, c, h: hue }), surfaces, COMFORT);
  const glow = readable(picks.glow, surfaces, COMFORT);
  const accent = picks.accent
    ? readable(picks.accent, surfaces, COMFORT)
    : ink(light ? 0.47 : 0.8, Math.min(0.12, Math.max(0.06, main.c)), (main.h + 300) % 360);
  const pair = levels(glow, oklchToHex({ l: light ? 0.52 : 0.81, c: 0.15, h: 72 }), oklchToHex({ l: light ? 0.48 : 0.68, c: 0.2, h: 24 }), surfaces, COMFORT);
  return fixTheme(
    {
      bg,
      panel,
      line: lineFor(bg, light),
      dim: ink(light ? 0.47 : 0.7, 0.035),
      text: readable(oklchToHex({ l: light ? 0.2 : 0.95, c: 0.02, h }), surfaces, 7),
      glow,
      accent,
      ...pair,
    },
    COMFORT,
  );
}

/* ------------------------------------------------------------ generation -- */

/** Letters and digits that cannot be mistaken for one another. */
const SEED_CHARS = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
export const SEED_MAX = 12;

/** Seeds compare without case, spaces or punctuation, so one read aloud still works. */
export function normalizeSeed(seed: string): string {
  return seed.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, SEED_MAX);
}

export function randomSeed(random: () => number = Math.random): string {
  return Array.from({ length: 5 }, () => SEED_CHARS[Math.floor(random() * SEED_CHARS.length)]).join("");
}

/** FNV-1a into mulberry32: the same seed gives the same numbers in every browser. */
function seeded(seed: string): () => number {
  let a = 0x811c9dc5;
  for (const ch of seed) a = Math.imul(a ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HUE_WORDS = ["Rose", "Ember", "Copper", "Amber", "Citron", "Moss", "Fern", "Jade", "Lagoon", "Sky", "Iris", "Orchid"];
const DARK_WORDS = ["Midnight", "Dusk", "Velvet", "Late", "Deep", "Quiet"];
const LIGHT_WORDS = ["Paper", "Morning", "Linen", "Pale", "Bright", "Soft"];

/**
 * A palette from a seed: a hue for the room, a related one for the light in it.
 * Three in ten are light. Always passes `checkTheme`.
 */
export function surpriseTheme(seed: string): { roles: Roles; name: string } {
  const rnd = seeded(normalizeSeed(seed));
  const between = (lo: number, hi: number) => lo + (hi - lo) * rnd();
  const light = rnd() < 0.3;
  const room = rnd() * 360;
  // Neighbour, triad, split or opposite: the pairings that hold together.
  const turn = [28, 120, 150, 180, 210, 332][Math.floor(rnd() * 6)] + between(-12, 12);
  const mainHue = (room + turn + 360) % 360;
  const accentHue = (mainHue + [40, -50, 90, 180][Math.floor(rnd() * 4)] + 360) % 360;
  const bg = light
    ? oklchToHex({ l: between(0.93, 0.97), c: between(0.008, 0.035), h: room })
    : oklchToHex({ l: between(0.13, 0.25), c: between(0.012, 0.055), h: room });
  const roles = deriveTheme({
    bg,
    glow: oklchToHex({ l: light ? between(0.44, 0.52) : between(0.78, 0.88), c: between(0.11, 0.2), h: mainHue }),
    accent: oklchToHex({ l: light ? between(0.42, 0.52) : between(0.76, 0.88), c: between(0.07, 0.15), h: accentHue }),
  });
  const words = light ? LIGHT_WORDS : DARK_WORDS;
  // Hue words start at 0 degrees, a pink; each covers 30.
  const noun = HUE_WORDS[Math.floor(((hexToOklch(roles.glow).h + 5) % 360) / 30)];
  return { roles, name: `${words[Math.floor(rnd() * words.length)]} ${noun}` };
}

/**
 * Two or three picks from a picture's pixels (RGBA bytes, as `getImageData`
 * gives them): its most common dark or pale tone, then its strongest colours.
 */
export function picksFromPixels(data: ArrayLike<number>): Picks | null {
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bin.n += 1;
    bin.r += data[i];
    bin.g += data[i + 1];
    bin.b += data[i + 2];
    bins.set(key, bin);
  }
  if (bins.size === 0) return null;
  const tones = [...bins.values()].map(({ n, r, g, b }) => ({ n, ...labToOklch(rgbToLab(r / n, g / n, b / n)) }));
  type Tone = (typeof tones)[number];
  const best = (score: (t: Tone) => number) => {
    const top = tones.reduce((a, b) => (score(b) > score(a) ? b : a));
    return score(top) > 0 ? top : null;
  };
  const hueGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

  const room = best((t) => t.n * (t.l < 0.35 || t.l > 0.88 ? 1 : 0.2)) ?? tones[0];
  // A mid tone becomes the dark version of itself: screens glow, so dark is the safer guess.
  const bg = oklchToHex({ ...room, l: room.l > 0.8 ? Math.max(0.93, room.l) : Math.min(0.22, room.l), c: Math.min(room.c, 0.06) });
  // Square root: a small vivid sign should beat a large dull wall.
  const main = best((t) => (t.c < 0.04 ? 0 : Math.sqrt(t.n) * t.c));
  if (!main) return { bg, glow: oklchToHex({ l: room.l > 0.8 ? 0.3 : 0.9, c: 0.02, h: room.h }) };
  const second = best((t) => (t.c < 0.04 || hueGap(t.h, main.h) < 40 ? 0 : Math.sqrt(t.n) * t.c));
  return { bg, glow: oklchToHex(main), ...(second ? { accent: oklchToHex(second) } : {}) };
}

/* ------------------------------------------------------------ share code -- */

const CODE_PREFIX = "um1.";
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function checksum(bytes: readonly number[]): number {
  return bytes.reduce((sum, b) => ((sum << 1) ^ (sum >> 7) ^ b) & 255, 0x5a);
}

function toBase64(bytes: readonly number[]): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = [n >> 18, n >> 12, n >> 6, n].map((v) => B64[v & 63]).join("");
    out += chars.slice(0, Math.min(3, bytes.length - i) + 1);
  }
  return out;
}

function fromBase64(text: string): number[] | null {
  const bytes: number[] = [];
  let bits = 0;
  let held = 0;
  for (const ch of text) {
    const v = B64.indexOf(ch);
    if (v < 0) return null;
    held = ((held << 6) | v) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((held >> bits) & 255);
    }
  }
  return bytes;
}

/** A palette as one line of text: nine colours, a check digit and the name. */
export function themeToCode(roles: Roles, name: string): string {
  const bytes = THEME_ROLES.flatMap((role) => [1, 3, 5].map((i) => Number.parseInt(roles[role].slice(i, i + 2), 16)));
  return `${CODE_PREFIX}${toBase64([...bytes, checksum(bytes)])}.${encodeURIComponent(name.trim()).replace(/%20/g, "+")}`;
}

/** Reads a share code. `error` says what to do about it. */
export function codeToTheme(code: string): { roles: Roles; name: string } | { error: string } {
  // Chat apps wrap long lines and add spaces.
  const text = code.replace(/\s+/g, "");
  if (!text) return { error: "Paste a share code first." };
  if (!text.toLowerCase().startsWith(CODE_PREFIX)) return { error: 'That is not a palette code. One starts with "um1.".' };
  const [, body = "", rawName = ""] = /^([^.]*)\.?(.*)$/.exec(text.slice(CODE_PREFIX.length)) ?? [];
  const bytes = fromBase64(body);
  if (!bytes || bytes.length !== 28 || checksum(bytes.slice(0, 27)) !== bytes[27]) {
    return { error: "Part of the code is missing or changed. Copy the whole code and try again." };
  }
  const roles = Object.fromEntries(
    THEME_ROLES.map((role, i) => [role, `#${bytes.slice(i * 3, i * 3 + 3).map((b) => b.toString(16).padStart(2, "0")).join("")}`]),
  ) as Roles;
  let name = "";
  try {
    name = decodeURIComponent(rawName.replace(/\+/g, " "));
  } catch {
    // The colours are intact; only the name was cut.
  }
  return { roles, name: name.replace(/\p{Cc}/gu, "").trim().slice(0, SAVED_THEME_NAME_MAX).trim() || "Shared palette" };
}
