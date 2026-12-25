/**
 * A feed's reading in plain words, and how urgent it is. Pure functions shared
 * by the Almanac, Arcade and Numerals faces, checked by tests/face-plain-words.test.ts.
 */

import { dialWindow, etaTone, feedState, hasReset, isIdle } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

export type Severity = "ok" | "warn" | "crit" | "full";

/** Joins a figure to its unit so a line never breaks between them. */
const joined = (text: string) => text.replace(/ /g, "\u00a0");

/** The window a feed leads with: its fullest live one, else its first (idle), else none (waiting). */
export function headlineWindow(feed: DeviceFeed): DeviceWindow | undefined {
  return dialWindow(feed) ?? feed.w[0];
}

/** Every window but the headline one, in the feed's own order. */
export function otherWindows(feed: DeviceFeed): DeviceWindow[] {
  const head = headlineWindow(feed);
  return feed.w.filter((w) => w !== head);
}

/** The value is no longer live: the link is lost, the collector went quiet, or the feed is only tracked. */
export function isMuted(feed: DeviceFeed, offline: boolean): boolean {
  return offline || feedState(feed) !== null;
}

/** The whole percent a screen prints: never negative, never NaN. */
export function wholePct(p: number): number {
  return Number.isFinite(p) ? Math.max(0, Math.round(p)) : 0;
}

/** A window's level, with "full" once the limit itself is reached. */
export function severity(w: DeviceWindow): Severity {
  if (isIdle(w)) return "ok";
  return wholePct(w.p) >= 100 ? "full" : w.lv;
}

/**
 * Severity in words, so it never rests on colour alone. Empty when nothing needs saying. The threshold it passed
 * is named first; below both, the colour comes from the forecast, and that only just lasting is all there is to say.
 */
export function severityWords(feed: DeviceFeed, w: DeviceWindow): string {
  const level = severity(w);
  if (level === "ok" || level === "full") return level === "ok" ? "" : "Used up";
  const pct = wholePct(w.p);
  return pct >= (feed.ca ?? 90) ? "Nearly out" : pct >= (feed.wa ?? 70) ? "Getting close" : "Tight";
}

/** Minutes as `25 min`, `3 h 20 min` or `4 d 1 h`; `brief` keeps one unit (`3 h`, `4 d`). */
export function plainDuration(minutes: number, brief = false): string {
  const m = Number.isFinite(minutes) ? Math.max(0, Math.round(minutes)) : 0;
  if (m < 1) return "under a minute";
  if (brief) {
    if (m < 120) return `${m} min`;
    return m < 36 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
  }
  if (m < 60) return `${m} min`;
  const pair = (big: number, bigUnit: string, small: number, smallUnit: string) =>
    small ? `${big} ${bigUnit} ${small} ${smallUnit}` : `${big} ${bigUnit}`;
  if (m < 1440) return pair(Math.floor(m / 60), "h", m % 60, "min");
  return pair(Math.floor(m / 1440), "d", Math.floor((m % 1440) / 60), "h");
}

const WINDOW_NAMES: Record<string, string> = {
  H: "Hour",
  "5H": "5 hours",
  D: "Day",
  W: "Week",
  M: "Month",
  BAL: "Balance",
};

/** A window's label as a word: `Week`, `5 hours`, `Balance`. */
export function windowName(k: string): string {
  return WINDOW_NAMES[k] ?? k;
}

const USED: Record<string, string> = {
  H: "used this hour",
  "5H": "used of the 5-hour limit",
  D: "used today",
  W: "used this week",
  M: "used this month",
  BAL: "of the balance used",
};

const usedText = (k: string) => USED[k] ?? `used of the ${k} limit`;

export type SentenceOptions = { offline?: boolean; brief?: boolean };

/**
 * The sentence that follows a printed percent, in plain words:
 * `62%` … `used this week, resets in 3 h`. No trailing full stop.
 */
export function windowSentence(feed: DeviceFeed, w: DeviceWindow | undefined, { offline = false, brief = false }: SentenceOptions = {}): string {
  const state = feedState(feed);
  if (state === "waiting" || !w) return "Waiting for the first reading";
  if (isIdle(w)) return brief ? "Nothing used yet" : "Nothing used yet, starts with your next request";
  const used = usedText(w.k);
  if (offline) return `${used} when the link dropped`;
  if (state === "stale") return feed.age === undefined ? `${used} at the last reading` : `${used}, read ${joined(plainDuration(feed.age, true))}\u00a0ago`;
  const parts = [used];
  if (w.d) parts.push(`${w.d} ${w.k === "BAL" ? "left" : "spent"}`);
  if (hasReset(w) && w.k !== "BAL") parts.push(`${severity(w) === "full" ? "back" : "resets"} in\u00a0${joined(plainDuration(w.r, brief))}`);
  return parts.join(", ");
}

/**
 * The projection taken apart (`formatEta` in quotas.ts makes the three forms): `OUT ~3:40PM` has a
 * clock, `OUT ~TUE 5PM` the day "Tue" and a clock, `OUT ~JAN 12` only the day "Jan 12". A code in front,
 * as in `M OUT ~THU 12AM`, is the window it belongs to when that is not the fullest one. Null for other text.
 */
