import { parseMonthlyCents } from "@/lib/subscription-price";
import { emptyWindows, uniqueId } from "@/lib/quota-core";
import { isValidFaceKey } from "@/lib/faces";
import { parseProgramme } from "@/lib/programme";
import { parseSavedThemes } from "@/lib/saved-themes";
import { parseAlertPrefs, parseClock } from "@/lib/settings";
import { FEED_COLORS, isValidThemeKey } from "@/lib/theme";
import type { FeedConfig, Store } from "@/lib/types";

export const DEFAULT_FEEDS: FeedConfig[] = [
  {
    id: "claude",
    label: "Claude",
    short: "CLAUDE",
    unit: "%",
    color: FEED_COLORS.claude,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "claude",
    group: "sub",
  },
  {
    id: "claude-fable",
    label: "Claude Fable",
    short: "FABLE",
    unit: "%",
    color: FEED_COLORS.claudeFable,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "claude-fable",
    group: "sub",
  },
  {
    id: "codex",
    label: "Codex",
    short: "CODEX",
    unit: "%",
    color: FEED_COLORS.codex,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "codex",
    group: "sub",
  },
  {
    id: "grok-sub",
    label: "SuperGrok",
    short: "SUPERGROK",
    unit: "%",
    color: FEED_COLORS.grokSub,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "grok-sub",
    group: "sub",
  },
  {
    id: "antigravity",
    label: "Antigravity Gemini",
    short: "AGY GEMINI",
    unit: "%",
    color: FEED_COLORS.antigravity,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "antigravity",
    group: "sub",
  },
  {
    id: "antigravity-3p",
    label: "Antigravity partner models",
    short: "AGY PARTNER",
    unit: "%",
    color: FEED_COLORS.antigravity3p,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "antigravity-3p",
    group: "sub",
  },
  {
    id: "opencode",
    label: "OpenCode Go",
    short: "OPENCODE",
    unit: "%",
    color: FEED_COLORS.opencode,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "opencode",
    group: "sub",
  },
  {
    id: "kimi",
    label: "Kimi Code",
    short: "KIMI CODE",
    unit: "%",
    color: FEED_COLORS.kimi,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "kimi",
    group: "sub",
  },
  {
    id: "zai",
    label: "Z.ai Coding",
    short: "Z.AI CODING",
    unit: "%",
    color: FEED_COLORS.zai,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "zai",
    group: "sub",
  },
  {
    id: "cursor",
    label: "Cursor Pro",
    short: "CURSOR PRO",
    unit: "%",
    color: FEED_COLORS.cursor,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "cursor",
    group: "sub",
  },
  {
    id: "openai",
    label: "OpenAI API",
    short: "OPENAI API",
    unit: "usd",
    color: FEED_COLORS.openai,
    limits: { hour: 5, day: 20, week: 80 },
    burnPerMinute: 0,
    source: "openai",
    group: "api",
  },
  {
    id: "anthropic",
    label: "Claude API",
    short: "CLAUDE API",
    unit: "usd",
    color: FEED_COLORS.anthropic,
    limits: { hour: 5, day: 20, week: 80 },
    burnPerMinute: 0,
    source: "anthropic",
    group: "api",
  },
  {
    id: "kimi-api",
    label: "Kimi API",
    short: "KIMI API",
    unit: "usd",
    color: FEED_COLORS.kimiApi,
    limits: { hour: 10, day: 25, week: 50 },
    burnPerMinute: 0,
    source: "kimi-api",
    group: "api",
  },
  {
    id: "grok",
    label: "Grok API",
    short: "GROK API",
    unit: "usd",
    color: FEED_COLORS.grok,
    limits: { hour: 5, day: 20, week: 80 },
    burnPerMinute: 0,
    source: "grok",
    group: "api",
  },
  // Added after the first release: new feeds go at the end, so an existing store and a fresh one agree on the order.
  {
    id: "ollama",
    label: "Ollama Cloud",
    short: "OLLAMA",
    unit: "%",
    color: FEED_COLORS.ollama,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "ollama",
    group: "sub",
  },
  {
    id: "elevenlabs",
    label: "ElevenLabs",
    short: "ELEVENLABS",
    unit: "%",
    color: FEED_COLORS.elevenlabs,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "elevenlabs",
    group: "sub",
  },
  // GitHub does not report the allowance: $15 is Copilot Pro's monthly credits.
  {
    id: "copilot",
    label: "GitHub Copilot",
    short: "COPILOT",
    unit: "usd",
    color: FEED_COLORS.copilot,
    limits: { hour: 1, day: 5, week: 15 },
    burnPerMinute: 0,
    source: "copilot",
    group: "sub",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    short: "OPENROUTER",
    unit: "usd",
    color: FEED_COLORS.openrouter,
    limits: { hour: 5, day: 10, week: 20 },
    burnPerMinute: 0,
    source: "openrouter",
    group: "api",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    short: "DEEPSEEK",
    unit: "usd",
    color: FEED_COLORS.deepseek,
    limits: { hour: 5, day: 10, week: 20 },
    burnPerMinute: 0,
    source: "deepseek",
    group: "api",
  },
];

const LEGACY_DEMO_IDS = new Set(["openai", "x-api", "github", "vercel"]);

export const DEFAULT_TITLE = "TREECITY.DEV";

