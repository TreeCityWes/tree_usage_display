/**
 * Numerals: one plan at a time, as the largest percent the glass can hold.
 *
 * The grammar:
 *   - The figure is the face. The font's width axis is part of the layout: the
 *     digits widen or condense until they fill the box in both directions, so a
 *     portrait phone gets tall narrow figures and a landscape one wide ones.
 *   - The words beside (or under) it finish the sentence: whose percent, of
 *     what, and how long until it resets.
 *   - The stage walks through the plans, most urgent first, and stays longer on
 *     the ones that need attention. A plan that turns critical takes the stage
 *     at once. Tracked, idle and waiting plans stay in the strip only.
 *   - The strip along the bottom is every plan in a fixed place: name, percent,
 *     a thin bar. A bar over the name marks the one on stage. With a single
 *     plan the strip holds its windows instead.
 *   - Level is colour plus form: a warning percent is outlined, a critical one
 *     is reversed out of a solid block, and the stage says it in words.
 *   - Tap a plan to hold it and see every window; tap again to let go.
 *
 * Pure geometry and sequencing, checked by tests/face-numerals.test.ts.
 */

import { byUrgency } from "@/lib/faces/plain-words";
import { feedState, isIdle, type Box } from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed } from "@/lib/types";

/** Archivo 800, per em: cap height, the baseline-to-top gap at line-height 1, and the widest digit's advance by width axis. */
export const ARCHIVO = { cap: 0.7, capTop: 0.134, minStretch: 62, maxStretch: 112 } as const;
const PERCENT_SCALE = 0.4;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Advance of a digit at width-axis `stretch`, in em. */
export function digitEm(stretch: number): number {
  return stretch <= 100 ? 0.427 + (stretch - 62) * 0.00521 : 0.625 + (stretch - 100) * 0.00644;
}
/** Advance of the percent sign, in em of its own size. */
export function percentEm(stretch: number): number {
  return 0.704 + (stretch - 62) * 0.0074;
}

export type Figure = {
  fontSize: number;
  /** Width axis, percent. */
  stretch: number;
  /** Drawn size: cap height and total advance. */
  w: number;
  h: number;
  /** Font size of the percent sign, 0 when it is not drawn beside the digits. */
  sign: number;
};

/** The largest figure of `digits` digits that fits `w`×`h`, widening the digits to use the width. */
export function fitFigure(digits: number, w: number, h: number, withSign: boolean): Figure {
  const n = Math.max(1, digits);
  const em = (s: number) => n * digitEm(s) + (withSign ? PERCENT_SCALE * percentEm(s) + 0.03 : 0);
  const byHeight = h / ARCHIVO.cap;
  let stretch: number = ARCHIVO.maxStretch;
  while (stretch > ARCHIVO.minStretch && em(stretch) * byHeight > w) stretch -= 1;
  const fontSize = Math.max(12, Math.floor(Math.min(byHeight, w / em(stretch))));
  return { fontSize, stretch, w: em(stretch) * fontSize, h: ARCHIVO.cap * fontSize, sign: withSign ? fontSize * PERCENT_SCALE : 0 };
}

export type NumeralsPlan = {
  wide: boolean;
  /** The plan's name, above the figure on a tall screen; null when the words carry it. */
  name: Box | null;
  /** Room for the figure; the figure is centred on its height (wide) or sits on its foot (tall). */
  figure: Box;
  words: Box;
  nameSize: number;
  textSize: number;
  strip: Box;
  items: Box[];
};

const PAD = 4;

/** `items` cells in the strip: one row on a wide screen, rows of up to four on a tall one. `digits` sizes a tall screen's figure. */
export function numeralsPlan(items: number, width: number, height: number, digits = 2): NumeralsPlan {
  const n = clamp(Math.floor(items) || 0, 0, 8);
  const wide = width > height;
  const cols = wide ? Math.max(1, n) : n <= 4 ? Math.max(1, n) : Math.ceil(n / 2);
  const rows = n === 0 ? 0 : Math.ceil(n / cols);
  const cellH = wide ? (height < 290 ? 46 : 52) : rows === 1 ? 66 : 58;
  const stripH = rows * cellH;
  const strip: Box = { x: 0, y: height - stripH, w: width, h: stripH };
  const boxes: Box[] = Array.from({ length: n }, (_, i) => ({
    x: ((i % cols) * width) / cols,
    y: strip.y + Math.floor(i / cols) * cellH,
    w: width / cols,
    h: cellH,
  }));
  const stageH = height - stripH;
  if (wide) {
    const wordsW = clamp(width * 0.31, 170, 330);
    return {
      wide,
      name: null,
      figure: { x: PAD, y: 14, w: width - wordsW - PAD - 26, h: stageH - 28 },
      words: { x: width - wordsW, y: 10, w: wordsW - PAD, h: stageH - 20 },
      nameSize: width < 700 ? 26 : 34,
      textSize: width < 700 ? 18 : 22,
      strip,
      items: boxes,
    };
  }
  // Name, figure and words are one block, centred; the figure is as tall as its digits get at full width.
  const wordsH = clamp(stageH * 0.32, 150, 210);
  const nameH = 44;
  const w = width - PAD * 2;
  const figureH = Math.min(stageH - wordsH - nameH - 24, fitFigure(Math.max(2, digits), w, height, false).h);
  const top = Math.max(6, (stageH - nameH - figureH - wordsH - 24) * 0.55);
  return {
    wide,
    name: { x: PAD, y: top, w, h: nameH },
    figure: { x: PAD, y: top + nameH + 8, w, h: figureH },
    words: { x: PAD, y: top + nameH + figureH + 24, w, h: wordsH },
    nameSize: 32,
    textSize: 22,
    strip,
    items: boxes,
  };
}

/** The plans that take the stage, most urgent first. Tracked, idle and waiting ones do only when nothing else can. */
export function stageOrder(feeds: readonly DeviceFeed[]): DeviceFeed[] {
  const order = byUrgency(feeds);
  const worth = order.filter((f) => {
    const state = feedState(f);
    return state !== "waiting" && state !== "tracked" && !f.w.every(isIdle);
  });
  return worth.length > 0 ? worth : order;
}

/** How long a plan holds the stage, by level. */
export const DWELL_MS: Record<AlertLevel, number> = { ok: 7000, warn: 10_000, crit: 13_000 };

/** The plan after `current` in the order, wrapping to the most urgent; the first when `current` left it. */
export function nextOnStage(order: readonly string[], current: string | null): string | null {
  if (order.length === 0) return null;
  const i = current === null ? -1 : order.indexOf(current);
  return order[(i + 1) % order.length];
}

/** The first live plan that is critical now and was not in `before` (ids already critical). */
export function newlyCritical(feeds: readonly DeviceFeed[], before: ReadonlySet<string>): string | null {
  return byUrgency(feeds).find((f) => f.lv === "crit" && feedState(f) === null && !before.has(f.id))?.id ?? null;
}
