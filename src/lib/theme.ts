import { alphaBlend } from "@/lib/contrast";
import type { AlertLevel, Store } from "@/lib/types";

/**
 * Display palettes. Keep firmware COL_* roles in lockstep with these hex values:
 * preset `phosphor` must equal the firmware's NVS-seeded defaults (g_theme table).
 */
export const phosphor = {
  bg: "#040a12",
  well: "#02060c",
  panel: "#0a1a28",
  line: "#12344c",
  dim: "#5f8aa8",
  text: "#bce2ff",
  glow: "#36ff9a",
  accent: "#40b4ff",
  bloom: "rgba(54, 255, 154, 0.14)",
  sweep: "rgba(64, 180, 255, 0.20)",
  ok: "#36ff9a",
  warn: "#ffb347",
  crit: "#ff4d5e",
} as const;

export const bezel = {
  shell: "linear-gradient(180deg,#2a3138 0%,#1a2026 55%,#0e1216 100%)",
  border: "#3a4650",
  label: "#9ab4c4",
  mute: "#5f7482",
  grill: "#28323a",
  buttonRim: "#46545e",
  buttonCore: "#1c242a",
  shadow: "#080b0e",
} as const;

/** The 9 palette roles shared by the web preview and the device (firmware g_theme table). */
export const THEME_ROLES = [
  "bg",
  "panel",
  "line",
  "dim",
  "text",
  "glow",
  "accent",
  "warn",
  "crit",
] as const;
export type ThemeRole = (typeof THEME_ROLES)[number];

/** One full display palette. `key: "custom"` marks user-derived specs. */
export type ThemeSpec = {
  key: string;
  name: string;
} & Record<ThemeRole, string>;

type PresetTheme = ThemeSpec;

const PRESET_LIST: PresetTheme[] = [
  {
    key: "phosphor",
    name: "Phosphor",
    bg: "#040a12",
    panel: "#0a1a28",
    line: "#12344c",
    dim: "#5f8aa8",
    text: "#bce2ff",
    glow: "#36ff9a",
    accent: "#40b4ff",
    warn: "#ffb347",
    crit: "#ff4d5e",
  },
  {
    key: "amber",
    name: "Amber CRT",
    bg: "#0d0800",
    panel: "#1c1200",
    line: "#3a2700",
    dim: "#9a742c",
    text: "#ffd9a0",
    glow: "#ffb000",
    accent: "#ffd24d",
    warn: "#ff7a3d",
    crit: "#ff4d5e",
  },
  {
    key: "crimson",
    name: "Crimson",
    bg: "#0d0407",
    panel: "#1c0a10",
    line: "#38141e",
    dim: "#9a5563",
    text: "#ffd6dc",
    glow: "#ff3d5e",
    accent: "#ff7a94",
    warn: "#ffb347",
    crit: "#ff2440",
  },
  {
    key: "arctic",
    name: "Arctic",
    bg: "#041018",
    panel: "#0a2030",
    line: "#16405a",
    dim: "#6f9ab0",
    text: "#e6f6ff",
    glow: "#7ad0ff",
    accent: "#bfe8ff",
    warn: "#ffb347",
    crit: "#ff4d5e",
  },
  {
    key: "matrix",
    name: "Matrix",
    bg: "#000000",
    panel: "#0a1a0a",
    line: "#143814",
    dim: "#4d8f4d",
    text: "#c2ffcb",
    glow: "#39ff5a",
    accent: "#8dff9e",
    warn: "#ffb347",
    crit: "#ff4d5e",
  },
] as const;

export const THEME_PRESETS = PRESET_LIST;
export const THEME_KEYS = PRESET_LIST.map((p) => p.key);
export const DEFAULT_THEME_KEY = "phosphor";

function normalizeHex(input: string, fallback: string): string {
  let v = input.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(v)) {
    v = v
      .split("")
      .map((c) => c + c)
      .join("");
  }
  if (!/^[0-9a-fA-F]{6}$/.test(v)) return fallback;
  return `#${v.toLowerCase()}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const v = hex.replace(/^#/, "");
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0")).join("")}`;
}

function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return rgbToHex([r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t]);
}

