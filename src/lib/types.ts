export const WINDOW_KEYS = ["hour", "day", "week"] as const;
export type WindowKey = (typeof WINDOW_KEYS)[number];

export type AlertLevel = "ok" | "warn" | "crit";

export type FeedSource = "manual" | "openai" | "claude" | "kimi" | "zai" | "grok";

export type FeedConfig = {
  id: string;
  label: string;
  short: string;
  unit: string;
  color: string;
  limits: Record<WindowKey, number>;
  burnPerMinute: number;
  /** Live adapters skip simulated burn and local hour/day/week rollover. */
  source?: FeedSource;
};

export type WindowState = {
  used: number;
  startedAt: number;
  resetAt?: number;
};

export type FeedState = {
  windows: Record<WindowKey, WindowState>;
};

export type Store = {
  simulate: boolean;
  pollIntervalMs: number;
  autoFocus: boolean;
  focusedFeedId: string | null;
  feeds: FeedConfig[];
  state: Record<string, FeedState>;
  lastTickAt: number;
};

export type WindowSnapshot = {
  key: WindowKey;
  used: number;
  limit: number;
  pct: number;
  remaining: number;
  resetAt: number;
  level: AlertLevel;
};

export type FeedSnapshot = {
  id: string;
  label: string;
  short: string;
  unit: string;
  color: string;
  windows: Record<WindowKey, WindowSnapshot>;
  worstPct: number;
  level: AlertLevel;
};

export type DevicePayload = {
  i: number;
  t: string;
  a: number;
  auto: boolean;
  focus: string | null;
  h: {
    id: string;
    n: string;
    u: string;
    c: string;
    w: { k: "H" | "D" | "W"; u: number; l: number; p: number; lv: AlertLevel }[];
  } | null;
  s: { id: string; n: string; p: number; lv: AlertLevel }[];
};

export type CollectorProviderState = "ok" | "skipped" | "error";

export type CollectorProviderStatus = {
  id: FeedSource;
  label: string;
  state: CollectorProviderState;
  detail: string;
};

export type CollectorStatus = {
  lastAt: number | null;
  staleAfterMs: number;
  providers: CollectorProviderStatus[];
};

export type SnapshotPayload = {
  now: number;
  clock: string;
  simulate: boolean;
  pollIntervalMs: number;
  autoFocus: boolean;
  focusedFeedId: string | null;
  alerts: number;
  feeds: FeedSnapshot[];
  device: DevicePayload;
  collectors?: CollectorStatus;
};
