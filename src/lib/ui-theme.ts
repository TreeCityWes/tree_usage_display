import { contrastRatio } from "@/lib/contrast";
import { phosphor, THEME_ROLES, type ThemeRole } from "@/lib/theme";

/**
 * Web UI tokens derived from the nine theme roles. The roles themselves are
 * never changed (they are in lockstep with the firmware); where a role is too
 * faint to be text on the page, an `ink-*` token carries a readable version of
 * it. Published as `--ui-<token>` CSS variables by DisplayThemeProvider and
 * mapped to Tailwind utilities in globals.css.
 */

export type Roles = Record<ThemeRole, string>;

export const UI_TOKENS = [
  // The nine roles, as fills and marks.
  ...THEME_ROLES,
  // Surfaces: recessed, floating.
  "well",
  "raised",
  // Translucent washes that sit on any surface.
  "hover",
  "press",
  // Control borders (3:1) and the focus ring (3:1).
  "edge",
  "focus",
  // Level tints for backgrounds.
  "soft-ok",
  "soft-warn",
  "soft-crit",
  "soft-accent",
  // Quiet text on those tints; globals.css puts it in ink-dim's place there.
  "soft-dim",
  // Roles as text, at least 4.5:1 on every surface above.
  "ink-text",
  "ink-dim",
  "ink-glow",
  "ink-accent",
  "ink-warn",
  "ink-crit",
  // Filled buttons and the text on them.
  "primary",
  "on-primary",
  "on-crit",
  "scrim",
  "shadow",
] as const;
export type UiToken = (typeof UI_TOKENS)[number];
export type UiTheme = { light: boolean; tokens: Record<UiToken, string> };

const WHITE = "#ffffff";
const BLACK = "#000000";

