import { windowStart } from "@/lib/insights";
import type { HistoryWindow } from "@/lib/types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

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
export function cycleFacts(window: HistoryWindow, maxGap = Infinity): CycleFacts | null {
  const peaks: number[] = [];
  const left: number[] = [];
  for (const { start, end, points } of segments(window)) {
    if (start === null || end === null) continue;
    if (points[0][0] - start > maxGap || end - points.at(-1)![0] > maxGap ||
        points.some(([at], i) => i > 0 && at - points[i - 1][0] > maxGap)) continue;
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
