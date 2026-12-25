import { type AlertMarks, type FeedMarks, type WindowMark } from "@/lib/alert-book";
import { cleanText, REASON_LENGTH, type AlertEvent, type AlertKind } from "@/lib/alert-message";
import { sanitizeError } from "@/lib/collectors/http";
import { resetBetween } from "@/lib/history";
import { buildSnapshots, isLiveFeed, readingKeys, STALE_FEED_MS } from "@/lib/quotas";
import { alertPrefs } from "@/lib/settings";
import {
  WINDOW_KEYS,
  type AlertPrefs,
  type CollectorProviderStatus,
  type FeedAlertState,
  type FeedConfig,
  type FeedSnapshot,
  type FeedSource,
  type FeedState,
  type Store,
  type WindowKey,
} from "@/lib/types";

/** One critical message per feed per hour, and separately one warning. */
export const ALERT_COOLDOWN_MS = 60 * 60 * 1000;
/** A reset is worth a message only when at least this much of the limit had been used. */
export const RESET_MIN_USED_PCT = 50;
/** A reset noticed later than this (the server was off) is old news. */
const RESET_LATE_MS = 2 * 60 * 60 * 1000;
/** A due reset whose usage has not dropped yet is looked at again for this long. */
const RESET_SETTLE_MS = 15 * 60 * 1000;
/** Collections are every 3 minutes; a longer silence means nothing was watching. */
const WATCH_GAP_MS = 15 * 60 * 1000;
/** Reminders are checked on a timer that can land a little early. */
const REMINDER_SLACK_MS = 30_000;

/** A feed that meters at least one window, with every metered window idle: it carries no reading at all. */
export function allIdle(feed: FeedSnapshot): boolean {
  const metered = Object.values(feed.windows).filter((w) => w.metered);
  return metered.length > 0 && metered.every((w) => w.idle === true);
}

/** When this window really resets; undefined when nobody said so (a balance, or a provider without reset times). */
function knownReset(config: FeedConfig, state: FeedState | undefined, feed: FeedSnapshot, key: WindowKey): number | undefined {
  const window = feed.windows[key];
  if (window.idle || window.code === "BAL") return undefined;
  return isLiveFeed(config) ? state?.windows[key].resetAt : window.resetAt;
}

function amountText(config: FeedConfig, feed: FeedSnapshot, key: WindowKey): string | undefined {
  const { code, used, limit, remaining } = feed.windows[key];
  const usd = (value: number) => `$${value >= 100 ? Math.round(value) : value.toFixed(2)}`;
  const plain = (value: number) => String(Math.round(value * 10) / 10);
  if (code === "BAL") return `${usd(remaining)} left`;
  if (config.unit === "usd") return `${usd(used)} of ${usd(limit)} spent`;
  if (isLiveFeed(config) || config.unit === "%") return undefined;
  return `${plain(used)} of ${plain(limit)} ${cleanText(config.unit, 12)}`;
}

/** An event about one window; without a key, about the window closest to its limit. */
export function windowEvent(
  kind: Exclude<AlertKind, "stale">,
  config: FeedConfig,
  state: FeedState | undefined,
  feed: FeedSnapshot,
  at: number,
  key: WindowKey | undefined = readingKeys(feed.windows).sort((a, b) => feed.windows[b].pct - feed.windows[a].pct)[0],
): AlertEvent {
  const base = { kind, feedId: feed.id, label: cleanText(feed.label) || feed.id, at };
  if (!key) return { ...base, pct: Math.round(feed.worstPct) };
  const amount = amountText(config, feed, key);
  const resetAt = knownReset(config, state, feed, key);
  return {
    ...base,
    pct: Math.round(feed.windows[key].pct),
    code: cleanText(feed.windows[key].code, 8),
    ...(amount ? { amount } : {}),
    ...(resetAt !== undefined ? { resetAt } : {}),
  };
}

type LevelStep = { kind?: Exclude<AlertKind, "stale" | "reset">; held?: true };

/**
 * What a level change calls for. The hourly limit holds back repeat criticals
 * and warnings; a recovery is the all-clear and always goes out, once, when the
 * feed is normal again. Easing into the warning band is not that yet. A critical
 * that is `held` must not be recorded: that would hide it from every later run,
 * so a feed still critical when the hour is up is told then.
 */
