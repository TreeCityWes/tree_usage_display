import { DEVICE_FEEDS_MAX } from "@/lib/display";
import { screenTone, windowRunOut } from "@/lib/insights";
import { DEFAULT_TITLE } from "@/lib/seed";
import { SHOWREEL_PERIOD_MS, showreelFeeds } from "@/lib/showreel";
import { cydFace, DEFAULT_FACE_KEY } from "@/lib/faces";
import { activeLook } from "@/lib/programme";
import { clockCode } from "@/lib/settings";
import { screenTheme, themeWireHex } from "@/lib/theme";
import { DEFAULT_WARN_AT, DEFAULT_CRIT_AT, buildSnapshots, demoStore, feedThresholds, formatClock, formatEta, isQuietHour, readingKeys } from "@/lib/quota-core";
import { WINDOW_KEYS, type DeviceFeed, type DevicePayload, type FeedSnapshot, type FeedSource, type SnapshotPayload, type Store, type WindowSnapshot } from "@/lib/types";

/** Compact dollar text for the LCD: "$9.60" under $100, "$123" above. */
function fmtUsd(v: number) {
  const abs = Math.max(0, v);
  return abs >= 100 ? `$${Math.round(abs)}` : `$${abs.toFixed(2)}`;
}

/** Percent-of-a-balance is ambiguous, so usd windows carry real dollars: remaining for BAL, spent otherwise. */
function usdDisplay(w: WindowSnapshot) {
  return w.code === "BAL" ? fmtUsd(w.remaining) : fmtUsd(w.used);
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
      if (w.used >= w.limit && (w.noReset || w.resetAt > now)) return { feed, at: now, code: w.code };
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
          ...(w.idle || w.noReset || (f.stale && w.resetAt <= now) ? {} : { r: Math.max(0, Math.round((w.resetAt - now) / 60_000)) }),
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
