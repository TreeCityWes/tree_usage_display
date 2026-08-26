"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DeviceBezel } from "@/components/device-bezel";
import { Workshop } from "@/components/workshop";
import type { DevicePayload, SnapshotPayload } from "@/lib/types";

async function readJson<T>(input: RequestInfo, init?: RequestInit): Promise<T> {
  const res = await fetch(input, { cache: "no-store", ...init });
  const data = (await res.json().catch(() => null)) as T & { error?: string };
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

export function MonitorApp() {
  const [snapshot, setSnapshot] = useState<SnapshotPayload | null>(null);
  const [device, setDevice] = useState<DevicePayload | null>(null);
  const [status, setStatus] = useState<"loading" | "live" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sweepKey, setSweepKey] = useState(0);
  const [pollPulse, setPollPulse] = useState(false);

  const inFlight = useRef(false);
  const pulseTimer = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const interval = snapshot?.pollIntervalMs ?? 8000;

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const nextSnapshot = await readJson<SnapshotPayload>("/api/snapshot", { signal: controller.signal });
      setSnapshot(nextSnapshot);
      setDevice(nextSnapshot.device);
      setStatus("live");
      setError(null);
      setSweepKey((k) => k + 1);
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
    const id = window.setInterval(() => {
      void refresh();
    }, interval);
    const kick = window.setTimeout(() => {
      void refresh();
    }, 0);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(kick);
      if (pulseTimer.current !== null) {
        window.clearTimeout(pulseTimer.current);
        pulseTimer.current = null;
      }
    };
  }, [interval, refresh]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const mutate = useCallback(
    async (fn: () => Promise<unknown>) => {
      setBusy(true);
      try {
        await fn();
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Update failed.");
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  const heroName = useMemo(() => device?.h?.n ?? "—", [device]);

  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-[#ffc857]/10 bg-black/40">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-4 py-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-[family-name:var(--font-chakra)] text-[11px] tracking-[0.35em] text-[#ffc857]">
              ESP32 DESK MONITOR
            </p>
            <h1 className="mt-1 font-[family-name:var(--font-chakra)] text-3xl tracking-[0.08em] text-[#ffe0b0]">
              LimitRig
            </h1>
            <p className="mt-2 max-w-xl text-sm text-[#c4b49a]/80">
              Track hourly, daily, and weekly subscription caps on a 2.8&quot; TFT. Amber P3 skin on the same 320×240
              layout the firmware paints, updating live every {Math.round(interval / 1000)} seconds.
            </p>
          </div>
          <div className="font-mono text-xs text-[#8a7b68]">
            HERO {heroName}
            <span className="mx-2 text-zinc-700">·</span>
            {status === "live" ? "LINK UP" : status === "error" ? "LINK DOWN" : "SYNC"}
          </div>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 gap-8 px-4 py-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <DeviceBezel
          payload={device}
          status={status}
          sweepKey={sweepKey}
          pollPulse={pollPulse}
          onSelect={() => mutate(() => fetch("/api/settings", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ cycle: true }),
          }))}
          onAuto={() => mutate(() => fetch("/api/settings", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ autoFocus: true, focusedFeedId: null }),
          }))}
        />
        <Workshop
          snapshot={snapshot}
          busy={busy}
          error={error}
          onRefresh={() => void refresh()}
          onSimulate={(value) =>
            mutate(() =>
              fetch("/api/settings", {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ simulate: value }),
              }),
            )
          }
          onInterval={(ms) =>
            mutate(() =>
              fetch("/api/settings", {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ pollIntervalMs: ms }),
              }),
            )
          }
          onIngest={(feedId, amount) =>
            mutate(() =>
              fetch("/api/ingest", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ feedId, amount }),
              }),
            )
          }
          onReset={(feedId) =>
            mutate(() =>
              fetch("/api/feeds", {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ id: feedId, reset: true }),
              }),
            )
          }
          onDelete={(feedId) =>
            mutate(() => fetch(`/api/feeds?id=${encodeURIComponent(feedId)}`, { method: "DELETE" }))
          }
          onCollect={() => mutate(() => fetch("/api/collect", { method: "POST" }))}
          onAdd={(payload) =>
            mutate(() =>
              fetch("/api/feeds", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  label: payload.label,
                  short: payload.short,
                  unit: payload.unit,
                  color: payload.color,
                  burnPerMinute: payload.burnPerMinute,
                  limits: { hour: payload.hour, day: payload.day, week: payload.week },
                }),
              }),
            )
          }
        />
      </main>
    </div>
  );
}
