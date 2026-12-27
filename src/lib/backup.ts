import { parseMonthlyCents } from "@/lib/subscription-price";
import { findFace, isValidFaceKey } from "@/lib/faces";
import { dropMissingThemes, parseProgramme } from "@/lib/programme";
import { emptyWindows, feedThresholds, isEnabledFeed, isLiveFeed, isReservedId, isValidHhMm, rebaseLimits, uniqueId } from "@/lib/quotas";
import { HEX_COLOR_RE, parseSavedThemes } from "@/lib/saved-themes";
import { DEFAULT_FEEDS } from "@/lib/seed";
import { onlyKeys, SettingError } from "@/lib/setting-error";
import { alertPrefs, DEFAULT_ALERT_PREFS, DEFAULT_CLOCK, nonDefault, parseAlertPrefs, parseClock } from "@/lib/settings";
import { customFeedColor, DEFAULT_THEME_KEY, isValidThemeKey, THEME_ROLES } from "@/lib/theme";
import {
  WINDOW_KEYS,
  type AlertPrefs,
  type ClockPrefs,
  type FeedConfig,
  type FeedGroup,
  type FeedSource,
  type Orientation,
  type Programme,
  type QuietHours,
  type SavedTheme,
  type Store,
  type WindowKey,
} from "@/lib/types";
import { clamp } from "@/lib/utils";

/**
 * The settings backup: display settings and feed configuration as one JSON file.
 * Every field is copied by name, so nothing else in the store (usage, alert
 * state) can slip in, and credentials live in another file altogether.
 */

export const BACKUP_KIND = "ai-usage-monitor-settings";
export const BACKUP_VERSION = 1;

export const TITLE_MAX = 14;
/** Labels render in the web UI only, but an unbounded string still bloats the store. */
export const LABEL_MAX = 48;
/** The device roster paints up to 18 characters of `short`. */
export const SHORT_MAX = 18;
/** The device roster paints up to 8 characters of `unit`. */
export const UNIT_MAX = 8;
/** The device pages through 4 feeds a screen; past 32 the roster is unusable anyway. */
export const FEEDS_MAX = 32;
export const POLL_MIN_MS = 5000;
export const POLL_MAX_MS = 10_000;

export type BackupSettings = {
  title: string;
  pollIntervalMs: number;
  orientation: Orientation;
  quiet: QuietHours | null;
  apiOnScreens: boolean;
  face: string;
  theme: string;
  customBg: string | null;
  customGlow: string | null;
  savedThemes: SavedTheme[];
  programme: Programme;
  clock: Required<ClockPrefs>;
  alertPrefs: Required<AlertPrefs>;
  customOrder: boolean;
};

export type BackupFeed = {
  id: string;
  source: FeedSource;
  label: string;
  short: string;
  unit: string;
  color: string;
  limits: Record<WindowKey, number>;
  group: FeedGroup;
  enabled: boolean;
  ghost: boolean;
  monthlyCents?: number;
  warnAt: number;
  critAt: number;
};

export type Backup = {
  kind: typeof BACKUP_KIND;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  settings: BackupSettings;
  /** In roster order. */
  feeds: BackupFeed[];
};

export type BackupChange = {
  /** Stable key: "theme", "order", "feeds.claude", "feeds.claude.warnAt", "savedThemes.dusk". */
  key: string;
  kind: "changed" | "added" | "removed";
  /** What it is, for people: "Header title", "Claude: warn at". */
  label: string;
  /** Short text of the value before and after; absent on the side where it did not exist. */
  from?: string;
  to?: string;
};

const sourceOf = (feed: FeedConfig): FeedSource => feed.source ?? "manual";
const hexOr = <T>(value: string | undefined, fallback: T) => (value && HEX_COLOR_RE.test(value) ? value.toLowerCase() : fallback);

function exportFeed(feed: FeedConfig): BackupFeed {
  return {
    id: feed.id,
    source: sourceOf(feed),
    label: feed.label.slice(0, LABEL_MAX),
    short: feed.short.slice(0, SHORT_MAX),
    unit: feed.unit.slice(0, UNIT_MAX),
    color: hexOr(feed.color, customFeedColor(0)),
    limits: { hour: feed.limits.hour, day: feed.limits.day, week: feed.limits.week },
    group: feed.group ?? "sub",
    enabled: isEnabledFeed(feed),
    ghost: feed.ghost ?? false,
    ...(feed.monthlyCents !== undefined ? { monthlyCents: parseMonthlyCents(feed.monthlyCents, feed.source) } : {}),
    ...feedThresholds(feed),
  };
}