/** Perceived lightness 0-1, used to keep derived shades on the correct side of the background. */
function luma(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * Derive the other 7 roles from a user-picked background and glow color.
 * Warn/crit stay fixed — their meaning is safety, not style.
 */
export function deriveCustomTheme(bgInput: string, glowInput: string): ThemeSpec {
  const bg = normalizeHex(bgInput, phosphor.bg);
  let glow = normalizeHex(glowInput, phosphor.glow);
  // A glow that vanishes into the background is unusable; nudge it apart.
  if (Math.abs(luma(glow) - luma(bg)) < 0.18) {
    glow = luma(glow) > luma(bg) ? mix(glow, "#ffffff", 0.35) : mix(glow, "#000000", 0.35);
  }
  const light = luma(bg) > 0.5;
  const lineAnchor = light ? "#ffffff" : glow;
  return {
    key: "custom",
    name: "Custom",
    bg,
    panel: mix(bg, light ? "#000000" : glow, 0.16),
    line: mix(bg, light ? "#000000" : lineAnchor, 0.3),
    dim: light ? mix(glow, "#000000", 0.45) : mix(glow, "#39566b", 0.55),
    text: light ? mix(glow, "#000000", 0.25) : mix(glow, "#bce2ff", 0.55),
    glow,
    accent: light ? mix(glow, "#ffffff", 0.2) : mix(glow, "#40b4ff", 0.45),
    warn: "#ffb347",
    crit: "#ff4d5e",
  };
}

/** Resolve the active display theme from persisted store settings. */
export function resolveTheme(store: Pick<Store, "theme" | "customBg" | "customGlow">): ThemeSpec {
  const key = store.theme ?? DEFAULT_THEME_KEY;
  if (key !== "custom") {
    const preset = PRESET_LIST.find((p) => p.key === key);
    if (preset) return preset;
  }
  if (key === "custom") {
    return deriveCustomTheme(store.customBg ?? phosphor.bg, store.customGlow ?? phosphor.glow);
  }
  return PRESET_LIST[0];
}

/**
 * Serialize the 9 roles for the device payload (`th`), one 6-hex role each,
 * space separated. Role order is THEME_ROLES; the firmware parses positionally.
 */
export function themeWireHex(spec: ThemeSpec): string {
  return THEME_ROLES.map((role) => spec[role].replace(/^#/, "").toUpperCase()).join(" ");
}

/** Decode the firmware wire palette; tolerate legacy hash-prefixed colors. */
export function themeFromWire(wire?: string): ThemeSpec {
  const spec = { ...PRESET_LIST[0] };
  const parts = wire?.trim().split(/\s+/) ?? [];
  THEME_ROLES.forEach((role, i) => {
    const hex = parts[i]?.replace(/^#/, "");
    if (hex && /^[0-9a-f]{6}$/i.test(hex)) spec[role] = `#${hex.toLowerCase()}`;
  });
  return spec;
}

export function isValidThemeKey(key: string): boolean {
  return key === "custom" || THEME_KEYS.includes(key);
}

/**
 * Unlit marks (bar cells, dial segments) are `line` blended toward `bg` at
 * this alpha (of 255), so they sit well under the lit ones on the CYD's TN
 * panel, where full `line` cells read almost as bright as lit cells. The
 * firmware draws the same colour with `tft.alphaBlend(CYD_UNLIT_ALPHA,
 * COL_LINE, COL_BG)`; keep the two in lockstep. `alphaBlend` here is that
 * routine on RGB565 (quantise, packed shifts, expand), so the preview shows the
 * panel's own value; the vectors are shared with `cyd_band_test.cpp`.
 */
export const UNLIT_ALPHA = 96;

/** The colour of an unlit bar cell, dial segment or seven-segment ghost for a theme. */
export function unlitColor(spec: Pick<ThemeSpec, "line" | "bg">): string {
  return alphaBlend(UNLIT_ALPHA, spec.line, spec.bg);
}

export const LEVEL_COLOR: Record<AlertLevel, string> = {
  ok: phosphor.ok,
  warn: phosphor.warn,
  crit: phosphor.crit,
};

export const FEED_COLORS = {
  openai: "#7ad0ff",
  anthropic: "#9ae6c9",
  claude: "#36ff9a",
  claudeFable: "#b8ff66",
  codex: "#a6dcff",
  opencode: "#ff9e64",
  kimi: "#5fe0c8",
  kimiApi: "#4cc9b0",
  cursor: "#66d9ff",
  zai: "#9ab8ff",
  grok: "#bfe8ff",
  grokSub: "#c8d4ff",
  antigravity: "#8ff0e0",
  antigravity3p: "#d6c8ff",
  xApi: "#40b4ff",
  github: "#36ff9a",
  vercel: "#9ae6c9",
} as const;

/** Cycled for custom feeds created at /config so a run of new feeds does not all land on one hue. */
export const CUSTOM_FEED_COLORS = [
  "#7ad0ff",
  "#36ff9a",
  "#5fe0c8",
  "#9ab8ff",
  "#ffb347",
  "#bfe8ff",
] as const;

export function customFeedColor(index: number) {
  return CUSTOM_FEED_COLORS[Math.abs(index) % CUSTOM_FEED_COLORS.length];
}
