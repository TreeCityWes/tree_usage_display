/**
 * The CYD's screens outside the roster, mirrored from the firmware so the web
 * preview is the panel and not an artist's impression: which page a tap opens
 * (cyd_touch.h), the words for a lost link (cyd_link.h), the footer, and the
 * detail page's geometry (cyd_layout.h cydDetail). Panel pixels throughout.
 *
 * tests/cyd-screen.test.ts prints the same tables as cyd_touch_test.cpp and
 * cyd_link_test.cpp and checks them against firmware/tests/golden/.
 */
import { advanceClock, clockFace, type ClockFormat } from "@/lib/clock";
import { cydFaceBox, cydFaceHit, panelSize } from "@/lib/cyd-face";
import { kitFeed } from "@/lib/cyd-faces/kit";
import { numeralsStage } from "@/lib/cyd-faces/numerals";
import { cydFace } from "@/lib/faces";
import {
  CONTENT_BOTTOM_INSET,
  CYD_EDGE,
  dialWindow,
  durShort,
  durFull,
  feedStateWord,
  FEEDS_MAX,
  fitTft,
  IDLE_WORD,
  pctText,
  rosterFeedIn,
  rowTop,
  tftWidth,
  type RosterFeedIn,
} from "@/lib/roster-layout";
import type { DeviceFeed, DevicePayload } from "@/lib/types";

const tw2 = (s: string) => tftWidth(s, 2);

// ---------------------------------------------------------------- pages

/** Feeds the panel shows (MAX_FEEDS). */
export function screenFeeds(payload: DevicePayload | null): DeviceFeed[] {
  return (payload?.f ?? []).slice(0, FEEDS_MAX);
}

/** cydNextScreen: the roster, each feed, then home. One feed stays on its page. Screen 0 is the roster. */
export function cydNextScreen(screen: number, feeds: number): number {
  if (feeds === 1) return 1;
  if (feeds <= 0) return 0;
  return screen < feeds ? Math.max(0, screen) + 1 : 0;
}

/** On a feed's page the header and the feed's name (54 px) go home. */
export const TOUCH_HOME_H = 54;
/** cydTouchFooter: the footer with 8 px of slack above its rule. */
export const touchFooter = (y: number, scrH: number): boolean => y >= scrH - 25 - 8;

/** cydTouchRow: the classic roster's row at `y`, the nearest one above or below them. */
export function cydTouchRow(y: number, scrH: number, feeds: number): number {
  if (feeds <= 0) return -1;
  const n = Math.min(FEEDS_MAX, feeds);
  for (let i = n - 1; i > 0; i -= 1) if (y >= rowTop(scrH, n, i)) return i;
  return 0;
}

/** cydTouchScreen: the screen a tap at `y` opens; `feedHit` is the feed under it on the roster, or -1. */
export function cydTouchScreen(screen: number, feeds: number, y: number, scrH: number, feedHit: number): number {
  if (feeds <= 1 || touchFooter(y, scrH)) return cydNextScreen(screen, feeds);
  if (screen <= 0) return feedHit >= 0 && feedHit < feeds ? 1 + feedHit : cydNextScreen(screen, feeds);
  return y < TOUCH_HOME_H ? 0 : cydNextScreen(screen, feeds);
}

/** The screen a tap at panel pixel (x, y) opens for this payload, as handleTouch() decides it. */
export function screenAtTap(payload: DevicePayload | null, screen: number, x: number, y: number): number {
  const landscape = payload?.o === 1;
  const { h } = panelSize(landscape);
  const shown = screenFeeds(payload);
  const feeds = shown.length;
  const face = cydFace(payload?.fc);
  const stage = face === "numerals" ? numeralsStage(shown.map(kitFeed)) : -1;
  const hit =
    screen > 0 ? -1 : face === "classic" ? cydTouchRow(y, h, feeds) : cydFaceHit(face, cydFaceBox(landscape), feeds, x, y, stage);
  return cydTouchScreen(screen, feeds, y, h, hit);
}

// ---------------------------------------------------------------- a lost link

export type LinkCause = "starting" | "wifi" | "server" | "token" | "path" | "http" | "data";
/** In CYD_LINK_* order. */
export const LINK_CAUSES: readonly LinkCause[] = ["starting", "wifi", "server", "token", "path", "http", "data"];

/** cydLinkWord; `brief` is the footer's form. */
export function linkWord(cause: LinkCause, brief = false): string {
  return {
    starting: "CONNECTING",
    wifi: "NO WI-FI",
    server: "NO SERVER",
    token: "BAD TOKEN",
    path: "NOT FOUND",
    http: brief ? "ERROR" : "SERVER ERROR",
    data: "BAD REPLY",
  }[cause];
}

/** cydLinkTitle: nothing is lost before the first poll has had its chance. */
export const linkTitle = (cause: LinkCause): string => (cause === "starting" ? "STARTING" : "LINK LOST");

