import { WINDOW_CODE, windowMs } from "@/lib/window-duration";
import { WINDOW_KEYS, type AlertLevel, type FeedSnapshot, type FeedSource, type WindowKey, type WindowSnapshot } from "@/lib/types";

/**
 * What the percentages mean: will a limit last until it resets, and which plan
 * to use next. Pure; times are worded in the local zone of whoever calls it.
 *
 * Two estimates exist. One fits the last half hour of readings (projectFullAt
 * in quotas.ts) and arrives here as `window.fullAt`; when it is present it wins,
 * except that in a window longer than a day it only speaks for the next few hours
 * (BURST_REACH). Otherwise the average since the window started is used. Anything neither can
 * support is "unknown". The screens' "OUT ~3:40PM" is this module's own answer
 * (`feedForecast`), so no screen can be calmer than the dashboard, or name
 * another time.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Below this share of the window, an average says nothing yet. */
export const TOO_EARLY = 0.05;
/** Up to this share it is only a rough guess, and with under ROUGH_PCT used it is still nothing: 8% in the first minutes is no trend. */
export const ROUGH = 0.15;
const ROUGH_PCT = 20;
/**
 * How far ahead half an hour of use says anything about a window longer than a
 * day. Nobody works through the night at that rate: on recorded weekly limits it
 * overshot nearly every time, by several times the error of the average.
 */
export const BURST_REACH = 3 * HOUR;
/** A projection this high is close enough to the limit to say so. */
export const TIGHT_PCT = 90;
/** With less than this left in any window, a plan is nearly out. */
export const NEARLY_OUT_PCT = 10;

export type OutlookLevel = AlertLevel | "unknown";
export type Confidence = "high" | "medium" | "low" | "none";
export type OutlookState =
  /** Projected to reach the reset with something left. */
  | "lasts"
  /** Projected to hit 100% before the reset. */
  | "runs-out"
  /** At 100% now. */
  | "used-up"
  /** A prepaid balance: it has no window, so no pace. */
  | "balance"
  /** The provider has no meter running. */
  | "idle"
  /** The window only just reset. */
  | "too-early"
  /** No fresh reading, no known length or no known reset. `reason` says which. */
  | "unknown";

export type WindowOutlook = {
  key: WindowKey;
  code: string;
  /** "weekly limit", "5-hour limit", "balance". */
  name: string;
  state: OutlookState;
  /**
   * How worried to be. A projection, not the reading: 75% used an hour before
   * the reset is "ok". A critical reading is never less than "warn".
   */
  level: OutlookLevel;
  confidence: Confidence;
  /** Percent used now; null without a reading. */
  pct: number | null;
  /** Share of the window gone, 0 to 1. */
  elapsed: number | null;
  /** Percent used minus percent of time gone: above 0 is ahead of an even pace. */
  pace: number | null;
  /** Percent used at the reset if the rate holds. May exceed 100. */
  projected: number | null;
  /** When it reaches 100%, only if that is before the reset. */
  runsOutAt: number | null;
  resetAt: number | null;
  /** What the projection rests on: the last half hour, or the average since the window started. */
  basis: "recent" | "average" | null;
  /** Why the state is "unknown", as a clause: "the provider gives no reset time". */
  reason?: string;
};

export type FeedOutlook = {
  feedId: string;
  /** The window that decides how the feed is doing; null when nothing is metered. */
  binding: WindowOutlook | null;
  /** Every metered window, shortest first. */
  windows: WindowOutlook[];
  /** The worst level of any window. */
  level: OutlookLevel;
  sentence: string;
};

export type Suggestion = {
  feedId: string;
  label: string;
  /** "ready", "low" (under NEARLY_OUT_PCT left) or "out" (at the limit). Listed in that order. */
  status: "ready" | "low" | "out";
  /** What is left right now, percent, of the limit the reason names. */
  left: number;
  /** That limit in a word or two: "weekly", "5-hour", "Claude’s weekly". Empty when none is running. */
  limit: string;
  /** Share left divided by share of time left, in the tightest window: 1 is an even pace, 2 is twice what is needed. */
  spare: number;
  /** Going faster than the limit allows for: less left than an even pace needs, only just lasting, or on course to run out. */
  tight: boolean;
  /** On course to run out: the last resort among the ready ones. */
  runsOut: boolean;
  /** A large share will probably go unused at a reset that is near. */
  expiring: boolean;
  reason: string;
};

export type Summary = { level: OutlookLevel; sentence: string };

