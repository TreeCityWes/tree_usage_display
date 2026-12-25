"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useDisplayPalette } from "@/components/display-theme";
import { deviceScreenCount, LcdScreen, rosterPageCount } from "@/components/lcd-screen";
import { Button, IconButton } from "@/components/ui";
import { panelSize } from "@/lib/cyd-face";
import { screenAtTap, screenFeeds, TOUCH_HOME_H, touchFooter } from "@/lib/cyd-screen";
import { bezel } from "@/lib/theme";
import type { DevicePayload } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Firmware LONG_PRESS_MS: holding BOOT this long toggles auto-rotate instead of advancing. */
const LONG_PRESS_MS = 900;
/** Firmware CYD_WAKE_MS and LINK_HELP_MS: how long a tap lights a dark panel, and how long the explanation stays. */
const WAKE_MS = 30_000;
const HELP_MS = 60_000;

/** True for `ms` after start(). */
function useTimedFlag(ms: number) {
  const [on, setOn] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const start = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOn(false), ms);
    setOn(true);
  };
  const stop = () => {
    window.clearTimeout(timer.current);
    setOn(false);
  };
  return [on, start, stop] as const;
}

/**
 * The little display in its case, for a preview: a click on the glass does what a tap does on the hardware, and the
 * controls below do the same from a keyboard. It fills the width it is given.
 */
