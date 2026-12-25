import { windowStart } from "@/lib/insights";
import type { HistoryPayload, HistoryWindow } from "@/lib/types";
import type { ChartPoint } from "@/lib/ui-chart";

/**
 * What recorded history says about habits. Pure. Works on every recorded point
 * (`/api/history?detail=full`): a thinned series has lost whole cycles. Weekdays
 * and hours are those of the reader's own clock.
 */

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/**
 * Longer than this between two readings and what happened between them is not
 * known. Points older than a week are one per hour, so up to two hours is normal.
 */
export const GAP_MS = 3 * HOUR;

/** The readings between two resets. `start` or `end` is null where the range cuts the cycle off. */
export type Segment = { start: number | null; end: number | null; points: [number, number][] };

/** Splits a window's readings at its resets. */
export function segments({ points, resets }: Pick<HistoryWindow, "points" | "resets">): Segment[] {
  const out: Segment[] = [{ start: null, end: null, points: [] }];
  let next = 0;
  points.forEach((point, i) => {
    while (next < resets.length) {
      const at = resets[next];
      const before = points[i - 1];
      // A reset is stored between two readings and may share its time with either; the drop tells which.
      if (point[0] < at || (point[0] === at && before !== undefined && point[1] >= before[1])) break;
      out[out.length - 1].end = at;
      out.push({ start: at, end: null, points: [] });
      next += 1;
    }
    out[out.length - 1].points.push(point);
  });
  return out.filter((s) => s.points.length > 0);
}

export type CycleFacts = {
  /** Cycles seen through to their reset. */
  cycles: number;
  /** Mean of each cycle's highest reading, percent. */
  averagePeak: number;
  /** Cycles that reached 100%. */
  hitLimit: number;
  /** Mean share left at the reset, percent. */
  unused: number;
};

/** Facts from complete cycles only, or null when none ended in range. A cycle whose last readings are missing is not counted. */
export function cycleFacts(window: HistoryWindow): CycleFacts | null {
  const peaks: number[] = [];
  const left: number[] = [];
  for (const { start, end, points } of segments(window)) {
    if (start === null || end === null) continue;
    const from = windowStart(window.key, window.code, end);
    const length = from === null ? DAY : end - from;
    const [lastAt, last] = points[points.length - 1];
    if (end - lastAt > Math.min(length / 2, Math.max(1.5 * HOUR, length * 0.03))) continue;
    peaks.push(Math.max(...points.map((p) => p[1])));
    left.push(Math.max(0, 100 - last));
  }
  if (peaks.length === 0) return null;
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  return {
    cycles: peaks.length,
    averagePeak: mean(peaks),
    // Whole percents, like every other place that says "used up".
    hitLimit: peaks.filter((p) => Math.round(p) >= 100).length,
    unused: mean(left),
  };
}

export type Spend = { from: number; to: number; amount: number };

/** What was used between neighbouring readings, in percent of the limit: rises only, and from zero after a reset. */
export function spending(window: Pick<HistoryWindow, "points" | "resets">): Spend[] {
  const out: Spend[] = [];
  let before: [number, number] | null = null;
  for (const { start, points } of segments(window)) {
    points.forEach((point, i) => {
      const [t, pct] = point;
      if (before && t - before[0] <= GAP_MS) {
        if (i === 0 && start !== null) {
          // Whatever was used after the last reading and before the reset was never seen.
          if (start > before[0]) out.push({ from: before[0], to: start, amount: 0 });
          out.push({ from: start, to: t, amount: pct });
        } else out.push({ from: before[0], to: t, amount: Math.max(0, pct - before[1]) });
      }
      before = point;
    });
  }
  return out;
}

/** Hour-of-week slot in local time: 0 is Monday, midnight to 1 AM. */
export function weekSlot(t: number): number {
  const d = new Date(t);
  return ((d.getDay() + 6) % 7) * 24 + d.getHours();
}

export type WeekPattern = {
  /** Per slot: percent of the limit used and hours watched. */
  used: number[];
  watched: number[];
};

/** Sorts spending into the 168 hours of the week, split by time where it spans an hour's end. */
export function weekPattern(window: Pick<HistoryWindow, "points" | "resets">): WeekPattern {
  const used: number[] = Array(168).fill(0);
  const watched: number[] = Array(168).fill(0);
  for (const { from, to, amount } of spending(window)) {
    if (to <= from) {
      used[weekSlot(to)] += amount;
      continue;
    }
    for (let t = from; t < to; ) {
      const d = new Date(t);
      // Counted in elapsed time, so the hour that repeats when clocks go back is watched twice.
      const next = Math.min(to, t + HOUR - ((d.getMinutes() * 60 + d.getSeconds()) * 1000 + d.getMilliseconds()));
      used[weekSlot(t)] += (amount * (next - t)) / (to - from);
      watched[weekSlot(t)] += (next - t) / HOUR;
      t = next;
    }
  }
  return { used, watched };
}

