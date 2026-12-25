"use client";

import { useEffect, useEffectEvent } from "react";

/** Navigation runs on its own clock. Polls change the roster, never the deadline. */
export function usePageTimer(paused: boolean, every: number, focus: string | null, uses: number, turn: () => void) {
  const advance = useEffectEvent(turn);
  useEffect(() => {
    if (paused || (every === 0 && focus === null)) return;
    const id = window.setTimeout(() => advance(), every || 60_000);
    return () => window.clearTimeout(id);
  }, [paused, every, focus, uses]);
}