export function etaParts(eta: string | undefined): { day: string; clock: string; half: string; window: string } | null {
  const text = eta?.trim() ?? "";
  const window = /^(\w{1,3}) OUT /i.exec(text)?.[1] ?? "";
  const m = /^OUT ~(?:([A-Z]{3}) (?:(\d{1,2})$)?)?(?:(\d{1,2}(?::\d{2})?)\s*(AM|PM))?$/i.exec(window ? text.slice(window.length + 1) : text);
  if (!m || (!m[2] && !m[3])) return null;
  const name = m[1] ? m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase() : "";
  return { day: m[2] ? `${name} ${m[2]}` : name, clock: m[3] ?? "", half: (m[4] ?? "").toUpperCase(), window };
}

/** The projection for print, longest first: "Out at about 3:40PM", "Out about Tue 5PM", then "Out ~Tue 5PM". */
export function etaForms(eta: string): string[] {
  const p = etaParts(eta);
  if (!p) return [/^OUT NOW$/i.test(eta.trim()) ? "Out now" : eta];
  const at = [p.day, p.clock + p.half].filter(Boolean).join(" ");
  return [`${p.window ? `${windowName(p.window)} out` : "Out"} ${p.day ? "about" : "at about"} ${at}`, `${p.window ? `${p.window} out` : "Out"} ~${at}`];
}

const DAY_NAMES: Record<string, string> = { Sun: "Sunday", Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday" };

/** The run-out as the dashboard's badge says it: "Out in 50 min", "Out Sunday", "5-hour out in 2 h". Null without one. */
export function outWords(feed: DeviceFeed): { text: string; tone: "warn" | "crit" } | null {
  if (!feed.eta || feedState(feed)) return null;
  const p = etaParts(feed.eta);
  const m = feed.em;
  const day = p ? DAY_NAMES[p.day] : undefined;
  let when = "";
  if (m !== undefined && m < 60) when = `in ${Math.max(1, m)}\u00a0min`;
  else if (m !== undefined && m < 1440) when = `in ${Math.floor(m / 60)}\u00a0h`;
  else if (day) when = day;
  else if (m !== undefined) when = `in ${Math.floor(m / 1440)}\u00a0days`;
  else if (p) when = `~${[p.day, p.clock + p.half].filter(Boolean).join("\u00a0")}`;
  if (!when) return { text: etaForms(feed.eta).at(-1) ?? feed.eta, tone: etaTone(feed) };
  return { text: p?.window ? `${LIMIT_SHORT[p.window] ?? p.window} out ${when}` : `Out ${when}`, tone: etaTone(feed) };
}
const LIMIT_SHORT: Record<string, string> = { H: "Hourly", "5H": "5-hour", D: "Daily", W: "Weekly", M: "Monthly", BAL: "Balance" };

/** The run-out where a reset's time would stand, longest first: "~2:20AM", "~2AM"; "~Sun 4AM", "~Sun"; "5H ~3:40AM", "5H ~3AM". */
export function etaBare(eta: string): string[] {
  const p = etaParts(eta);
  if (!p) return [eta];
  const code = p.window ? `${p.window} ` : "";
  const clock = p.clock + p.half;
  return [[p.day, clock].filter(Boolean).join(" "), ...(p.day && clock ? [p.day] : clock.includes(":") ? [clock.replace(/:\d+/, "")] : [])].map((t) => `${code}~${t}`);
}

/** A display line that misses its room, without its first word: `RESET 3D 2H` as `3D 2H`. A window's code always stays. */
export function shortNote(text: string): string {
  return / OUT ~/.test(text) ? text.replace(" OUT ", " ") : text.slice(text.indexOf(" ") + 1);
}

const LIMIT: Record<string, string> = { H: "hourly", "5H": "5-hour", D: "daily", W: "weekly", M: "monthly" };

/** The burn-rate projection in words: `OUT ~3:40PM` reads `At this pace, out around 3:40 pm`. */
export function etaSentence(eta: string | undefined): string {
  if (!eta) return "";
  const p = etaParts(eta);
  if (!p) return eta;
  const at = [p.day, p.clock && `${p.clock}\u00a0${p.half.toLowerCase()}`].filter(Boolean).join(" ").replace(/ /g, "\u00a0");
  return `At this pace, ${p.window ? `${LIMIT[p.window] ?? p.window} limit ` : ""}out around ${at}`;
}

const LEVEL_RANK = { ok: 1, warn: 2, crit: 3 } as const;

/** Sort key, most urgent highest: used up, then about to run out (soonest first), then by level, any run-out and percent; idle, stale, tracked and waiting after them. */
function urgency(feed: DeviceFeed): number {
  const state = feedState(feed);
  const p = Math.min(998, wholePct(feed.p)) / 1000;
  if (state === "waiting") return 0;
  if (state === "tracked") return 1 + p;
  if (state === "stale") return 2 + p;
  if (feed.w.every(isIdle)) return 3;
  if (wholePct(feed.p) >= 100) return 60 + p;
  // About to run out beats merely full: the first to stop you leads, as in the dashboard's headline.
  if (feed.eta && feed.ol === "crit") return 50 + (1440 - Math.min(1440, feed.em ?? 1440)) / 1440 + p / 1e4;
  return 10 * LEVEL_RANK[feed.lv] + (feed.eta ? 2 : 0) + p;
}

/** The roster, most urgent first; equals keep the server's order. */
export function byUrgency(feeds: readonly DeviceFeed[]): DeviceFeed[] {
  return feeds
    .map((feed, i) => ({ feed, i, u: urgency(feed) }))
    .sort((a, b) => b.u - a.u || a.i - b.i)
    .map((e) => e.feed);
}
