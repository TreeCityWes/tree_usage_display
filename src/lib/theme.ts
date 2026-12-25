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

/**
 * A colorway drawn for one display face (src/lib/faces.ts). It works with any
 * face, except an `inkOnPanel` one: its `panel` is a light instrument card and
 * its `text` dark ink for that card, so on a face that writes text straight on
 * `bg` it would vanish. Those are swapped for a matched dark variant on the
 * other faces (see screenTheme), which is also what the CYD paints for them.
 */
export type Colorway = ThemeSpec & { face: string; inkOnPanel?: boolean };

/** Nine roles, positional per THEME_ROLES, as the design READMEs list them. */
function colorway(face: string, slug: string, name: string, hex: string, inkOnPanel = false): Colorway {
  const parts = hex.split(" ").map((h) => `#${h.toLowerCase()}`);
  const roles = Object.fromEntries(THEME_ROLES.map((role, i) => [role, parts[i]])) as Record<ThemeRole, string>;
  return { key: `${face}-${slug}`, name, face, ...roles, ...(inkOnPanel ? { inkOnPanel } : {}) };
}

// design-council/day10-styles/*/README.md colorway tables, in face order.
const COLORWAY_LIST: Colorway[] = [
  colorway("flight-deck", "night", "Night Flight", "122135 E6DEBF 566273 435061 182637 FFFFF0 D14B24 A66A00 B42432", true),
  colorway("flight-deck", "rescue", "Rescue Orange", "593322 F2CB91 976948 634D39 352824 FFF2D4 126D78 986000 A51F43", true),
  colorway("assay-bank", "jade", "Ceramic Jade", "193C37 DCE5CE 71877A 455E54 183C35 F7FFE9 147C72 9A6600 B02E39", true),
  colorway("assay-bank", "cobalt", "Cobalt Enamel", "223454 E3E6EF 7E8FA5 485974 203350 FFFFFF 3356A5 A26308 A92656", true),
  colorway("quota-tape", "exchange", "Exchange", "101511 19221C 34483A 98AC98 EBF1DB B9E581 74CA94 EAC657 FF8878"),
  colorway("quota-tape", "after-hours", "After Hours", "1C1821 29222D 50404F BDA5B6 FFF0E3 F6AC78 D6A2DE F5D55E FF747E"),
  colorway("signal-plan", "cyanotype", "Cyanotype", "102743 153657 395B77 A2C4D1 ECF5DF B7DFED 6CD4DA FFD078 FF9C86"),
  colorway("signal-plan", "graphite", "Graphite", "201F1B 2C2B25 555444 B6B69C F3F0D6 D7DAA8 ABC6EE F3C569 FF9F9D"),
  colorway("drawer-meters", "ivory", "Ivory Card", "181008 282018 483420 887048 F0E0B8 F0A020 984018 F07818 E03020"),
  colorway("drawer-meters", "amber", "Amber Card", "180800 301808 583010 A07840 E8A028 F8D078 801010 F86820 E02018"),
  colorway("filament-bay", "numitron", "Numitron", "100808 201010 402018 886050 F8E0C0 F86818 F0A040 F0C020 F02818"),
  colorway("filament-bay", "vfd", "VFD Phosphor", "000808 081810 103028 308070 C0F8E0 20F090 68D8F0 E0C020 F04048"),
  colorway("halo", "dusk", "Dusk", "100819 210C31 42186B 9C71AD FFDFFF FF28CE 21E7FF FFAE21 FF284A"),
  colorway("halo", "acid", "Acid", "080C10 101829 29394A 73929C E6FFEF C5FF3A FF2894 FF9A21 FF315A"),
  colorway("flood", "volt", "Volt", "000000 101419 21313A 84929C F7F7FF 3AFFC5 7BA2FF FFAE21 FF3152"),
  colorway("flood", "heat", "Heat", "080410 190C19 3A1831 AD829C FFF3F7 FF287B 21E7FF FFAE21 FF4529"),
  colorway("meridian", "graphite", "Graphite", "14161A 1D2026 3A3F48 8A909A EEF0F2 7FD6C2 C9CED6 FFB14A FF5A4F"),
  colorway("meridian", "bone", "Bone", "ECE7DC DFD9CC B9B2A3 7B7568 1C1B19 1F6F5C 2B4C7E D9780A C8281E"),
  colorway("meridian", "navy", "Navy Enamel", "0C1A33 13254A 2E4675 8EA0C4 F3EFE4 8FC7FF E8DCC0 FFB347 FF5D52"),
  colorway("tessera", "kiln", "Kiln", "17120F 261D17 4A3B30 A8937F F6EADB 7BD1B3 9DB8FF F2A23A F0553F"),
  colorway("tessera", "riso", "Riso", "F2EAD8 E5DBC3 CBBD9F 7D7460 20242E 2C62D6 7A3FC4 EF8A00 DC2F1F"),
  colorway("tessera", "harbor", "Harbor", "071A2B 0E2940 24486A 7FA0BD EEF6FC 4FD8E8 FFE28A FF9F2E FF4F64"),
  colorway("orrery", "midnight", "Brass on Midnight", "0D1424 17203A 3B4663 8D99B5 F3E9D2 DDBE6E A9C9E8 FF9142 F2545B"),
  colorway("orrery", "blueprint", "Blueprint", "0D2B50 153A68 3F6796 A6C2DF F5F9FC BFE3FF F3E3A0 FFB648 FF8E86"),
  colorway("orrery", "ivory", "Ivory Plate", "F4EFE0 E9E2CE C5BB9F 6A624D 1D2330 24476E 8A5A14 AD5200 B3231C"),
  colorway("transit", "paper", "Paper Map", "F8F7F2 E9ECE8 C6CCCA 5C686D 14181C 0A58B0 00803A B85400 CF1026"),
  colorway("transit", "night", "Night Map", "0B1018 161E2A 324052 8FA0B4 F2F5F8 4DB4FF 57D68C FFB01F FF5A5A"),
  colorway("transit", "platform", "Platform Yellow", "FFD21A F4C300 B98F00 574400 16130A 0A35B0 0A6638 9C3D00 B3001B"),
  colorway("almanac", "paper", "Ink on Paper", "F3EEE2 E9E2D2 BDB39E 6B6355 1D1A16 2F5D46 2B4A7A 935600 B3261E"),
  colorway("almanac", "night", "Night Press", "12110F 1B1A17 45413A A39A8A F2EAD9 9CCFA8 E0C48A F0B54A FF7A66"),
  colorway("almanac", "salmon", "Salmon Sheet", "F6DCC8 EFCFB8 C9A58E 735546 2A1712 1F5A52 7A2E4D 8F4E00 A8152B"),
  colorway("arcade", "cabinet", "Cabinet", "07060F 14112B 3A2F74 8F86C9 F4F1FF 4CF07A FF6AD5 FFA726 FF3B5C"),
  colorway("arcade", "handheld", "Handheld", "C6D09A B8C488 8B9C60 4C5E32 17240F 2F6B2A 2C5A66 7A4A00 9C1B12"),
  colorway("arcade", "home", "Home Computer", "29286F 35349A 5C5BC4 B4B4F0 FFFFFF 8CF5A0 7FE3FF FFC24A FF9A9A"),
  colorway("numerals", "blackout", "Blackout", "000000 0E0E10 2E2E34 9A9AA3 FFFFFF 5FE0A6 8AB8FF FFB000 FF5A4A"),
  colorway("numerals", "daylight", "Daylight", "FAFAF7 ECECE6 C4C4BC 5E5E58 0B0B0B 0E7A4B 1D4ED8 9A5200 C81E1E"),
  colorway("canopy", "moonrise", "Moonrise", "0A1220 131F33 2A3D59 8296B0 EDF2F8 7DBE92 D9E4F4 E9A64A E8604E"),
  colorway("canopy", "october", "October", "1E130E 2C1C14 513829 B79A82 FCEEDD B4B45C FFD48A F08C2E E5482F"),
  colorway("canopy", "first-light", "First Light", "F1F0E5 E4E7D8 BCC3AD 667060 1E2B21 3F7F49 D68A1C C4640E B72E25"),
  colorway("departures", "concourse", "Concourse", "0B0B0C 1D1D1F 34343A 9C978A FFD94A F3EFE2 FFF3B8 FF9E3D FF6455"),
  colorway("departures", "terminal", "Terminal Blue", "071B45 123070 2B4C92 9DB4DE FFFFFF 8DE8B4 FFD84D FFC247 FF8A7A"),
  colorway("departures", "day-board", "Day Board", "D9D8D1 F8F7F2 B9B7AC 65635A 18191B 12653F 1D4FA3 8F5200 B4231A"),
];

