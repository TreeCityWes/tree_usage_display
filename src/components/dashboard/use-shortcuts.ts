"use client";

import { useEffect, useRef } from "react";

const TYPING = "input, textarea, select, [contenteditable=''], [contenteditable='true']";

/**
 * Single keys, by `event.key`. They rest while someone types, holds a modifier
 * or has a dialog open; `inDialog` names the ones that still work there.
 */
export function useShortcuts(keys: Record<string, () => void>, { enabled, inDialog = [] }: { enabled: boolean; inDialog?: string[] }) {
  const latest = useRef({ keys, inDialog });
  useEffect(() => {
    latest.current = { keys, inDialog };
  });
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest(TYPING)) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const { keys, inDialog } = latest.current;
      const run = Object.hasOwn(keys, key) ? keys[key] : undefined;
      if (!run || (document.querySelector("dialog:modal") && !inDialog.includes(key))) return;
      event.preventDefault();
      run();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [enabled]);
}
