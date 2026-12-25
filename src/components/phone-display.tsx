"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useAlertChime } from "@/components/alerts/use-alert-chime";
import { DisplayThemeProvider } from "@/components/display-theme";
import { Aura, backdrop, chromeSpec, PhoneFooter, PhoneHeader, toneColor, useFontsLoaded, type Hairline } from "@/components/phone-chrome";
import { levelColor } from "@/components/phone-tile";
import { ControlBar } from "@/components/phone/control-bar";
import { FaceStage } from "@/components/phone/face-stage";
import { useLocal, writeLocal } from "@/components/phone/local";
import { LookPicker } from "@/components/phone/look-picker";
import { NightView } from "@/components/phone/night-view";
import { useDeviceFeed } from "@/components/phone/use-device-feed";
import { useElementSize } from "@/components/phone/use-element-size";
import { useLook } from "@/components/phone/use-look";
import { useStageGestures } from "@/components/phone/use-stage-gestures";
import { useWakeLock } from "@/components/phone/use-wake-lock";
import type { MotionOptions } from "@/components/use-motion";
import { clockFace } from "@/lib/clock";
import { BURN_IN_STEP_MS, burnInOffset, displayScale } from "@/lib/display";
import { SELF_TEST_HOLD_MS, TWEEN_MS, tweenCommitAt } from "@/lib/motion";
import { chromeState, countAlerts, hhmm, linkLabel } from "@/lib/phone-chrome";
import { pageList, resolveLook, selectFeeds, stepPage } from "@/lib/phone-look";
import { ageWords } from "@/lib/phone-reading";
import type { ThemeSpec } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";

/**
 * Full-screen display for an old phone (/display), spec §2.
 *
 * It reads the same /api/device payload the CYD polls, so the phone is just a
 * bigger display on the same feed: same roster, same quiet hours, same demo
 * flag. Its face and palette are the server's too, unless this phone has its
 * own (src/lib/phone-look.ts).
 *
 * A tap brings up the controls, a swipe or an arrow key turns the page between
 * all plans and each one, and press-and-hold opens the look picker.
 *
 * Kiosk details for a phone that sits on a charger all day:
 *   - Screen Wake Lock keeps the display on (needs a secure context, which
 *     http://localhost on the phone itself is).
 *   - The layer drifts ±8 px on a 3×3 walk every two minutes so a static
 *     outline doesn't burn into an OLED panel.
 *   - Quiet hours (payload.dim) leave only a dim clock and the most urgent plan.
 *
 * Edge states take precedence quiet > offline > reduced motion.
 */

const CONTROLS_MS = 6000;
/** A plan opened by hand goes back to all plans after this long. */
const RETURN_MS = 60_000;
/** A tap in quiet hours shows the face for this long. */
const PEEK_MS = 20_000;
const DEFAULT_TITLE = "USAGE MONITOR";
/** Tiles that mount this soon after the first payload run the self-test (cold load only). */
const COLD_LOAD_MS = SELF_TEST_HOLD_MS + TWEEN_MS + 300;
/** "1" once the picker has been opened, after which nobody needs telling how. */
const LEARNED_KEY = "usage-monitor-display-learned";
const INSET =
  "max(12px, calc(env(safe-area-inset-top) + 8px)) max(12px, calc(env(safe-area-inset-right) + 8px)) " +
  "max(12px, calc(env(safe-area-inset-bottom) + 8px)) max(12px, calc(env(safe-area-inset-left) + 8px))";

/**
 * The viewport, live, as `WxH` ("" on the server and in the hydrating render).
 * It gives the orientation (the header clock is HH:MM in portrait, HH:MM:SS in
 * landscape), the title's `5.2vw`, and the viewport `tileLayout` reads.
 */
