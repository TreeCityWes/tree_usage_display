/**
 * The phone `/display` chrome and ambient light (spec §2 header, footer and
 * edge states; §4 aura, crit beat and halo), as pure functions so the rules
 * can be tested without a browser. The component draws what these return.
 */

import { clockFace, type ClockFormat } from "@/lib/clock";
import { feedState, isTight, textWidth } from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed } from "@/lib/types";

export const HEADER_H = 36;
export const FOOTER_H = 22;
/** The header's right side, in both orientations: the link state, then the clock. */
export const LINK_W = 110;
export const CLOCK_W = { portrait: 60, landscape: 106 } as const;
/** AM or PM beside the digits. */
const SUFFIX_W = 24;
/** Header and footer small text: 11 px, tracked. */
export const CHROME_PX = 11;
export const CHROME_TRACKING = 0.1;
/** Title: `text` at 75%, at most 14 characters, `clamp(14px, 5.2vw, 26px)`, shrinking to 14 px before it ellipsizes. */
export const TITLE_MAX_CHARS = 14;
export const TITLE_MIN_PX = 14;
/** The spec says 34; capped at 26 (council, Day 3) so the 36 px header keeps air above and below the capitals. */
export const TITLE_MAX_PX = 26;
export const TITLE_VW = 0.052;
export const TITLE_ALPHA = "bf"; // 0.75 × 255 = 191
/** Gap between the title, the link state and the clock. */
export const HEADER_GAP = 8;
/** A poll that has not settled in this long is abandoned and counts as link lost. */
export const POLL_TIMEOUT_MS = 10_000;
/** Link lost for this long with a cached payload: the tiles give way to the centre note. */
export const OFFLINE_FALLBACK_MS = 10 * 60 * 1000;

/** The shared crit beat (§4): peaks at 0–120 ms and 200–320 ms of every 1,400 ms, on both screens and the LED. */
export const CRIT_BEAT_MS = 1400;
export const CRIT_PEAKS: readonly (readonly [number, number])[] = [
  [0, 120],
  [200, 320],
];
/** Edge time for a beat peak to rise or fall, taken outside the peak so the peak itself holds full strength. */
const BEAT_EDGE_MS = 20;

export type LinkState = "loading" | "live" | "error" | "locked";

/** Fresh, metered, non-ghost: the feeds that may drive alerts, the aura and the halo. */
export function eligibleFeeds(feeds: readonly DeviceFeed[]): DeviceFeed[] {
  return feeds.filter((f) => feedState(f) === null);
}

const RANK: Record<AlertLevel, number> = { ok: 0, warn: 1, crit: 2 };

/** The worst level among the eligible feeds, or null when there is none. */
export function worstLevel(feeds: readonly DeviceFeed[]): AlertLevel | null {
  let worst: AlertLevel | null = null;
  for (const f of eligibleFeeds(feeds)) if (worst === null || RANK[f.lv] > RANK[worst]) worst = f.lv;
  return worst;
}

/** `hh:mm` of the server's `HH:MM:SS` clock string, or `--:--`. */
export function hhmm(t: string | undefined): string {
  return t && /^\d{2}:\d{2}/.test(t) ? t.slice(0, 5) : "--:--";
}

export type Tone = "dim" | "warn" | AlertLevel;

/** The header's link state. `lastGood` is the server clock of the last good poll. */
export function linkLabel(link: LinkState, lastGood: string | undefined, format?: ClockFormat): { text: string; tone: Tone } {
  if (link === "live") return { text: "LINK UP", tone: "dim" };
  if (link === "loading") return { text: "SYNCING", tone: "dim" };
  if (link === "locked") return { text: "LOCKED", tone: "warn" };
  if (!lastGood) return { text: "LINK LOST", tone: "warn" };
  const { text, suffix } = clockFace(hhmm(lastGood), format, true);
  // With AM or PM the full words no longer fit the header's 110 px.
  return { text: suffix ? `LOST ${text} ${suffix}` : `LINK LOST ${text}`, tone: "warn" };
}