export type UpcomingReset = {
  feedId: string;
  label: string;
  color: string;
  key: WindowKey;
  code: string;
  name: string;
  at: number;
  /** Percent used now; null when the feed is stale. */
  pct: number | null;
  /** Projected percent at the reset, when there is a projection. */
  projected: number | null;
};

const NAMES: Record<string, string> = {
  H: "hourly limit",
  "5H": "5-hour limit",
  D: "daily limit",
  W: "weekly limit",
  M: "monthly limit",
  BAL: "balance",
};

export function limitName(code: string): string {
  return NAMES[code] ?? `${code} limit`;
}

/** The same day and time one calendar month earlier (the last day of a shorter month). */
function monthBefore(at: number): number {
  const d = new Date(at);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, days));
  return d.getTime();
}

/** When the window that ends at `resetAt` began, or null for a label whose length nobody knows. */
export function windowStart(key: WindowKey, code: string, resetAt: number): number | null {
  // Every monthly meter follows calendar months, so 30 days would be up to 10% off in February.
  if (code === "M") return monthBefore(resetAt);
  if (code === "5H" || code === "W" || code === WINDOW_CODE[key]) return resetAt - windowMs(key, code);
  return null;
}

/** Even share of the remaining quota until local midnight or the next reset.
 * Keep each meter independent. A point of a weekly pool is not a point of a monthly pool.
 */
export function dailyBudget(feed: FeedSnapshot, w: WindowSnapshot, now: number) {
  if (!feed.enabled || !feed.configured || feed.ghost || feed.stale || feed.unit !== "%" ||
      !w.metered || w.idle || w.noReset || !["D", "W", "M", "3M", "6M", "1Y"].includes(w.code) ||
      !Number.isFinite(w.resetAt) || w.resetAt <= now || !Number.isFinite(w.pct) || w.pct < 0) return null;
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const until = Math.min(midnight.getTime(), w.resetAt);
  const left = Math.round(w.pct) >= 100 ? 0 : 100 - w.pct;
  const points = left * ((until - now) / (w.resetAt - now));
  return { points, target: Math.min(100, w.pct + points), resetsToday: w.resetAt < midnight.getTime() };
}

export function dailyBudgetText(budget: NonNullable<ReturnType<typeof dailyBudget>>) {
  if (budget.points === 0) return "No quota left until reset";
  const amount = Math.floor(budget.points * 10) / 10;
  const points = amount === 0 ? "Under 0.1 points" : amount === 1 ? "1 point" : amount + " points";
  if (budget.resetsToday) return points + " left until reset";
  return points + " more today · aim for " + Math.floor(budget.target * 10) / 10 + "% used by midnight";
}

// ---- Words

const FEW = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

/** "45 minutes", "an hour", "five hours", "two days", "12 days". Rounded to the nearest. */
export function durationWords(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  if (minutes < 60) return minutes === 1 ? "a minute" : `${minutes} minutes`;
  const hours = Math.round(ms / HOUR);
  if (hours < 36) return hours === 1 ? "an hour" : `${FEW[hours] ?? hours} hours`;
  const days = Math.round(ms / DAY);
  return `${FEW[days] ?? days} days`;
}

/** "3 PM", "3:40 PM". */
export function clockWords(at: number): string {
  const d = new Date(at);
  const hour = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12;
  const minutes = d.getMinutes();
  return `${hour}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""} ${d.getHours() < 12 ? "AM" : "PM"}`;
}

/** Calendar days from `now` to `at` in local time; a clock change does not shift it. */
function daysAway(at: number, now: number): number {
  const a = new Date(at);
  const b = new Date(now);
  return Math.round(
    (Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()) - Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())) / DAY,
  );
}

/** "" today, else "tomorrow ", "Friday ", "January 3 ". Weekday names only while they are unambiguous. */
function dayWords(at: number, now: number): string {
  const days = daysAway(at, now);
  if (days === 0) return "";
  if (days === 1) return "tomorrow ";
  if (days === -1) return "yesterday ";
  if (days > 1 && days < 7) return `${new Date(at).toLocaleDateString("en-US", { weekday: "long" })} `;
  return `${new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric" })} `;
}

/** A known moment: "at 3:40 PM", "Friday at 3 PM". */
export function whenWords(at: number, now: number): string {
  const minute = Math.round(at / MINUTE) * MINUTE;
  return `${dayWords(minute, now)}at ${clockWords(minute)}`;
}

