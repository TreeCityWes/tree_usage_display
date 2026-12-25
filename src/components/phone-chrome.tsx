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
import { contrastRatio } from "@/lib/contrast";
import { displayTextWidth, lcdTextWidth } from "@/lib/measure";
import {
  CHROME_PX,
  clockPx,
  FOOTER_H,
  fitTitle,
  fitTracking,
  HEADER_GAP,
  HEADER_H,
  headerClock,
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
import type { ClockFormat } from "@/lib/clock";
import type { ThemeSpec } from "@/lib/theme";
import { textWidth } from "@/lib/tile-layout";
import { inkOn, mixHex } from "@/lib/ui-theme";

/** Title tracking (em), the display face at 600 like the tile names. */
const TITLE_TRACKING = 0.12;

/** Chrome colour for a tone. `dim` is lifted to 4.5:1 on the panel where a theme's dim falls short (as the tiles do). */
export function toneColor(spec: ThemeSpec, tone: Tone): string {
  if (tone === "crit") return spec.crit;
  if (tone === "warn") return spec.warn;
  if (tone === "ok") return spec.glow;
  return dimText(spec);
}

/**
 * The palette for what is drawn straight on the page: header, footer, notes and
 * the page's own ground. An ink-on-panel palette (dark case, ivory cards) keeps
 * its `text` for the cards, so out here the card colour is the ink.
 */
export function chromeSpec(spec: ThemeSpec): ThemeSpec {
  if (contrastRatio(spec.text, spec.bg) >= 3 || contrastRatio(spec.panel, spec.bg) < 3) return spec;
  const ink = spec.panel;
  return {
    ...spec,
    panel: spec.bg,
    text: ink,
    dim: mixHex(ink, spec.bg, 0.3),
    line: mixHex(spec.bg, ink, 0.25),
    warn: inkOn(spec.warn, [spec.bg], ink),
    crit: inkOn(spec.crit, [spec.bg], ink),
  };
}

/** The page behind a face: lit a little from above. */
export function backdrop(chrome: ThemeSpec): string {
  return `radial-gradient(120% 90% at 50% 0%, ${chrome.panel} 0%, ${chrome.bg} 60%)`;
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
  /** How to print it (the payload's `ck`). */
  clock?: ClockFormat;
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

export function PhoneHeader({ spec, title, link, time, clock, landscape, vw, hairline, initialWidth = 0 }: HeaderProps) {
  const [ref, measured] = useWidth<HTMLElement>();
  useFontsLoaded(); // re-render (and so re-fit) once the faces are in
  const width = measured || initialWidth;
  const { w: clockW, short } = headerClock(landscape, clock);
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
        style={{ width: clockW, fontSize: clockPx(!short, 22, lcd) }}
      >
        <ServerClock time={time} color={spec.text} short={short} format={clock} />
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
  /** Dots for the pages, while there is nothing to say in the centre. */
  pages?: { count: number; at: number } | null;
  right: { text: string; tone: Tone };
};

export function PhoneFooter({ spec, left, centre, onCentre, pages, right }: FooterProps) {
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
          className="relative -my-2 justify-self-center rounded-sm px-2 py-2 leading-none whitespace-nowrap before:absolute before:-inset-x-3 before:-top-1 before:-bottom-3 focus-visible:outline focus-visible:outline-1"
          style={{ color: dim, fontSize: CHROME_PX, letterSpacing: "0.1em", outlineColor: spec.accent }}
        >
          {centre}
        </button>
      ) : centre || !pages ? (
        <Small color={dim} tracking={0.1} className="justify-self-center">
          {centre ?? ""}
        </Small>
      ) : (
        <span aria-hidden="true" className="flex items-center gap-1.5 justify-self-center">
          {Array.from({ length: pages.count }, (_, i) => (
            // The first page is all plans, so it is a bar; the page shown is longer, not only brighter.
            <span key={i} className="h-1 rounded-full" style={{ width: i === pages.at ? 14 : i === 0 ? 8 : 4, background: i === pages.at ? spec.text : dim, opacity: i === pages.at ? 1 : 0.6 }} />
          ))}
        </span>
      )}
      <Small color={toneColor(spec, right.tone)} tracking={0.1} className="justify-self-end">
        {right.text}
      </Small>
    </footer>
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