/** cydLinkHelp: what to do about it. */
export function linkHelp(cause: LinkCause, ssid: string, where: string, http: number): string {
  return {
    starting: `Asking ${where} for the first reading.`,
    wifi: `Cannot join ${ssid}. Check that the router is on and in range.`,
    server: `${where} does not answer. Check that the server is running.`,
    token: `The server refused this display (${http}). Check the device token in setup: hold BOOT 10 s.`,
    path: `${where} answers, but not as a usage monitor. Check the address.`,
    http: `The server answered with error ${http}. Check its log.`,
    data: "The reply was cut short or unreadable. Update the server and this display.",
  }[cause];
}

export const HELP_LINE_H = 15;
export const HELP_TAP = "Tap to try again now";
/** cydHelpBox: under the dial in portrait, the right column in landscape. */
export function helpBox(landscape: boolean): { x: number; y: number; w: number; lines: number; centred: boolean } {
  return landscape
    ? { x: 172, y: 48, w: 140, lines: 8, centred: false }
    : { x: 120, y: 232, w: 224, lines: 3, centred: true };
}

const WRAP_N = 48;
/** cydWrap in FONT2: greedy word wrap; the last line takes the rest, cut with `.`, and so is a word wider than a line. */
export function wrapTft(text: string, maxW: number, maxLines: number): string[] {
  const lines: string[] = [];
  let s = text;
  while (lines.length < maxLines) {
    s = s.replace(/^ +/, "");
    if (!s) break;
    let take = 0;
    for (let i = 1; i < WRAP_N && i <= s.length; i += 1) {
      if (i < s.length && s[i] !== " ") continue;
      if (tw2(s.slice(0, i)) > maxW) break;
      take = i;
    }
    const last = lines.length === maxLines - 1;
    if (take && (!last || take === s.length)) {
      lines.push(s.slice(0, take));
      s = s.slice(take);
    } else if (last) {
      lines.push(fitTft(s, maxW, 2, WRAP_N));
      s = "";
    } else {
      const word = s.split(" ", 1)[0];
      lines.push(fitTft(word.slice(0, WRAP_N - 1), maxW, 2, WRAP_N));
      s = s.slice(word.length);
    }
  }
  return lines;
}

// ---------------------------------------------------------------- clock

/** clockText in display_clock.h: `14:05:09`, or as the payload's `ck` asks (`2:05:09 PM`, `2:05 PM`, `14:05`). */
export function panelClock(time: string | undefined, ck: ClockFormat, elapsedMs = 0, seconds = true): string {
  const { text, suffix } = clockFace(advanceClock(time, elapsedMs), ck, !seconds);
  return suffix ? `${text} ${suffix}` : text;
}

// ---------------------------------------------------------------- footer

/** cydFooterLeft: why the link is lost, else DEMO, else AUTO while the pages turn by themselves. */
export function footerLeft(cause: LinkCause | null, demo: boolean, autoRotate: boolean): string {
  if (cause) return `${linkWord(cause, true)} >`;
  return demo ? "DEMO" : autoRotate ? "AUTO" : "";
}

const PIP_W = 6;
const PIP_GAP = 3;
export type FooterView = { pips: number; pipX: (i: number) => number; text: string; ink: "dim" | "warn" | "crit" };

/** cydFooterView: the page pips and the right-hand text. Only fresh, metered feeds that are not ghosted speak for it. */
export function footerView(payload: DevicePayload | null, offline: boolean, lastGood: string): FooterView {
  const feeds = screenFeeds(payload);
  const { w } = panelSize(payload?.o === 1);
  const fresh = feeds.filter((f) => f.w.length > 0 && f.st !== 1 && f.g !== 1);
  const crit = fresh.some((f) => f.lv === "crit" || f.ol === "crit");
  const tight = fresh.filter((f) => f.lv === "ok" && !f.eta && f.ol === "warn").length;
  const alerts = payload?.a ?? 0;
  const pips = offline || !fresh.length || feeds.length <= 1 ? 0 : Math.min(9, feeds.length + 1);
  const width = pips ? pips * PIP_W + (pips - 1) * PIP_GAP : 0;
  const x0 = Math.trunc((w - width) / 2);
  const view = { pips, pipX: (i: number) => x0 + i * (PIP_W + PIP_GAP) };
  if (offline) return { ...view, text: `LINK LOST ${lastGood}`, ink: "warn" };
  if (!fresh.length) return { ...view, text: "NO FRESH DATA", ink: "dim" };
  if (alerts <= 0) return tight ? { ...view, text: `${tight} TIGHT`, ink: "warn" } : { ...view, text: "NOMINAL", ink: "dim" };
  const words = `${alerts} ALERT${alerts === 1 ? "" : "S"}`;
  const left = pips ? x0 + width + 6 : w / 2;
  return { ...view, text: tw2(words) <= w - CYD_EDGE - left ? words : `${alerts}`, ink: crit ? "crit" : "warn" };
}

// ---------------------------------------------------------------- detail page

/** cydDetail beside CYD_DIALS: the name slot, window word, status slot and the place of the other windows. */
export function detailGeom(landscape: boolean) {
  return landscape
    ? { cx: 84, nameRight: 164, nameY4: 26, nameY2: 31, wordCy: 184, statusCy: 203, statusW: 152 }
    : { cx: 120, nameRight: 232, nameY4: 28, nameY2: 33, wordCy: 204, statusCy: 222, statusW: 224 };
}

