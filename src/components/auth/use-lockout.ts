"use client";

import { useCallback, useEffect, useState } from "react";

export type Lockout = { until: number; total: number; left: number } | null;

/** The wait after too many attempts, in live seconds. `null` when an attempt is allowed. */
export function useLockout(onOver?: () => void): [Lockout, (seconds: number) => void] {
  const [lock, setLock] = useState<Lockout>(null);
  const until = lock?.until;
  useEffect(() => {
    if (until === undefined) return;
    const timer = window.setInterval(() => {
      const left = (until - performance.now()) / 1000;
      if (left <= 0) {
        setLock(null);
        onOver?.();
      } else {
        setLock((prev) => prev && { ...prev, left });
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [until, onOver]);
  const start = useCallback((seconds: number) => setLock({ until: performance.now() + seconds * 1000, total: seconds, left: seconds }), []);
  return [lock, start];
}
