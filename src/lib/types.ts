export const WINDOW_KEYS = ["hour", "day", "week"] as const;
export type WindowKey = (typeof WINDOW_KEYS)[number];

export type AlertLevel = "ok" | "warn" | "crit";

export type FeedSource =
  | "manual"
  | "openai"
  | "anthropic"
  | "claude"
  | "claude-fable"
  | "codex"
  | "opencode"
  | "kimi"
  | "kimi-api"
  | "zai"
  | "grok"
  | "grok-sub"
  | "cursor"
  | "antigravity"
  | "antigravity-3p";

/** Which device page a feed renders on: metered subscriptions vs pay-per-use API spend. */
export type FeedGroup = "api" | "sub";

export type Orientation = "portrait" | "landscape";

export type DemoMode = "showreel" | "full";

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
  /** Tracked but not meaningfully metered (e.g. org-API billing, not the plan you use); rendered dim and sorted last. */
  ghost?: boolean;
  /** Device page: "sub" (SUBSCRIPTION) or "api". Undefined = "sub" (older stores; migrateStore backfills). */
  group?: FeedGroup;
  /** Off means the feed never reaches the device, the alert count, or its collector. Undefined = on (older stores). */
  enabled?: boolean;
  /** Percent at which this feed turns amber. 1-100, below critAt; undefined = 70. */
  warnAt?: number;
  /** Percent at which this feed turns red (and fires a webhook). 1-100, above warnAt; undefined = 90. */
  critAt?: number;
};

/** One recorded meter reading, kept per feed+window so a burn rate can be fitted. */
export type UsageSample = {
  t: number;
  used: number;
};

export type WindowState = {
  used: number;
  startedAt: number;
  resetAt?: number;
  /** Display label override from the collector ("5H", "M", "BAL"); default is H/D/W. */
  code?: string;
  /**
   * The provider knows this window but has no meter running right now (Claude's
   * 5-hour session between sessions). Stored with `used` 0 and no `resetAt`.
   */
  idle?: boolean;
};

export type FeedState = {
  windows: Record<WindowKey, WindowState>;
  /** Windows the live collector actually reports; absent means all (manual feeds, pre-collector states). */
  metered?: WindowKey[];
  /** Ring buffer of recent readings per window (oldest first), used for the burn-rate ETA. */
  samples?: Partial<Record<WindowKey, UsageSample[]>>;
};

/** Local-clock window during which the device dims itself. Start > end spans midnight. */
export type QuietHours = {
  /** "HH:MM", 24-hour. */
  start: string;
  /** "HH:MM", 24-hour. */
  end: string;
};

/** Last observed level per feed plus the last webhook send, so alerts fire on transitions only. */
export type FeedAlertState = {
  level: AlertLevel;
  notifiedAt?: number;
};

/** Collector run bookkeeping, persisted so staleness survives a server restart. */
export type CollectorRunLog = {
  firstRunAt: number;
  lastRunAt: number;
  /** Last time each provider reported `ok`. */
  okAt: Partial<Record<FeedSource, number>>;
  /** Only source IDs, never collector messages or credentials. */
  loginRequired?: FeedSource[];
};

export type Store = {
  /** Header text the device and the web preview paint; user-editable from /config. */
  title: string;
  simulate: boolean;
  pollIntervalMs: number;
  feeds: FeedConfig[];
  state: Record<string, FeedState>;
  lastTickAt: number;
  /** Screen-recording mode: the device payload is synthesized, real state is untouched. */
  demo?: boolean;
  /**
   * Which demo: "showreel" (default) is the scripted 64 s story on four published-API
   * feeds; "full" synthesizes numbers for the real roster (QA for 5-8 feed layouts).
   */
  demoMode?: DemoMode;
  /** Epoch ms when demo was last switched on; the showreel story is timed from it. */
  demoOrigin?: number;
  /** Null/undefined = never dim. */
  quiet?: QuietHours | null;
  /** Undefined = portrait (older stores, and the shipped default). */
  orientation?: Orientation;
  /**
   * False = API feeds (group "api") stay off the CYD and phone display; the dashboard still lists them.
   * Undefined = shown (older stores, and the shipped default). Demo mode always shows its own roster.
   */
  apiOnScreens?: boolean;
  /** Keyed by feed id. */
  alerts?: Record<string, FeedAlertState>;
  collectors?: CollectorRunLog;
  /** Display theme: a preset key from THEME_KEYS, or "custom". Undefined = "phosphor" (older stores). */
  theme?: string;
  /** Custom-mode background hex (#rrggbb). Only read when theme === "custom". */
  customBg?: string;
  /** Custom-mode glow/accent hex (#rrggbb). Only read when theme === "custom". */
  customGlow?: string;
  /** Display face: a key from FACE_KEYS (src/lib/faces.ts). Undefined = "classic". */
  face?: string;
};

export type WindowSnapshot = {
  key: WindowKey;
  used: number;
  limit: number;
  pct: number;
  remaining: number;
  resetAt: number;
  level: AlertLevel;
  /** False when the provider has no meter for this window — hidden from the device roster. */
  metered: boolean;
  /** Short display label ("H", "5H", "W", "M", "BAL"). */
  code: string;
  /**
   * Shown but not running (see WindowState.idle): pct 0, level ok, and never
   * part of the worst value, the level, the ETA, alerts or the dial window.
   */
  idle?: boolean;
};

