import { appendFile, mkdir, open, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildSnapshots, windowMs } from "@/lib/quotas";
import { dataDir } from "@/lib/store";
import {
  WINDOW_KEYS,
  type AlertLevel,
  type FeedSnapshot,
  type HistoryFeed,
  type HistoryPayload,
  type Store,
  type WindowKey,
  type WindowSnapshot,
} from "@/lib/types";

/**
 * Usage history: one JSON line per reading in STORE_DIR/history.jsonl. Server only.
 *
 * Appends are serialized and written whole, so the worst a crash leaves is a torn
 * last line, which loading skips. Compaction drops lines past the retention,
 * thins the older ones and replaces the file in one rename. A copy is kept in
 * memory, because /api/snapshot reads it on every poll.
 *
 * History is keyed by feed id. A deleted feed's lines are no longer served and
 * age out; a new feed with the same id picks them up again.
 */

/** One line. `r`, `l`, `x` and `i` are left out when they say nothing. */
export type HistoryPoint = {
  /** Epoch ms. */
  t: number;
  /** Feed id. */
  f: string;
  /** Window slot. */
  w: WindowKey;
  /** Window label ("5H", "W"): a slot whose label changes is a different meter. */
  c: string;
  /** Percent of the limit, one decimal. */
  p: number;
  /** When the window will reset, epoch ms. Absent on an idle window. */
  r?: number;
  /** Level, unless ok. */
  l?: "warn" | "crit";
  /** The window reset at this time, between the previous point and this one. */
  x?: number;
  /** 1 = idle: no meter running. */
  i?: 1;
};

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const HISTORY_FILE = "history.jsonl";
/** At most one point per feed and window in this long, unless its level changes or it resets. */
export const HISTORY_INTERVAL_MS = 10 * MINUTE;
/** Collections are on a timer; without this, one landing a second early would skip to the next. */
const INTERVAL_SLACK_MS = 30_000;
export const HISTORY_RETENTION_DAYS = 90;
const RETENTION_MS = HISTORY_RETENTION_DAYS * DAY;
/** Points older than this are thinned to the highest in each hour. */
export const HISTORY_FULL_DETAIL_MS = 7 * DAY;
/** Hard cap on lines (about 15 MB); past it the oldest go first. */
export const HISTORY_MAX_POINTS = 200_000;
const COMPACT_EVERY_MS = DAY;
export const HISTORY_SERIES_POINTS = 500;

const SPARK_SLOT_MS = 30 * MINUTE;
const SPARK_SLOTS = 48;

type Cache = {
  file: string;
  /** What the file looked like after our last read or write; anything else means someone changed it. */
  size: number;
  mtimeMs: number;
  /** Per series, oldest first. */
  series: Map<string, HistoryPoint[]>;
  count: number;
  /** The file ends mid-line, so the next append starts with a newline. */
  torn: boolean;
  compactedAt: number;
};

let cache: Cache | null = null;
let chain: Promise<unknown> = Promise.resolve();

