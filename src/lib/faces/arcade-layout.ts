/**
 * Arcade: an 8-bit cabinet where every plan is a player.
 *
 * The grammar:
 *   - Energy is what is LEFT. The bar depletes as a plan is used, and the big
 *     score counts down with it, always with the word LEFT beside it. The
 *     header's HI-SCORE and the single view also print the percent USED.
 *   - A player says how it is doing: READY!, HURRY! (warn, or set to run out early), DANGER! (crit),
 *     GAME OVER at the limit, with an hourglass and the time until it is back.
 *     A player that is not live says STALE, TRACKED, WAITING or NO LINK and
 *     turns grey. Level is a word and the bar's length first, colour second.
 *   - Everything sits on one pixel grid. A pixel is a whole number of device
 *     pixels, sprites and scores are drawn at whole multiples of it, and
 *     nothing is antialiased, blurred or rotated.
 *   - Each kind of plan is one character, always the same one
 *     (src/lib/faces/arcade-pixels.ts). It hops while its plan is live and is
 *     knocked out, red-eyed, at the limit.
 *   - Things move in steps: the bar empties cell by cell, the hop is one pixel
 *     on a half-second beat.
 *
 * All geometry below is in those pixels; checked by tests/face-arcade.test.ts.
 */

import { LETTER_H, letterWidth, SCORE_ADVANCE, SCORE_H, SPRITE_H, SPRITE_W } from "@/lib/faces/arcade-pixels";
import { isMuted, plainDuration, severity } from "@/lib/faces/plain-words";
import { feedState, isIdle, type Box, stateText } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

/** Smallest player card that keeps its sprite, and the tightest one that still holds every number. */
export const CARD = { w: 88, h: 69, tightW: 68, tightH: 54 } as const;
/** A pixel is never drawn smaller than this, CSS px. */
export const MIN_UNIT = 1.4;
/** Header strip above the cards. */
export const HEADER = 11;
export const GAP = 3;
const PAD = 5;

/** CSS size of one pixel: the largest whole number of device pixels giving at least `minW`×`minH` pixels. */
export function arcadeUnit(width: number, height: number, minW: number, minH: number, dpr: number): number {
  const d = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  return Math.max(1, Math.floor(Math.min(width / minW, height / minH) * d)) / d;
}

export function arcadeGrid(count: number, wide: boolean): { cols: number; rows: number } {
  const n = Math.max(1, Math.floor(count));
  if (n <= 3) return wide ? { cols: n, rows: 1 } : { cols: 1, rows: n };
  if (wide) return { cols: n === 4 || n > 6 ? 4 : 3, rows: n === 4 ? 1 : 2 };
  return { cols: 2, rows: Math.ceil(n / 2) };
}

export type ArcadeBoard = {
  /** CSS px per pixel. */
  unit: number;
  /** The board, whole pixels. */
  w: number;
  h: number;
  /** One card per player; a short last row is widened to fill. */
  cards: Box[];
};

export function arcadeBoard(count: number, width: number, height: number, dpr: number): ArcadeBoard {
  const { cols, rows } = arcadeGrid(count, width > height);
  const unitFor = (cw: number, ch: number) => arcadeUnit(width, height, cw * cols + GAP * (cols - 1), HEADER + 2 + ch * rows + GAP * (rows - 1), dpr);
  let unit = unitFor(CARD.w, CARD.h);
  if (unit < MIN_UNIT) unit = unitFor(CARD.tightW, CARD.tightH);
  const w = Math.floor(width / unit);
  const h = Math.floor(height / unit);
  const top = HEADER + 2;
  const ch = Math.floor((h - top - GAP * (rows - 1)) / rows);
  const cards: Box[] = [];
  for (let r = 0; r < rows; r += 1) {
    const n = Math.min(cols, Math.max(0, count - r * cols));
    if (n <= 0) continue;
    const cw = Math.floor((w - GAP * (n - 1)) / n);
    // The last card takes the odd pixels, so the row ends flush.
    for (let c = 0; c < n; c += 1) cards.push({ x: c * (cw + GAP), y: top + r * (ch + GAP), w: c === n - 1 ? w - c * (cw + GAP) : cw, h: ch });
  }
  return { unit, w, h, cards };
}

