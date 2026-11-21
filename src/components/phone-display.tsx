"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ServerClock } from "@/components/server-clock";
import { PhoneTile } from "@/components/phone-tile";
import { BURN_IN_STEP_MS, burnInOffset } from "@/lib/display";
import { themeFromWire, type ThemeSpec } from "@/lib/theme";
import { feedState, tileLayout } from "@/lib/tile-layout";
import type { DevicePayload } from "@/lib/types";

/**
 * Full-screen display for an old phone (/display).
 *
 * It reads the same /api/device payload the CYD polls, so the phone is just a
 * bigger display on the same feed: same roster, same theme, same quiet hours,
 * same demo flag. Where the CYD pages through 240×320 screens, the phone fits
 * every feed on one screen as ring gauges.
 *
 * Kiosk details for a phone that sits on a charger all day:
 *   - Screen Wake Lock keeps the display on (needs a secure context, which
 *     http://localhost on the phone itself is).
 *   - The layout drifts a few pixels every two minutes so a static outline
 *     doesn't burn into an OLED panel.
 *   - Quiet hours (payload.dim) darken the screen, like the CYD's backlight.
 */

type LinkState = "loading" | "live" | "error" | "locked";
type WakeState = "on" | "off" | "unsupported";
type Source = "device" | "snapshot";

const DEFAULT_POLL_MS = 8000;
const MIN_POLL_MS = 3000;
const CONTROLS_MS = 6000;

/**
 * Loads the device payload. /api/device is open on the LAN unless DEVICE_TOKEN
 * is set; when it is, fall back to the admin session's /api/snapshot, which
 * carries the same payload. "locked" means neither is readable from here.
 */
async function loadPayload(
  prefer: Source,
  signal: AbortSignal,
): Promise<{ payload: DevicePayload; source: Source } | "locked"> {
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

/** The host serving this page, so the footer can say "SERVER: THIS PHONE". */
function useHostname(): string {
  return useSyncExternalStore(
    () => () => {},
    () => window.location.hostname,
    () => "",
  );
}

/**
 * Keeps the screen on while the page is visible. Android drops the lock when
 * the page is hidden, so it is taken again whenever the page comes back.
 */
function useWakeLock(): { state: WakeState; request: () => void } {
  const [state, setState] = useState<WakeState>("off");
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
        lock.addEventListener("release", () => setState("off"));
      })
      .catch(() => setState("off"));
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
      <div className="mt-4 max-w-md text-sm leading-relaxed" style={{ color: spec.dim }}>
        {children}
      </div>
    </div>
  );
}

