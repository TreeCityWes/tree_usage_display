"use client";

import { useEffect, useSyncExternalStore } from "react";
import { bodyLines, type AlertLogEntry, type AlertsPayload } from "@/lib/alert-message";

/** Notifications from an open dashboard tab, chosen per browser and off until asked for. */

const STORAGE_KEY = "usage-monitor-browser-alerts";
const POLL_MS = 30_000;

/**
 * insecure: browsers only allow notifications on https or localhost. blocked:
 * refused in the browser's site settings. missing: this browser cannot show
 * them from an open page (iPhone Safari, Chrome on Android).
 */
export type BrowserAlertState = "on" | "off" | "insecure" | "blocked" | "missing";

const listeners = new Set<() => void>();
/** Set when the browser has Notification but refuses to construct one, as Chrome on Android does. */
let refused = false;

function changed() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  window.addEventListener("focus", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
    window.removeEventListener("focus", listener);
  };
}

function wanted() {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function read(): BrowserAlertState {
  if (!window.isSecureContext) return "insecure";
  if (refused || !("Notification" in window)) return "missing";
  if (Notification.permission === "denied") return "blocked";
  return wanted() && Notification.permission === "granted" ? "on" : "off";
}

/** False when the browser turned out not to support it. */
function show(title: string, body: string, tag: string): boolean {
  try {
    // The tag makes several open tabs show one notification between them.
    const note = new Notification(title, { body, tag, icon: "/icons/icon-192.png" });
    note.onclick = () => {
      window.focus();
      note.close();
    };
    return true;
  } catch {
    refused = true;
    changed();
    return false;
  }
}

/** Asks for permission if needed. Call it from a click: browsers ignore the question otherwise. */
export async function setBrowserAlerts(on: boolean): Promise<void> {
  if (on && Notification.permission === "default") await Notification.requestPermission();
  try {
    if (on && Notification.permission === "granted") localStorage.setItem(STORAGE_KEY, "1");
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private mode: nothing to remember, so it stays off.
  }
  changed();
}

export function showSampleAlert(): boolean {
  return show("Test message, nothing is wrong", "Alerts will look like this while a dashboard tab is open.", "usage-monitor-sample");
}

/** What this browser can do and whether it is switched on; null while rendering on the server. */
export function useBrowserAlertState(): BrowserAlertState | null {
  return useSyncExternalStore<BrowserAlertState | null>(subscribe, read, () => null);
}

/** Entries to announce: new since the last look, not tests, and not waiting for quiet hours to end. */
export function newAlerts(log: AlertLogEntry[], seen: ReadonlySet<string>): AlertLogEntry[] {
  return log.filter((e) => !seen.has(e.id) && e.kind !== "test" && e.status !== "held" && e.status !== "summary").reverse();
}

/** Mounted once per page (SiteNav does). Renders nothing, and asks the server for nothing while switched off. */
export function BrowserAlerts() {
  const on = useBrowserAlertState() === "on";
  useEffect(() => {
    if (!on) return;
    let seen: Set<string> | null = null;
    let stopped = false;
    const look = async () => {
      try {
        const res = await fetch("/api/alerts", { cache: "no-store" });
        if (!res.ok || stopped) return;
        const { log } = (await res.json()) as AlertsPayload;
        // The first look is only the starting point: old alerts are not news.
        for (const entry of seen ? newAlerts(log, seen) : []) show(entry.title, bodyLines(entry).join("\n"), entry.id);
        seen = new Set(log.map((entry) => entry.id));
      } catch {
        // The server is restarting or out of reach; the page itself says so.
      }
    };
    void look();
    const timer = window.setInterval(() => void look(), POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [on]);
  return null;
}