function enqueue<T>(op: () => Promise<T>): Promise<T> {
  const run = chain.then(op, op);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

const seriesKey = (feedId: string, key: WindowKey) => `${feedId}\n${key}`;
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

function parseLine(line: string): HistoryPoint | null {
  let raw: HistoryPoint;
  try {
    raw = JSON.parse(line) as HistoryPoint;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  if (!isTime(raw.t) || typeof raw.f !== "string" || !raw.f || typeof raw.c !== "string") return null;
  if (!WINDOW_KEYS.includes(raw.w) || typeof raw.p !== "number" || !Number.isFinite(raw.p) || raw.p < 0) return null;
  return {
    t: raw.t,
    f: raw.f,
    w: raw.w,
    c: raw.c,
    p: raw.p,
    ...(isTime(raw.r) ? { r: raw.r } : {}),
    ...(raw.l === "warn" || raw.l === "crit" ? { l: raw.l } : {}),
    ...(isTime(raw.x) ? { x: raw.x } : {}),
    ...(raw.i === 1 ? { i: 1 as const } : {}),
  };
}

function group(points: HistoryPoint[]): Map<string, HistoryPoint[]> {
  const series = new Map<string, HistoryPoint[]>();
  for (const point of points) {
    const key = seriesKey(point.f, point.w);
    const list = series.get(key);
    if (list) list.push(point);
    else series.set(key, [point]);
  }
  for (const list of series.values()) list.sort((a, b) => a.t - b.t);
  return series;
}

async function load(): Promise<Cache> {
  const file = path.join(dataDir(), HISTORY_FILE);
  const info = await stat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const size = info?.size ?? 0;
  const mtimeMs = info?.mtimeMs ?? 0;
  if (cache && cache.file === file && cache.size === size && cache.mtimeMs === mtimeMs) return cache;

  const text = info ? await readFile(file, "utf8") : "";
  const points = text.split("\n").flatMap((line) => (line ? (parseLine(line) ?? []) : []));
  cache = {
    file,
    size,
    mtimeMs,
    series: group(points),
    count: points.length,
    torn: text.length > 0 && !text.endsWith("\n"),
    // Unknown, so the first write after a start tidies up.
    compactedAt: 0,
  };
  return cache;
}

/**
 * What compaction keeps: nothing past the retention, only the highest point of
 * each hour (and every reset) once older than HISTORY_FULL_DETAIL_MS, and at
 * most `max` points overall. Input and output are in time order.
 */
export function thinHistory(points: HistoryPoint[], now: number, max = HISTORY_MAX_POINTS): HistoryPoint[] {
  const peaks = new Map<string, HistoryPoint>();
  const hourOf = (p: HistoryPoint) => `${seriesKey(p.f, p.w)}\n${p.c}\n${Math.floor(p.t / (60 * MINUTE))}`;
  const old = (p: HistoryPoint) => p.t < now - HISTORY_FULL_DETAIL_MS;
  const live = points.filter((p) => p.t >= now - RETENTION_MS);
  for (const p of live) {
    if (!old(p)) continue;
    const best = peaks.get(hourOf(p));
    if (!best || p.p > best.p) peaks.set(hourOf(p), p);
  }
  const kept = live.filter((p) => !old(p) || p.x !== undefined || peaks.get(hourOf(p)) === p);
  return kept.sort((a, b) => a.t - b.t).slice(-max);
}

/** Writes the tidied file beside the old one, flushes it, and swaps it in with one rename. */
async function compact(state: Cache, now: number): Promise<void> {
  const points = thinHistory([...state.series.values()].flat(), now);
  if (points.length === state.count && !state.torn) {
    state.compactedAt = now;
    return;
  }
  const tmp = `${state.file}.tmp`;
  await writeFile(tmp, points.map((p) => `${JSON.stringify(p)}\n`).join(""), { mode: 0o600 });
  const handle = await open(tmp, "r+");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(tmp, state.file);
  const info = await stat(state.file);
  cache = {
    file: state.file,
    size: info.size,
    mtimeMs: info.mtimeMs,
    series: group(points),
    count: points.length,
    torn: false,
    compactedAt: now,
  };
}

/**
 * When the window reset between `prev` and now, or undefined. Its reset time
 * must have jumped ahead (or the meter gone idle), and either the old reset time
 * has passed or usage dropped: a rolling window's reset time creeps forward on
 * every reading without ever resetting.
 */
export function resetBetween(prev: HistoryPoint, window: WindowSnapshot, now: number): number | undefined {
  if (prev.r === undefined || window.noReset) return undefined;
  const pct = window.idle ? 0 : window.pct;
  const jump = Math.max(5 * MINUTE, windowMs(window.key, window.code) * 0.1);
  if (!window.idle && window.resetAt - prev.r <= jump) return undefined;
  const due = prev.r <= now + 5 * MINUTE;
  if (!due && prev.p - pct < 1) return undefined;
  return Math.min(now, Math.max(prev.t, prev.r));
}

/** The point to record for a window now, or null when the last one is recent and nothing changed. */
export function nextPoint(
  prev: HistoryPoint | undefined,
  feedId: string,
  window: WindowSnapshot,
  now: number,
): HistoryPoint | null {
  const sameMeter = prev?.c === window.code ? prev : undefined;
  const reset = sameMeter && resetBetween(sameMeter, window, now);
  const level: AlertLevel = window.level;
  if (sameMeter && reset === undefined && level === (sameMeter.l ?? "ok")) {
    const since = now - sameMeter.t;
    // A clock set back leaves the last point in the future; do not wait for it.
    if (since >= 0 && since < HISTORY_INTERVAL_MS - INTERVAL_SLACK_MS) return null;
  }
  return {
    t: now,
    f: feedId,
    w: window.key,
    c: window.code,
    p: Math.round(window.pct * 10) / 10,
    ...(window.idle ? { i: 1 as const } : window.noReset ? {} : { r: Math.round(window.resetAt) }),
    ...(level !== "ok" ? { l: level } : {}),
    ...(reset !== undefined ? { x: Math.round(reset) } : {}),
  };
}

let warned = false;
export const historyHealth = () => ({ historyFailed: warned, lastPoint: lastPointAt });
let lastPointAt: number | null = null;

/**
 * Records the metered windows of the feeds `include` picks. Called after a
 * collection or an ingest has been stored. Never throws and never records demo
 * mode: a full disk must not fail the collection that led here.
 */
export async function recordHistory(
  store: Store,
  now: number,
  include: (feed: Store["feeds"][number]) => boolean = () => true,
): Promise<void> {
  if (store.demo) return;
  const wanted = new Set(store.feeds.filter(include).map((feed) => feed.id));
  const feeds = buildSnapshots(store, now).feeds.filter((feed) => feed.enabled && wanted.has(feed.id));
  if (feeds.length === 0) return;

  await enqueue(async () => {
    try {
      const state = await load();
      const points = feeds.flatMap((feed) =>
        WINDOW_KEYS.filter((key) => feed.windows[key].metered).flatMap(
          (key) => nextPoint(state.series.get(seriesKey(feed.id, key))?.at(-1), feed.id, feed.windows[key], now) ?? [],
        ),
      );
      if (points.length > 0) {
        await mkdir(dataDir(), { recursive: true });
        await appendFile(state.file, (state.torn ? "\n" : "") + points.map((p) => `${JSON.stringify(p)}\n`).join(""), { mode: 0o600 });
        const info = await stat(state.file);
        state.size = info.size;
        state.mtimeMs = info.mtimeMs;
        for (const point of points) {
          const key = seriesKey(point.f, point.w);
          const list = state.series.get(key);
          if (list) list.push(point);
          else state.series.set(key, [point]);
        }
        state.count += points.length;
        lastPointAt = now;
      }
      if (now - state.compactedAt >= COMPACT_EVERY_MS || state.count > HISTORY_MAX_POINTS * 1.1) {
        await compact(state, now);
      }
      warned = false;
    } catch (error) {
      // The file's state is unknown now, so read it again next time.
      cache = null;
      if (!warned) console.error(`Usage history was not saved: ${(error as Error).message}`);
      warned = true;
    }
  });
}

/**
 * At most `max` points with every peak kept: the first and last point, and the
 * lowest and highest of each stretch between them.
 */
export function downsample(points: [number, number][], max = HISTORY_SERIES_POINTS): [number, number][] {
  if (points.length <= max) return points;
  const inner = points.slice(1, -1);
  const buckets = Math.floor((max - 2) / 2);
  const out = [points[0]];
  for (let b = 0; b < buckets; b += 1) {
    const slice = inner.slice(Math.floor((b * inner.length) / buckets), Math.floor(((b + 1) * inner.length) / buckets));
    if (slice.length === 0) continue;
    let low = 0;
    let high = 0;
    slice.forEach(([, pct], i) => {
      if (pct < slice[low][1]) low = i;
      if (pct > slice[high][1]) high = i;
    });
    for (const i of [...new Set([low, high])].sort((x, y) => x - y)) out.push(slice[i]);
  }
  out.push(points[points.length - 1]);
  return out;
}

/** The recorded points of one window's current meter (its latest label) from `from` to `to`. */
function windowPoints(series: Cache["series"], feedId: string, key: WindowKey, from: number, to: number) {
  const all = series.get(seriesKey(feedId, key)) ?? [];
  const code = all.at(-1)?.c;
  return { code, points: all.filter((p) => p.t >= from && p.t <= to && p.c === code) };
}

/**
 * The payload of GET /api/history. Lists the enabled feeds that have points in
 * range, in the user's order; `feedId` picks one feed, on or off, with or
 * without points. A window has at most `max` points; Infinity gives every
 * recorded one, which sums and cycle counts need. Throws when the file cannot be read.
 */
export async function readHistory(
  store: Store,
  now: number,
  days: number,
  feedId?: string,
  max = HISTORY_SERIES_POINTS,
): Promise<HistoryPayload> {
  const { series } = await enqueue(load);
  const from = now - days * DAY;
  const feeds = store.feeds
    .filter((feed) => (feedId === undefined ? feed.enabled !== false : feed.id === feedId))
    .map((feed): HistoryFeed => ({
      id: feed.id,
      label: feed.label,
      short: feed.short,
      color: feed.color,
      unit: feed.unit,
      group: feed.group ?? "sub",
      windows: WINDOW_KEYS.flatMap((key) => {
        const { code, points } = windowPoints(series, feed.id, key, from, now);
        if (code === undefined || points.length === 0) return [];
        return [{
          key,
          code,
          points: downsample(points.map((p): [number, number] => [p.t, p.p]), max),
          resets: points.flatMap((p) => (p.x !== undefined && p.x >= from ? [p.x] : [])),
        }];
      }),
    }))
    .filter((feed) => feedId !== undefined || feed.windows.length > 0);
  return { from, to: now, feeds };
}

/** Adds `spark` to each window with recent history. Best effort: unreadable history just leaves it out. */
export async function withSparks(feeds: FeedSnapshot[], now: number): Promise<FeedSnapshot[]> {
  let series: Cache["series"];
  try {
    ({ series } = await enqueue(load));
  } catch {
    return feeds;
  }
  const lastSlot = Math.floor(now / SPARK_SLOT_MS);
  const firstSlot = lastSlot - SPARK_SLOTS + 1;
  return feeds.map((feed) => {
    const windows = { ...feed.windows };
    for (const key of WINDOW_KEYS) {
      const all = series.get(seriesKey(feed.id, key));
      if (!all || !windows[key].metered) continue;
      const slots: (number | null)[] = Array(SPARK_SLOTS).fill(null);
      let first = SPARK_SLOTS;
      // Newest first, so a poll only walks the last day.
      for (let i = all.length - 1; i >= 0; i -= 1) {
        const slot = Math.floor(all[i].t / SPARK_SLOT_MS) - firstSlot;
        if (slot < 0) break;
        if (slot >= SPARK_SLOTS || all[i].c !== windows[key].code) continue;
        slots[slot] = Math.max(slots[slot] ?? 0, all[i].p);
        first = slot;
      }
      if (first < SPARK_SLOTS) windows[key] = { ...windows[key], spark: slots.slice(first) };
    }
    return { ...feed, windows };
  });
}
