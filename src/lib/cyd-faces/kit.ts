/**
 * What the Canopy, Departures and Numerals LCD previews share, function for function with
 * firmware/include/cyd_face_kit.h. A face draws a scene: a list of filled rectangles by ink role. The firmware's
 * fillRect calls and this list are compared rectangle by rectangle (firmware/tests/golden/face_<name>.txt), so the
 * preview is the panel's pixels, not a likeness. Integer maths as in C: `idiv` truncates toward zero.
 */
import type { CydRect } from "@/lib/cyd-face";
import * as G from "@/lib/cyd-faces/glyphs";
import { alphaBlend } from "@/lib/contrast";
import { dialWindow, durShort, rosterFeedIn } from "@/lib/roster-layout";
import { unlitColor, type ThemeSpec } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";

export const idiv = (a: number, b: number): number => Math.trunc(a / b);
export const clampInt = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

// ---------------------------------------------------------------- ink

/** Ink roles, numbered as the golden files number them (roleInk in firmware/tests/face_scenes.h). */
export const INK = { bg: 0, panel: 1, line: 2, dim: 3, text: 4, glow: 5, accent: 6, warn: 7, crit: 8, unlit: 9 } as const;

/** x, y, w, h, ink. */
export type Prim = readonly [number, number, number, number, number];

export class CydScene {
  readonly prims: Prim[] = [];
  /** linkUp: false draws everything dim. day: the background is light. */
  constructor(
    readonly linkUp: boolean,
    readonly day: boolean,
  ) {}
  fill(x: number, y: number, w: number, h: number, ink: number): void {
    this.prims.push([x, y, w, h, ink]);
  }
  /** dev.alphaBlend: `a` is a multiple of 16, `fg` and `bg` are roles. */
  blend(a: number, fg: number, bg: number): number {
    return ((a / 16) << 8) | (fg << 4) | bg;
  }
}

const ROLE_ORDER = ["bg", "panel", "line", "dim", "text", "glow", "accent", "warn", "crit"] as const;

/** An ink code's colour on the panel (a blend is the RGB565 one the firmware computes). */
export function inkColor(spec: ThemeSpec, ink: number): string {
  if (ink > 15) return alphaBlend((ink >> 8) * 16, inkColor(spec, (ink >> 4) & 15), inkColor(spec, ink & 15));
  return ink === INK.unlit ? unlitColor(spec) : spec[ROLE_ORDER[ink]];
}

/** The firmware's test for a light background: the green channel, on the panel's six bits. */
export const isDay = (spec: ThemeSpec): boolean => parseInt(spec.bg.slice(3, 5), 16) >> 2 >= 32;

// ---------------------------------------------------------------- the feed as the firmware holds it

export type KitWin = { k: string; pct: number; lv: number; resetMin: number; disp: string; idle: boolean };
/** state: 0 live, 1 waiting, 2 stale, 3 tracked. dial: the lead window, -1 none. */
export type KitFeed = { name: string; state: number; pd: string; eta: string; dial: number; w: KitWin[]; wa: number; ca: number; ol: number; em: number };

const LEVEL = { ok: 0, warn: 1, crit: 2 } as const;

export function kitFeed(feed: DeviceFeed): KitFeed {
  const f = rosterFeedIn(feed);
  return {
    name: f.name,
    state: f.w.length === 0 ? 1 : f.stale ? 2 : f.ghost ? 3 : 0,
    pd: f.pd,
    eta: (feed.eta ?? "").slice(0, 17),
    dial: dialWindow(f.w),
    wa: Math.trunc(feed.wa ?? 70),
    ca: Math.trunc(feed.ca ?? 90),
    ol: LEVEL[feed.ol ?? "ok"] ?? 0,
    em: feed.em ?? -1,
    w: f.w.map((w, i) =>
      w.idle
        ? { k: w.k, pct: 0, lv: 0, resetMin: -1, disp: w.disp, idle: true }
        : { k: w.k, pct: w.pct, lv: LEVEL[feed.w[i].lv] ?? 0, resetMin: w.resetMin, disp: w.disp, idle: false },
    ),
  };
}

export const kitLead = (f: KitFeed): KitWin | null => f.w[f.dial] ?? null;
export const kitMuted = (f: KitFeed, linkUp: boolean): boolean => !linkUp || f.state >= 2;
export const kitLevelInk = (lv: number, muted: boolean): number =>
  muted ? INK.dim : lv >= 2 ? INK.crit : lv === 1 ? INK.warn : INK.glow;