export function DeviceBezel({
  payload,
  status,
  pollPulse,
  screenIndex = 0,
  autoCycle = false,
  scale,
  maxScale = 1.25,
  controls = true,
  onBoot,
  onBootLong,
  onSelectScreen,
  onRetry,
}: {
  payload: DevicePayload | null;
  status: "loading" | "live" | "error";
  /** Not drawn; see LcdScreen. */
  sweepKey?: number;
  pollPulse: boolean;
  screenIndex?: number;
  autoCycle?: boolean;
  /** Screen pixels per panel pixel. Default: whatever fits the width, up to `maxScale`. */
  scale?: number;
  maxScale?: number;
  /** The page name, buttons and hint under the case. Off for a bare picture of the device. */
  controls?: boolean;
  /** Short BOOT press: next screen (client-side only, like the hardware button). */
  onBoot?: () => void;
  /** Long BOOT press (>= 900ms): toggle auto-rotate, mirroring the firmware. */
  onBootLong?: () => void;
  /** Opens a screen by index, for taps on a feed or the header. Without it a tap is a BOOT press. */
  onSelectScreen?: (index: number) => void;
  /** A tap on the explanation of a lost link: ask the server again now. */
  onRetry?: () => void;
}) {
  const palette = useDisplayPalette();
  const landscape = payload?.o === 1;
  const { w, h } = panelSize(landscape);
  const total = deviceScreenCount(payload);
  const screen = ((screenIndex % total) + total) % total;
  const overview = rosterPageCount(payload) === 1;
  const offline = status === "error";
  const quiet = payload?.dim === 1;

  /** The largest it gets. CSS does the fitting, so it is right on the first paint: tan(atan2(a, b)) is a / b. */
  const largest = scale ?? maxScale;

  const [awake, wake] = useTimedFlag(WAKE_MS);
  const [helpOpen, openHelp, closeHelp] = useTimedFlag(HELP_MS);
  const dark = quiet && !awake;
  const explaining = !payload || (offline && helpOpen);

  /** handleTouch() in the firmware: wake, explain or retry a lost link, else open the screen under the finger. */
  const tap = (event: MouseEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = Math.floor(((event.clientX - box.left) * w) / box.width);
    const y = Math.floor(((event.clientY - box.top) * h) / box.height);
    if (dark) return wake();
    if (explaining) {
      if (payload && y < TOUCH_HOME_H) closeHelp();
      else onRetry?.();
      return;
    }
    if (offline && touchFooter(y, h)) return openHelp();
    if (!onSelectScreen) return onBoot?.();
    // The firmware counts the roster as screen 0 even when a lone feed skips it.
    const next = screenAtTap(payload, overview ? screen : screen + 1, x, y);
    onSelectScreen(overview ? next : 0);
  };

  /** BOOT on a dark panel only lights it; on the explanation it goes back. */
  const boot = () => {
    if (dark) wake();
    else if (offline && helpOpen) closeHelp();
    else onBoot?.();
  };
  const pressedAt = useRef<number | null>(null);
  const press = () => {
    pressedAt.current = Date.now();
  };
  const release = () => {
    if (pressedAt.current === null) return;
    const held = Date.now() - pressedAt.current;
    pressedAt.current = null;
    if (held >= LONG_PRESS_MS) onBootLong?.();
    else boot();
  };

  const led = status === "live" ? palette.ok : offline ? palette.crit : palette.warn;
  const feed = screenFeeds(payload)[screen - Number(overview)];
  const pageName = explaining ? (offline ? "Link lost" : "Starting") : feed ? feed.n : overview ? "All feeds" : "No feeds";
  const turns = total > 1;
  const hint =
    dark
      ? "The panel is dark for quiet hours. A tap lights it for 30 seconds."
      : explaining
        ? null
        : offline
          ? "These are the last numbers it got. A tap on the bottom of the screen says what to do."
          : !turns
            ? null
            : onSelectScreen
              ? "Tap a feed to open it, the top to go back, or the bottom for the next page. It works the same on the device."
              : "Tap the screen or press BOOT for the next page. Hold BOOT to turn pages by themselves.";

  return (
    <div className="mx-auto w-full min-w-0" style={{ maxWidth: w * largest + 50 }}>
      <div
        className="relative rounded-[28px] p-4 shadow-[0_18px_40px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(160,210,255,0.12)]"
        style={{ border: `1px solid ${bezel.border}`, background: bezel.shell }}
      >
        <div className="mb-3 flex items-center justify-between px-1" aria-hidden="true">
          <span
            className={cn("size-2.5 rounded-full border border-black/40", pollPulse && status === "live" && "animate-pulse")}
            style={{ background: led, boxShadow: status === "live" ? `0 0 8px ${led}` : undefined }}
          />
          <span className="flex gap-1">
            {Array.from({ length: 6 }, (_, i) => (
              <span key={i} className="h-3 w-[3px] rounded-full" style={{ background: bezel.shadow }} />
            ))}
          </span>
        </div>

        <div className="rounded-[10px] p-2 shadow-[inset_0_0_0_1px_#111,inset_0_8px_18px_rgba(0,0,0,0.8)]" style={{ background: palette.well }}>
          <div className="@container overflow-hidden rounded-[4px]">
            {/* The buttons below are the keyboard's way to everything a tap does. */}
            <div
              data-lcd-glass=""
              onClick={tap}
              className={cn("mx-auto overflow-hidden", (onBoot || onSelectScreen || quiet) && "cursor-pointer")}
              style={{ width: w * largest, maxWidth: "100%", aspectRatio: `${w} / ${h}` }}
            >
              <div className="origin-top-left" style={{ width: w, height: h, transform: `scale(min(${largest}, tan(atan2(100cqw, ${w}px))))` }}>
                <LcdScreen payload={payload} status={status} screenIndex={screen} autoCycle={autoCycle} explain={helpOpen} awake={awake} />
              </div>
            </div>
          </div>
        </div>

        <div className="mt-3 flex items-end justify-between px-1">
          <button
            type="button"
            aria-label="BOOT button: press for the next page, hold to turn pages by themselves"
            onPointerDown={press}
            onPointerUp={release}
            onPointerLeave={() => {
              pressedAt.current = null;
            }}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && !e.repeat) press();
            }}
            onKeyUp={(e) => {
              if (e.key === "Enter" || e.key === " ") release();
            }}
            className="group flex min-h-10 min-w-12 cursor-pointer touch-manipulation flex-col items-center justify-center gap-1 rounded-sm"
            style={{ outlineColor: bezel.label }}
          >
            <span className="size-5 rounded-full border group-active:translate-y-px" style={{ background: bezel.shadow, borderColor: bezel.buttonRim }} />
            <span className="text-[11px] leading-none font-semibold" style={{ color: bezel.label }}>
              BOOT
            </span>
          </button>
          <span aria-hidden="true" className="mb-1 h-1.5 w-10 rounded-full" style={{ background: bezel.shadow }} />
          <span aria-hidden="true" className="w-12" />
        </div>
      </div>

      {controls && (
        <div className="mt-3 grid gap-2">
          <div className="flex min-h-10 items-center gap-1">
            <p aria-live={autoCycle ? "off" : "polite"} className="min-w-0 flex-1 truncate text-sm">
              <span className="font-semibold text-text">{pageName}</span>
              {turns && !explaining && (
                <span className="text-dim">
                  {" "}
                  {screen + 1} of {total}
                </span>
              )}
            </p>
            {dark ? (
              <Button variant="quiet" className="px-3" onClick={wake}>
                Light it
              </Button>
            ) : explaining ? (
              <>
                {payload && (
                  <Button variant="quiet" className="px-3" onClick={closeHelp}>
                    Back
                  </Button>
                )}
                {offline && onRetry && (
                  <Button className="px-3" onClick={onRetry}>
                    Try again
                  </Button>
                )}
              </>
            ) : (
              <>
                {offline && (
                  <Button variant="quiet" className="px-3" onClick={openHelp}>
                    What to do
                  </Button>
                )}
                {turns && !offline && onSelectScreen && overview && screen !== 0 && (
                  <Button variant="quiet" className="px-3" onClick={() => onSelectScreen(0)}>
                    All feeds
                  </Button>
                )}
                {turns && onBootLong && (
                  <IconButton icon={autoCycle ? "pause" : "play"} label={autoCycle ? "Stop turning pages" : "Turn pages by themselves"} aria-pressed={autoCycle} onClick={onBootLong} />
                )}
                {turns && onBoot && <IconButton icon="chevron-right" label="Next page" onClick={onBoot} />}
              </>
            )}
          </div>
          {hint && <p className="text-[13px] leading-snug text-dim">{hint}</p>}
        </div>
      )}
    </div>
  );
}