export type ArcadeCard = {
  name: Box;
  /** Null when the card is too narrow for a sprite beside the score. */
  sprite: (Box & { scale: number }) | null;
  score: Box & { scale: number };
  /** Where LEFT sits: on the score's foot, or on a line of its own under it (`stacked`). */
  left: { x: number; y: number };
  stacked: boolean;
  status: Box;
  bar: Box;
  /** A line between the player and the bar, where the card is tall enough for one. */
  note: Box | null;
  /** Slots for the other windows. */
  extras: Box[];
};

const LEFT_W = letterWidth("LEFT");
/** The widest one-word state; the line under the score always holds it. */
const STATUS_W = letterWidth("TRACKED");
const SCORE_W = 3 * SCORE_ADVANCE - 2;

/** One player card, `w`×`h` pixels, with `extra` windows besides the headline one. */
export function arcadeCard(w: number, h: number, extra: number): ArcadeCard {
  const inner = w - PAD * 2;
  const n = Math.max(0, Math.min(2, Math.floor(extra)));
  const extraRow = LETTER_H + 3;
  const line = LETTER_H + 4;
  type Fit = { sprite: number; score: number; stacked: boolean; tower: boolean; heroH: number; barH: number; rows: number; free: number; rank: number };
  const tryFit = (sprite: number, score: number, stacked: boolean, rows: number): Fit | null => {
    const beside = sprite > 0 ? sprite * SPRITE_W + 4 : 0;
    if (beside + score * SCORE_W + (stacked ? 0 : 3 + LEFT_W) > inner || beside + STATUS_W > inner) return null;
    const heroH = Math.max(sprite * SPRITE_H, score * SCORE_H + line * (stacked ? 2 : 1));
    const barH = Math.min(14, 5 + 2 * Math.max(1, score));
    const free = h - PAD * 2 - LETTER_H - heroH - barH - rows * extraRow - 6;
    return free < 0 ? null : { sprite, score, stacked, tower: false, heroH, barH, rows, free, rank: score * 10 + sprite * 2 - (stacked ? 1 : 0) - (sprite < score ? 25 : 0) - (sprite === 0 ? 100 : 0) };
  };
  // On a tall card the player stands on top of its score.
  const tryTower = (sprite: number, score: number, stacked: boolean, rows: number): Fit | null => {
    if (Math.max(sprite * SPRITE_W, score * SCORE_W + (stacked ? 0 : 3 + LEFT_W)) > inner) return null;
    const heroH = sprite * SPRITE_H + 6 + score * SCORE_H + line * (stacked ? 2 : 1);
    const barH = Math.min(14, 5 + 2 * score);
    const free = h - PAD * 2 - LETTER_H - heroH - barH - rows * extraRow - 6;
    return free < 0 ? null : { sprite, score, stacked, tower: true, heroH, barH, rows, free, rank: score * 10 + sprite * 2 - (stacked ? 4 : 3) };
  };
  // Every window keeps a row if anything fits that way; then a player no smaller than its score, then size.
  let fit: Fit | null = null;
  for (const rows of n === 2 ? [2, 1, 0] : n === 1 ? [1, 0] : [0]) {
    if (fit) break;
    for (let score = 1; score <= 6; score += 1) {
      for (let sprite = 0; sprite <= Math.min(7, score * 3); sprite += 1) {
        for (const next of [tryFit(sprite, score, false, rows), tryFit(sprite, score, true, rows), ...(sprite > score ? [tryTower(sprite, score, false, rows), tryTower(sprite, score, true, rows)] : [])]) {
          if (next && (!fit || next.rank > fit.rank)) fit = next;
        }
      }
    }
  }
  fit ??= { sprite: 0, score: 1, stacked: false, tower: false, heroH: SCORE_H + line, barH: 7, rows: 0, free: 0, rank: 0 };
  // Spare height opens the gaps between name, player, bar and rows evenly.
  const gaps = 2 + (fit.rows > 0 ? 1 : 0);
  const air = Math.floor(fit.free / gaps);
  const top = PAD;
  const heroY = top + LETTER_H + 3 + air;
  const sprite = fit.sprite > 0 ? { x: fit.tower ? Math.floor((w - fit.sprite * SPRITE_W) / 2) : PAD, y: heroY + (fit.tower ? 0 : Math.floor((fit.heroH - fit.sprite * SPRITE_H) / 2)), w: fit.sprite * SPRITE_W, h: fit.sprite * SPRITE_H, scale: fit.sprite } : null;
  const x = fit.tower ? Math.floor((w - fit.score * SCORE_W - (fit.stacked ? 0 : 3 + LEFT_W)) / 2) : PAD + (sprite ? sprite.w + 4 : 0);
  const scoreBlock = fit.score * SCORE_H + line * (fit.stacked ? 2 : 1);
  const scoreY = fit.tower ? heroY + fit.sprite * SPRITE_H + 6 : heroY + Math.floor((fit.heroH - scoreBlock) / 2);
  const score = { x, y: scoreY, w: fit.score * SCORE_W, h: fit.score * SCORE_H, scale: fit.score };
  const bar: Box = { x: PAD, y: heroY + fit.heroH + 3 + air, w: inner, h: fit.barH };
  const extrasY = bar.y + bar.h + 3 + air;
  const extras: Box[] = [];
  const shared = fit.rows === 1 && n === 2;
  for (let i = 0; i < (shared ? 2 : fit.rows); i += 1) {
    const half = Math.floor((inner - 5) / 2);
    extras.push(shared ? { x: PAD + i * (half + 5), y: extrasY, w: half, h: LETTER_H } : { x: PAD, y: extrasY + i * extraRow, w: inner, h: LETTER_H });
  }
  const slack = bar.y - heroY - fit.heroH;
  return {
    note: slack >= LETTER_H + 6 ? { x: PAD, y: heroY + fit.heroH + Math.floor((slack - LETTER_H) / 2), w: inner, h: LETTER_H } : null,
    name: { x: PAD, y: top, w: inner, h: LETTER_H },
    sprite,
    score,
    left: fit.stacked ? { x, y: score.y + score.h + 4 } : { x: score.x + score.w + 3, y: score.y + score.h - LETTER_H },
    stacked: fit.stacked,
    status: { x, y: scoreY + score.h + 4 + (fit.stacked ? line : 0), w: PAD + inner - x, h: LETTER_H },
    bar,
    extras,
  };
}