export type TypicalWeek = {
  /** Share of a typical week's usage in each slot, percent; null where nothing was recorded. Known slots add up to 100. */
  share: (number | null)[];
  /** Hours of the week seen at least once. */
  seen: number;
};

/**
 * One week from several feeds. Each slot is a rate per hour watched, so a
 * weekday that came up twice does not count double, and every feed weighs the
 * same whatever its limit. Null when nothing was used.
 */
export function typicalWeek(patterns: WeekPattern[]): TypicalWeek | null {
  const sums: number[] = Array(168).fill(0);
  const known: boolean[] = Array(168).fill(false);
  let feeds = 0;
  for (const { used, watched } of patterns) {
    const rate = used.map((amount, i) => (watched[i] >= 0.25 ? amount / watched[i] : null));
    rate.forEach((r, i) => {
      if (r !== null) known[i] = true;
    });
    const total = rate.reduce<number>((a, r) => a + (r ?? 0), 0);
    if (total <= 0) continue;
    feeds += 1;
    rate.forEach((r, i) => {
      sums[i] += (r ?? 0) / total;
    });
  }
  if (feeds === 0) return null;
  return { share: sums.map((s, i) => (known[i] ? (s / feeds) * 100 : null)), seen: known.filter(Boolean).length };
}

/** The highest reading of each local day or hour, at the time it was read. */
export function highest(points: [number, number][], per: "day" | "hour"): [number, number][] {
  const best = new Map<string, [number, number]>();
  for (const point of points) {
    const d = new Date(point[0]);
    const slot = per === "day" ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` : String(Math.floor(point[0] / HOUR));
    const so = best.get(slot);
    if (!so || point[1] > so[1]) best.set(slot, point);
  }
  return [...best.values()];
}

/** More cycles than this in view and a line of them is a solid block. */
const MAX_CYCLES = 40;

export type HistoryLine = {
  /** "daily": each point is a day's highest reading, because the limit resets too often to draw. */
  mode: "readings" | "daily";
  /** What to draw: flat to each reset, then from zero; null where readings are missing. */
  path: ChartPoint[];
  /** What to read values from. */
  readings: [number, number][];
  resets: number[];
};

export function historyLine(window: Pick<HistoryWindow, "points" | "resets">): HistoryLine {
  if (window.resets.length > MAX_CYCLES) {
    const readings = highest(window.points, "day");
    const path: ChartPoint[] = [];
    readings.forEach(([t, v], i) => {
      if (i > 0 && t - readings[i - 1][0] > 2 * DAY) path.push({ t: readings[i - 1][0] + 1, v: null });
      path.push({ t, v });
    });
    return { mode: "daily", path, readings, resets: [] };
  }
  const path: ChartPoint[] = [];
  let before: [number, number] | null = null;
  for (const { start, points } of segments(window)) {
    points.forEach(([t, v], i) => {
      if (before && t - before[0] > GAP_MS) path.push({ t: before[0] + 1, v: null });
      else if (before && i === 0 && start !== null) path.push({ t: start, v: before[1] }, { t: start, v: 0 });
      path.push({ t, v });
      before = [t, v];
    });
  }
  return { mode: "readings", path, readings: window.points, resets: window.resets };
}

/** The reading nearest to `t`, or null when none is within `reach`. Readings are in time order. */
export function readingNear(readings: [number, number][], t: number, reach: number): [number, number] | null {
  let low = 0;
  let high = readings.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (readings[mid][0] < t) low = mid + 1;
    else high = mid;
  }
  const near = [readings[low - 1], readings[low]].filter(Boolean).sort((a, b) => Math.abs(a[0] - t) - Math.abs(b[0] - t))[0];
  return near && Math.abs(near[0] - t) <= reach ? near : null;
}

/** Quoted where needed, and never a formula when a spreadsheet opens it. */
function csvCell(value: string | number): string {
  if (typeof value === "number") return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Every reading and reset, oldest first. Times are UTC. */
export function historyCsv(history: HistoryPayload, feedIds?: readonly string[]): { text: string; rows: number } {
  const rows = history.feeds
    .filter((feed) => !feedIds || feedIds.includes(feed.id))
    .flatMap((feed) =>
      feed.windows.flatMap((w) => [
        ...w.points.map(([t, pct]) => ({ t, cells: [feed.id, feed.label, w.code, "reading", pct] })),
        ...w.resets.map((t) => ({ t, cells: [feed.id, feed.label, w.code, "reset", ""] })),
      ]),
    )
    .sort((a, b) => a.t - b.t);
  const lines = rows.map(({ t, cells }) => [new Date(t).toISOString(), ...cells].map(csvCell).join(","));
  return { text: `${["time_utc,feed_id,feed,limit,event,percent_used", ...lines].join("\r\n")}\r\n`, rows: rows.length };
}
