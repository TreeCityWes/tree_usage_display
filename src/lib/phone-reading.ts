/**
 * The last good reading, kept on the phone so a reload while the server is away
 * still has something to show. Only ever drawn as an old reading (muted, with
 * its age), and never for longer than it could be of use.
 */

import { advanceClock } from "@/lib/clock";
import type { DeviceFeed, DevicePayload } from "@/lib/types";

export const READING_KEY = "usage-monitor-last-reading";
/** Writing on every poll would wear an old phone's storage for nothing. */
export const READING_SAVE_MS = 60_000;
/** Past this the numbers describe another day's usage. */
export const READING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type SavedReading = { at: number; payload: DevicePayload };

/** The text to store, or null for a payload that is not a reading (sample numbers, an empty roster). */
export function packReading(payload: DevicePayload, at: number): string | null {
  if (payload.demo === 1 || payload.f.length === 0) return null;
  return JSON.stringify({ at, payload });
}

function isFeed(raw: unknown): raw is DeviceFeed {
  const feed = raw as DeviceFeed | null;
  return (
    typeof feed?.id === "string" &&
    typeof feed.n === "string" &&
    (feed.lv === "ok" || feed.lv === "warn" || feed.lv === "crit") &&
    Array.isArray(feed.w) &&
    feed.w.every((w) => typeof w?.k === "string" && typeof w.p === "number")
  );
}

/**
 * A stored reading ready to draw at `now`, or null. The clock is moved on by the
 * time that has passed, so the header still tells the right time; the clock of
 * the reading itself comes back as `readAt`.
 */
export function unpackReading(raw: string | null, now: number): (SavedReading & { readAt: string }) | null {
  if (!raw) return null;
  try {
    const { at, payload } = JSON.parse(raw) as Partial<SavedReading>;
    if (typeof at !== "number" || !payload || !Array.isArray(payload.f) || !payload.f.every(isFeed) || payload.f.length === 0) return null;
    const age = now - at;
    if (age < 0 || age > READING_MAX_AGE_MS || typeof payload.t !== "string") return null;
    const next: DevicePayload = { ...payload, t: advanceClock(payload.t, age), a: 0, dim: 0, demo: 0 };
    delete next.e;
    delete next.do;
    return { at, payload: next, readAt: payload.t };
  } catch {
    return null;
  }
}

/** `under a minute`, `25 min`, `3 h 10 min`: how old a reading is. */
export function ageWords(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "under a minute";
  if (min < 60) return `${min} min`;
  return min % 60 === 0 ? `${min / 60} h` : `${Math.floor(min / 60)} h ${min % 60} min`;
}
