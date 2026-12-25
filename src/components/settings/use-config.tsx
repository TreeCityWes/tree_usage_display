"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { DEFAULT_FACE_KEY, findFace } from "@/lib/faces";
import type { CollectorProviderStatus, CollectorStatus, WindowKey } from "@/lib/types";
import { editsFor, editsPatch, mergeEdits, NO_EDITS, withEdits, type Edits } from "./edits";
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
  /** Changed here and not sent yet. */
  const edits = useRef<Edits>(NO_EDITS);
  /** Refused or lost: still on screen, so the next edit takes them along. */
  const failed = useRef<Edits>(NO_EDITS);
  /** The last save was refused because the session had ended. Signing in shows this page again, and it goes out then. */
  const signedOut = useRef(false);
  /** One request at a time: every answer replaces the local form, so an old one must not arrive after a newer. */
  const requests = useRef<Promise<unknown>>(Promise.resolve());
  /** Last server-acknowledged config, for snapping optimistic controls back on failure. */
  const lastConfig = useRef<ConfigPayload | null>(null);

  const inTurn = useCallback(<T,>(request: () => Promise<T>): Promise<T> => {
    const run = requests.current.then(request, request);
    requests.current = run.catch(() => undefined);
    return run;
  }, []);

  const applyConfig = useCallback((next: ConfigPayload) => {
    lastConfig.current = next;
    // What was typed since this answer was asked for stays as typed, unless its feed is gone.
    edits.current = editsFor(next.feeds, edits.current);
    failed.current = editsFor(next.feeds, failed.current);
    const shown = withEdits(next, mergeEdits(failed.current, edits.current));
    setConfig(next);
    setTitle(shown.title);
    setFeeds(shown.feeds);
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

  /** The bare request. Only call it in turn (`inTurn`). */
  const sendPatch = useCallback(
    async (patch: ConfigPatch) => {
      setBusy(true);
      try {
        const res = await fetch("/api/config", {
          method: "PATCH",
          headers: JSON_HEADERS,
          body: JSON.stringify(patch),
        });
        signedOut.current = res.status === 401;
        const data = (await res.json()) as ConfigPayload & { error?: string };
        if (!res.ok) throw new Error(data.error || `Save failed (${res.status})`);
        failed.current = NO_EDITS;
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

  const load = useCallback(
    () =>
      inTurn(async () => {
        try {
          const res = await fetch("/api/config", { cache: "no-store" });
          const data = (await res.json()) as ConfigPayload & { error?: string };
          if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
          if (!signedOut.current) failed.current = NO_EDITS;
          applyConfig(data);
          setError(null);
          const unsaved = signedOut.current ? editsPatch(failed.current) : null;
          if (unsaved) await sendPatch(unsaved);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not load the configuration.");
        }
      }),
    [applyConfig, inTurn, sendPatch],
  );

  /** Takes in what another tab or device changed. Silent: nobody asked for it, so nobody needs to hear that it failed. */
  const catchUp = useCallback(async () => {
    try {
      const res = await fetch("/api/config", { cache: "no-store" });
      if (res.ok) applyConfig((await res.json()) as ConfigPayload);
    } catch {
      // The page keeps what it has.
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

  useEffect(() => {
    // Debounced edits must not die with the page, whether it is left for another one here or closed.
    const flush = () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
      const patch = editsPatch(edits.current);
      edits.current = NO_EDITS;
      if (patch) void fetch("/api/config", { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(patch), keepalive: true }).catch(() => {});
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      // Behind the sign-in screen this page is only hidden, and comes back.
      const unsent = edits.current;
      flush();
      failed.current = mergeEdits(failed.current, unsent);
    };
  }, []);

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
    const back = () => {
      tick();
      if (!document.hidden && lastConfig.current) void inTurn(catchUp);
    };
    const timer = window.setInterval(tick, 20000);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [catchUp, inTurn, loadCollectors]);

  /** A pending DELETE confirmation quietly disarms if left alone. */
  useEffect(() => {
    if (confirmDelete === null) return;
    const timer = window.setTimeout(() => setConfirmDelete(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmDelete]);

  /**
   * Sends the title and feed edits that are waiting. Adding or deleting a feed
   * does this first, and an edit of a feed about to go would 404 (`dropId`).
   */
  const flushQueuedSave = useCallback(
    (dropId?: string) => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
      return inTurn(async () => {
        const batch = edits.current;
        const patch = editsPatch(batch, dropId);
        edits.current = NO_EDITS;
        if (!patch) return;
        if (await sendPatch(patch)) return;
        failed.current = mergeEdits(failed.current, batch);
        // Refused, not lost: perhaps because another tab deleted a feed. Then the rest can still be saved.
        await catchUp();
        const known = new Set(lastConfig.current?.feeds.map((feed) => feed.id));
        if (Object.keys(batch.feeds).every((id) => id === dropId || known.has(id))) return;
        const rest = editsPatch(failed.current);
        if (rest) await sendPatch(rest);
        setError("That feed was deleted in another window, so there was nothing left to change.");
      });
    },
    [catchUp, inTurn, sendPatch],
  );

  /** Debounced so typing does not fire a request per keystroke. */
  const queueEdit = (edit: Edits) => {
    edits.current = mergeEdits(mergeEdits(failed.current, edits.current), edit);
    failed.current = NO_EDITS;
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void flushQueuedSave(), 600);
  };

  const saveConfig = async (patch: ConfigPatch) => {
    await flushQueuedSave();
    return inTurn(() => sendPatch(patch));
  };

  const onTitle = (next: string) => {
    const trimmed = next.slice(0, TITLE_MAX);
    setTitle(trimmed);
    queueEdit({ title: trimmed, feeds: {} });
  };

  const onFeed = (id: string, patch: Partial<ConfigFeed>) => {
    setFeeds((prev) => prev.map((feed) => (feed.id === id ? { ...feed, ...patch } : feed)));
    queueEdit({ feeds: { [id]: patch } });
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

  const feedRequest = (init: RequestInit & { url?: string }, okNote: string) => inTurn(async () => {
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
  });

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
    themeKey,
    customBg,
    customGlow,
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
