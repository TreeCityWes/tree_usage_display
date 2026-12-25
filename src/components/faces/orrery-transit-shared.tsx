/** Pieces the Orrery and Transit faces share: the percent on its level plate, small print, and a roster that keeps its identity between polls. */

"use client";

import { useMemo } from "react";
import { groundInk, Numerals } from "@/components/faces/meridian-tessera-shared";
import { levelColor } from "@/components/phone-tile";
import { numText, r2 } from "@/lib/faces/meridian-layout";
import { inkOver, NOTE_JOIN, plateGeom, plateHeight, plateLw, type Note } from "@/lib/faces/reading";
import type { Ambient } from "@/lib/phone-chrome";
import type { ThemeSpec } from "@/lib/theme";
import { feedState, IDLE_WORD, isIdle, tileDescription } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

/** The roster as one object that only changes when a reading does: every poll parses fresh feeds, and most say the same. */
export function useStableFeeds(feeds: readonly DeviceFeed[]): readonly DeviceFeed[] {
  const key = JSON.stringify(feeds);
  return useMemo(() => JSON.parse(key) as DeviceFeed[], [key]);
}

/** Drawn without level or role colour: the reading is not live, or is not this server's to judge. */
export const isMuted = (feed: DeviceFeed, offline: boolean) => offline || feedState(feed) !== null;

export function windowInk(spec: ThemeSpec, w: DeviceWindow, muted: boolean): string {
  return muted ? spec.dim : levelColor(spec, w.lv);
}

export function spokenFeed(feed: DeviceFeed, pace: string, offline: boolean): string {
  return [tileDescription(feed), pace, offline ? "Cached reading, link lost" : ""].filter(Boolean).join(". ");
}

type PlateProps = {
  /** The window to print, or null before a first reading. */
  win: DeviceWindow | null;
  spec: ThemeSpec;
  muted: boolean;
  /** The plate's right edge (`r`), left edge (`l`) or middle (`c`). */
  x: number;
  align: "l" | "c" | "r";
  /** The digits' middle. */
  cy: number;
  digits: number;
  maxW: number;
  fontFamily: string;
};

/** The percent: bare below warn, on an outlined plate at warn, on a solid one at crit. */
export function PercentPlate({ win, spec, muted, x, align, cy, digits, maxW, fontFamily }: PlateProps) {
  const quiet = groundInk(spec);
  if (win && isIdle(win)) {
    const size = Math.max(13, Math.min(digits * 0.7, 30));
    // In line with the digits of the plates above and below it.
    const inset = plateGeom("0", digits, true).padX * (align === "r" ? -1 : align === "l" ? 1 : 0);
    return (
      <text x={r2(x + inset)} y={r2(cy + size * 0.32)} textAnchor={align === "r" ? "end" : align === "c" ? "middle" : "start"} fill={quiet} fontSize={r2(size)} fontFamily={fontFamily}>
        {IDLE_WORD}
      </text>
    );
  }
  const s = win ? numText(win.p) : "--";
  const sign = win !== null && !s.endsWith("+");
  const h = plateHeight(s, digits, maxW, sign);
  const g = plateGeom(s, h, sign);
  const left = align === "r" ? x - g.w : align === "c" ? x - g.w / 2 : x;
  const level = win && !muted ? win.lv : "ok";
  const ink = !win || muted ? quiet : level === "crit" ? inkOver(spec, spec.crit) : spec.text;
  const box = { x: r2(left), y: r2(cy - h / 2 - g.padY), width: r2(g.w), height: r2(h + 2 * g.padY) };
  const lw = plateLw(h);
  return (
    <>
      {level === "crit" && <rect {...box} fill={spec.crit} />}
      {level === "warn" && <rect {...box} fill="none" stroke={spec.warn} strokeWidth={r2(Math.max(1.5, h * 0.05))} />}
      <Numerals s={s} x={left + g.padX} y={cy - h / 2} h={h} lw={lw} color={ink} />
      {sign && <Numerals s="%" x={left + g.padX + g.signX} y={cy + h / 2 - g.signH} h={g.signH} lw={lw * 0.62} color={ink} />}
    </>
  );
}

/** One line of small print; only the projection is inked in warn. */
export function NoteLine({ notes, x, y, size, spec, offline, fontFamily, anchor }: { notes: readonly Note[]; x: number; y: number; size: number; spec: ThemeSpec; offline: boolean; fontFamily: string; anchor?: "end" }) {
  const quiet = groundInk(spec);
  const warn = offline ? quiet : groundInk(spec, spec.warn);
  return (
    <text x={r2(x)} y={r2(y)} fontSize={r2(size)} fill={quiet} fontFamily={fontFamily} textAnchor={anchor} style={{ whiteSpace: "pre" }}>
      {notes.map((note, i) => (
        <tspan key={i} fill={note.tone === "warn" ? warn : quiet}>
          {i ? NOTE_JOIN : ""}
          {note.text}
        </tspan>
      ))}
    </text>
  );
}

/** The visible way back from one plan. The whole view is the button; this says so. */
export function BackHint({ x, y, spec, fontFamily }: { x: number; y: number; spec: ThemeSpec; fontFamily: string }) {
  const ink = groundInk(spec, spec.accent);
  return (
    <g>
      <path d={`M${r2(x + 5)} ${r2(y - 8.5)}l-4.5 4.5l4.5 4.5`} fill="none" stroke={ink} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
      <text x={r2(x + 11)} y={r2(y)} fill={ink} fontSize={13} fontFamily={fontFamily}>
        All plans
      </text>
    </g>
  );
}
export const BACK_HINT_W = 74;

export type FacePulse = { ambient: Ambient; snap: boolean };
/** Opacity animation for a crit mark: running, held still, or absent. */
export function pulseStyle(name: string, { ambient, snap }: FacePulse) {
  return ambient === "live" && !snap ? { animation: `${name} 1.8s ease-in-out infinite alternate` } : undefined;
}
