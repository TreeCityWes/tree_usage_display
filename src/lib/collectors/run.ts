import { notifyAlerts } from "@/lib/alerts";
import { collectAnthropic } from "@/lib/collectors/anthropic";
import { collectAntigravity, collectAntigravityPartner } from "@/lib/collectors/antigravity";
import { CLI_LOGIN } from "@/lib/collectors/cli-login";
import { collectClaude, collectClaudeFable } from "@/lib/collectors/claude";
import { collectCodex } from "@/lib/collectors/codex";
import { collectCopilot } from "@/lib/collectors/copilot";
import { collectCursor } from "@/lib/collectors/cursor";
import { collectDeepSeek } from "@/lib/collectors/deepseek";
import { collectElevenLabs } from "@/lib/collectors/elevenlabs";
import { collectGrok } from "@/lib/collectors/grok";
import { collectGrokSub } from "@/lib/collectors/grok-sub";
import { describeHealth, isProblem } from "@/lib/collectors/health";
import { CollectorError, redactValues, sanitizeError, toCollectorError } from "@/lib/collectors/http";
import { collectKimi, collectKimiApi } from "@/lib/collectors/kimi";
import { collectOllama } from "@/lib/collectors/ollama";
import { collectOpenAI } from "@/lib/collectors/openai";
import { collectOpencode } from "@/lib/collectors/opencode";
import { collectOpenRouter } from "@/lib/collectors/openrouter";
import { credentialsInUse, failureDelay, fingerprints } from "@/lib/collectors/schedule";
import type { AdapterResult, AdapterStatus } from "@/lib/collectors/types";
import { collectZai } from "@/lib/collectors/zai";
import { recordHistory } from "@/lib/history";
import { applyCollectorWindows, isEnabledFeed } from "@/lib/quotas";
import { type Reading, reportedStatus, withReporters } from "@/lib/reporters";
import { readStore, writeStore } from "@/lib/store";
import type { CollectorProviderStatus, CollectorRunLog, CollectorStatus, FeedSource, Store } from "@/lib/types";

export const COLLECT_STALE_MS = 3 * 60 * 1000;

const PROVIDERS: { id: FeedSource; label: string; run: () => Promise<AdapterResult> }[] = [
  { id: "openai", label: "OpenAI", run: collectOpenAI },
  { id: "anthropic", label: "Claude API", run: collectAnthropic },
  { id: "claude", label: "Claude", run: collectClaude },
  { id: "claude-fable", label: "Claude Fable", run: collectClaudeFable },
  { id: "codex", label: "Codex", run: collectCodex },
  { id: "opencode", label: "OpenCode Go", run: collectOpencode },
  { id: "kimi", label: "Kimi Code", run: collectKimi },
  { id: "kimi-api", label: "Kimi API", run: collectKimiApi },
  { id: "zai", label: "Z.ai", run: collectZai },
  { id: "cursor", label: "Cursor", run: collectCursor },
  { id: "grok", label: "Grok", run: collectGrok },
  { id: "grok-sub", label: "SuperGrok", run: collectGrokSub },
  { id: "antigravity", label: "Antigravity Gemini", run: collectAntigravity },
  { id: "antigravity-3p", label: "Antigravity partner models", run: collectAntigravityPartner },
  { id: "ollama", label: "Ollama Cloud", run: collectOllama },
  { id: "elevenlabs", label: "ElevenLabs", run: collectElevenLabs },
  { id: "copilot", label: "GitHub Copilot", run: () => collectCopilot() },
  { id: "openrouter", label: "OpenRouter", run: collectOpenRouter },
  { id: "deepseek", label: "DeepSeek", run: collectDeepSeek },
];

type Provider = (typeof PROVIDERS)[number];

/** No provider may take longer than this. Above the slowest one's own limit (agy: 15 s plus two kill graces). */
export const RUN_TIMEOUT_MS = 25_000;
/** Readings that are in wait at most this long for slower providers, then they are shown without them. */
export const PARTIAL_WAIT_MS = 1500;
/** A CLI that keeps rewriting its login file must not make us call the vendor each time. */
const LOGIN_RETRY_MS = 15_000;