export type ArcadeSingle = {
  unit: number;
  w: number;
  h: number;
  /** The player: sprite, name and state. */
  player: Box;
  spriteScale: number;
  /** One panel per window. */
  rows: Box[];
};

const ROW_H = 44;

/** The single view: the player on one side, an energy panel per window on the other. */
export function arcadeSingle(windows: number, width: number, height: number, dpr: number): ArcadeSingle {
  const n = Math.max(1, Math.min(3, Math.floor(windows) || 1));
  const wide = width > height;
  const top = HEADER + 2;
  const need = n * ROW_H + (n - 1) * GAP;
  let unit = wide ? arcadeUnit(width, height, 190, top + Math.max(need, 74), dpr) : arcadeUnit(width, height, 112, top + 72 + GAP + need, dpr);
  if (unit < MIN_UNIT) unit = arcadeUnit(width, height, 150, top + need, dpr);
  const w = Math.floor(width / unit);
  const h = Math.floor(height / unit);
  const player: Box = wide ? { x: 0, y: top, w: Math.floor(w * 0.36), h: h - top } : { x: 0, y: top, w, h: Math.max(60, Math.min(Math.floor((h - top) * 0.42), h - top - GAP - need)) };
  const area: Box = wide ? { x: player.w + GAP, y: top, w: w - player.w - GAP, h: h - top } : { x: 0, y: top + player.h + GAP, w, h: h - top - player.h - GAP };
  const rh = Math.floor((area.h - GAP * (n - 1)) / n);
  const rows = Array.from({ length: n }, (_, i) => ({ x: area.x, y: area.y + i * (rh + GAP), w: area.w, h: rh }));
  // Name, state and pace under the sprite: three lines of letters.
  const spriteRoom = Math.min((player.w - 12) / SPRITE_W, (player.h - 12 - 3 * (LETTER_H + 4)) / SPRITE_H);
  return { unit, w, h, player, spriteScale: Math.max(1, Math.min(7, Math.floor(spriteRoom))), rows };
}

