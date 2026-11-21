/**
 * One feed tile on the phone `/display` (spec §2), drawn entirely from the
 * geometry `tileLayout()` returns. The SVG's viewBox is the tile's box in
 * content coordinates, so every number from the layout is used as is.
 */

"use client";

import { memo } from "react";
import { Bar, Dial, Digits, type GlyphInk } from "@/components/glyphs";
import { heldOpacity, useLight } from "@/components/use-light";
import { readableOn } from "@/lib/contrast";
import { resetDuration } from "@/lib/display";
import { displayTextWidth } from "@/lib/measure";
import { haloPlan, haloRings, type Ambient } from "@/lib/phone-chrome";
import { TICK_DIAL_OUT } from "@/lib/segments";
import type { ThemeSpec } from "@/lib/theme";
import {
  dialWindow,
  digitHeight,
  feedState,
  fitText,
  rowLabelText,
  rowWindows,
  statusItem,
  textWidth,
  tileDescription,
  windowWord,
  type FeedState,
  type TileGeom,
} from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

const DEFAULT_WA = 70;
const DEFAULT_CA = 90;
/** Names are set in the display face with 0.12 em tracking. */
const NAME_TRACKING = 0.12;
/** Ghost segments: the level colour at 12% (0x1f / 0xff). */
const GHOST_ALPHA = "1f";

export function levelColor(spec: ThemeSpec, lv: AlertLevel): string {
  if (lv === "crit") return spec.crit;
  if (lv === "warn") return spec.warn;
  return spec.glow;
}

/**
 * Glyph colours for a window, given the feed's state (spec §1 colour discipline and edge glyphs).
 * `offline` (link lost with a cached payload) mutes every mark the same way a stale feed does.
 */
export function glyphInk(spec: ThemeSpec, lv: AlertLevel, state: FeedState, offline = false): GlyphInk {
  const muted = offline || state !== null; // stale, tracked, waiting and link lost all draw in dim
  const level = muted ? spec.dim : levelColor(spec, lv);
  return {
    level,
    needle: muted ? spec.dim : spec.text,
    unlit: spec.line,
    suffix: spec.dim,
    warnTick: muted ? spec.dim : spec.warn,
    critTick: muted ? spec.dim : spec.crit,
    // Waiting draws a plain `--`: ghost eights behind it would read as a number.
    ghost: state !== "waiting" && /^#[0-9a-f]{6}$/i.test(level) ? `${level}${GHOST_ALPHA}` : null,
  };
}

/** Small `dim` text, lifted toward `text` where the theme's dim falls under 4.5:1 on the tile panel. */
export function dimText(spec: ThemeSpec): string {
  return readableOn(spec.dim, spec.panel, spec.text);
}

/** The name, ellipsized to the width the browser will draw it at (canvas-measured in the display face). */
function fitName(text: string, maxW: number, px: number): string {
  if (displayTextWidth(text, px, NAME_TRACKING) <= maxW) return text;
  for (let n = text.length - 1; n > 0; n -= 1) {
    const cut = `${text.slice(0, n).trimEnd()}…`;
    if (displayTextWidth(cut, px, NAME_TRACKING) <= maxW) return cut;
  }
  return "";
}

/**
 * The crit halo (§4): a radial `crit` glow around the dial, at most 0.35, on the
 * crit beat. It is drawn in the tile so it stays centred on its dial while the
 * layer drifts, and as an HTML disc behind the SVG (not inside it) so its
 * opacity animates on the compositor without repainting the dial. The digit
 * field stays clear; the glow peaks at the ring's outer edge and fades out past
 * the ticks. Quiet hours, link lost and stale data turn it off (`haloPlan`).
 */
function Halo({ geom, color, feed, ambient }: { geom: TileGeom; color: string; feed: DeviceFeed; ambient: Ambient }) {
  const plan = haloPlan(feed, ambient);
  const ref = useLight<HTMLDivElement>(plan);
  if (plan.kind === "off") return null;
  const { tile, dial } = geom;
  const ring = haloRings(dial.r, dial.ir, TICK_DIAL_OUT);
  const size = 2 * ring.outer;
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none absolute rounded-full"
      style={{
        opacity: plan.kind === "loop" ? 0 : heldOpacity(plan),
        willChange: "opacity",
        left: dial.cx - tile.x - ring.outer,
        top: dial.cy - tile.y - ring.outer,
        width: size,
        height: size,
        background: `radial-gradient(circle closest-side, transparent ${ring.clear}px, ${color} ${ring.peak}px, transparent ${ring.outer}px)`,
      }}
    />
  );
}

/** The line under a row's bar: the state word, the reset, or the balance left. */
export function rowResetText(w: DeviceWindow, state: FeedState, maxW: number, px: number): string {
  if (state) return fitText(state.toUpperCase(), maxW, px);
  if (w.k === "BAL") return w.d ? fitText(`${w.d} LEFT`, maxW, px) : "";
  if (!Number.isFinite(w.r)) return "";
  const full = `RESET ${resetDuration(w.r)}`;
  return textWidth(full, px) <= maxW ? full : fitText(resetDuration(w.r), maxW, px);
}

/** Corner brackets: chrome, so `line` (they flash with the marks on a threshold crossing, Day 4). */
function Brackets({ geom, color }: { geom: TileGeom; color: string }) {
  const { x, y, w, h } = geom.tile;
  const a = Math.min(12, w / 6, h / 6);
  const o = 0.5;
  const d = [
    `M${x + o} ${y + a}V${y + o}H${x + a}`,
    `M${x + w - a} ${y + o}H${x + w - o}V${y + a}`,
    `M${x + o} ${y + h - a}V${y + h - o}H${x + a}`,
    `M${x + w - a} ${y + h - o}H${x + w - o}V${y + h - a}`,
  ].join("");
  return <path d={d} fill="none" stroke={color} strokeWidth={1} />;
}

