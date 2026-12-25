/** Geometry for the SVG charts in components/ui. Pure, so it is tested without a DOM. */

/** One reading: `t` is epoch ms, `v` null marks a gap (the line breaks there). */
export type ChartPoint = { t: number; v: number | null };
export type XY = { x: number; y: number };

/** Runs of consecutive readings, split at gaps. */
export function chartRuns(points: readonly ChartPoint[], x: (t: number) => number, y: (v: number) => number): XY[][] {
  const runs: XY[][] = [];
  let run: XY[] = [];
  for (const p of points) {
    if (p.v === null || !Number.isFinite(p.v)) {
      if (run.length) runs.push(run);
      run = [];
    } else run.push({ x: x(p.t), y: y(p.v) });
  }
  if (run.length) runs.push(run);
  return runs;
}

const n = (v: number) => (Math.round(v * 100) / 100).toString();

export function linePath(run: readonly XY[]): string {
  if (run.length === 0) return "";
  // A lone reading still shows: a zero-length segment draws as a dot with round caps.
  if (run.length === 1) return `M${n(run[0].x)} ${n(run[0].y)}h0.01`;
  return run.map((p, i) => `${i ? "L" : "M"}${n(p.x)} ${n(p.y)}`).join("");
}

export function areaPath(run: readonly XY[], baseline: number): string {
  if (run.length < 2) return "";
  return `${linePath(run)}L${n(run[run.length - 1].x)} ${n(baseline)}L${n(run[0].x)} ${n(baseline)}Z`;
}

/** Round axis values from 0 up to at least `max`, about `count` steps apart. */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0) || !Number.isFinite(max)) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.999) ?? 10 * mag;
  const ticks: number[] = [];
  for (let i = 0; i <= Math.ceil(max / step - 1e-9); i += 1) ticks.push(Number((i * step).toPrecision(12)));
  return ticks;
}

/** Index of the reading nearest in time to `t`, skipping gaps; -1 when there is none. */
export function nearestPoint(points: readonly ChartPoint[], t: number): number {
  let best = -1;
  points.forEach((p, i) => {
    if (p.v === null) return;
    if (best < 0 || Math.abs(p.t - t) < Math.abs(points[best].t - t)) best = i;
  });
  return best;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const TIME_STEPS = [MIN, 5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY, 30 * DAY];

/** Round local times between `t0` and `t1`, at most `count` of them. */
export function timeTicks(t0: number, t1: number, count: number): number[] {
  const span = t1 - t0;
  if (!(span > 0) || count < 1) return [];
  const step = TIME_STEPS.find((s) => span / s <= count) ?? Math.ceil(span / count / DAY) * DAY;
  const at = new Date(t0);
  at.setHours(0, 0, 0, 0);
  const ticks: number[] = [];
  // Whole days step by date, so a clock change does not shift them off midnight.
  while (at.getTime() <= t1) {
    if (at.getTime() >= t0) ticks.push(at.getTime());
    if (step >= DAY) at.setDate(at.getDate() + step / DAY);
    else at.setTime(at.getTime() + step);
  }
  return ticks.slice(0, count + 1);
}
