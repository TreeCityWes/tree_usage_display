"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { FirmwareUpdater } from "@/components/firmware-updater";
import { SiteNav } from "@/components/site-nav";
import { cydFace, DEFAULT_FACE_KEY, FACE_LIST, findFace } from "@/lib/faces";
import { faceColorways, phosphor, screenTheme, THEME_PRESETS, type ThemeSpec } from "@/lib/theme";
import type { CollectorProviderStatus, CollectorStatus, WindowKey } from "@/lib/types";

const TITLE_MAX = 14;

/** On/off opt-ins rendered as toggles, not password fields; mirrors FLAG_SECRET_KEYS on the server. */
const FLAG_SECRET_KEYS = ["CLAUDE_USAGE", "CODEX_USAGE", "GROK_USAGE", "ANTIGRAVITY_USAGE"];

/** Sources a restore can bring back; mirrors DEFAULT_FEEDS on the server. */
const RESTORABLE_SOURCES = [
  "openai",
  "anthropic",
  "claude",
  "claude-fable",
  "codex",
  "opencode",
  "kimi",
  "kimi-api",
  "zai",
  "grok",
  "grok-sub",
  "cursor",
  "antigravity",
  "antigravity-3p",
] as const;

/** feed.source → the `provider` string used by SECRET_FIELDS, so keys render inside their feed. */
const SOURCE_PROVIDER: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Claude API",
  claude: "Claude",
  "claude-fable": "Claude",
  codex: "Codex",
  opencode: "OpenCode Go",
  kimi: "Kimi",
  "kimi-api": "Kimi API",
  zai: "Z.AI",
  grok: "Grok",
  "grok-sub": "SuperGrok",
  cursor: "Cursor",
  antigravity: "Antigravity",
  "antigravity-3p": "Antigravity",
};

/** "How this feed gets data" per collector — shown on each provider card. */
const PROVIDER_NOTES: Record<string, string> = {
  openai:
    "Polls the OpenAI Admin costs API for organization spend this month and today. Needs an admin key, not an sk- inference key.",
  anthropic:
    "Polls the Anthropic organization cost report (api.anthropic.com/v1/organizations/cost_report) for API spend this month and today. This is API-org dollars — not your Claude subscription plan.",
  claude:
    "Reads the Claude Code OAuth login already on this machine (opt-in via CLAUDE_USAGE=1) and reports the plan's 5-hour and weekly meters.",
  "claude-fable":
    "Reads the Fable model's own weekly limit from the same Claude usage payload (same CLAUDE_USAGE=1 opt-in and login as the Claude feed); the 5-hour meter appears too when the plan exposes one.",
  codex:
    "Reads the Codex CLI login already on this machine (opt-in via CODEX_USAGE=1) and reports the ChatGPT plan's Codex 5-hour and weekly meters. Never refreshes the token: run codex once if it expires.",
  opencode:
    "Polls opencode.ai/zen/go/v1/usage with your OpenCode Go plan key (oc_sk_…) for the 5-hour, weekly, and monthly percent meters the opencode.ai/auth console shows.",
  kimi:
    "Polls the Kimi Code usage API with an sk-kimi- membership key for the plan's 5-hour and weekly percent meters.",
  "kimi-api":
    "Polls the Moonshot Open Platform balance API (api.moonshot.ai/v1/users/me/balance) and shows the prepaid dollars left against your budget line.",
  zai: "Polls the Z.ai coding-plan usage API for the plan percent meters.",
  grok:
    "Polls the xAI management API for the team's prepaid balance and shows the dollars left against your budget line.",
  "grok-sub":
    "Reads the Grok CLI login already on this machine (opt-in via GROK_USAGE=1; run `grok login`) and reports the SuperGrok/X Premium shared weekly usage pool from cli-chat-proxy.grok.com/v1/billing.",
  cursor:
    "Polls cursor.com/api/usage-summary with your session cookie for the plan's included-usage percent.",
  antigravity:
    "Runs the official agy CLI's /usage command on the server host (opt-in via ANTIGRAVITY_USAGE=1; agy must be installed and signed in there, tested with 1.5.13) and reports the Gemini models pool's 5-hour and weekly limits and when they reset. Never reads agy's login or calls Google directly; the JSON shape is undocumented. Pauses itself if a run is not a clean zero-cost /usage result.",
  "antigravity-3p":
    "The partner-models pool (Antigravity's Claude and GPT models) from the same agy /usage run (same ANTIGRAVITY_USAGE=1 opt-in): 5-hour and weekly limits and their resets.",
};

type ConfigFeed = {
  id: string;
  label: string;
  short: string;
  unit: string;
  limits: Record<WindowKey, number>;
  ghost: boolean;
  group: "api" | "sub";
  enabled: boolean;
  source: string;
  warnAt: number;
  critAt: number;
};

type QuietHours = { start: string; end: string };

const DEFAULT_QUIET: QuietHours = { start: "23:00", end: "07:00" };

type FeedDraft = { label: string; short: string; unit: string; group: "api" | "sub" } & Record<
  WindowKey,
  string
>;

const EMPTY_FEED_DRAFT: FeedDraft = {
  label: "",
  short: "",
  unit: "units",
  group: "sub",
  hour: "100",
  day: "1000",
  week: "5000",
};

/** The PATCH body only carries the fields /config owns; color stays server-side. */
function feedPatches(feeds: ConfigFeed[]) {
  return feeds.map((feed) => ({
    id: feed.id,
    label: feed.label,
    short: feed.short,
    ghost: feed.ghost,
    group: feed.group,
    enabled: feed.enabled,
    warnAt: feed.warnAt,
    critAt: feed.critAt,
  }));
}

type SecretField = { key: string; provider: string; hint: string };
type SecretStatus = { set: boolean; hint: string; source: "env" | "file" | "none" };

type ConfigPayload = {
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
  feeds: ConfigFeed[];
  secretFields: SecretField[];
  secrets: Record<string, SecretStatus>;
  /** Feed sources whose credentials are complete, per the server's own check. */
  configuredSources?: string[];
};

const panelStyle = {
  background: phosphor.panel,
  border: `1px solid ${phosphor.line}`,
} as const;

const wellStyle = {
  background: phosphor.well,
  border: `1px solid ${phosphor.line}`,
} as const;

function Field({
  label,
  value,
  onChange,
  onBlur,
  type = "text",
  maxLength,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  onBlur?: () => void;
  type?: string;
  maxLength?: number;
  placeholder?: string;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
        {label}
      </span>
      <input
        type={type}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onBlur={onBlur}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 rounded-sm px-2 text-[13px] outline-none focus:ring-1"
        style={{ background: phosphor.well, border: `1px solid ${phosphor.line}`, color: phosphor.text }}
      />
    </label>
  );
}

