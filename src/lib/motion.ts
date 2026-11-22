/**
 * The phone's motion vocabulary (spec §4), as pure functions of time so it can
 * be tested without a browser and matched by the CYD on Day 7.
 *
 *   - One timing rule: `shown` tweens to the target over 450 ms, easeOutCubic.
 *     Segments, cells, the needle and the digits all follow `shown`.
 *   - Animation state is keyed by feed id + window code + thresholds (+ the
 *     feed's state), so a change of worst window, thresholds, or a recovery
 *     from stale arrives under a new key and snaps.
 *   - An interrupting poll tweens on from the currently shown value.
 *   - An up-crossing of `wa` or `ca` flashes at the end of the tween: lit marks
 *     (and, for a dial, the tile's brackets) go text, off, text, level, in four
 *     60 ms phases (450 → 690 ms).
 *   - Self-test, cold load only: every segment lights in `text` for 450 ms, then
 *     falls to its value over 450 ms.
 *
 * Times are epoch ms (`Date.now()` on the phone).
 */

import { beatFrames, CRIT_BEAT_MS, type Ambient, type LightPlan } from "@/lib/phone-chrome";
import { BAR_CELLS, DIAL_SEGMENTS, digitCells, litCount } from "@/lib/segments";
import { SHOWREEL_STEP_MS, showreelStep } from "@/lib/showreel";

export const TWEEN_MS = 450;
export const FLASH_PHASE_MS = 60;
/** The flash's four phases, in order. `level` is the mark's own colour (brackets: the level colour). */
export const FLASH_PHASES = ["text", "off", "text", "level"] as const;
export const FLASH_MS = FLASH_PHASE_MS * FLASH_PHASES.length;
export const SELF_TEST_HOLD_MS = 450;
/** The self-test's start value: every segment lit. */
export const SELF_TEST_FROM = 100;

/** Demo polls go out this long after each 8 s boundary (§4 phase and demo clock). */
export const DEMO_POLL_OFFSET_MS = 150;
/** Demo tweens start this long after the boundary, so both screens flash on the same frame. */
export const DEMO_TWEEN_OFFSET_MS = 1000;

export type FlashInk = (typeof FLASH_PHASES)[number];

export function easeOutCubic(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return 1 - (1 - c) ** 3;
}

/** The level a value draws at: 0 ok, 1 warn, 2 crit (from the rounded value, as the server computes `lv`). */
export function levelIndex(p: number, wa: number, ca: number): 0 | 1 | 2 {
  const r = Math.round(p);
  if (r >= ca) return 2;
  if (r >= wa) return 1;
  return 0;
}

/** Whether a move from `from` to `to` crosses a threshold upward (a reset or a fall never flashes). */
export function crossedUp(from: number, to: number, wa: number, ca: number): boolean {
  return levelIndex(to, wa, ca) > levelIndex(from, wa, ca);
}

/**
 * One animated value. Before `start` it holds `from` (with `hold` ink for the
 * self-test, or plain for a demo tween waiting for its boundary); then it eases
 * to `to` over TWEEN_MS; then, if `flash`, it flashes for FLASH_MS.
 */
export type Track = {
  key: string;
  from: number;
  to: number;
  start: number;
  /** Self-test: the marks are lit in `text` until `start`, then fall to `to` in the target's colour. */
  hold: boolean;
  flash: boolean;
  wa: number;
  ca: number;
  /**
   * The lowest level drawn since the last committed reading. An interrupting
   * poll compares against it, so a crossing the needle already passed before
   * the interrupt still flashes when the new reading lands.
   */
  base: Level;
};

export type Level = 0 | 1 | 2;