/** Cells of an energy bar `w` pixels wide, frame included: three pixels each and one between. */
export function barCells(w: number): number {
  return Math.max(1, Math.floor((w - 4 + 1) / 4));
}

/** What is left of a window, whole percent: 100 when idle, 0 at or over the limit. */
export function energyLeft(w: DeviceWindow): number {
  if (isIdle(w)) return 100;
  const p = Number.isFinite(w.p) ? Math.round(w.p) : 0;
  return Math.max(0, Math.min(100, 100 - p));
}

/** Lit cells for `left` percent: any energy at all lights one, and only a full bar lights them all. */
export function litCells(left: number, cells: number): number {
  if (left <= 0) return 0;
  if (left >= 100) return cells;
  return Math.max(1, Math.min(cells - 1, Math.round((left / 100) * cells)));
}

export type ArcadeStatus = { text: string; tone: "ok" | "warn" | "crit" | "dim" };

/** What the player shouts, longest wording first; the card prints the first that fits. */
export function arcadeStatus(feed: DeviceFeed, w: DeviceWindow | undefined, offline: boolean): { words: string[]; tone: ArcadeStatus["tone"] } {
  const state = feedState(feed);
  if (!w || state === "waiting") return { words: ["WAITING"], tone: "dim" };
  if (offline) return { words: ["NO LINK"], tone: "dim" };
  if (state) return { words: [stateText(feed)], tone: "dim" };
  const level = severity(w);
  if (level === "full") return { words: ["GAME OVER", "K.O."], tone: "crit" };
  // `OUT 2:20AM`, `OUT SUN 4AM`, `5H OUT 3:40AM`: when the energy is gone, if that comes before the refill.
  const out = feed.eta ? [feed.eta.toUpperCase().replace("~", "")] : [];
  if (level === "crit" || (feed.eta && feed.ol === "crit")) return { words: [...out, level === "crit" ? "DANGER!" : "HURRY!"], tone: "crit" };
  // Days away: the pace is the trouble, not the energy. Only a plan past its mark has to hurry.
  if (level === "warn" || feed.eta) return { words: [...out, ...(Math.round(w.p) >= (feed.wa ?? 70) ? [] : ["SLOW DOWN", "SLOW!"]), "HURRY!"], tone: "warn" };
  return { words: ["READY!"], tone: "ok" };
}

/** `3H`, `41M`, `4D 1H`: a time in the cabinet's letters. */
export function arcadeTime(minutes: number, brief = true): string {
  if (!(minutes >= 1)) return "0M";
  return plainDuration(minutes, brief).replace(/ min/g, "M").replace(/ h/g, "H").replace(/ d/g, "D");
}

/** The best known player: the live plan with the highest percent used. */
export function hiScore(feeds: readonly DeviceFeed[], offline: boolean): DeviceFeed | null {
  let best: DeviceFeed | null = null;
  for (const f of feeds) if (!isMuted(f, offline) && !f.w.every(isIdle) && (!best || f.p > best.p)) best = f;
  return best;
}

/** Minutes until the soonest reset among live plans, or null. */
export function nextReset(feeds: readonly DeviceFeed[], offline: boolean): number | null {
  let min: number | null = null;
  for (const f of feeds) {
    if (isMuted(f, offline)) continue;
    for (const w of f.w) if (!isIdle(w) && w.k !== "BAL" && typeof w.r === "number" && Number.isFinite(w.r)) min = min === null ? w.r : Math.min(min, w.r);
  }
  return min;
}