export function createDefaultStore(now = Date.now()): Store {
  return {
    title: DEFAULT_TITLE,
    simulate: false,
    pollIntervalMs: 8000,
    feeds: DEFAULT_FEEDS,
    state: Object.fromEntries(DEFAULT_FEEDS.map((feed) => [feed.id, { windows: emptyWindows(now) }])),
    lastTickAt: now,
  };
}

/** The value when it passes its own validator, undefined when it does not. */
function sound<T>(value: T | undefined, parse: (raw: unknown) => unknown): T | undefined {
  if (value === undefined) return undefined;
  try {
    parse(value);
    return value;
  } catch {
    return undefined;
  }
}

/**
 * Optional settings a hand edit (or a newer server) left in a shape this one
 * cannot use are dropped, so a bad palette cannot fail every request.
 */
function dropUnsoundSettings(store: Store): Store {
  const savedThemes = sound(store.savedThemes, parseSavedThemes);
  const next = {
    savedThemes,
    programme: sound(store.programme, (raw) => parseProgramme(raw, savedThemes)),
    clock: sound(store.clock, parseClock),
    alertPrefs: sound(store.alertPrefs, parseAlertPrefs),
  };
  const keys = Object.keys(next) as (keyof typeof next)[];
  return keys.every((key) => next[key] === store[key]) ? store : { ...store, ...next };
}

export function migrateStore(loaded: Store, now = Date.now()): Store {
  const store = dropUnsoundSettings(loaded);
  const legacyDemo =
    store.feeds.length > 0 && store.feeds.every((feed) => LEGACY_DEMO_IDS.has(feed.id) && !feed.source);
  if (legacyDemo) {
    const next = createDefaultStore(now);
    return {
      ...next,
      title: store.title || next.title,
      pollIntervalMs: store.pollIntervalMs,
    };
  }

  // Labels and shorts are user configuration (edited at /config) — they are
  // deliberately NOT synced back to DEFAULT_FEEDS, or every read would undo a rename.
  // Earlier versions could append a second copy after restore. Collection
  // always targeted the first one. Keep that identity and its configuration.
  const unique = store.feeds.filter((feed, index, all) =>
    !feed.source || feed.source === "manual" || all.findIndex((other) => other.source === feed.source) === index,
  );
  const feeds = unique.map((feed) => {
    let next = feed;
    if (feed.monthlyCents !== undefined && sound(feed.monthlyCents, value => parseMonthlyCents(value, feed.source)) === undefined) {
      next = { ...feed };
      delete next.monthlyCents;
    }
    // Backfill only: once `group` exists it is the user's configuration.
    if (next.group === undefined) {
      const preset = next.source ? DEFAULT_FEEDS.find((d) => d.source === next.source) : undefined;
      next = { ...next, group: preset?.group ?? "sub" };
      // Pre-group stores carried a seeded/backfilled ghost on OpenAI because it was the
      // odd dollar feed among plan meters. On the API page it is a first-class feed, so
      // the same one-time migration clears that default; re-ghosting at /config sticks.
      if (next.source === "openai" && feed.ghost === true) next = { ...next, ghost: false };
    }
    if (next.id === "kimi" && next.source === "kimi" && next.unit !== "%") {
      next = { ...next, unit: "%", limits: { hour: 100, day: 100, week: 100 } };
    }
    return next;
  });
  // Restore identifies live feeds by source. A manual feed can own the preferred id.
  const ids = feeds.map((feed) => feed.id);
  const missing = DEFAULT_FEEDS.filter((preset) => !feeds.some((f) => f.source === preset.source))
    .map((preset) => {
      const id = uniqueId(preset.id, ids);
      ids.push(id);
      return { ...preset, id };
    });
  const feedsMigrated = feeds.length !== store.feeds.length || feeds.some((feed, i) => feed !== store.feeds[i]);
  const title = typeof store.title === "string" && store.title.trim() ? store.title : DEFAULT_TITLE;
  const needsTitle = title !== store.title;
  // Theme backfill: undefined stays undefined in the type (resolveTheme defaults it),
  // but a stored empty string or bogus key normalizes to the default preset.
  const theme =
    typeof store.theme === "string" && isValidThemeKey(store.theme, store.savedThemes) ? store.theme : undefined;
  const needsTheme = theme !== store.theme;
  // Same for the face: a key this server does not know falls back to classic.
  const face = typeof store.face === "string" && isValidFaceKey(store.face) ? store.face : undefined;
  const needsFace = face !== store.face;
  // A store saved in demo mode before the showreel existed has no origin; give it
  // one so the story starts at step 0 instead of an arbitrary epoch phase.
  const needsOrigin =
    Boolean(store.demo) &&
    !(typeof store.demoOrigin === "number" && Number.isFinite(store.demoOrigin) && store.demoOrigin > 0);
  if (missing.length === 0 && !feedsMigrated && !needsTitle && !needsTheme && !needsFace && !needsOrigin) return store;
  const nextFeeds = missing.length ? [...feeds, ...missing] : feeds;

  const state = { ...store.state };
  for (const feed of missing) {
    state[feed.id] ??= { windows: emptyWindows(now) };
  }
  return {
    ...store,
    title,
    feeds: nextFeeds,
    state,
    theme,
    face,
    ...(needsOrigin ? { demoOrigin: now } : {}),
  };
}