export type FeedSnapshot = {
  /** Last successful provider collection, milliseconds since epoch. */
  checkedAt?: number;
  id: string;
  label: string;
  short: string;
  unit: string;
  color: string;
  windows: Record<WindowKey, WindowSnapshot>;
  worstPct: number;
  level: AlertLevel;
  ghost: boolean;
  /** Which device page this feed renders on. */
  group: FeedGroup;
  /** False when this is a collector feed whose credential is not set — hidden from the dashboard and device. */
  configured: boolean;
  /** Snapshots keep disabled feeds so /config and the bench can show them; the device payload drops them. */
  enabled: boolean;
  /** "FULL ~3:40PM" (or "FULL ~TUE 5PM", "FULL ~JAN 12" further out) when a metered window is projected to hit its limit before it resets. */
  eta?: string;
  projection?: { at: number; code: string };
  /** True when this feed's live collector has not succeeded for STALE_FEED_MS. */
  stale: boolean;
};

export type DeviceWindow = {
  /** Short window label ("H", "5H", "W", "M", "BAL"). Only metered windows are sent — 1 to 3 per feed. */
  k: string;
  u: number;
  l: number;
  p: number;
  lv: AlertLevel;
  /** Minutes until this window resets. Omitted on an idle window, which has no reset. */
  r?: number;
  /**
   * Dollar text for usd feeds ("$9.60" left for BAL, "$2.10" spent otherwise).
   * On the redesigned screens it never replaces the numerals: dials, bars,
   * digits and window rows draw `p`, and the status slot prints the feed's `pd`.
   * The layout-A roster prints a BAL window's `d` as its status ("$8.85 left");
   * detail screens and older firmware still print `d` in place of the percent.
   * Never sent on an idle window.
   */
  d?: string;
  /**
   * 1 = idle: the provider has no meter running for this window right now
   * (Claude's 5H between sessions). Sent with `u` 0, `p` 0, `lv` "ok" and no
   * `r`: an idle window has no reset, and a countdown that slides forward on
   * every poll would read as one. Screens draw an empty bar and the word
   * `idle` in `dim`, and leave the window out of the alert count, the
   * dial-window choice, the feed's worst value and level, and the
   * soonest-reset text. Omitted otherwise; older firmware ignores the key,
   * reads the missing `r` as no reset, and shows "5H 0%".
   */
  i?: 1;
};

export type DeviceFeed = {
  /** Minutes since successful collection; omitted when never checked/manual. */
  age?: number;
  id: string;
  n: string;
  u: string;
  p: number;
  lv: AlertLevel;
  /** 1 = ghosted (render dim; sorted to the bottom of its page server-side). */
  g: 0 | 1;
  /**
   * Page group: "S" = SUBSCRIPTION page, "A" = API page. (`g` was already taken
   * by the ghost flag old firmware parses, so the page marker rides on `pg`.)
   * Omitted by older servers — firmware then renders the single VIEW ALL page.
   */
  pg?: "A" | "S";
  /** Display text for the WORST column — the worst window's dollar text on usd feeds. */
  pd?: string;
  /** 1 = the live collector behind this feed has gone quiet; render the values dim. Omitted when fresh. */
  st?: 0 | 1;
  /** A local CLI login needs attention. Always accompanied by st. */
  login?: 1;
  /** Drawer Meters' first limit. Zero minutes means already full. */
  rw?: { k: string; m: number };
  /** Burn-rate projection, at most 16 chars ("FULL ~3:40PM", "FULL ~TUE 5PM", "FULL ~JAN 12"). Omitted when there is nothing to project. */
  eta?: string;
  /** Warn threshold, percent (the feed's warnAt; 70 by default). Drawn as a tick on dials and bars. */
  wa?: number;
  /** Crit threshold, percent (the feed's critAt; 90 by default). */
  ca?: number;
  w: DeviceWindow[];
};

export type DevicePayload = {
  i: number;
  t: string;
  /** Server epoch, ms. Screens phase their heartbeat from it; never part of a redraw signature. */
  e?: number;
  /**
   * Showreel origin epoch, ms. Present only while the showreel plays (never in
   * the full-roster QA demo, never 0), so its presence is the showreel flag.
   * Both screens poll at do + 8000k + 150 and pin the climbing feed.
   */
  do?: number;
  /** Header title, upper-cased and capped at 14 chars so it fits beside the clock on a 240px header. */
  hdr: string;
  /** Displayed feeds that are fresh, metered, non-ghost and at warn or crit. */
  a: number;
  /** Full roster: every feed with its metered windows, so the device renders and cycles screens locally. */
  f: DeviceFeed[];
  /** 1 = landscape (320x240); 0 or omitted = portrait (240x320), the old firmware behavior. */
  o?: 0 | 1;
  /** 1 = inside the configured quiet hours; the device drops its backlight. */
  dim: 0 | 1;
  /** 1 = these numbers are synthesized for a screen recording, not real usage. */
  demo: 0 | 1;
  /**
   * Display theme: nine 6-hex roles (bg panel line dim text glow accent warn crit),
   * space separated, positional per THEME_ROLES. Older firmware ignores it; newer
   * firmware repaints from it. Omitted = firmware keeps its current palette.
   * It is the palette for the face the CYD draws (screenTheme with cydFace).
   */
  th?: string;
  /**
   * Display face key (src/lib/faces.ts). Omitted = "classic". The CYD draws the
   * faces its firmware has and classic for any other; older firmware ignores it.
   */
  fc?: string;
  /**
   * The phone's palette, in `th`'s format, sent only when it differs from `th`
   * (an ink-on-panel colorway on its own face, which the CYD never draws).
   */
  ph?: string;
};

export type CollectorProviderState = "ok" | "skipped" | "error";

export type CollectorProviderStatus = {
  loginRequired?: true;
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
  pollIntervalMs: number;
  alerts: number;
  /** True when `device` below is synthesized; `feeds` stays real either way. */
  demo: boolean;
  feeds: FeedSnapshot[];
  device: DevicePayload;
  collectors?: CollectorStatus;
};