/** An estimate: "around 3:40 PM" today, "Friday around 3 PM" later on. */
export function aroundWords(at: number, now: number): string {
  // Cut to the minute like formatEta, so today's time is the one on the screens.
  if (daysAway(at, now) === 0) return `around ${clockWords(at)}`;
  const d = new Date(at);
  const past = (d.getMinutes() * 60 + d.getSeconds()) * 1000 + d.getMilliseconds();
  const hour = at - past + (past >= 30 * MINUTE ? HOUR : 0);
  const day = dayWords(at, now).trim();
  // "Friday around 12 AM" could be either night.
  if (daysAway(hour, at) !== 0) return day === "tomorrow" ? "late tomorrow" : `late ${day}`;
  if (new Date(hour).getHours() === 0) return `early ${day}`;
  return `${day} around ${clockWords(hour)}`;
}

const pctWords = (pct: number) => (pct > 0 && pct < 1 ? "under 1%" : `${Math.round(pct)}%`);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// ---- One window

const RANK: Record<OutlookLevel, number> = { unknown: 0, ok: 1, warn: 2, crit: 3 };
const worse = (a: OutlookLevel, b: OutlookLevel) => (RANK[b] > RANK[a] ? b : a);

/** `now` may be later than the snapshot, so a page can keep the outlook current between polls. */
export function windowOutlook(feed: FeedSnapshot, window: WindowSnapshot, now: number): WindowOutlook {
  const { key, code } = window;
  const base: WindowOutlook = {
    key,
    code,
    name: limitName(code),
    state: "unknown",
    level: "unknown",
    confidence: "none",
    pct: null,
    elapsed: null,
    pace: null,
    projected: null,
    runsOutAt: null,
    resetAt: null,
    basis: null,
  };
  const unknown = (reason: string, more: Partial<WindowOutlook> = {}) => ({ ...base, ...more, reason });

  if (!window.metered) return unknown("the provider does not report it");
  const balance = code === "BAL";
  const resetAt = balance || window.idle || window.noReset ? null : window.resetAt;
  if (feed.stale) {
    return unknown("there is no fresh reading", { resetAt: resetAt !== null && resetAt > now ? resetAt : null });
  }
  if (window.idle) return { ...base, state: "idle", level: "ok", pct: 0 };

  const pct = window.pct;
  // A critical reading stays at least a warning, however soon it resets.
  const floor: OutlookLevel = window.level === "crit" ? "warn" : "ok";
  // The screens print whole percents, so what they show as 100% is used up here too.
  const usedUp = Math.round(pct) >= 100;

  if (resetAt !== null && resetAt <= now) return unknown("it was due to reset and no newer reading has arrived");
  const start = resetAt === null ? null : windowStart(key, code, resetAt);
  const length = start === null || resetAt === null ? null : resetAt - start;
  const reach = length !== null && length > DAY ? BURST_REACH : Infinity;
  const recent = window.fullAt !== undefined && window.fullAt > now && window.fullAt - now <= reach ? window.fullAt : null;

  if (usedUp) return { ...base, state: "used-up", level: "crit", confidence: "high", pct, resetAt };
  if (balance) {
    return { ...base, state: "balance", level: window.level, pct, ...(recent ? { runsOutAt: recent, basis: "recent", confidence: "low" } : {}) };
  }

  const elapsed = start === null || length === null ? null : Math.min(1, Math.max(0, (now - start) / length));
  const known = { pct, elapsed, pace: elapsed === null ? null : pct - elapsed * 100, resetAt };
  const enough = elapsed !== null && elapsed >= (pct < ROUGH_PCT ? ROUGH : TOO_EARLY);
  const average = enough ? pct / elapsed : null;

  if (recent !== null) {
    const agrees = average !== null && average >= 100;
    const confidence = !agrees || elapsed === null ? "low" : elapsed >= 0.4 ? "high" : "medium";
    return {
      ...base,
      ...known,
      state: "runs-out",
      level: runOutLevel(recent, resetAt, length, confidence, now),
      confidence,
      projected: resetAt === null ? null : pct + ((100 - pct) * (resetAt - now)) / (recent - now),
      runsOutAt: recent,
      basis: "recent",
    };
  }
  if (resetAt === null) return unknown("the provider gives no reset time", { ...known, level: floor === "ok" ? "unknown" : floor });
  if (elapsed === null || start === null) {
    return unknown("the length of this window is not known", { ...known, level: floor === "ok" ? "unknown" : floor });
  }
  // Much used in no time is worth a look, even without a projection.
  if (average === null) return { ...base, ...known, state: "too-early", level: window.level === "ok" ? "ok" : "warn" };

  const confidence: Confidence = elapsed < ROUGH ? "low" : elapsed < 0.4 ? "medium" : "high";
  const shared = { ...base, ...known, confidence, projected: average, basis: "average" as const };
  if (average > 100) {
    const runsOutAt = start + (now - start) * (100 / pct);
    return { ...shared, state: "runs-out", level: worse(runOutLevel(runsOutAt, resetAt, length, confidence, now), floor), runsOutAt };
  }
  return { ...shared, state: "lasts", level: worse(average >= TIGHT_PCT ? "warn" : "ok", floor) };
}