function Action({
  children,
  onClick,
  disabled,
  tone = "default",
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: "default" | "quiet" | "danger";
}) {
  const color =
    tone === "quiet" ? phosphor.dim : tone === "danger" ? phosphor.crit : phosphor.glow;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="h-10 shrink-0 rounded-sm px-3 text-[11px] tracking-[0.14em] transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
      style={{ background: "transparent", border: `1px solid ${color}44`, color }}
    >
      {children}
    </button>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  accent = phosphor.glow,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  accent?: string;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-center gap-2 text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        style={{ accentColor: accent }}
      />
      {label}
    </label>
  );
}

function collectorStateColor(state: CollectorProviderStatus["state"]) {
  if (state === "ok") return phosphor.glow;
  if (state === "error") return phosphor.crit;
  return phosphor.dim;
}

/** Auth rides the HttpOnly session cookie, so every write just declares JSON. */
const JSON_HEADERS = { "content-type": "application/json" } as const;

function ConfigForm() {
  const [config, setConfig] = useState<ConfigPayload | null>(null);
  const [title, setTitle] = useState("");
  const [feeds, setFeeds] = useState<ConfigFeed[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [collectors, setCollectors] = useState<CollectorStatus | null>(null);
  const [feedDraft, setFeedDraft] = useState<FeedDraft>(EMPTY_FEED_DRAFT);
  const [demo, setDemo] = useState(false);
  const [demoFull, setDemoFull] = useState(false);
  const [quiet, setQuiet] = useState<QuietHours | null>(null);
  const [orientation, setOrientation] = useState<"portrait" | "landscape">("portrait");
  const [apiOnScreens, setApiOnScreens] = useState(true);
  const [pollSec, setPollSec] = useState(8);
  const [themeKey, setThemeKey] = useState("phosphor");
  const [customBg, setCustomBg] = useState("#040a12");
  const [customGlow, setCustomGlow] = useState("#36ff9a");
  const [faceKey, setFaceKey] = useState(DEFAULT_FACE_KEY);
  /** Numeric inputs edit as text so clearing a field mid-type does not send a 0. */
  const [thresholdDrafts, setThresholdDrafts] = useState<Record<string, string>>({});
  const [limitDrafts, setLimitDrafts] = useState<Record<string, string>>({});
  const [ingestDrafts, setIngestDrafts] = useState<Record<string, string>>({});
  const [origin, setOrigin] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const saveTimer = useRef<number | null>(null);
  const pending = useRef<{ title: string; feeds: ConfigFeed[] } | null>(null);
  /** Last server-acknowledged config, for snapping optimistic controls back on failure. */
  const lastConfig = useRef<ConfigPayload | null>(null);

  const applyConfig = useCallback((next: ConfigPayload) => {
    lastConfig.current = next;
    setConfig(next);
    setTitle(next.title);
    setFeeds(next.feeds);
    setDemo(next.demo);
    setDemoFull(next.demoMode === "full");
    setQuiet(next.quiet);
    setOrientation(next.orientation ?? "portrait");
    setApiOnScreens(next.apiOnScreens !== false);
    setPollSec(Math.round(next.pollIntervalMs / 1000));
    setThemeKey(next.theme ?? "phosphor");
    if (next.customBg) setCustomBg(next.customBg);
    if (next.customGlow) setCustomGlow(next.customGlow);
    setFaceKey(findFace(next.face).key);
    setThresholdDrafts({});
    setLimitDrafts({});
  }, []);

  const loadCollectors = useCallback(async () => {
    try {
      const res = await fetch("/api/collect", { cache: "no-store" });
      if (res.ok) setCollectors((await res.json()) as CollectorStatus);
    } catch {
      // The status strip is informational; the page works without it.
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/config", { cache: "no-store" });
      const data = (await res.json()) as ConfigPayload & { error?: string };
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      applyConfig(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the configuration.");
    }
  }, [applyConfig]);

  useEffect(() => {
    // Deferred a tick so the fetch's setState lands outside the effect body.
    const kick = window.setTimeout(() => {
      void load();
      void loadCollectors();
      setOrigin(window.location.origin);
    }, 0);
    return () => window.clearTimeout(kick);
  }, [load, loadCollectors]);

  useEffect(
    () => () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      // Debounced edits must not die with the page — flush them on the way out.
      const patch = pending.current;
      pending.current = null;
      if (patch) {
        void fetch("/api/config", {
          method: "PATCH",
          headers: JSON_HEADERS,
          body: JSON.stringify({ title: patch.title, feeds: feedPatches(patch.feeds) }),
          keepalive: true,
        }).catch(() => {});
      }
    },
    [],
  );

  /** Success notes expire on their own; errors stay until resolved. */
  useEffect(() => {
    if (!note || busy) return;
    const timer = window.setTimeout(() => setNote(null), 4000);
    return () => window.clearTimeout(timer);
  }, [note, busy]);

  /** The LIVE/ERROR strip goes stale while keys are being edited — keep it fresh. */
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) void loadCollectors();
    };
    const timer = window.setInterval(tick, 20000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [loadCollectors]);

  /** A pending DELETE confirmation quietly disarms if left alone. */
  useEffect(() => {
    if (confirmDelete === null) return;
    const timer = window.setTimeout(() => setConfirmDelete(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmDelete]);

  const saveConfig = useCallback(
    async (patch: {
      title?: string;
      feeds?: (Partial<ConfigFeed> & { limits?: Record<WindowKey, number> })[];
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
    }) => {
      setBusy(true);
      try {
        const res = await fetch("/api/config", {
          method: "PATCH",
          headers: JSON_HEADERS,
          body: JSON.stringify(patch),
        });
        const data = (await res.json()) as ConfigPayload & { error?: string };
        if (!res.ok) throw new Error(data.error || `Save failed (${res.status})`);
        applyConfig(data);
        setError(null);
        setNote("Saved.");
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Save failed.");
        setNote(null);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [applyConfig],
  );

  /**
   * Debounced so typing does not fire a request per keystroke. The whole edited
   * form goes with every flush, so a second edit landing inside the debounce
   * window cannot drop the first one.
   */
  const queueSave = useCallback(
    (next: { title: string; feeds: ConfigFeed[] }) => {
      pending.current = next;
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        const patch = pending.current;
        pending.current = null;
        if (!patch) return;
        void saveConfig({ title: patch.title, feeds: feedPatches(patch.feeds) });
      }, 600);
    },
    [saveConfig],
  );

  /**
   * Adding or deleting a feed replaces the local form with the server's answer, and a
   * queued rename for a deleted feed would 404 — so send what is pending first.
   */
  const flushQueuedSave = useCallback(
    async (dropId?: string) => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
      const patch = pending.current;
      pending.current = null;
      if (!patch) return;
      await saveConfig({
        title: patch.title,
        feeds: feedPatches(patch.feeds.filter((feed) => feed.id !== dropId)),
      });
    },
    [saveConfig],
  );

  const onTitle = (next: string) => {
    const trimmed = next.slice(0, TITLE_MAX);
    setTitle(trimmed);
    queueSave({ title: trimmed, feeds });
  };

  const onFeed = (id: string, patch: Partial<ConfigFeed>) => {
    const next = feeds.map((feed) => (feed.id === id ? { ...feed, ...patch } : feed));
    setFeeds(next);
    queueSave({ title, feeds: next });
  };

  const onDemo = async (next: boolean) => {
    setDemo(next);
    await flushQueuedSave();
    // Undo the optimistic tick if the server refused, so the box matches the screens.
    if (!(await saveConfig({ demo: next }))) setDemo(!next);
  };

  const onDemoFull = async (next: boolean) => {
    setDemoFull(next);
    await flushQueuedSave();
    if (!(await saveConfig({ demoMode: next ? "full" : "showreel" }))) setDemoFull(!next);
  };

  const onQuiet = async (next: QuietHours | null) => {
    setQuiet(next);
    await flushQueuedSave();
    await saveConfig({ quiet: next });
  };

  const onOrientation = async (next: "portrait" | "landscape") => {
    if (next === orientation) return;
    setOrientation(next);
    await flushQueuedSave();
    const ok = await saveConfig({ orientation: next });
    if (!ok && lastConfig.current) setOrientation(lastConfig.current.orientation ?? "portrait");
  };

  const onApiOnScreens = async (next: boolean) => {
    if (next === apiOnScreens) return;
    setApiOnScreens(next);
    await flushQueuedSave();
    const ok = await saveConfig({ apiOnScreens: next });
    if (!ok && lastConfig.current) setApiOnScreens(lastConfig.current.apiOnScreens !== false);
  };

  const onTheme = async (next: string, bg = customBg, glow = customGlow) => {
    setThemeKey(next);
    if (next === "custom") {
      setCustomBg(bg);
      setCustomGlow(glow);
    }
    await flushQueuedSave();
    const patch: { theme: string; customBg?: string; customGlow?: string } = { theme: next };
    if (next === "custom") {
      patch.customBg = bg;
      patch.customGlow = glow;
    }
    const ok = await saveConfig(patch);
    if (!ok && lastConfig.current) {
      setThemeKey(lastConfig.current.theme ?? "phosphor");
    }
  };

  const onCustomColor = async (which: "bg" | "glow", value: string) => {
    const bg = which === "bg" ? value : customBg;
    const glow = which === "glow" ? value : customGlow;
    if (which === "bg") setCustomBg(value);
    else setCustomGlow(value);
    await flushQueuedSave();
    await saveConfig({ theme: "custom", customBg: bg, customGlow: glow });
  };

  /**
   * A new face brings its own first colorway, unless the theme is already one
   * of its colorways or a classic preset or custom (those suit every face).
   * Face and theme go in one patch, so the screens never paint a half-switch.
   */
  const onFace = async (next: string) => {
    if (next === faceKey) return;
    const own = faceColorways(next);
    const themeSuits =
      themeKey === "custom" || THEME_PRESETS.some((preset) => preset.key === themeKey) || own.some((c) => c.key === themeKey);
    const nextTheme = themeSuits ? undefined : (own[0]?.key ?? "phosphor");
    setFaceKey(next);
    if (nextTheme) setThemeKey(nextTheme);
    await flushQueuedSave();
    const ok = await saveConfig(nextTheme ? { face: next, theme: nextTheme } : { face: next });
    if (!ok && lastConfig.current) {
      setFaceKey(findFace(lastConfig.current.face).key);
      setThemeKey(lastConfig.current.theme ?? "phosphor");
    }
  };

  const themeStore = { theme: themeKey, customBg, customGlow };
  /** The palette the mini swatch renders with — updates live while picking. */
  const activeTheme: ThemeSpec = screenTheme(themeStore, faceKey);
  /** What the CYD paints: the face it draws (classic when its firmware lacks this one) decides the palette. */
  const cydTheme: ThemeSpec = screenTheme(themeStore, cydFace(faceKey));
  const faceSpec = findFace(faceKey);
  const ownColorways = faceColorways(faceKey);

  const commitPollInterval = async (sec: number) => {
    // Tabbing through the slider fires onKeyUp without changing the value.
    const current = lastConfig.current;
    if (current && Math.round(current.pollIntervalMs / 1000) === sec) return;
    await flushQueuedSave();
    const ok = await saveConfig({ pollIntervalMs: sec * 1000 });
    if (!ok && lastConfig.current) {
      setPollSec(Math.round(lastConfig.current.pollIntervalMs / 1000));
    }
  };

  /**
   * Commits on blur, validating warn and crit as a pair (either may have a
   * draft). An invalid pair keeps the drafts on screen with a message saying
   * which field to move — clearing the typo out from under the user made the
   * old flow look like the save silently succeeded.
   */
  const commitThreshold = (feed: ConfigFeed, key: "warnAt" | "critAt") => {
    const warnKey = `${feed.id}:warnAt`;
    const critKey = `${feed.id}:critAt`;
    const rawWarn = thresholdDrafts[warnKey];
    const rawCrit = thresholdDrafts[critKey];
    if (rawWarn === undefined && rawCrit === undefined) return;
    const warnAt = rawWarn === undefined ? feed.warnAt : Math.round(Number(rawWarn));
    const critAt = rawCrit === undefined ? feed.critAt : Math.round(Number(rawCrit));
    const sane = (n: number) => Number.isFinite(n) && n >= 1 && n <= 100;
    if (!sane(warnAt) || !sane(critAt)) {
      setError("Alert thresholds must be whole numbers from 1 to 100.");
      return;
    }
    if (warnAt >= critAt) {
      setError(
        key === "warnAt"
          ? `Warn must stay below crit (${critAt}%) — lower WARN, or raise CRIT first.`
          : `Crit must stay above warn (${warnAt}%) — raise CRIT, or lower WARN first.`,
      );
      return;
    }
    setThresholdDrafts((prev) => {
      const next = { ...prev };
      delete next[warnKey];
      delete next[critKey];
      return next;
    });
    setError(null);
    onFeed(feed.id, { warnAt, critAt });
  };

  /** Limits go straight to the server (not through the debounced rename queue). */
  const commitLimit = async (feed: ConfigFeed, key: WindowKey) => {
    const draftKey = `${feed.id}:${key}`;
    const raw = limitDrafts[draftKey];
    setLimitDrafts((prev) => {
      const next = { ...prev };
      delete next[draftKey];
      return next;
    });
    if (raw === undefined) return;
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) {
      setError("Limits must be positive numbers.");
      return;
    }
    if (value === feed.limits[key]) return;
    setError(null);
    await flushQueuedSave();
    await saveConfig({
      feeds: [{ id: feed.id, limits: { ...feed.limits, [key]: value } }],
    });
  };

  const feedRequest = async (init: RequestInit & { url?: string }, okNote: string) => {
    setBusy(true);
    try {
      const { url = "/api/config", ...rest } = init;
      const res = await fetch(url, { headers: JSON_HEADERS, ...rest });
      const data = (await res.json()) as ConfigPayload & { error?: string };
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      applyConfig(data);
      setError(null);
      setNote(okNote);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed.");
      setNote(null);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addManualFeed = async () => {
    await flushQueuedSave();
    const ok = await feedRequest(
      {
        method: "POST",
        body: JSON.stringify({
          label: feedDraft.label.trim(),
          short: feedDraft.short.trim(),
          unit: feedDraft.unit.trim(),
          group: feedDraft.group,
          limits: {
            hour: Number(feedDraft.hour),
            day: Number(feedDraft.day),
            week: Number(feedDraft.week),
          },
        }),
      },
      `Added ${feedDraft.label.trim()}.`,
    );
    if (ok) setFeedDraft(EMPTY_FEED_DRAFT);
  };

  const restoreProvider = async (source: string) => {
    await flushQueuedSave();
    await feedRequest(
      { method: "POST", body: JSON.stringify({ source }) },
      `Restored ${SOURCE_PROVIDER[source] ?? source}.`,
    );
  };

  const deleteFeed = async (feed: ConfigFeed) => {
    setConfirmDelete(null);
    await flushQueuedSave(feed.id);
    await feedRequest(
      { url: `/api/config?id=${encodeURIComponent(feed.id)}`, method: "DELETE" },
      `Deleted ${feed.label}.`,
    );
  };

  const logUsage = async (feed: ConfigFeed) => {
    const amount = Number(ingestDrafts[feed.id] ?? "1");
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Log a positive amount.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/ingest", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ feedId: feed.id, amount }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
      setError(null);
      setNote(`Logged ${amount} ${feed.unit} to ${feed.label}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed.");
      setNote(null);
    } finally {
      setBusy(false);
    }
  };

  const saveSecret = async (name: string, value: string) => {
    setBusy(true);
    try {
      const res = await fetch("/api/config/secrets", {
        method: "PUT",
        headers: JSON_HEADERS,
        body: JSON.stringify({ [name]: value }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        secrets?: Record<string, SecretStatus>;
        configuredSources?: string[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || `Save failed (${res.status})`);
      if (data.secrets) {
        const secrets = data.secrets;
        setConfig((prev) =>
          prev
            ? { ...prev, secrets, configuredSources: data.configuredSources ?? prev.configuredSources }
            : prev,
        );
      }
      setDrafts((prev) => ({ ...prev, [name]: "" }));
      setError(null);
      setNote(value ? `${name} stored.` : `${name} cleared.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed.");
      setNote(null);
    } finally {
      setBusy(false);
    }
  };

  const runCollectors = async () => {
    setBusy(true);
    setNote("Running collectors…");
    try {
      const res = await fetch("/api/collect", { method: "POST", headers: JSON_HEADERS });
      const data = (await res.json()) as CollectorStatus & { error?: string };
      if (!res.ok) throw new Error(data.error || `Collect failed (${res.status})`);
      setCollectors(data);
      setError(null);
      setNote("Collectors finished.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Collect failed.");
      setNote(null);
    } finally {
      setBusy(false);
    }
  };

  const draftValid =
    feedDraft.label.trim().length > 0 &&
    (["hour", "day", "week"] as WindowKey[]).every((key) => Number(feedDraft[key]) > 0);

  const secretFields = config?.secretFields ?? [];
  const providerStatus = (source: string): CollectorProviderStatus | undefined =>
    collectors?.providers.find((provider) => provider.id === source);
  const missingSources = RESTORABLE_SOURCES.filter(
    (source) => !feeds.some((feed) => feed.source === source),
  );

  const renderSecret = (field: SecretField) => {
    const status = config?.secrets[field.key];
    const fromEnv = status?.source === "env";
    const draft = drafts[field.key] ?? "";
    // CLAUDE_USAGE / CODEX_USAGE / GROK_USAGE / ANTIGRAVITY_USAGE are on/off opt-ins, not
    // credentials — a masked password field asking for a "1" is the wrong control.
    const isFlag = FLAG_SECRET_KEYS.includes(field.key);
    const flagLabel =
      field.key === "CODEX_USAGE"
        ? "READING THE LOCAL CODEX LOGIN"
        : field.key === "GROK_USAGE"
          ? "READING THE LOCAL GROK LOGIN"
          : field.key === "ANTIGRAVITY_USAGE"
            ? "RUNNING THE LOCAL AGY /USAGE"
            : "READING THE LOCAL CLAUDE CODE LOGIN";
    return (
      <div key={field.key} className="rounded-sm p-2.5" style={wellStyle}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-[11px]" style={{ color: phosphor.dim }}>
            {field.key}
          </span>
          <span className="text-[11px]" style={{ color: status?.set ? phosphor.glow : phosphor.dim }}>
            {status?.set ? (isFlag ? "on" : `set ${status.hint}`) : isFlag ? "off" : "not set"}
            {fromEnv ? " · env" : ""}
          </span>
        </div>
        <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
          {field.hint}
        </p>
        {isFlag ? (
          <div className="mt-2">
            <Toggle
              checked={Boolean(status?.set)}
              disabled={busy || fromEnv}
              label={status?.set ? flagLabel : "OPT IN"}
              onChange={(value) => void saveSecret(field.key, value ? "1" : "")}
            />
          </div>
        ) : (
          <div className="mt-2 flex items-end gap-2">
            <div className="flex-1">
              <Field
                label={status?.set ? "REPLACE VALUE" : "PASTE VALUE"}
                type="password"
                value={draft}
                placeholder={fromEnv ? "set in the environment" : "paste value"}
                onChange={(value) => setDrafts((prev) => ({ ...prev, [field.key]: value }))}
              />
            </div>
            <Action
              disabled={busy || fromEnv || !draft.trim()}
              onClick={() => void saveSecret(field.key, draft.trim())}
            >
              SAVE
            </Action>
            <Action
              tone="quiet"
              disabled={busy || status?.source !== "file"}
              onClick={() => void saveSecret(field.key, "")}
            >
              CLEAR
            </Action>
          </div>
        )}
        {fromEnv && (
          <p className="mt-1 text-[11px]" style={{ color: phosphor.warn }}>
            Set in the server environment — the env value wins, so edits here would have no
            effect. Change it in .env and restart.
          </p>
        )}
      </div>
    );
  };

  const renderFeed = (feed: ConfigFeed) => {
    const manual = feed.source === "manual";
    const usd = feed.unit === "usd";
    const providerName = SOURCE_PROVIDER[feed.source];
    const fields = providerName
      ? secretFields.filter((field) => field.provider === providerName)
      : [];
    const live = providerStatus(feed.source);
    // Prefer the server's check: some feeds need every field (Grok: key + team
    // id), others accept one of several (Cursor's user id is optional).
    const configured =
      fields.length === 0 ||
      (config?.configuredSources
        ? config.configuredSources.includes(feed.source)
        : fields.some((field) => config?.secrets[field.key]?.set));

    return (
      <div
        key={feed.id}
        className="rounded-sm p-3"
        style={{ ...wellStyle, opacity: feed.enabled ? 1 : 0.55 }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3
            className="text-[13px] tracking-[0.14em]"
            style={{ color: phosphor.text, fontFamily: "var(--font-display)" }}
          >
            {feed.label || feed.short || feed.id}
          </h3>
          <div className="flex items-center gap-4">
            <Toggle
              checked={feed.enabled}
              label="ENABLED"
              onChange={(value) => onFeed(feed.id, { enabled: value })}
            />
            <Toggle
              checked={feed.ghost}
              label="GHOST"
              accent={phosphor.accent}
              onChange={(value) => onFeed(feed.id, { ghost: value })}
            />
            {manual && (
              <Toggle
                checked={feed.group === "api"}
                label="API PAGE"
                accent={phosphor.accent}
                onChange={(value) => onFeed(feed.id, { group: value ? "api" : "sub" })}
              />
            )}
            {manual &&
              (confirmDelete === feed.id ? (
                <Action tone="danger" disabled={busy} onClick={() => void deleteFeed(feed)}>
                  CONFIRM DELETE
                </Action>
              ) : (
                <Action tone="quiet" disabled={busy} onClick={() => setConfirmDelete(feed.id)}>
                  DELETE
                </Action>
              ))}
          </div>
        </div>
        <p className="mt-1 text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
          {manual ? "MANUAL" : feed.source.toUpperCase()} · {feed.unit}
          {!manual && (
            <span className="ml-2" style={{ color: configured ? phosphor.glow : phosphor.warn }}>
              {configured
                ? "CONFIGURED"
                : fields.some((field) => config?.secrets[field.key]?.set)
                  ? "INCOMPLETE"
                  : "NO KEY"}
            </span>
          )}
        </p>

        {live && (
          <p className="mt-1.5 text-[11px]">
            <span className="tracking-[0.14em]" style={{ color: collectorStateColor(live.state) }}>
              {live.state === "ok" ? "LIVE" : live.state.toUpperCase()}
            </span>
            <span className="ml-2" style={{ color: phosphor.dim }}>
              {live.detail}
            </span>
          </p>
        )}

        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <Field label="LABEL" value={feed.label} onChange={(value) => onFeed(feed.id, { label: value })} />
          <Field
            label="SHORT (DEVICE)"
            value={feed.short}
            maxLength={18}
            onChange={(value) => onFeed(feed.id, { short: value })}
          />
          <div className="grid grid-cols-2 gap-2">
            {(["warnAt", "critAt"] as const).map((key) => (
              <Field
                key={key}
                label={key === "warnAt" ? "WARN %" : "CRIT %"}
                type="number"
                value={thresholdDrafts[`${feed.id}:${key}`] ?? String(feed[key])}
                onChange={(value) =>
                  setThresholdDrafts((prev) => ({ ...prev, [`${feed.id}:${key}`]: value }))
                }
                onBlur={() => commitThreshold(feed, key)}
              />
            ))}
          </div>
          {usd && (
            <Field
              label="BUDGET $ (BAR SCALE)"
              type="number"
              value={limitDrafts[`${feed.id}:week`] ?? String(feed.limits.week)}
              onChange={(value) =>
                setLimitDrafts((prev) => ({ ...prev, [`${feed.id}:week`]: value }))
              }
              onBlur={() => void commitLimit(feed, "week")}
            />
          )}
        </div>

        {fields.length > 0 && <div className="mt-2 flex flex-col gap-2">{fields.map(renderSecret)}</div>}

        {!manual && PROVIDER_NOTES[feed.source] && (
          <details className="mt-2">
            <summary className="cursor-pointer text-[11px]" style={{ color: phosphor.accent }}>
              How this feed gets data
            </summary>
            <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
              {PROVIDER_NOTES[feed.source]}
            </p>
          </details>
        )}

        {manual && (
          <div className="mt-2">
            <div className="grid grid-cols-3 gap-2">
              {(["hour", "day", "week"] as WindowKey[]).map((key) => (
                <Field
                  key={key}
                  label={`${key.toUpperCase()} LIMIT`}
                  type="number"
                  value={limitDrafts[`${feed.id}:${key}`] ?? String(feed.limits[key])}
                  onChange={(value) =>
                    setLimitDrafts((prev) => ({ ...prev, [`${feed.id}:${key}`]: value }))
                  }
                  onBlur={() => void commitLimit(feed, key)}
                />
              ))}
            </div>
            <details className="mt-2">
              <summary className="cursor-pointer text-[11px]" style={{ color: phosphor.accent }}>
                How this feed gets data
              </summary>
              <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
                Manual feeds have no collector — your scripts push usage, and the amount counts
                against all three windows:
              </p>
              <code
                className="mt-1 block overflow-x-auto rounded-sm p-2 text-[10px]"
                style={{ background: phosphor.panel, color: phosphor.text }}
              >
                {`curl -X POST ${origin || "http://localhost:43127"}/api/ingest -H "content-type: application/json" -d '{"feedId":"${feed.id}","amount":1}'`}
              </code>
              <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
                If the server sets QUOTA_TOKEN, add{" "}
                <code style={{ color: phosphor.text }}>-H &quot;X-Quota-Token: &lt;token&gt;&quot;</code>.
              </p>
            </details>
            <div className="mt-2 flex items-end gap-2">
              <div className="w-28">
                <Field
                  label={`LOG ${feed.unit.toUpperCase()}`}
                  type="number"
                  value={ingestDrafts[feed.id] ?? "1"}
                  onChange={(value) => setIngestDrafts((prev) => ({ ...prev, [feed.id]: value }))}
                />
              </div>
              <Action disabled={busy} onClick={() => void logUsage(feed)}>
                LOG USAGE
              </Action>
            </div>
          </div>
        )}
      </div>
    );
  };

  const alertFields = secretFields.filter((field) => field.provider === "Alerts");

  return (
    <div
      className="min-h-screen w-full px-4 py-8"
      style={{ background: phosphor.bg, color: phosphor.text, fontFamily: "var(--font-share)" }}
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <SiteNav title={title || "USAGE MONITOR"} active="settings" />

        {(error || note || busy) && (
          <p
            role="status"
            aria-live="polite"
            className="rounded-sm px-3 py-2 text-[12px]"
            style={{
              ...panelStyle,
              color: error ? phosphor.crit : phosphor.glow,
              borderColor: error ? `${phosphor.crit}55` : phosphor.line,
            }}
          >
            {error ?? note ?? "Saving…"}
          </p>
        )}

        <section className="rounded-sm p-4" style={panelStyle}>
          <h2 className="text-[11px] tracking-[0.22em]" style={{ color: phosphor.accent }}>
            DISPLAY
          </h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field
              label={`TITLE (${TITLE_MAX} CHARS, DEVICE HEADER)`}
              value={title}
              maxLength={TITLE_MAX}
              placeholder="USAGE MONITOR"
              onChange={onTitle}
            />
            <div className="flex flex-col gap-1">
              <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
                ORIENTATION
              </span>
              <div className="flex gap-2" role="radiogroup" aria-label="Screen orientation">
                {(["portrait", "landscape"] as const).map((value) => {
                  const active = orientation === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={busy}
                      onClick={() => void onOrientation(value)}
                      className="h-8 flex-1 rounded-sm text-[11px] tracking-[0.14em] transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
                      style={{
                        background: active ? `${phosphor.glow}22` : "transparent",
                        border: `1px solid ${active ? phosphor.glow : phosphor.line}`,
                        color: active ? phosphor.glow : phosphor.dim,
                      }}
                    >
                      {value === "portrait" ? "PORTRAIT 240×320" : "LANDSCAPE 320×240"}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px]" style={{ color: phosphor.dim }}>
                The device rotates on its next poll — no reflash needed.
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
                API FEEDS ON SCREENS
              </span>
              <div className="flex gap-2" role="radiogroup" aria-label="API feeds on the screens">
                {([true, false] as const).map((value) => {
                  const active = apiOnScreens === value;
                  return (
                    <button
                      key={String(value)}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={busy}
                      onClick={() => void onApiOnScreens(value)}
                      className="h-8 flex-1 rounded-sm text-[11px] tracking-[0.14em] transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
                      style={{
                        background: active ? `${phosphor.glow}22` : "transparent",
                        border: `1px solid ${active ? phosphor.glow : phosphor.line}`,
                        color: active ? phosphor.glow : phosphor.dim,
                      }}
                    >
                      {value ? "SHOW" : "HIDE"}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px]" style={{ color: phosphor.dim }}>
                Hide keeps API balances off the CYD and phone display; the dashboard still lists them. Demo
                mode always shows its own roster.
              </p>
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
                POLL INTERVAL — {pollSec}S
              </span>
              <input
                type="range"
                min={5}
                max={10}
                step={1}
                value={pollSec}
                disabled={busy}
                onChange={(event) => setPollSec(Number(event.target.value))}
                onPointerUp={() => void commitPollInterval(pollSec)}
                onKeyUp={() => void commitPollInterval(pollSec)}
                className="h-8"
                style={{ accentColor: phosphor.accent }}
              />
            </label>
          </div>

          <div
            className="mt-4 rounded-sm p-3"
            style={{ background: phosphor.well, border: `1px solid ${demo ? phosphor.warn : phosphor.line}` }}
          >
            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={demo}
                disabled={busy}
                onChange={(event) => void onDemo(event.target.checked)}
                style={{ accentColor: phosphor.warn, width: 16, height: 16 }}
              />
              <span
                className="text-[13px] tracking-[0.14em]"
                style={{ color: demo ? phosphor.warn : phosphor.text }}
              >
                DEMO MODE {demo ? "— ON (FAKE NUMBERS)" : "— OFF"}
              </span>
            </label>
            <p className="mt-2 text-[11px]" style={{ color: phosphor.dim }}>
              For screen recordings: the device and the LCD preview play a 64-second scripted story
              on four API feeds (one climbs through warn and crit, then resets) instead of your real
              numbers. Switching it on restarts the story on both screens. The dashboard&apos;s FEEDS
              panel still shows the real values, collectors keep running, and nothing stored is
              changed — switch it off and the device is back to real numbers on the next poll.
            </p>
            <label className="mt-3 flex items-center gap-3">
              <input
                type="checkbox"
                checked={demoFull}
                disabled={busy}
                onChange={(event) => void onDemoFull(event.target.checked)}
                style={{ accentColor: phosphor.warn, width: 14, height: 14 }}
              />
              <span className="text-[12px] tracking-[0.14em]" style={{ color: phosphor.text }}>
                FULL ROSTER (QA)
              </span>
            </label>
            <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
              Instead of the story, fake numbers on every configured feed, for checking layouts with
              a full screen.
            </p>
          </div>

          <div className="mt-3 rounded-sm p-3" style={wellStyle}>
            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={quiet !== null}
                disabled={busy}
                onChange={(event) => void onQuiet(event.target.checked ? DEFAULT_QUIET : null)}
                style={{ accentColor: phosphor.accent }}
              />
              <span className="text-[12px] tracking-[0.14em]" style={{ color: phosphor.text }}>
                QUIET HOURS
              </span>
            </label>
            <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
              The device dims between these times, read from the server&apos;s local clock. A start
              after the end wraps past midnight.
            </p>
            {quiet && (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <Field
                  label="START"
                  type="time"
                  value={quiet.start}
                  onChange={(value) => value && void onQuiet({ ...quiet, start: value })}
                />
                <Field
                  label="END"
                  type="time"
                  value={quiet.end}
                  onChange={(value) => value && void onQuiet({ ...quiet, end: value })}
                />
              </div>
            )}
          </div>

          <div className="mt-3 rounded-sm p-3" style={wellStyle}>
            <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
              DISPLAY FACE
            </span>
            <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
              The look of both screens. The phone draws every face; the CYD draws the ones marked CYD and
              shows Classic for the rest. Picking a face also picks its first colorway.
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Display face">
              {FACE_LIST.map((face) => {
                const active = faceKey === face.key;
                return (
                  <button
                    key={face.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={busy}
                    onClick={() => void onFace(face.key)}
                    className="rounded-sm px-2 py-2 text-left transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
                    style={{
                      background: active ? `${phosphor.glow}18` : "transparent",
                      border: `1px solid ${active ? phosphor.glow : phosphor.line}`,
                    }}
                  >
                    <span className="flex items-center justify-between gap-2 text-[11px] tracking-[0.12em]" style={{ color: active ? phosphor.glow : phosphor.text }}>
                      {face.name.toUpperCase()}
                      <span className="text-[9px] tracking-[0.1em]" style={{ color: phosphor.dim }}>
                        {face.cyd ? "PHONE + CYD" : "PHONE"}
                      </span>
                    </span>
                    <span className="mt-1 block text-[10px] leading-snug" style={{ color: phosphor.dim }}>
                      {face.pitch}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-3 rounded-sm p-3" style={wellStyle}>
            <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
              DISPLAY THEME
            </span>
            <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
              Palette for the device LCD and the web preview. The device repaints on its next poll.
            </p>
            {ownColorways.length > 0 && (
              <>
                <span className="mt-2 block text-[10px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
                  {faceSpec.name.toUpperCase()} COLORWAYS
                </span>
                <div className="mt-1 flex gap-2" role="radiogroup" aria-label={`${faceSpec.name} colorways`}>
                  {ownColorways.map((preset) => {
                    const active = themeKey === preset.key;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={busy}
                        title={preset.name}
                        onClick={() => void onTheme(preset.key)}
                        className="flex-1 rounded-sm px-2 py-2 text-[11px] tracking-[0.12em] transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
                        style={{
                          background: preset.bg,
                          border: `1px solid ${active ? preset.glow : phosphor.line}`,
                          color: preset.inkOnPanel ? preset.panel : preset.text,
                          boxShadow: active ? `inset 0 0 0 1px ${preset.glow}` : "none",
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className="mb-1 block h-3 w-full rounded-sm"
                          style={{
                            background: `linear-gradient(90deg, ${preset.panel} 25%, ${preset.glow} 25%, ${preset.glow} 50%, ${preset.accent} 50%, ${preset.accent} 75%, ${preset.crit} 75%)`,
                          }}
                        />
                        {preset.name.toUpperCase()}
                      </button>
                    );
                  })}
                </div>
                <span className="mt-3 block text-[10px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
                  CLASSIC PALETTES
                </span>
              </>
            )}
            <div
              className="mt-2 flex gap-2"
              role="radiogroup"
              aria-label="Display theme"
            >
              {THEME_PRESETS.map((preset) => {
                const active = themeKey === preset.key;
                return (
                  <button
                    key={preset.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={busy}
                    title={preset.name}
                    onClick={() => void onTheme(preset.key)}
                    className="flex-1 rounded-sm px-2 py-2 text-[11px] tracking-[0.12em] transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
                    style={{
                      background: active ? `${preset.glow}22` : preset.bg,
                      border: `1px solid ${active ? preset.glow : phosphor.line}`,
                      color: active ? preset.glow : preset.dim,
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="mb-1 block h-3 w-full rounded-sm"
                      style={{
                        background: `linear-gradient(90deg, ${preset.bg} 33%, ${preset.glow} 33%, ${preset.glow} 66%, ${preset.accent} 66%)`,
                      }}
                    />
                    {preset.name.toUpperCase()}
                  </button>
                );
              })}
              <button
                type="button"
                role="radio"
                aria-checked={themeKey === "custom"}
                disabled={busy}
                onClick={() => void onTheme("custom")}
                className="flex-1 rounded-sm px-2 py-2 text-[11px] tracking-[0.12em] transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
                style={{
                  background: themeKey === "custom" ? `${activeTheme.glow}22` : "transparent",
                  border: `1px solid ${themeKey === "custom" ? activeTheme.glow : phosphor.line}`,
                  color: themeKey === "custom" ? activeTheme.glow : phosphor.dim,
                }}
              >
                <span
                  aria-hidden="true"
                  className="mb-1 block h-3 w-full rounded-sm"
                  style={{
                    background: `linear-gradient(90deg, ${activeTheme.bg} 33%, ${activeTheme.glow} 33%, ${activeTheme.glow} 66%, ${activeTheme.accent} 66%)`,
                  }}
                />
                CUSTOM
              </button>
            </div>

            {themeKey === "custom" && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="flex items-center justify-between gap-3 rounded-sm p-2" style={{ background: phosphor.panel, border: `1px solid ${phosphor.line}` }}>
                  <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
                    BACKGROUND
                  </span>
                  <input
                    type="color"
                    value={customBg}
                    disabled={busy}
                    onChange={(event) => void onCustomColor("bg", event.target.value)}
                    className="h-8 w-14 cursor-pointer rounded-sm"
                    aria-label="Custom background color"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 rounded-sm p-2" style={{ background: phosphor.panel, border: `1px solid ${phosphor.line}` }}>
                  <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
                    GLOW / ACCENT
                  </span>
                  <input
                    type="color"
                    value={customGlow}
                    disabled={busy}
                    onChange={(event) => void onCustomColor("glow", event.target.value)}
                    className="h-8 w-14 cursor-pointer rounded-sm"
                    aria-label="Custom glow color"
                  />
                </label>
                <p className="text-[11px] sm:col-span-2" style={{ color: phosphor.dim }}>
                  Panel, line, text, and dim shades derive from these two. Warn/crit stay amber/red.
                </p>
              </div>
            )}

            <div
              className="mt-3 rounded-sm p-3"
              style={{
                background: cydTheme.bg,
                border: `1px solid ${cydTheme.line}`,
                fontFamily: "var(--font-lcd)",
              }}
              aria-hidden="true"
            >
              <div className="flex items-center justify-between text-[10px]" style={{ color: cydTheme.glow }}>
                <span>{(title || "USAGE MONITOR").toUpperCase()}</span>
                <span style={{ color: cydTheme.text }}>18:52:08</span>
              </div>
              <div className="mt-2 flex flex-col gap-1.5">
                {[
                  { n: "CLAUDE", p: 82, lv: cydTheme.crit },
                  { n: "Z.AI", p: 23, lv: cydTheme.glow },
                  { n: "CURSOR", p: 47, lv: cydTheme.warn },
                ].map((row) => (
                  <div key={row.n} className="flex items-center gap-2">
                    <span className="w-16 text-[9px]" style={{ color: cydTheme.text }}>
                      {row.n}
                    </span>
                    <div
                      className="h-2 flex-1 rounded-sm"
                      style={{ background: cydTheme.panel }}
                    >
                      <div
                        className="h-2 rounded-sm"
                        style={{ width: `${row.p}%`, background: row.lv }}
                      />
                    </div>
                    <span className="w-8 text-right text-[9px]" style={{ color: cydTheme.dim }}>
                      {row.p}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-3 rounded-sm p-3" style={wellStyle}>
            <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
              DEVICE ENDPOINT
            </span>
            <code className="mt-1 block text-[11px]" style={{ color: phosphor.text }}>
              {origin ? `${origin}/api/device` : "http://<lan-ip>:43127/api/device"}
            </code>
            <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
              Enter this URL (with your LAN IP) in the device&apos;s captive setup portal — or bake
              it into firmware/include/secrets.h before flashing. If the server sets DEVICE_TOKEN,
              the device sends it as X-Quota-Token.
            </p>
          </div>
        </section>

        <section className="rounded-sm p-4" style={panelStyle}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[11px] tracking-[0.22em]" style={{ color: phosphor.accent }}>
              FEEDS
            </h2>
            <Action disabled={busy} onClick={() => void runCollectors()}>
              RUN COLLECTORS NOW
            </Action>
          </div>
          <p className="mt-1 mb-3 text-[11px]" style={{ color: phosphor.dim }}>
            Each card is one meter on the device: its name, alert thresholds, and — for live
            providers — the credential that feeds it. Disabled feeds vanish from the device and stop
            being polled; ghosted feeds still show, dim and sorted last. Collector feeds without a
            credential stay here but are dropped from the device roster and the dashboard. The two
            headings mirror the device&apos;s roster pages.
          </p>
          {(["sub", "api"] as const).map((group) => {
            const members = feeds.filter((feed) => feed.group === group);
            if (members.length === 0) return null;
            return (
              <div key={group} className="mb-3">
                <h3
                  className="mb-2 text-[11px] tracking-[0.22em]"
                  style={{ color: phosphor.dim, fontFamily: "var(--font-display)" }}
                >
                  {group === "sub" ? "SUBSCRIPTION PAGE" : "API PAGE"}
                </h3>
                <div className="flex flex-col gap-3">{members.map(renderFeed)}</div>
              </div>
            );
          })}
          {feeds.length === 0 && (
            <p className="text-[12px]" style={{ color: phosphor.dim }}>
              {config === null ? "LOADING…" : "No feeds yet."}
            </p>
          )}
        </section>

        <section className="rounded-sm p-4" style={panelStyle}>
          <h2 className="text-[11px] tracking-[0.22em]" style={{ color: phosphor.accent }}>
            ALERTS
          </h2>
          <p className="mt-1 mb-3 text-[11px]" style={{ color: phosphor.dim }}>
            When a feed crosses its CRIT%, the server posts one webhook message (and one on
            recovery), at most one per feed per hour.
          </p>
          <div className="flex flex-col gap-2">{alertFields.map(renderSecret)}</div>
        </section>

        <section className="rounded-sm p-4" style={panelStyle}>
          <h2 className="text-[11px] tracking-[0.22em]" style={{ color: phosphor.accent }}>
            ADD FEED
          </h2>
          {missingSources.length > 0 && (
            <div className="mt-2 mb-3">
              <p className="text-[11px]" style={{ color: phosphor.dim }}>
                Providers missing from the roster can be restored with their defaults:
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {missingSources.map((source) => (
                  <Action key={source} disabled={busy} onClick={() => void restoreProvider(source)}>
                    RESTORE {SOURCE_PROVIDER[source].toUpperCase()}
                  </Action>
                ))}
              </div>
            </div>
          )}
          <p className="mt-1 mb-3 text-[11px]" style={{ color: phosphor.dim }}>
            A manual feed is for scripts and anything without a collector — it only moves when
            something POSTs to /api/ingest. Every supported provider already has a card above; add
            its API key there and it polls itself.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field
              label="LABEL"
              value={feedDraft.label}
              placeholder="Build minutes"
              onChange={(value) => setFeedDraft((prev) => ({ ...prev, label: value }))}
            />
            <Field
              label="SHORT (DEVICE)"
              value={feedDraft.short}
              maxLength={18}
              placeholder="BUILD MIN"
              onChange={(value) => setFeedDraft((prev) => ({ ...prev, short: value }))}
            />
            <Field
              label="UNIT"
              value={feedDraft.unit}
              maxLength={8}
              onChange={(value) => setFeedDraft((prev) => ({ ...prev, unit: value }))}
            />
            <div className="flex flex-col gap-1">
              <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
                DEVICE PAGE
              </span>
              <div className="flex gap-2" role="radiogroup" aria-label="Device page for the new feed">
                {(["sub", "api"] as const).map((value) => {
                  const active = feedDraft.group === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setFeedDraft((prev) => ({ ...prev, group: value }))}
                      className="h-8 flex-1 rounded-sm text-[11px] tracking-[0.14em] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)]"
                      style={{
                        background: active ? `${phosphor.glow}22` : "transparent",
                        border: `1px solid ${active ? phosphor.glow : phosphor.line}`,
                        color: active ? phosphor.glow : phosphor.dim,
                      }}
                    >
                      {value === "sub" ? "SUBSCRIPTION" : "API"}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(["hour", "day", "week"] as WindowKey[]).map((key) => (
                <Field
                  key={key}
                  label={key.toUpperCase()}
                  type="number"
                  value={feedDraft[key]}
                  onChange={(value) => setFeedDraft((prev) => ({ ...prev, [key]: value }))}
                />
              ))}
            </div>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <Action disabled={busy || !draftValid} onClick={() => void addManualFeed()}>
              ADD MANUAL FEED
            </Action>
            <span className="text-[11px]" style={{ color: phosphor.dim }}>
              Needs a label and positive hour/day/week limits.
            </span>
          </div>
        </section>

        <FirmwareUpdater />
      </div>
    </div>
  );
}

export default function ConfigPage() {
  return (
    <AuthGate>
      <ConfigForm />
    </AuthGate>
  );
}
