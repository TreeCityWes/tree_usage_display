import { parseMonthlyCents } from "@/lib/subscription-price";
import { feedThresholds, isEnabledFeed, isValidHhMm, rebaseLimits } from "@/lib/quotas";
import { DEFAULT_FEEDS } from "@/lib/seed";
import { DEFAULT_FACE_KEY } from "@/lib/faces";
import { LABEL_MAX, POLL_MAX_MS, POLL_MIN_MS, put, SHORT_MAX, TITLE_MAX } from "@/lib/backup";
import { dropMissingThemes, parseProgramme } from "@/lib/programme";
import { HEX_COLOR_RE, parseSavedThemes } from "@/lib/saved-themes";
import { SettingError } from "@/lib/setting-error";
import {
  DEFAULT_ALERT_PREFS,
  DEFAULT_CLOCK,
  nonDefault,
  parseAlertPrefs,
  parseClock,
} from "@/lib/settings";
import { isValidThemeKey } from "@/lib/theme";
import type { AlertPrefs, ClockPrefs, FeedConfig, FeedGroup, QuietHours, Store, WindowKey } from "@/lib/types";
import { clamp } from "@/lib/utils";

export function parseThemePatch(body: { theme?: unknown; customBg?: unknown; customGlow?: unknown }) {
  const theme = body.theme === undefined ? undefined : String(body.theme);
  const pick = (raw: unknown) =>
    raw === undefined ? undefined : typeof raw === "string" && HEX_COLOR_RE.test(raw.trim()) ? raw.trim().toLowerCase() : ("invalid" as const);
  const customBg = pick(body.customBg);
  const customGlow = pick(body.customGlow);
  if (customBg === "invalid" || customGlow === "invalid") return "invalid" as const;
  return { theme, customBg, customGlow };
}

type FeedPatch = {
  id?: unknown;
  label?: unknown;
  short?: unknown;
  ghost?: unknown;
  group?: unknown;
  enabled?: unknown;
  limits?: unknown;
  monthlyCents?: unknown;
  warnAt?: unknown;
  critAt?: unknown;
  color?: unknown;
};

/** The feeds in the order `raw` lists their ids; throws SettingError unless it lists each exactly once. */
function orderFeeds(feeds: FeedConfig[], raw: unknown): FeedConfig[] {
  const byId = new Map(feeds.map((feed) => [feed.id, feed]));
  const ordered = Array.isArray(raw) ? raw.flatMap((id) => byId.get(id) ?? []) : [];
  if (!Array.isArray(raw) || raw.length !== feeds.length || new Set(ordered).size !== feeds.length) {
    throw new SettingError(
      "order must list every feed id exactly once. The feeds may have changed; reload and try again.",
    );
  }
  return ordered;
}

/** Built-in feeds in their shipped order, then the user's own in the order they are in. */
function defaultOrder(feeds: FeedConfig[]): FeedConfig[] {
  const rank = (feed: FeedConfig) => {
    const i = DEFAULT_FEEDS.findIndex((item) => item.source === feed.source);
    return i < 0 ? DEFAULT_FEEDS.length : i;
  };
  return feeds.slice().sort((a, b) => rank(a) - rank(b));
}

export function parseGroup(raw: unknown): FeedGroup | null {
  return raw === "api" || raw === "sub" ? raw : null;
}

export function publicFeed(feed: FeedConfig) {
  const { warnAt, critAt } = feedThresholds(feed);
  return {
    id: feed.id,
    label: feed.label,
    short: feed.short,
    unit: feed.unit,
    color: feed.color,
    limits: feed.limits,
    ghost: feed.ghost ?? false,
    group: feed.group ?? "sub",
    enabled: isEnabledFeed(feed),
    source: feed.source ?? "manual",
    warnAt,
    critAt,
  };
}

/** Both thresholds are resolved against what is stored, so a patch may send just one. */
export function parseThresholds(patch: FeedPatch, prev: FeedConfig): { warnAt: number; critAt: number } | "invalid" | null {
  if (patch.warnAt === undefined && patch.critAt === undefined) return null;
  const stored = feedThresholds(prev);
  // Whole percents only: the screens draw thresholds as ticks beside rounded readings.
  const warnAt = patch.warnAt === undefined ? stored.warnAt : Math.round(Number(patch.warnAt));
  const critAt = patch.critAt === undefined ? stored.critAt : Math.round(Number(patch.critAt));
  const sane = (n: number) => Number.isFinite(n) && n >= 1 && n <= 100;
  if (!sane(warnAt) || !sane(critAt) || warnAt >= critAt) return "invalid";
  return { warnAt, critAt };
}

