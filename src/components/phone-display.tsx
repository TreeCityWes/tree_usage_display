"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Aura, PhoneFooter, PhoneHeader, QuietLayer, toneColor, type Hairline } from "@/components/phone-chrome";
import { levelColor, PhoneTile } from "@/components/phone-tile";
import { BURN_IN_STEP_MS, burnInOffset } from "@/lib/display";
import { chromeState, hhmm, linkLabel, OFFLINE_FALLBACK_MS, POLL_TIMEOUT_MS, type LinkState } from "@/lib/phone-chrome";
import { themeFromWire, type ThemeSpec } from "@/lib/theme";
import { feedState, tileLayout } from "@/lib/tile-layout";
import type { DevicePayload } from "@/lib/types";

/**
 * Full-screen display for an old phone (/display), spec §2.
 *
 * It reads the same /api/device payload the CYD polls, so the phone is just a
 * bigger display on the same feed: same roster, same theme, same quiet hours,
 * same demo flag. Where the CYD pages through 240×320 screens, the phone fits
 * every feed on one screen as dial tiles.
 *
 * Kiosk details for a phone that sits on a charger all day:
 *   - Screen Wake Lock keeps the display on (needs a secure context, which
 *     http://localhost on the phone itself is).
 *   - The layer drifts ±8 px on a 3×3 walk every two minutes so a static
 *     outline doesn't burn into an OLED panel.
 *   - Quiet hours (payload.dim) lay 75% black over it, like the CYD's backlight.
 *
 * Edge states take precedence quiet > offline > reduced motion.
 */

type WakeState = "pending" | "on" | "failed" | "unsupported";
type Source = "device" | "snapshot";

const DEFAULT_POLL_MS = 8000;
const MIN_POLL_MS = 3000;
const CONTROLS_MS = 6000;
const DEFAULT_TITLE = "USAGE MONITOR";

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

/**
 * The content box's size, live (the phone may be rotated on its stand). A
 * callback ref, because the box only mounts once the first payload is in.
 */
function useElementSize<T extends HTMLElement>(): [(el: T | null) => void, { w: number; h: number }] {
  const [el, setEl] = useState<T | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // Measured before paint, so the first frame already has its tiles.
  useLayoutEffect(() => {
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      setSize((prev) => (prev.w === r.width && prev.h === r.height ? prev : { w: r.width, h: r.height }));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [setEl, size];
}

/** The viewport's orientation, live (the header clock is HH:MM in portrait, HH:MM:SS in landscape). */
function useLandscape(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener("resize", onChange);
      return () => window.removeEventListener("resize", onChange);
    },
    () => window.innerWidth > window.innerHeight,
    () => false,
  );
}

/** The viewport width, live (the title's `5.2vw`); 0 on the server and in the hydrating render. */
function useViewportWidth(): number {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener("resize", onChange);
      return () => window.removeEventListener("resize", onChange);
    },
    () => window.innerWidth,
    () => 0,
  );
}

/** `prefers-reduced-motion: reduce`, live. */
function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
}

/**
 * Keeps the screen on while the page is visible. Android drops the lock when
 * the page is hidden, so it is taken again whenever the page comes back.
 */
function useWakeLock(): { state: WakeState; request: () => void } {
  const [state, setState] = useState<WakeState>("pending");
  const sentinel = useRef<WakeLockSentinel | null>(null);

  const request = useCallback(() => {
    if (!("wakeLock" in navigator) || !window.isSecureContext) {
      setState("unsupported");
      return;
    }
    if (document.visibilityState !== "visible") return;
    if (sentinel.current && !sentinel.current.released) return;
    navigator.wakeLock
      .request("screen")
      .then((lock) => {
        sentinel.current = lock;
        setState("on");
        // Released when the page hides; it is taken again on the way back, so this is not a failure.
        lock.addEventListener("release", () => setState("pending"));
      })
      .catch(() => setState("failed"));
  }, []);

  useEffect(() => {
    const first = window.setTimeout(request, 0);
    const onVisible = () => {
      if (document.visibilityState === "visible") request();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(first);
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel.current?.release().catch(() => undefined);
      sentinel.current = null;
    };
  }, [request]);

  return { state, request };
}

