"use client";

import { useSyncExternalStore } from "react";

/**
 * Small per-phone values. Reading them during hydration would give React a
 * different page from the server's, so the hooks answer null (or "") until the
 * page has hydrated. Where the browser refuses storage (private mode, or site
 * data blocked) a value still holds until the page closes.
 */

const listeners = new Set<() => void>();
const memory = new Map<string, string | null>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
    window.removeEventListener("popstate", listener);
  };
}

export function readLocal(key: string): string | null {
  const held = memory.get(key);
  if (held !== undefined) return held;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    memory.delete(key);
  } catch {
    memory.set(key, value);
  }
  listeners.forEach((listener) => listener());
}

export function useLocal(key: string): string | null {
  return useSyncExternalStore(subscribe, () => readLocal(key), () => null);
}

/** The address's query string, live. */
export function useQuery(): string {
  return useSyncExternalStore(subscribe, () => window.location.search, () => "");
}

/** Takes `keys` out of the address without a navigation. */
export function dropFromQuery(keys: readonly string[]) {
  const url = new URL(window.location.href);
  if (!keys.some((key) => url.searchParams.has(key))) return;
  keys.forEach((key) => url.searchParams.delete(key));
  window.history.replaceState(null, "", url);
  listeners.forEach((listener) => listener());
}
