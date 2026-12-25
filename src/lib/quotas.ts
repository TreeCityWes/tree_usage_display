import { DEVICE_FEEDS_MAX } from "@/lib/display";
import { feedForecast, screenTone, windowRunOut } from "@/lib/insights";
import { DEFAULT_TITLE } from "@/lib/seed";
import { SHOWREEL_PERIOD_MS, showreelFeeds } from "@/lib/showreel";
import { cydFace, DEFAULT_FACE_KEY } from "@/lib/faces";
import { activeLook } from "@/lib/programme";
import { clockCode } from "@/lib/settings";
import { screenTheme, themeWireHex } from "@/lib/theme";
import { WINDOW_KEYS, type AlertLevel, type DeviceFeed, type DevicePayload, type FeedConfig, type FeedSnapshot, type FeedSource, type FeedState, type QuietHours, type SnapshotPayload, type Store, type UsageSample, type WindowKey, type WindowSnapshot } from "@/lib/types";
import { clamp } from "@/lib/utils";

export const WINDOW_MS: Record<WindowKey, number> = {
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
};

/**
 * A window's real length. Collectors carry a 5-hour meter in the hour slot, a
 * monthly one in the week slot and (OpenCode) a weekly one in the day slot
 * (code "5H" / "M" / "W"), so the slot's own length would put the window start
 * hours or weeks off and discard the burn history. A month is taken as 30 days.
 */
export function windowMs(key: WindowKey, code?: string): number {
  if (code === "5H") return 5 * 60 * 60 * 1000;
  if (code === "M") return 30 * 24 * 60 * 60 * 1000;
  if (code === "3M") return 90 * 24 * 60 * 60 * 1000;
  if (code === "6M") return 180 * 24 * 60 * 60 * 1000;
  if (code === "1Y") return 365 * 24 * 60 * 60 * 1000;
  if (code === "W") return WINDOW_MS.week;
  return WINDOW_MS[key];
}

export const WINDOW_CODE: Record<WindowKey, "H" | "D" | "W"> = {
  hour: "H",
  day: "D",
  week: "W",
};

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
    const at = projectFullAt(state.samples?.[key], w.limit, w.resetAt, now);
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
  const limit = Math.max(1, feed.limits[key]);
  // Only a live collector reports an idle window; a manual feed never has one.
  const idle = isLiveFeed(feed) && state.windows[key].idle === true;
  // Negative raw usage is a BAL window whose balance sits above the configured
  // budget: the bar reads 0% used, but `remaining` keeps the true balance.
  const raw = idle ? 0 : state.windows[key].used;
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

/** Compact dollar text for the LCD: "$9.60" under $100, "$123" above. */
function fmtUsd(v: number) {
  const abs = Math.max(0, v);
  return abs >= 100 ? `$${Math.round(abs)}` : `$${abs.toFixed(2)}`;
}

