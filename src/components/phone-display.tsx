"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ServerClock } from "@/components/server-clock";
import { burnInOffset, checkedLabel, phoneGrid, resetDuration } from "@/lib/display";
import { themeFromWire, type ThemeSpec } from "@/lib/theme";
import type { DeviceFeed, DevicePayload, DeviceWindow } from "@/lib/types";
import { clamp } from "@/lib/utils";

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

/** 2+ = crit, 1 = warn, else the theme's glow (same rule as the CYD). */
function levelColor(spec: ThemeSpec, lv: DeviceFeed["lv"]): string {
  if (lv === "crit") return spec.crit;
  if (lv === "warn") return spec.warn;
  return spec.glow;
}

const WINDOW_NAMES: Record<string, string> = {
  H: "HOUR",
  "5H": "5 HOUR",
  D: "DAY",
  W: "WEEK",
  M: "MONTH",
  BAL: "BALANCE",
};

function worstWindow(feed: DeviceFeed): DeviceWindow | undefined {
  return feed.w.reduce<DeviceWindow | undefined>((worst, w) => (!worst || w.p > worst.p ? w : worst), undefined);
}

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

/** Landscape vs portrait, live (the phone may be rotated on its stand). */
function useLandscape(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia("(orientation: landscape)");
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(orientation: landscape)").matches,
    () => true,
  );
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

/** Ring gauge: the feed's worst window as an arc, with a tick bezel that fills to match. */
function Ring({
  pct,
  color,
  spec,
  value,
  label,
  muted,
}: {
  pct: number;
  color: string;
  spec: ThemeSpec;
  value: string;
  label: string;
  muted: boolean;
}) {
  const r = 38;
  const circumference = 2 * Math.PI * r;
  const p = clamp(pct, 0, 100);
  const ticks = 60;
  const lit = Math.round((p / 100) * ticks);
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full overflow-visible" aria-hidden="true">
      {Array.from({ length: ticks }, (_, i) => {
        const major = i % 5 === 0;
        const angle = (i / ticks) * 2 * Math.PI - Math.PI / 2;
        const inner = major ? 44 : 45.5;
        return (
          <line
            key={i}
            x1={50 + inner * Math.cos(angle)}
            y1={50 + inner * Math.sin(angle)}
            x2={50 + 48 * Math.cos(angle)}
            y2={50 + 48 * Math.sin(angle)}
            stroke={i < lit && !muted ? color : spec.line}
            strokeWidth={major ? 1.1 : 0.7}
            strokeLinecap="round"
          />
        );
      })}
      <circle cx="50" cy="50" r={r} fill="none" stroke={spec.panel} strokeWidth="6" />
      <circle
        cx="50"
        cy="50"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="6"
        strokeLinecap={p >= 1 ? "round" : "butt"}
        strokeDasharray={`${(circumference * p) / 100} ${circumference}`}
        transform="rotate(-90 50 50)"
        className="phone-arc"
        style={{ filter: muted ? undefined : `drop-shadow(0 0 2.5px ${color})` }}
      />
      <circle cx="50" cy="50" r="30" fill={spec.bg} opacity="0.55" />
      <text
        x="50"
        y="50"
        textAnchor="middle"
        dominantBaseline="central"
        fill={color}
        fontSize={value.length > 6 ? 12 : value.length > 4 ? 15 : 19}
        style={{ fontFamily: "var(--font-lcd)", fontVariantNumeric: "tabular-nums" }}
      >
        {value}
      </text>
      <text
        x="50"
        y="66"
        textAnchor="middle"
        dominantBaseline="central"
        fill={spec.dim}
        fontSize="5.5"
        letterSpacing="1"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {label}
      </text>
    </svg>
  );
}

/** One window line under the ring: code, reset countdown, value, bar. */
function WindowMeter({ w, spec, muted }: { w: DeviceWindow; spec: ThemeSpec; muted: boolean }) {
  const color = muted ? spec.dim : levelColor(spec, w.lv);
  return (
    <div className="min-w-0">
      <div className="flex items-baseline gap-[2cqmin] leading-none" style={{ fontSize: "clamp(9px, 6.5cqmin, 22px)" }}>
        <span style={{ color: muted ? spec.dim : spec.accent }} title={WINDOW_NAMES[w.k] ?? w.k}>
          {w.k}
        </span>
        {w.k !== "BAL" && (
          <span className="truncate" style={{ color: spec.dim, fontSize: "0.75em" }}>
            {resetDuration(w.r)}
          </span>
        )}
        <span className="ml-auto shrink-0 tabular-nums" style={{ color }}>
          {w.d ?? `${w.p}%`}
        </span>
      </div>
      <div className="mt-[1.5cqmin] w-full" style={{ height: "clamp(3px, 2.2cqmin, 8px)", background: spec.panel }}>
        <div
          className="phone-bar h-full"
          style={{
            width: `${clamp(w.p, 0, 100)}%`,
            background: color,
            boxShadow: muted ? undefined : `0 0 6px ${color}88`,
          }}
        />
      </div>
    </div>
  );
}

