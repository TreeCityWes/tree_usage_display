/**
 * What the Orrery and Transit faces read out of a device window before they
 * draw it: how far through its time it is, how usage compares with that, and
 * the short phrases both print. Pure functions, no geometry of either face.
 *
 * Time through a window is only drawn when the payload supports it:
 *
 * - `5H`, `H`, `D`, `W` and counted codes (`7D`) name their length, so with the
 *   minutes left (`r`) the share gone is exact.
 * - `M` names a month, not a length. The server takes a month as 30 days
 *   (`windowMs`), so this does too, and marks the answer `about`: a real month
 *   of 28-31 days moves it by a few points at most.
 * - `BAL`, idle windows, a missing `r`, an unknown code, or an `r` longer than
 *   its window say nothing about time. The answer is null and no mark is drawn.
 */

import { alphaBlend, contrastRatio, readableOn } from "@/lib/contrast";
import { resetDuration } from "@/lib/display";
import { etaForms, etaParts } from "@/lib/faces/plain-words";
import { clamp, numW, orderedWindows, windowElapsed } from "@/lib/faces/meridian-layout";
import type { ThemeSpec } from "@/lib/theme";
import { dialWindow, etaTone, feedState, hasReset, isIdle, pctText } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

export const DEFAULT_WA = 70;
export const DEFAULT_CA = 90;

const DAY = 1440;
const MONTH_MIN = 30 * DAY;
/** The longest a month can have left, with a little slack for a clock that runs behind. */
const MONTH_MAX = 31 * DAY * 1.02;

export type WindowClock = {
  /** Share of the window's time already gone, 0-1. */
  share: number;
  /** The length is assumed (a month), not stated. */
  about: boolean;
};

export function windowClock(w: DeviceWindow): WindowClock | null {
  const exact = windowElapsed(w);
  if (exact !== null) return { share: exact, about: false };
  if (w.k !== "M" || !hasReset(w) || w.r < 0 || w.r > MONTH_MAX) return null;
  return { share: clamp(1 - w.r / MONTH_MIN, 0, 1), about: true };
}

export type Pace = {
  /** Points of usage ahead (+) or behind (-) an even spend, rounded. */
  points: number;
  about: boolean;
  /** Close enough to call even: 2 points, or 5 when the length is assumed. */
  even: boolean;
};

export function windowPace(w: DeviceWindow): Pace | null {
  const clock = windowClock(w);
  if (!clock || !Number.isFinite(w.p)) return null;
  const points = Math.round(w.p - clock.share * 100);
  return { points, about: clock.about, even: Math.abs(points) <= (clock.about ? 5 : 2) };
}

/** `12% over pace`, `~8% under pace` (length assumed), `on pace`, `far over pace` past 99; empty without a clock. */
export function paceWords(w: DeviceWindow): string {
  const pace = windowPace(w);
  if (!pace) return "";
  if (pace.even) return pace.about ? "about on pace" : "on pace";
  if (pace.points > 99) return "far over pace";
  return `${pace.about ? "~" : ""}${Math.abs(pace.points)}% ${pace.points > 0 ? "over" : "under"} pace`;
}

/** `2h 14m`, `4d 3h`, or `now` in the last minute. */
export function timeLeft(minutes: number): string {
  return minutes < 1 ? "now" : resetDuration(Math.round(minutes)).toLowerCase();
}

const CODE_NOUNS: Record<string, string> = { H: "1 hour", D: "Day", W: "Week", M: "Month", BAL: "Balance" };
/** A window's name in words: `5 hours`, `Week`, `Balance`; an unknown code as it came. */
export function windowNoun(code: string): string {
  const m = /^(\d{1,3})([HDW])$/.exec(code);
  if (m) return `${Number(m[1])} ${{ H: "hour", D: "day", W: "week" }[m[2] as "H" | "D" | "W"]}${m[1] === "1" ? "" : "s"}`;
  return CODE_NOUNS[code] ?? code;
}

/** What sits at a window's end: its reset, its balance, or nothing to say. */
export function endWords(w: DeviceWindow): { lead: string; value: string } | null {
  if (isIdle(w)) return null;
  if (w.k === "BAL") return w.d ? { lead: "Left", value: w.d } : null;
  if (hasReset(w)) return { lead: "Resets", value: timeLeft(w.r) };
  return null;
}

/** The server's projection in sentence case: `OUT ~3:40PM` as `Out ~3:40PM`, `OUT ~TUE 5PM` as `Out ~Tue 5PM`. */
export const etaWords = (eta: string) => etaForms(eta).at(-1) ?? eta;

export type Note = { text: string; tone: "quiet" | "warn" | "crit" };

const STATE_WORDS = { waiting: "No reading yet", stale: "Stale, not updating", tracked: "Tracked only" } as const;

/**
 * The small print beside a feed, most useful first: its state, its projected
 * full time, its reset (when the face does not print it elsewhere), its pace,
 * its money, then the other windows.
 */