/** What the scheduler remembers per provider. In memory only: a restart tries everything once. */
type Slot = {
  status: CollectorProviderStatus;
  /** Consecutive failures, for the backoff. */
  failures: number;
  /** Not run by a poll before this, unless its credentials change. */
  nextAt: number;
  startedAt: number;
  /** The credentials and login file the last run started with. */
  config: string | null;
  login: string | null;
  /** Settles when the run's result is in the store. */
  running: Promise<void> | null;
};

type Outcome = { status: AdapterStatus; result: AdapterResult | null; retryAfterMs?: number };
type Finished = Outcome & { entry: Provider; startedAt: number; forced: boolean; done: () => void; fail: (err: unknown) => void };

function idleStatus(entry: Provider, detail: string): CollectorProviderStatus {
  return { id: entry.id, label: entry.label, state: "skipped", detail, code: "unknown", title: `${entry.label} has not been checked yet`, fix: [] };
}

const slots = new Map<FeedSource, Slot>(
  PROVIDERS.map((entry) => [
    entry.id,
    {
      status: idleStatus(entry, "Not collected yet."),
      failures: 0,
      nextAt: 0,
      startedAt: 0,
      config: null,
      login: null,
      running: null,
    },
  ]),
);
/** When results last landed. Null before the first, and while demo mode is on. */
let lastAt: number | null = null;

export function getCollectorStatus(): CollectorStatus {
  return { lastAt, staleAfterMs: COLLECT_STALE_MS, providers: PROVIDERS.map((entry) => slots.get(entry.id)!.status) };
}

export function isCollectorSource(id: string): id is FeedSource {
  return PROVIDERS.some((entry) => entry.id === id);
}