/** Critical when the estimate is sound, it happens within a day, and at least a tenth of the window would be spent locked out. */
function runOutLevel(at: number, resetAt: number | null, length: number | null, confidence: Confidence, now: number): OutlookLevel {
  if (confidence === "low" || resetAt === null || length === null || at - now >= DAY) return "warn";
  return (resetAt - at) / length >= 0.1 ? "crit" : "warn";
}

/**
 * Whether this window's run-out can carry a time. "rough" is an average over the
 * first part of a window: worth a mention, too early for a promise. Null when it
 * is not running out. Every page takes its answer from here, so none can say
 * "nothing in sight" beside another's "may run out".
 */
export function runOutKind(w: WindowOutlook | null): "sound" | "rough" | null {
  if (!w || w.state === "used-up" || w.runsOutAt === null) return null;
  return w.basis === "average" && w.confidence === "low" ? "rough" : "sound";
}

/** The feeds that stop you: on course to run out and perhaps running out, soonest first, then those already out, first back first. */
export function runOuts<T extends { outlook: FeedOutlook }>(list: T[]): { soon: T[]; rough: T[]; out: T[] } {
  const at = (key: "runsOutAt" | "resetAt") => (a: T, b: T) => (a.outlook.binding?.[key] ?? Infinity) - (b.outlook.binding?.[key] ?? Infinity) || 0;
  // Nearly full with its time only just started: no run-out can be worked out yet, but nobody should call it safe.
  const highEarly = (w: WindowOutlook | null) => w?.state === "too-early" && w.level !== "ok";
  const soon = list.filter(({ outlook }) => runOutKind(outlook.binding) === "sound").sort(at("runsOutAt"));
  const rough = list.filter(({ outlook }) => runOutKind(outlook.binding) === "rough" || highEarly(outlook.binding)).sort(at("runsOutAt"));
  return { soon, rough, out: list.filter(({ outlook }) => outlook.binding?.state === "used-up").sort(at("resetAt")) };
}

/** What to colour a window: the worse of how full it is and how it is going, so its bar and its badge never disagree. */
export function windowTone(window: WindowSnapshot, outlook: WindowOutlook): AlertLevel {
  const tone = worse(window.level, outlook.level);
  return tone === "unknown" ? "ok" : tone;
}

/** The same for a screen. A rough guess stays off it, since no screen has the room to say "perhaps". */
export function screenTone(feed: FeedSnapshot, window: WindowSnapshot, now: number): AlertLevel {
  const outlook = windowOutlook(feed, window, now);
  return runOutKind(outlook) === "rough" ? window.level : windowTone(window, outlook);
}

/** When this window runs out, if it does before its reset and the estimate can carry a time. */
export function windowRunOut(feed: FeedSnapshot, window: WindowSnapshot, now: number): number | null {
  const outlook = windowOutlook(feed, window, now);
  return runOutKind(outlook) === "sound" ? outlook.runsOutAt : null;
}

// ---- One feed

const STATE_RANK: Record<OutlookState, number> = {
  "used-up": 0,
  "runs-out": 1,
  lasts: 2,
  "too-early": 2,
  balance: 3,
  unknown: 4,
  idle: 5,
};

/** Most limiting first. */
function byLimit(a: WindowOutlook, b: WindowOutlook): number {
  const rank = STATE_RANK[a.state] - STATE_RANK[b.state];
  if (rank !== 0) return rank;
  // Used up twice: the later reset is when it works again.
  if (a.state === "used-up") return (b.resetAt ?? Infinity) - (a.resetAt ?? Infinity) || 0;
  if (a.state === "runs-out") {
    // The first to stop you leads, whichever way it was worked out. Rough guesses come last.
    const rough = (w: WindowOutlook) => Number(runOutKind(w) === "rough");
    if (rough(a) !== rough(b)) return rough(a) - rough(b);
    return (a.runsOutAt ?? 0) - (b.runsOutAt ?? 0);
  }
  return (b.projected ?? b.pct ?? 0) - (a.projected ?? a.pct ?? 0);
}

