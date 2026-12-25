import { feedForecast } from "@/lib/insights";
import { WINDOW_CODE, WINDOW_MS, windowMs } from "@/lib/window-duration";
import { WINDOW_KEYS, type AlertLevel, type FeedConfig, type FeedSnapshot, type FeedSource, type FeedState, type QuietHours, type Store, type UsageSample, type WindowKey, type WindowSnapshot } from "@/lib/types";
import { clamp } from "@/lib/utils";

export const DEFAULT_WARN_AT = 70;
export const DEFAULT_CRIT_AT = 90;

/** A live feed whose provider has not reported for this long is flagged stale on the device. */
export const STALE_FEED_MS = 10 * 60 * 1000;

/** Readings kept per feed+window; at a 3-minute collect cadence this is a little over half an hour. */
export const SAMPLE_LIMIT = 12;
/** Shorter spans than this are noise, not a trend. */
export const ETA_MIN_SPAN_MS = 10 * 60 * 1000;

export function alertLevel(pct: number, warnAt = DEFAULT_WARN_AT, critAt = DEFAULT_CRIT_AT): AlertLevel {
  if (pct >= critAt) return "crit";
  if (pct >= warnAt) return "warn";
  return "ok";
}

/** Thresholds are whole percents: the screens draw them as ticks and compare them with rounded readings. */
function threshold(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 100
    ? Math.round(value)
    : fallback;
}

/**
 * Per-feed alert thresholds with the 70/90 defaults filled in. A pair that is not
 * strictly increasing (only reachable by hand-editing store.json) falls back to
 * the defaults rather than collapsing the warn band.
 */
export function feedThresholds(feed: FeedConfig): { warnAt: number; critAt: number } {
  const warnAt = threshold(feed.warnAt, DEFAULT_WARN_AT);
  const critAt = threshold(feed.critAt, DEFAULT_CRIT_AT);
  if (warnAt >= critAt) return { warnAt: DEFAULT_WARN_AT, critAt: DEFAULT_CRIT_AT };
  return { warnAt, critAt };
}

export function emptyWindows(now: number): Record<WindowKey, { used: number; startedAt: number }> {
  return {
    hour: { used: 0, startedAt: now },
    day: { used: 0, startedAt: now },
    week: { used: 0, startedAt: now },
  };
}

export function isLiveFeed(feed: FeedConfig) {
  return Boolean(feed.source && feed.source !== "manual");
}

/** Stores written before the /config toggle existed have no flag at all, so undefined means on. */
export function isEnabledFeed(feed: FeedConfig) {
  return feed.enabled !== false;
}

export function rolloverWindows(feed: FeedConfig, state: FeedState, now: number): FeedState {
  if (isLiveFeed(feed)) return state;
  // Spread the state, not just the windows: `metered` and `samples` must survive a rollover.
  const next = { ...state, windows: { ...state.windows } };
  for (const key of WINDOW_KEYS) {
    const win = next.windows[key];
    if (now - win.startedAt >= WINDOW_MS[key]) {
      next.windows[key] = { used: 0, startedAt: now };
    }
  }
  return next;
}

export function applyBurn(feed: FeedConfig, state: FeedState, minutes: number): FeedState {
  if (minutes <= 0 || feed.burnPerMinute <= 0) return state;
  const add = feed.burnPerMinute * minutes;
  return {
    ...state,
    windows: {
      hour: { ...state.windows.hour, used: state.windows.hour.used + add },
      day: { ...state.windows.day, used: state.windows.day.used + add },
      week: { ...state.windows.week, used: state.windows.week.used + add },
    },
  };
}

export function ingestUsage(state: FeedState, amount: number): FeedState {
  const add = Math.max(0, amount);
  return {
    ...state,
    windows: {
      hour: { ...state.windows.hour, used: state.windows.hour.used + add },
      day: { ...state.windows.day, used: state.windows.day.used + add },
      week: { ...state.windows.week, used: state.windows.week.used + add },
    },
  };
}

