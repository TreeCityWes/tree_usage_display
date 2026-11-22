/**
 * WCAG contrast for the phone's small text. The palettes stay in lockstep with
 * the firmware, so a role is never changed here: a text colour that falls
 * short is mixed toward the theme's `text` role until it reads.
 */

function rgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio between two `#rrggbb` colours (1 when either is not a hex colour). */
export function contrastRatio(a: string, b: string): number {
  const ca = rgb(a);
  const cb = rgb(b);
  if (!ca || !cb) return 1;
  const la = luminance(ca);
  const lb = luminance(cb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function mix(a: [number, number, number], b: [number, number, number], t: number): string {
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** A `#rrggbb` colour as the panel's RGB565 (firmware `C565`), or null when it is not a hex colour. */
export function rgb565(hex: string): number | null {
  const c = rgb(hex);
  if (!c) return null;
  return ((c[0] & 0xf8) << 8) | ((c[1] & 0xfc) << 3) | (c[2] >> 3);
}

/** An RGB565 colour as `#rrggbb`, each channel's high bits repeated into its low bits. */
export function css565(c: number): string {
  const r5 = (c >> 11) & 0x1f;
  const g6 = (c >> 5) & 0x3f;
  const b5 = c & 0x1f;
  const ch = [(r5 << 3) | (r5 >> 2), (g6 << 2) | (g6 >> 4), (b5 << 3) | (b5 >> 2)];
  return `#${ch.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * TFT_eSPI 2.5.43 `alphaBlend(alpha, fgc, bgc)` on RGB565, bit for bit
 * (firmware `cydBlend565`): red and blue blend packed with `alpha >> 2` and a
 * shift of 6, green with `alpha` and a shift of 8, in uint32 arithmetic that
 * wraps. It truncates, so alpha 255 stops one step short of `fgc`.
 */
export function blend565(alpha: number, fgc: number, bgc: number): number {
  const a = Math.min(255, Math.max(0, Math.trunc(alpha)));
  let rxb = bgc & 0xf81f;
  rxb = (rxb + (Math.imul(((fgc & 0xf81f) - rxb) >>> 0, a >> 2) >>> 6)) >>> 0;
  let xgx = bgc & 0x07e0;
  xgx = (xgx + (Math.imul(((fgc & 0x07e0) - xgx) >>> 0, a) >>> 8)) >>> 0;
  return (rxb & 0xf81f) | (xgx & 0x07e0);
}

/**
 * The colour the CYD panel shows for `tft.alphaBlend(alpha, fg, bg)`: both
 * `#rrggbb` colours are quantised to RGB565, blended with TFT_eSPI's packed
 * shifts, and the result expanded for CSS. Non-hex inputs return `fg` unchanged.
 */
export function alphaBlend(alpha: number, fg: string, bg: string): string {
  const f = rgb565(fg);
  const b = rgb565(bg);
  if (f === null || b === null) return fg;
  return css565(blend565(alpha, f, b));
}

/**
 * `fg` if it reaches `min` against `bg`, else the least mix of `fg` toward
 * `toward` that does (or `toward` itself). Non-hex inputs pass through.
 */
export function readableOn(fg: string, bg: string, toward: string, min = 4.5): string {
  if (contrastRatio(fg, bg) >= min) return fg;
  const a = rgb(fg);
  const b = rgb(toward);
  if (!a || !b || !rgb(bg)) return fg;
  for (let i = 1; i <= 20; i += 1) {
    const c = mix(a, b, i / 20);
    if (contrastRatio(c, bg) >= min) return c;
  }
  return toward;
}
