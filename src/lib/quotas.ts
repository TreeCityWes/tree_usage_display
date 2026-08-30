import { WINDOW_KEYS, type AlertLevel, type DevicePayload, type FeedConfig, type FeedSnapshot, type FeedState, type SnapshotPayload, type Store, type WindowKey, type WindowSnapshot } from "@/lib/types";

export const WINDOW_MS: Record<WindowKey, number> = {
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
};

export const WINDOW_CODE: Record<WindowKey, "H" | "D" | "W"> = {
  hour: "H",
  day: "D",
  week: "W",
};

export function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

export function alertLevel(pct: number): AlertLevel {
  if (pct >= 90) return "crit";
  if (pct >= 70) return "warn";
  return "ok";
}

export function emptyWindows(now: number): Record<WindowKey, { used: number; startedAt: number }> {
  return {
    hour: { used: 0, startedAt: now },
    day: { used: 0, startedAt: now },
    week: { used: 0, startedAt: now },
  };
}

export function seedFeedState(feed: FeedConfig, now: number, pct: Record<WindowKey, number>): FeedState {
  return {
    windows: {
      hour: { used: feed.limits.hour * (pct.hour / 100), startedAt: now },
      day: { used: feed.limits.day * (pct.day / 100), startedAt: now },
      week: { used: feed.limits.week * (pct.week / 100), startedAt: now },
    },
  };
}

export function isLiveFeed(feed: FeedConfig) {
  return Boolean(feed.source && feed.source !== "manual");
}

export function rolloverWindows(feed: FeedConfig, state: FeedState, now: number): FeedState {
  if (isLiveFeed(feed)) return state;
  const next = { windows: { ...state.windows } };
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

function windowSnapshot(feed: FeedConfig, key: WindowKey, state: FeedState): WindowSnapshot {
  const limit = Math.max(1, feed.limits[key]);
  const used = Math.max(0, state.windows[key].used);
  const pct = (used / limit) * 100;
  return {
    key,
    used,
    limit,
    pct,
    remaining: Math.max(0, limit - used),
    resetAt: state.windows[key].resetAt ?? state.windows[key].startedAt + WINDOW_MS[key],
    level: alertLevel(pct),
  };
}

export function feedSnapshot(feed: FeedConfig, state: FeedState): FeedSnapshot {
  const windows = {
    hour: windowSnapshot(feed, "hour", state),
    day: windowSnapshot(feed, "day", state),
    week: windowSnapshot(feed, "week", state),
  };
  const worstPct = Math.max(windows.hour.pct, windows.day.pct, windows.week.pct);
  return {
    id: feed.id,
    label: feed.label,
    short: feed.short,
    unit: feed.unit,
    color: feed.color,
    windows,
    worstPct,
    level: alertLevel(worstPct),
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

export function buildSnapshots(store: Store, now: number): { feeds: FeedSnapshot[]; hero: FeedSnapshot | null } {
  const feeds = store.feeds.map((feed) =>
    feedSnapshot(feed, store.state[feed.id] ?? { windows: emptyWindows(now) }),
  );

  if (feeds.length === 0) return { feeds, hero: null };

  const focused = store.autoFocus
    ? null
    : feeds.find((f) => f.id === store.focusedFeedId) ?? null;
  const hero =
    focused ??
    feeds.slice().sort((a, b) => b.worstPct - a.worstPct)[0] ??
    feeds[0];

  return { feeds, hero };
}

export function toDevicePayload(store: Store, now: number): DevicePayload {
  const { feeds, hero } = buildSnapshots(store, now);
  const alerts = feeds.filter((f) => f.level !== "ok").length;

  return {
    i: store.pollIntervalMs,
    t: formatClock(now),
    a: alerts,
    auto: store.autoFocus,
    focus: hero?.id ?? null,
    h: hero
      ? {
          id: hero.id,
          n: hero.short.slice(0, 10).toUpperCase(),
          u: hero.unit.slice(0, 8),
          c: hero.color,
          w: WINDOW_KEYS.map((key) => {
            const w = hero.windows[key];
            return {
              k: WINDOW_CODE[key],
              u: Math.round(w.used),
              l: w.limit,
              p: Math.round(w.pct),
              lv: w.level,
            };
          }),
        }
      : null,
    s: feeds
      .filter((f) => f.id !== hero?.id)
      .slice(0, 3)
      .map((f) => ({
        id: f.id,
        n: f.short.slice(0, 8).toUpperCase(),
        p: Math.round(f.worstPct),
        lv: f.level,
      })),
  };
}

export function toSnapshot(store: Store, now: number): SnapshotPayload {
  const { feeds } = buildSnapshots(store, now);
  return {
    now,
    clock: formatClock(now),
    simulate: store.simulate,
    pollIntervalMs: store.pollIntervalMs,
    autoFocus: store.autoFocus,
    focusedFeedId: store.focusedFeedId,
    alerts: feeds.filter((f) => f.level !== "ok").length,
    feeds,
    device: toDevicePayload(store, now),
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

export function uniqueId(base: string, existing: string[]) {
  if (!existing.includes(base)) return base;
  let i = 2;
  while (existing.includes(`${base}-${i}`)) i += 1;
  return `${base}-${i}`;
}

export type CollectorWindowPatch = {
  used: number;
  resetAt?: number;
};

export function applyCollectorWindows(
  store: Store,
  feedId: string,
  windows: Partial<Record<WindowKey, CollectorWindowPatch>>,
  now: number,
): Store {
  const feed = store.feeds.find((item) => item.id === feedId);
  if (!feed) return store;
  const prev = store.state[feedId] ?? { windows: emptyWindows(now) };
  const nextWindows = { ...prev.windows };
  let wrote = false;
  for (const key of WINDOW_KEYS) {
    const patch = windows[key];
    if (!patch) {
      nextWindows[key] = { used: 0, startedAt: now };
      continue;
    }
    wrote = true;
    nextWindows[key] = {
      used: Math.max(0, patch.used),
      startedAt: patch.resetAt ? patch.resetAt - WINDOW_MS[key] : prev.windows[key].startedAt,
      resetAt: patch.resetAt,
    };
  }
  if (!wrote) return store;
  return {
    ...store,
    simulate: false,
    state: { ...store.state, [feedId]: { windows: nextWindows } },
  };
}