function CenterNote({ spec, title, color, children }: { spec: ThemeSpec; title: string; color: string; children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 text-center">
      <div className="font-[family-name:var(--font-display)] text-3xl tracking-[0.3em]" style={{ color }}>
        {title}
      </div>
      <div className="mt-4 max-w-md text-sm leading-relaxed" style={{ color: toneColor(spec, "dim") }}>
        {children}
      </div>
    </div>
  );
}

export function PhoneDisplay() {
  const [payload, setPayload] = useState<DevicePayload | null>(null);
  const [link, setLink] = useState<LinkState>("loading");
  // When the last good poll landed (epoch ms), so the hairline drains from it.
  const [lastPoll, setLastPoll] = useState(0);
  // When the link was lost with a payload in hand; null while the link is up.
  const [lostAt, setLostAt] = useState<number | null>(null);
  const [lostExpired, setLostExpired] = useState(false);
  // The drift step; null until the client knows the time, and no transition until it has settled once,
  // so a cold load does not slide 16 px across the screen.
  const [now, setNow] = useState<number | null>(null);
  const [driftSettled, setDriftSettled] = useState(false);
  const [controls, setControls] = useState(false);
  const [contentRef, contentSize] = useElementSize<HTMLDivElement>();
  const reduced = useReducedMotion();
  const landscape = useLandscape();
  const vw = useViewportWidth();
  const wake = useWakeLock();

  const source = useRef<Source>("device");
  const inFlight = useRef(false);
  const controlsTimer = useRef<number | null>(null);

  const interval = Math.max(MIN_POLL_MS, payload?.i ?? DEFAULT_POLL_MS);

  const refresh = useCallback(async (signal: AbortSignal) => {
    if (inFlight.current || signal.aborted) return;
    inFlight.current = true;
    // Each poll gets a deadline of its own: a request (or body) that never settles counts as link lost,
    // instead of holding the in-flight guard and leaving the last reading on screen as if it were live.
    const attempt = new AbortController();
    const onStop = () => attempt.abort();
    signal.addEventListener("abort", onStop);
    const deadline = window.setTimeout(() => attempt.abort(), POLL_TIMEOUT_MS);
    try {
      const result = await loadPayload(source.current, attempt.signal);
      if (result === "locked") {
        // Locked shows no readings: the old payload must not keep the lights, alerts or quiet layer going.
        setLink("locked");
        setPayload(null);
        setLostAt(null);
        setLostExpired(false);
        return;
      }
      source.current = result.source;
      setPayload(result.payload);
      setLink("live");
      setLostAt(null);
      setLostExpired(false);
      setLastPoll(Date.now());
    } catch {
      if (signal.aborted) return; // unmounted or the interval changed: not a link failure
      setLink("error");
      setLostAt((prev) => prev ?? Date.now());
    } finally {
      window.clearTimeout(deadline);
      signal.removeEventListener("abort", onStop);
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const kick = window.setTimeout(() => void refresh(controller.signal), 0);
    const id = window.setInterval(() => void refresh(controller.signal), interval);
    return () => {
      controller.abort();
      window.clearTimeout(kick);
      window.clearInterval(id);
    };
  }, [interval, refresh]);

  // Link lost for 10 minutes: the cached tiles give way to the centre note.
  useEffect(() => {
    if (lostAt === null) return;
    const id = window.setTimeout(() => setLostExpired(true), Math.max(0, lostAt + OFFLINE_FALLBACK_MS - Date.now()));
    return () => window.clearTimeout(id);
  }, [lostAt]);

  // Drives the burn-in drift; nothing else depends on it. Only the drift step is
  // stored, so the 30 s tick re-renders nothing until the offset actually moves.
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / BURN_IN_STEP_MS) * BURN_IN_STEP_MS);
    const first = window.setTimeout(tick, 0);
    const settle = window.setTimeout(() => setDriftSettled(true), 250);
    const id = window.setInterval(tick, 30_000);
    return () => {
      window.clearTimeout(first);
      window.clearTimeout(settle);
      window.clearInterval(id);
    };
  }, []);

  useEffect(
    () => () => {
      if (controlsTimer.current !== null) window.clearTimeout(controlsTimer.current);
    },
    [],
  );

  // A tap shows the control strip for a few seconds. It also counts as the user
  // gesture some browsers want before granting a wake lock.
  const onTap = useCallback(() => {
    wake.request();
    setControls(true);
    if (controlsTimer.current !== null) window.clearTimeout(controlsTimer.current);
    controlsTimer.current = window.setTimeout(() => setControls(false), CONTROLS_MS);
  }, [wake]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }, []);

  // The theme and the geometry are stable across polls, so a tap or a drift step re-renders no tile. A poll
  // still re-renders them all: its feeds are freshly parsed objects, even when no reading changed.
  const theme = payload?.th;
  const spec = useMemo(() => themeFromWire(theme), [theme]);
  const roster = useMemo(() => (payload?.f ?? []).slice(0, 8), [payload]);
  // The geometry depends only on the box and each feed's window count and state.
  const layoutKey = `${contentSize.w}x${contentSize.h}|${roster.map((f) => `${f.w.length}${feedState(f) ?? ""}`).join(",")}`;
  const tiles = useMemo(() => {
    const viewport = typeof window === "undefined" ? undefined : { w: window.innerWidth, h: window.innerHeight };
    return tileLayout(roster.length, contentSize.w, contentSize.h, roster, { viewport });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on what the geometry reads; see layoutKey
  }, [layoutKey]);
  // A box too small for any fit gets a scrolling grid (tileLayout's last resort); size the scroller to it.
  const tilesW = tiles.reduce((m, t) => Math.max(m, t.tile.x + t.tile.w), 0);
  const tilesH = tiles.reduce((m, t) => Math.max(m, t.tile.y + t.tile.h), 0);

  // Edge states: quiet > offline > reduced motion (see chromeState).
  const chrome = chromeState({
    link,
    hasPayload: payload !== null,
    feeds: roster,
    alerts: payload?.a ?? 0,
    quiet: payload?.dim === 1,
    demo: payload?.demo === 1,
    reduced,
    lostExpired,
  });
  const { offline, ambient } = chrome;
  const hairline: Hairline =
    chrome.hairline === "drain" ? { kind: "drain", ms: interval, since: lastPoll } : { kind: chrome.hairline };

  const drift = now === null ? { x: 0, y: 0 } : burnInOffset(now);
  // Only a refused lock asks for a tap: a tap cannot help where the API is missing (not a secure context).
  const wakeFailed = wake.state === "failed";

  return (
    <div
      className="fixed inset-0 select-none overflow-hidden"
      style={{
        background: `radial-gradient(120% 90% at 50% 0%, ${spec.panel} 0%, ${spec.bg} 60%)`,
        color: spec.text,
        fontFamily: "var(--font-lcd)",
      }}
      onClick={onTap}
    >
      <div
        className="absolute flex flex-col"
        style={{
          inset:
            "max(12px, calc(env(safe-area-inset-top) + 8px)) max(12px, calc(env(safe-area-inset-right) + 8px)) " +
            "max(12px, calc(env(safe-area-inset-bottom) + 8px)) max(12px, calc(env(safe-area-inset-left) + 8px))",
          transform: `translate(${drift.x}px, ${drift.y}px)`,
          // Reduced motion: the drift still moves, without a transition. The first step lands without one too.
          transition: reduced || !driftSettled ? "none" : "transform 4s ease-in-out",
        }}
      >
        <PhoneHeader
          spec={spec}
          title={payload?.hdr || DEFAULT_TITLE}
          link={linkLabel(link, payload?.t)}
          time={payload?.t}
          landscape={landscape}
          vw={vw}
          hairline={hairline}
        />

        <main className="relative min-h-0 flex-1">
          {chrome.centre === "locked" ? (
            <CenterNote spec={spec} title="LOCKED" color={spec.warn}>
              This server needs a device token (DEVICE_TOKEN). Log in on the{" "}
              <Link href="/" style={{ color: spec.accent }}>
                dashboard
              </Link>{" "}
              in this browser, then come back to /display.
            </CenterNote>
          ) : chrome.centre === "lost" ? (
            <CenterNote spec={spec} title="LINK LOST" color={spec.warn}>
              No answer from the server. If it runs on this phone, check that Termux is still running
              (sh usage-monitor/start.sh).
            </CenterNote>
          ) : chrome.centre === "lost-expired" ? (
            <CenterNote spec={spec} title="LINK LOST" color={spec.warn}>
              No answer from the server since {hhmm(payload?.t)}. The display keeps retrying and comes back on its
              own.
            </CenterNote>
          ) : chrome.centre === "syncing" ? (
            <CenterNote spec={spec} title="SYNCING" color={spec.dim}>
              Waiting for the first reading.
            </CenterNote>
          ) : chrome.centre === "no-feeds" ? (
            <CenterNote spec={spec} title="NO FEEDS" color={spec.warn}>
              Add a provider key in{" "}
              <Link href="/config" style={{ color: spec.accent }}>
                Settings
              </Link>
              , or turn on demo mode there to see the display with sample numbers.
            </CenterNote>
          ) : (
            // The measured box never scrolls, so a scrollbar cannot shrink it and re-run the layout;
            // the scroller inside it only ever scrolls when tileLayout fell back to its scrolling grid.
            <div ref={contentRef} className="relative h-full w-full">
              <div className="absolute inset-0 overflow-auto">
                <div className="relative" style={{ width: tilesW, height: tilesH }}>
                  {tiles.map((geom) => (
                    <PhoneTile
                      key={roster[geom.index].id}
                      geom={geom}
                      feed={roster[geom.index]}
                      spec={spec}
                      offline={offline}
                      ambient={ambient}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
        </main>

        <PhoneFooter
          spec={spec}
          left={chrome.footerLeft}
          centre={wakeFailed ? "TAP TO KEEP AWAKE" : null}
          onCentre={wake.request}
          right={chrome.footerRight}
        />

        {chrome.quiet && <QuietLayer spec={spec} />}
      </div>

      <Aura color={chrome.worst ? levelColor(spec, chrome.worst) : spec.glow} plan={chrome.aura} />

      {controls && (
        <div
          className="absolute inset-x-0 bottom-0 z-50 flex flex-wrap items-center justify-center gap-3 p-4"
          style={{ background: `linear-gradient(0deg, ${spec.bg}f2, ${spec.bg}00)` }}
          onClick={(event) => event.stopPropagation()}
        >
          {[
            { label: "FULL SCREEN", onClick: toggleFullscreen },
            { label: wake.state === "on" ? "SCREEN STAYS ON" : "KEEP SCREEN ON", onClick: wake.request },
          ].map((button) => (
            <button
              key={button.label}
              type="button"
              onClick={button.onClick}
              className="rounded-sm px-4 py-2 text-xs tracking-[0.2em]"
              style={{ border: `1px solid ${spec.glow}66`, color: spec.glow, background: `${spec.glow}10` }}
            >
              {button.label}
            </button>
          ))}
          <Link
            href="/"
            className="rounded-sm px-4 py-2 text-xs tracking-[0.2em]"
            style={{ border: `1px solid ${spec.line}`, color: toneColor(spec, "dim") }}
          >
            DASHBOARD
          </Link>
          {wake.state === "unsupported" && (
            <p className="w-full text-center text-[11px]" style={{ color: toneColor(spec, "dim") }}>
              Keeping the screen on works when this page is opened as http://localhost on the phone that runs the
              server.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