function sentenceFor(feed: FeedSnapshot, w: WindowOutlook, now: number): string {
  const reset = w.resetAt === null ? null : whenWords(w.resetAt, now);
  switch (w.state) {
    case "used-up":
      if (w.code === "BAL") return "The balance is used up.";
      return reset ? `The ${w.name} is used up until it resets ${reset}.` : `The ${w.name} is used up.`;
    case "runs-out": {
      const at = aroundWords(w.runsOutAt ?? now, now);
      if (runOutKind(w) === "rough") return `If this pace holds, the ${w.name} runs out ${at}, but it is too soon to be sure.`;
      const pace = w.basis === "recent" ? "At the current rate" : "At this pace";
      if (w.resetAt === null) return `${pace} the ${w.name} runs out ${at}.`;
      const early = w.resetAt - (w.runsOutAt ?? now);
      return `${pace} the ${w.name} runs out ${at}, ${early < 5 * MINUTE ? "just" : durationWords(early)} before it resets.`;
    }
    case "lasts":
      if (w.pct === 0) return `Nothing of the ${w.name} is used yet, and it resets ${reset}.`;
      return `At this pace the ${w.name} ${(w.projected ?? 0) >= TIGHT_PCT ? "only just lasts" : "lasts"}, with about ${pctWords(w.projected ?? 0)} used when it resets ${reset}.`;
    case "too-early":
      return (w.pct ?? 0) >= 10
        ? `${pctWords(w.pct ?? 0)} of the ${w.name} is used already, and it has only just started over.`
        : `The ${w.name} has only just started over, so it is too early to judge the pace.`;
    case "balance":
      return w.runsOutAt === null
        ? `${pctWords(100 - (w.pct ?? 0))} of the balance is left, and a balance never resets.`
        : `At the current rate the balance runs out ${aroundWords(w.runsOutAt, now)}.`;
    case "idle":
      return `The ${w.name} is not running and starts with your next use.`;
    default:
      if (feed.stale) {
        return feed.checkedAt === undefined
          ? "It has not reported yet, so the pace is unknown."
          : `The last reading came ${whenWords(feed.checkedAt, now).replace(/^at /, "today at ")}, so the pace is unknown.`;
      }
      return w.pct === null
        ? `The state of the ${w.name} is unknown because ${w.reason}.`
        : `${pctWords(w.pct)} of the ${w.name} is used, but the pace is unknown because ${w.reason}.`;
  }
}

export function feedOutlook(feed: FeedSnapshot, now: number): FeedOutlook {
  const windows = WINDOW_KEYS.filter((key) => feed.windows[key].metered).map((key) => windowOutlook(feed, feed.windows[key], now));
  const none = (sentence: string): FeedOutlook => ({ feedId: feed.id, binding: null, windows, level: "unknown", sentence });
  if (!feed.enabled) return none("This feed is turned off.");
  if (!feed.configured) return none("This feed is not connected yet.");
  if (windows.length === 0) return none("Waiting for the first reading.");
  const [binding, ...others] = [...windows].sort(byLimit);
  // Another limit that runs out as well is news: waiting for the first to reset does not help then.
  const next = binding.state === "used-up" || runOutKind(binding) === "sound" ? others.find((w) => runOutKind(w) === "sound") : undefined;
  const also = next ? ` The ${next.name} runs out too, ${aroundWords(next.runsOutAt!, now)}.` : "";
  return {
    feedId: feed.id,
    binding,
    windows,
    level: windows.reduce<OutlookLevel>((level, w) => worse(level, w.level), "unknown"),
    sentence: sentenceFor(feed, binding, now) + also,
  };
}

/**
 * What every screen shows of the outlook. `runOut` is the window that stops this feed, and when; null while it
 * lasts, or is too early to say. `level` is the badge's colour, null when there is no badge to colour: "warn"
 * without a run-out means a limit that only just lasts.
 */