export type Sample = {
  /** The value the marks follow (a float during a tween). */
  shown: number;
  /** The integer the digits draw. */
  value: number;
  /** Digit cells to reserve: the larger of the two ends during a tween, the target's at commit. */
  minCells: number;
  /** The widest value this track draws until it settles, so a row label keeps one width through a tween. */
  wide: number;
  /**
   * The level the frame draws in: the level of `shown` (so colour changes as the
   * needle passes the tick), or the target's during the self-test, whose
   * artificial fall must not paint alert colours.
   */
  level: Level;
  /** Ink override for lit marks: all `text` (self-test hold, flash), all `off` (flash), or none. */
  ink: "text" | "off" | null;
  /** Self-test hold: every mark and digit segment lit in `text`. */
  hold: boolean;
  /** The self-test (hold or fall) is running: the halo stays off for it. */
  test: boolean;
  /** The brackets' flash colour; null outside a flash. */
  brackets: FlashInk | null;
  /** Settled: no tween, hold or flash left to run. */
  idle: boolean;
};

/** A track that is already at rest at `to`. */
export function restingTrack(key: string, to: number, wa: number, ca: number): Track {
  return { key, from: to, to, start: -Infinity, hold: false, flash: false, wa, ca, base: levelIndex(to, wa, ca) };
}

/** The self-test track: lit in `text` until `now + SELF_TEST_HOLD_MS`, then falling to `to`. */
export function selfTestTrack(key: string, to: number, wa: number, ca: number, now: number): Track {
  return {
    key,
    from: SELF_TEST_FROM,
    to,
    start: now + SELF_TEST_HOLD_MS,
    hold: true,
    flash: false,
    wa,
    ca,
    base: levelIndex(to, wa, ca),
  };
}

export type RetargetOptions = {
  /** Snap instead of tweening (reduced motion, quiet hours, link lost, or no motion allowed). */
  snap: boolean;
  /** The earliest the tween may start (the demo boundary + 1 s); null starts now. */
  startAt: number | null;
  /** The feed draws muted (stale, tracked): it tweens, but never flashes. */
  muted?: boolean;
};

/**
 * The track after a new reading. A new key snaps (worst window, thresholds or
 * state changed); an unchanged target keeps the running track; a self-test
 * still running (its hold or its fall) keeps its timing and lands on the new
 * reading; otherwise the tween starts from what is shown now, at `startAt` or
 * now, whichever is later.
 */
export function retarget(
  prev: Track | undefined,
  key: string,
  to: number,
  wa: number,
  ca: number,
  now: number,
  opts: RetargetOptions,
): Track {
  if (!prev || prev.key !== key || opts.snap) return restingTrack(key, to, wa, ca);
  if (prev.to === to) return prev;
  // The fall from full scale is not a reading: tweening on from it would draw that value's alert colour (and
  // its halo), and in the demo hold it there until the boundary. So the self-test runs out on its own clock.
  if (prev.hold && now < prev.start + TWEEN_MS) return { ...prev, to, base: levelIndex(to, wa, ca) };
  const from = sampleTrack(prev, now).shown;
  if (from === to) return restingTrack(key, to, wa, ca);
  const start = Math.max(now, opts.startAt ?? now);
  // The lowest level since the last commit: the previous track's floor while it is still moving.
  const committed = now >= prev.start + TWEEN_MS ? levelIndex(prev.to, wa, ca) : prev.base;
  const base = Math.min(committed, levelIndex(from, wa, ca)) as Level;
  const flash = !opts.muted && levelIndex(to, wa, ca) > base;
  return { key, from, to, start, hold: false, flash, wa, ca, base };
}

/** When a track has nothing left to run. */
export function trackEnd(t: Track): number {
  return t.start + TWEEN_MS + (t.flash ? FLASH_MS : 0);
}

