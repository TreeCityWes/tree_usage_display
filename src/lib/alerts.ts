import { randomUUID } from "node:crypto";
import { readBook, updateBook, type AlertBook, type AlertMarks, type FeedMarks, type WindowMark } from "@/lib/alert-book";
import { destinationInfo, destinations, send, type Destination, type SendResult } from "@/lib/alert-delivery";
import {
  cleanText,
  composeAlert,
  composeSummary,
  composeTest,
  messageText,
  REASON_LENGTH,
  type AlertDeliveryResult,
  type AlertEvent,
  type AlertKind,
  type AlertLogEntry,
  type AlertMessage,
  type AlertsPayload,
} from "@/lib/alert-message";
import { configuredSources } from "@/lib/collectors/configured";
import { sanitizeError } from "@/lib/collectors/http";
import { resetBetween } from "@/lib/history";
import { buildSnapshots, isLiveFeed, isQuietHour, readingKeys, STALE_FEED_MS } from "@/lib/quotas";
import { alertPrefs } from "@/lib/settings";
import { readStore, writeStore } from "@/lib/store";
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

/**
 * Decides which alerts go out. Server-only, and deliberately best-effort: a
 * dead webhook must never turn a successful collect run into a failed request.
 * Wording and formats are in alert-message.ts, sending in alert-delivery.ts,
 * and what is remembered between runs in alert-book.ts.
 */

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
const HELD_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const RETRY_MAX_AGE_MS = 6 * 60 * 60 * 1000;
/** Wait after the 1st, 2nd, ... failure in a row at one destination. The first retry is simply the next run. */
const BACKOFF_MS = [0, 5, 15, 30, 60].map((minutes) => minutes * 60_000);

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
    if (allIdle(feed)) {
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

    for (const key of WINDOW_KEYS) {
      if (!feed.windows[key].metered) continue;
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

// ---------------------------------------------------------------------------
// Sending

/** Destinations that keep failing are left alone for a while. In memory: a restart, or a changed address, tries at once. */
const backoff = new Map<string, { address: string; fails: number; nextAt: number }>();
const addressOf = ({ target, chatId, problem }: Destination) => `${target?.url} ${chatId} ${problem}`;

function resting(destination: Destination, now: number): boolean {
  const entry = backoff.get(destination.key);
  return entry !== undefined && entry.address === addressOf(destination) && now < entry.nextAt;
}

async function attempt(destination: Destination, message: AlertMessage, now: number): Promise<AlertDeliveryResult> {
  const { retryAfterMs = 0, ...result }: SendResult = await send(destination, message);
  if (result.ok) {
    backoff.delete(destination.key);
  } else {
    const address = addressOf(destination);
    const last = backoff.get(destination.key);
    const fails = last?.address === address ? last.fails + 1 : 1;
    backoff.set(destination.key, {
      address,
      fails,
      nextAt: now + Math.max(retryAfterMs, BACKOFF_MS[Math.min(fails, BACKOFF_MS.length) - 1]),
    });
  }
  return result;
}

function statusOf(results: AlertDeliveryResult[]): AlertLogEntry["status"] {
  if (results.length === 0) return "none";
  const ok = results.filter((r) => r.ok).length;
  return ok === results.length ? "sent" : ok > 0 ? "partial" : "failed";
}

function logEntry(message: AlertMessage, results: AlertDeliveryResult[], status = statusOf(results)): AlertLogEntry {
  const { at, kind, level, title, items } = message;
  return { id: randomUUID(), at, kind, level, title, items, status, results };
}

const eventKey = (event: AlertEvent) => `${event.feedId} ${event.kind} ${event.code ?? ""}`;
const signature = (message: AlertMessage) => [message.kind, ...message.events.map(eventKey).sort()].join("\n");

/** What the last failed message was about, so trying it again updates its log line instead of adding one. */
let lastFailure: { id: string; signature: string } | null = null;

/** The latest of each kind per feed and window: a night of flapping is one line, not twenty. */
function latestOnly(events: AlertEvent[]): AlertEvent[] {
  const latest = new Map(events.map((event) => [eventKey(event), event]));
  return events.filter((event) => latest.get(eventKey(event)) === event);
}

/** Still true? A critical that has recovered since is not worth delivering late. */
function current(message: AlertMessage, feeds: FeedSnapshot[]): boolean {
  if (message.kind !== "alert") return true;
  return message.events.some((event) => {
    const feed = feeds.find((item) => item.id === event.feedId);
    if (!feed) return false;
    if (event.kind === "stale") return feed.stale;
    return event.kind === "recover" || event.kind === "reset" || feed.level !== "ok";
  });
}

/** Serialize notify+persist so collect and ingest don't double-fire webhooks. */
let alertChain: Promise<unknown> = Promise.resolve();

function enqueueAlerts<T>(task: () => Promise<T>): Promise<T> {
  const run = alertChain.then(task, task);
  alertChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * Called after a collect run (with its provider results) and after /api/ingest
 * writes: works out what changed, sends it as one message, then persists.
 *
 * When no destination took the message, the feeds it was about keep their
 * previous state, so the next run finds the change again and sends it with
 * fresh numbers, or not at all if it is over by then. When only some took it,
 * the others get that same message on a later run.
 *
 * Returns the text it tried to send, which is what the tests assert on.
 */
export async function notifyAlerts(now = Date.now(), providers?: CollectorProviderStatus[]): Promise<string[]> {
  return enqueueAlerts(async () => {
    const [store, configured, targets, book] = await Promise.all([readStore(), configuredSources(), destinations(), readBook()]);
    // Demo mode sends nothing, whoever asks (a collect that was already running, /api/ingest). The
    // levels are left as they were, so a transition is picked up once demo is switched off.
    if (store.demo) return [];

    const prefs = alertPrefs(store);
    const h12 = store.clock?.h12 === true;
    const quiet = prefs.quietHours && isQuietHour(store.quiet, now);
    const remote = targets.length > 0;
    const { alerts, marks, events, feeds } = alertTransitions(store, now, { remote, configured, marks: book.marks, providers, quiet });
    const held = book.held.filter((event) => now - event.at < HELD_MAX_AGE_MS);

    if (quiet) {
      await writeStore((live) => ({ ...live, alerts }));
      await updateBook((live) => ({
        ...live,
        marks,
        held: latestOnly([...held, ...events]),
        log: events.length ? [logEntry(composeAlert(events, now, h12), [], "held"), ...live.log] : live.log,
      }));
      return [];
    }

    const told = new Set(held.filter((event) => event.kind === "crit").map((event) => event.feedId));
    const fresh = events.filter((event) => !(event.kind === "reminder" && told.has(event.feedId)));
    const pctNow = (event: AlertEvent) => {
      const windows = feeds.find((feed) => feed.id === event.feedId)?.windows;
      const window = windows && Object.values(windows).find((w) => w.metered && !w.idle && w.code === event.code);
      return window && Math.round(window.pct);
    };
    const message = held.length
      ? composeSummary(latestOnly([...held, ...fresh]), now, h12, pctNow)
      : fresh.length
        ? composeAlert(fresh, now, h12)
        : null;

    const ready = targets.filter((target) => !resting(target, now));
    const [results, retried] = await Promise.all([
      message ? Promise.all(ready.map((target) => attempt(target, message, now))) : [],
      retryLate(book, ready, feeds, now),
    ]);
    const delivered = results.some((result) => result.ok);
    const failed = Boolean(message) && remote && !delivered;

    const nextMarks = failed ? { ...marks, feeds: { ...marks.feeds } } : marks;
    if (failed) {
      for (const { feedId } of events) {
        const prev = book.marks?.feeds[feedId];
        if (prev) nextMarks.feeds[feedId] = prev;
        else delete nextMarks.feeds[feedId];
      }
    }
    await writeStore((live) => {
      const next = { ...alerts };
      if (failed) {
        for (const { feedId } of events) {
          const prev = live.alerts?.[feedId];
          if (prev) next[feedId] = prev;
          else delete next[feedId];
        }
      }
      return { ...live, alerts: next };
    });

    await updateBook((live) => {
      let log = retried.applyTo(live.log);
      const entry = message && (ready.length > 0 || !remote) ? logEntry(message, results) : null;
      if (message && entry) {
        const again = lastFailure?.signature === signature(message) ? log.find((e) => e.id === lastFailure?.id) : undefined;
        if (again) {
          Object.assign(entry, { id: again.id, attempts: (again.attempts ?? 1) + 1 });
          log = log.filter((e) => e !== again);
        }
        lastFailure = failed ? { id: entry.id, signature: signature(message) } : null;
        log = [entry, ...log];
      }
      // Whoever missed a message that others received gets it later; a wrong address would only fail again.
      const missed = !delivered || !message || !entry
        ? []
        : targets.filter(({ key, problem }) => !problem && !results.some((r) => r.key === key && r.ok));
      if (message && held.length && !failed) {
        log = log.map((e) => (e.status === "held" ? { ...e, status: "summary" as const } : e));
      }
      return {
        ...live,
        marks: nextMarks,
        held: failed ? held : [],
        retries: [...retried.left, ...missed.map(({ key }) => ({ key, logId: entry!.id, message: message! }))],
        log,
      };
    });

    return message && results.length ? [messageText(message)] : [];
  });
}

/** Sends messages some destination missed. `left` is still to do; `applyTo` puts the outcomes in the log. */
async function retryLate(book: AlertBook, ready: Destination[], feeds: FeedSnapshot[], now: number) {
  const due = book.retries.filter((retry) => now - retry.message.at < RETRY_MAX_AGE_MS && current(retry.message, feeds));
  const done = await Promise.all(
    due.map(async (retry) => {
      const target = ready.find(({ key, problem }) => key === retry.key && !problem);
      return { retry, result: target ? await attempt(target, retry.message, now) : null };
    }),
  );
  return {
    left: done.filter(({ result }) => !result?.ok).map(({ retry }) => retry),
    applyTo: (log: AlertLogEntry[]) =>
      done.reduce((next, { retry, result }) => {
        if (!result) return next;
        return next.map((entry) => {
          if (entry.id !== retry.logId) return entry;
          const results = [...entry.results.filter((r) => r.key !== result.key), result];
          return { ...entry, results, status: statusOf(results), attempts: (entry.attempts ?? 1) + 1 };
        });
      }, log),
  };
}

/** Sends a labelled test to one destination, or all of them, and reports what really happened. */
export async function sendTest(key?: string, now = Date.now()): Promise<AlertDeliveryResult[]> {
  const targets = (await destinations()).filter((target) => key === undefined || target.key === key);
  const message = composeTest(now);
  const results = await Promise.all(targets.map((target) => attempt(target, message, now)));
  if (results.length) await updateBook((book) => ({ ...book, log: [logEntry(message, results), ...book.log] }));
  return results;
}

/** What the settings page and open dashboard tabs show. */
export async function alertsPayload(now = Date.now()): Promise<AlertsPayload> {
  const [store, book, list] = await Promise.all([readStore(), readBook(), destinationInfo()]);
  return {
    now,
    log: book.log,
    destinations: list,
    held: book.held.length,
    quietNow: isQuietHour(store.quiet, now),
  };
}
