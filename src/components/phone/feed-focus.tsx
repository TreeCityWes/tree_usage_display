"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { DeviceFeed } from "@/lib/types";

/**
 * Which plan a face shows on its own, or null for all of them.
 *
 * A face used to keep this to itself, so nothing outside could open a plan by a
 * swipe, a key or a timer. A page that wraps the face in `FeedFocusProvider`
 * now owns the answer; without one (previews, tests) the face still keeps it.
 */
type Focus = { id: string | null; set: (id: string | null) => void };

const FeedFocus = createContext<Focus | null>(null);

/** A face left on its own goes back to all plans after this long. */
export const FEED_RETURN_MS = 60_000;

export function FeedFocusProvider({ id, onChange, children }: { id: string | null; onChange: (id: string | null) => void; children: ReactNode }) {
  const value = useMemo(() => ({ id, set: onChange }), [id, onChange]);
  return <FeedFocus.Provider value={value}>{children}</FeedFocus.Provider>;
}

/** `[id, setId]`: the id is always a plan in `feeds`, or null. */
export function useFeedFocus(feeds: readonly DeviceFeed[]): [string | null, (id: string | null) => void] {
  const shared = useContext(FeedFocus);
  const [own, setOwn] = useState<string | null>(null);
  const listed = (id: string | null) => id !== null && feeds.some((feed) => feed.id === id);
  // The plan left the roster: forget it, so it does not open again if it comes back.
  if (own !== null && !listed(own)) setOwn(null);
  useEffect(() => {
    if (own === null) return;
    const timer = window.setTimeout(() => setOwn(null), FEED_RETURN_MS);
    return () => window.clearTimeout(timer);
  }, [own]);
  const id = shared ? shared.id : own;
  return [listed(id) ? id : null, shared ? shared.set : setOwn];
}