/** Where a track is at `now`. */
export function sampleTrack(t: Track, now: number): Sample {
  const target = Math.round(t.to);
  const restCells = digitCells(target);
  const toLevel = levelIndex(t.to, t.wa, t.ca);
  const rest = { shown: t.to, value: target, minCells: restCells, wide: target, level: toLevel, ink: null, hold: false, test: false, brackets: null };
  if (now >= trackEnd(t) || (t.from === t.to && !t.hold)) return { ...rest, idle: true };
  if (t.hold) {
    // The self-test: every segment lit in text (88 or 888), then the marks fall from full scale while the
    // numeral counts from its all-eights to the reading, in the target's cells and colour.
    const eights = selfTestDigits(t.to);
    const common = { minCells: restCells, wide: Math.max(eights, target), level: toLevel, test: true, brackets: null, idle: false };
    if (now < t.start) return { ...common, shown: t.from, value: eights, ink: "text", hold: true };
    const e = easeOutCubic((now - t.start) / TWEEN_MS);
    return { ...common, shown: t.from + (t.to - t.from) * e, value: Math.round(eights + (target - eights) * e), ink: null, hold: false };
  }
  const wide = Math.max(Math.round(t.from), target);
  const minCells = Math.max(digitCells(Math.round(t.from)), restCells);
  if (now < t.start) {
    // A demo tween waiting for its boundary holds the old value, in the old value's colour.
    return { ...rest, shown: t.from, value: Math.round(t.from), minCells, wide, level: levelIndex(t.from, t.wa, t.ca), idle: false };
  }
  const k = (now - t.start) / TWEEN_MS;
  if (k < 1) {
    const shown = t.from + (t.to - t.from) * easeOutCubic(k);
    return { ...rest, shown, value: Math.round(shown), minCells, wide, level: levelIndex(shown, t.wa, t.ca), idle: false };
  }
  // The flash (only reached when `flash` is set; otherwise trackEnd has already passed).
  const phase = FLASH_PHASES[Math.min(FLASH_PHASES.length - 1, Math.floor((now - t.start - TWEEN_MS) / FLASH_PHASE_MS))];
  return { ...rest, ink: phase === "level" ? null : phase, brackets: phase, idle: false };
}

/** The digits during the self-test hold: every segment of every cell lit (88, or 888 for a three-digit value). */
export function selfTestDigits(to: number): number {
  return digitCells(Math.round(to)) >= 3 ? 888 : 88;
}

/** Which level index names which alert level. */
export const LEVELS = ["ok", "warn", "crit"] as const;

/**
 * What a sample looks like on screen, for change detection: the lit count for
 * a dial (30 marks) or bar (20 cells), the digits, the ink and whether it is at
 * rest. Two samples with the same signature draw the same frame, so the tile
 * need not re-render.
 */
export function sampleSignature(s: Sample, kind: "dial" | "bar"): string {
  const marks = litCount(s.shown, kind === "dial" ? DIAL_SEGMENTS : BAR_CELLS);
  // `idle` is part of it: the commit draws the same marks, but turns the 100%+ needle beat on.
  return [marks, s.value, s.minCells, s.wide, s.level, s.ink ?? "", s.brackets ?? "", s.hold ? 1 : 0, s.test ? 1 : 0, s.idle ? 1 : 0].join("|");
}

/** Whether a settled sample's needle beats (§1 edge glyphs): it reads 100 or more, as the digits round it. */
export function beatsNeedle(s: Pick<Sample, "value" | "idle">): boolean {
  return s.idle && s.value >= 100;
}

/**
 * The 100%+ needle (§1 edge glyphs): it alternates `text`/`crit` on the crit
 * beat, as a `crit` copy of the needle whose opacity runs the beat over the
 * `text` needle. Solid `text` (off) under reduced motion, quiet hours, link
 * lost, a muted feed, and while a tween, self-test or flash is running. One
 * plan per tile: every beating needle in it shares one overlay.
 */
export function needleBeatPlan(o: { beating: boolean; muted: boolean; ambient: Ambient }): LightPlan {
  if (o.ambient !== "live" || o.muted || !o.beating) return { kind: "off" };
  return { kind: "loop", period: CRIT_BEAT_MS, frames: beatFrames(0, 1) };
}

/**
 * The demo schedule (§4): the next poll at `do + 8000·k + 150` ms, server time,
 * strictly after `serverNow`.
 */