/** The classic presets (the settings page's first row, and what the preset tests sweep). */
export const THEME_PRESETS = PRESET_LIST;
/** Every face's colorways, in face order. */
export const COLORWAYS: readonly Colorway[] = COLORWAY_LIST;
/** Every storable theme key except "custom". */
export const THEME_KEYS = [...PRESET_LIST, ...COLORWAY_LIST].map((p) => p.key);
export const DEFAULT_THEME_KEY = "phosphor";

/** A preset or colorway by key, or undefined (custom and unknown keys). */
export function findThemePreset(key: string | undefined): ThemeSpec | Colorway | undefined {
  return PRESET_LIST.find((p) => p.key === key) ?? COLORWAY_LIST.find((p) => p.key === key);
}

/** The colorways drawn for one face, in their designer's order. */
export function faceColorways(face: string): Colorway[] {
  return COLORWAY_LIST.filter((c) => c.face === face);
}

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

/** A user palette is stored under `theme` as this prefix plus its id. */
export const SAVED_THEME_PREFIX = "saved:";

type ThemeSettings = Pick<Store, "theme" | "customBg" | "customGlow" | "savedThemes">;

/** Resolve the active display theme from persisted store settings. An unknown or deleted key is the default. */
export function resolveTheme(store: ThemeSettings): ThemeSpec {
  const key = store.theme ?? DEFAULT_THEME_KEY;
  const saved = store.savedThemes?.find((t) => key === SAVED_THEME_PREFIX + t.id);
  if (saved) return { key, name: saved.name, ...saved.roles };
  if (key !== "custom") {
    const preset = findThemePreset(key);
    if (preset) return preset;
  }
  if (key === "custom") {
    return deriveCustomTheme(store.customBg ?? phosphor.bg, store.customGlow ?? phosphor.glow);
  }
  return PRESET_LIST[0];
}

/**
 * The palette a screen paints when it draws `face`: the stored theme, except an
 * ink-on-panel colorway away from its own face, which becomes a dark palette
 * derived from its background and accent. Its warn and crit are inks for the
 * light card, too dark for a dark screen, so the derived ones stand.
 */
export function screenTheme(store: ThemeSettings, face: string): ThemeSpec {
  const spec = resolveTheme(store);
  const own = COLORWAY_LIST.find((c) => c.key === spec.key);
  if (!own?.inkOnPanel || own.face === face) return spec;
  const derived = deriveCustomTheme(own.bg, own.accent);
  return { ...derived, key: own.key, name: own.name };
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

/** `saved:<id>` keys are valid only for a theme in `savedThemes`. */
export function isValidThemeKey(key: string, savedThemes?: Store["savedThemes"]): boolean {
  return (
    key === "custom" ||
    THEME_KEYS.includes(key) ||
    Boolean(savedThemes?.some((t) => key === SAVED_THEME_PREFIX + t.id))
  );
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
  ollama: "#e4ecf2",
  elevenlabs: "#ffc2d9",
  copilot: "#c9b0ff",
  openrouter: "#ffd58a",
  deepseek: "#86a8ff",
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