function levelStep(
  feed: FeedSnapshot,
  prevLevel: FeedAlertState["level"],
  /** Critical at some point since it was last normal. */
  wasCrit: boolean,
  prefs: Required<AlertPrefs>,
  now: number,
  lastAt: number | undefined,
  warnedAt: number | undefined,
  quiet: boolean,
): LevelStep {
  const within = (at: number | undefined, ms: number) => at !== undefined && now - at < ms;
  if (feed.level === "ok") return wasCrit && prefs.onRecover ? { kind: "recover" } : {};
  if (feed.level === "crit" && prefs.onCrit) {
    if (prevLevel !== "crit") return within(lastAt, ALERT_COOLDOWN_MS) ? { held: true } : { kind: "crit" };
    const due = prefs.reminderMin > 0 && !within(lastAt, prefs.reminderMin * 60_000 - REMINDER_SLACK_MS);
    // Nothing new to say about a number that is no longer being read.
    return due && !quiet && !feed.stale ? { kind: "reminder" } : {};
  }
  const cooling = within(lastAt, ALERT_COOLDOWN_MS) || within(warnedAt, ALERT_COOLDOWN_MS);
  return prevLevel === "ok" && prefs.onWarn && !cooling ? { kind: "warn" } : {};
}

/**
 * Compares a window with its last reading. `reset` is true when it reset and
 * that is worth telling. Its reset time has to jump well ahead (resetBetween)
 * and its usage has to at least halve, so a reset time that wobbles or creeps
 * never counts. A drop before the reset was due must also still be there on the
 * next reading.
 */
function windowStep(
  before: WindowMark | undefined,
  feed: FeedSnapshot,
  key: WindowKey,
  resetAt: number | undefined,
  now: number,
): { mark?: WindowMark; reset: boolean } {
  const window = feed.windows[key];
  const fresh: WindowMark | undefined =
    resetAt === undefined ? undefined : { c: window.code, r: resetAt, p: Math.round(window.pct * 10) / 10, t: now };
  // An idle window keeps the code of the meter that stopped; without a reset time there is nothing to compare.
  if (!before || before.c !== window.code || (resetAt === undefined && !window.idle)) return { mark: fresh, reset: false };

  const at = resetBetween({ t: before.t, f: feed.id, w: key, c: before.c, p: before.p, r: before.r }, window, now);
  if (at === undefined) return { mark: fresh, reset: false };
  const early = before.r > now + 5 * 60_000;
  if (window.pct > before.p / 2) {
    // Not a drop. If a due reset time moved ahead of the usage, keep comparing with the old one for a while.
    return { mark: !early && now - at < RESET_SETTLE_MS ? before : fresh, reset: false };
  }
  if (early && !before.q) return { mark: { ...before, q: 1 }, reset: false };
  return { mark: fresh, reset: before.p >= RESET_MIN_USED_PCT && now - at <= RESET_LATE_MS };
}

/** What is wrong and the first thing to do about it, as the collectors put it. */
function staleReason(providers: CollectorProviderStatus[], source: FeedSource | undefined): string | undefined {
  const status = providers.find((provider) => provider.id === source);
  if (!status || status.state === "ok") return undefined;
  const parts = [status.title || status.detail, status.fix?.[0]?.text]
    .map((part) => cleanText(sanitizeError(part ?? ""), REASON_LENGTH))
    .filter(Boolean)
    .map((part) => (/[.!?…]$/.test(part) ? part : `${part}.`));
  return cleanText(parts.join(" "), REASON_LENGTH) || undefined;
}

export type TransitionOptions = {
  /** False with no destination: levels are followed, but the hourly limit is not used up. */
  remote?: boolean;
  configured?: Set<FeedSource>;
  marks?: AlertMarks;
  /** The run's collector results. Without them (an ingest) nothing is said about feeds that went quiet. */
  providers?: CollectorProviderStatus[];
  /** Quiet hours are holding alerts back. */
  quiet?: boolean;
};

/**
 * Records each feed's level and readings, and returns what happened. Feeds that
 * are ghosted, disabled or have no credential are not a quota you can hit: they
 * are skipped, so they cannot alert on stale seeded zeros.
 */