export function feedForecast(feed: FeedSnapshot, now: number): { runOut: { at: number; code: string } | null; level: "warn" | "crit" | null } {
  const { binding, level } = feedOutlook({ ...feed, enabled: true, configured: true }, now);
  if (!binding) return { runOut: null, level: null };
  const runs = binding.runsOutAt !== null && runOutKind(binding) === "sound";
  const shown = runs || binding.state === "used-up" ? binding.level : binding.state === "lasts" ? level : null;
  return {
    runOut: runs ? { at: binding.runsOutAt!, code: binding.code } : null,
    level: shown === "warn" || shown === "crit" ? shown : null,
  };
}

// ---- The roster

/** Fable's limit sits inside the Claude plan, so Claude's own limits hold it back too. */
const INSIDE: Partial<Record<FeedSource, FeedSource>> = { "claude-fable": "claude" };

const usable = (feed: FeedSnapshot) => feed.enabled && feed.configured && !feed.ghost;

type Room = { w: WindowOutlook; owner: string | null; left: number; timeLeft: number | null; spare: number };

/** What each running window leaves, tightest first. Null without a single reading. */
function roomIn(feed: FeedSnapshot, feeds: FeedSnapshot[], now: number): Room[] | null {
  const outer = feed.source && INSIDE[feed.source];
  const plan = outer ? feeds.find((f) => f.source === outer && f.enabled && f.configured && !f.stale) : undefined;
  const own = feedOutlook(feed, now).windows.map((w) => ({ w, owner: null as string | null }));
  const all = [...own, ...(plan ? feedOutlook(plan, now).windows.map((w) => ({ w, owner: plan.label })) : [])];
  const known = all.filter(({ w }) => w.code !== "BAL" && w.pct !== null);
  if (!known.some(({ owner }) => owner === null)) return null;
  return known
    .filter(({ w }) => w.state !== "idle")
    .map(({ w, owner }) => {
      const left = Math.max(0, 100 - (w.pct ?? 0));
      const timeLeft = w.elapsed === null ? null : 1 - w.elapsed;
      // Without a known reset, count on having to stretch it over a whole window.
      return { w, owner, left: w.state === "used-up" ? 0 : left, timeLeft, spare: Math.min(MAX_SPARE, left / 100 / Math.max(timeLeft ?? 1, 0.01)) };
    })
    .sort((a, b) => a.spare - b.spare);
}

/** Past this, more spare share is no further reason to pick a plan. */
const MAX_SPARE = 4;
/** "1.4×": how much faster than an even pace a plan can go. The ranking caps it, so the cap reads as "or more". */
export const spareText = (spare: number) => (spare >= MAX_SPARE ? `${MAX_SPARE}×+` : `${spare.toFixed(1)}×`);
/** The same as advice, which cannot be read as the speed you are going now. */
export const spareAdvice = (spare: number) => (Number(spare.toFixed(1)) >= 1 ? `room for ${spareText(spare)}` : `slow to ${spareText(spare)}`);
/** Below this, a limit is being used faster than it allows for. 1 would call every even pace tight. */
const TIGHT_SPARE = 0.9;

/** A long window about to reset with a lot left over, which short windows never are. */
function goesUnused({ w, left, timeLeft }: Room, now: number): number | null {
  if (w.resetAt === null || timeLeft === null || left < 30) return null;
  const length = (w.resetAt - now) / Math.max(timeLeft, 1e-6);
  if (length < DAY - MINUTE || w.resetAt - now > Math.min(length * 0.25, 3 * DAY)) return null;
  const unused = 100 - (w.projected ?? w.pct ?? 0);
  return unused >= 25 ? unused : null;
}

/**
 * Subscriptions to use next, best first: the ones with the most share left for
 * the time left in their tightest window, so capacity that would expire is spent
 * first. Plans that only just last come after the ones with room, plans on course to run out after those, and
 * plans that are nearly or fully out follow. Balances and API feeds are
 * paid by use, so they are never suggested.
 */
