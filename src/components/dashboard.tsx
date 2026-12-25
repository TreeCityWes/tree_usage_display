"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { DeviceBezel } from "@/components/device-bezel";
import { deviceScreenCount } from "@/components/lcd-screen";
import { SiteNav } from "@/components/site-nav";
import { clamp } from "@/lib/utils";
import { DisplayThemeProvider, displayPalette, useDisplayPalette } from "@/components/display-theme";
import { checkedLabel } from "@/lib/display";
import type { CollectorStatus, FeedSnapshot, SnapshotPayload, WindowKey } from "@/lib/types";

const WINDOW_KEYS: WindowKey[] = ["hour", "day", "week"];

const panelStyle = (phosphor: ReturnType<typeof displayPalette>) => ({
  background: phosphor.panel,
  border: `1px solid ${phosphor.line}`,
} as const);

/**
 * Mirrors the device's honest-dollar rule: balances show what's left, spend
 * meters what's gone. A BAL-coded window is a dollar balance even when the
 * feed's unit is "%" (Moonshot Open Platform keys on the Kimi feed).
 */
function windowText(feed: FeedSnapshot, key: WindowKey): string {
  const w = feed.windows[key];
  if (feed.unit !== "usd" && w.code !== "BAL") return `${Math.round(w.pct)}%`;
  const value = w.code === "BAL" ? w.remaining : w.used;
  const text = value >= 100 ? `$${Math.round(value)}` : `$${value.toFixed(2)}`;
  return w.code === "BAL" ? `${text} left` : `${text} spent`;
}

