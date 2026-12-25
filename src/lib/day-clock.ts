import type { Look, Programme } from "@/lib/types";

/**
 * Times of day as minutes since midnight on the server's clock, for the
 * settings that run by it: quiet hours and the look schedule. The browser may
 * sit in another time zone, so everything here takes the server's offset.
 */

export const DAY_MIN = 1440;
const wrap = (min: number) => ((Math.round(min) % DAY_MIN) + DAY_MIN) % DAY_MIN;

/** Minutes since local midnight where clocks run `offsetMin` ahead of UTC. */
export function minutesOfDay(at: number, offsetMin: number): number {
  return wrap(Math.floor(at / 60_000) + offsetMin);
}

/** "HH:MM", the form every setting stores. */
export function toHhMm(min: number): string {
  const m = wrap(min);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** "HH:MM" as minutes, or null when it is not a time. */
export function fromHhMm(text: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** For people: "23:00", or "11 PM" and "7:30 AM" on a 12-hour clock. */
export function timeLabel(min: number, h12 = false): string {
  if (!h12) return toHhMm(min);
  const m = wrap(min);
  const minutes = m % 60 ? `:${String(m % 60).padStart(2, "0")}` : "";
  return `${Math.floor(m / 60) % 12 || 12}${minutes} ${m < 720 ? "AM" : "PM"}`;
}

/** Minutes from one time of day forward to another; 0 when they are the same. */
export const forward = (from: number, to: number) => wrap(to - from);

/** "8 hours", "45 minutes", "7 h 30 min". */
export function spanWords(min: number): string {
  const total = Math.max(0, Math.round(min));
  const [h, m] = [Math.floor(total / 60), total % 60];
  if (h === 0) return m === 1 ? "1 minute" : `${m} minutes`;
  if (m === 0) return h === 1 ? "1 hour" : `${h} hours`;
  return `${h} h ${m} min`;
}

/** Whether `min` lies in the span that starts at `start` and ends before `end`, across midnight if need be. */
export const within = (min: number, start: number, end: number) => start !== end && forward(start, min) < forward(start, end);

export type Position = {
  /** Index into the slots (by start time) or items of the entry showing now. */
  index: number;
  /** The entry after it; null when there is only one. */
  next: number | null;
  /** Minutes until the next one starts; 0 when there is none. */
  minutes: number;
};

/** Which entry of a programme shows at `at`, by the server's clock. Null when the programme is off. */
export function programmePosition(programme: Programme, at: number, offsetMin: number): Position | null {
  if (programme.mode === "schedule") {
    const now = minutesOfDay(at, offsetMin);
    const starts = programme.slots.map((slot) => fromHhMm(slot.start) ?? 0);
    if (starts.length === 0) return null;
    // The one that started most recently, counting back past midnight.
    const index = starts.reduce((best, start, i) => (forward(start, now) < forward(starts[best], now) ? i : best), 0);
    if (starts.length === 1) return { index, next: null, minutes: 0 };
    const others = starts.map((start, i) => ({ i, wait: forward(now, start) || DAY_MIN })).filter(({ i }) => i !== index);
    const next = others.reduce((a, b) => (b.wait < a.wait ? b : a));
    return { index, next: next.i, minutes: next.wait };
  }
  if (programme.mode === "rotate") {
    const count = programme.items.length;
    if (count === 0) return null;
    // The same count as activeLook (programme.ts), so the turn changes at local midnight.
    const local = Math.floor(at / 60_000) + offsetMin;
    const index = Math.floor(local / programme.everyMin) % count;
    if (count === 1) return { index, next: null, minutes: 0 };
    return { index, next: (index + 1) % count, minutes: programme.everyMin - (local % programme.everyMin) };
  }
  return null;
}

/** What GET /api/config/server answers: things only the server knows about itself. */
export type ServerInfo = {
  /** Epoch ms. */
  now: number;
  /** Minutes its clock is ahead of UTC right now. */
  offsetMin: number;
  /** IANA name, such as "America/New_York". */
  zone: string;
  /** What the screens show at this moment. */
  look: Look;
  /** This computer's IPv4 addresses, the most likely home network first. */
  addresses: { address: string; kind: "lan" | "tailnet" }[];
  /** The port it listens on, when known. */
  port: number | null;
  /** True when displays must send DEVICE_TOKEN. The token itself is never sent. */
  needsToken: boolean;
  diagnostics?: {
    build: string;
    uptime: number;
    background: boolean;
    collectedAt: number | null;
    savedAt: number | null;
    saveFailed: boolean;
    historyFailed: boolean;
    lastPoint: number | null;
    retries: number;
  };
};