export function bestToUse(feeds: FeedSnapshot[], now: number): Suggestion[] {
  const order = { ready: 0, low: 1, out: 2 };
  return feeds
    .filter((feed) => usable(feed) && !feed.stale && feed.group === "sub")
    .flatMap((feed): Suggestion[] => {
      const rooms = roomIn(feed, feeds, now);
      if (!rooms) return [];
      const base = { feedId: feed.id, label: feed.label };
      if (rooms.length === 0) {
        return [{ ...base, status: "ready", left: 100, limit: "", spare: MAX_SPARE, tight: false, runsOut: false, expiring: false, reason: "No limit is running, so all of it is available." }];
      }
      const named = ({ w, owner }: Room) => (owner ? `${owner}’s ${w.name}` : `the ${w.name}`);
      const out = rooms.filter((r) => r.w.state === "used-up").sort((a, b) => byLimit(a.w, b.w))[0];
      const fullest = [...rooms].sort((a, b) => a.left - b.left)[0];
      const tight = rooms[0];
      const stops = rooms.filter((r) => runOutKind(r.w) === "sound").sort((a, b) => (a.w.runsOutAt ?? 0) - (b.w.runsOutAt ?? 0))[0];
      /** The number and the limit it belongs to always come from the same place as the sentence. */
      const of = (r: Room) => ({ left: r.left, limit: `${r.owner ? `${r.owner}’s ` : ""}${r.w.name.replace(/ limit$/, "")}` });
      // What the badge calls Tight is not ready to be leaned on.
      const barely = rooms.find((r) => r.w.state === "lasts" && (r.w.projected ?? 0) >= TIGHT_PCT);
      const shared = { ...base, spare: tight.spare, tight: tight.spare < TIGHT_SPARE || stops !== undefined || barely !== undefined, runsOut: stops !== undefined };
      const until = (r: Room) => (r.w.resetAt === null ? "" : ` until it resets ${whenWords(r.w.resetAt, now)}`);
      if (out) return [{ ...shared, ...of(out), status: "out", expiring: false, reason: `${capital(named(out))} is used up${until(out)}.` }];
      if (fullest.left < NEARLY_OUT_PCT) {
        return [{ ...shared, ...of(fullest), status: "low", expiring: false, reason: stops
          ? `Only ${pctWords(fullest.left)} of ${named(fullest)} is left, and ${stops === fullest ? "it" : named(stops)} runs out ${aroundWords(stops.w.runsOutAt ?? now, now)}.`
          : `Only ${pctWords(fullest.left)} of ${named(fullest)} is left${until(fullest)}.` }];
      }
      const lost = rooms.map((r) => ({ r, unused: goesUnused(r, now) })).filter((l) => l.unused !== null).sort((a, b) => (b.unused ?? 0) - (a.unused ?? 0))[0];
      // Not worth pushing when another limit is in the way.
      if (lost && !shared.tight && tight.spare >= 1 && lost.r.w.resetAt !== null) {
        return [{
          ...shared,
          ...of(lost.r),
          status: "ready",
          expiring: true,
          reason: `Use it or lose it: about ${pctWords(lost.unused ?? 0)} of ${named(lost.r)} would go unused when it resets ${whenWords(lost.r.w.resetAt, now)}.`,
        }];
      }
      if (stops) {
        const reason = `${pctWords(stops.left)} of ${named(stops)} is left, but at ${stops.w.basis === "recent" ? "the current rate" : "this pace"} it runs out ${aroundWords(stops.w.runsOutAt ?? now, now)}.`;
        return [{ ...shared, ...of(stops), status: "ready", expiring: false, reason }];
      }
      if (barely) {
        return [{ ...shared, ...of(barely), status: "ready", expiring: false, reason: `${pctWords(barely.left)} of ${named(barely)} is left, and at this pace it only just lasts${until(barely)}.` }];
      }
      const span = tight.w.resetAt === null ? "" : ` for the next ${durationWords(tight.w.resetAt - now).replace(/^an? /, "")}`;
      const text = `${pctWords(tight.left)} of ${named(tight)} is left${span}`;
      return [{ ...shared, ...of(tight), status: "ready", expiring: false, reason: shared.tight && span ? `${text}, less than an even pace needs.` : `${text}.` }];
    })
    .sort((a, b) => order[a.status] - order[b.status] || Number(a.runsOut) - Number(b.runsOut) || Number(a.tight) - Number(b.tight) || b.spare - a.spare || b.left - a.left);
}