export function nextDemoPoll(serverNow: number, origin: number): number {
  const k = Math.floor((serverNow - origin - DEMO_POLL_OFFSET_MS) / SHOWREEL_STEP_MS) + 1;
  return origin + SHOWREEL_STEP_MS * k + DEMO_POLL_OFFSET_MS;
}

/**
 * When a demo payload's tween may start, server time: the boundary of the step
 * the server answered for (`e` read the way the server reads it, up to 500 ms
 * early counting as the next step) + 1 s. A fetch that lands later starts at once.
 */
export function demoTweenStart(serverEpoch: number, origin: number): number {
  const { global } = showreelStep(serverEpoch, origin);
  return origin + SHOWREEL_STEP_MS * global + DEMO_TWEEN_OFFSET_MS;
}

/**
 * The server clock's offset from this one, from a request sent at `t0` and
 * answered at `t1` carrying the server epoch `e` (assumed read at the midpoint).
 */
export function clockSkew(e: number, t0: number, t1: number): number {
  return e - (t0 + t1) / 2;
}

/** Skew samples kept; the tightest round trip among them sets the estimate. */
export const SKEW_SAMPLES = 5;

export type SkewSample = { rtt: number; skew: number };

/**
 * The clock-skew estimate after one more sample: the skew of the shortest round
 * trip among the last few (a midpoint is off by at most half its round trip, so
 * the tightest one is the best), or 0 before any sample.
 */
export function addSkewSample(samples: readonly SkewSample[], next: SkewSample): { samples: SkewSample[]; skew: number } {
  const kept = [...samples, next].slice(-SKEW_SAMPLES);
  const best = kept.reduce((a, b) => (b.rtt < a.rtt ? b : a));
  return { samples: kept, skew: best.skew };
}

/** The longest a demo tween waits after its payload lands: the 1 s offset plus the server's 500 ms early step. */
export const DEMO_MAX_WAIT_MS = DEMO_TWEEN_OFFSET_MS + 500;

/**
 * When a poll's readings commit on the tiles, local epoch ms: the tweens start
 * at the demo start (`tweenAt`) or when the poll landed, whichever is later,
 * and run TWEEN_MS. The page aura takes the new level then. Snapped values
 * commit at once. The cold-load lamp test (`lampTest`) runs from the landing
 * whatever the demo clock says: its hold, then its fall.
 */
export function tweenCommitAt(o: { snap: boolean; tweenAt: number | null; landed: number; lampTest?: boolean }): number {
  if (o.snap) return 0;
  if (o.lampTest) return o.landed + SELF_TEST_HOLD_MS + TWEEN_MS;
  return Math.max(o.tweenAt ?? o.landed, o.landed) + TWEEN_MS;
}

/** The longest the poll loop backs off while the link is down. */
export const MAX_BACKOFF_MS = 15_000;

/**
 * When the next poll goes out, local epoch ms (§4).
 *   - Demo: the next slot `do + 8000·k + 150` (server time) strictly after
 *     both now and the slot just polled, so an early wake or a skew wobble
 *     never polls one step twice.
 *   - Otherwise: one interval after the last attempt.
 *   - After failures: at least a doubling back-off from now (capped at 15 s),
 *     so a stalled server is not polled back to back; the demo stays on its grid.
 */
export function nextPollAt(o: {
  now: number;
  skew: number;
  origin: number | null;
  lastSlot: number | null;
  lastAttempt: number;
  interval: number;
  failures: number;
}): { at: number; slot: number | null } {
  const backoff = o.failures > 0 ? o.now + Math.min(MAX_BACKOFF_MS, o.interval * 2 ** (o.failures - 1)) : -Infinity;
  if (o.origin !== null) {
    const serverFloor = Math.max(o.now + o.skew, o.lastSlot ?? -Infinity, backoff + o.skew);
    const slot = nextDemoPoll(serverFloor, o.origin);
    return { at: slot - o.skew, slot };
  }
  return { at: Math.max(o.now, o.lastAttempt + o.interval, backoff), slot: null };
}