type PhoneTileProps = {
  geom: TileGeom;
  feed: DeviceFeed;
  spec: ThemeSpec;
  /** Link lost with a cached payload: every mark muted. */
  offline?: boolean;
  /** Whether ambient light (the crit halo) runs, holds its midpoint, or is off. */
  ambient?: Ambient;
};

function PhoneTileImpl({ geom, feed, spec, offline = false, ambient = "off" }: PhoneTileProps) {
  const { tile, dial, digits, word, status, name } = geom;
  const state = feedState(feed);
  const waiting = state === "waiting";
  const dw = dialWindow(feed);
  const wa = feed.wa ?? DEFAULT_WA;
  const ca = feed.ca ?? DEFAULT_CA;
  const value = waiting || !dw ? null : dw.p;
  const dialInk = glyphInk(spec, dw?.lv ?? feed.lv, state, offline);
  const muted = offline || state !== null;
  const status1 = statusItem(feed);
  const rows = rowWindows(feed, geom.rows.length);
  const lcd = { fontFamily: "var(--font-lcd)" } as const;
  const quiet = dimText(spec);
  const wordText = dw && !waiting ? windowWord(dw.k, word.w, geom.wordSize) : "";

  return (
    // A group, not a region: eight tiles would otherwise be eight landmarks.
    <div
      role="group"
      aria-label={offline ? `${tileDescription(feed)}. Cached reading, link lost` : tileDescription(feed)}
      className="absolute rounded-sm"
      style={{
        left: tile.x,
        top: tile.y,
        width: tile.w,
        height: tile.h,
        background: `linear-gradient(160deg, ${spec.panel}e6 0%, ${spec.bg} 70%)`,
      }}
    >
      <Halo geom={geom} color={spec.crit} feed={feed} ambient={offline ? "off" : ambient} />
      <svg
        viewBox={`${tile.x} ${tile.y} ${tile.w} ${tile.h}`}
        width={tile.w}
        height={tile.h}
        className="absolute inset-0 block overflow-visible"
        aria-hidden="true"
      >
        <Brackets geom={geom} color={spec.line} />
        <text
          x={name.x + 6}
          y={name.y + name.h / 2}
          dominantBaseline="central"
          fill={spec.text}
          fontSize={geom.nameSize}
          letterSpacing={`${NAME_TRACKING}em`}
          style={{ fontFamily: "var(--font-display)", fontWeight: 600 }}
        >
          {fitName(feed.n, name.w - 12, geom.nameSize)}
        </text>

        <Dial cx={dial.cx} cy={dial.cy} r={dial.r} ir={dial.ir} pct={value ?? 0} wa={wa} ca={ca} ink={dialInk} waiting={waiting} />
        <Digits cx={dial.cx} cy={digits.cy} h={digitHeight(geom, value)} value={value} ink={dialInk} />
        {wordText && (
          <text
            x={word.x + word.w / 2}
            y={word.y + word.h / 2}
            textAnchor="middle"
            dominantBaseline="central"
            fill={muted ? quiet : spec.accent}
            fontSize={geom.wordSize}
            letterSpacing="0.1em"
            style={lcd}
          >
            {wordText}
          </text>
        )}
        {status1 && (
          <text
            x={status.x + status.w / 2}
            y={status.y + status.h / 2}
            textAnchor="middle"
            dominantBaseline="central"
            fill={status1.tone === "warn" && !offline ? spec.warn : quiet}
            fontSize={geom.statusSize}
            letterSpacing="0.1em"
            style={lcd}
          >
            {fitText(status1.text, status.w, geom.statusSize)}
          </text>
        )}

        {geom.rows.map((row, i) => {
          const w = rows[i];
          if (!w) return null;
          const ink = glyphInk(spec, w.lv, state, offline);
          const label = rowLabelText(w, row.label.w, geom.rowLabelSize, geom.shortCodes);
          return (
            <g key={`${w.k}-${i}`}>
              <text
                x={row.label.x}
                y={row.label.y + row.label.h / 2}
                dominantBaseline="central"
                fill={muted ? quiet : spec.accent}
                fontSize={geom.rowLabelSize}
                letterSpacing="0.1em"
                style={lcd}
              >
                {label.code}
              </text>
              <text
                x={row.label.x + row.label.w}
                y={row.label.y + row.label.h / 2}
                textAnchor="end"
                dominantBaseline="central"
                fill={muted ? quiet : ink.level}
                fontSize={geom.rowLabelSize}
                style={{ ...lcd, fontVariantNumeric: "tabular-nums" }}
              >
                {label.value}
              </text>
              <Bar x={row.bar.x} y={row.bar.y} w={row.bar.w} h={row.bar.h} pct={w.p} wa={wa} ca={ca} ink={ink} waiting={false} />
              {row.reset && (
                <text
                  x={row.reset.x}
                  y={row.reset.y + row.reset.h / 2}
                  dominantBaseline="central"
                  fill={quiet}
                  fontSize={geom.rowResetSize}
                  letterSpacing="0.1em"
                  style={lcd}
                >
                  {rowResetText(w, state, row.reset.w, geom.rowResetSize)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Tiles re-render only when their geometry, feed or theme object changes. */
export const PhoneTile = memo(PhoneTileImpl);