/** The other windows' rows (portrait) or blocks (landscape): CYD_DP_* and CYD_DL_*. */
export const DETAIL_ROW = { top: 246, pitch: 24, pctRight: 76, barX: 84, barRight: 183, barH: 6, textRight: 232 } as const;
export const DETAIL_BLOCK = { x: 172, right: 312, top: 62, pitch: 60, barDy: 22, barH: 8, textDy: 36 } as const;

const WINDOW_WORDS: Record<string, string> = { H: "HOUR", "5H": "5 HOUR", D: "DAY", W: "WEEK", M: "MONTH", BAL: "BALANCE" };
/** cydWindowLabel: the full word where it fits, else the code. */
export function windowLabel(code: string, maxW = 60): string {
  const word = WINDOW_WORDS[code] ?? code;
  return tw2(word) <= maxW ? word : code;
}

/** detailNameText: FONT4 when the whole name fits its slot, else FONT2, cut. */
export function detailName(name: string, landscape: boolean): { text: string; font: 2 | 4 } {
  const slot = detailGeom(landscape).nameRight - CYD_EDGE;
  return tftWidth(name, 4) <= slot ? { text: name, font: 4 } : { text: fitTft(name, slot, 2), font: 2 };
}

export type DetailRow = { win: number; code: string; value: string; right: string; idle: boolean };
export type DetailView = {
  feed: RosterFeedIn;
  state: string;
  /** Index into the feed's windows, or -1: no live window, so the dial draws as waiting. */
  dial: number;
  /** The word under the dial, and `idle` beside it when every window is idle. */
  word: string;
  wordIdle: boolean;
  status: string;
  statusTone: "dim" | "eta";
  /** `used / limit`, only for a feed with one live window. */
  usedLimit: string;
  rows: DetailRow[];
};

const qty = (v: number): string => {
  const m = Math.abs(Math.trunc(v));
  return m < 10000 ? `${m}` : `${Math.trunc(m / 1000)}k`;
};

/** cydStateHelp: the state word, how old the last reading is, and where to look; the longest form that fits. */
export function stateHelp(state: string, age: string, maxW: number): string {
  const forms: string[] = [];
  if (state === "STALE" && age) forms.push(`${state} ${age}, see /config`, `${state} ${age}`);
  else if (state === "STALE" || state === "WAITING") forms.push(`${state}, see /config`);
  return forms.find((f) => tw2(f) <= maxW) ?? state;
}

/** Everything drawDetailScreen() prints for a feed. */
export function detailView(device: DeviceFeed, landscape: boolean): DetailView {
  const feed = rosterFeedIn(device);
  const { statusW } = detailGeom(landscape);
  const state = feedStateWord(feed);
  const dial = dialWindow(feed.w);
  const head = dial < 0 && feed.w.length ? 0 : -1;
  const order = feed.w
    .map((_, i) => i)
    .filter((i) => i !== dial && i !== head)
    .sort((a, b) => Number(feed.w[a].idle) - Number(feed.w[b].idle) || (feed.w[a].idle ? 0 : feed.w[b].pct - feed.w[a].pct))
    .slice(0, 2);
  const dw = feed.w[dial];
  const age = device.st === 1 && typeof device.age === "number" ? durShort(device.age) : "";
  const eta = (device.eta ?? "").slice(0, 17);
  let status = "";
  let tone: "dim" | "eta" = "dim";
  if (state) status = stateHelp(state, age, statusW);
  else if (eta) [status, tone] = [eta, "eta"];
  else if (dw && dw.k !== "BAL" && dw.resetMin >= 0) status = `RESET ${durFull(dw.resetMin)}`;
  else if (feed.pd) status = `${feed.pd} ${dw?.k === "BAL" ? "LEFT" : "SPENT"}`;

  let usedLimit = "";
  if (feed.w.length === 1 && dw) {
    const { u, l } = device.w[0];
    const cur = device.u === "usd" || dw.k === "BAL" ? "$" : "";
    usedLimit = `${u < 0 ? "-" : ""}${cur}${qty(u)} / ${l < 0 ? "-" : ""}${cur}${qty(Math.round(l))}`;
  }
  return {
    feed,
    state,
    dial,
    word: dw ? windowLabel(dw.k) : head >= 0 ? windowLabel(feed.w[head].k, 60 - 5 - tw2(IDLE_WORD)) : "",
    wordIdle: head >= 0,
    status: fitTft(status, statusW, 2),
    statusTone: tone,
    usedLimit: fitTft(usedLimit, landscape ? DETAIL_BLOCK.right - DETAIL_BLOCK.x : statusW, 2),
    rows: order.map((i) => {
      const w = feed.w[i];
      return {
        win: i,
        code: w.k,
        value: pctText(w.pct, w.idle, false),
        right: state || (!w.idle && w.k !== "BAL" && w.resetMin >= 0 ? durShort(w.resetMin) : ""),
        idle: w.idle,
      };
    }),
  };
}

/** The content band's bottom: H-26. */
export const contentBottom = (scrH: number): number => scrH - CONTENT_BOTTOM_INSET;
