"use client";

import { useEffect, useState } from "react";
import type { MotionOptions } from "@/components/use-motion";
import type { DeviceFeed } from "@/lib/types";

/**
 * The roster as the face should draw it now. In demo mode a poll lands before
 * the moment both screens may move (`motion.startAt`), so the previous roster
 * stays up until then and every mark changes together: one render per poll,
 * then CSS does the moving. Outside demo, and when values snap, it is `feeds`.
 */
export function useSettledFeeds(feeds: readonly DeviceFeed[], motion: MotionOptions): readonly DeviceFeed[] {
  const [settled, setSettled] = useState(feeds);
  const waits = !motion.snap && motion.startAt !== null;
  useEffect(() => {
    const wait = waits && motion.startAt !== null ? Math.max(0, motion.startAt - Date.now()) : 0;
    const id = window.setTimeout(() => setSettled(feeds), wait);
    return () => window.clearTimeout(id);
  }, [feeds, waits, motion.startAt]);
  return waits ? settled : feeds;
}
