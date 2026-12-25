"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { DEFAULT_FACE_KEY, findFace } from "@/lib/faces";
import { faceColorways, THEME_PRESETS } from "@/lib/theme";
import type { CollectorProviderStatus, CollectorStatus, WindowKey } from "@/lib/types";
import { RESTORABLE_SOURCES, SOURCE_PROVIDER } from "./providers";
import {
  EMPTY_FEED_DRAFT,
  type ConfigContextValue,
  type ConfigFeed,
  type ConfigPatch,
  type ConfigPayload,
  type Drafts,
  type FeedDraft,
  type QuietHours,
  type SecretStatus,
} from "./types";

export const TITLE_MAX = 14;

/** The PATCH body only carries the fields /config owns. */
function feedPatches(feeds: ConfigFeed[]) {
  return feeds.map((feed) => ({
    id: feed.id,
    label: feed.label,
    short: feed.short,
    color: feed.color,
    ghost: feed.ghost,
    group: feed.group,
    enabled: feed.enabled,
    warnAt: feed.warnAt,
    critAt: feed.critAt,
  }));
}

/** Auth rides the HttpOnly session cookie, so every write just declares JSON. */
const JSON_HEADERS = { "content-type": "application/json" } as const;

/** Drops entries keyed `feedId` or `feedId:field` whose feed is gone; returns `prev` itself when nothing changed. */
function keepDraftsFor(feeds: ConfigFeed[], prev: Drafts): Drafts {
  const ids = new Set(feeds.map((feed) => feed.id));
  const kept = Object.entries(prev).filter(([key]) => ids.has(key.split(":")[0]));
  return kept.length === Object.keys(prev).length ? prev : Object.fromEntries(kept);
}

const ConfigContext = createContext<ConfigContextValue | null>(null);

/** Everything the settings sections share: the loaded config, unsaved drafts, and every server call. */
export function useConfig(): ConfigContextValue {
  const value = useContext(ConfigContext);
  if (!value) throw new Error("useConfig needs a <ConfigProvider> above it.");
  return value;
}

export function ConfigProvider({ children }: { children: React.ReactNode }) {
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
  const [thresholdErrors, setThresholdErrors] = useState<Record<string, string>>({});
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
    // A save from any section lands here, and typed numbers may be waiting in a hidden one:
    // drop only the drafts of deleted feeds. A committed draft is already gone by now.
    setThresholdDrafts((prev) => keepDraftsFor(next.feeds, prev));
    setThresholdErrors((prev) => keepDraftsFor(next.feeds, prev));
    setLimitDrafts((prev) => keepDraftsFor(next.feeds, prev));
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

  /** The bare request. Everything but the queue itself goes through `saveConfig`, which flushes first. */
  const sendPatch = useCallback(
    async (patch: ConfigPatch) => {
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
        void sendPatch({ title: patch.title, feeds: feedPatches(patch.feeds) });
      }, 600);
    },
    [sendPatch],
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
      await sendPatch({
        title: patch.title,
        feeds: feedPatches(patch.feeds.filter((feed) => feed.id !== dropId)),
      });
    },
    [sendPatch],
  );

  /**
   * Queued edits go first: the answer to this patch replaces the local form, so
   * a rename still waiting in the debounce would be painted over.
   */
  const saveConfig = async (patch: ConfigPatch) => {
    await flushQueuedSave();
    return sendPatch(patch);
  };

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
    // Undo the optimistic tick if the server refused, so the box matches the screens.
    if (!(await saveConfig({ demo: next }))) setDemo(!next);
  };

  const onDemoFull = async (next: boolean) => {
    setDemoFull(next);
    if (!(await saveConfig({ demoMode: next ? "full" : "showreel" }))) setDemoFull(!next);
  };

  const onQuiet = async (next: QuietHours | null) => {
    setQuiet(next);
    if (!(await saveConfig({ quiet: next }))) setQuiet(lastConfig.current?.quiet ?? null);
  };

  const onOrientation = async (next: "portrait" | "landscape") => {
    if (next === orientation) return;
    setOrientation(next);
    const ok = await saveConfig({ orientation: next });
    if (!ok && lastConfig.current) setOrientation(lastConfig.current.orientation ?? "portrait");
  };

  const onApiOnScreens = async (next: boolean) => {
    if (next === apiOnScreens) return;
    setApiOnScreens(next);
    const ok = await saveConfig({ apiOnScreens: next });
    if (!ok && lastConfig.current) setApiOnScreens(lastConfig.current.apiOnScreens !== false);
  };

  const onTheme = async (next: string, bg = customBg, glow = customGlow) => {
    setThemeKey(next);
    if (next === "custom") {
      setCustomBg(bg);
      setCustomGlow(glow);
    }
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
    const ok = await saveConfig(nextTheme ? { face: next, theme: nextTheme } : { face: next });
    if (!ok && lastConfig.current) {
      setFaceKey(findFace(lastConfig.current.face).key);
      setThemeKey(lastConfig.current.theme ?? "phosphor");
    }
  };

  const commitPollInterval = async (sec: number) => {
    // Tabbing through the slider fires onKeyUp without changing the value.
    const current = lastConfig.current;
    if (current && Math.round(current.pollIntervalMs / 1000) === sec) return;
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
    const problem =
      !sane(warnAt) || !sane(critAt)
        ? "Alert thresholds must be whole numbers from 1 to 100."
        : warnAt < critAt
          ? null
          : key === "warnAt"
            ? `The warning must be below critical (${critAt}%). Lower it, or raise critical first.`
            : `Critical must be above the warning (${warnAt}%). Raise it, or lower the warning first.`;
    // Kept per feed too: the page-wide error clears on the next save, the bad draft does not.
    setThresholdErrors((prev) => {
      const next = { ...prev };
      if (problem) next[feed.id] = problem;
      else delete next[feed.id];
      return next;
    });
    if (problem) {
      setError(problem);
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
    if (!ok) return null;
    setFeedDraft(EMPTY_FEED_DRAFT);
    return lastConfig.current?.feeds.find((feed) => !feeds.some((known) => known.id === feed.id))?.id ?? null;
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
      setNote(value ? "Saved." : "Removed.");
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed.");
      setNote(null);
      return false;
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

  const value: ConfigContextValue = {
    config,
    origin,
    busy,
    error,
    setError,
    note,
    setNote,
    reload: load,
    saveConfig,
    flushQueuedSave,
    title,
    onTitle,
    orientation,
    onOrientation,
    apiOnScreens,
    onApiOnScreens,
    pollSec,
    setPollSec,
    commitPollInterval,
    quiet,
    onQuiet,
    demo,
    onDemo,
    demoFull,
    onDemoFull,
    faceKey,
    onFace,
    themeKey,
    onTheme,
    customBg,
    customGlow,
    onCustomColor,
    feeds,
    onFeed,
    thresholdDrafts,
    setThresholdDrafts,
    thresholdErrors,
    commitThreshold,
    limitDrafts,
    setLimitDrafts,
    commitLimit,
    feedDraft,
    setFeedDraft,
    draftValid,
    addManualFeed,
    missingSources,
    restoreProvider,
    confirmDelete,
    setConfirmDelete,
    deleteFeed,
    ingestDrafts,
    setIngestDrafts,
    logUsage,
    secretFields,
    drafts,
    setDrafts,
    saveSecret,
    collectors,
    setCollectors,
    providerStatus,
    runCollectors,
  };

  return <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>;
}