export function exportSettings(store: Store): BackupSettings {
  return {
    title: store.title.slice(0, TITLE_MAX),
    pollIntervalMs: clamp(store.pollIntervalMs, POLL_MIN_MS, POLL_MAX_MS),
    orientation: store.orientation ?? "portrait",
    quiet: store.quiet ? { start: store.quiet.start, end: store.quiet.end } : null,
    apiOnScreens: store.apiOnScreens !== false,
    face: findFace(store.face).key,
    theme: store.theme ?? DEFAULT_THEME_KEY,
    customBg: hexOr(store.customBg, null),
    customGlow: hexOr(store.customGlow, null),
    savedThemes: store.savedThemes ?? [],
    programme: store.programme ?? { mode: "off" },
    clock: { ...DEFAULT_CLOCK, ...store.clock },
    alertPrefs: alertPrefs(store),
    customOrder: store.customOrder === true,
  };
}

export function createBackup(store: Store, now: number): Backup {
  return {
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt: new Date(now).toISOString(),
    settings: exportSettings(store),
    feeds: store.feeds.map(exportFeed),
  };
}

function text(value: unknown, max: number, where: string): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed || trimmed.length > max) throw new SettingError(`${where} must be 1 to ${max} characters.`);
  return trimmed;
}

function flag(value: unknown, where: string): boolean {
  if (typeof value !== "boolean") throw new SettingError(`${where} must be true or false.`);
  return value;
}

function hex(value: unknown, where: string): string {
  if (typeof value !== "string" || !HEX_COLOR_RE.test(value)) {
    throw new SettingError(`${where} must be a #rrggbb colour.`);
  }
  return value.toLowerCase();
}

const FEED_KEYS = [
  "id", "source", "label", "short", "unit", "color", "limits", "group", "enabled", "ghost", "monthlyCents", "warnAt", "critAt",
] as const satisfies readonly (keyof BackupFeed)[];

function parseFeed(raw: unknown, index: number): BackupFeed {
  const where = `feeds[${index}]`;
  const feed = onlyKeys(raw, FEED_KEYS, where);
  const { id, source, group, warnAt, critAt } = feed;
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(id)) {
    throw new SettingError(`${where}.id must be 1 to 64 letters, digits, dots or dashes.`);
  }
  if (isReservedId(id)) throw new SettingError(`${where}.id cannot be "${id}". Choose another id.`);
  if (source !== "manual" && !DEFAULT_FEEDS.some((item) => item.source === source)) {
    throw new SettingError(`${where}.source is not a provider this server knows.`);
  }
  if (group !== "sub" && group !== "api") throw new SettingError(`${where}.group must be "sub" or "api".`);
  const limits = onlyKeys(feed.limits, WINDOW_KEYS, `${where}.limits`);
  for (const key of WINDOW_KEYS) {
    const limit = limits[key];
    if (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) {
      throw new SettingError(`${where}.limits.${key} must be a number above 0.`);
    }
  }
  const percent = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 100;
  if (!percent(warnAt) || !percent(critAt) || warnAt >= critAt) {
    throw new SettingError(`${where}: warnAt and critAt must be whole percents from 1 to 100, with warnAt below critAt.`);
  }
  return {
    id,
    source: source as FeedSource,
    ...(feed.monthlyCents !== undefined ? { monthlyCents: parseMonthlyCents(feed.monthlyCents, source as FeedSource) } : {}),
    label: text(feed.label, LABEL_MAX, `${where}.label`),
    short: text(feed.short, SHORT_MAX, `${where}.short`).toUpperCase(),
    unit: text(feed.unit, UNIT_MAX, `${where}.unit`),
    color: hex(feed.color, `${where}.color`),
    limits: { hour: limits.hour, day: limits.day, week: limits.week } as Record<WindowKey, number>,
    group,
    enabled: flag(feed.enabled, `${where}.enabled`),
    ghost: flag(feed.ghost, `${where}.ghost`),
    warnAt,
    critAt,
  };
}

