"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { readLocal, useLocal, writeLocal } from "@/components/phone/local";

export type WakeState = "pending" | "on" | "failed" | "unsupported";

/** "0" when this phone may go to sleep. */
const AWAKE_KEY = "usage-monitor-keep-awake";

/**
 * Keeps the screen on while the page is visible, unless this phone was told not
 * to. Android drops the lock when the page is hidden, so it is taken again
 * whenever the page comes back.
 */
export function useWakeLock() {
  const wanted = useLocal(AWAKE_KEY) !== "0";
  const [state, setState] = useState<WakeState>("pending");
  // A refusal that came from a tap: asking for another tap would be a lie.
  const [refused, setRefused] = useState(false);
  const sentinel = useRef<WakeLockSentinel | null>(null);

  const request = useCallback((tapped = false) => {
    if (readLocal(AWAKE_KEY) === "0") return;
    if (!("wakeLock" in navigator) || !window.isSecureContext) {
      setState("unsupported");
      return;
    }
    if (document.visibilityState !== "visible") return;
    if (sentinel.current && !sentinel.current.released) return;
    navigator.wakeLock
      .request("screen")
      .then((lock) => {
        // Turned off, or another request won, while this one was on its way.
        if (readLocal(AWAKE_KEY) === "0" || (sentinel.current && !sentinel.current.released)) {
          void lock.release().catch(() => undefined);
          return;
        }
        sentinel.current = lock;
        setState("on");
        setRefused(false);
        // Released when the page hides; it is taken again on the way back, so this is not a failure.
        lock.addEventListener("release", () => setState("pending"));
      })
      .catch(() => {
        setState("failed");
        if (tapped) setRefused(true);
      });
  }, []);

  useEffect(() => {
    if (!wanted) return;
    const first = window.setTimeout(() => request(), 0);
    const onVisible = () => {
      if (document.visibilityState === "visible") request();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(first);
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel.current?.release().catch(() => undefined);
      sentinel.current = null;
    };
  }, [request, wanted]);

  const setWanted = useCallback(
    (on: boolean) => {
      writeLocal(AWAKE_KEY, on ? null : "0");
      if (on) request(true);
    },
    [request],
  );

  /** Whether a tap may still get what the page could not get by itself. */
  const tapHelps = wanted && state === "failed" && !refused;
  return { state, wanted, setWanted, request, tapHelps };
}
