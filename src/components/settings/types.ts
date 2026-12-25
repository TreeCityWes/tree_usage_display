import type { Dispatch, SetStateAction } from "react";
import type { AlertPrefs, ClockPrefs, CollectorProviderStatus, CollectorStatus, Look, Programme, SavedTheme, WindowKey } from "@/lib/types";

export type ConfigFeed = {
  id: string;
  label: string;
  short: string;
  unit: string;
  /** #rrggbb. */
  color: string;
  limits: Record<WindowKey, number>;
  ghost: boolean;
  group: "api" | "sub";
  enabled: boolean;
  source: string;
  warnAt: number;
  critAt: number;
};

export type QuietHours = { start: string; end: string };

export const DEFAULT_QUIET: QuietHours = { start: "23:00", end: "07:00" };

export type FeedDraft = { label: string; short: string; unit: string; group: "api" | "sub" } & Record<
  WindowKey,
  string
>;

export const EMPTY_FEED_DRAFT: FeedDraft = {
  label: "",
  short: "",
  unit: "units",
  group: "sub",
  hour: "100",
  day: "1000",
  week: "5000",
};

export type SecretField = { key: string; provider: string; hint: string };
export type SecretStatus = { set: boolean; hint: string; source: "env" | "file" | "none" };

export type ConfigPayload = {
  title: string;
  demo: boolean;
  demoMode?: "showreel" | "full";
  quiet: QuietHours | null;
  orientation: "portrait" | "landscape";
  apiOnScreens?: boolean;
  pollIntervalMs: number;
  theme: string;
  customBg: string | null;
  customGlow: string | null;
  themeKeys: string[];
  /** Older servers omit it: classic. */
  face?: string;
  savedThemes?: SavedTheme[];
  programme?: Programme;
  /** What the screens show now, by the server's clock. */
  look?: Look;
  feeds: ConfigFeed[];
  /** True once the user arranged the feeds; `feeds` is then the screens' order. */
  customOrder?: boolean;
  secretFields: SecretField[];
  secrets: Record<string, SecretStatus>;
  /** Feed sources whose credentials are complete, per the server's own check. */
  configuredSources?: string[];
  /** With every default filled in. Older servers omit it. */
  alertPrefs?: Required<AlertPrefs>;
  /** Only the clock format, for times in previews. */
  clock?: ClockPrefs;
};

/**
 * What PATCH /api/config accepts. A section that adds a setting adds its key
 * here (optional) and to ConfigPayload, then reads `config` and calls
 * `saveConfig`; use-config.tsx only changes if the control is optimistic.
 */
export type ConfigPatch = {
  title?: string;
  feeds?: (Partial<ConfigFeed> & { limits?: Record<WindowKey, number> })[];
  /** Every feed id once, in the new order; null goes back to the automatic order. */
  order?: string[] | null;
  demo?: boolean;
  demoMode?: "showreel" | "full";
  quiet?: QuietHours | null;
  orientation?: "portrait" | "landscape";
  apiOnScreens?: boolean;
  pollIntervalMs?: number;
  theme?: string;
  customBg?: string;
  customGlow?: string;
  face?: string;
  /** Replaces the whole list. */
  savedThemes?: SavedTheme[];
  /** Merged into what is stored: send only the members that changed. */
  alertPrefs?: AlertPrefs;
  /** Merged as well. */
  clock?: ClockPrefs;
  /** Always whole. */
  programme?: Programme;
};

/** Text in a numeric field, keyed `feedId:field`, held until it commits on blur. */
export type Drafts = Record<string, string>;
type SetDrafts = Dispatch<SetStateAction<Drafts>>;

