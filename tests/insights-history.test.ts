import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cycleFacts,
  highest,
  historyCsv,
  historyLine,
  readingNear,
  segments,
  spending,
  typicalWeek,
  weekPattern,
  weekSlot,
} from "@/components/insights/usage-stats";
import { nextPoint, readHistory, thinHistory, type HistoryPoint } from "@/lib/history";
import { createDefaultStore } from "@/lib/seed";
import type { HistoryWindow, WindowKey, WindowSnapshot } from "@/lib/types";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const saved = { TZ: process.env.TZ, STORE_DIR: process.env.STORE_DIR };
beforeAll(() => {
  process.env.TZ = "America/New_York";
});
afterAll(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** "Sun, 01" from the time zone database rather than Date's getters, cached because it is slow. */
const names = new Map<number, string>();
let format: Intl.DateTimeFormat | undefined;
function zoned(t: number): string {
  const hour = Math.floor(t / HOUR);
  const known = names.get(hour);
  if (known) return known;
  format ??= new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "2-digit", hourCycle: "h23", timeZone: "America/New_York" });
  names.set(hour, format.format(t));
  return names.get(hour)!;
}

/** A made-up habit, percent of the weekly limit per minute, by local weekday and hour. */
function habit(t: number): number {
  const d = new Date(t);
  const weekend = d.getDay() === 0 || d.getDay() === 6;
  if (d.getHours() >= 9 && d.getHours() < 17) return weekend ? 0.005 : 0.02;
  if (d.getHours() === 1) return 0.01; // Falls in the hour that clocks repeat or skip.
  return 0;
}

/**
 * Plays the habit minute by minute, resets on schedule, and records it with the
 * server's own recorder every three minutes. Also keeps the exact truth, which
 * never goes through the code under test.
 */
function play(from: number, to: number, key: WindowKey, code: string, length: number, firstReset: number, scale: number, outage?: [number, number]) {
  const points: HistoryPoint[] = [];
  const bySlot = new Map<string, number>();
  const cycles: { start: number; end: number; peak: number }[] = [];
  let used = 0;
  let reset = firstReset;
  for (let t = from; t < to; t += MIN) {
    if (t >= reset) {
      cycles.push({ start: reset - length, end: reset, peak: used });
      used = 0;
      reset += length;
    }
    const spent = Math.min(habit(t) * scale, 100 - used);
    used += spent;
    const slot = zoned(t);
    bySlot.set(slot, (bySlot.get(slot) ?? 0) + spent);
    const at = t + MIN;
    if ((at - from) % (3 * MIN) !== 0 || at >= reset || (outage && at > outage[0] && at < outage[1])) continue;
    const window: WindowSnapshot = {
      key, code, pct: used, used, limit: 100, remaining: 100 - used, resetAt: reset, metered: true,
      level: Math.round(used) >= 90 ? "crit" : Math.round(used) >= 70 ? "warn" : "ok",
    };
    const point = nextPoint(points.at(-1), "claude", window, at);
    if (point) points.push(point);
  }
  return { points, bySlot, cycles };
}

const asWindow = (points: HistoryPoint[]): HistoryWindow => ({
  key: points[0].w,
  code: points[0].c,
  points: points.map((p) => [p.t, p.p]),
  resets: points.flatMap((p) => (p.x !== undefined ? [p.x] : [])),
});
const slotName = (slot: number) => `${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][Math.floor(slot / 24)]}, ${String(slot % 24).padStart(2, "0")}`;

// Thirty days across the night clocks go back (November 1, 2026, 2 AM).
const FROM = Date.parse("2026-10-12T04:00:00Z");
const TO = FROM + 30 * DAY;