async function safeRun(entry: Provider): Promise<Outcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      entry.run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new CollectorError(`No result after ${RUN_TIMEOUT_MS / 1000} seconds`, undefined, { code: "network" })),
          RUN_TIMEOUT_MS,
        );
      }),
    ]);
    return { status: result.status, result };
  } catch (thrown) {
    const err = toCollectorError(thrown);
    return {
      status: { state: "error", detail: err.message, code: err.code, title: err.title, fix: err.fix },
      result: null,
      retryAfterMs: err.retryAfterMs,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** A feed switched off at /config must not talk to its vendor at all. */
function disabledSources(store: Store): Set<FeedSource> {
  return new Set(
    store.feeds.flatMap((feed) =>
      feed.source && !isEnabledFeed(feed) ? [feed.source] : [],
    ),
  );
}

/** An adapter's own words completed with the code, the title and the fix, and with no credential in them. */
function publicStatus(entry: Provider, status: AdapterStatus, secrets: string[], envKey?: string): CollectorProviderStatus {
  let code = status.code ?? (status.state === "ok" ? "ok" : status.state === "error" ? "unknown" : "not-configured");
  // A 401 means the login ran out where there is no key to reject.
  if (code === "key-rejected" && CLI_LOGIN[entry.id]) code = "login-expired";
  const words = describeHealth(entry.id, entry.label, code, envKey);
  const clean = (text: string) => redactValues(status.state === "ok" ? text : sanitizeError(text), secrets);
  return {
    id: entry.id,
    label: entry.label,
    state: status.state,
    detail: clean(status.detail),
    code,
    title: status.title ? clean(status.title) : words.title,
    fix: status.fix ?? words.fix,
  };
}

/**
 * The problem log after one result. `since` marks the start of the unbroken run of failures, whatever their
 * causes, so one network hiccup does not make a key that was revoked on Monday look like news.
 */
export function nextHealthLog(
  health: CollectorRunLog["health"],
  log: CollectorRunLog | undefined,
  id: FeedSource,
  code: CollectorProviderStatus["code"],
  now: number,
): NonNullable<CollectorRunLog["health"]> {
  const { [id]: previous, ...others } = health ?? {};
  if (!isProblem(code)) return others;
  const okAt = log?.okAt?.[id];
  // A store from before this log existed: runs went on after the last good one, so it was failing already.
  const failingAlready = log !== undefined && !log.health && okAt !== undefined && log.lastRunAt - okAt > COLLECT_STALE_MS;
  return { ...others, [id]: { code, since: previous?.since ?? (failingAlready ? okAt : now) } };
}

let finished: Finished[] = [];
let active = 0;
let partialTimer: ReturnType<typeof setTimeout> | undefined;
let flushes: Promise<void> = Promise.resolve();

/** Queues a result. The last one running lands them all; slower ones hold the rest up only briefly. */
function finish(item: Finished) {
  finished.push(item);
  active -= 1;
  if (active === 0) flushSoon();
  else partialTimer ??= setTimeout(flushSoon, PARTIAL_WAIT_MS);
}

function flushSoon() {
  clearTimeout(partialTimer);
  partialTimer = undefined;
  const items = finished;
  finished = [];
  if (items.length > 0) flushes = flushes.then(() => flush(items));
}

async function flush(items: Finished[]): Promise<void> {
  // Still marked as running until its next turn is known, or a poll would start it again meanwhile.
  const release = () => items.forEach(({ entry }) => (slots.get(entry.id)!.running = null));
  try {
    await land(items);
    release();
    for (const item of items) item.done();
  } catch (err) {
    // The store could not be written. The readings are lost; the next round tries again.
    release();
    for (const item of items) {
      slots.get(item.entry.id)!.nextAt = Date.now() + COLLECT_STALE_MS;
      item.fail(err);
    }
  }
}

/** Writes readings to the store, publishes the statuses, then records history and sends alerts. */
async function land(items: Finished[]): Promise<void> {
  const { values, envKey } = await credentialsInUse();
  const own = items.map((item) => publicStatus(item.entry, item.status, values, envKey(item.entry.id)));
  const reported = await withReporters(own);
  const results = items.map((item, i) => ({ ...item, status: reported[i] }));
  const patches = results.flatMap(({ result }) =>
    result?.windows && result.feedId ? [{ feedId: result.feedId, windows: result.windows, at: result.readAt }] : [],
  );
  // What this host read itself: a reporter's readings were dated when they arrived.
  const okNow = own.flatMap((status) => (status.state === "ok" ? [status.id] : []));
  const now = Date.now();

  const written = await writeStore((store) => {
    const log = store.collectors;
    // A reporter may have sent a newer reading while this host was collecting; the newest one stays.
    const beaten = new Set<string>(
      patches.flatMap(({ feedId, at }) => (at !== undefined && at < (log?.okAt[feedId as FeedSource] ?? 0) ? [feedId] : [])),
    );
    const patched = patches
      .filter((patch) => !beaten.has(patch.feedId))
      .reduce((next, patch) => applyCollectorWindows(next, patch.feedId, patch.windows, now), store);
    const readHere = okNow.filter((id) => !beaten.has(id));
    const via = Object.entries(log?.via ?? {}).filter(([id]) => !readHere.includes(id as FeedSource));
    const health = results.reduce(
      (next, { status }) => nextHealthLog(next, log, status.id, status.code, now),
      log?.health ?? {},
    );
    return {
      ...patched,
      collectors: {
        firstRunAt: log?.firstRunAt ?? now,
        lastRunAt: now,
        okAt: { ...log?.okAt, ...Object.fromEntries(readHere.map((id) => [id, now])) },
        health,
        ...(via.length ? { via: Object.fromEntries(via) } : {}),
      },
    };
  });

  // Demo was switched on while the vendors were answering: the readings are kept, but no alert
  // goes out and the status reads paused, as it will on every poll from here.
  if (written.demo) {
    pauseForDemo();
    return;
  }

  for (const { status, startedAt, forced, retryAfterMs } of results) {
    const slot = slots.get(status.id)!;
    const failing = isProblem(status.code);
    // Pressing "check now" a few times must not push the next automatic try out.
    slot.failures = failing ? (forced ? Math.max(1, slot.failures) : slot.failures + 1) : 0;
    // Measured from the start, so providers that began together stay in one round.
    slot.nextAt = failing ? now + failureDelay(status.code, slot.failures, retryAfterMs) : startedAt + COLLECT_STALE_MS;
    const okAt = written.collectors?.okAt[status.id];
    const since = written.collectors?.health?.[status.id]?.since;
    slot.status = {
      ...status,
      checkedAt: now,
      ...(okAt !== undefined ? { lastOkAt: okAt } : {}),
      ...(failing ? { since: since ?? now, nextTryAt: slot.nextAt } : {}),
    };
  }
  lastAt = now;

  // The feeds just read, plus manual ones, so their history shows the rollover to zero too.
  const read = new Set<string>(patches.map((patch) => patch.feedId));
  await recordHistory(written, now, (feed) => !feed.source || feed.source === "manual" || read.has(feed.source));

  // Never let a webhook (or a store hiccup) turn a finished collect into a failed request.
  try {
    await notifyAlerts(now, getCollectorStatus().providers);
  } catch {
    // Intentionally ignored.
  }
}

/**
 * Stores readings another computer sent, the same way a collection stores its
 * own: windows, staleness, history and alerts. The newest reading of a source
 * wins, whichever side took it. Returns why any were not used: "off" (the feed
 * is switched off or removed) or "older" (a newer reading is already shown).
 */
export async function storeReported(
  reporter: { id: string; name: string },
  readings: Reading[],
  now = Date.now(),
): Promise<{ source: FeedSource; reason: "off" | "older" }[]> {
  let ignored: { source: FeedSource; reason: "off" | "older" }[] = [];
  let used: Reading[] = [];
  const written = await writeStore((store) => {
    ignored = [];
    used = [];
    for (const reading of readings) {
      const feed = store.feeds.find((f) => f.source === reading.source);
      if (!feed || !isEnabledFeed(feed)) ignored.push({ source: reading.source, reason: "off" });
      else if (reading.at < (store.collectors?.okAt[reading.source] ?? 0)) ignored.push({ source: reading.source, reason: "older" });
      else used.push(reading);
    }
    if (used.length === 0) return store;
    const patched = used.reduce((next, r) => applyCollectorWindows(next, r.source, r.windows, r.at), store);
    const log = store.collectors;
    return {
      ...patched,
      collectors: {
        firstRunAt: log?.firstRunAt ?? now,
        lastRunAt: log?.lastRunAt ?? now,
        okAt: { ...log?.okAt, ...Object.fromEntries(used.map((r) => [r.source, r.at])) },
        health: used.reduce((next, r) => nextHealthLog(next, log, r.source, "ok", now), log?.health ?? {}),
        via: { ...log?.via, ...Object.fromEntries(used.map((r) => [r.source, { id: reporter.id, name: reporter.name }])) },
      },
    };
  });
  if (used.length === 0 || written.demo) return ignored;

  const sources = new Set(used.map((r) => r.source));
  await recordHistory(written, now, (feed) => feed.source !== undefined && sources.has(feed.source));
  try {
    await notifyAlerts(now);
  } catch {
    // Best effort, as after a collection.
  }
  // The change shows now rather than after the next collection.
  for (const { source, at } of used) {
    const slot = slots.get(source);
    if (!slot) continue;
    slot.status = { ...reportedStatus(slot.status, reporter.name), checkedAt: now, lastOkAt: at };
    // Back to regular checks, which also notice when the reports stop.
    slot.failures = 0;
    slot.nextAt = Math.min(slot.nextAt, now + COLLECT_STALE_MS);
  }
  return ignored;
}

/** Forgets that a revoked reporter supplied the latest readings. The readings themselves age out as usual. */
export async function forgetReporter(id: string): Promise<void> {
  const from = (store: Store) => Object.entries(store.collectors?.via ?? {});
  if (!from(await readStore()).some(([, v]) => v.id === id)) return;
  await writeStore((store) => {
    if (!store.collectors) return store;
    const kept = from(store).filter(([, v]) => v.id !== id);
    return { ...store, collectors: { ...store.collectors, via: kept.length ? Object.fromEntries(kept) : undefined } };
  });
}

export const DEMO_PAUSED_DETAIL = "Demo mode is on: collectors are paused.";

/**
 * Demo mode shows synthetic data, so it must not call any vendor (or fire alerts) behind it.
 * lastAt stays null and everything is due, so the first poll after demo is switched off collects straight away.
 */
function pauseForDemo(): CollectorStatus {
  lastAt = null;
  for (const entry of PROVIDERS) {
    const slot = slots.get(entry.id)!;
    slot.nextAt = 0;
    slot.status = {
      ...idleStatus(entry, DEMO_PAUSED_DETAIL),
      code: "paused",
      title: "Paused while demo mode is on",
      fix: [{ text: "Switch demo mode off to read real usage again.", href: "/config#display", linkLabel: "Open display settings" }],
    };
  }
  return getCollectorStatus();
}

/** Starts one provider. The caller has checked that it is not running. */
function start(entry: Provider, print: { config: string; login: string }, enabled: boolean, forced: boolean): Promise<void> {
  const slot = slots.get(entry.id)!;
  const startedAt = Date.now();
  // A different key or login starts with a clean record.
  if (slot.config !== print.config || slot.login !== print.login) slot.failures = 0;
  Object.assign(slot, { ...print, startedAt });
  active += 1;
  const landed = new Promise<void>((done, fail) => {
    const off: Outcome = { status: { state: "skipped", code: "off", detail: "Feed disabled in /config." }, result: null };
    void (enabled ? safeRun(entry) : Promise.resolve(off)).then((outcome) => finish({ ...outcome, entry, startedAt, forced, done, fail }));
  });
  // Polls do not wait for it, so nobody may be listening when it fails.
  landed.catch(() => {});
  slot.running = landed;
  return landed;
}

/**
 * Runs the providers that are due: healthy ones every COLLECT_STALE_MS, failing ones less and less often
 * (failureDelay), and any whose key, opt-in or CLI login changed at once.
 *
 * `force` is the user asking: it ignores every delay. `source` limits the run to one provider.
 * `wait: false` returns the last known status, except before the first result.
 */
export async function maybeCollect(opts?: { force?: boolean; wait?: boolean; source?: FeedSource }): Promise<CollectorStatus> {
  const prints = await fingerprints(PROVIDERS.map((entry) => entry.id));
  // Read last, so a collect queued just before demo was switched on stays quiet too.
  const store = await readStore();
  if (store.demo) return pauseForDemo();
  const disabled = disabledSources(store);
  const now = Date.now();

  const waits: Promise<void>[] = [];
  for (const entry of PROVIDERS) {
    if (opts?.source && entry.id !== opts.source) continue;
    const slot = slots.get(entry.id)!;
    const enabled = !disabled.has(entry.id);
    const { config, login } = prints.get(entry.id)!;
    const print = { config: `${enabled}:${config}`, login };
    const reconfigured = slot.config !== print.config;
    const newLogin = slot.login !== login && isProblem(slot.status.code) && now - slot.startedAt >= LOGIN_RETRY_MS;
    if (slot.running) {
      // A test of a key that was saved while the old one was still being tried.
      const again = opts?.force && (reconfigured || slot.login !== login);
      waits.push(again ? slot.running.then(async () => void (await maybeCollect({ force: true, source: entry.id }))) : slot.running);
    } else if (opts?.force || reconfigured || newLogin || now >= slot.nextAt) {
      waits.push(start(entry, print, enabled, opts?.force === true));
    }
  }
  if (opts?.wait === false && lastAt !== null) return getCollectorStatus();
  await Promise.all(waits);
  return getCollectorStatus();
}