export function alertTransitions(
  store: Store,
  now: number,
  { remote = true, configured, marks: previousMarks, providers, quiet = false }: TransitionOptions = {},
): { alerts: Record<string, FeedAlertState>; marks: AlertMarks; events: AlertEvent[]; feeds: FeedSnapshot[] } {
  const { feeds } = buildSnapshots(store, now, configured);
  const prefs = alertPrefs(store);
  const previous = store.alerts ?? {};
  const alerts: Record<string, FeedAlertState> = {};
  const events: AlertEvent[] = [];

  const sinceCheck = now - (previousMarks?.checkedAt ?? 0);
  const watching = sinceCheck >= 0 && sinceCheck <= WATCH_GAP_MS;
  const marks: AlertMarks = { checkedAt: providers ? now : (previousMarks?.checkedAt ?? 0), feeds: {} };

  feeds.forEach((feed, index) => {
    const config = store.feeds[index];
    const state = store.state[feed.id];
    const prev = previous[feed.id];
    if (!feed.enabled || feed.ghost || !feed.configured) {
      if (prev) alerts[feed.id] = prev;
      return;
    }

    const before = previousMarks?.feeds[feed.id];
    const mark: FeedMarks = {
      ...before,
      since: before && (watching || !providers) ? before.since : now,
      windows: {},
    };
    marks.feeds[feed.id] = mark;
    const found: AlertEvent[] = [];

    // Every metered window idle (a collector that reports its only window as not running): there is no reading, so
    // the snapshot's 0% and `ok` are placeholders, not a recovery. Keep the last alert state and send
    // nothing; the next live reading is then compared with the level the feed really had.
    if (feed.stale || allIdle(feed)) {
      if (prev) alerts[feed.id] = prev;
    } else {
      const lastAt = remote ? prev?.notifiedAt : mark.notedAt;
      const wasCrit = prev?.level === "crit" || (prev?.level === "warn" && mark.crit === true);
      const { kind, held } = levelStep(feed, prev?.level ?? "ok", wasCrit, prefs, now, lastAt, mark.warnedAt, quiet);
      if (kind) found.push(windowEvent(kind, config, state, feed, now));
      if (!held) {
        if (feed.level === "crit" || (feed.level === "warn" && wasCrit)) mark.crit = true;
        else delete mark.crit;
      }
      if (kind === "warn") mark.warnedAt = now;
      else if (kind && !remote) mark.notedAt = now;
      const notifiedAt = kind && kind !== "warn" && remote ? now : prev?.notifiedAt;
      const level = held ? (prev?.level ?? "ok") : feed.level;
      alerts[feed.id] = { level, ...(notifiedAt !== undefined ? { notifiedAt } : {}) };
    }

    if (feed.stale) mark.windows = before?.windows ?? {};
    for (const key of WINDOW_KEYS) {
      if (feed.stale || !feed.windows[key].metered) continue;
      const last = before?.windows[key];
      const step = windowStep(last, feed, key, knownReset(config, state, feed, key), now);
      if (step.mark) mark.windows[key] = step.mark;
      if (step.reset && last && prefs.onReset) {
        found.push({ ...windowEvent("reset", config, state, feed, now, key), was: Math.round(last.p) });
      }
    }

    if (providers && isLiveFeed(config)) {
      const okAt = config.source ? store.collectors?.okAt[config.source] : undefined;
      if (!feed.stale) delete mark.stale;
      else if (!mark.stale && now - Math.max(okAt ?? 0, mark.since) >= STALE_FEED_MS) {
        mark.stale = true;
        if (prefs.onStale) {
          const reason = staleReason(providers, config.source);
          found.push({
            kind: "stale",
            feedId: feed.id,
            label: cleanText(feed.label) || feed.id,
            at: now,
            ...(okAt !== undefined ? { lastOkAt: okAt } : {}),
            ...(reason ? { reason } : {}),
          });
        }
      }
    }

    // "Recovered" adds nothing beside "has reset".
    const reset = found.some((event) => event.kind === "reset");
    events.push(...found.filter((event) => !(reset && event.kind === "recover")));
  });

  return { alerts, marks, events, feeds };
}