export function parseQuiet(raw: unknown): QuietHours | null | "invalid" {
  if (raw === null) return null;
  if (!raw || typeof raw !== "object") return "invalid";
  const { start, end } = raw as { start?: unknown; end?: unknown };
  if (!isValidHhMm(start) || !isValidHhMm(end)) return "invalid";
  return { start: start.trim(), end: end.trim() };
}

export function parseLimits(raw: unknown): Record<WindowKey, number> | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const hour = Number(o.hour);
  const day = Number(o.day);
  const week = Number(o.week);
  if (![hour, day, week].every((n) => Number.isFinite(n) && n > 0)) return null;
  return { hour, day, week };
}

export type ConfigPatch = {
  title?: unknown;
  feeds?: unknown;
  demo?: unknown;
  demoMode?: unknown;
  quiet?: unknown;
  orientation?: unknown;
  apiOnScreens?: unknown;
  pollIntervalMs?: unknown;
  theme?: unknown;
  customBg?: unknown;
  customGlow?: unknown;
  face?: unknown;
  savedThemes?: unknown;
  programme?: unknown;
  clock?: unknown;
  alertPrefs?: unknown;
  order?: unknown;
};

export class InvalidThresholds extends Error {}
export class UnknownFeeds extends Error {
  constructor(readonly ids: string[]) {
    super(ids.join(", "));
  }
}