function useViewport(): { key: string; w: number; h: number } {
  const key = useSyncExternalStore(
    (onChange) => {
      window.addEventListener("resize", onChange);
      return () => window.removeEventListener("resize", onChange);
    },
    () => `${window.innerWidth}x${window.innerHeight}`,
    () => "",
  );
  const [w, h] = key ? key.split("x").map(Number) : [0, 0];
  return { key, w, h };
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

/** The tiles' motion options as one stable object, so a tap or a drift step re-renders no tile. */
function useMotionOptions(snap: boolean, selfTest: boolean, startAt: number | null): MotionOptions {
  return useMemo(() => ({ snap, selfTest, startAt }), [snap, selfTest, startAt]);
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

/** The time to the half minute, for "25 min ago"; null until the page has hydrated. */
function useHalfMinute(): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 30_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, []);
  return now;
}

/** The browser's own bars take the palette, and black in quiet hours. */
function useThemeColor(color: string) {
  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
  }, [color]);
}

export function PhoneDisplay() {
  const { payload, link, read, lastPoll, lostExpired, tweenAt, pollSpan, pollNow } = useDeviceFeed();
  const { look, save } = useLook();
  const [driftSettled, setDriftSettled] = useState(false);
  const [controls, setControls] = useState(false);
  // Keyboard focus is inside the controls: they stay until it leaves.
  const [controlsHeld, setControlsHeld] = useState(false);
  const [picking, setPicking] = useState(false);
  const [peek, setPeek] = useState(false);
  // "Stay awake" was pressed while the controls are up, so it is time to say why it may not work.
  const [askedAwake, setAskedAwake] = useState(false);
  // The plan on its own, by id; null shows them all.
  const [page, setPage] = useState<string | null>(null);
  // Counts every use, so a timer that waits for a pause starts again.
  const [uses, setUses] = useState(0);
  // Cold load: tiles that mount before this clears run the self-test.
  const [coldLoad, setColdLoad] = useState(true);
  // The roster as the tiles last committed it: the aura changes level when the tweens land (§4).
  const [auraRoster, setAuraRoster] = useState<readonly DeviceFeed[]>([]);
  const [contentRef, box] = useElementSize<HTMLDivElement>();
  const slide = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  const viewport = useViewport();
  const landscape = viewport.w > viewport.h;
  // On a tablet or bigger everything is laid out as on a phone and enlarged.
  const scale = displayScale(viewport.w, viewport.h);
  const view = useMemo(() => (viewport.w > 0 ? { w: viewport.w / scale, h: viewport.h / scale } : undefined), [viewport.w, viewport.h, scale]);
  const fontEpoch = useFontsLoaded();
  const wake = useWakeLock();
  const learned = useLocal(LEARNED_KEY) === "1";
  const now = useHalfMinute();
  // The drift step; null until the client knows the time, and no transition until it has settled once,
  // so a cold load does not slide 16 px across the screen.
  const step = now === null ? null : Math.floor(now / BURN_IN_STEP_MS) * BURN_IN_STEP_MS;

  // The self-test window: open from mount until shortly after the first payload.
  const hasPayload = payload !== null;
  useEffect(() => {
    if (!coldLoad || !hasPayload) return;
    const id = window.setTimeout(() => setColdLoad(false), COLD_LOAD_MS);
    return () => window.clearTimeout(id);
  }, [coldLoad, hasPayload]);

  useEffect(() => {
    const settle = window.setTimeout(() => setDriftSettled(true), 250);
    return () => window.clearTimeout(settle);
  }, []);

  // The theme and the geometry are stable across polls, so a tap or a drift step re-renders no tile. A poll
  // still re-renders them all: its feeds are freshly parsed objects, even when no reading changed.
  const { face, spec } = useMemo(
    () => resolveLook(look, payload),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- of the payload only the server's look matters
    [look, payload?.fc, payload?.th, payload?.ph],
  );
  const ground = useMemo(() => chromeSpec(spec), [spec]);
  const roster = useMemo(() => selectFeeds(payload?.f ?? [], look.feeds).slice(0, 8), [payload, look.feeds]);
  const pages = useMemo(() => pageList(roster), [roster]);
  // A plan that left the roster leaves the screen with it.
  const focus = pages.includes(page) ? page : null;

  // Edge states: quiet > offline > reduced motion (see chromeState).
  const chrome = chromeState({
    link,
    hasPayload: payload !== null,
    feeds: roster,
    alerts: look.feeds ? countAlerts(roster) : (payload?.a ?? 0),
    quiet: payload?.dim === 1,
    demo: payload?.demo === 1,
    reduced,
    lostExpired,
    auraFeeds: auraRoster,
  });
  const { offline, ambient } = chrome;
  const night = chrome.quiet && !peek && !picking;
  const bare = look.chrome === "off";
  // Motion (§4): values snap under reduced motion, in quiet hours ("motion stops") and with the link lost
  // (which also cancels a running flash); the self-test runs on cold load only.
  const snap = reduced || chrome.quiet || offline;
  const selfTest = coldLoad && !snap;
  const motion = useMotionOptions(snap, selfTest, tweenAt);
  const hairline: Hairline =
    chrome.hairline === "drain" ? { kind: "drain", ms: pollSpan.ms, since: pollSpan.since } : { kind: chrome.hairline };

  const chime = useAlertChime(payload ? roster : undefined, { muted: chrome.quiet || offline || payload?.demo === 1 });
  useThemeColor(night ? "#000000" : spec.bg);

  // The aura takes the new roster's level when the tweens land (the demo boundary + 1 s, + 450 ms), so it
  // changes with the tiles, not ahead of them (a demo poll that lands after its start tweens from when it
  // landed); when values snap, at once. The first roster lands after the cold-load lamp test (hold + fall,
  // from the landing: the test does not wait for the demo clock), so the aura stays dark through it, as the
  // halo does.
  const firstCommit = auraRoster.length === 0;
  const commitAt = tweenCommitAt({ snap, tweenAt, landed: lastPoll, lampTest: firstCommit && selfTest });
  useEffect(() => {
    const id = window.setTimeout(() => setAuraRoster(roster), Math.max(0, commitAt - Date.now()));
    return () => window.clearTimeout(id);
  }, [roster, commitAt]);

  // ---- pages, taps and keys

  /** Moves the page to `id`, coming in from the side it was called from. */
  const turnTo = useCallback(
    (id: string | null, from: number) => {
      setPage(id);
      setUses((n) => n + 1);
      if (reduced || from === 0) return;
      slide.current?.animate(
        [
          { transform: `translateX(${from * 48}px)`, opacity: 0 },
          { transform: "none", opacity: 1 },
        ],
        { duration: 220, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" },
      );
    },
    [reduced],
  );
  const turn = useCallback((by: 1 | -1) => turnTo(stepPage(pages, focus, by), by), [turnTo, pages, focus]);
  // A tap on the face itself: it opens and closes a plan in place, with no slide.
  const onFocus = useCallback((id: string | null) => turnTo(id, 0), [turnTo]);

  const showControls = useCallback(() => {
    setControls(true);
    setUses((n) => n + 1);
  }, []);
  const openPicker = useCallback(() => {
    if (!hasPayload) return;
    writeLocal(LEARNED_KEY, "1");
    setControls(false);
    setPicking(true);
  }, [hasPayload]);

  // It also counts as the user gesture some browsers want before granting a wake lock.
  const { request } = wake;
  const onTap = () => {
    request(true);
    if (night) setPeek(true);
    showControls();
  };

  const turnable = pages.length > 1 && !night && chrome.centre === null;
  const gestures = useStageGestures({
    onSwipe: (by) => {
      if (turnable) turn(by);
    },
    onHold: openPicker,
    onDrag: (dx) => {
      const el = slide.current;
      // The page follows the finger a little, to say that it can be turned.
      if (el && turnable && !reduced) el.style.transform = dx === null ? "" : `translateX(${dx * 0.35}px)`;
    },
  });

  useEffect(() => {
    if (picking) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "Tab") showControls();
      else if (event.key === "Escape") {
        setControls(false);
        if (focus !== null) turnTo(null, 0);
      } else if (turnable && event.key === "ArrowRight") turn(1);
      else if (turnable && event.key === "ArrowLeft") turn(-1);
      else return;
      if (event.key !== "Tab") event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picking, showControls, turnable, turn, turnTo, focus]);

  useEffect(() => {
    if (!controls || controlsHeld) return;
    const id = window.setTimeout(() => {
      setControls(false);
      setAskedAwake(false);
    }, CONTROLS_MS);
    return () => window.clearTimeout(id);
  }, [controls, controlsHeld, uses]);

  useEffect(() => {
    if (!peek) return;
    const id = window.setTimeout(() => setPeek(false), PEEK_MS);
    return () => window.clearTimeout(id);
  }, [peek, uses]);

  // Taking turns (?rotate=), or going back to all plans after a while on one.
  const every = (look.rotate ?? 0) * 1000;
  const paused = picking || controls || !turnable;
  useEffect(() => {
    if (paused || (every === 0 && focus === null)) return;
    const id = window.setTimeout(() => (every > 0 ? turn(1) : turnTo(null, 0)), every || RETURN_MS);
    return () => window.clearTimeout(id);
  }, [paused, every, focus, uses, turn, turnTo]);

  // ---- what it all says

  const drift = step === null ? { x: 0, y: 0 } : burnInOffset(step);
  const readFace = clockFace(hhmm(read?.clock), payload?.ck, true);
  const readTime = `${readFace.text}${readFace.suffix && ` ${readFace.suffix}`}`;
  const oldNote = offline && chrome.centre === null && read && now !== null ? `Not live. Read at ${readTime}, ${ageWords(now - read.at)} ago` : null;
  const note = askedAwake && wake.wanted && wake.state === "unsupported"
    ? "This browser only allows that over https or on localhost. Set the phone's own screen timeout to its longest instead."
    : askedAwake && wake.wanted && wake.state === "failed"
      ? "The phone refused. Battery saver often blocks it."
      : oldNote
        ? "The server is not answering. This phone keeps trying."
        : learned
          ? null
          : pages.length > 1
            ? "Swipe for one plan at a time. Press and hold to change the look."
            : "Press and hold to change the look.";

  return (
    <>
      <div
        // Sideways drags are ours, on every box a face draws: a clipped box counts as a scroller and would keep them.
        className="fixed inset-0 touch-pan-y touch-pinch-zoom overflow-hidden select-none **:touch-pan-y **:touch-pinch-zoom"
        style={{
          background: night ? "#000000" : backdrop(ground),
          color: spec.text,
          fontFamily: "var(--font-lcd)",
          WebkitTouchCallout: "none",
        }}
        {...gestures}
        onClick={onTap}
      >
        <div
          className="absolute"
          style={{
            inset: INSET,
            transform: `translate(${drift.x}px, ${drift.y}px)`,
            // Reduced motion: the drift still moves, without a transition. The first step lands without one too.
            transition: reduced || !driftSettled ? "none" : "transform 4s ease-in-out",
          }}
        >
          <div className="relative flex origin-top-left flex-col" style={{ width: `${100 / scale}%`, height: `${100 / scale}%`, transform: scale > 1 ? `scale(${scale})` : undefined }}>
          {!bare && (
            <PhoneHeader
              spec={ground}
              title={payload?.hdr || DEFAULT_TITLE}
              link={linkLabel(link, read?.clock, payload?.ck)}
              time={payload?.t}
              clock={payload?.ck}
              landscape={landscape}
              vw={view?.w ?? 0}
              hairline={hairline}
            />
          )}

          <main className="relative min-h-0 flex-1" aria-hidden={night || undefined}>
            {chrome.centre === "locked" ? (
              <CenterNote spec={ground} title="LOCKED" color={ground.warn}>
                This server only shows its numbers to someone signed in. Sign in on the{" "}
                <Link href="/" className="underline" style={{ color: ground.accent }}>
                  dashboard
                </Link>{" "}
                in this browser, then come back to /display.
              </CenterNote>
            ) : chrome.centre === "lost" ? (
              <CenterNote spec={ground} title="LINK LOST" color={ground.warn}>
                No answer from the server. If it runs on this phone, check that Termux is still running
                (sh usage-monitor/start.sh). The display keeps trying.
              </CenterNote>
            ) : chrome.centre === "lost-expired" ? (
              <CenterNote spec={ground} title="LINK LOST" color={ground.warn}>
                No answer from the server since {readTime}. The display keeps trying and comes back on its own.
              </CenterNote>
            ) : chrome.centre === "syncing" ? (
              <CenterNote spec={ground} title="SYNCING" color={toneColor(ground, "dim")}>
                Waiting for the first reading.
              </CenterNote>
            ) : chrome.centre === "no-feeds" ? (
              <CenterNote spec={ground} title="NO FEEDS" color={ground.warn}>
                Add a provider key in{" "}
                <Link href="/config" className="underline" style={{ color: ground.accent }}>
                  Settings
                </Link>
                , or turn on demo mode there to see the display with sample numbers.
              </CenterNote>
            ) : (
              <div ref={contentRef} className="relative h-full w-full overflow-hidden">
                {box.w > 0 && box.h > 0 && (
                  <div ref={slide} className="absolute inset-0">
                    <FaceStage
                      face={face}
                      focus={focus}
                      onFocus={onFocus}
                      viewport={view}
                      feeds={roster}
                      spec={spec}
                      width={box.w}
                      height={box.h}
                      offline={offline}
                      ambient={ambient}
                      motion={motion}
                      fontEpoch={fontEpoch}
                    />
                  </div>
                )}
              </div>
            )}
          </main>

          {!bare && (
            <PhoneFooter
              spec={ground}
              left={chrome.footerLeft}
              centre={oldNote ? `READ ${readTime}, ${ageWords((now ?? 0) - (read?.at ?? 0)).toUpperCase()} AGO` : wake.tapHelps ? "TAP TO KEEP AWAKE" : null}
              onCentre={oldNote ? undefined : () => request(true)}
              pages={turnable ? { count: pages.length, at: pages.indexOf(focus) } : null}
              right={chrome.footerRight}
            />
          )}
          {bare && oldNote && (
            <p
              className="absolute bottom-0 left-1/2 z-20 -translate-x-1/2 rounded-sm px-3 py-1.5 text-[0.8125rem] whitespace-nowrap"
              style={{ background: ground.panel, color: toneColor(ground, "dim"), border: `1px solid ${ground.line}`, fontFamily: "var(--font-body), sans-serif" }}
            >
              {oldNote}
            </p>
          )}
          <p className="sr-only" aria-live="polite">
            {focus === null ? "" : `${roster.find((f) => f.id === focus)?.n} on its own`}
          </p>
          </div>
        </div>

        {night && (
          <div className="absolute inset-0 z-40 bg-black">
            {/* Dim as it is, it still wanders, and further than the face does. */}
            <div className="absolute inset-0" style={{ transform: `translate(${drift.x * 3}px, ${drift.y * 2}px)` }}>
              <NightView feeds={roster} spec={spec} time={payload?.t} format={payload?.ck} offline={offline} readTime={readTime} width={viewport.w} height={viewport.h} />
            </div>
          </div>
        )}

        <Aura color={chrome.auraLevel ? levelColor(spec, chrome.auraLevel) : spec.glow} plan={chrome.aura} />

        {controls && !picking && (
          <DisplayThemeProvider theme={spec}>
            <ControlBar
              awake={wake.wanted && (wake.state === "on" || wake.state === "pending")}
              onAwake={(on) => {
                setAskedAwake(on);
                wake.setWanted(on);
              }}
              chime={chime.enabled}
              onChime={chime.setEnabled}
              onLook={openPicker}
              onUse={showControls}
              onHold={setControlsHeld}
              note={note}
            />
          </DisplayThemeProvider>
        )}
      </div>

      {picking && payload && (
        <LookPicker
          payload={payload}
          look={look}
          stage={box.w > 0 ? box : { w: viewport.w, h: viewport.h }}
          fontEpoch={fontEpoch}
          onSave={save}
          onServerChanged={pollNow}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}