function parseFeeds(raw: unknown): BackupFeed[] {
  if (!Array.isArray(raw)) throw new SettingError("The backup has no list of feeds.");
  if (raw.length > FEEDS_MAX) throw new SettingError(`The backup has more than ${FEEDS_MAX} feeds.`);
  const feeds = raw.map(parseFeed);
  const ids = new Set<string>();
  const sources = new Set<string>();
  for (const feed of feeds) {
    if (ids.has(feed.id)) throw new SettingError(`The backup lists the feed "${feed.id}" twice.`);
    ids.add(feed.id);
    if (feed.source === "manual") continue;
    if (sources.has(feed.source)) throw new SettingError(`The backup lists the provider "${feed.source}" twice.`);
    sources.add(feed.source);
  }
  return feeds;
}

/** A setting the file leaves out (an older version-1 file) keeps its current value. */
function parseSettings(raw: unknown, current: BackupSettings): BackupSettings {
  const body = onlyKeys(raw, Object.keys(current), "settings");
  const s = { ...current, ...body } as Record<keyof BackupSettings, unknown>;
  if (s.orientation !== "portrait" && s.orientation !== "landscape") {
    throw new SettingError('settings.orientation must be "portrait" or "landscape".');
  }
  const poll = s.pollIntervalMs;
  if (typeof poll !== "number" || !Number.isInteger(poll) || poll < POLL_MIN_MS || poll > POLL_MAX_MS) {
    throw new SettingError(`settings.pollIntervalMs must be a whole number from ${POLL_MIN_MS} to ${POLL_MAX_MS}.`);
  }
  let quiet: QuietHours | null = null;
  if (s.quiet !== null) {
    const { start, end } = onlyKeys(s.quiet, ["start", "end"], "settings.quiet");
    if (!isValidHhMm(start) || !isValidHhMm(end)) {
      throw new SettingError('settings.quiet needs start and end as 24-hour times like "22:00", or null.');
    }
    quiet = { start: start.trim(), end: end.trim() };
  }
  if (typeof s.face !== "string" || !isValidFaceKey(s.face)) {
    throw new SettingError("settings.face is not a display face this server knows.");
  }
  const savedThemes = parseSavedThemes(s.savedThemes);
  // Values the file leaves out may still name a theme that its list no longer has; those fall back.
  const settled = dropMissingThemes({ ...current, savedThemes });
  const theme = body.theme === undefined ? settled.theme : body.theme;
  if (typeof theme !== "string" || !isValidThemeKey(theme, savedThemes)) {
    throw new SettingError("settings.theme is neither a theme this server knows nor one saved in the backup.");
  }
  return {
    title: text(s.title, TITLE_MAX, "settings.title"),
    pollIntervalMs: poll,
    orientation: s.orientation,
    quiet,
    apiOnScreens: flag(s.apiOnScreens, "settings.apiOnScreens"),
    face: s.face,
    theme,
    customBg: s.customBg === null ? null : hex(s.customBg, "settings.customBg"),
    customGlow: s.customGlow === null ? null : hex(s.customGlow, "settings.customGlow"),
    savedThemes,
    programme: parseProgramme(body.programme === undefined ? settled.programme : body.programme, savedThemes),
    clock: { ...DEFAULT_CLOCK, ...parseClock(s.clock) },
    alertPrefs: { ...DEFAULT_ALERT_PREFS, ...parseAlertPrefs(s.alertPrefs) },
    customOrder: flag(s.customOrder, "settings.customOrder"),
  };
}

/** Sets a member, or removes it for undefined, so settings at their default leave no trace in the store. */
export function put<K extends keyof Store>(store: Store, key: K, value: Store[K] | undefined): void {
  if (value === undefined) delete (store as Partial<Store>)[key];
  else store[key] = value;
}

/**
 * The store with the backup's settings and feeds in place of its own, and what
 * that changes. Throws SettingError before anything is applied when any part of
 * the file is wrong. Usage readings stay with the feeds that remain. A provider
 * the file does not mention is kept, after the others, since provider feeds
 * cannot be deleted; a manual feed it does not mention is removed.
 */
