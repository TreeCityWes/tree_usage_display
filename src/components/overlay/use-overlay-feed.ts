"use client";

import { useEffect, useState } from "react";
import type { DevicePayload } from "@/lib/types";

/**
 * Polls the numbers for an overlay that may run unattended for weeks. It only
 * ever reads what the display reads, never raises anything visible on failure,
 * and keeps the last reading through a server restart.
 */

export type OverlayFeed = {
  payload: DevicePayload | null;
  /** False once two polls in a row failed; the last payload is then old. */
  live: boolean;
  /** The server asked for a token this page does not have. */
  locked: boolean;
};

const MIN_POLL_MS = 3000;
const MAX_POLL_MS = 60_000;
const TIMEOUT_MS = 8000;
/** One missed poll is a hiccup; two are an outage worth marking. */
const FAILURES_SHOWN = 2;
const CACHE_KEY = "overlay-last";
const CACHE_MAX_MS = 12 * 60 * 60 * 1000;

/** Quick at first, so a restart is over in seconds, then every 15 s. */
export function retryDelay(failures: number): number {
  return Math.min(15_000, 1500 * 2 ** Math.max(0, failures - 1));
}

/** A CSS string's content: outer quotes and escapes removed. Empty when it could not be a header value. */
export function cssToken(raw: string): string {
  const v = raw.trim();
  const inner = /^(["'])(.*)\1$/.exec(v)?.[2] ?? v;
  const token = inner.replace(/\\(.)/g, "$1");
  return /^[\x21-\x7e]+$/.test(token) ? token : "";
}

/**
 * The DEVICE_TOKEN from the source's Custom CSS box (`:root { --device-token: "..." }`).
 * OBS adds that CSS after the page loads, so it is read on every poll. It
 * travels in a header, never in the address.
 */
function tokenFromCss(): string {
  return cssToken(getComputedStyle(document.documentElement).getPropertyValue("--device-token"));
}

function isPayload(data: unknown): data is DevicePayload {
  const p = data as DevicePayload | null;
  return Boolean(p) && typeof p === "object" && Array.isArray(p!.f) && p!.f.every((f) => f && typeof f.id === "string" && Array.isArray(f.w));
}

async function read(signal: AbortSignal): Promise<DevicePayload | "locked"> {
  const token = tokenFromCss();
  const get = (path: string) => fetch(path, { cache: "no-store", signal, headers: token ? { "X-Quota-Token": token } : {} });
  let res = await get("/api/device");
  let nested = false;
  if (res.status === 401) {
    // A browser that is signed in (the studio's) may read the same payload here.
    // A failed fallback cannot undo an explicit device authorization denial.
    try {
      res = await get("/api/snapshot");
    } catch {
      return "locked";
    }
    if (!res.ok) return "locked";
    nested = true;
  }
  if (res.status === 401 || res.status === 403) return "locked";
  if (!res.ok) throw new Error(`status ${res.status}`);
  const body = (await res.json()) as { device?: unknown };
  const data = nested ? body.device : body;
  if (!isPayload(data)) throw new Error("not a payload");
  return data;
}

function cached(): DevicePayload | null {
  try {
    const saved = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null") as { at?: number; payload?: unknown } | null;
    return saved && Date.now() - Number(saved.at) < CACHE_MAX_MS && isPayload(saved.payload) ? saved.payload : null;
  } catch {
    return null;
  }
}

function remember(payload: DevicePayload) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), payload }));
  } catch {
    // No storage: a reload during an outage starts empty instead.
  }
}

export function useOverlayFeed(): OverlayFeed {
  const [feed, setFeed] = useState<OverlayFeed>({ payload: null, live: true, locked: false });

  useEffect(() => {
    const page = new AbortController();
    let timer = 0;
    let failures = 0;
    let denied = false;
    const poll = async () => {
      const attempt = new AbortController();
      const stop = () => attempt.abort();
      page.signal.addEventListener("abort", stop);
      const deadline = window.setTimeout(stop, TIMEOUT_MS);
      let delay: number;
      try {
        const result = await read(attempt.signal);
        if (page.signal.aborted) return;
        if (result === "locked") {
          failures += 1;
          delay = retryDelay(failures);
          denied = true;
          try { localStorage.removeItem(CACHE_KEY); } catch { /* storage unavailable */ }
          setFeed({ payload: null, live: false, locked: true });
        } else {
          denied = false;
          failures = 0;
          delay = Math.min(MAX_POLL_MS, Math.max(MIN_POLL_MS, Number(result.i) || 8000));
          remember(result);
          setFeed({ payload: result, live: true, locked: false });
        }
      } catch {
        if (page.signal.aborted) return;
        failures += 1;
        delay = retryDelay(failures);
        if (!denied && failures >= FAILURES_SHOWN) setFeed({ payload: cached(), live: false, locked: false });
      } finally {
        window.clearTimeout(deadline);
        page.signal.removeEventListener("abort", stop);
      }
      timer = window.setTimeout(() => void poll(), delay);
    };
    void poll();
    return () => {
      page.abort();
      window.clearTimeout(timer);
    };
  }, []);

  return feed;
}