export function tickStore(store: Store, now: number): Store {
  const elapsedMs = Math.max(0, now - store.lastTickAt);
  // Cap catch-up so a process restart does not dump hours of simulated burn.
  const minutes = Math.min(elapsedMs / 60_000, 0.25);
  const state: Store["state"] = {};

  for (const feed of store.feeds) {
    const prev = store.state[feed.id] ?? { windows: emptyWindows(now) };
    let next = rolloverWindows(feed, prev, now);
    if (store.simulate && !isLiveFeed(feed)) next = applyBurn(feed, next, minutes);
    state[feed.id] = next;
  }

  return { ...store, state, lastTickAt: now };
}

/**
 * Fits a straight line through the oldest and newest reading and returns when the
 * window would hit its limit. Null unless the samples span ETA_MIN_SPAN_MS, usage is
 * actually rising, and the projection lands before the window resets anyway.
 */
export function projectFullAt(
  samples: UsageSample[] | undefined,
  limit: number,
  resetAt: number,
  now: number,
): number | null {
  if (!samples || samples.length < 2) return null;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const span = last.t - first.t;
  if (span < ETA_MIN_SPAN_MS) return null;
  const rate = (last.used - first.used) / span;
  if (rate <= 0) return null;
  const remaining = limit - last.used;
  if (remaining <= 0) return null;
  const fullAt = last.t + remaining / rate;
  if (!Number.isFinite(fullAt) || fullAt >= resetAt || fullAt <= now) return null;
  return fullAt;
}

const ETA_DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const ETA_MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** Up to here a bare time cannot be mistaken for another day's. */
const ETA_TIME_ONLY_MS = 12 * 60 * 60_000;
/** Up to here a weekday name is still unique after rounding to the hour. */
const ETA_WEEKDAY_MS = 6 * 24 * 60 * 60_000;

/**
 * When a window fills, in local server time, 14 chars at most (the payload allows 16):
 * "OUT ~3:40PM" today or within 12 hours, "OUT ~TUE 5PM" within six days (to the
 * nearest hour), then "OUT ~JAN 12".
 */