function FeedStatusRow({ feed, now }: { feed: FeedSnapshot; now: number }) {
  const phosphor = useDisplayPalette();
  const LEVEL_COLOR = { ok: phosphor.glow, warn: phosphor.warn, crit: phosphor.crit };
  const muted = feed.ghost || feed.stale;
  const metered = WINDOW_KEYS.filter((key) => feed.windows[key].metered);
  // No metered window yet means the collector has not had a good reading.
  const waiting = metered.length === 0;
  return (
    <div
      className="rounded-sm px-3 py-2"
      style={{
        background: phosphor.well,
        border: `1px solid ${phosphor.line}`,
        opacity: feed.ghost ? 0.65 : 1,
      }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="flex items-center gap-2 text-[12px]" style={{ color: phosphor.text }}>
          <span className="size-2 rounded-full" style={{ background: feed.color }} />
          {feed.label}
          {feed.stale && (
            <span className="text-[10px] tracking-[0.14em]" style={{ color: phosphor.warn }}>
              STALE
            </span>
          )}
        </span>
        <span
          className="font-mono text-[12px]"
          style={{ color: muted ? phosphor.dim : LEVEL_COLOR[feed.level] }}
        >
          {waiting ? "--" : `${Math.round(feed.worstPct)}%`}
        </span>
      </div>
      <p className="mt-1 text-[10px]" style={{ color: phosphor.dim }}>{checkedLabel(feed.checkedAt === undefined ? undefined : Math.max(0, Math.floor((now - feed.checkedAt) / 60000)))}</p>
      {waiting && (
        <p className="mt-2 text-[10px] tracking-[0.1em]" style={{ color: phosphor.dim }}>
          WAITING FOR FIRST READING
        </p>
      )}
      <div className="mt-2 flex gap-2">
        {metered.map((key) => {
          const w = feed.windows[key];
          const color = muted || w.idle ? phosphor.dim : LEVEL_COLOR[w.level];
          return (
            <div key={key} className="min-w-0 flex-1">
              <div className="flex justify-between gap-1 text-[10px] leading-none">
                <span style={{ color: muted ? phosphor.dim : phosphor.accent }}>{w.code}</span>
                <span className="truncate font-mono" style={{ color }}>
                  {w.idle ? "idle" : windowText(feed, key)}
                </span>
              </div>
              <div className="mt-1 h-[4px] w-full" style={{ background: phosphor.panel }}>
                <div
                  className="h-full"
                  style={{ width: `${clamp(w.pct, 0, 100)}%`, background: color }}
                />
              </div>
            </div>
          );
        })}
      </div>
      {feed.eta && (
        <p className="mt-1.5 text-[10px] tracking-[0.1em]" style={{ color: phosphor.warn }}>
          {feed.eta} at the current burn rate
        </p>
      )}
    </div>
  );
}

function CollectorsPanel({
  collectors,
  busy,
  note,
  onRefresh,
}: {
  collectors: CollectorStatus | null;
  busy: boolean;
  note: string | null;
  onRefresh: () => void;
}) {
  const phosphor = useDisplayPalette();
  return (
    <section className="rounded-sm p-4" style={panelStyle(phosphor)}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[11px] tracking-[0.22em]" style={{ color: phosphor.accent }}>
          COLLECTORS
        </h2>
        <button
          type="button"
          disabled={busy}
          onClick={onRefresh}
          className="h-7 rounded-sm px-3 text-[10px] tracking-[0.14em] disabled:opacity-40"
          style={{ border: `1px solid ${phosphor.glow}44`, color: phosphor.glow }}
        >
          REFRESH NOW
        </button>
      </div>
      {note && (
        <p className="mt-2 text-[11px]" style={{ color: phosphor.dim }}>
          {note}
        </p>
      )}
      <div className="mt-2 flex flex-col gap-1.5">
        {(collectors?.providers ?? []).map((provider) => {
          const color =
            provider.state === "ok"
              ? phosphor.glow
              : provider.state === "error"
                ? phosphor.crit
                : phosphor.dim;
          return (
            <div
              key={provider.id}
              className="rounded-sm px-2.5 py-1.5 text-[11px]"
              style={{ background: phosphor.well, border: `1px solid ${phosphor.line}` }}
            >
              <span style={{ color: phosphor.text }}>{provider.label}</span>
              <span className="ml-2 tracking-[0.14em]" style={{ color }}>
                {provider.state === "ok" ? "OK" : provider.state.toUpperCase()}
              </span>
              <p className="mt-0.5" style={{ color: phosphor.dim }}>
                {provider.detail}
              </p>
            </div>
          );
        })}
        {!collectors?.providers.length && (
          <p className="text-[11px]" style={{ color: phosphor.dim }}>
            No providers configured yet — add credentials in{" "}
            <Link href="/config" style={{ color: phosphor.accent }}>
              Settings
            </Link>
            .
          </p>
        )}
      </div>
    </section>
  );
}

export function Dashboard() {
  const [snapshot, setSnapshot] = useState<SnapshotPayload | null>(null);
  const [status, setStatus] = useState<"loading" | "live" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [collectNote, setCollectNote] = useState<string | null>(null);
  const [sweepKey, setSweepKey] = useState(0);
  const [pollPulse, setPollPulse] = useState(false);
  const [now, setNow] = useState(0);
  // Mirrors the device: BOOT cycles screens locally, long-press toggles auto-rotate.
  const [screenIndex, setScreenIndex] = useState(0);
  const [autoCycle, setAutoCycle] = useState(false);

  const inFlight = useRef(false);
  const pulseTimer = useRef<number | null>(null);
  const lastVisual = useRef("");
  const abortRef = useRef<AbortController | null>(null);
  // A manual flip parks auto-rotate for a while, same as the firmware's 30s hold.
  const manualHoldUntil = useRef(0);

  const interval = snapshot?.pollIntervalMs ?? 8000;

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch("/api/snapshot", { cache: "no-store", signal: controller.signal });
      const data = (await res.json().catch(() => null)) as SnapshotPayload & { error?: string };
      if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
      setSnapshot(data);
      setStatus("live");
      setError(null);
      const visual = JSON.stringify(data.device?.f.map((f) => ({ id: f.id, p: f.p, st: f.st, w: f.w.map((w) => [w.k, w.p, w.d, w.i]) })));
      if (visual !== lastVisual.current) setSweepKey((k) => k + 1);
      lastVisual.current = visual;
      setPollPulse(true);
      if (pulseTimer.current !== null) window.clearTimeout(pulseTimer.current);
      pulseTimer.current = window.setTimeout(() => setPollPulse(false), 700);
    } catch (err) {
      if (!(err instanceof Error && err.name === "AbortError")) {
        setStatus("error");
        setError(err instanceof Error ? err.message : "Could not reach the companion server.");
      }
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => void refresh(), interval);
    const kick = window.setTimeout(() => void refresh(), 0);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(kick);
      if (pulseTimer.current !== null) {
        window.clearTimeout(pulseTimer.current);
        pulseTimer.current = null;
      }
    };
  }, [interval, refresh]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Age labels advance independently of provider collection and browser polling.
  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [interval]);

  const runCollectors = useCallback(async () => {
    setBusy(true);
    setCollectNote("Polling every provider…");
    try {
      const res = await fetch("/api/collect", {
        method: "POST",
        headers: { "content-type": "application/json" },
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error || `Collect failed (${res.status})`);
      setCollectNote(null);
      await refresh();
    } catch (err) {
      setCollectNote(err instanceof Error ? err.message : "Collect failed.");
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  const device = snapshot?.device ?? null;
  const phosphor = displayPalette(device?.th);
  const totalScreens = deviceScreenCount(device);

  const bootPress = useCallback(() => {
    manualHoldUntil.current = Date.now() + 30_000;
    setScreenIndex((i) => (i + 1) % totalScreens);
  }, [totalScreens]);

  const bootLongPress = useCallback(() => setAutoCycle((v) => !v), []);

  // Firmware CYCLE_MS: auto-rotate advances every 7s unless a manual flip parked it.
  useEffect(() => {
    if (!autoCycle) return;
    const id = window.setInterval(() => {
      if (Date.now() < manualHoldUntil.current) return;
      setScreenIndex((i) => (i + 1) % totalScreens);
    }, 7000);
    return () => window.clearInterval(id);
  }, [autoCycle, totalScreens]);

  // The bench mirrors the device roster: no cards for collectors without credentials.
  const feeds = (snapshot?.feeds ?? []).filter((feed) => feed.enabled && feed.configured !== false);
  const title = snapshot?.device?.hdr || "USAGE MONITOR";

  return (
    <DisplayThemeProvider root wire={device?.th}>
    <div
      className="min-h-screen w-full px-4 py-8"
      style={{ background: phosphor.bg, color: phosphor.text, fontFamily: "var(--font-share)" }}
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <SiteNav title={title} active="dashboard" />

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] tracking-[0.14em]">
          <span style={{ color: status === "live" ? phosphor.glow : status === "error" ? phosphor.crit : phosphor.warn }}>
            {status === "live" ? "LINK UP" : status === "error" ? "LINK DOWN" : "SYNCING"}
          </span>
          {status === "live" && snapshot?.collectors?.lastAt && (
            <span style={{ color: phosphor.dim }}>PROVIDERS CHECKED {Math.max(0, Math.floor(((now || snapshot.now) - snapshot.collectors.lastAt) / 60000))}m AGO</span>
          )}
          {snapshot && (
            <span style={{ color: snapshot.alerts > 0 ? phosphor.warn : phosphor.dim }}>
              {snapshot.alerts > 0 ? `${snapshot.alerts} ALERT${snapshot.alerts === 1 ? "" : "S"}` : "NOMINAL"}
            </span>
          )}
          {snapshot?.demo && (
            <span style={{ color: phosphor.warn }}>DEMO MODE — FAKE NUMBERS</span>
          )}
        </div>

        {error && (
          <p
            role="alert"
            aria-live="polite"
            className="rounded-sm px-3 py-2 text-[12px]"
            style={{ ...panelStyle(phosphor), color: phosphor.crit, borderColor: `${phosphor.crit}55` }}
          >
            {error}
          </p>
        )}

        <main className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start">
          <DeviceBezel
            payload={device}
            status={status}
            sweepKey={sweepKey}
            pollPulse={pollPulse}
            screenIndex={screenIndex}
            autoCycle={autoCycle}
            onBoot={bootPress}
            onBootLong={bootLongPress}
          />

          <div className="flex flex-col gap-4">
            <section className="rounded-sm p-4" style={panelStyle(phosphor)}>
              <h2 className="text-[11px] tracking-[0.22em]" style={{ color: phosphor.accent }}>
                FEEDS
              </h2>
              <div className="mt-2 flex flex-col gap-2">
                {feeds.map((feed) => (
                  <FeedStatusRow key={feed.id} feed={feed} now={now || snapshot?.now || 0} />
                ))}
                {feeds.length === 0 && (
                  <p className="text-[11px]" style={{ color: phosphor.dim }}>
                    Nothing enabled. Turn feeds on and add credentials in{" "}
                    <Link href="/config" style={{ color: phosphor.accent }}>
                      Settings
                    </Link>
                    .
                  </p>
                )}
              </div>
            </section>

            <CollectorsPanel
              collectors={snapshot?.collectors ?? null}
              busy={busy}
              note={collectNote}
              onRefresh={() => void runCollectors()}
            />
          </div>
        </main>
      </div>
    </div>
    </DisplayThemeProvider>
  );
}