export function restoreBackup(store: Store, raw: unknown, now: number): { store: Store; changes: BackupChange[] } {
  const file = raw as Partial<Backup> | null;
  if (!file || typeof file !== "object" || file.kind !== BACKUP_KIND) {
    throw new SettingError("This is not a settings backup from the usage monitor.");
  }
  if (file.version !== BACKUP_VERSION) {
    throw new SettingError(
      `This backup is version ${JSON.stringify(file.version)?.slice(0, 20)}; this server reads version ${BACKUP_VERSION}.`,
    );
  }
  onlyKeys(raw, ["kind", "version", "exportedAt", "settings", "feeds"], "The backup");
  const settings = parseSettings(file.settings, exportSettings(store));
  const wanted = parseFeeds(file.feeds);

  const counterpart = (feed: BackupFeed) =>
    store.feeds.find((item) =>
      feed.source === "manual" ? !isLiveFeed(item) && item.id === feed.id : item.source === feed.source,
    );
  const placed: { feed: FeedConfig; from?: FeedConfig }[] = wanted.map((feed) => {
    const from = counterpart(feed);
    return { feed: { ...feed, burnPerMinute: from?.burnPerMinute ?? 0 }, from };
  });
  for (const from of store.feeds) {
    if (!isLiveFeed(from) || placed.some((item) => item.from === from)) continue;
    placed.push({ feed: { ...from, id: uniqueId(from.id, placed.map((item) => item.feed.id)) }, from });
  }
  if (placed.length > FEEDS_MAX) {
    throw new SettingError(`Restoring this would leave ${placed.length} feeds; the limit is ${FEEDS_MAX}.`);
  }

  const next: Store = { ...store, title: settings.title, pollIntervalMs: settings.pollIntervalMs };
  next.feeds = placed.map((item) => item.feed);
  next.state = {};
  const alerts: NonNullable<Store["alerts"]> = {};
  for (const { feed, from } of placed) {
    next.state[feed.id] = from && store.state[from.id]
      ? rebaseLimits(store.state[from.id], from, feed)
      : { windows: emptyWindows(now) };
    const alert = from && store.alerts?.[from.id];
    if (alert) alerts[feed.id] = alert;
  }
  if (store.alerts) next.alerts = alerts;
  put(next, "orientation", settings.orientation === "portrait" ? undefined : settings.orientation);
  put(next, "quiet", settings.quiet ?? undefined);
  put(next, "apiOnScreens", settings.apiOnScreens ? undefined : false);
  put(next, "face", settings.face === findFace(undefined).key ? undefined : settings.face);
  put(next, "theme", settings.theme === DEFAULT_THEME_KEY ? undefined : settings.theme);
  put(next, "customBg", settings.customBg ?? undefined);
  put(next, "customGlow", settings.customGlow ?? undefined);
  put(next, "savedThemes", settings.savedThemes.length ? settings.savedThemes : undefined);
  put(next, "programme", settings.programme.mode === "off" ? undefined : settings.programme);
  put(next, "clock", nonDefault<ClockPrefs>(settings.clock, DEFAULT_CLOCK));
  put(next, "alertPrefs", nonDefault<AlertPrefs>(settings.alertPrefs, DEFAULT_ALERT_PREFS));
  put(next, "customOrder", settings.customOrder || undefined);

  return { store: next, changes: diffBackups(createBackup(store, now), createBackup(next, now)) };
}

const SETTING_LABELS: Record<Exclude<keyof BackupSettings, "savedThemes" | "customOrder" | "clock" | "alertPrefs">, string> = {
  title: "Header title",
  pollIntervalMs: "Screen refresh",
  orientation: "LCD orientation",
  quiet: "Quiet hours",
  apiOnScreens: "API feeds on screens",
  face: "Display face",
  theme: "Theme",
  customBg: "Custom background",
  customGlow: "Custom glow",
  programme: "Look programme",
};
const PREF_LABELS: Record<string, string> = {
  "clock.h12": "12-hour clock",
  "clock.hideSeconds": "Hide clock seconds",
  "alertPrefs.telegramWeekly": "Telegram weekly subscription report",
  "alertPrefs.telegramMorning": "Telegram morning budget",
  "alertPrefs.telegramEvening": "Telegram evening recap",
  "alertPrefs.telegramForecast": "Telegram forecast warnings",
  "alertPrefs.onWarn": "Alert on warning",
  "alertPrefs.onCrit": "Alert on critical",
  "alertPrefs.onRecover": "Alert on recovery",
  "alertPrefs.onReset": "Alert on reset",
  "alertPrefs.onStale": "Alert when a feed goes quiet",
  "alertPrefs.quietHours": "Hold alerts in quiet hours",
  "alertPrefs.reminderMin": "Critical reminder (minutes)",
};
const FEED_LABELS: Partial<Record<keyof BackupFeed, string>> = {
  label: "label",
  short: "screen name",
  unit: "unit",
  color: "colour",
  limits: "limits",
  group: "page",
  enabled: "shown",
  ghost: "dimmed",
  monthlyCents: "monthly price (USD cents)",
  warnAt: "warn at",
  critAt: "critical at",
};

