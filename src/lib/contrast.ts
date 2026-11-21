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