export function PhoneDisplay() {
  const [payload, setPayload] = useState<DevicePayload | null>(null);
  const [link, setLink] = useState<LinkState>("loading");
  const [sweepKey, setSweepKey] = useState(0);
  const [now, setNow] = useState(0);
  const [controls, setControls] = useState(false);
  const [contentRef, contentSize] = useElementSize<HTMLDivElement>();
  const hostname = useHostname();
  const wake = useWakeLock();

  const source = useRef<Source>("device");
  const inFlight = useRef(false);
  const lastVisual = useRef("");
  const controlsTimer = useRef<number | null>(null);

  const interval = Math.max(MIN_POLL_MS, payload?.i ?? DEFAULT_POLL_MS);

  const refresh = useCallback(async (signal: AbortSignal) => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const result = await loadPayload(source.current, signal);
      if (result === "locked") {
        setLink("locked");
        return;
      }
      source.current = result.source;
      setPayload(result.payload);
      setLink("live");
      // Sweep only when the numbers change, like the bench preview.
      const visual = JSON.stringify(result.payload.f.map((f) => [f.id, f.p, f.st, f.w.map((w) => [w.k, w.p, w.d])]));
      if (visual !== lastVisual.current) setSweepKey((k) => k + 1);
      lastVisual.current = visual;
    } catch (err) {
      if (!(err instanceof Error && err.name === "AbortError")) setLink("error");
    } finally {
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

  // Drives the burn-in drift; nothing else depends on it. Only the drift step is
  // stored, so the 30 s tick re-renders nothing until the offset actually moves.
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / BURN_IN_STEP_MS) * BURN_IN_STEP_MS);
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 30_000);
    return () => {
      window.clearTimeout(first);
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
  // The geometry depends only on the box and each feed's window count and state, so a poll that
  // changes readings keeps the same tile boxes (and memoised tiles skip unrelated renders).
  const layoutKey = `${contentSize.w}x${contentSize.h}|${roster.map((f) => `${f.w.length}${feedState(f) ?? ""}`).join(",")}`;
  const tiles = useMemo(() => {
    const viewport = typeof window === "undefined" ? undefined : { w: window.innerWidth, h: window.innerHeight };
    return tileLayout(roster.length, contentSize.w, contentSize.h, roster, { viewport });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on what the geometry reads; see layoutKey
  }, [layoutKey]);
  // A box too small for any fit gets a scrolling grid (tileLayout's last resort); size the scroller to it.
  const tilesW = tiles.reduce((m, t) => Math.max(m, t.tile.x + t.tile.w), 0);
  const tilesH = tiles.reduce((m, t) => Math.max(m, t.tile.y + t.tile.h), 0);
  const drift = burnInOffset(now);
  const alerts = payload?.a ?? 0;
  const local = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";

  const linkText = { loading: "SYNCING", live: "LINK UP", error: "LINK DOWN", locked: "LOCKED" }[link];
  const linkColor = { loading: spec.warn, live: spec.glow, error: spec.crit, locked: spec.warn }[link];
  const wakeText = { on: "SCREEN ON", off: "TAP TO KEEP SCREEN ON", unsupported: "SCREEN MAY SLEEP" }[wake.state];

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
      {/* HUD grid and scanlines: decoration only. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          backgroundImage: `linear-gradient(${spec.line}55 1px, transparent 1px), linear-gradient(90deg, ${spec.line}55 1px, transparent 1px)`,
          backgroundSize: "48px 48px",
          maskImage: "radial-gradient(ellipse at center, black 30%, transparent 85%)",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-30 opacity-[0.07]"
        style={{
          backgroundImage:
            "repeating-linear-gradient(to bottom, rgba(0,0,0,0.6) 0px, rgba(0,0,0,0.6) 1px, transparent 1px, transparent 3px)",
        }}
      />
      <div
        key={sweepKey}
        aria-hidden="true"
        className="phone-sweep pointer-events-none absolute inset-x-0 top-0 z-20 h-24"
        style={{ background: `linear-gradient(180deg, ${spec.accent}00, ${spec.accent}22, ${spec.accent}00)` }}
      />

      <div
        className="absolute flex flex-col"
        style={{
          inset: "max(8px, env(safe-area-inset-top)) max(10px, env(safe-area-inset-right)) max(6px, env(safe-area-inset-bottom)) max(10px, env(safe-area-inset-left))",
          transform: `translate(${drift.x}px, ${drift.y}px)`,
          transition: "transform 4s ease-in-out",
        }}
      >
        <header
          className="flex shrink-0 items-center justify-between gap-4"
          style={{ height: "clamp(36px, 12vh, 72px)", borderBottom: `1px solid ${spec.line}` }}
        >
          <div className="min-w-0">
            <p className="truncate tracking-[0.35em]" style={{ color: spec.accent, fontSize: "clamp(8px, 1.6vmax, 13px)" }}>
              {local ? "SERVER + DISPLAY" : "LIVE USAGE"}
            </p>
            <h1
              className="truncate font-[family-name:var(--font-display)] font-bold leading-tight tracking-[0.14em]"
              style={{ color: spec.glow, fontSize: "clamp(16px, min(3.4vmax, 7vw), 34px)", textShadow: `0 0 12px ${spec.glow}55` }}
            >
              {payload?.hdr || "USAGE MONITOR"}
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-[2vmax]">
            <span
              className="flex items-center gap-2 tracking-[0.2em]"
              style={{ color: linkColor, fontSize: "clamp(9px, 1.6vmax, 14px)" }}
            >
              <span
                className={`inline-block size-2 rounded-full ${link === "live" ? "phone-pulse" : ""}`}
                style={{ background: linkColor, boxShadow: `0 0 8px ${linkColor}` }}
              />
              <span className="sr-only sm:not-sr-only">{linkText}</span>
            </span>
            <span className="font-[family-name:var(--font-lcd)]" style={{ fontSize: "clamp(18px, min(3.6vmax, 7vw), 40px)" }}>
              <ServerClock time={payload?.t} color={spec.text} />
            </span>
          </div>
        </header>

        <main className="relative min-h-0 flex-1 py-2">
          {link === "locked" ? (
            <CenterNote spec={spec} title="LOCKED" color={spec.warn}>
              This server needs a device token (DEVICE_TOKEN). Log in on the{" "}
              <Link href="/" style={{ color: spec.accent }}>
                dashboard
              </Link>{" "}
              in this browser, then come back to /display.
            </CenterNote>
          ) : link === "error" && !payload ? (
            <CenterNote spec={spec} title="LINK DOWN" color={spec.crit}>
              No answer from the server. If it runs on this phone, check that Termux is still running
              (sh usage-monitor/start.sh).
            </CenterNote>
          ) : !payload ? (
            <CenterNote spec={spec} title="SYNCING" color={spec.warn}>
              Waiting for the first reading.
            </CenterNote>
          ) : roster.length === 0 ? (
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
                    <PhoneTile key={roster[geom.index].id} geom={geom} feed={roster[geom.index]} spec={spec} />
                  ))}
                </div>
              </div>
            </div>
          )}
        </main>

        <footer
          className="flex shrink-0 items-center justify-between gap-3 tracking-[0.18em]"
          style={{ height: "clamp(20px, 6vh, 34px)", borderTop: `1px solid ${spec.line}`, fontSize: "clamp(8px, 1.4vmax, 13px)" }}
        >
          <span style={{ color: payload?.demo === 1 ? spec.warn : spec.dim }}>
            {payload?.demo === 1 ? "DEMO MODE · SAMPLE NUMBERS" : `${roster.length} FEED${roster.length === 1 ? "" : "S"}`}
          </span>
          <span className="hidden truncate sm:inline" style={{ color: spec.dim }}>
            {local ? "SERVER: THIS PHONE" : hostname ? `SERVER: ${hostname}` : ""}
          </span>
          <span className="flex items-center gap-4">
            <span style={{ color: wake.state === "on" ? spec.dim : spec.warn }}>{wakeText}</span>
            <span style={{ color: alerts > 0 ? spec.warn : spec.dim }}>
              {alerts > 0 ? `ALERT ${alerts}` : "NOMINAL"}
            </span>
          </span>
        </footer>
      </div>

      {/* Quiet hours: the CYD drops its backlight; an OLED phone goes nearly black. */}
      {payload?.dim === 1 && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-40" style={{ background: "rgba(0,0,0,0.78)" }} />
      )}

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
            style={{ border: `1px solid ${spec.line}`, color: spec.dim }}
          >
            DASHBOARD
          </Link>
          {wake.state === "unsupported" && (
            <p className="w-full text-center text-[11px]" style={{ color: spec.dim }}>
              Keeping the screen on works when this page is opened as http://localhost on the phone that runs the
              server.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