export function feedNotes(feed: DeviceFeed, withReset: boolean): Note[] {
  const state = feedState(feed);
  const quiet = (text: string): Note => ({ text, tone: "quiet" });
  if (state === "waiting") return [quiet(STATE_WORDS.waiting)];
  const out: Note[] = [];
  if (state) out.push(quiet(STATE_WORDS[state]));
  const dial = dialWindow(feed);
  if (!state && feed.eta) out.push({ text: etaWords(feed.eta), tone: etaTone(feed) });
  if (!dial) out.push(quiet("No session running"));
  if (dial) {
    const end = endWords(dial);
    if (dial.k === "BAL") out.push(quiet(end ? `${end.value} left` : "Balance"));
    else if (withReset && end) out.push(quiet(`${dial.k} resets ${end.value === "now" ? "now" : `in ${end.value}`}`));
    // Beside a run-out the pace is that limit's, and it goes without saying: "32 over pace" under another limit's time reads as a contradiction.
    const pace = state || (feed.eta && etaParts(feed.eta)?.window) ? "" : paceWords(dial);
    if (pace) out.push(quiet(pace.charAt(0).toUpperCase() + pace.slice(1)));
    if (dial.k !== "BAL" && (feed.pd ?? dial.d)) out.push(quiet(`${feed.pd ?? dial.d} spent`));
  }
  const rest = orderedWindows(feed).slice(1);
  if (rest.length) out.push(quiet(rest.map((w) => `${w.k} ${isIdle(w) ? "idle" : pctText(w.p)}`).join("  ")));
  return out;
}

// ---------------------------------------------------------------- text room

/** Estimated width of proportional text, a little generous, by letter class. */
export function textW(text: string, px: number, weight = 1): number {
  let em = 0;
  for (const ch of text) {
    if (/[ilj.,:;'!|· ]/.test(ch)) em += 0.3;
    else if (/[MWmw%@]/.test(ch)) em += 0.9;
    else if (/[A-Z~+]/.test(ch)) em += 0.7;
    else em += 0.56;
  }
  return em * px * weight;
}

/** `text`, ellipsized until its estimate fits `maxW`; empty when nothing fits. */
export function fitLine(text: string, maxW: number, px: number, weight = 1): string {
  if (textW(text, px, weight) <= maxW) return text;
  for (let n = text.length - 1; n > 0; n -= 1) {
    const cut = `${text.slice(0, n).trimEnd()}…`;
    if (textW(cut, px, weight) <= maxW) return cut;
  }
  return "";
}

/** The size, from `px` down to `min`, at which `text` fits; the caller ellipsizes if `min` is still too big. */
export function shrinkTo(text: string, maxW: number, px: number, min: number, weight = 1): number {
  const full = textW(text, px, weight);
  return full <= maxW ? px : Math.max(min, (px * maxW) / full);
}

/** One size for a set of names, so similar plans read alike: down to 80% for the longest, which may shrink further on its own. */
export function sharedSize(names: readonly string[], maxW: number, px: number, weight = 1): number {
  return names.reduce((size, name) => Math.min(size, shrinkTo(name, maxW, px, px * 0.8, weight)), px);
}

export const NOTE_JOIN = " · ";

/** Notes packed into at most `max` lines of `maxW`; one that fits no line is dropped, except a first one, which is cut. */
export function packNotes(notes: readonly Note[], maxW: number, px: number, max: number): Note[][] {
  const lines: Note[][] = [];
  const widthOf = (line: readonly Note[]) => textW(line.map((n) => n.text).join(NOTE_JOIN), px);
  for (const note of notes) {
    const open = lines.find((line) => widthOf([...line, note]) <= maxW);
    if (open) open.push(note);
    else if (lines.length >= max) continue;
    else if (textW(note.text, px) <= maxW) lines.push([note]);
    else if (lines.length === 0) {
      // "Stale, not updating" gives up its second half before any word is cut.
      const text = fitLine(note.text.split(",")[0], maxW, px);
      if (text) lines.push([{ ...note, text }]);
    }
  }
  return lines;
}

// ---------------------------------------------------------------- the percent plate

/** Stroke of a drawn numeral `h` tall. */
export const plateLw = (h: number) => clamp(h / 8, 1.6, 9);

export type PlateGeom = { h: number; padX: number; padY: number; w: number; numW: number; signH: number; signX: number };

/** The percent `s` (digits only) with its sign on its level plate, digits `h` tall. */
export function plateGeom(s: string, h: number, sign: boolean): PlateGeom {
  const lw = plateLw(h);
  const n = numW(s, h, lw);
  const signH = h * 0.46;
  const signX = n + h * 0.2;
  const padX = Math.max(4, h * 0.2);
  const inner = sign ? signX + numW("%", signH, lw * 0.62) : n;
  return { h, padX, padY: Math.max(4, h * 0.2), w: inner + 2 * padX, numW: n, signH, signX };
}

/** The tallest digits, at most `h`, whose plate is within `maxW`. */
export function plateHeight(s: string, h: number, maxW: number, sign = true): number {
  let size = h;
  for (let i = 0; i < 80 && size > 10 && plateGeom(s, size, sign).w > maxW; i += 1) size *= 0.96;
  return Math.max(10, size);
}

// ---------------------------------------------------------------- inks

/** `spec.bg` or `spec.text`, whichever reads better on `color`. */
export function inkOver(spec: ThemeSpec, color: string): string {
  return contrastRatio(spec.bg, color) >= contrastRatio(spec.text, color) ? spec.bg : spec.text;
}

/** `color` as a line on the ground: at least 3:1 against `bg`, lifted toward `text` when it is not. */
export const lineInk = (spec: ThemeSpec, color: string) => readableOn(color, spec.bg, spec.text, 3);

/** Two roles mixed half and half, so a third line colour still belongs to the palette. */
export const between = (a: string, b: string) => alphaBlend(128, a, b);
