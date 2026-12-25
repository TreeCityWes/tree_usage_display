/** What an overlay says about a feed, and when a change is worth a callout. Pure. */

import { etaParts } from "@/lib/faces/plain-words";
import { hhmm } from "@/lib/phone-chrome";
import { alertLevel } from "@/lib/quotas";
import { dialWindow, isIdle } from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed, DevicePayload, DeviceWindow } from "@/lib/types";

const DEFAULT_WA = 70;
const DEFAULT_CA = 90;

const WINDOW_LABEL: Record<string, string> = { H: "Hour", D: "Day", W: "Week", M: "Month", "5H": "5-hour", BAL: "Balance" };
const WINDOW_LIMIT: Record<string, string> = { H: "Hourly", D: "Daily", W: "Weekly", M: "Monthly" };

export const windowLabel = (code: string) => WINDOW_LABEL[code] ?? code;

/** A countdown in viewer's words: `2d 4h`, `3h 5m`, `12m`. */
export function countdown(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m >= 1440) return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
  if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${m}m`;
}

export type LinkInfo = {
  /** The server stopped answering, or stopped letting this page read. */
  offline: boolean;
  /** Server clock of the last good reading, `HH:MM:SS`. */
  readAt?: string;
  demo?: boolean;
};

export type Reading = {
  id: string;
  name: string;
  wa: number;
  ca: number;
  /** The fullest window; undefined while waiting or when every window is idle. */
  main?: DeviceWindow;
  others: DeviceWindow[];
  level: AlertLevel;
  /** Old numbers, for whatever reason: drawn without level colours. */
  muted: boolean;
  /** One short line: when the main window resets, or why the numbers are old. */
  note: string;
  /** The same with the window's code, where nothing else names the window: `5H resets in 2h 36m`. */
  codedNote: string;
  /** When the plan runs out at the current pace, if before the reset. */
  eta?: string;
};

function agoText(age: number): string {
  if (age < 60) return `${Math.max(1, age)}m ago`;
  return age < 1440 ? `${Math.floor(age / 60)}h ago` : `${Math.floor(age / 1440)}d ago`;
}

export function readFeed(feed: DeviceFeed, link: LinkInfo): Reading {
  const main = dialWindow(feed);
  const muted = link.offline || feed.st === 1;
  let note = "";
  if (feed.w.length === 0) note = "No reading yet";
  else if (link.offline) note = link.readAt ? `Last read ${hhmm(link.readAt)}` : "Last reading";
  else if (feed.st === 1) note = feed.age === undefined ? "Not updating" : `Last read ${agoText(feed.age)}`;
  else if (link.demo) note = "Sample numbers";
  else if (!main) note = "Idle";
  else if (main.k !== "BAL" && typeof main.r === "number") note = main.r < 1 ? "Resets now" : `Resets in ${countdown(main.r)}`;
  const full = !muted && !link.demo ? etaParts(feed.eta) : null;
  return {
    id: feed.id,
    name: feed.n,
    wa: feed.wa ?? DEFAULT_WA,
    ca: feed.ca ?? DEFAULT_CA,
    main,
    others: feed.w.filter((w) => w !== main),
    level: main ? main.lv : "ok",
    muted,
    note,
    codedNote: main ? note.replace(/^Resets/, `${main.k} resets`) : note,
    ...(full ? { eta: `${full.window ? `${windowLabel(full.window)} full` : "Full"} around ${[full.day, full.clock, full.half].filter(Boolean).join(" ")}` } : {}),
  };
}

export type Callout = { feedId: string; kind: "warn" | "crit" | "reset"; text: string };

const RANK = { ok: 0, warn: 1, crit: 2 } as const;
/** A fall smaller than this is a correction by the provider, not a reset worth telling viewers about. */
const RESET_DROP = 5;

/**
 * What happened between two payloads: at most one callout per feed, the most
 * serious one. Stale readings never raise one, nor does a switch to or from
 * demo numbers.
 */
export function callouts(prev: DevicePayload | null, next: DevicePayload): Callout[] {
  if (!prev || prev.demo !== next.demo) return [];
  const out: Callout[] = [];
  for (const feed of next.f) {
    const before = prev.f.find((f) => f.id === feed.id);
    if (!before || before.st === 1 || feed.st === 1 || feed.g === 1) continue;
    let best: Callout | null = null;
    let score = 0;
    const offer = (c: Callout, s: number) => {
      if (s > score) [best, score] = [c, s];
    };
    for (const w of feed.w) {
      const was = before.w.find((b) => b.k === w.k);
      if (!was || isIdle(was)) continue;
      // The threshold it crossed, not `lv`: that also turns on a forecast.
      const [warnAt, critAt] = [feed.wa ?? DEFAULT_WA, feed.ca ?? DEFAULT_CA];
      const level = alertLevel(w.p, warnAt, critAt);
      if (!isIdle(w) && level !== "ok" && RANK[level] > RANK[alertLevel(was.p, warnAt, critAt)]) {
        const at = level === "crit" ? critAt : warnAt;
        const text = w.p >= 100 ? `${windowLabel(w.k)} limit reached` : `${windowLabel(w.k)} passed ${at}%`;
        offer({ feedId: feed.id, kind: level, text }, level === "crit" ? 3 : 2);
      } else if (w.k !== "BAL" && was.p - w.p >= RESET_DROP && (isIdle(w) || (w.r ?? 0) > (was.r ?? 0) + 1)) {
        offer({ feedId: feed.id, kind: "reset", text: `${WINDOW_LIMIT[w.k] ?? windowLabel(w.k)} limit reset` }, 1);
      }
    }
    if (best) out.push(best);
  }
  return out;
}
