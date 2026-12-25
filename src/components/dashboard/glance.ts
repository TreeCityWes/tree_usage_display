import { bestToUse, feedOutlook, runOutKind, runOuts, spareText, type FeedOutlook, type Suggestion, type WindowOutlook } from "@/lib/insights";
import { STALE_FEED_MS } from "@/lib/quotas";
import { ETA_AHEAD_MS } from "@/lib/showreel";
import { WINDOW_KEYS, type DevicePayload, type FeedSnapshot, type WindowKey, type WindowSnapshot } from "@/lib/types";

/** The dashboard's own decisions: what to show, in what order, in which words. Pure. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type SortKey = "order" | "urgent" | "reset";
export type Entry = { feed: FeedSnapshot; outlook: FeedOutlook };

/** On the dashboard at all: switched on, and something can feed it. */
export const isListed = (feed: FeedSnapshot) => feed.enabled && feed.configured !== false;

const LENGTH_RANK = ["H", "5H", "D", "W", "M", "BAL"];

/** Limits shortest first by their real length: a provider's monthly meter may ride in any slot. */
export function entries(feeds: FeedSnapshot[], now: number): Entry[] {
  return feeds.map((feed) => {
    const outlook = feedOutlook(feed, now);
    const windows = [...outlook.windows].sort((a, b) => LENGTH_RANK.indexOf(a.code) - LENGTH_RANK.indexOf(b.code));
    return { feed, outlook: outlook.windows.every((w) => LENGTH_RANK.includes(w.code)) ? { ...outlook, windows } : outlook };
  });
}

// ---- Words

/**
 * "12 min", "2 h 13 min", "4 d 1 h", with spaces that do not wrap. Rounded down,
 * so it never promises more time than there is.
 */
export function countdown(ms: number): string {
  return span(ms).replaceAll(" ", "\u00a0");
}

function span(ms: number): string {
  const minutes = Math.floor(ms / MINUTE);
  if (minutes < 1) return "under 1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} d ${hours % 24} h` : `${days} d`;
}

