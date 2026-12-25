"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CollectorStatus, SnapshotPayload } from "@/lib/types";

/** Ages and countdowns move in these steps; nothing on the page counts seconds. */
const STEP_MS = 5000;

export type LiveSnapshot = {
  snapshot: SnapshotPayload | null;
  status: "loading" | "live" | "error";
  /** Why the last poll failed; null while the server answers. */
  error: string | null;
  /** The server's clock, kept running between polls. 0 before the first answer. */
  now: number;
  /** Changes when a number on the device changes, to run its sweep. */
  sweepKey: number;
  /** True for a moment after each poll. */
  pollPulse: boolean;
  refresh: () => Promise<void>;
  setCollectors: (status: CollectorStatus) => void;
};

/** Polls /api/snapshot at the configured pace. A failed poll keeps the last answer. */
export function useLiveSnapshot(): LiveSnapshot {
  const [snapshot, setSnapshot] = useState<SnapshotPayload | null>(null);
  const [status, setStatus] = useState<LiveSnapshot["status"]>("loading");
  const [error, setError] = useState<string | null>(null);
  const [sweepKey, setSweepKey] = useState(0);
  const [pollPulse, setPollPulse] = useState(false);
  const [now, setNow] = useState(0);

  const inFlight = useRef(false);
  const pulseTimer = useRef<number | null>(null);
  const lastVisual = useRef("");
  const abortRef = useRef<AbortController | null>(null);
  /** Server clock minus this browser's. */
  const offset = useRef<number | null>(null);

  const interval = snapshot?.pollIntervalMs ?? 8000;

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch("/api/snapshot", { cache: "no-store", signal: controller.signal });
      const data = (await res.json().catch(() => null)) as (SnapshotPayload & { error?: string }) | null;
      if (!res.ok || !data) throw new Error(data?.error || `The server answered with an error (${res.status}).`);
      offset.current = data.now - Date.now();
      setNow(data.now);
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
        // A TypeError is fetch's word for "no answer at all".
        setError(err instanceof Error && !(err instanceof TypeError) ? err.message : "The server did not answer.");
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
      if (offset.current === null) return;
      const at = Math.floor((Date.now() + offset.current) / STEP_MS) * STEP_MS;
      setNow((before) => Math.max(before, at));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const setCollectors = useCallback((collectors: CollectorStatus) => setSnapshot((s) => s && { ...s, collectors }), []);

  return { snapshot, status, error, now, sweepKey, pollPulse, refresh, setCollectors };
}