export type ConfigContextValue = {
  /** The last full server answer; null until the first load. */
  config: ConfigPayload | null;
  /** This page's origin, empty until mounted. */
  origin: string;

  /** A request is in flight: disable controls that commit immediately. */
  busy: boolean;
  /** Failure text; stays until something succeeds. */
  error: string | null;
  setError: (message: string | null) => void;
  /** Success text; expires after 4 seconds. */
  note: string | null;
  setNote: (message: string | null) => void;

  /** Refetch the config, e.g. after an endpoint outside this hook changed the store. */
  reload: () => Promise<void>;
  /**
   * Sends any queued title/feed edits, then this patch. Resolves false (with
   * `error` set) if the server refused, so an optimistic control can roll back.
   */
  saveConfig: (patch: ConfigPatch) => Promise<boolean>;
  /** Sends the queued title/feed edits now, leaving out feed `dropId`. */
  flushQueuedSave: (dropId?: string) => Promise<void>;

  /* Display. Each handler updates the screen first and saves. */
  title: string;
  /** Debounced. */
  onTitle: (next: string) => void;
  orientation: "portrait" | "landscape";
  onOrientation: (next: "portrait" | "landscape") => Promise<void>;
  apiOnScreens: boolean;
  onApiOnScreens: (next: boolean) => Promise<void>;
  /** Slider position in seconds; `setPollSec` moves it, `commitPollInterval` saves it. */
  pollSec: number;
  setPollSec: (sec: number) => void;
  commitPollInterval: (sec: number) => Promise<void>;
  quiet: QuietHours | null;
  onQuiet: (next: QuietHours | null) => Promise<void>;
  demo: boolean;
  onDemo: (next: boolean) => Promise<void>;
  demoFull: boolean;
  onDemoFull: (next: boolean) => Promise<void>;

  /* Appearance */
  faceKey: string;
  onFace: (next: string) => Promise<void>;
  themeKey: string;
  onTheme: (next: string) => Promise<void>;
  customBg: string;
  customGlow: string;
  onCustomColor: (which: "bg" | "glow", value: string) => Promise<void>;

  /* Feeds */
  feeds: ConfigFeed[];
  /** Local edit plus a debounced save of the whole form. */
  onFeed: (id: string, patch: Partial<ConfigFeed>) => void;
  /** Keyed `feedId:warnAt` / `feedId:critAt`. */
  thresholdDrafts: Drafts;
  setThresholdDrafts: SetDrafts;
  /** Why a feed's typed thresholds are not saved, keyed by feed id. */
  thresholdErrors: Record<string, string>;
  /** Call on blur. Checks warn and crit as a pair; a bad pair stays on screen. */
  commitThreshold: (feed: ConfigFeed, key: "warnAt" | "critAt") => void;
  /** Keyed `feedId:hour` / `day` / `week`. */
  limitDrafts: Drafts;
  setLimitDrafts: SetDrafts;
  /** Call on blur. */
  commitLimit: (feed: ConfigFeed, key: WindowKey) => Promise<void>;
  /** The "add a manual feed" form. */
  feedDraft: FeedDraft;
  setFeedDraft: Dispatch<SetStateAction<FeedDraft>>;
  draftValid: boolean;
  /** Resolves to the new feed's id, or null (with `error` set) if it was refused. */
  addManualFeed: () => Promise<string | null>;
  /** Built-in sources that have no feed right now. */
  missingSources: string[];
  restoreProvider: (source: string) => Promise<void>;
  /** The feed id whose DELETE is armed; disarms itself after 4 seconds. */
  confirmDelete: string | null;
  setConfirmDelete: (id: string | null) => void;
  deleteFeed: (feed: ConfigFeed) => Promise<void>;
  /** Amount typed into a manual feed's "log usage" box, keyed by feed id. */
  ingestDrafts: Drafts;
  setIngestDrafts: SetDrafts;
  logUsage: (feed: ConfigFeed) => Promise<void>;

  /* Credentials */
  secretFields: SecretField[];
  /** Unsaved credential text, keyed by secret name. */
  drafts: Drafts;
  setDrafts: SetDrafts;
  /** An empty value clears the stored secret. Resolves false (with `error` set) if it was refused. */
  saveSecret: (name: string, value: string) => Promise<boolean>;

  /* Collectors */
  collectors: CollectorStatus | null;
  /** For a fresher status that came from elsewhere, such as useProviderCheck. */
  setCollectors: (status: CollectorStatus) => void;
  providerStatus: (source: string) => CollectorProviderStatus | undefined;
  runCollectors: () => Promise<void>;
};