/** "just now", "3 min ago", "2 h ago", "3 d ago". */
export function ago(ms: number): string {
  if (ms < MINUTE) return "just now";
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min ago`;
  if (ms < 2 * DAY) return `${Math.floor(ms / HOUR)} h ago`;
  return `${Math.floor(ms / DAY)} d ago`;
}

const isLive = (feed: FeedSnapshot) => feed.source !== undefined && feed.source !== "manual";

/** Where the reading came from and how old it is. */
export function freshness(feed: FeedSnapshot, now: number): string {
  if (!isLive(feed)) return "Manual feed";
  if (feed.checkedAt === undefined) return "No reading yet";
  const age = ago(Math.max(0, now - feed.checkedAt));
  if (feed.from) return `Sent by ${feed.from} ${age}`;
  return feed.stale ? `Last reading ${age}` : `Checked ${age}`;
}

/** The same, only where it says something: a fresh reading is the normal case, and the header dates it for all of them. */
export function freshnessNote(feed: FeedSnapshot, now: number): string | null {
  return isLive(feed) && !feed.stale && !feed.from && feed.checkedAt !== undefined ? null : freshness(feed, now);
}

/** The screens' order, so "Your order" is the same list everywhere. Feeds no screen shows come after. */
export function screenOrder(feeds: FeedSnapshot[], device: DevicePayload): FeedSnapshot[] {
  const place = new Map(device.f.map((f, i) => [f.id, i]));
  return [...feeds].sort((a, b) => (place.get(a.id) ?? place.size) - (place.get(b.id) ?? place.size));
}

/** Balances show what is left and spending what is gone, in dollars, as on the device. Everything else is a percent. */
export function windowText(feed: FeedSnapshot, w: WindowSnapshot): string {
  if (feed.unit !== "usd" && w.code !== "BAL") return `${Math.round(w.pct)}%`;
  const value = w.code === "BAL" ? w.remaining : w.used;
  const text = value >= 100 ? `$${Math.round(value)}` : `$${value.toFixed(2)}`;
  return `${text} ${w.code === "BAL" ? "left" : "spent"}`;
}

// ---- One feed

/** The fullest running window, whose percent is the feed's on every screen. */
export function mainWindow(feed: FeedSnapshot): WindowSnapshot | null {
  const metered = WINDOW_KEYS.map((key) => feed.windows[key]).filter((w) => w.metered);
  const running = metered.filter((w) => !w.idle);
  return running.reduce<WindowSnapshot | null>((most, w) => (most && most.pct >= w.pct ? most : w), null) ?? metered[0] ?? null;
}

/** Without a connection nobody refreshes `stale`, so a reading the page has held too long is marked here. */
export function ageFeeds(feeds: FeedSnapshot[], now: number): FeedSnapshot[] {
  return feeds.map((feed) => (isLive(feed) && !feed.stale && feed.checkedAt !== undefined && now - feed.checkedAt >= STALE_FEED_MS ? { ...feed, stale: true } : feed));
}

// ---- Order

function urgency({ outlook }: Entry): number {
  const w = outlook.binding;
  if (!w) return 6;
  if (w.state === "used-up") return 0;
  if (runOutKind(w) === "sound") return 1;
  if (w.state === "unknown") return 5;
  return outlook.level === "crit" ? 2 : outlook.level === "warn" ? 3 : 4;
}

const nextReset = ({ outlook }: Entry, now: number) =>
  Math.min(...outlook.windows.map((w) => (w.resetAt !== null && w.resetAt > now ? w.resetAt : Infinity)));

/** Dimmed feeds stay last whatever the order. Ties keep the user's order. */
export function arrange(list: Entry[], sort: SortKey, now: number): Entry[] {
  return [...list].sort((a, b) => {
    const ghost = Number(a.feed.ghost) - Number(b.feed.ghost);
    if (ghost || sort === "order") return ghost;
    if (sort === "reset") return nextReset(a, now) - nextReset(b, now) || 0;
    const tier = urgency(a);
    if (tier !== urgency(b)) return tier - urgency(b);
    if (tier === 1) return (a.outlook.binding?.runsOutAt ?? 0) - (b.outlook.binding?.runsOutAt ?? 0);
    return b.feed.worstPct - a.feed.worstPct;
  });
}

export type Group = { key: "all" | "sub" | "api"; title: string | null; list: Entry[] };

/** Plans apart from feeds paid by use. One kind alone needs no heading. */
export function grouped(list: Entry[], separate: boolean): Group[] {
  const sub = list.filter(({ feed }) => feed.group !== "api");
  const api = list.filter(({ feed }) => feed.group === "api");
  if (!separate || sub.length === 0 || api.length === 0) return [{ key: "all", title: null, list }];
  return [
    { key: "sub", title: "Plans", list: sub },
    { key: "api", title: "Paid by use", list: api },
  ];
}

// ---- The two answers under the headline

export type Answer = {
  feedId: string | null;
  /** Replaces the card's own label when it answers a nearby question. */
  label?: string;
  title: string;
  /** The number that matters: "60% left", "in 1 h 13 min". */
  value?: string;
  tone: "ok" | "warn" | "crit" | "none";
  text: string;
};

const usable = ({ feed }: Entry) => !feed.ghost;

/** What to use next, in one line. */
export function nextAnswer(list: Entry[], now: number, suggestions: Suggestion[] = bestToUse(list.map((e) => e.feed), now)): Answer {
  const [best] = suggestions;
  if (!best) {
    const plans = list.some((e) => usable(e) && e.feed.group !== "api");
    return plans
      ? { feedId: null, title: "Cannot tell right now", tone: "none", text: "No plan has a fresh reading to compare." }
      : { feedId: null, title: "No plans to compare", tone: "none", text: "Feeds paid by use are never suggested." };
  }
  // The figure Insights ranks by; how much is left is in the sentence.
  const value = `${spareText(best.spare)} even pace`;
  if (best.status === "ready") {
    // The ranking puts a plan with room first, so a tight one here means none has any.
    const lead = best.tight ? (suggestions.length > 1 ? "No plan has room to spare, and this one has the most left for its time. " : "Your only plan with a reading. ") : "";
    return { feedId: best.feedId, title: best.label, value, tone: best.tight ? "warn" : "ok", text: lead + best.reason };
  }
  if (best.status === "low") return { feedId: best.feedId, title: best.label, value, tone: "crit", text: (suggestions.length > 1 ? "Every plan is nearly out. " : "") + best.reason };
  // All of them are out: the first one back is the answer.
  const back = suggestions
    .map((s) => ({ s, at: list.find((e) => e.feed.id === s.feedId)?.outlook.binding?.resetAt ?? Infinity }))
    .sort((a, b) => a.at - b.at || 0)[0];
  return {
    feedId: back.s.feedId,
    title: back.s.label,
    tone: "crit",
    text: (suggestions.length > 1 ? "Every plan is used up, and this one is back first. " : "") + back.s.reason,
    ...(back.at === Infinity ? {} : { value: `back in ${countdown(back.at - now)}` }),
  };
}

export type RunOut = { entry: Entry; window: WindowOutlook; state: "used-up" | "runs-out" | "may-run-out" };

/** The feed that stops you first: the next to run out, else one that is out already, else one that may, as in the headline. */
export function firstToRunOut(list: Entry[]): RunOut | null {
  const { soon, rough, out } = runOuts(list.filter(usable));
  const found = (entry: Entry | undefined, state: RunOut["state"]) => (entry?.outlook.binding ? { entry, window: entry.outlook.binding, state } : null);
  return found(soon[0], "runs-out") ?? found(out[0], "used-up") ?? found(rough[0], "may-run-out");
}

/** The limit that comes closest to full by its reset, among those that last. */
export function tightestLimit(list: Entry[]): { entry: Entry; window: WindowOutlook } | null {
  return list
    .filter(usable)
    .flatMap((entry) => entry.outlook.windows.filter((w) => w.state === "lasts" && w.projected !== null).map((window) => ({ entry, window })))
    .reduce<{ entry: Entry; window: WindowOutlook } | null>((most, x) => (most && most.window.projected! >= x.window.projected! ? most : x), null);
}

// ---- The browser tab

/** "94% Codex": the most urgent feed with a fresh reading. */
export function tabTitle(list: Entry[], now: number, state: "live" | "demo" | "down"): string {
  if (state === "down") return "No connection";
  const [top] = arrange(list.filter((e) => usable(e) && !e.feed.stale && mainWindow(e.feed) !== null), "urgent", now);
  const text = top ? `${Math.round(top.feed.worstPct)}% ${top.feed.label}` : list.length > 0 ? "No fresh readings" : "Set up a feed";
  return state === "demo" ? `Demo: ${text}` : text;
}

// ---- Demo mode

const KEY_OF: Record<string, WindowKey> = { "5H": "hour", H: "hour", D: "day" };

/**
 * In demo mode only the screens' payload is made up, and the snapshot's feeds
 * stay real. The dashboard then shows what the screens show, so its numbers and
 * the preview beside them agree. Every demo feed counts as a plan, or there
 * would be nothing to suggest.
 */
export function demoFeeds(device: DevicePayload, real: FeedSnapshot[], now: number): FeedSnapshot[] {
  return device.f.map((f) => {
    const known = real.find((r) => r.id === f.id);
    const blank = (key: WindowKey): WindowSnapshot => ({ key, used: 0, limit: 100, pct: 0, remaining: 100, resetAt: now, level: "ok", metered: false, code: "" });
    const windows = { hour: blank("hour"), day: blank("day"), week: blank("week") };
    // The screens name the window that fills first (Runway) or, in the story, only the climber's time.
    const full = f.rw ?? (device.do !== undefined && f.eta && f.w[0] ? { k: f.w[0].k, m: ETA_AHEAD_MS / MINUTE } : undefined);
    for (const w of f.w) {
      const wanted = KEY_OF[w.k] ?? "week";
      const key = windows[wanted].metered ? WINDOW_KEYS.find((k) => !windows[k].metered) : wanted;
      if (!key) continue;
      windows[key] = {
        key, used: w.u, limit: w.l, pct: w.p, remaining: Math.max(0, w.l - w.u), level: w.lv, metered: true, code: w.k,
        resetAt: now + (w.r ?? 0) * MINUTE,
        ...(w.i ? { idle: true } : {}),
        ...(full && full.k === w.k && full.m > 0 ? { fullAt: now + full.m * MINUTE } : {}),
        ...(w.r === undefined && !w.i ? { noReset: true as const } : {}),
      };
    }
    return {
      id: f.id, label: known?.label ?? f.n, short: f.n, unit: f.u, color: known?.color ?? "#40b4ff", windows, worstPct: f.p, level: f.lv,
      ghost: f.g === 1, group: "sub", configured: true, enabled: true, stale: f.st === 1, checkedAt: now,
      source: known?.source, warnAt: f.wa, critAt: f.ca,
    };
  });
}

