/**
 * Pieces the Meridian and Tessera faces share: the tapped-feed selection, the
 * tween timing, the drawn numerals and the small-text inks.
 */

"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MotionOptions } from "@/components/use-motion";
import { readableOn } from "@/lib/contrast";
import { GLYPHS, numAdv, numW, r2, r3 } from "@/lib/faces/meridian-layout";
import type { ThemeSpec } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";

export const SANS = '"Helvetica Neue", Helvetica, Arial, "Segoe UI", Roboto, sans-serif';

/** The single view goes back to the grid on its own after this long. */
export const SINGLE_VIEW_MS = 60_000;

/**
 * Which feed is open in the single view, kept by feed id. It closes after
 * SINGLE_VIEW_MS, and a feed that leaves the roster clears the selection.
 */
export function useFeedSelection(feeds: readonly DeviceFeed[]) {
  const [id, setId] = useState<string | null>(null);
  const selected = id === null ? null : (feeds.find((f) => f.id === id) ?? null);
  // The feed left the roster: forget it, so it does not reopen if it comes back.
  if (id !== null && !selected) setId(null);
  useEffect(() => {
    if (id === null) return;
    const timer = window.setTimeout(() => setId(null), SINGLE_VIEW_MS);
    return () => window.clearTimeout(timer);
  }, [id]);
  const open = useCallback((feedId: string) => setId(feedId), []);
  const close = useCallback(() => setId(null), []);
  return { selected, open, close };
}

const DELAY_VAR = "--face-tween-delay";
const EASE = "cubic-bezier(0.2, 0.7, 0.2, 1)";
export const TWEEN_MS = 700;

/** A CSS `transition` for `props`, delayed to the demo's shared start; `none` when values snap. */
export function tweenOf(snap: boolean, ...props: string[]): string {
  if (snap) return "none";
  return props.map((p) => `${p} ${TWEEN_MS}ms ${EASE} var(${DELAY_VAR}, 0ms)`).join(", ");
}

/**
 * Sets the tween delay on the face's root before paint, on every commit: gauges
 * wait for `motion.startAt` (the demo's shared boundary) and start at once otherwise.
 */
export function useTweenDelay<T extends HTMLElement>(motion: MotionOptions) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ms = motion.snap || motion.startAt === null ? 0 : Math.max(0, Math.round(motion.startAt - Date.now()));
    el.style.setProperty(DELAY_VAR, `${ms}ms`);
  });
  return ref;
}

/** Small `dim` text for a face that writes on the page ground: readable on both `panel` and `bg` (the page fades between them). */
export function groundInk(spec: ThemeSpec, color: string = spec.dim): string {
  return readableOn(readableOn(color, spec.panel, spec.text), spec.bg, spec.text);
}

/** Small text in `color` on a `panel` plate, lifted toward `text` until it reads. */
export function plateInk(spec: ThemeSpec, color: string): string {
  return readableOn(color, spec.panel, spec.text);
}

/** Styles that strip a `button` down to a positioned box. */
export const BARE_BUTTON = {
  position: "absolute",
  display: "block",
  margin: 0,
  padding: 0,
  border: 0,
  background: "transparent",
  color: "inherit",
  font: "inherit",
  textAlign: "left",
  cursor: "pointer",
  overflow: "hidden",
  WebkitTapHighlightColor: "transparent",
} as const;

type NumeralsProps = {
  s: string;
  x: number;
  /** Top of the numerals. */
  y: number;
  h: number;
  lw: number;
  color: string;
  align?: "l" | "c" | "r";
  cap?: "round" | "butt";
};

/** A string of drawn numerals (GLYPHS), `h` tall, stroked `lw` wide. */
export function Numerals({ s, x, y, h, lw, color, align = "l", cap = "round" }: NumeralsProps) {
  const u = h / 10;
  if (!(u > 0)) return null;
  const adv = numAdv(h, lw) / u;
  const width = numW(s, h, lw);
  const x0 = align === "c" ? x - width / 2 : align === "r" ? x - width : x;
  return (
    <g
      transform={`translate(${r2(x0)} ${r2(y)}) scale(${r3(u)})`}
      fill="none"
      stroke={color}
      strokeWidth={r3(lw / u)}
      strokeLinecap={cap}
      strokeLinejoin="round"
    >
      {[...s].map((ch, i) => (GLYPHS[ch] ? <path key={i} d={GLYPHS[ch]} transform={i ? `translate(${r3(i * adv)} 0)` : undefined} /> : null))}
    </g>
  );
}

/**
 * `memo` comparison for a face's cells: every prop by identity, the feed by
 * content, since each poll parses fresh feed objects even when nothing moved.
 */
export function sameCellProps<P extends { feed: DeviceFeed }>(a: P, b: P): boolean {
  for (const key of Object.keys(a) as (keyof P)[]) {
    if (key === "feed") continue;
    if (a[key] !== b[key]) return false;
  }
  return a.feed === b.feed || JSON.stringify(a.feed) === JSON.stringify(b.feed);
}
