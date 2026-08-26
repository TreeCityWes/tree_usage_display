import { emptyWindows } from "@/lib/quotas";
import { FEED_COLORS } from "@/lib/theme";
import type { FeedConfig, Store } from "@/lib/types";

export const DEFAULT_FEEDS: FeedConfig[] = [
  {
    id: "openai",
    label: "OpenAI API",
    short: "OPENAI",
    unit: "usd",
    color: FEED_COLORS.openai,
    limits: { hour: 5, day: 20, week: 80 },
    burnPerMinute: 0,
    source: "openai",
  },
  {
    id: "claude",
    label: "Claude Max",
    short: "CLAUDE",
    unit: "%",
    color: FEED_COLORS.claude,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "claude",
  },
  {
    id: "kimi",
    label: "Kimi",
    short: "KIMI",
    unit: "usd",
    color: FEED_COLORS.kimi,
    limits: { hour: 10, day: 25, week: 50 },
    burnPerMinute: 0,
    source: "kimi",
  },
  {
    id: "zai",
    label: "Z.ai GLM",
    short: "Z.AI",
    unit: "%",
    color: FEED_COLORS.zai,
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "zai",
  },
  {
    id: "grok",
    label: "Grok",
    short: "GROK",
    unit: "usd",
    color: FEED_COLORS.grok,
    limits: { hour: 5, day: 20, week: 80 },
    burnPerMinute: 0,
    source: "grok",
  },
];

const LEGACY_DEMO_IDS = new Set(["openai", "x-api", "github", "vercel"]);

export function createDefaultStore(now = Date.now()): Store {
  return {
    simulate: false,
    pollIntervalMs: 8000,
    autoFocus: true,
    focusedFeedId: null,
    feeds: DEFAULT_FEEDS,
    state: Object.fromEntries(DEFAULT_FEEDS.map((feed) => [feed.id, { windows: emptyWindows(now) }])),
    lastTickAt: now,
  };
}

export function migrateStore(store: Store, now = Date.now()): Store {
  const legacyDemo =
    store.feeds.length > 0 && store.feeds.every((feed) => LEGACY_DEMO_IDS.has(feed.id) && !feed.source);
  if (legacyDemo) {
    const next = createDefaultStore(now);
    return {
      ...next,
      pollIntervalMs: store.pollIntervalMs,
      autoFocus: store.autoFocus,
    };
  }

  const known = new Set(store.feeds.map((feed) => feed.id));
  const missing = DEFAULT_FEEDS.filter((feed) => !known.has(feed.id));
  if (missing.length === 0) return store;

  const feeds = [...store.feeds, ...missing];
  const state = { ...store.state };
  for (const feed of missing) {
    state[feed.id] ??= { windows: emptyWindows(now) };
  }
  return { ...store, feeds, state };
}