/** Percent-of-a-balance is ambiguous, so usd windows carry real dollars: remaining for BAL, spent otherwise. */
function usdDisplay(w: WindowSnapshot) {
  return w.code === "BAL" ? fmtUsd(w.remaining) : fmtUsd(w.used);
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
      const limit = Math.max(1, feed.limits[key]);
      const at = (t: number) => (limit * demoPercent(seed, t)) / 100;
      const offset = (hash32(`${seed}:reset`) % 1000) / 1000;
      windows[key] = {
        ...prev.windows[key],
        // The recording synthesizes a reading for every window, so none is idle.
        idle: undefined,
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

/**
 * The alert count both screens show: displayed feeds that are fresh, metered,
 * non-ghost, and either at warn or crit or on course to run out before the
 * reset. A stale or unmetered feed never raises an alert it cannot back with a
 * fresh reading.
 */
export function countAlerts(feeds: DeviceFeed[]): number {
  return feeds.filter((f) => f.g !== 1 && f.st !== 1 && f.w.length > 0 && (f.lv !== "ok" || f.eta !== undefined)).length;
}

/**
 * The request header a screen sends to say it keeps `e` and `do` out of its
 * frame signature (the phone, and CYD firmware 0.3.0 on). Older firmware hashes
 * the whole payload but `t`, so a per-poll epoch would make it re-parse and
 * repaint every poll; it gets neither field, and loses nothing it can use.
 */
export const CLOCK_HEADER = "x-screen-clock";

/** Whether a /api/device request comes from a screen that takes the clock fields. */
export function wantsClock(headers: Headers): boolean {
  return headers.get(CLOCK_HEADER) === "1";
}

/** The payload without the per-poll clock fields, for screens that predate them. */
export function withoutClock(payload: DevicePayload): DevicePayload {
  const rest = { ...payload };
  delete rest.e;
  delete rest.do;
  return rest;
}

export function toDevicePayload(
  store: Store,
  now: number,
  configured?: Set<FeedSource>,
): DevicePayload {
  const showreel = Boolean(store.demo) && (store.demoMode ?? "showreel") === "showreel";
  const roster = showreel
    ? showreelFeeds(now, showreelOrigin(store, now), formatEta, activeLook(store, now).face === "drawer-meters")
    : realRoster(store, now, configured);

  const ck = clockCode(store.clock);
  return {
    i: store.pollIntervalMs,
    t: formatClock(now),
    // Server epoch for the screens' clock and demo sync. It changes on every poll,
    // so a screen must drop `e` and `do` from its frame signature; /api/device
    // sends both only to screens that say they do (`withoutClock`).
    e: now,
    // Present only for the showreel: it tells the screens to poll on the story's
    // 8 s grid and pin the climbing feed. The full-roster QA demo never sends it.
    ...(showreel ? { do: showreelOrigin(store, now) } : {}),
    // 14 chars is what fits beside the clock in the firmware's 240px header.
    hdr: (store.title || DEFAULT_TITLE).slice(0, 14).toUpperCase(),
    a: countAlerts(roster),
    f: roster,
    o: store.orientation === "landscape" ? 1 : 0,
    dim: isQuietHour(store.quiet, now) ? 1 : 0,
    demo: store.demo ? 1 : 0,
    ...screenFields(store, now),
    ...(ck ? { ck } : {}),
  };
}

/**
 * The face and palettes in effect now (the programme's, when one runs): `th` for
 * the face the CYD draws, `ph` only when the phone's differs.
 */
function screenFields(store: Store, now: number): Pick<DevicePayload, "th" | "fc" | "ph"> {
  const { face, theme } = activeLook(store, now);
  const look = { ...store, theme };
  const th = themeWireHex(screenTheme(look, cydFace(face)));
  const ph = themeWireHex(screenTheme(look, face));
  return {
    th,
    ...(face !== DEFAULT_FACE_KEY ? { fc: face } : {}),
    ...(ph !== th ? { ph } : {}),
  };
}

/**
 * The stored demo origin. A store that predates the field (and has not been
 * migrated yet) falls back to the start of the current 64 s cycle, so every
 * screen still sees the same phase and the origin is never 0. Whole ms, so the
 * step the server computes and the `do` the board reads as int64 are one value.
 */
function showreelOrigin(store: Store, now: number): number {
  const origin = store.demoOrigin;
  if (typeof origin === "number" && Number.isFinite(origin) && origin >= 1) return Math.floor(origin);
  return Math.floor(now / SHOWREEL_PERIOD_MS) * SHOWREEL_PERIOD_MS;
}

/**
 * Feeds that are two meters of one subscription, keyed follower → leader by collector source:
 * Fable's weekly limit is part of the Claude plan, the partner-model pool part of Antigravity.
 */
const STACKED_UNDER: Partial<Record<FeedSource, FeedSource>> = {
  "claude-fable": "claude",
  "antigravity-3p": "antigravity",
};

/**
 * Moves each follower to the row directly below its leader, so one subscription's
 * meters always sit on top of each other whatever tier each would sort into. A
 * follower whose leader is not on the roster keeps its place. Everything else
 * keeps its order.
 */
export function stackSiblings<T>(feeds: T[], sourceOf: (feed: T) => FeedSource | undefined): T[] {
  const followerOf = (f: T) => {
    const source = sourceOf(f);
    const leader = source ? STACKED_UNDER[source] : undefined;
    return leader && feeds.some((g) => sourceOf(g) === leader) ? leader : undefined;
  };
  const out: T[] = [];
  for (const f of feeds) {
    if (followerOf(f)) continue;
    out.push(f);
    const source = sourceOf(f);
    if (source) out.push(...feeds.filter((g) => followerOf(g) === source));
  }
  return out;
}

/** Rank only visible readings, before rounding to minutes or formatting a local clock. */
function firstLimit(feeds: FeedSnapshot[], now: number) {
  let first: { feed: FeedSnapshot; at: number; code: string } | undefined;
  for (const feed of feeds) {
    if (feed.stale || feed.ghost) continue;
    for (const key of readingKeys(feed.windows)) {
      const w = feed.windows[key];
      if (w.used >= w.limit && w.resetAt > now) return { feed, at: now, code: w.code };
    }
    if (feed.projection && (!first || feed.projection.at < first.at)) first = { feed, ...feed.projection };
  }
  return first;
}

/** The displayed roster (at most DEVICE_FEEDS_MAX feeds) from real state, or from the full-roster QA demo. */
function realRoster(store: Store, now: number, configured?: Set<FeedSource>): DeviceFeed[] {
  const source = store.demo ? demoStore(store, now) : store;
  const configs = new Map(store.feeds.map((feed) => [feed.id, feed]));
  // Disabled feeds never reach the device: not the roster, not the alert badge.
  // Collector feeds without a credential are dropped too (no ghost rows for
  // keyless providers) — except in demo mode, where numbers are synthesized
  // anyway and an empty screen would defeat the recording.
  // With apiOnScreens off, the screens show subscriptions only (the dashboard still
  // lists API feeds). Demo mode keeps its own roster, API feeds included.
  const apiShown = store.demo || store.apiOnScreens !== false;
  const feeds = buildSnapshots(source, now, configured).feeds.filter(
    (f) => f.enabled && (store.demo || f.configured) && (apiShown || f.group !== "api"),
  );
  // Page order: SUBSCRIPTION feeds then API feeds. Within a page: short-window
  // plan meters first, week/month-only plans below them, then dollar feeds and
  // finally ghosts. This keeps plans such as Cursor and Codex Pro (which expose
  // no 5H meter) at the bottom of the subscription roster without pinning the
  // order to provider names; Codex plans that do expose 5H stay in the top tier.
  // Within a tier, config order holds (Array.prototype.sort is stable): feeds
  // never re-sort by usage, so a threshold crossing happens where the viewer is
  // already looking. Once the user arranges the feeds (customOrder), their order
  // replaces the tiers and the sibling stacking; pages and ghosts-last still hold.
  const longWindowOnly = (f: FeedSnapshot) =>
    !f.windows.hour.metered && !f.windows.day.metered && f.windows.week.metered;
  const custom = store.customOrder === true;
  const rosterGroup = (f: FeedSnapshot) =>
    (f.group === "api" ? 8 : 0) +
    (f.ghost ? 6 : custom ? 0 : f.unit === "usd" ? 4 : longWindowOnly(f) ? 2 : 0);
  const ranked = feeds.slice().sort((a, b) => rosterGroup(a) - rosterGroup(b));
  const sorted = custom ? ranked : stackSiblings(ranked, (f) => configs.get(f.id)?.source);

  const visible = sorted.slice(0, DEVICE_FEEDS_MAX);
  const runway = activeLook(store, now).face === "drawer-meters" && [3, 5, 7].includes(visible.length)
    ? firstLimit(visible, now) : undefined;
  return visible.map((f): DeviceFeed => {
    const usd = f.unit === "usd";
    // A BAL-coded window is a dollar balance even on a percent feed (Moonshot Open Platform).
    const dollar = (w: WindowSnapshot) => usd || w.code === "BAL";
    const metered = WINDOW_KEYS.filter((key) => f.windows[key].metered);
    // An idle window is drawn, but never the worst one (so it never sets `pd`).
    const worstKey = readingKeys(f.windows).sort((a, b) => f.windows[b].pct - f.windows[a].pct)[0];
    const config = configs.get(f.id);
    const { warnAt, critAt } = config
      ? feedThresholds(config)
      : { warnAt: DEFAULT_WARN_AT, critAt: DEFAULT_CRIT_AT };
    return {
      id: f.id,
      ...(f.checkedAt !== undefined
        ? { age: Math.max(0, Math.floor((now - f.checkedAt) / 60_000)) } : {}),
      n: f.short.slice(0, 18).toUpperCase(),
      u: f.unit.slice(0, 8),
      p: Math.round(f.worstPct),
      lv: f.level,
      g: f.ghost ? 1 : 0,
      pg: f.group === "api" ? "A" : "S",
      wa: warnAt,
      ca: critAt,
      ...(worstKey && dollar(f.windows[worstKey]) ? { pd: usdDisplay(f.windows[worstKey]) } : {}),
      ...(f.stale ? { st: 1 as const } : {}),
      ...(f.stale && config?.source && source.collectors?.health?.[config.source]?.code === "login-expired"
        ? { login: 1 as const } : {}),
      ...(runway?.feed === f ? { rw: { k: runway.code, m: Math.ceil((runway.at - now) / 60_000) } } : {}),
      ...(f.eta && f.projection ? { eta: f.eta, em: Math.max(0, Math.floor((f.projection.at - now) / 60_000)) } : {}),
      ...(f.outlook ? { ol: f.outlook } : {}),
      w: metered.map((key) => {
        const w = f.windows[key];
        // `eta` already speaks for the window that runs out first.
        const out = f.eta && f.projection && f.projection.code !== w.code && !f.stale ? windowRunOut(f, w, now) : null;
        return {
          k: w.code,
          u: Math.round(w.used),
          l: w.limit,
          p: Math.round(w.pct),
          lv: screenTone(f, w, now),
          // An idle window has no reset: its `resetAt` only slides forward with the clock, so no `r` is sent.
          // Nor does a stale reading whose reset has passed: nobody knows when the next one is.
          ...(w.idle || (f.stale && w.resetAt <= now) ? {} : { r: Math.max(0, Math.round((w.resetAt - now) / 60_000)) }),
          ...(out !== null ? { o: formatEta(out, now) } : {}),
          ...(dollar(w) && !w.idle ? { d: usdDisplay(w) } : {}),
          ...(w.idle ? { i: 1 as const } : {}),
        };
      }),
    };
  });
}

/** The snapshot's own `feeds` stay real even in demo mode; only the embedded device payload is faked. */
export function toSnapshot(store: Store, now: number, configured?: Set<FeedSource>): SnapshotPayload {
  const { feeds } = buildSnapshots(store, now, configured);
  const device = toDevicePayload(store, now, configured);
  return {
    now,
    clock: formatClock(now),
    pollIntervalMs: store.pollIntervalMs,
    // The dashboard badge and the device footer must never disagree, so the
    // count is taken from the device payload — same roster, same ghost rule.
    // With API feeds hidden from the screens the dashboard still lists them, so
    // its badge counts the roster as it would be with them on.
    alerts:
      store.demo || store.apiOnScreens !== false
        ? device.a
        : countAlerts(realRoster({ ...store, apiOnScreens: undefined }, now, configured)),
    demo: Boolean(store.demo),
    feeds,
    device,
  };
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

export type CollectorWindowPatch = {
  used: number;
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
    const used = patch.code === "BAL" ? patch.used : Math.max(0, patch.used);
    const startedAt = patch.resetAt ? patch.resetAt - windowMs(key, patch.code) : prev.windows[key].startedAt;
    nextWindows[key] = { used, startedAt, resetAt: patch.resetAt, code: patch.code };
    nextSamples[key] = appendSample(prev.samples?.[key], { t: now, used }, startedAt);
  }
  if (metered.length === 0) return store;
  return {
    ...store,
    simulate: false,
    state: { ...store.state, [feed.id]: { windows: nextWindows, metered, samples: nextSamples } },
  };
}