export const kitStateWord = (state: number): string => ["", "WAITING", "STALE", "TRACKED"][state] ?? "";
export const isBal = (w: KitWin | null): boolean => w?.k === "BAL";
export const kitPct = (pct: number): number => clampInt(pct, 0, 999);
export const clampPct = (pct: number): number => clampInt(pct, 0, 100);

/** cydKitNext: the lead window's short reset, or a balance's money. */
export function kitNext(f: KitFeed, w: KitWin | null): string {
  if (!w) return "";
  if (!isBal(w) && w.resetMin >= 0) return durShort(w.resetMin);
  return w.disp || f.pd;
}

/** cydFaceEta, cydFaceEtaInk and cydKitOut: the run-out, its colour, and how long is left. */
export const kitEta = (f: KitFeed): string => (f.state ? "" : f.eta);
export const kitEtaInk = (f: KitFeed, linkUp: boolean): number => (!linkUp ? INK.dim : f.ol >= 2 ? INK.crit : INK.warn);
export const kitOut = (f: KitFeed): string => (kitEta(f) && f.em >= 0 ? durShort(f.em || 1) : "");

export const SUN_STEPS = 32;
const WINDOW_MIN: Readonly<Record<string, number>> = { H: 60, "5H": 300, D: 1440, W: 10080, M: 43200 };
/** cydFaceSunStep: how far the clock is through the window, in 1/32; -1 when unknown. */
export function sunStep(k: string, resetMin: number): number {
  const len = WINDOW_MIN[k] ?? 0;
  if (!len || resetMin < 0) return -1;
  return idiv((resetMin > len ? 0 : len - resetMin) * SUN_STEPS, len);
}

// ---------------------------------------------------------------- glyphs

type Glyph = { adv: number; rects: readonly (readonly [number, number, number, number])[]; lo: number; hi: number };
export type GlyphFont = { cap: number; glyph: Readonly<Record<string, Glyph>> };

function font(cap: number, table: Readonly<Record<string, string>>): GlyphFont {
  const glyph: Record<string, Glyph> = {};
  for (const [ch, hex] of Object.entries(table)) {
    const n = hex.match(/../g)!.map((b) => parseInt(b, 16));
    const rects: [number, number, number, number][] = [];
    for (let i = 1; i < n.length; i += 4) rects.push([n[i], n[i + 1], n[i + 2], n[i + 3]]);
    glyph[ch] = { adv: n[0], rects, lo: Math.min(...rects.map((r) => r[0])), hi: Math.max(...rects.map((r) => r[0] + r[2])) };
  }
  return { cap, glyph };
}

export const S = font(G.S_CAP, G.S_GLYPHS);
export const M = font(G.M_CAP, G.M_GLYPHS);
export const L = font(G.L_CAP, G.L_GLYPHS);
export const XN = font(G.XN_CAP, G.XN_GLYPHS);
export const XW = font(G.XW_CAP, G.XW_GLYPHS);

export const glyphOf = (f: GlyphFont, ch: string): Glyph | undefined => f.glyph[ch >= "a" && ch <= "z" ? ch.toUpperCase() : ch];
export const glyphAdv = (f: GlyphFont, ch: string): number => glyphOf(f, ch)?.adv ?? idiv(f.cap, 3);

export function kitWidth(f: GlyphFont, s: string): number {
  let w = 0;
  for (const ch of s) w += glyphAdv(f, ch);
  return w > 0 ? w - 1 : 0;
}

/** cydKitGlyph: one glyph clipped to `clip`. */
export function kitGlyph(d: Pick<CydScene, "fill">, f: GlyphFont, ch: string, x: number, y: number, clip: CydRect, ink: number): void {
  for (const r of glyphOf(f, ch)?.rects ?? []) {
    const x0 = Math.max(x + r[0], clip.x);
    const x1 = Math.min(x + r[0] + r[2], clip.x + clip.w);
    const y0 = Math.max(y + r[1], clip.y);
    const y1 = Math.min(y + r[1] + r[3], clip.y + clip.h);
    if (x1 > x0 && y1 > y0) d.fill(x0, y0, x1 - x0, y1 - y0, ink);
  }
}

/** cydKitText: the cap line at y. */
export function kitText(d: CydScene, f: GlyphFont, s: string, x: number, y: number, ink: number): void {
  const w = kitWidth(f, s);
  if (!w) return;
  const clip = { x, y, w, h: f.cap + idiv(f.cap, 4) };
  let pen = x;
  for (const ch of s) {
    kitGlyph(d, f, ch, pen, y, clip, ink);
    pen += glyphAdv(f, ch);
  }
}