/** Drawn width of `text` at `px` and `tracking` em. Pure callers get the 0.6 em estimate; the component measures the LCD face. */
export type Measure = (text: string, px: number, tracking: number) => number;

/** Tracking (em) that fits `text` into `maxW` at `px`, from the chrome's 0.1 em down to 0. */
export function fitTracking(text: string, maxW: number, px: number = CHROME_PX, measure: Measure = textWidth): number {
  for (let t = CHROME_TRACKING; t > 0; t = Math.round((t - 0.01) * 100) / 100) {
    if (measure(text, px, t) <= maxW) return t;
  }
  return 0;
}

/** The largest whole px (at most `maxPx`, at least 8) at which the clock text fits its reserved width. `landscape` is the clock with seconds. */
export function clockPx(landscape: boolean, maxPx = 22, measure: Measure = textWidth): number {
  const w = landscape ? CLOCK_W.landscape : CLOCK_W.portrait;
  const sample = landscape ? "00:00:00" : "00:00";
  let px = maxPx;
  while (px > 8 && measure(sample, px, 0) > w) px -= 1;
  return px;
}

/**
 * How the header prints the clock: seconds only in landscape and only if the
 * clock setting has them, and the width that needs.
 */
export function headerClock(landscape: boolean, format?: ClockFormat): { w: number; short: boolean } {
  const short = !landscape || format === "12s" || format === "24s";
  const h12 = format === "12" || format === "12s";
  const digits = !short ? CLOCK_W.landscape : landscape ? CLOCK_W.portrait + 6 : CLOCK_W.portrait;
  return { w: digits + (h12 ? SUFFIX_W : 0), short };
}

/**
 * Title size and text: `clamp(14, 5.2vw, 26)` px, shrinking a pixel at a time
 * to 14 while it does not fit `maxW`, and only then ellipsized. At most 14
 * characters (a longer title ends in an ellipsis). `measure`
 * returns the drawn width at a px (the component measures the display face).
 */
export function fitTitle(
  title: string,
  maxW: number,
  vw: number,
  measure: (text: string, px: number) => number,
): { text: string; px: number } {
  // Over 14 characters is cut with an ellipsis, never silently mid-word.
  const upper = title.trim().toUpperCase();
  const text = upper.length > TITLE_MAX_CHARS ? `${upper.slice(0, TITLE_MAX_CHARS - 1).trimEnd()}…` : upper;
  let px = Math.floor(Math.min(TITLE_MAX_PX, Math.max(TITLE_MIN_PX, TITLE_VW * vw)));
  while (px > TITLE_MIN_PX && measure(text, px) > maxW) px -= 1;
  if (measure(text, px) <= maxW) return { text, px };
  for (let n = text.length - 1; n > 0; n -= 1) {
    const cut = `${text.slice(0, n).trimEnd()}…`;
    if (measure(cut, px) <= maxW) return { text: cut, px };
  }
  return { text: "", px };
}

/** The footer's right item, by priority: CACHED, NO FRESH DATA, N ALERTS, N TIGHT, NOMINAL. */
export function footerRight(
  linkLost: boolean,
  feeds: readonly DeviceFeed[],
  alerts: number,
): { text: string; tone: Tone } {
  if (linkLost) return { text: "CACHED", tone: "dim" };
  const worst = worstLevel(feeds);
  if (worst === null) return { text: "NO FRESH DATA", tone: "dim" };
  if (alerts > 0) {
    const urgent = eligibleFeeds(feeds).some((f) => f.lv === "crit" || f.ol === "crit");
    return { text: `${alerts} ALERT${alerts === 1 ? "" : "S"}`, tone: urgent ? "crit" : "warn" };
  }
  // The dashboard's own word for a limit that only just lasts.
  const tight = feeds.filter(isTight).length;
  if (tight > 0) return { text: `${tight} TIGHT`, tone: "warn" };
  return { text: "NOMINAL", tone: "dim" };
}

/** The alerts among the feeds this phone shows, counted as the server counts `payload.a`. */
export function countAlerts(feeds: readonly DeviceFeed[]): number {
  return eligibleFeeds(feeds).filter((f) => f.lv !== "ok" || f.eta !== undefined).length;
}

