/**
 * One feed tile on the phone `/display` (spec §2), drawn entirely from the
 * geometry `tileLayout()` returns. The SVG's viewBox is the tile's box in
 * content coordinates, so every number from the layout is used as is.
 */

"use client";

import { etaParts } from "@/lib/faces/plain-words";
import { memo } from "react";
import { Bar, Dial, Digits, ringPaths, type GlyphInk } from "@/components/glyphs";
import { heldOpacity, useLight } from "@/components/use-light";
import { useMotion, type MotionEntry, type MotionOptions } from "@/components/use-motion";
import { readableOn } from "@/lib/contrast";
import { resetDuration } from "@/lib/display";
import { displayTextWidth } from "@/lib/measure";
import { beatsNeedle, levelIndex, LEVELS, needleBeatPlan, type Sample } from "@/lib/motion";
import { haloPlan, haloRings, type Ambient } from "@/lib/phone-chrome";
import { BAR_CELLS, barCell, barCellX, DIAL_SEGMENTS, TICK_DIAL_OUT } from "@/lib/segments";
import { unlitColor, type ThemeSpec } from "@/lib/theme";
import {
  detailWindows,
  feedState,
  fitText,
  hasReset,
  IDLE_WORD,
  idleHeadLabel,
  isIdle,
  rowLabelText,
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
  const unlit = unlitColor(spec);
  return {
    level,
    needle: muted ? spec.dim : spec.text,
    unlit,
    suffix: spec.dim,
    warnTick: muted ? spec.dim : spec.warn,
    critTick: muted ? spec.dim : spec.crit,
    // Ghost segments are the unlit ink, one colour at every level, as on the CYD (COL_UNLIT).
    // Waiting draws a plain `--`: ghost eights behind it would read as a number.
    ghost: state !== "waiting" ? unlit : null,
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
function Halo({ geom, color, feed, level, ambient }: { geom: TileGeom; color: string; feed: DeviceFeed; level: AlertLevel | null; ambient: Ambient }) {
  const plan = haloPlan(feed, ambient, level);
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

/**
 * A glyph's ink for a motion sample: the self-test hold and the flash's `text`
 * phases light every lit mark in `text`; the flash's `off` phase draws them unlit.
 */
export function motionInk(ink: GlyphInk, sample: Pick<Sample, "ink">, spec: ThemeSpec): GlyphInk {
  if (sample.ink === "text") return { ...ink, level: spec.text, needle: spec.text };
  if (sample.ink === "off") return { ...ink, level: ink.unlit, needle: ink.unlit };
  return ink;
}

/** The brackets' colour: chrome `line`, except during a dial's flash (text, off, text, level colour). */
export function bracketColor(sample: Pick<Sample, "brackets">, spec: ThemeSpec, level: string): string {
  if (sample.brackets === "text") return spec.text;
  if (sample.brackets === "off") return "transparent";
  if (sample.brackets === "level") return level;
  return spec.line;
}

/** A needle that beats: the dial's last segment, or a full bar's last cell. */
type BeatMark = { kind: "dial"; cx: number; cy: number; r: number; ir: number } | { kind: "bar"; x: number; y: number; w: number; h: number };

/**
 * The 100%+ needles' `crit` copies, beating over the `text` needles (§1 edge
 * glyphs). Every beating needle in a tile is drawn in one overlay SVG inside
 * one HTML layer, and only that layer's opacity animates: one compositor
 * animation per tile, on the halo's phase, instead of one SVG repaint per mark.
 */
function NeedleBeat({ geom, marks, color, plan }: { geom: TileGeom; marks: BeatMark[]; color: string; plan: ReturnType<typeof needleBeatPlan> }) {
  const ref = useLight<HTMLDivElement>(plan);
  if (plan.kind === "off" || marks.length === 0) return null;
  const { tile } = geom;
  return (
    <div ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ opacity: 0, willChange: "opacity" }}>
      <svg viewBox={`${tile.x} ${tile.y} ${tile.w} ${tile.h}`} width={tile.w} height={tile.h} className="absolute inset-0 block overflow-visible">
        {marks.map((m, i) => {
          if (m.kind === "dial") {
            return <path key={i} d={ringPaths(m.r, m.ir)[DIAL_SEGMENTS - 1]} transform={`translate(${m.cx} ${m.cy})`} fill={color} />;
          }
          const cell = barCell(m.w);
          return <rect key={i} x={m.x + barCellX(BAR_CELLS - 1, cell)} y={m.y} width={cell} height={m.h} fill={color} />;
        })}
      </svg>
    </div>
  );
}

/** The line under a row's bar: the state word, `out` when this limit runs out first, the reset, or the balance left. */
export function rowResetText(w: DeviceWindow, state: FeedState, maxW: number, px: number, out = w.o): string {
  if (state) return fitText(state.toUpperCase(), maxW, px);
  if (isIdle(w)) return "";
  if (w.k === "BAL") return w.d ? fitText(`${w.d} LEFT`, maxW, px) : "";
  if (!hasReset(w)) return "";
  if (out) return textWidth(out, px) <= maxW ? out : fitText(out.replace("OUT ", ""), maxW, px);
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
  /** Whether ambient light (the crit halo, the 100%+ needle beat) runs, holds its midpoint, or is off. */
  ambient?: Ambient;
  /** Tween, flash and self-test options (§4); omitted, every value is drawn at rest. */
  motion?: MotionOptions;
  /** Bumps when web fonts load, so the name is fitted again against the real face. */
  fontEpoch?: number;
};

const AT_REST: MotionOptions = { snap: true, selfTest: false, startAt: null };

/**
 * The animation entries for a tile: the dial's window and each live row's, keyed so a change of window,
 * thresholds or state snaps. An idle window has no reading, so it has no entry: nothing eases, flashes or
 * runs the self-test under the word `idle`, and a row that goes idle and comes back starts from a new track.
 */
export function motionEntries(feed: DeviceFeed, rowCount: number): MotionEntry[] {
  const state = feedState(feed);
  if (state === "waiting") return [];
  const wa = feed.wa ?? DEFAULT_WA;
  const ca = feed.ca ?? DEFAULT_CA;
  const base = `${feed.id}|${wa}|${ca}|${state ?? ""}`;
  const { dial: dw, rows } = detailWindows(feed, rowCount);
  const entries: MotionEntry[] = dw ? [{ key: `dial|${dw.k}|${base}`, kind: "dial", target: dw.p, wa, ca }] : [];
  for (const w of rows) if (!isIdle(w)) entries.push({ key: `row|${w.k}|${base}`, kind: "bar", target: w.p, wa, ca });
  // Stale and tracked feeds draw in dim: they tween, but neither flash nor run the self-test.
  if (state !== null) for (const e of entries) e.muted = true;
  return entries;
}

/**
 * The level a sample draws in, or the window's own when there is no sample (waiting). A window the server
 * colours past its thresholds is on course to run out, and that holds while its needle still moves.
 */
function sampleLevel(sample: Sample | null, feed: DeviceFeed, w: DeviceWindow | null | undefined): AlertLevel {
  const lv = w?.lv ?? feed.lv;
  if (!sample) return lv;
  const own = LEVELS.indexOf(lv);
  const early = w && own > levelIndex(w.p, feed.wa ?? DEFAULT_WA, feed.ca ?? DEFAULT_CA);
  return early && own > sample.level ? lv : LEVELS[sample.level];
}

function PhoneTileImpl({ geom, feed, spec, offline = false, ambient = "off", motion = AT_REST }: PhoneTileProps) {
  const { tile, dial, digits, word, status, name } = geom;
  const state = feedState(feed);
  const { dial: dw, head, rows } = detailWindows(feed, geom.rows.length);
  // No reading for the dial: a waiting feed, or one whose every window is idle. Both draw the empty dial and `--`.
  const waiting = state === "waiting" || !dw;
  const wa = feed.wa ?? DEFAULT_WA;
  const ca = feed.ca ?? DEFAULT_CA;
  const muted = offline || state !== null;
  const status1 = statusItem(feed);
  const entries = motionEntries(feed, geom.rows.length);
  const sampleOf = useMotion(entries, motion);
  const dialEntry = entries.find((e) => e.kind === "dial");
  const dialSample = dialEntry ? sampleOf(dialEntry) : null;
  const value = waiting || !dw || !dialSample ? null : dialSample.value;
  // Colour follows the value on screen (§4: marks, needle and digits all follow `shown`), so it changes as the
  // needle passes the tick, and a demo tween waiting for its boundary keeps the old reading's colour.
  const dialLevel = sampleLevel(dialSample, feed, dw);
  const baseInk = glyphInk(spec, dialLevel, waiting ? "waiting" : state, offline);
  const dialInk = dialSample ? motionInk(baseInk, dialSample, spec) : baseInk;
  // Digits light in text for the self-test hold only; the flash is on the marks.
  const digitInk = dialSample?.hold ? dialInk : baseInk;
  const digitH = (dialSample?.minCells ?? 2) >= 3 ? geom.digits.h3 : geom.digits.h2;
  const lcd = { fontFamily: "var(--font-lcd)" } as const;
  const quiet = dimText(spec);
  const wordText = dw && !waiting ? windowWord(dw.k, word.w, geom.wordSize) : "";
  // Every window idle: the first one's label and `idle` take the window-word slot under the `--`.
  const headText = head && isIdle(head) ? idleHeadLabel(head.k, word.w, geom.wordSize) : "";
  const lightMode: Ambient = offline ? "off" : ambient;
  // The halo follows the dial's drawn level too, and stays off through the self-test (a clean lamp test).
  const haloLevel = dialSample ? (dialSample.test ? null : dialLevel) : feed.lv;

  const rowViews = geom.rows.map((row, i) => {
    const w = rows[i];
    if (!w) return null;
    // An idle row is decided before any sample: an empty bar, `dim` ticks and `dim` text, whatever the track holds.
    if (isIdle(w)) {
      const rowInk = glyphInk(spec, "ok", "waiting", offline);
      return { row, w, idle: true, sample: null, rowInk, ink: rowInk };
    }
    const entry = entries.find((e) => e.kind === "bar" && e.key.startsWith(`row|${w.k}|`));
    const sample = entry ? sampleOf(entry) : null;
    const rowInk = glyphInk(spec, sampleLevel(sample, feed, w), state, offline);
    return { row, w, idle: false, sample, rowInk, ink: sample ? motionInk(rowInk, sample, spec) : rowInk };
  });

  // One bracket cue per tile: the dial's flash, else the first flashing row's.
  const bracketCue =
    (dialSample?.brackets ? { sample: dialSample, level: baseInk.level } : null) ??
    rowViews.map((v) => (v?.sample?.brackets ? { sample: v.sample, level: v.rowInk.level } : null)).find((c) => c !== null) ??
    null;

  const beatMarks: BeatMark[] = [];
  if (dialSample && dw && !waiting && beatsNeedle(dialSample)) beatMarks.push({ kind: "dial", cx: dial.cx, cy: dial.cy, r: dial.r, ir: dial.ir });
  for (const v of rowViews) if (v?.sample && beatsNeedle(v.sample)) beatMarks.push({ kind: "bar", ...v.row.bar });
  const beat = needleBeatPlan({ beating: beatMarks.length > 0, muted, ambient: lightMode });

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
      <Halo geom={geom} color={spec.crit} feed={feed} level={haloLevel} ambient={lightMode} />
      <svg
        viewBox={`${tile.x} ${tile.y} ${tile.w} ${tile.h}`}
        width={tile.w}
        height={tile.h}
        className="absolute inset-0 block overflow-visible"
        aria-hidden="true"
      >
        <Brackets geom={geom} color={bracketCue ? bracketColor(bracketCue.sample, spec, bracketCue.level) : spec.line} />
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

        <Dial cx={dial.cx} cy={dial.cy} r={dial.r} ir={dial.ir} pct={dialSample?.shown ?? 0} wa={wa} ca={ca} ink={dialInk} waiting={waiting} />
        <Digits cx={dial.cx} cy={digits.cy} h={digitH} value={value} minCells={dialSample?.minCells} ink={digitInk} />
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
        {headText && (
          <text
            x={word.x + word.w / 2}
            y={word.y + word.h / 2}
            textAnchor="middle"
            dominantBaseline="central"
            fill={quiet}
            fontSize={geom.wordSize}
            letterSpacing="0.1em"
            style={lcd}
          >
            <tspan fill={muted ? quiet : spec.accent}>{headText}</tspan>
            {` ${IDLE_WORD}`}
          </text>
        )}
        {status1 && (
          <text
            x={status.x + status.w / 2}
            y={status.y + status.h / 2}
            textAnchor="middle"
            dominantBaseline="central"
            fill={status1.tone !== "dim" && !offline ? spec[status1.tone] : quiet}
            fontSize={geom.statusSize}
            letterSpacing="0.1em"
            style={lcd}
          >
            {fitText(status1.text, status.w, geom.statusSize)}
          </text>
        )}

        {rowViews.map((view, i) => {
          if (!view) return null;
          const { row, w, idle, sample, rowInk, ink } = view;
          const shown = idle ? 0 : (sample?.shown ?? w.p);
          // The window word is chosen for the widest value the track draws, so it does not flip mid-tween.
          const code = rowLabelText({ ...w, p: sample?.wide ?? w.p }, row.label.w, geom.rowLabelSize, geom.shortCodes).code;
          const label = { code, value: rowLabelText({ ...w, p: sample?.value ?? w.p }, row.label.w, geom.rowLabelSize, geom.shortCodes).value };
          const out = w.o ?? (etaParts(feed.eta)?.window === w.k ? feed.eta!.slice(w.k.length + 1) : undefined);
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
                fill={idle ? quiet : sample?.hold ? spec.text : muted ? quiet : rowInk.level}
                fontSize={geom.rowLabelSize}
                style={{ ...lcd, fontVariantNumeric: "tabular-nums" }}
              >
                {label.value}
              </text>
              <Bar x={row.bar.x} y={row.bar.y} w={row.bar.w} h={row.bar.h} pct={shown} wa={wa} ca={ca} ink={ink} waiting={idle} />
              {row.reset && (
                <text
                  x={row.reset.x}
                  y={row.reset.y + row.reset.h / 2}
                  dominantBaseline="central"
                  fill={out && !state ? rowInk.level : quiet}
                  fontSize={geom.rowResetSize}
                  letterSpacing="0.1em"
                  style={lcd}
                >
                  {rowResetText(w, state, row.reset.w, geom.rowResetSize, out)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <NeedleBeat geom={geom} marks={beatMarks} color={spec.crit} plan={beat} />
    </div>
  );
}

/**
 * Tiles re-render only when something they draw changes. Every poll parses
 * fresh feed objects, so the feed is compared by content: a poll that moves one
 * reading re-renders one tile, and a tap or a drift step re-renders none.
 */
export function sameTileProps(a: PhoneTileProps, b: PhoneTileProps): boolean {
  // Every prop PhoneTileImpl reads must be compared here.
  const sameFeed = a.feed === b.feed || JSON.stringify(a.feed) === JSON.stringify(b.feed);
  const ma = a.motion ?? AT_REST;
  const mb = b.motion ?? AT_REST;
  // A demo poll moves the tween start for every tile; only a tile whose reading changed needs it.
  const sameMotion = ma === mb || (ma.snap === mb.snap && ma.selfTest === mb.selfTest && (ma.startAt === mb.startAt || sameFeed));
  return (
    a.geom === b.geom &&
    a.spec === b.spec &&
    a.offline === b.offline &&
    a.ambient === b.ambient &&
    sameMotion &&
    a.fontEpoch === b.fontEpoch &&
    sameFeed
  );
}

export const PhoneTile = memo(PhoneTileImpl, sameTileProps);