function channels(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mixHex(a: string, b: string, t: number): string {
  const x = channels(a);
  const y = channels(b);
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

function alpha(hex: string, a: number): string {
  return `rgb(${channels(hex).join(" ")} / ${a})`;
}

function worstContrast(fg: string, surfaces: readonly string[]): number {
  return Math.min(...surfaces.map((s) => contrastRatio(fg, s)));
}

/** `fg`, or the least mix of it toward `toward` that reaches `min` on every surface. */
export function inkOn(fg: string, surfaces: readonly string[], toward: string, min = 4.5): string {
  if (!/^#[0-9a-f]{6}$/i.test(fg)) return toward;
  for (let i = 0; i <= 25; i += 1) {
    const c = mixHex(fg, toward, i / 25);
    if (worstContrast(c, surfaces) >= min) return c;
  }
  return toward;
}

/**
 * An arbitrary colour (a feed's own) made to read on the surfaces. Unlike
 * `inkOn` it keeps the hue and strength and only moves the lightness, so feeds
 * stay tellable apart on a light palette.
 */
export function shadeOn(hex: string, surfaces: readonly string[], light: boolean, min = 3): string {
  const fallback = light ? BLACK : WHITE;
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return fallback;
  if (worstContrast(hex, surfaces) >= min) return hex;
  const [r, g, b] = channels(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const low = Math.min(r, g, b);
  const d = max - low;
  const l = (max + low) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const at = (lightness: number) => {
    const a = s * Math.min(lightness, 1 - lightness);
    const f = (n: number) => {
      const k = (n + h * 2) % 12;
      return Math.round(255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    };
    return `#${[f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  };
  for (let i = 1; i <= 50; i += 1) {
    const c = at(light ? l * (1 - i / 50) : l + (1 - l) * (i / 50));
    if (worstContrast(c, surfaces) >= min) return c;
  }
  return fallback;
}

/** The most readable of the page background, the text ink, black and white on a filled control. */
function onFill(fill: string, bg: string): string {
  if (contrastRatio(bg, fill) >= 4.5) return bg;
  return contrastRatio(BLACK, fill) >= contrastRatio(WHITE, fill) ? BLACK : WHITE;
}

export function uiTheme(roles: Roles): UiTheme {
  let { bg, panel } = roles;
  // An ink-on-panel colorway (dark case, ivory card, dark ink) has no readable
  // text on its own background, so the page is made of the card instead.
  if (contrastRatio(roles.text, bg) < 3 && contrastRatio(roles.text, panel) > contrastRatio(roles.text, bg)) {
    bg = panel;
    panel = mixHex(panel, WHITE, 0.4);
  }
  const light = contrastRatio(bg, BLACK) > contrastRatio(bg, WHITE);
  const pole = light ? BLACK : WHITE;
  // A custom mid-grey can leave no colour that reads on it: move the surface just enough.
  const usable = (surface: string) => inkOn(surface, [pole], light ? WHITE : BLACK, 5.5);
  bg = usable(bg);
  panel = usable(panel);
  const well = bg === phosphor.bg ? phosphor.well : light ? mixHex(bg, WHITE, 0.45) : mixHex(bg, BLACK, 0.4);
  const raised = usable(light ? mixHex(panel, WHITE, 0.55) : mixHex(panel, roles.text, 0.06));
  const base = [bg, panel, well, raised];

  const text = inkOn(roles.text, base, pole, 7);
  const soft = (role: string) => mixHex(panel, role, light ? 0.16 : 0.14);
  const softOk = soft(roles.glow);
  const softWarn = soft(roles.warn);
  const softCrit = soft(roles.crit);
  const softAccent = soft(roles.accent);
  // A glow that disappears on the panel cannot fill the main button.
  const primary = contrastRatio(roles.glow, panel) >= 2 ? roles.glow : roles.accent;

  return {
    light,
    tokens: {
      line: roles.line,
      dim: roles.dim,
      text: roles.text,
      glow: roles.glow,
      accent: roles.accent,
      warn: roles.warn,
      crit: roles.crit,
      bg,
      panel,
      well,
      raised,
      hover: alpha(text, 0.07),
      press: alpha(text, 0.13),
      edge: inkOn(roles.line, base, text, 3),
      focus: inkOn(roles.accent, base, text, 3),
      "soft-ok": softOk,
      "soft-warn": softWarn,
      "soft-crit": softCrit,
      "soft-accent": softAccent,
      "soft-dim": inkOn(roles.dim, [...base, softOk, softWarn, softCrit, softAccent], text),
      "ink-text": text,
      "ink-dim": inkOn(roles.dim, base, text),
      "ink-glow": inkOn(roles.glow, [...base, softOk], text),
      "ink-accent": inkOn(roles.accent, [...base, softAccent], text),
      "ink-warn": inkOn(roles.warn, [...base, softWarn], text),
      "ink-crit": inkOn(roles.crit, [...base, softCrit], text),
      primary,
      "on-primary": onFill(primary, bg),
      "on-crit": onFill(roles.crit, bg),
      scrim: light ? alpha(mixHex(roles.text, BLACK, 0.5), 0.45) : "rgb(0 0 0 / 0.65)",
      shadow: light ? alpha(mixHex(roles.text, BLACK, 0.5), 0.22) : "rgb(0 0 0 / 0.55)",
    },
  };
}

/** The `--ui-*` custom properties for a theme, ready for a style attribute. */
export function uiVars(theme: UiTheme): Record<string, string> {
  return Object.fromEntries(UI_TOKENS.map((t) => [`--ui-${t}`, theme.tokens[t]]));
}

/** localStorage key holding the last page theme, so the next load paints it before React starts. */
export const UI_THEME_STORAGE = "ui-theme";

/** Runs in <head> before first paint. Kept tiny and defensive: a bad value leaves the default. */
export const UI_THEME_BOOT = `try{var t=JSON.parse(localStorage.getItem("${UI_THEME_STORAGE}")),s=document.documentElement.style;for(var k in t.vars)/^--ui-/.test(k)&&s.setProperty(k,t.vars[k]);s.colorScheme=t.light?"light":"dark"}catch(e){}`;
