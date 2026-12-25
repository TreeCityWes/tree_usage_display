"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { readLocal, writeLocal } from "@/components/phone/local";
import { addSkewSample, clockSkew, DEMO_MAX_WAIT_MS, demoTweenStart, nextPollAt, type SkewSample } from "@/lib/motion";
import { OFFLINE_FALLBACK_MS, POLL_TIMEOUT_MS, type LinkState } from "@/lib/phone-chrome";
import { packReading, READING_KEY, READING_SAVE_MS, unpackReading } from "@/lib/phone-reading";
import type { DevicePayload } from "@/lib/types";

type Source = "device" | "snapshot";

const DEFAULT_POLL_MS = 8000;
const MIN_POLL_MS = 3000;
/** A clock-skew sample from a slower round trip than this is too loose to keep (the first one is kept anyway). */
const SKEW_MAX_RTT_MS = 2000;

/**
 * Loads the device payload. /api/device is open on the LAN unless DEVICE_TOKEN
 * is set; when it is, fall back to the admin session's /api/snapshot, which
 * carries the same payload. "locked" means neither is readable from here.
 */
async function loadPayload(
  prefer: Source,
  signal: AbortSignal,
): Promise<{ payload: DevicePayload; source: Source } | "locked"> {
  // The body is read under the same signal, so a stalled body times out like a stalled request.
  const order: Source[] = prefer === "device" ? ["device", "snapshot"] : ["snapshot", "device"];
  for (const source of order) {
    const res = await fetch(source === "device" ? "/api/device" : "/api/snapshot", {
      cache: "no-store",
      // The phone keeps `e`/`do` out of its redraw decisions, so it asks for them (CLOCK_HEADER).
      headers: { "X-Screen-Clock": "1" },
      signal,
    });
    if (res.status === 401 || res.status === 403 || res.status === 428) continue;
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    const data = (await res.json()) as DevicePayload & { device?: DevicePayload };
    const payload = source === "snapshot" ? data.device : data;
    if (!payload || !Array.isArray(payload.f)) throw new Error("Unexpected response from the server.");
    return { payload, source };
  }
  return "locked";
}

/** When the reading on screen was taken: this phone's clock (epoch ms) and the server's `HH:MM:SS`. */
export type ReadMark = { at: number; clock: string };

