"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { CollectorStatus, DevicePayload, FeedSnapshot, SnapshotPayload } from "@/lib/types";

const POLL_MS = 10_000;

export type Readings = {
  /** The server's clock at the last answer, epoch ms. */
  now: number;
  feeds: Map<string, FeedSnapshot>;
  /** What the small display is drawing now. */
  device: DevicePayload;
};

/**
 * Current readings and what the screens show, kept fresh while `anchor` is on
 * screen: every settings section stays mounted, and hidden ones should not poll.
 */
export function useReadings(anchor: RefObject<HTMLElement | null>, onCollectors: (status: CollectorStatus) => void) {
  const [readings, setReadings] = useState<Readings | null>(null);
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const mine = (latest.current += 1);
    try {
      const res = await fetch("/api/snapshot", { cache: "no-store" });
      if (!res.ok) return;
      const snapshot = (await res.json()) as SnapshotPayload;
      // A slower, older answer must not replace a newer one.
      if (mine !== latest.current) return;
      setReadings({ now: snapshot.now, feeds: new Map(snapshot.feeds.map((feed) => [feed.id, feed])), device: snapshot.device });
      if (snapshot.collectors) onCollectors(snapshot.collectors);
    } catch {
      // The list works without readings, and the next poll tries again.
    }
  }, [onCollectors]);

  useEffect(() => {
    const visible = () => !document.hidden && Boolean(anchor.current?.getClientRects().length);
    const tick = () => {
      if (visible()) void refresh();
    };
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, POLL_MS);
    // The section is shown just after the address changes.
    const soon = () => window.setTimeout(tick, 50);
    window.addEventListener("hashchange", soon);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener("hashchange", soon);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [anchor, refresh]);

  return { readings, refresh };
}
