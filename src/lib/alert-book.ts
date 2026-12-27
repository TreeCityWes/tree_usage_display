import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AlertEvent, AlertLogEntry, AlertMessage } from "@/lib/alert-message";
import { dataDir } from "@/lib/store";
import type { WindowKey } from "@/lib/types";

/**
 * What alerting remembers between runs, in STORE_DIR/alerts.json: the last
 * reading of each window (to see resets), alerts held through quiet hours,
 * deliveries to retry, and the log. Server only. The level each feed was last
 * at stays in store.json (`Store.alerts`), where it has always been.
 *
 * Losing this file costs the log and one round of reset detection, nothing
 * else, so an unreadable one is replaced rather than reported.
 */

export const ALERTS_FILE = "alerts.json";
export const ALERT_LOG_MAX = 50;
const HELD_MAX = 50;
const RETRY_MAX = 20;

export type WindowMark = {
  /** Meter label; a different one is a different meter. */
  c: string;
  /** Reset time, epoch ms. */
  r: number;
  /** Percent used. */
  p: number;
  t: number;
  /** 1 = the last run saw it drop early; the next one decides whether that was real. */
  q?: 1;
};

export type FeedMarks = {
  /** Watched without a gap since. */
  since: number;
  /** Last warning, for its own hourly limit. */
  warnedAt?: number;
  /** Last level event logged while no destination was set up. */
  notedAt?: number;
  stale?: true;
  /** It has been critical and not back to normal since, so an all-clear is due however slowly it eases. */
  crit?: true;
  windows: Partial<Record<WindowKey, WindowMark>>;
};

export type AlertMarks = { checkedAt: number; feeds: Record<string, FeedMarks> };

/** A delivery that failed at one destination while another got the message. */
export type AlertRetry = { key: string; destination: string; logId: string; message: AlertMessage };

export type TelegramMarks = { weekly?: string; morning?: string; evening?: string; warnings: Record<string, number> };

export type AlertBook = {
  telegram?: TelegramMarks;
  marks?: AlertMarks;
  held: AlertEvent[];
  retries: AlertRetry[];
  /** Newest first. */
  log: AlertLogEntry[];
};

const EMPTY: AlertBook = { held: [], retries: [], log: [] };

let cache: { file: string; book: AlertBook } | null = null;
let chain: Promise<unknown> = Promise.resolve();

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const listOf = <T>(value: unknown, sound: (item: Record<string, unknown>) => boolean): T[] =>
  Array.isArray(value) ? (value.filter((item) => isObject(item) && sound(item)) as T[]) : [];

function soundMarks(value: unknown): AlertMarks | undefined {
  if (!isObject(value) || typeof value.checkedAt !== "number" || !isObject(value.feeds)) return undefined;
  const feeds = Object.entries(value.feeds).filter(
    ([, feed]) => isObject(feed) && typeof feed.since === "number" && isObject(feed.windows) && Object.values(feed.windows).every(isObject),
  );
  return { checkedAt: value.checkedAt, feeds: Object.fromEntries(feeds) as AlertMarks["feeds"] };
}

function soundBook(raw: unknown): AlertBook {
  if (!isObject(raw)) return EMPTY;
  const isEvent = (e: Record<string, unknown>) => typeof e.kind === "string" && typeof e.label === "string" && typeof e.at === "number";
  const marks = soundMarks(raw.marks);
  const t = raw.telegram;
  const telegram = isObject(t) && isObject(t.warnings) ? {
    weekly: typeof t.weekly === "string" ? t.weekly : undefined,
    morning: typeof t.morning === "string" ? t.morning : undefined,
    evening: typeof t.evening === "string" ? t.evening : undefined,
    warnings: Object.fromEntries(Object.entries(t.warnings).filter(([, at]) => typeof at === "number")) as Record<string, number>,
  } : undefined;
  return {
    ...(telegram ? { telegram } : {}),
    ...(marks ? { marks } : {}),
    held: listOf<AlertEvent>(raw.held, isEvent),
    retries: listOf<AlertRetry>(
      raw.retries,
      (r) => typeof r.key === "string" && typeof r.destination === "string" && isObject(r.message) && Array.isArray(r.message.items) && Array.isArray(r.message.events),
    ),
    log: listOf<AlertLogEntry>(
      raw.log,
      (e) => typeof e.id === "string" && typeof e.at === "number" && typeof e.title === "string" && Array.isArray(e.items) && Array.isArray(e.results),
    ),
  };
}

export async function readBook(): Promise<AlertBook> {
  const file = path.join(dataDir(), ALERTS_FILE);
  if (cache?.file === file) return cache.book;
  const book = await readFile(file, "utf8").then(
    (text) => soundBook(JSON.parse(text)),
    () => EMPTY,
  ).catch(() => EMPTY);
  cache = { file, book };
  return book;
}

let warned = false;

/**
 * Applies `change` and saves. Kept in memory even when the disk refuses, so a
 * full disk cannot make the same alert go out on every run.
 */
export function updateBook(change: (book: AlertBook) => AlertBook): Promise<AlertBook> {
  const run = chain.then(async () => {
    const next = change(await readBook());
    const book: AlertBook = {
      ...next,
      held: next.held.slice(-HELD_MAX),
      retries: next.retries.slice(-RETRY_MAX),
      log: next.log.slice(0, ALERT_LOG_MAX),
    };
    const file = path.join(dataDir(), ALERTS_FILE);
    cache = { file, book };
    try {
      await mkdir(dataDir(), { recursive: true });
      // Messages carry usage numbers, so the file is private like secrets.json.
      await writeFile(`${file}.tmp`, JSON.stringify(book), { mode: 0o600 });
      await rename(`${file}.tmp`, file);
      warned = false;
    } catch (error) {
      if (!warned) console.error(`Could not save ${ALERTS_FILE}: ${(error as NodeJS.ErrnoException).code ?? "unknown error"}`);
      warned = true;
    }
    return book;
  });
  chain = run.catch(() => undefined);
  return run;
}
