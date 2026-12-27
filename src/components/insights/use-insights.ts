"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { HistoryPayload, SnapshotPayload } from "@/lib/types";

const SNAPSHOT_EVERY_MS = 30_000;
/** Readings are saved every ten minutes, so there is no point in asking much more often. */
const HISTORY_EVERY_MS = 5 * 60_000;

async function load<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { cache: "no-store", signal });
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? `The server answered with an error (${res.status}).`);
  return body;
}

/** Runs `task` now, then every `every` ms while the page is visible, and at once when it becomes visible again. */
export function usePolling(task: (signal: AbortSignal) => Promise<void>, every: number) {
  useEffect(() => {
    const abort = new AbortController();
    const run = () => {
      if (!document.hidden) void task(abort.signal);
    };
    const first = window.setTimeout(() => void task(abort.signal), 0);
    const timer = window.setInterval(run, every);
    document.addEventListener("visibilitychange", run);
    return () => {
      abort.abort();
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [task, every]);
}

export function useSnapshot(): { snapshot: SnapshotPayload | null; down: boolean } {
  const [snapshot, setSnapshot] = useState<SnapshotPayload | null>(null);
  const [down, setDown] = useState(false);
  const task = useCallback(async (signal: AbortSignal) => {
    try {
      setSnapshot(await load<SnapshotPayload>("/api/snapshot", signal));
      setDown(false);
    } catch {
      if (!signal.aborted) setDown(true);
    }
  }, []);
  usePolling(task, SNAPSHOT_EVERY_MS);
  return { snapshot, down };
}

export type HistoryState = {
  /** The last history loaded; while another range loads it is still the old one, and `loading` is true. */
  history: HistoryPayload | null;
  /** The range `history` covers. */
  days: number;
  loading: boolean;
  error: string | null;
  retry: () => void;
};

export function useHistory(days: number): HistoryState {
  const [shown, setShown] = useState<{ days: number; history: HistoryPayload } | null>(null);
  const [failed, setFailed] = useState<{ days: number; error: string } | null>(null);
  const seen = useRef(new Map<number, HistoryPayload>());
  const [again, setAgain] = useState(0);
  const task = useCallback(
    async (signal: AbortSignal) => {
      void again;
      const known = seen.current.get(days);
      if (known) setShown({ days, history: known });
      try {
        const history = await load<HistoryPayload>(`/api/history?days=${days}&detail=full`, signal);
        seen.current.set(days, history);
        setShown({ days, history });
        setFailed(null);
      } catch (error) {
        if (!signal.aborted) setFailed({ days, error: error instanceof TypeError ? "The server did not answer." : (error as Error).message });
      }
    },
    [days, again],
  );
  usePolling(task, HISTORY_EVERY_MS);
  const error = failed?.days === days ? failed.error : null;
  return {
    history: shown?.history ?? null,
    days: shown?.days ?? days,
    loading: shown?.days !== days && error === null,
    error,
    retry: useCallback(() => {
      setFailed(null);
      setAgain((n) => n + 1);
    }, []),
  };
}
