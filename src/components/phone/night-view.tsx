"use client";

import { ServerClock } from "@/components/server-clock";
import type { ClockFormat } from "@/lib/clock";
import { readableOn } from "@/lib/contrast";
import { byUrgency, etaSentence, headlineWindow, isMuted, severity, severityWords, wholePct, windowSentence } from "@/lib/faces/plain-words";
import type { ThemeSpec } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";
import { mixHex } from "@/lib/ui-theme";

const BLACK = "#000000";

/**
 * Just bright enough to read on black (4.5:1), whatever the palette: the dimmest
 * a bedside clock can honestly be.
 */
const ember = (color: string) => readableOn(mixHex(color, BLACK, 0.75), BLACK, mixHex(color, "#ffffff", 0.6));

/** Quiet hours: the time and the one plan that most needs watching, on black. */
export function NightView({ feeds, spec, time, format, offline, readTime, width, height }: {
  feeds: readonly DeviceFeed[];
  spec: ThemeSpec;
  time?: string;
  format?: ClockFormat;
  offline: boolean;
  /** When the last good reading was taken, as printed. */
  readTime: string;
  width: number;
  height: number;
}) {
  const feed = byUrgency(feeds)[0];
  const window = feed && headlineWindow(feed);
  const muted = !feed || isMuted(feed, offline);
  const level = window && !muted ? severity(window) : "ok";
  const ink = ember(spec.glow);
  const mark = level === "ok" ? ember(spec.text) : ember(level === "warn" ? spec.warn : spec.crit);
  const small = ember(spec.dim);
  const size = Math.round(Math.max(64, Math.min(width * 0.27, height * 0.42, 240)));
  const word = window && !muted ? severityWords(feed, window) : "";
  return (
    <div className="flex h-full flex-col items-center justify-center gap-[4vmin] px-10 text-center">
      <div className="font-[family-name:var(--font-display)] leading-none font-medium" style={{ fontSize: size, letterSpacing: "-0.01em" }}>
        <ServerClock time={time} color={ink} short format={format} />
      </div>
      {feed && (
        <div className="max-w-[34rem]">
          <p className="text-lg leading-snug" style={{ color: mark, fontFamily: "var(--font-body), sans-serif" }}>
            <span className="font-semibold">{feed.n}</span>
            {window && feed.w.length > 0 && <span className="tabular-nums"> {wholePct(window.p)}%</span>}
            {word && <span> · {word}</span>}
          </p>
          <p className="mt-1 text-[0.9375rem] leading-snug" style={{ color: small, fontFamily: "var(--font-body), sans-serif" }}>
            {offline ? `No link since ${readTime}` : windowSentence(feed, window).replace(/^./, (c) => c.toUpperCase())}
            {!muted && feed.eta && `. ${etaSentence(feed.eta)}`}
          </p>
        </div>
      )}
    </div>
  );
}
