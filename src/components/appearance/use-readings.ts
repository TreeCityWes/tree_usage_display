"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SAMPLE_FEEDS } from "@/components/overlay/sample";
import type { DeviceFeed, DevicePayload } from "@/lib/types";

const REFRESH_MS = 30_000;

export type Readings = {
  /** Header text, clock and the rest of what a screen is sent. Null until the first answer. */
  payload: DevicePayload | null;
  feeds: readonly DeviceFeed[];
  /** The feeds are invented, because the user asked or because there are none. */
  sample: boolean;
  /** There are real readings to go back to. */
  hasOwn: boolean;
};

/** The user's own readings for the previews, kept fresh while `active`; invented ones when there are none. */
export function useReadings(active: boolean, wantSample: boolean): Readings {
  const [payload, setPayload] = useState<DevicePayload | null>(null);
  const [asked, setAsked] = useState(false);
  const last = useRef("");

  useEffect(() => {
    if (!active) return;
    const stop = new AbortController();
    const load = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch("/api/snapshot", { cache: "no-store", signal: stop.signal });
        const device = res.ok ? ((await res.json()) as { device?: DevicePayload }).device : undefined;
        if (device && Array.isArray(device.f)) {
          // The clock and the check age move on every answer; the previews only redraw for the rest.
          const seen = JSON.stringify([device.f, device.hdr, device.o, device.fc, device.demo, device.a]);
          if (seen !== last.current) setPayload(device);
          last.current = seen;
        }
      } catch {
        // Previews go on with what they have.
      }
      if (!stop.signal.aborted) setAsked(true);
    };
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      stop.abort();
      window.clearInterval(timer);
    };
  }, [active]);

  return useMemo(() => {
    const own = payload?.f ?? [];
    const sample = wantSample || (asked && own.length === 0);
    return { payload, feeds: sample ? SAMPLE_FEEDS : own, sample, hasOwn: own.length > 0 };
  }, [payload, asked, wantSample]);
}
