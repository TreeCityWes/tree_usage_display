"use client";

/**
 * The phone `/display` chrome (spec §2): a 36 px header, a 22 px footer, the
 * poll hairline, the quiet layer and the aura. What each shows comes from
 * `@/lib/phone-chrome`; this file only draws it.
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { dimText } from "@/components/phone-tile";
import { ServerClock } from "@/components/server-clock";
import { heldOpacity, useLight } from "@/components/use-light";
import { displayTextWidth, lcdTextWidth } from "@/lib/measure";
import {
  CHROME_PX,
  CLOCK_W,
  clockPx,
  FOOTER_H,
  fitTitle,
  fitTracking,
  HEADER_GAP,
  HEADER_H,
  LINK_W,
  TITLE_ALPHA,
  TITLE_MAX_CHARS,
  TITLE_MAX_PX,
  TITLE_MIN_PX,
  TITLE_VW,
  type HairlineKind,
  type LightPlan,
  type Measure,
  type Tone,
} from "@/lib/phone-chrome";
import type { ThemeSpec } from "@/lib/theme";
import { textWidth } from "@/lib/tile-layout";

/** Title tracking (em), the display face at 600 like the tile names. */
const TITLE_TRACKING = 0.12;

/** Chrome colour for a tone. `dim` is lifted to 4.5:1 on the panel where a theme's dim falls short (as the tiles do). */
export function toneColor(spec: ThemeSpec, tone: Tone): string {
  if (tone === "crit") return spec.crit;
  if (tone === "warn") return spec.warn;
  if (tone === "ok") return spec.glow;
  return dimText(spec);
}

/** An element's live width (the header is measured so the title can be sized to the room it really has). */
function useWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [el, setEl] = useState<T | null>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    // The layout width: a scaled-down preview must fit its title as the full-size screen does.
    const update = () => setW(el.offsetWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [setEl, w];
}

/** Bumps once the page's web fonts have loaded, so text fitted against a fallback face is fitted again. */
export function useFontsLoaded(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    if (!fonts) return;
    let live = true;
    const bump = () => {
      if (live) setN((k) => k + 1);
    };
    void fonts.ready.then(bump);
    fonts.addEventListener?.("loadingdone", bump);
    return () => {
      live = false;
      fonts.removeEventListener?.("loadingdone", bump);
    };
  }, []);
  return n;
}

function Small({ children, color, tracking, className }: { children: React.ReactNode; color: string; tracking: number; className?: string }) {
  return (
    <span className={`whitespace-nowrap ${className ?? ""}`} style={{ color, fontSize: CHROME_PX, letterSpacing: `${tracking}em` }}>
      {children}
    </span>
  );
}

export type HeaderProps = {
  spec: ThemeSpec;
  title: string;
  link: { text: string; tone: Tone };
  time?: string;
  landscape: boolean;
  /** The viewport width, for the title's `5.2vw` (0 before the client knows it). */
  vw: number;
  /** The poll hairline under the header. */
  hairline: Hairline;
  /** Width to size the title for before the header is measured (a static render has no layout). */
  initialWidth?: number;
};

/**
 * `drain`: empties over one poll interval, from the last good poll at `since` (epoch ms);
 * `full`: reduced motion or quiet; `empty`: no fresh poll can arrive (or none has yet).
 */
export type Hairline = { kind: "drain"; ms: number; since: number } | { kind: Exclude<HairlineKind, "drain"> };

export function PhoneHeader({ spec, title, link, time, landscape, vw, hairline, initialWidth = 0 }: HeaderProps) {
  const [ref, measured] = useWidth<HTMLElement>();
  useFontsLoaded(); // re-render (and so re-fit) once the faces are in
  const width = measured || initialWidth;
  const clockW = landscape ? CLOCK_W.landscape : CLOCK_W.portrait;
  const room = Math.max(0, width - LINK_W - clockW - 2 * HEADER_GAP);
  const fit = fitTitle(title, room, vw, (text, px) => displayTextWidth(text, px, TITLE_TRACKING));
  // Until the header is measured (the server render and the hydrating one) the link and clock are fitted
  // against the estimate alone, as on the server: a canvas measurement in the hydrating render could give a
  // different font size from the server's HTML, which React does not patch.
  const lcd: Measure = measured > 0 ? lcdTextWidth : textWidth;
  const linkTracking = fitTracking(link.text, LINK_W, CHROME_PX, lcd);
  const titleStyle = { color: `${spec.text}${TITLE_ALPHA}`, letterSpacing: `${TITLE_TRACKING}em` };
  return (
    <header
      ref={ref}
      className="relative flex shrink-0 items-center"
      style={{ height: HEADER_H, gap: HEADER_GAP, borderBottom: `1px solid ${spec.line}` }}
    >
      {width > 0 ? (
        <h1
          className="min-w-0 flex-1 overflow-hidden whitespace-nowrap font-[family-name:var(--font-display)] font-semibold leading-none"
          style={{ ...titleStyle, fontSize: fit.px }}
          aria-label={title}
        >
          {fit.text}
        </h1>
      ) : (
        // Before the header is measured (the server render and the first client frame): the CSS clamp and a CSS ellipsis.
        <h1
          className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap font-[family-name:var(--font-display)] font-semibold leading-none"
          style={{ ...titleStyle, fontSize: `clamp(${TITLE_MIN_PX}px, ${TITLE_VW * 100}vw, ${TITLE_MAX_PX}px)` }}
          aria-label={title}
        >
          {title.trim().toUpperCase().slice(0, TITLE_MAX_CHARS)}
        </h1>
      )}
      <div className="shrink-0 overflow-hidden text-right" style={{ width: LINK_W }} role="status" aria-live="polite">
        <Small color={toneColor(spec, link.tone)} tracking={linkTracking}>
          {link.text}
        </Small>
      </div>
      <div
        className="shrink-0 overflow-hidden text-right leading-none"
        style={{ width: clockW, fontSize: clockPx(landscape, 22, lcd) }}
      >
        <ServerClock time={time} color={spec.text} short={!landscape} />
      </div>
      <HairlineBar spec={spec} hairline={hairline} />
    </header>
  );
}

