/**
 * One feed tile on the phone `/display` (spec §2), drawn entirely from the
 * geometry `tileLayout()` returns. The SVG's viewBox is the tile's box in
 * content coordinates, so every number from the layout is used as is.
 */

import { memo } from "react";
import { Bar, Dial, Digits, type GlyphInk } from "@/components/glyphs";
import { readableOn } from "@/lib/contrast";
import { resetDuration } from "@/lib/display";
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

/** Glyph colours for a window, given the feed's state (spec §1 colour discipline and edge glyphs). */
export function glyphInk(spec: ThemeSpec, lv: AlertLevel, state: FeedState): GlyphInk {
  const muted = state !== null; // stale, tracked and waiting all draw in dim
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

/**
 * Width of the name as the browser will draw it: the larger of the estimate
 * and a canvas measurement in the loaded display face, so a name of wide
 * capitals still ellipsizes instead of running off the tile.
 */
let measureCtx: CanvasRenderingContext2D | null | undefined;
let displayFace = "";
function nameWidth(text: string, px: number): number {
  const estimate = textWidth(text, px, NAME_TRACKING);
  if (typeof document === "undefined") return estimate;
  if (measureCtx === undefined) measureCtx = document.createElement("canvas").getContext("2d");
  // Read the face until it is set: a first call before the font variable lands must not pin the estimate.
  if (!displayFace) displayFace = getComputedStyle(document.documentElement).getPropertyValue("--font-display").trim();
  if (!measureCtx || !displayFace) return estimate;
  measureCtx.font = `600 ${px}px ${displayFace}`;
  const measured = measureCtx.measureText(text).width + text.length * NAME_TRACKING * px;
  return Math.max(estimate, measured);
}

function fitName(text: string, maxW: number, px: number): string {
  if (nameWidth(text, px) <= maxW) return text;
  for (let n = text.length - 1; n > 0; n -= 1) {
    const cut = `${text.slice(0, n).trimEnd()}…`;
    if (nameWidth(cut, px) <= maxW) return cut;
  }
  return "";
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

function PhoneTileImpl({ geom, feed, spec }: { geom: TileGeom; feed: DeviceFeed; spec: ThemeSpec }) {
  const { tile, dial, digits, word, status, name } = geom;
  const state = feedState(feed);
  const waiting = state === "waiting";
  const dw = dialWindow(feed);
  const wa = feed.wa ?? DEFAULT_WA;
  const ca = feed.ca ?? DEFAULT_CA;
  const value = waiting || !dw ? null : dw.p;
  const dialInk = glyphInk(spec, dw?.lv ?? feed.lv, state);
  const status1 = statusItem(feed);
  const rows = rowWindows(feed, geom.rows.length);
  const lcd = { fontFamily: "var(--font-lcd)" } as const;
  const quiet = dimText(spec);
  const wordText = dw && !waiting ? windowWord(dw.k, word.w, geom.wordSize) : "";

  return (
    // A group, not a region: eight tiles would otherwise be eight landmarks.
    <div
      role="group"
      aria-label={tileDescription(feed)}
      className="absolute rounded-sm"
      style={{
        left: tile.x,
        top: tile.y,
        width: tile.w,
        height: tile.h,
        background: `linear-gradient(160deg, ${spec.panel}e6 0%, ${spec.bg} 70%)`,
      }}
    >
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
            fill={state ? quiet : spec.accent}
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
            fill={status1.tone === "warn" ? spec.warn : quiet}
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
          const ink = glyphInk(spec, w.lv, state);
          const label = rowLabelText(w, row.label.w, geom.rowLabelSize, geom.shortCodes);
          return (
            <g key={`${w.k}-${i}`}>
              <text
                x={row.label.x}
                y={row.label.y + row.label.h / 2}
                dominantBaseline="central"
                fill={state ? quiet : spec.accent}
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
                fill={state ? quiet : ink.level}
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
