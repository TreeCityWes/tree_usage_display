"use client";

import { useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";

/** Links that open a panel over the dashboard. */
export const feedHref = (id: string) => `/?feed=${encodeURIComponent(id)}`;
export const HEALTH_HREF = "/?health";

/** The open panel lives in the URL, so it can be linked to and Back closes it. */
export function usePanel() {
  const params = useSearchParams();
  const feedId = params.get("feed");
  const health = params.has("health");
  const isOpen = feedId !== null || health;
  /** Whether closing may go back instead of leaving an extra entry. */
  const pushed = useRef(false);

  const open = useCallback(
    (href: string) => {
      if (isOpen) window.history.replaceState(null, "", href);
      else {
        window.history.pushState(null, "", href);
        pushed.current = true;
      }
    },
    [isOpen],
  );
  const close = useCallback(() => {
    if (pushed.current) window.history.back();
    else window.history.replaceState(null, "", "/");
    pushed.current = false;
  }, []);
  return { feedId, health, isOpen, open, close };
}
