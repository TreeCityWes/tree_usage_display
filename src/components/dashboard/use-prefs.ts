"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { parsePrefs, type DashboardPrefs } from "./prefs";

const KEY = "dashboard-view";
const listeners = new Set<() => void>();
/** Used when the browser refuses storage, so the controls still work until the page is closed. */
let kept: string | null = null;

function read(): string | null {
  try {
    return localStorage.getItem(KEY) ?? kept;
  } catch {
    return kept;
  }
}

function subscribe(changed: () => void) {
  listeners.add(changed);
  // Another tab of the same dashboard.
  window.addEventListener("storage", changed);
  return () => {
    listeners.delete(changed);
    window.removeEventListener("storage", changed);
  };
}

export function usePrefs(): [DashboardPrefs, (change: Partial<DashboardPrefs>) => void] {
  const text = useSyncExternalStore(subscribe, read, () => null);
  const prefs = useMemo(() => parsePrefs(text), [text]);
  const update = useCallback((change: Partial<DashboardPrefs>) => {
    kept = JSON.stringify({ ...parsePrefs(read()), ...change });
    try {
      localStorage.setItem(KEY, kept);
    } catch {
      // Private mode: `kept` holds it.
    }
    listeners.forEach((changed) => changed());
  }, []);
  return [prefs, update];
}

/** A media query as state. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    useCallback((changed) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    }, [query]),
    () => window.matchMedia(query).matches,
    () => false,
  );
}