export function formatEta(at: number, now = at): string {
  const d = new Date(at);
  const clock = (hours: number, minutes: string) =>
    `${hours % 12 === 0 ? 12 : hours % 12}${minutes}${hours < 12 ? "AM" : "PM"}`;
  if (at - now < ETA_TIME_ONLY_MS || d.toDateString() === new Date(now).toDateString()) {
    return `OUT ~${clock(d.getHours(), `:${d.getMinutes().toString().padStart(2, "0")}`)}`;
  }
  // To the nearest hour, but never into the next day: 11:40PM on Monday is MON 11PM, as the dashboard says "late Monday".
  const r = new Date(at + 30 * 60_000);
  const hour = r.getDay() === d.getDay() ? r.getHours() : d.getHours();
  if (at - now < ETA_WEEKDAY_MS) return `OUT ~${ETA_DAYS[d.getDay()]} ${clock(hour, "")}`;
  return `OUT ~${ETA_MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/** Records when each window is projected to fill at the rate of its last readings (`fullAt`). */
function markFullAt(windows: Record<WindowKey, WindowSnapshot>, state: FeedState, now: number) {
  for (const key of readingKeys(windows)) {
    const w = windows[key];
    const at = projectFullAt(state.samples?.[key], w.limit, w.noReset ? Infinity : w.resetAt, now);
    if (at !== null) w.fullAt = at;
  }
}

/**
 * The run-out as the screens print it. They lead with the fullest window, so a
 * time that belongs to another one carries that window's code: "M OUT ~THU 12AM".
 * 17 chars at most, which is what the firmware holds.
 */
function etaText(windows: Record<WindowKey, WindowSnapshot>, { at, code }: { at: number; code: string }, now: number): string {
  const lead = readingKeys(windows).reduce<WindowSnapshot | null>((most, key) => (most && Math.round(most.pct) >= Math.round(windows[key].pct) ? most : windows[key]), null);
  const text = formatEta(at, now);
  const named = `${code} ${text}`;
  return lead && lead.code !== code && named.length <= ETA_MAX ? named : text;
}
/** One less than the firmware's `eta` buffer. */
const ETA_MAX = 17;

/** Appends a reading, dropping anything from a previous window and keeping the last SAMPLE_LIMIT. */
export function appendSample(
  samples: UsageSample[] | undefined,
  sample: UsageSample,
  windowStartedAt: number,
): UsageSample[] {
  const kept = (samples ?? []).filter((s) => s.t >= windowStartedAt && s.t < sample.t);
  return [...kept, sample].slice(-SAMPLE_LIMIT);
}

/** "HH:MM" as minutes since midnight, or null when malformed. */
export function hhmmToMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isValidHhMm(value: unknown): value is string {
  return typeof value === "string" && hhmmToMinutes(value) !== null;
}

/** Quiet hours run on the server's local clock and may wrap past midnight (start > end). */
export function isQuietHour(quiet: QuietHours | null | undefined, now: number): boolean {
  if (!quiet) return false;
  const start = hhmmToMinutes(quiet.start);
  const end = hhmmToMinutes(quiet.end);
  // Equal bounds would be a zero-length window, not a 24-hour one.
  if (start === null || end === null || start === end) return false;
  const d = new Date(now);
  const mins = d.getHours() * 60 + d.getMinutes();
  return start < end ? mins >= start && mins < end : mins >= start || mins < end;
}

/**
 * Live feeds go stale when their provider stops reporting while the collect loop is
 * still running. A provider that has never succeeded is measured from the first run,
 * so an unconfigured feed also surfaces instead of sitting at a convincing 0%.
 */
export function isStaleFeed(store: Store, feed: FeedConfig, now: number): boolean {
  if (!isLiveFeed(feed) || !feed.source) return false;
  const log = store.collectors;
  // Nothing comes in until someone signs in again, so there is no point in waiting to say so.
  if (log?.health?.[feed.source]?.code === "login-expired") return true;
  if (!log?.lastRunAt) return false;
  const since = log.okAt?.[feed.source] ?? log.firstRunAt;
  return now - since >= STALE_FEED_MS;
}

function windowSnapshot(
  feed: FeedConfig,
  key: WindowKey,
  state: FeedState,
  thresholds: { warnAt: number; critAt: number },
): WindowSnapshot {
  const limit = feed.limits[key] > 0 ? feed.limits[key] : 1;
  // Only a live collector reports an idle window; a manual feed never has one.
  const idle = isLiveFeed(feed) && state.windows[key].idle === true;
  // Negative raw usage is a BAL window whose balance sits above the configured
  // budget: the bar reads 0% used, but `remaining` keeps the true balance.
  const reading = state.windows[key];
  const raw = idle ? 0 : reading.code === "BAL" && reading.balance !== undefined ? limit - reading.balance : reading.used;
  const used = Math.max(0, raw);
  const pct = (used / limit) * 100;
  // Live feeds record which windows the provider actually meters. Until the
  // first reading lands none are metered, so the feed shows "waiting" instead
  // of a fake 0% that reads as "plenty left".
  const metered = !isLiveFeed(feed) || (state.metered?.includes(key) ?? false);
  return {
    key,
    used,
    limit,
    pct,
    remaining: Math.max(0, limit - raw),
    resetAt: state.windows[key].resetAt ?? state.windows[key].startedAt + windowMs(key, state.windows[key].code),
    // Levels come from the whole percent the screens print, so "70%" is never
    // drawn in the ok colour beside a 70% warn tick.
    level: idle ? "ok" : alertLevel(Math.round(pct), thresholds.warnAt, thresholds.critAt),
    metered,
    code: state.windows[key].code ?? WINDOW_CODE[key],
    ...(idle ? { idle: true } : {}),
    ...(isLiveFeed(feed) && metered && !idle && state.windows[key].resetAt === undefined ? { noReset: true as const } : {}),
  };
}

/** Windows that carry a live reading: metered and not idle. These alone set a feed's worst value, level and ETA. */
export function readingKeys(windows: Record<WindowKey, WindowSnapshot>): WindowKey[] {
  return WINDOW_KEYS.filter((key) => windows[key].metered && !windows[key].idle);
}

export function feedSnapshot(
  feed: FeedConfig,
  state: FeedState,
  now = Date.now(),
  stale = false,
  configured = true,
): FeedSnapshot {
  const thresholds = feedThresholds(feed);
  const windows = {
    hour: windowSnapshot(feed, "hour", state, thresholds),
    day: windowSnapshot(feed, "day", state, thresholds),
    week: windowSnapshot(feed, "week", state, thresholds),
  };
  const worstPct = Math.max(0, ...readingKeys(windows).map((key) => windows[key].pct));
  if (!stale) markFullAt(windows, state, now);
  const snapshot: FeedSnapshot = {
    id: feed.id,
    label: feed.label,
    short: feed.short,
    unit: feed.unit,
    color: feed.color,
    windows,
    worstPct,
    level: alertLevel(Math.round(worstPct), thresholds.warnAt, thresholds.critAt),
    ghost: feed.ghost ?? false,
    group: feed.group ?? "sub",
    configured,
    enabled: isEnabledFeed(feed),
    stale,
    ...(feed.source ? { source: feed.source } : {}),
    ...thresholds,
  };
  const { runOut, level: outlook } = feedForecast(snapshot, now);
  return {
    ...snapshot,
    ...(outlook ? { outlook } : {}),
    ...(runOut ? { projection: runOut, eta: etaText(windows, runOut, now) } : {}),
  };
}

export function formatClock(now: number) {
  return new Date(now).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

/**
 * A collector feed counts as configured when its source is in the given set;
 * with no set (older callers, tests) everything counts as configured. Manual
 * feeds are always configured — nothing external feeds them.
 */
export function isConfiguredFeed(feed: FeedConfig, configured?: Set<FeedSource>): boolean {
  if (!configured || !isLiveFeed(feed) || !feed.source) return true;
  return configured.has(feed.source);
}

export function buildSnapshots(
  store: Store,
  now: number,
  configured?: Set<FeedSource>,
): { feeds: FeedSnapshot[] } {
  const feeds = store.feeds.map((feed) => ({
    ...feedSnapshot(
      feed,
      store.state[feed.id] ?? { windows: emptyWindows(now) },
      now,
      isStaleFeed(store, feed, now),
      isConfiguredFeed(feed, configured),
    ),
    ...(feed.source && store.collectors?.okAt?.[feed.source] !== undefined
      ? { checkedAt: store.collectors.okAt[feed.source] } : {}),
    ...(feed.source && store.collectors?.via?.[feed.source]
      ? { from: store.collectors.via[feed.source]?.name } : {}),
  }));

  return { feeds };
}

/** Values step once per bucket, so a poll-to-poll recording visibly moves without jittering. */
const DEMO_BUCKET_MS = 20_000;
/** Samples the demo curve back this far so the ETA projection has something real to fit. */
const DEMO_HISTORY_MS = 12 * 60 * 1000;

function hash32(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic slow wander in [2,99]: a per-seed sine plus small per-bucket noise. */
export function demoPercent(seed: string, at: number): number {
  const bucket = Math.floor(at / DEMO_BUCKET_MS);
  const phase = ((hash32(seed) % 1000) / 1000) * Math.PI * 2;
  const base = 52 + 40 * Math.sin(bucket / 34 + phase);
  const noise = ((hash32(`${seed}:${bucket}`) % 200) / 200 - 0.5) * 3;
  return clamp(base + noise, 2, 99);
}

/**
 * Screen-recording state: the real roster (names, units, order, metered windows, codes)
 * carrying synthesized numbers. The stored state is never touched — turning demo off
 * serves the real values again on the very next poll.
 */
export function demoStore(store: Store, now: number): Store {
  const state: Store["state"] = {};
  for (const feed of store.feeds) {
    const prev = store.state[feed.id] ?? { windows: emptyWindows(now) };
    const windows = { ...prev.windows };
    const samples: NonNullable<FeedState["samples"]> = {};
    for (const key of WINDOW_KEYS) {
      const seed = `${feed.id}:${key}`;
      const limit = feed.limits[key] > 0 ? feed.limits[key] : 1;
      const at = (t: number) => (limit * demoPercent(seed, t)) / 100;
      const offset = (hash32(`${seed}:reset`) % 1000) / 1000;
      windows[key] = {
        ...prev.windows[key],
        // The recording synthesizes a reading for every window, so none is idle.
        idle: undefined,
        balance: undefined,
        used: at(now),
        startedAt: now - WINDOW_MS[key] * (0.2 + 0.6 * offset),
        resetAt: now + WINDOW_MS[key] * (0.2 + 0.6 * offset),
      };
      samples[key] = [0.75, 0.5, 0.25, 0].map((f) => {
        const t = now - DEMO_HISTORY_MS * f;
        return { t, used: at(t) };
      });
    }
    // A feed that never reported has no metered list; the recording still
    // shows every window so the screen is never empty.
    state[feed.id] = { ...prev, windows, samples, metered: prev.metered ?? [...WINDOW_KEYS] };
  }
  // Synthetic feeds cannot be stale — dropping the run log keeps the "!" markers off a recording.
  return { ...store, state, collectors: undefined };
}

export function slugify(label: string) {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 24) || `feed-${Date.now().toString(36)}`
  );
}

/**
 * Feed ids key plain objects (state, alerts, form drafts), where a feed called "constructor" would
 * find Object's own member instead of nothing.
 */
export function isReservedId(id: string): boolean {
  return id in Object.prototype;
}

export function uniqueId(base: string, existing: string[]) {
  if (!existing.includes(base) && !isReservedId(base)) return base;
  let i = 2;
  while (existing.includes(`${base}-${i}`)) i += 1;
  return `${base}-${i}`;
}

/** Preserve the measured cash across edits, including a restore from another installation. */
export function rebaseLimits(state: FeedState, from: FeedConfig, to: FeedConfig): FeedState {
  let next = state;
  for (const key of WINDOW_KEYS) {
    if (from.limits[key] === to.limits[key]) continue;
    if (next === state) next = { ...state, windows: { ...state.windows }, samples: { ...state.samples } };
    const w = state.windows[key];
    if (w?.code === "BAL" && !w.idle) {
      const balance = w.balance ?? (from.limits[key] - w.used);
      next.windows[key] = { ...w, balance, used: to.limits[key] - balance };
    }
    delete next.samples?.[key];
  }
  return next;
}

// Resolve a prepaid reading against the latest reference inside the write queue.
export type CollectorWindowPatch = {
  used: number;
  balance?: number;
  resetAt?: number;
  /** Display label for this meter ("5H", "M", "BAL"); defaults to H/D/W. */
  code?: string;
  /** Known window with no meter running right now: stored as used 0, no reset, no samples. */
  idle?: true;
};

export function applyCollectorWindows(
  store: Store,
  source: string,
  windows: Partial<Record<WindowKey, CollectorWindowPatch>>,
  now: number,
): Store {
  // Match on `source`, never on id: a restored provider feed may carry a
  // uniquified id ("openai-2") while a manual feed squats on the plain one,
  // and collector data must never land on a manual feed.
  const feed = store.feeds.find((item) => item.source === source);
  if (!feed) return store;
  const prev = store.state[feed.id] ?? { windows: emptyWindows(now) };
  const nextWindows = { ...prev.windows };
  const nextSamples: NonNullable<FeedState["samples"]> = {};
  const metered: WindowKey[] = [];
  for (const key of WINDOW_KEYS) {
    const patch = windows[key];
    if (!patch) {
      nextWindows[key] = { used: 0, startedAt: now };
      continue;
    }
    metered.push(key);
    if (patch.idle) {
      // Shown, not running: no usage, no reset, and no burn history to fit an ETA to.
      nextWindows[key] = { used: 0, startedAt: now, code: patch.code, idle: true };
      continue;
    }
    // BAL windows may report negative "used" — a balance above the budget line.
    const used = patch.code === "BAL"
      ? patch.balance === undefined ? patch.used : feed.limits[key] - patch.balance
      : Math.max(0, patch.used);
    const startedAt = patch.resetAt ? patch.resetAt - windowMs(key, patch.code) : prev.windows[key].startedAt;
    nextWindows[key] = {
      used, startedAt, resetAt: patch.resetAt, code: patch.code,
      ...(patch.code === "BAL" && patch.balance !== undefined ? { balance: patch.balance } : {}),
    };
    nextSamples[key] = appendSample(prev.samples?.[key], { t: now, used }, startedAt);
  }
  if (metered.length === 0) return store;
  return {
    ...store,
    simulate: false,
    state: { ...store.state, [feed.id]: { windows: nextWindows, metered, samples: nextSamples } },
  };
}