/** Polls the device payload and says how the link is doing. The last good reading is kept on the phone for a reload without a server. */
export function useDeviceFeed() {
  const [payload, setPayload] = useState<DevicePayload | null>(null);
  const [link, setLink] = useState<LinkState>("loading");
  const [read, setRead] = useState<ReadMark | null>(null);
  // When the last good poll landed (epoch ms), so the hairline drains from it.
  const [lastPoll, setLastPoll] = useState(0);
  // When the link was lost with a payload in hand; null while the link is up.
  const [lostAt, setLostAt] = useState<number | null>(null);
  const [lostExpired, setLostExpired] = useState(false);
  // Demo: when this payload's tween may start (local epoch ms), so both screens flash on the same frame.
  const [tweenAt, setTweenAt] = useState<number | null>(null);
  // How the hairline drains: from the last good poll to the next scheduled one.
  const [pollSpan, setPollSpan] = useState({ since: 0, ms: DEFAULT_POLL_MS });
  const [kick, setKick] = useState(0);

  const source = useRef<Source>("device");
  const inFlight = useRef(false);
  // When the last poll went out (local epoch ms), so a changed interval does not poll again at once.
  const lastAttempt = useRef(0);
  // The server clock minus this one (ms), from the payload's `e` on the tightest recent round trip;
  // demo polls are scheduled in server time.
  const skew = useRef(0);
  const skewSamples = useRef<SkewSample[]>([]);
  // The demo slot (server ms) last polled, so an early wake never polls one step twice.
  const lastSlot = useRef<number | null>(null);
  // Failed polls in a row, for the back-off.
  const failures = useRef(0);
  const savedAt = useRef(0);
  // A reading is on screen, from the server or from this phone.
  const holding = useRef(false);

  const interval = Math.max(MIN_POLL_MS, payload?.i ?? DEFAULT_POLL_MS);
  const demoOrigin = typeof payload?.do === "number" && payload.do > 0 ? payload.do : null;

  const refresh = useCallback(async (signal: AbortSignal) => {
    if (inFlight.current || signal.aborted) return;
    inFlight.current = true;
    // Each poll gets a deadline of its own: a request (or body) that never settles counts as link lost,
    // instead of holding the in-flight guard and leaving the last reading on screen as if it were live.
    const attempt = new AbortController();
    const onStop = () => attempt.abort();
    signal.addEventListener("abort", onStop);
    const deadline = window.setTimeout(() => attempt.abort(), POLL_TIMEOUT_MS);
    const t0 = Date.now();
    lastAttempt.current = t0;
    try {
      const result = await loadPayload(source.current, attempt.signal);
      const t1 = Date.now();
      failures.current = 0;
      if (result === "locked") {
        // Locked shows no readings: the old payload must not keep the lights, alerts or quiet layer going,
        // and what this phone kept from before is not for whoever reloads it.
        setLink("locked");
        holding.current = false;
        setPayload(null);
        setRead(null);
        setLostAt(null);
        setLostExpired(false);
        if (readLocal(READING_KEY) !== null) writeLocal(READING_KEY, null);
        return;
      }
      source.current = result.source;
      const { e, do: origin } = result.payload;
      const rtt = t1 - t0;
      if (typeof e === "number" && (rtt <= SKEW_MAX_RTT_MS || skewSamples.current.length === 0)) {
        const next = addSkewSample(skewSamples.current, { rtt, skew: clockSkew(e, t0, t1) });
        skewSamples.current = next.samples;
        skew.current = next.skew;
      }
      // Demo tweens wait for the step's boundary + 1 s (server time), or start at once if that has passed;
      // never longer than that wait could be, whatever the skew estimate says.
      setTweenAt(
        typeof origin === "number" && origin > 0
          ? Math.min(t1 + DEMO_MAX_WAIT_MS, demoTweenStart(typeof e === "number" ? e : t1 + skew.current, origin) - skew.current)
          : null,
      );
      holding.current = true;
      setPayload(result.payload);
      setRead({ at: t1, clock: result.payload.t });
      setLink("live");
      setLostAt(null);
      setLostExpired(false);
      setLastPoll(t1);
      if (t1 - savedAt.current >= READING_SAVE_MS) {
        const text = packReading(result.payload, t1);
        if (text !== null) {
          savedAt.current = t1;
          writeLocal(READING_KEY, text);
        }
      }
    } catch {
      if (signal.aborted) return; // unmounted or the interval changed: not a link failure
      failures.current += 1;
      setLink("error");
      setLostAt((prev) => prev ?? Date.now());
      // Nothing read since this page opened: fall back to what the phone kept.
      const saved = holding.current ? null : unpackReading(readLocal(READING_KEY), Date.now());
      if (saved) {
        holding.current = true;
        setPayload(saved.payload);
        setRead({ at: saved.at, clock: saved.readAt });
      }
    } finally {
      window.clearTimeout(deadline);
      signal.removeEventListener("abort", onStop);
      inFlight.current = false;
    }
  }, []);

  // The poll schedule (`nextPollAt`). Outside demo: every `interval` from the last poll (so the first payload
  // changing the interval does not poll again at once). In demo: at `do + 8000·k + 150` ms, server time (§4),
  // so the phone and the CYD read each step together. Failures back off. After each poll the hairline is
  // told how long it has until the next one.
  useEffect(() => {
    const controller = new AbortController();
    let timer = 0;
    const schedule = (afterPoll: boolean) => {
      const now = Date.now();
      const next = nextPollAt({
        now,
        skew: skew.current,
        origin: demoOrigin,
        lastSlot: demoOrigin === null ? null : lastSlot.current,
        lastAttempt: lastAttempt.current,
        interval,
        failures: failures.current,
      });
      if (afterPoll) setPollSpan({ since: now, ms: Math.max(1, next.at - now) });
      timer = window.setTimeout(() => {
        lastSlot.current = next.slot;
        void refresh(controller.signal).then(() => {
          if (!controller.signal.aborted) schedule(true);
        });
      }, Math.max(0, next.at - now));
    };
    schedule(false);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [interval, demoOrigin, refresh, kick]);

  /** Polls at once: after a change on the server, or when the phone's network comes back. */
  const pollNow = useCallback(() => {
    lastAttempt.current = 0;
    failures.current = 0;
    setKick((k) => k + 1);
  }, []);
  useEffect(() => {
    window.addEventListener("online", pollNow);
    return () => window.removeEventListener("online", pollNow);
  }, [pollNow]);

  // Link lost for 10 minutes: the cached tiles give way to the centre note.
  useEffect(() => {
    if (lostAt === null) return;
    const id = window.setTimeout(() => setLostExpired(true), Math.max(0, lostAt + OFFLINE_FALLBACK_MS - Date.now()));
    return () => window.clearTimeout(id);
  }, [lostAt]);

  return { payload, link, read, lastPoll, lostExpired, tweenAt, pollSpan, pollNow };
}
