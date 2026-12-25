"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { AlertLevel, DeviceFeed } from "@/lib/types";

/**
 * An optional soft chime for screens that stay on, off until someone turns it
 * on for that browser.
 *
 *   const chime = useAlertChime(payload?.f, { muted: payload?.dim === 1 || payload?.demo === 1 });
 *   <Switch label="Chime on alerts" checked={chime.enabled} onCheckedChange={chime.setEnabled} />
 *
 * Browsers stay silent until the page has been touched once, so call
 * `setEnabled(true)` from a press: it unlocks the sound and plays a sample.
 * After a reload the first touch anywhere unlocks it again.
 */

const STORAGE_KEY = "usage-monitor-chime";
const RANK: Record<AlertLevel, number> = { ok: 0, warn: 1, crit: 2 };
export type ChimeLevels = ReadonlyMap<string, AlertLevel>;
type ChimeFeed = Pick<DeviceFeed, "id" | "lv" | "g" | "st" | "w">;

/** Levels of the feeds that may sound: fresh, metered and not ghosted, as on the screens' alert count. */
export function chimeLevels(feeds: readonly ChimeFeed[]): Map<string, AlertLevel> {
  return new Map(feeds.filter((f) => f.g !== 1 && f.st !== 1 && f.w.length > 0).map((f) => [f.id, f.lv]));
}

/** The highest level some feed just rose to. A feed seen for the first time never sounds. */
export function chimeFor(before: ChimeLevels, after: ChimeLevels): "warn" | "crit" | null {
  let rise: "warn" | "crit" | null = null;
  for (const [id, level] of after) {
    const last = before.get(id);
    if (last === undefined || level === "ok" || RANK[level] <= RANK[last]) continue;
    if (level === "crit") return "crit";
    rise = "warn";
  }
  return rise;
}

const listeners = new Set<() => void>();
let context: AudioContext | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
function isEnabled() {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function unlock(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  context ??= new AudioContext();
  if (context.state === "suspended") void context.resume().catch(() => undefined);
  return context;
}

/** One soft bell for a warning, two falling ones for critical. Silent until the page has been touched. */
export function playChime(level: "warn" | "crit") {
  const audio = unlock();
  if (!audio) return;
  const strike = (frequency: number, delay: number) => {
    const at = audio.currentTime + 0.05 + delay;
    // A second partial above the first is what makes a sine sound struck rather than beeped.
    for (const [ratio, volume, length] of [[1, 0.07, 1.4], [2.76, 0.018, 0.5]]) {
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.frequency.value = frequency * ratio;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(volume, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
      tone.connect(gain).connect(audio.destination);
      tone.start(at);
      tone.stop(at + length);
    }
  };
  if (level === "warn") strike(659.25, 0);
  else {
    strike(783.99, 0);
    strike(587.33, 0.28);
  }
}

export function useAlertChime(feeds: readonly ChimeFeed[] | undefined, { muted = false }: { muted?: boolean } = {}) {
  const enabled = useSyncExternalStore(subscribe, isEnabled, () => false);
  const last = useRef<ChimeLevels | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const touch = () => unlock();
    window.addEventListener("pointerdown", touch, { once: true });
    return () => window.removeEventListener("pointerdown", touch);
  }, [enabled]);

  useEffect(() => {
    if (!feeds) return;
    const levels = chimeLevels(feeds);
    const rise = last.current && chimeFor(last.current, levels);
    last.current = levels;
    // While the page has not been touched the sound would only queue up, so it is skipped.
    if (rise && enabled && !muted && context?.state === "running") playChime(rise);
  }, [feeds, enabled, muted]);

  const setEnabled = useCallback((on: boolean) => {
    try {
      if (on) localStorage.setItem(STORAGE_KEY, "1");
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Private mode: it cannot be remembered, so it stays off.
    }
    listeners.forEach((listener) => listener());
    if (on) playChime("warn");
  }, []);

  return { enabled, setEnabled };
}