describe("against a simulated month with known truth", () => {
  const weekly = () => play(FROM, TO, "week", "W", 7 * DAY, FROM + 2 * DAY, 1);
  const session = () => play(FROM, TO, "hour", "5H", 5 * HOUR, FROM + 3 * HOUR, 20);

  it("finds every cycle, its peak and what was left", () => {
    for (const { points, cycles } of [weekly(), session()]) {
      const facts = cycleFacts(asWindow(points))!;
      // The first one began before the recording did.
      const whole = cycles.slice(1);
      expect(facts.cycles).toBe(whole.length);
      const peak = whole.reduce((a, c) => a + c.peak, 0) / whole.length;
      // A reading at most ten minutes before the reset, rounded to a tenth.
      expect(Math.abs(facts.averagePeak - peak)).toBeLessThan(1);
      expect(Math.abs(facts.unused - (100 - peak))).toBeLessThan(1);
      expect(facts.hitLimit).toBe(whole.filter((c) => c.peak >= 99.5).length);
    }
    expect(cycleFacts(asWindow(session().points))!.hitLimit).toBeGreaterThan(5);
  });

  it("keeps the facts once the server has thinned old readings to one an hour", () => {
    for (const { points } of [weekly(), session()]) {
      const before = cycleFacts(asWindow(points))!;
      const after = cycleFacts(asWindow(thinHistory(points, TO)))!;
      expect(thinHistory(points, TO).length).toBeLessThan(points.length / 2);
      expect(after).toMatchObject({ cycles: before.cycles, hitLimit: before.hitLimit });
      expect(after.averagePeak).toBeCloseTo(before.averagePeak, 1);
    }
  });

  it("puts usage in the hours it was spent, through the clock change", () => {
    const { points, bySlot } = weekly();
    const { used, watched } = weekPattern(asWindow(points));
    const spent = [...bySlot.values()].reduce((a, b) => a + b, 0);
    expect(Math.abs(used.reduce((a, b) => a + b, 0) - spent)).toBeLessThan(1);
    expect(watched.reduce((a, b) => a + b, 0)).toBeCloseTo((points.at(-1)!.t - points[0].t) / HOUR, 5);
    used.forEach((amount, slot) => {
      expect(Math.abs(amount - (bySlot.get(slotName(slot)) ?? 0)), slotName(slot)).toBeLessThan(1);
    });
    // Sunday 1 AM came round five times in those four Sundays.
    const plain = weekSlot(Date.parse("2026-11-01T08:30:00Z"));
    expect(plain).toBe(6 * 24 + 3);
    expect(watched[6 * 24 + 1]).toBeCloseTo(watched[plain] + 1, 1);
  });

  it("turns that into a typical week that adds up", () => {
    const week = typicalWeek([weekPattern(asWindow(weekly().points))])!;
    expect(week.seen).toBe(168);
    expect(week.share.reduce<number>((a, b) => a + (b ?? 0), 0)).toBeCloseTo(100, 6);
    // 8 weekday hours x 5 at 0.02, 8 weekend hours x 2 at 0.005, one hour x 7 at 0.01.
    const total = 8 * 5 * 0.02 + 8 * 2 * 0.005 + 7 * 0.01;
    expect(week.share[24 + 12]!).toBeCloseTo((0.02 / total) * 100, 1);
    expect(week.share[5 * 24 + 12]!).toBeCloseTo((0.005 / total) * 100, 1);
    expect(week.share[6 * 24 + 1]!).toBeCloseTo((0.01 / total) * 100, 1);
    expect(week.share[24 + 20]!).toBe(0);
  });

  it("works through the day that skips an hour", () => {
    const from = Date.parse("2027-03-08T05:00:00Z");
    const { points, bySlot } = play(from, from + 12 * DAY, "week", "W", 7 * DAY, from + 6 * DAY, 1);
    const { used, watched } = weekPattern(asWindow(points));
    used.forEach((amount, slot) => expect(Math.abs(amount - (bySlot.get(slotName(slot)) ?? 0)), slotName(slot)).toBeLessThan(0.5));
    // Sunday 2 AM never happened.
    expect(watched[6 * 24 + 2]).toBe(0);
    expect(typicalWeek([weekPattern(asWindow(points))])!.share[6 * 24 + 2]).toBeNull();
  });

  it("concludes nothing from hours the server was off", () => {
    // Off for the whole evening of one weekly reset.
    const reset = FROM + 9 * DAY;
    const off = play(FROM, TO, "week", "W", 7 * DAY, FROM + 2 * DAY, 1, [reset - 10 * HOUR, reset + 10 * HOUR]);
    const facts = cycleFacts(asWindow(off.points))!;
    expect(facts.cycles).toBe(off.cycles.length - 2);
    expect(spending(asWindow(off.points)).every((s) => s.to - s.from <= 3 * HOUR)).toBe(true);
    expect(historyLine(asWindow(off.points)).path.filter((p) => p.v === null)).toHaveLength(1);
  });
});