export function applyConfigPatch(
  current: Store,
  body: ConfigPatch,
  themePatch: Exclude<ReturnType<typeof parseThemePatch>, "invalid">,
  quiet: QuietHours | null | undefined,
): Store {
  const patches = Array.isArray(body.feeds) ? (body.feeds as FeedPatch[]) : [];

  if (patches.length > 0) {
    const known = new Set(current.feeds.map((feed) => feed.id));
    const unknownIds = patches
      .map((patch) => (typeof patch?.id === "string" ? patch.id.trim() : ""))
      .filter((id) => id && !known.has(id));
    if (unknownIds.length > 0) throw new UnknownFeeds(unknownIds);
  }

  const next = { ...current };

  if (typeof body.title === "string") {
    const title = body.title.trim().slice(0, TITLE_MAX);
    if (title) next.title = title;
  }

  const wasDemo = Boolean(current.demo);
  const priorMode = current.demoMode ?? "showreel";
  if (typeof body.demo === "boolean") next.demo = body.demo;
  if (body.demoMode === "showreel" || body.demoMode === "full") next.demoMode = body.demoMode;
  // The showreel story is a pure function of (now - demoOrigin), so switching
  // it on (or back to showreel) restarts it at step 0 on both screens.
  const hasOrigin = typeof next.demoOrigin === "number" && next.demoOrigin > 0;
  if (next.demo && (!wasDemo || !hasOrigin || (next.demoMode ?? "showreel") !== priorMode)) {
    next.demoOrigin = Date.now();
  }
  if (quiet !== undefined) next.quiet = quiet;
  if (body.orientation === "portrait" || body.orientation === "landscape") {
    next.orientation = body.orientation;
  }
  // Stored only when off, so a default store stays as it was.
  if (body.apiOnScreens === true) delete next.apiOnScreens;
  else if (body.apiOnScreens === false) next.apiOnScreens = false;
  if (typeof body.pollIntervalMs === "number" && Number.isFinite(body.pollIntervalMs)) {
    next.pollIntervalMs = Math.round(clamp(body.pollIntervalMs, POLL_MIN_MS, POLL_MAX_MS));
  }

  // Saved themes first: `theme` and `programme` may name one from this same request.
  if (body.savedThemes !== undefined) {
    const savedThemes = parseSavedThemes(body.savedThemes);
    put(next, "savedThemes", savedThemes.length ? savedThemes : undefined);
  }
  if (themePatch.theme !== undefined && !isValidThemeKey(themePatch.theme, next.savedThemes)) {
    throw new SettingError('theme must be a preset key, "custom", or a saved theme ("saved:<id>").');
  }
  if (themePatch) {
    if (themePatch.theme !== undefined) {
      if (themePatch.theme === "phosphor" && body.customBg === undefined && body.customGlow === undefined) {
        delete next.theme;
      } else {
        next.theme = themePatch.theme;
      }
    }
    if (themePatch.customBg !== undefined) next.customBg = themePatch.customBg;
    if (themePatch.customGlow !== undefined) next.customGlow = themePatch.customGlow;
  }
  // Stored only when not classic, so a default store stays as it was.
  if (body.face === DEFAULT_FACE_KEY) delete next.face;
  else if (typeof body.face === "string") next.face = body.face;

  if (body.programme !== undefined) {
    const programme = parseProgramme(body.programme, next.savedThemes);
    put(next, "programme", programme.mode === "off" ? undefined : programme);
  }
  // clock and alertPrefs merge what is sent into what is stored; null restores the defaults.
  if (body.clock !== undefined) {
    const clock = body.clock === null ? {} : { ...current.clock, ...parseClock(body.clock) };
    put(next, "clock", nonDefault<ClockPrefs>(clock, DEFAULT_CLOCK));
  }
  if (body.alertPrefs !== undefined) {
    const prefs = body.alertPrefs === null ? {} : { ...current.alertPrefs, ...parseAlertPrefs(body.alertPrefs) };
    put(next, "alertPrefs", nonDefault<AlertPrefs>(prefs, DEFAULT_ALERT_PREFS));
  }

  if (patches.length > 0) {
    const feeds = [...current.feeds];
    for (const patch of patches) {
      const id = typeof patch?.id === "string" ? patch.id.trim() : "";
      const idx = id ? feeds.findIndex((feed) => feed.id === id) : -1;
      if (idx < 0) continue;
      const prev = feeds[idx];
      const thresholds = parseThresholds(patch, prev);
      if (thresholds === "invalid") throw new InvalidThresholds(id);
      const color = typeof patch.color === "string" ? patch.color.trim() : patch.color;
      if (color !== undefined && (typeof color !== "string" || !HEX_COLOR_RE.test(color))) {
        throw new SettingError(`The colour for ${id} must be #rrggbb hex.`);
      }
      const label = typeof patch.label === "string" ? patch.label.trim().slice(0, LABEL_MAX) : "";
      const short = typeof patch.short === "string" ? patch.short.trim() : "";
      const limits = parseLimits(patch.limits);
      feeds[idx] = {
        ...prev,
        label: label || prev.label,
        short: (short || prev.short).slice(0, SHORT_MAX).toUpperCase(),
        color: color?.toLowerCase() ?? prev.color,
        limits: limits ?? prev.limits,
        ghost: typeof patch.ghost === "boolean" ? patch.ghost : prev.ghost,
        group: parseGroup(patch.group) ?? prev.group,
        enabled: typeof patch.enabled === "boolean" ? patch.enabled : prev.enabled,
        warnAt: thresholds?.warnAt ?? prev.warnAt,
        critAt: thresholds?.critAt ?? prev.critAt,
      };
      if (patch.monthlyCents === null) delete feeds[idx].monthlyCents;
      else if (patch.monthlyCents !== undefined) {
        if (feeds[idx].group === "api") throw new SettingError("Only subscriptions have monthly prices.");
        feeds[idx].monthlyCents = parseMonthlyCents(patch.monthlyCents, prev.source);
      }
    }
    next.state = { ...current.state };
    for (const [i, feed] of feeds.entries()) {
      if (current.state[feed.id]) next.state[feed.id] = rebaseLimits(current.state[feed.id], current.feeds[i], feed);
    }
    next.feeds = feeds;
  }
  // null goes back to the automatic order.
  if (body.order === null) {
    next.feeds = defaultOrder(next.feeds);
    delete next.customOrder;
  } else if (body.order !== undefined) {
    next.feeds = orderFeeds(next.feeds, body.order);
    next.customOrder = true;
  }

  // Deleting a saved theme that is in use falls back to the default one.
  return dropMissingThemes(next);
}