/** One sentence for the whole roster, worst news first. Ghosted, disabled and unconnected feeds do not count. */
export function summary(feeds: FeedSnapshot[], now: number): Summary {
  const roster = feeds.filter(usable).map((feed) => ({ feed, outlook: feedOutlook(feed, now) }));
  if (roster.length === 0) return { level: "unknown", sentence: "No feeds are connected yet." };
  const known = roster.filter(({ outlook }) => outlook.binding && outlook.binding.state !== "unknown");
  if (known.length === 0) return { level: "unknown", sentence: "Nothing has reported recently, so there is no way to tell how you are doing." };

  const silent = roster.length - known.length;
  const unknownNote = silent === 0 ? "" : silent === 1 ? `, and ${roster.find((r) => !known.includes(r))?.feed.label} cannot be judged` : `, and ${FEW[silent] ?? silent} feeds cannot be judged`;
  // A balance running down has a time too.
  const { soon, rough, out } = runOuts(known);
  /** Whether these can be called safe: too early to judge is not. */
  const safe = (some: typeof known) => some.every(({ outlook }) => outlook.windows.every((w) => w.state === "lasts" || w.state === "idle"));
  const level = known.reduce<OutlookLevel>((l, { outlook }) => worse(l, outlook.level), "ok");

  if (out.length > 0) {
    // The first to come back is the useful one to name.
    const next = out[0];
    const { resetAt } = next.outlook.binding!;
    const back = resetAt === null ? "" : whenWords(resetAt, now);
    const lead = out.length === 1
      ? `${next.feed.label} is used up${back && ` until it resets ${back}`}`
      : `${capital(FEW[out.length] ?? String(out.length))} feeds are used up${back && `, and ${next.feed.label} is back first, ${back}`}`;
    const tail = soon.length === 0 ? "" : soon.length === 1 ? `, and ${soon[0].feed.label} is on course to run out` : `, and ${FEW[soon.length] ?? soon.length} more are on course to run out`;
    return { level, sentence: `${lead}${tail}.` };
  }
  if (soon.length > 0) {
    const first = soon[0];
    const when = aroundWords(first.outlook.binding!.runsOutAt!, now);
    const lead = soon.length === 1
      ? `${first.feed.label} is on course to run out ${when}`
      : `${capital(FEW[soon.length] ?? String(soon.length))} feeds are on course to run out before they reset: ${first.feed.label} first, ${when}`;
    const rest = known.filter((r) => !soon.includes(r));
    const tail = soon.length === 1 && rest.length > 0 && !silent && safe(rest) ? "; everything else lasts" : "";
    return { level, sentence: `${lead}${tail}.` };
  }
  if (rough.length > 0) {
    const who = rough.length === 1 ? rough[0].feed.label : `${capital(FEW[rough.length] ?? String(rough.length))} feeds`;
    return { level, sentence: `${who} may run out early, but it is too soon to be sure.` };
  }
  const tight = known.filter(({ outlook }) => outlook.level === "warn" || outlook.level === "crit");
  // Used a little fast for the time gone, but far from full: that is no alarm, and the screens show none.
  const paced = tight.filter(({ feed, outlook }) => feed.level === "ok" && outlook.binding?.state === "lasts" && outlook.binding.projected !== null);
  if (tight.length > 0 && paced.length === tight.length) {
    const { feed, outlook } = paced[0];
    const { projected, resetAt } = outlook.binding!;
    const by = resetAt === null ? "" : ` by ${daysAway(resetAt, now) === 0 ? clockWords(resetAt) : dayWords(resetAt, now).trim()}`;
    const who = paced.length === 1 ? `${feed.label} will only just last: about ${pctWords(projected!)} used${by}` : `${FEW[paced.length] ?? paced.length} feeds will only just last`;
    return { level: "ok", sentence: `Nothing is set to run out early${unknownNote}, but ${who}.` };
  }
  if (tight.length > 0) {
    const lead = tight.length === 1 ? `${tight[0].feed.label} is close to its limit` : `${capital(FEW[tight.length] ?? String(tight.length))} feeds are close to their limits`;
    return { level, sentence: `${lead}, but nothing is set to run out before it resets${unknownNote}.` };
  }
  if (!safe(known)) return { level, sentence: `Nothing is on course to run out${unknownNote}.` };
  return { level, sentence: `You are fine: every limit lasts until it resets${unknownNote}.` };
}

/** Known resets within `horizon`, soonest first. Ghosted, disabled and unconnected feeds are left out. */
export function upcomingResets(feeds: FeedSnapshot[], now: number, horizon = 7 * DAY): UpcomingReset[] {
  return feeds
    .filter(usable)
    .flatMap((feed) =>
      feedOutlook(feed, now).windows.flatMap((w): UpcomingReset[] =>
        w.resetAt === null || w.resetAt <= now || w.resetAt > now + horizon
          ? []
          : [{ feedId: feed.id, label: feed.label, color: feed.color, key: w.key, code: w.code, name: w.name, at: w.resetAt, pct: w.pct, projected: w.projected }],
      ),
    )
    .sort((a, b) => a.at - b.at);
}