/** The footer's left item. */
export function footerLeft(demo: boolean, feeds: number): string {
  return demo ? "DEMO" : `${feeds} FEED${feeds === 1 ? "" : "S"}`;
}

/** Whether a reduced-motion, quiet or offline screen may run ambient light at all, and how. */
export type Ambient = "live" | "static" | "off";

/** Precedence quiet > offline > reduced motion (§2 edge states); no fresh data also turns the light off. */
export function ambientMode(o: { quiet: boolean; offline: boolean; noFresh: boolean; reduced: boolean }): Ambient {
  if (o.quiet || o.offline || o.noFresh) return "off";
  return o.reduced ? "static" : "live";
}

export type Frame = { offset: number; opacity: number };

/** A plan for one ambient layer: off, a held opacity, or keyframes looped on the wall-clock phase. */
export type LightPlan =
  | { kind: "off" }
  | { kind: "static"; opacity: number }
  | { kind: "loop"; period: number; frames: Frame[] };

/** A sine between lo and hi with its low point at phase 0 (sampled; keyframes interpolate linearly between). */
export function sineFrames(lo: number, hi: number, samples = 24): Frame[] {
  return Array.from({ length: samples + 1 }, (_, i) => {
    const offset = i / samples;
    return { offset, opacity: round3(lo + ((hi - lo) * (1 - Math.cos(2 * Math.PI * offset))) / 2) };
  });
}

/** The crit beat: `peak` during the two peaks, `base` otherwise, with short edges just outside each peak. */
export function beatFrames(base: number, peak: number): Frame[] {
  const p = CRIT_BEAT_MS;
  const at = (ms: number, opacity: number): Frame => ({ offset: ms / p, opacity });
  const frames: Frame[] = [at(0, peak)];
  CRIT_PEAKS.forEach(([start, end], i) => {
    if (i > 0) frames.push(at(start - BEAT_EDGE_MS, base), at(start, peak));
    frames.push(at(end, peak), at(end + BEAT_EDGE_MS, base));
  });
  frames.push(at(p - BEAT_EDGE_MS, base), at(p, peak));
  return frames;
}

/** Aura opacity range and period per level (§4). */
const AURA: Record<AlertLevel, { lo: number; hi: number; period: number; beat?: boolean }> = {
  ok: { lo: 0.05, hi: 0.12, period: 6000 },
  warn: { lo: 0.1, hi: 0.22, period: 2400 },
  crit: { lo: 0.15, hi: 0.35, period: CRIT_BEAT_MS, beat: true },
};
/** In demo the aura is multiplied by 1.5, capped at 0.5. */
const DEMO_GAIN = 1.5;
const DEMO_CAP = 0.5;

/** The aura for the worst eligible level. Reduced motion holds the midpoint. */
export function auraPlan(level: AlertLevel | null, mode: Ambient, demo: boolean): LightPlan {
  if (level === null || mode === "off") return { kind: "off" };
  const a = AURA[level];
  const gain = (v: number) => round3(demo ? Math.min(DEMO_CAP, v * DEMO_GAIN) : v);
  const lo = gain(a.lo);
  const hi = gain(a.hi);
  if (mode === "static") return { kind: "static", opacity: round3((lo + hi) / 2) };
  return { kind: "loop", period: a.period, frames: a.beat ? beatFrames(lo, hi) : sineFrames(lo, hi) };
}

/**
 * The crit halo behind a dial: at most 0.35, on the crit beat, for a fresh crit
 * feed only. `level` is the level the dial draws now (it follows the tween, and
 * is null through the self-test); it defaults to the feed's.
 */
export const HALO_PEAK = 0.35;
export function haloPlan(feed: DeviceFeed, mode: Ambient, level: AlertLevel | null = feed.lv): LightPlan {
  if (mode === "off" || feedState(feed) !== null || level !== "crit") return { kind: "off" };
  if (mode === "static") return { kind: "static", opacity: HALO_PEAK / 2 };
  return { kind: "loop", period: CRIT_BEAT_MS, frames: beatFrames(0, HALO_PEAK) };
}

