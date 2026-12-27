import { createHash, randomUUID } from "node:crypto";
import { readBook, updateBook, type AlertBook } from "@/lib/alert-book";
import { telegramBrief } from "@/lib/telegram-brief";
import { weeklyReport } from "@/lib/weekly-report";
import { subscriptionReport } from "@/lib/subscriptions";
import { HISTORY_RETENTION_DAYS, readHistory } from "@/lib/history";
import { TELEGRAM_KEY, destinationInfo, destinations, send, type Destination, type SendResult } from "@/lib/alert-delivery";
import {
  composeAlert,
  composeSummary,
  composeTest,
  messageText,
  type AlertDeliveryResult,
  type AlertEvent,
  type AlertLogEntry,
  type AlertMessage,
  type AlertsPayload,
} from "@/lib/alert-message";
import { configuredSources } from "@/lib/collectors/configured";
import { isQuietHour } from "@/lib/quotas";
import { alertPrefs } from "@/lib/settings";
import { readStore, writeStore } from "@/lib/store";
import { type CollectorProviderStatus, type FeedSnapshot } from "@/lib/types";
import { allIdle, alertTransitions } from "@/lib/alert-transitions";
export * from "@/lib/alert-transitions";

/**
 * Decides which alerts go out. Server-only, and deliberately best-effort: a
 * dead webhook must never turn a successful collect run into a failed request.
 * Wording and formats are in alert-message.ts, sending in alert-delivery.ts,
 * and what is remembered between runs in alert-book.ts.
 */

const HELD_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const RETRY_MAX_AGE_MS = 6 * 60 * 60 * 1000;
/** Wait after the 1st, 2nd, ... failure in a row at one destination. The first retry is simply the next run. */
const BACKOFF_MS = [0, 5, 15, 30, 60].map((minutes) => minutes * 60_000);

// ---------------------------------------------------------------------------
// Sending

/** Destinations that keep failing are left alone for a while. In memory: a restart, or a changed address, tries at once. */
const backoff = new Map<string, { address: string; fails: number; nextAt: number }>();
const addressOf = ({ target, chatId, problem, threadId }: Destination) =>
  createHash("sha256").update(JSON.stringify([target?.url, chatId, problem, ...(threadId ? [threadId] : [])])).digest("hex");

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
function current(event: AlertEvent, feeds: FeedSnapshot[]): boolean {
  const feed = feeds.find((item) => item.id === event.feedId);
  if (!feed?.enabled || !feed.configured || feed.ghost) return false;
  if (event.kind === "stale") return feed.stale;
  if (feed.stale || allIdle(feed)) return false;
  if (event.kind === "recover") return feed.level === "ok";
  if (event.kind === "reset") return true;
  return event.kind === "warn" ? feed.level !== "ok" : feed.level === "crit";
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
    const held = book.held.filter((event) => {
      const feed = feeds.find((f) => f.id === event.feedId);
      return now - event.at < HELD_MAX_AGE_MS && feed?.enabled && !feed.ghost && feed.configured &&
        (event.kind === "stale" ? feed.stale : !feed.stale && !allIdle(feed));
    });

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
      retryLate(book, targets, feeds, now, h12),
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
        retries: [...retried.left, ...missed.map((target) => ({ key: target.key, destination: addressOf(target), logId: entry!.id, message: message! }))],
        log,
      };
    });

    // Give threshold alerts and their retries priority. Recompute advice on the next collection.
    const telegram = targets.find(t => t.key === TELEGRAM_KEY && !t.problem);
    if (!message && telegram && !resting(telegram, now) && !book.retries.some(r => r.key === TELEGRAM_KEY)) {
      const daily = await telegramBrief(feeds, prefs, book.telegram, now, () => readHistory(store, now, 1));
      const brief = daily ?? (prefs.telegramWeekly && await weeklyReport(now, book.telegram, async () => {
        const history = await readHistory(store, now, HISTORY_RETENTION_DAYS, undefined, Infinity);
        return subscriptionReport(store, feeds, history);
      }));
      if (brief) {
        const result = await attempt(telegram, brief.message, now);
        await updateBook(live => ({
          ...live,
          telegram: result.ok ? brief.marks : live.telegram,
          log: [logEntry(brief.message, [result]), ...live.log],
        }));
        return [messageText(brief.message)];
      }
    }
    return message && results.length ? [messageText(message)] : [];
  });
}

/** Sends messages some destination missed. `left` is still to do; `applyTo` puts the outcomes in the log. */
async function retryLate(book: AlertBook, targets: Destination[], feeds: FeedSnapshot[], now: number, h12: boolean) {
  const due = book.retries.flatMap((retry) => {
    const { message } = retry;
    if (now - message.at >= RETRY_MAX_AGE_MS ||
        !targets.some((target) => target.key === retry.key && addressOf(target) === retry.destination)) return [];
    const events = message.events.filter((event) => current(event, feeds));
    if (!events.length) return [];
    if (events.length === message.events.length) return [retry];
    const compose = message.kind === "summary" ? composeSummary : composeAlert;
    return [{ ...retry, message: compose(events, message.at, h12) }];
  });
  const done = await Promise.all(
    due.map(async (retry) => {
      const target = targets.find((t) => t.key === retry.key && !t.problem && !resting(t, now));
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