/**
 * A 2 px `accent` line along the header's bottom edge that drains over the poll
 * interval. It is seeked to the time since the last good poll, so leaving quiet
 * hours or reduced motion mid-interval resumes at the right width.
 */
function HairlineBar({ spec, hairline }: { spec: ThemeSpec; hairline: Hairline }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const ms = hairline.kind === "drain" ? hairline.ms : 0;
  const since = hairline.kind === "drain" ? hairline.since : 0;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || hairline.kind !== "drain" || typeof el.animate !== "function") return;
    const anim = el.animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], {
      duration: ms,
      easing: "linear",
      fill: "forwards",
    });
    anim.currentTime = Math.min(ms, Math.max(0, Date.now() - since));
    return () => anim.cancel();
  }, [hairline.kind, ms, since]);
  if (hairline.kind === "empty") return null;
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 origin-left"
      style={{ bottom: -1, height: 2, background: spec.accent, willChange: "transform" }}
    />
  );
}

export type FooterProps = {
  spec: ThemeSpec;
  left: string;
  /** `TAP TO KEEP AWAKE`, only when the wake lock was refused. */
  centre: string | null;
  /** Makes the centre item a button (the wake-lock retry), so it is reachable without a pointer. */
  onCentre?: () => void;
  right: { text: string; tone: Tone };
};

export function PhoneFooter({ spec, left, centre, onCentre, right }: FooterProps) {
  const dim = toneColor(spec, "dim");
  return (
    <footer
      className="grid shrink-0 items-center"
      style={{ height: FOOTER_H, gridTemplateColumns: "1fr auto 1fr", gap: HEADER_GAP, borderTop: `1px solid ${spec.line}` }}
    >
      <Small color={dim} tracking={0.1} className="justify-self-start">
        {left}
      </Small>
      {centre && onCentre ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onCentre();
          }}
          className="justify-self-center whitespace-nowrap rounded-sm px-1 leading-none focus-visible:outline focus-visible:outline-1"
          style={{ color: dim, fontSize: CHROME_PX, letterSpacing: "0.1em", outlineColor: spec.accent }}
        >
          {centre}
        </button>
      ) : (
        <Small color={dim} tracking={0.1} className="justify-self-center">
          {centre ?? ""}
        </Small>
      )}
      <Small color={toneColor(spec, right.tone)} tracking={0.1} className="justify-self-end">
        {right.text}
      </Small>
    </footer>
  );
}

/**
 * Quiet hours: a 75% black layer inside the drift, with `QUIET` in `dim` on a
 * small plate. It reaches past the drift box so the inset margin darkens too
 * (the page clips it), and the plate keeps the word clear of the text beneath.
 * The reach covers the margin (a safe-area inset + 8 px) plus the 8 px drift,
 * for insets up to 112 px: a landscape notch is 50–60 px.
 */
export const QUIET_REACH = 128;
export function QuietLayer({ spec }: { spec: ThemeSpec }) {
  return (
    <div
      className="pointer-events-none absolute z-40 flex items-center justify-center"
      style={{ inset: -QUIET_REACH, background: "rgba(0,0,0,0.75)" }}
    >
      <span
        className="rounded-sm px-3 py-1 font-[family-name:var(--font-display)] text-sm tracking-[0.4em]"
        style={{ color: toneColor(spec, "dim"), background: spec.bg }}
      >
        QUIET
      </span>
    </div>
  );
}

/**
 * The aura (§4): a fixed inset glow in the worst level colour, outside the drift,
 * on the shared wall-clock phase. Its opacity comes from `auraPlan`.
 */
export function Aura({ color, plan }: { color: string; plan: LightPlan }) {
  const ref = useLight<HTMLDivElement>(plan);
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-30"
      style={{
        opacity: plan.kind === "loop" ? 0 : heldOpacity(plan),
        willChange: "opacity",
        boxShadow: `inset 0 0 64px 6px ${color}`,
      }}
    />
  );
}