function describe(key: string, value: unknown): string {
  if (value === null || value === undefined) return "none";
  if (typeof value === "boolean") return value ? "on" : "off";
  if (key === "pollIntervalMs") return `${Number(value) / 1000} s`;
  if (key === "group") return value === "api" ? "API" : "Subscription";
  if (key === "face") return findFace(String(value)).name;
  if (key === "quiet") return `${(value as QuietHours).start} to ${(value as QuietHours).end}`;
  if (key === "limits") return WINDOW_KEYS.map((k) => (value as Record<WindowKey, number>)[k]).join(" / ");
  if (key === "programme") {
    const programme = value as Programme;
    if (programme.mode === "schedule") return `schedule: ${programme.slots.map((s) => `${s.start} ${s.face}, ${s.theme}`).join("; ")}`;
    if (programme.mode === "rotate") {
      return `every ${programme.everyMin} min: ${programme.items.map((s) => `${s.face}, ${s.theme}`).join("; ")}`;
    }
    return "off";
  }
  return String(value);
}

function diffBackups(a: Backup, b: Backup): BackupChange[] {
  const changes: BackupChange[] = [];
  const compare = (key: string, field: string, label: string, from: unknown, to: unknown) => {
    if (JSON.stringify(from) === JSON.stringify(to)) return;
    changes.push({ key, kind: "changed", label, from: describe(field, from), to: describe(field, to) });
  };
  for (const [key, label] of Object.entries(SETTING_LABELS) as [keyof typeof SETTING_LABELS, string][]) {
    compare(key, key, label, a.settings[key], b.settings[key]);
  }
  for (const [path, label] of Object.entries(PREF_LABELS)) {
    const [area, member] = path.split(".") as ["clock" | "alertPrefs", string];
    const read = (s: BackupSettings) => (s[area] as Record<string, unknown>)[member];
    compare(path, member, label, read(a.settings), read(b.settings));
  }

  const lists = <T extends { id: string }>(
    prefix: string, before: T[], after: T[], name: (item: T) => string, changed: (from: T, to: T) => void,
  ) => {
    for (const to of after) {
      const from = before.find((item) => item.id === to.id);
      if (from) changed(from, to);
      else changes.push({ key: `${prefix}.${to.id}`, kind: "added", label: name(to), to: to.id });
    }
    for (const from of before) {
      if (after.some((item) => item.id === from.id)) continue;
      changes.push({ key: `${prefix}.${from.id}`, kind: "removed", label: name(from), from: from.id });
    }
  };
  lists("savedThemes", a.settings.savedThemes, b.settings.savedThemes, (t) => `Saved theme ${t.name}`, (from, to) => {
    const summary = (t: SavedTheme) => `${t.name}: ${THEME_ROLES.map((role) => t.roles[role]).join(" ")}`;
    compare(`savedThemes.${to.id}`, "name", `Saved theme ${to.name}`, summary(from), summary(to));
  });
  lists("feeds", a.feeds, b.feeds, (f) => `Feed ${f.label}`, (from, to) => {
    for (const [key, label] of Object.entries(FEED_LABELS) as [keyof BackupFeed, string][]) {
      compare(`feeds.${to.id}.${key}`, key, `${to.label}: ${label}`, from[key], to[key]);
    }
  });

  // Only the feeds both sides have: an added or removed feed is already listed.
  const order = (x: Backup, y: Backup) => x.feeds.filter((f) => y.feeds.some((g) => g.id === f.id));
  const orderText = (x: Backup, y: Backup) =>
    `${x.settings.customOrder ? "yours" : "automatic"}: ${order(x, y).map((f) => f.label).join(", ")}`;
  const ids = (x: Backup, y: Backup) => order(x, y).map((f) => f.id).join("\n");
  if (a.settings.customOrder !== b.settings.customOrder || ids(a, b) !== ids(b, a)) {
    changes.push({ key: "order", kind: "changed", label: "Feed order", from: orderText(a, b), to: orderText(b, a) });
  }
  return changes;
}