/**
 * The halo's shape (§4 "a radial crit glow behind the dial"): clear over the
 * digit field, brightest at the ring's outer edge, fading out past the ticks.
 * Radii in px from the dial centre; the element is a `2 × outer` square.
 */
export const HALO_BLOOM = 16;
export function haloRings(r: number, ir: number, tickOut: number): { clear: number; peak: number; outer: number } {
  return { clear: Math.round(ir * 0.85), peak: r, outer: r + tickOut + HALO_BLOOM };
}

/** What the header hairline does: drain over the poll interval, hold full, or hold at 0. */
export type HairlineKind = "drain" | "full" | "empty";
/** The centre note that replaces the tiles, if any. */
export type CentreNote = "locked" | "lost" | "lost-expired" | "syncing" | "no-feeds" | null;

export type ChromeInput = {
  link: LinkState;
  /** A payload is in hand (the page clears it on `locked`). */
  hasPayload: boolean;
  /** The roster, at most eight. */
  feeds: readonly DeviceFeed[];
  /** The server's alert count (`payload.a`). */
  alerts: number;
  /** Quiet hours (`payload.dim`). */
  quiet: boolean;
  demo: boolean;
  reduced: boolean;
  /** Link lost with a cached payload for `OFFLINE_FALLBACK_MS`. */
  lostExpired: boolean;
  /**
   * The roster as the tiles last committed it (§4): the aura switches level when
   * the tweens land, not when the poll does. Defaults to `feeds`.
   */
  auraFeeds?: readonly DeviceFeed[];
};

export type ChromeState = {
  /** Link lost with a cached payload: every mark muted, `CACHED`. */
  offline: boolean;
  /** The quiet layer is drawn. */
  quiet: boolean;
  worst: AlertLevel | null;
  /** The aura's level: the worst over the committed roster. */
  auraLevel: AlertLevel | null;
  ambient: Ambient;
  aura: LightPlan;
  hairline: HairlineKind;
  centre: CentreNote;
  footerLeft: string;
  footerRight: { text: string; tone: Tone };
};

/**
 * Every edge-state decision for the page in one place (§2, precedence quiet >
 * offline > reduced motion), so the component only draws it.
 *   - Data (tiles, lights, the footer's readings) shows only while the link is
 *     up, or lost with a cached payload. `LOCKED` and a cold `LINK LOST` show none.
 *   - The hairline is held at 0 whenever no fresh poll can arrive (lost, locked)
 *     or none has yet; quiet hours and reduced motion hold it full; else it drains.
 */
export function chromeState(i: ChromeInput): ChromeState {
  const shows = i.hasPayload && (i.link === "live" || i.link === "error");
  const offline = shows && i.link === "error";
  const feeds = shows ? i.feeds : [];
  const quiet = shows && i.quiet;
  const worst = worstLevel(feeds);
  const auraLevel = shows ? worstLevel(i.auraFeeds ?? feeds) : null;
  const ambient = ambientMode({ quiet, offline, noFresh: worst === null, reduced: i.reduced });
  const hairline: HairlineKind =
    !shows || offline ? "empty" : quiet || i.reduced ? "full" : i.link === "live" ? "drain" : "empty";
  const centre: CentreNote =
    i.link === "locked"
      ? "locked"
      : !shows
        ? i.link === "error"
          ? "lost"
          : "syncing"
        : offline && i.lostExpired
          ? "lost-expired"
          : feeds.length === 0
            ? "no-feeds"
            : null;
  return {
    offline,
    quiet,
    worst,
    auraLevel,
    ambient,
    aura: auraPlan(auraLevel, ambient, shows && i.demo),
    hairline,
    centre,
    footerLeft: shows ? footerLeft(i.demo, feeds.length) : "",
    footerRight: shows ? footerRight(offline, feeds, i.alerts) : { text: "", tone: "dim" },
  };
}

/** Where a looped animation should be, in ms, so every screen shares the wall-clock phase. */
export function phaseAt(nowMs: number, period: number): number {
  return ((nowMs % period) + period) % period;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