/** HUD corner brackets on each tile. */
function Corners({ color }: { color: string }) {
  const arm = "clamp(6px, 6cqmin, 16px)";
  const edge = { position: "absolute", width: arm, height: arm, borderColor: color } as const;
  return (
    <>
      <span aria-hidden="true" style={{ ...edge, top: 4, left: 4, borderTop: "1px solid", borderLeft: "1px solid" }} />
      <span aria-hidden="true" style={{ ...edge, top: 4, right: 4, borderTop: "1px solid", borderRight: "1px solid" }} />
      <span aria-hidden="true" style={{ ...edge, bottom: 4, left: 4, borderBottom: "1px solid", borderLeft: "1px solid" }} />
      <span aria-hidden="true" style={{ ...edge, bottom: 4, right: 4, borderBottom: "1px solid", borderRight: "1px solid" }} />
    </>
  );
}

function FeedTile({ feed, spec, tall }: { feed: DeviceFeed; spec: ThemeSpec; tall: boolean }) {
  // Ghosted and stale feeds show last-known numbers, dimmed — same as the CYD.
  const muted = feed.g === 1 || feed.st === 1;
  const color = muted ? spec.dim : levelColor(spec, feed.lv);
  const waiting = feed.w.length === 0;
  const worst = worstWindow(feed);
  const value = waiting ? "--" : (feed.pd ?? `${feed.p}%`);
  const label = waiting ? "WAITING" : worst ? (WINDOW_NAMES[worst.k] ?? worst.k) : "";
  const meters = feed.w.slice(0, 3);

  const name = (
    <div className="flex min-w-0 items-baseline gap-[2cqmin]">
      <span
        className="truncate font-[family-name:var(--font-display)] font-semibold tracking-[0.12em]"
        style={{ color: muted ? spec.dim : spec.text, fontSize: tall ? "clamp(12px, 7cqmin, 30px)" : "clamp(11px, 8cqmin, 26px)" }}
      >
        {feed.n}
      </span>
      {feed.st === 1 && (
        <span className="shrink-0 tracking-[0.14em]" style={{ color: spec.warn, fontSize: "clamp(8px, 4.5cqmin, 14px)" }}>
          STALE
        </span>
      )}
      {feed.pg === "A" && (
        <span className="ml-auto shrink-0 tracking-[0.2em]" style={{ color: spec.dim, fontSize: "clamp(8px, 4.5cqmin, 14px)" }}>
          API
        </span>
      )}
    </div>
  );

  const footer = (
    <div className="flex items-baseline justify-between gap-2 leading-none" style={{ fontSize: "clamp(8px, 4.5cqmin, 14px)" }}>
      <span style={{ color: spec.dim }}>{feed.age === undefined ? "" : checkedLabel(feed.age)}</span>
      {feed.eta && <span style={{ color: spec.warn }}>{feed.eta}</span>}
    </div>
  );

  return (
    <section
      aria-label={`${feed.n}: ${waiting ? "waiting for first reading" : value}`}
      className="relative min-h-0 min-w-0 overflow-hidden rounded-md"
      style={{
        containerType: "size",
        background: `linear-gradient(160deg, ${spec.panel}e6 0%, ${spec.bg} 70%)`,
        border: `1px solid ${feed.lv === "ok" || muted ? spec.line : `${color}88`}`,
        boxShadow: `inset 0 0 24px ${color}${muted ? "08" : "14"}`,
        opacity: feed.g === 1 ? 0.7 : 1,
      }}
    >
      <Corners color={muted ? spec.line : `${spec.accent}99`} />
      {tall ? (
        <div className="flex h-full flex-col gap-[3cqmin] p-[5cqmin]">
          {name}
          <div className={`min-h-0 flex-1 ${feed.lv === "crit" && !muted ? "phone-crit" : ""}`}>
            <Ring pct={worst?.p ?? 0} color={color} spec={spec} value={value} label={label} muted={muted} />
          </div>
          <div className="flex flex-col gap-[3cqmin]">
            {meters.map((w) => (
              <WindowMeter key={w.k} w={w} spec={spec} muted={muted} />
            ))}
          </div>
          {footer}
        </div>
      ) : (
        <div className="flex h-full flex-col gap-[3cqmin] px-[7cqmin] py-[5cqmin]">
          {name}
          <div className="flex min-h-0 flex-1 items-center gap-[6cqmin]">
            <div className={`aspect-square h-full max-w-[44%] shrink-0 ${feed.lv === "crit" && !muted ? "phone-crit" : ""}`}>
              <Ring pct={worst?.p ?? 0} color={color} spec={spec} value={value} label={label} muted={muted} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-[5cqmin]">
              {meters.map((w) => (
                <WindowMeter key={w.k} w={w} spec={spec} muted={muted} />
              ))}
            </div>
          </div>
          {footer}
        </div>
      )}
    </section>
  );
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
  const landscape = useLandscape();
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

  // Drives the burn-in drift; nothing else depends on it.
  useEffect(() => {
    const tick = () => setNow(Date.now());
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

  const spec = themeFromWire(payload?.th);
  const roster = (payload?.f ?? []).slice(0, 8);
  const grid = phoneGrid(roster.length, landscape);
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

        <main className="min-h-0 flex-1 py-[1.2vmin]">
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
            <div
              className="grid h-full gap-[1.2vmin]"
              style={{
                gridTemplateColumns: `repeat(${grid.cols}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${grid.rows}, minmax(0, 1fr))`,
              }}
            >
              {roster.map((feed) => (
                <FeedTile key={feed.id} feed={feed} spec={spec} tall={grid.tall} />
              ))}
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