/** cydKitFit: cut to maxW, keeping a short last word ("ANTIGR. 3P") or its initial ("CURSOR P."); money loses its cents. */
export function kitFit(f: GlyphFont, s: string, maxW: number): string {
  if (kitWidth(f, s) <= maxW) return s;
  if (s[0] === "$" && s.includes(".")) {
    const whole = s.slice(0, s.indexOf("."));
    return kitWidth(f, whole) <= maxW ? whole : "";
  }
  const sp = s.lastIndexOf(" ");
  const tail = sp > 0 && s.length - sp <= 4 ? s.slice(sp) : "";
  if (/^ [a-z]{2}.$/i.test(tail) && sp >= 3) {
    const cut = `${s.slice(0, sp + 2)}.`;
    if (kitWidth(f, cut) <= maxW) return cut;
  }
  if (tail) {
    for (let k = sp - 1; k >= 3; k -= 1) {
      const cut = `${s.slice(0, k)}.${tail}`;
      if (s[k - 1] !== " " && kitWidth(f, cut) <= maxW) return cut;
    }
  }
  for (let k = s.length - 1; k >= 1; k -= 1) {
    if (s[k - 1] !== " " && kitWidth(f, s.slice(0, k)) <= maxW) return s.slice(0, k);
  }
  return "";
}

/** cydKitFitCells: the same rule in characters. */
export function kitFitCells(s: string, cells: number): string {
  if (s.length <= cells) return s;
  const sp = s.lastIndexOf(" ");
  const tail = s.length - sp;
  if (sp > 0 && tail <= 4 && cells - tail >= 3) return s.slice(0, cells - tail).replace(/ +$/, "") + s.slice(sp);
  return s.slice(0, cells);
}

/** cydKitMoneyCells: cents go first, then the hundreds ("$1K"). */
export function kitMoneyCells(s: string, cells: number): string {
  if (s.length <= cells) return s;
  let out = s.split(".")[0];
  if (out.length > cells && out.length > 5) out = `${out.slice(0, -3)}K`;
  else if (out.length === 5 && cells === 4) out = `${out.slice(0, 2)}K`;
  return out.length > cells ? "" : out;
}

/** cydKitInkW. */
export const kitInkW = (f: GlyphFont, ch: string): number => {
  const g = glyphOf(f, ch);
  return g ? g.hi - g.lo : 0;
};

/** cydKitFigure: a master glyph stretched to w x h; only rows [top, bottom) are drawn. */
export function kitFigure(d: Pick<CydScene, "fill">, f: GlyphFont, ch: string, x: number, y: number, w: number, h: number, ink: number): void {
  const g = glyphOf(f, ch);
  if (!g || w <= 0 || h <= 0) return;
  const span = Math.max(1, g.hi - g.lo);
  for (const r of g.rects) {
    const x0 = idiv((r[0] - g.lo) * w, span);
    const x1 = idiv((r[0] + r[2] - g.lo) * w, span);
    const y0 = y + idiv(Math.min(r[1], f.cap) * h, f.cap);
    const y1 = y + idiv(Math.min(r[1] + r[3], f.cap) * h, f.cap);
    if (x1 > x0 && y1 > y0) d.fill(x + x0, y0, x1 - x0, y1 - y0, ink);
  }
}

// ---------------------------------------------------------------- shapes

/** cydKitDisc. */
export function kitDisc(d: CydScene, cx: number, cy: number, r: number, ink: number): void {
  if (r < 1) return;
  const rr = r * r + r;
  let half = r;
  let last = -1;
  for (let dy = 0; dy <= r; dy += 1) {
    let next = half;
    while (next > 0 && next * next + (dy + 1) * (dy + 1) > rr) next -= 1;
    if (dy === r || next !== half) {
      if (last < 0) d.fill(cx - half, cy - dy, 2 * half + 1, 2 * dy + 1, ink);
      else {
        d.fill(cx - half, cy - dy, 2 * half + 1, dy - last, ink);
        d.fill(cx - half, cy + last + 1, 2 * half + 1, dy - last, ink);
      }
      last = dy;
      half = next;
    }
  }
}

/** cydKitLevelMark: triangle for warn, diamond for crit. */
export function kitLevelMark(d: CydScene, lv: number, x: number, y: number, s: number, ink: number): void {
  if (!lv || s < 3) return;
  const m = idiv(s, 2);
  for (let i = 0; i < s; i += 1) {
    const half = lv >= 2 ? (i <= m ? i : s - 1 - i) : idiv(i, 2);
    d.fill(x + m - half, y + i, 2 * half + 1, 1, ink);
  }
}