describe("edges", () => {
  const w = (points: [number, number][], resets: number[] = []): HistoryWindow => ({ key: "hour", code: "5H", points, resets });

  it("splits at a reset that shares its time with a reading", () => {
    const T = FROM;
    // Recorded with the first reading of the new cycle.
    expect(segments(w([[T, 50], [T + HOUR, 60], [T + 2 * HOUR, 1]], [T + 2 * HOUR])).map((s) => s.points.length)).toEqual([2, 1]);
    // Recorded at the last reading of the old one.
    expect(segments(w([[T, 50], [T + HOUR, 60], [T + 2 * HOUR, 1]], [T + HOUR])).map((s) => s.points.length)).toEqual([2, 1]);
  });

  it("counts rises only, and from zero after a reset", () => {
    const T = FROM;
    const list = spending(w([[T, 50], [T + HOUR, 45], [T + 2 * HOUR, 60], [T + 3 * HOUR, 8]], [T + 2.5 * HOUR]));
    expect(list.map((s) => s.amount)).toEqual([0, 15, 0, 8]);
    expect(list.at(-1)).toMatchObject({ from: T + 2.5 * HOUR, to: T + 3 * HOUR });
  });

  it("gives no facts without a complete cycle", () => {
    expect(cycleFacts(w([]))).toBeNull();
    expect(cycleFacts(w([[FROM, 10], [FROM + HOUR, 20]]))).toBeNull();
    expect(cycleFacts(w([[FROM, 10], [FROM + HOUR, 1]], [FROM + HOUR]))).toBeNull();
    expect(typicalWeek([])).toBeNull();
    expect(typicalWeek([weekPattern(w([[FROM, 0], [FROM + HOUR, 0]]))])).toBeNull();
  });

  it("weighs feeds alike and counts what each could not see", () => {
    const used = (slot: number, amount: number) => {
      const p = { used: Array(168).fill(0), watched: Array(168).fill(1) };
      p.used[slot] = amount;
      return p;
    };
    const week = typicalWeek([used(3, 1), used(7, 80)])!;
    expect([week.share[3], week.share[7], week.share[0]]).toEqual([50, 50, 0]);
  });

  it("draws a cycle as flat to the reset, then from zero", () => {
    const T = FROM;
    expect(historyLine(w([[T, 50], [T + HOUR, 5]], [T + 30 * MIN])).path).toEqual([
      { t: T, v: 50 }, { t: T + 30 * MIN, v: 50 }, { t: T + 30 * MIN, v: 0 }, { t: T + HOUR, v: 5 },
    ]);
  });

  it("switches to daily highs when cycles would blur, keeping the real peaks", () => {
    const { points } = play(FROM, TO, "hour", "5H", 5 * HOUR, FROM + 3 * HOUR, 14);
    const line = historyLine(asWindow(points));
    expect(line.mode).toBe("daily");
    const byDay = new Map<string, number>();
    for (const p of points) {
      const day = new Date(p.t).toLocaleDateString("en-US");
      byDay.set(day, Math.max(byDay.get(day) ?? 0, p.p));
    }
    expect(line.readings.map(([, v]) => v)).toEqual([...byDay.values()]);
    expect(highest([[FROM, 1], [FROM + 10 * MIN, 3], [FROM + HOUR, 2]], "hour").map((p) => p[1])).toEqual([3, 2]);
  });

  it("finds the nearest reading, within reach", () => {
    const list: [number, number][] = [[10, 1], [20, 2], [40, 3]];
    expect(readingNear(list, 26, 100)).toEqual([20, 2]);
    expect(readingNear(list, 31, 100)).toEqual([40, 3]);
    expect(readingNear(list, 0, 100)).toEqual([10, 1]);
    expect(readingNear(list, 90, 20)).toBeNull();
    expect(readingNear([], 90, 20)).toBeNull();
  });

  it("writes CSV a spreadsheet cannot run", () => {
    const feed = { id: "x", label: '=cmd("a",1)', short: "X", color: "#fff", unit: "%", group: "sub" as const, windows: [w([[FROM, 12.5]], [FROM + 1])] };
    const { text, rows } = historyCsv({ from: 0, to: 0, feeds: [feed, { ...feed, id: "y" }] }, ["x"]);
    expect(rows).toBe(2);
    expect(text).toBe('time_utc,feed_id,feed,limit,event,percent_used\r\n2026-10-12T04:00:00.000Z,x,"\'=cmd(""a"",1)",5H,reading,12.5\r\n2026-10-12T04:00:00.001Z,x,"\'=cmd(""a"",1)",5H,reset,\r\n');
  });
});

describe("full detail from the server", () => {
  it("returns every point when asked", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "insights-"));
    process.env.STORE_DIR = dir;
    try {
      const lines = Array.from({ length: 900 }, (_, i) => JSON.stringify({ t: FROM + i * 10 * MIN, f: "claude", w: "week", c: "W", p: i % 100 }));
      await writeFile(path.join(dir, "history.jsonl"), `${lines.join("\n")}\n`);
      const store = createDefaultStore(FROM);
      const now = FROM + 900 * 10 * MIN;
      expect((await readHistory(store, now, 30, "claude")).feeds[0].windows[0].points.length).toBeLessThanOrEqual(500);
      expect((await readHistory(store, now, 30, "claude", Infinity)).feeds[0].windows[0].points).toHaveLength(900);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
