/**
 * Meridian: a usage meter set like a printed timetable. Hairline rules, one
 * ring per feed read as a clock face for its window, drawn numerals, and a
 * single fill colour that warms toward amber as a window nears its warn mark.
 * design-council/day10-styles/fable/meridian.html is the mock this ports.
 *
 * Multi view: one cell per feed, no plates. The outer ring is the worst
 * window and matches the number; the other windows ride inside it, thinner.
 * The small accent tick outside a ring is the pace marker: how much of the
 * window's time has gone, where the payload lets us know it (5H, H, D, W).
 * Single view: the rings large, and a ruled block per window.
 */

"use client";

import { shortNote } from "@/lib/faces/plain-words";
import { memo, useMemo } from "react";
import { BARE_BUTTON, groundInk, Numerals, SANS, sameCellProps, tweenOf, useFeedSelection, useTweenDelay } from "@/components/faces/meridian-tessera-shared";
import type { FaceProps } from "@/components/faces/types";
import { levelColor } from "@/components/phone-tile";
import { resetDuration } from "@/lib/display";
import {
  clamp,
  estW,
  faceGrid,
  fitEst,
  fitNum,
  meridianCell,
  meridianSingle,
  noteItem,
  numText,
  numW,
  orderedWindows,
  paceText,
  polar,
  r2,
  windowElapsed,
  windowTail,
} from "@/lib/faces/meridian-layout";
import type { Ambient } from "@/lib/phone-chrome";
import type { ThemeSpec } from "@/lib/theme";
import { dialWindow, feedState, hasReset, IDLE_WORD, isIdle, lampLevel, pctText, tileDescription, WINDOW_WORDS, type Box } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

const DEFAULT_WA = 70;
const DEFAULT_CA = 90;
/** The fill starts warming this many points before the warn mark. */
const WARM_SPAN = 15;
const BREATHE = "meridian-breathe";
const KEYFRAMES = `@keyframes ${BREATHE}{from{opacity:.1}to{opacity:.34}}`;

/**
 * One colour per gauge. Warn and crit are the alert colours as they are; an ok
 * window warms from `glow` toward `warn` over the last points before its warn
 * mark, never past 60% so a real warn still stands apart.
 */
function heat(spec: ThemeSpec, w: DeviceWindow, wa: number): { base: string; mix?: string } {
  if (w.lv !== "ok") return { base: levelColor(spec, w.lv) };
  const t = Math.round(clamp((w.p - (wa - WARM_SPAN)) / WARM_SPAN, 0, 1) * 60);
  return t > 0 ? { base: spec.glow, mix: `color-mix(in srgb, ${spec.warn} ${t}%, ${spec.glow})` } : { base: spec.glow };
}

type Inks = { text: string; quiet: string; fill: (w: DeviceWindow) => { base: string; mix?: string }; pace: string; label: string; warn: string; crit: string };

function inksFor(spec: ThemeSpec, muted: boolean, offline: boolean, wa: number): Inks {
  const quiet = groundInk(spec);
  return {
    text: muted ? quiet : spec.text,
    quiet,
    fill: (w) => (muted ? { base: spec.dim } : heat(spec, w, wa)),
    pace: muted ? spec.dim : spec.accent,
    label: muted ? quiet : groundInk(spec, spec.accent),
    warn: offline ? quiet : groundInk(spec, spec.warn),
    crit: offline ? quiet : groundInk(spec, spec.crit),
  };
}

function Tick({ cx, cy, r0, r1, deg, color, width }: { cx: number; cy: number; r0: number; r1: number; deg: number; color: string; width: number }) {
  const [x1, y1] = polar(cx, cy, r0, deg);
  const [x2, y2] = polar(cx, cy, r1, deg);
  return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={width} />;
}

/** A ring: a hairline track and the used share, clockwise from 12. */
function Ring({ cx, cy, r, width, pct, color, track, snap }: { cx: number; cy: number; r: number; width: number; pct: number | null; color: { base: string; mix?: string }; track: string; snap: boolean }) {
  if (!(r > 0)) return null;
  return (
    <>
      <circle cx={r2(cx)} cy={r2(cy)} r={r2(r)} fill="none" stroke={track} strokeWidth={1} />
      {pct !== null && (
        <circle
          cx={r2(cx)}
          cy={r2(cy)}
          r={r2(r)}
          fill="none"
          stroke={color.base}
          strokeWidth={r2(width)}
          pathLength={100}
          strokeDasharray="100 100"
          strokeDashoffset={r2(100 - clamp(pct, 0, 100))}
          transform={`rotate(-90 ${r2(cx)} ${r2(cy)})`}
          style={{ ...(color.mix ? { stroke: color.mix } : null), transition: tweenOf(snap, "stroke-dashoffset", "stroke") }}
        />
      )}
    </>
  );
}

/** The waiting ring: dashes in `line`, no fill colour at all. */
function DashedRing({ cx, cy, r, color }: { cx: number; cy: number; r: number; color: string }) {
  if (!(r > 0)) return null;
  return <circle cx={r2(cx)} cy={r2(cy)} r={r2(r)} fill="none" stroke={color} strokeWidth={1.5} pathLength={360} strokeDasharray="7 8" />;
}

/** The crit breath: a soft band on the ring, live, held or off with the ambient light. */
function Breath({ cx, cy, r, width, color, ambient, snap }: { cx: number; cy: number; r: number; width: number; color: string; ambient: Ambient; snap: boolean }) {
  if (ambient === "off" || !(r > 0)) return null;
  const live = ambient === "live" && !snap;
  return (
    <circle
      cx={r2(cx)}
      cy={r2(cy)}
      r={r2(r)}
      fill="none"
      stroke={color}
      strokeWidth={r2(width)}
      opacity={0.22}
      style={live ? { animation: `${BREATHE} 1.6s ease-in-out infinite alternate` } : undefined}
    />
  );
}

type CellProps = {
  feed: DeviceFeed;
  spec: ThemeSpec;
  x: number;
  y: number;
  w: number;
  h: number;
  offline: boolean;
  ambient: Ambient;
  snap: boolean;
  onOpen: (id: string) => void;
};

function CellImpl({ feed, spec, x, y, w, h, offline, ambient, snap, onOpen }: CellProps) {
  const state = feedState(feed);
  const wins = orderedWindows(feed);
  const dial = dialWindow(feed);
  const L = meridianCell(w, h, wins.length);
  const muted = offline || state !== null;
  const wa = feed.wa ?? DEFAULT_WA;
  const ca = feed.ca ?? DEFAULT_CA;
  const ink = inksFor(spec, muted, offline, wa);
  const { cx, cy, r, out, stroke, step } = L.ring;
  const rings = dial ? wins.slice(0, r >= 44 ? 3 : r >= 30 ? 2 : 1) : [];
  const inner = Math.max(4, r - Math.max(0, rings.length - 1) * step - stroke);
  const value = dial ? numText(dial.p) : "--";
  const lwOf = (size: number) => clamp(size / 14, 1.5, 4.5);
  const numH = fitNum(value, Math.min(clamp(r * 0.55, 10, 64), inner * 1.1), inner * 1.6, lwOf);
  const elapsed = dial ? windowElapsed(dial) : null;
  // Every window as a row where they fit, in payload order; when some must go, the worst stay.
  const rowWins = L.rows.count >= feed.w.length ? feed.w : wins.slice(0, L.rows.count);
  const note = noteItem(feed, !(L.rows.tail && rowWins.length > 0));
  const codeW = Math.max(26, L.rows.size * 2.6);
  const crit = !muted && lampLevel(feed) === "crit";
  // The name shrinks a little before it is cut; the note drops its first word ("RESET", "OUT") before it is cut.
  let nameSize = L.name.size;
  while (nameSize > Math.max(11, L.name.size * 0.72) && estW(feed.n, nameSize, 0.66, nameSize * 0.04) > L.name.w) nameSize -= 0.5;
  const noteFits = (text: string) => (L.note ? estW(text, L.note.size, 0.64, L.note.size * 0.08) <= L.note.w : false);
  const noteText = !note || !L.note ? "" : noteFits(note.text) || !note.text.includes(" ") ? fitEst(note.text, L.note.w, L.note.size, 0.64, L.note.size * 0.08) : fitEst(shortNote(note.text), L.note.w, L.note.size, 0.64, L.note.size * 0.08);

  return (
    <button
      type="button"
      aria-label={offline ? `${tileDescription(feed)}. Cached reading, link lost` : tileDescription(feed)}
      onClick={() => onOpen(feed.id)}
      style={{ ...BARE_BUTTON, left: x, top: y, width: w, height: h }}
    >
      <svg width={w} height={h} viewBox={`0 0 ${r2(w)} ${r2(h)}`} aria-hidden="true" style={{ display: "block", fontFamily: SANS }}>
        {dial ? (
          <>
            {crit && <Breath cx={cx} cy={cy} r={r} width={stroke * 3} color={spec.crit} ambient={ambient} snap={snap} />}
            <Tick cx={cx} cy={cy} r0={r - out * 0.5} r1={r + out * 0.7} deg={0} color={spec.dim} width={1} />
            {[wa, ca].map((mark) => (
              <Tick key={mark} cx={cx} cy={cy} r0={r + stroke / 2 + 1} r1={r + stroke / 2 + 1 + out * 0.3} deg={clamp(mark, 0, 100) * 3.6} color={spec.dim} width={1} />
            ))}
            {rings.map((win, i) => (
              <Ring
                key={`${win.k}-${i}`}
                cx={cx}
                cy={cy}
                r={r - i * step}
                width={i === 0 ? stroke : Math.max(1.5, stroke * 0.5)}
                pct={isIdle(win) ? null : win.p}
                color={ink.fill(win)}
                track={spec.line}
                snap={snap}
              />
            ))}
            {elapsed !== null && <Tick cx={cx} cy={cy} r0={r + out * 0.35} r1={r + out * 0.95} deg={elapsed * 360} color={ink.pace} width={2} />}
          </>
        ) : (
          <DashedRing cx={cx} cy={cy} r={r} color={spec.line} />
        )}
        <Numerals s={value} x={cx} y={cy - numH / 2} h={numH} lw={lwOf(numH)} color={dial ? ink.text : ink.quiet} align="c" />

        <text x={r2(L.name.x)} y={r2(L.name.y)} fill={state === "waiting" || offline ? ink.quiet : spec.text} fontSize={r2(nameSize)} fontWeight={500} letterSpacing="0.04em">
          {fitEst(feed.n, L.name.w, nameSize, 0.66, nameSize * 0.04)}
        </text>
        {L.note && note && noteText && (
          <text x={r2(L.note.x)} y={r2(L.note.y)} fill={note.tone === "dim" ? ink.quiet : ink[note.tone]} fontSize={L.note.size} fontWeight={500} letterSpacing="0.08em">
            {noteText}
          </text>
        )}
        {rowWins.map((win, i) => {
          const by = r2(L.rows.y + i * L.rows.pitch);
          const idle = isIdle(win);
          const shown = idle ? IDLE_WORD : pctText(win.p);
          const tailRoom = L.rows.w - codeW - estW(shown, L.rows.size, 0.6) - 8;
          const tail = L.rows.tail ? fitEst(state ? "" : windowTail(win), tailRoom, 11) : "";
          return (
            <g key={`${win.k}-${i}`}>
              <text x={r2(L.rows.x)} y={by} fill={ink.label} fontSize={11} fontWeight={600} letterSpacing="0.05em">
                {win.k}
              </text>
              <text x={r2(L.rows.x + codeW)} y={by} fill={idle ? ink.quiet : ink.text} fontSize={r2(L.rows.size)} style={{ fontVariantNumeric: "tabular-nums" }}>
                {shown}
              </text>
              {tail && (
                <text x={r2(L.rows.x + L.rows.w)} y={by} textAnchor="end" fill={ink.quiet} fontSize={11}>
                  {tail}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </button>
  );
}

const Cell = memo(CellImpl, sameCellProps);

/** The ruler's scale: a hairline with a tick every 10%, longer at 0, 50 and 100. */
function scalePath(b: Box, y: number): string {
  let d = `M${r2(b.x)} ${r2(y + 0.5)}H${r2(b.x + b.w)}`;
  for (let j = 0; j <= 10; j += 1) {
    const x = r2(b.x + 0.5 + (j * (b.w - 1)) / 10);
    d += `M${x} ${r2(y + 1)}V${r2(y + 1 + (j % 5 ? 3 : 6))}`;
  }
  return d;
}

type BlockProps = { b: Box; win: DeviceWindow; k: number; compact: boolean; spec: ThemeSpec; ink: Inks; wa: number; ca: number; state: string | null; offline: boolean; snap: boolean };

/** One window in the single view: its name and percent, a ruler with the pace tick, and its reset. */
function Block({ b, win, k, compact, spec, ink, wa, ca, state, offline, snap }: BlockProps) {
  const small = clamp(12 * k, 11, 16);
  const vf = compact ? clamp(b.h - 24, 14, 34 * k) : clamp(b.h - 26 - small, 14, 34 * k);
  const total = vf + 20 + (compact ? 0 : small + 4);
  const top = b.y + Math.max(0, (b.h - total) / 2);
  const base = top + vf * 0.8;
  const yb = top + vf + 8;
  const idle = isIdle(win);
  const elapsed = idle ? null : windowElapsed(win);
  const pace = idle ? null : paceText(win);
  const fill = ink.fill(win);
  const word = WINDOW_WORDS[win.k] ?? win.k;
  const value = idle ? IDLE_WORD : pctText(win.p);
  const valueSize = idle ? clamp(vf * 0.6, 11, 22) : compact ? Math.min(vf, 17) : vf;
  const labelLs = compact ? 0.02 : 0.1;
  const valueW = estW(value, valueSize, 0.58);
  const reset = !idle && !state && hasReset(win) ? resetDuration(win.r) : "";
  const money = !idle && win.d ? `${win.d} ${win.k === "BAL" ? "LEFT" : "SPENT"}` : "";
  const labelRoom = b.w - valueW - 10;
  const label = compact ? [win.k, ...(state ? [state.toUpperCase()] : [reset, win.d ?? ""])].filter(Boolean).join(" ") : word;
  const left = state ? state.toUpperCase() : [win.o ?? (reset && `RESETS IN ${reset}`), money].filter(Boolean).join(" · ");
  const leftW = estW(left, small, 0.64, small * 0.06);
  const longPace = pace ? `${pace} PTS VS EVEN PACE` : "";
  const right = !pace || state ? "" : leftW + 12 + estW(longPace, small, 0.64, small * 0.06) <= b.w ? longPace : leftW + 12 + estW(`${pace} PACE`, small, 0.64, small * 0.06) <= b.w ? `${pace} PACE` : "";
  const ahead = pace !== null && pace.startsWith("+");
  const mark = (at: number, color: string) => <rect x={r2(b.x + (b.w * clamp(at, 0, 100)) / 100 - 1)} y={r2(yb + 6)} width={2} height={6} fill={offline ? spec.dim : color} />;
  return (
    <g>
      <text x={r2(b.x)} y={r2(base)} fill={ink.label} fontSize={r2(small)} fontWeight={500} letterSpacing={`${labelLs}em`}>
        {fitEst(label, labelRoom, small, 0.64, small * labelLs)}
      </text>
      <text x={r2(b.x + b.w)} y={r2(base)} textAnchor="end" fill={idle ? ink.quiet : ink.text} fontSize={r2(valueSize)} fontWeight={300} style={{ fontVariantNumeric: "tabular-nums" }}>
        {value}
      </text>
      <path d={scalePath(b, yb + 5)} fill="none" stroke={spec.line} strokeWidth={1} />
      {mark(wa, spec.warn)}
      {mark(ca, spec.crit)}
      {!idle && (
        <rect
          x={r2(b.x)}
          y={r2(yb)}
          width={r2(b.w)}
          height={5}
          fill={fill.base}
          style={{
            ...(fill.mix ? { fill: fill.mix } : null),
            transform: `scaleX(${r2(clamp(win.p, 0, 100) / 100)})`,
            transformBox: "fill-box",
            transformOrigin: "left center",
            transition: tweenOf(snap, "transform", "fill"),
          }}
        />
      )}
      {elapsed !== null && <rect x={r2(b.x + b.w * elapsed - 1)} y={r2(yb - 6)} width={2} height={5} fill={ink.pace} />}
      {!compact && left && (
        <text x={r2(b.x)} y={r2(yb + 12 + small)} fill={ink.quiet} fontSize={r2(small)} letterSpacing="0.06em">
          {fitEst(left, b.w, small, 0.64, small * 0.06)}
        </text>
      )}
      {!compact && right && (
        <text x={r2(b.x + b.w)} y={r2(yb + 12 + small)} textAnchor="end" fill={ahead ? ink.label : ink.quiet} fontSize={r2(small)} letterSpacing="0.06em">
          {right}
        </text>
      )}
    </g>
  );
}

type SingleProps = { feed: DeviceFeed; spec: ThemeSpec; width: number; height: number; offline: boolean; ambient: Ambient; snap: boolean; onClose?: () => void };

/** The single-feed view: every window as a concentric ring and as a ruled block. A tap anywhere goes back. */
export function MeridianSingleView({ feed, spec, width, height, offline, ambient, snap, onClose }: SingleProps) {
  const state = feedState(feed);
  const wins = orderedWindows(feed);
  const dial = dialWindow(feed);
  const L = meridianSingle(width, height, wins.length);
  const muted = offline || state !== null;
  const wa = feed.wa ?? DEFAULT_WA;
  const ca = feed.ca ?? DEFAULT_CA;
  const ink = inksFor(spec, muted, offline, wa);
  const { cx, cy, r, out } = L.ring;
  const sw = clamp(r * 0.07, 4, 12);
  const step = clamp(r * 0.17, sw + 4, 34);
  const rings = dial ? wins.slice(0, r >= 44 ? 3 : r >= 30 ? 2 : 1) : [];
  const inner = Math.max(4, r - Math.max(0, rings.length - 1) * step - sw);

  // The dial of ticks around the ring: five-minute marks in `dim`, minute marks in `line` when there is room.
  const minor: string[] = [];
  const major: string[] = [];
  for (let a = 0; a < 360; a += r >= 90 ? 6 : 30) {
    const big = a % 30 === 0;
    const [x1, y1] = polar(cx, cy, r + out * 0.42, a);
    const [x2, y2] = polar(cx, cy, r + out * (big ? 0.85 : 0.64), a);
    (big ? major : minor).push(`M${x1} ${y1}L${x2} ${y2}`);
  }

  const value = dial ? numText(dial.p) : "--";
  const lwOf = (size: number) => clamp(size / 18.7, 1.5, 7);
  const pctOf = (size: number) => (dial ? numW("%", size * 0.36, lwOf(size) * 0.67) + size * 0.14 : 0);
  let numH = Math.min(clamp(r * 0.6, 10, 190), inner * 0.95);
  for (let i = 0; i < 40 && numH > 10 && numW(value, numH, lwOf(numH)) + pctOf(numH) > inner * 1.56; i += 1) numH *= 0.94;
  const numWd = numW(value, numH, lwOf(numH));
  const wordSize = clamp(12 * L.k, 11, 18);
  const word = dial && inner >= 46 ? (WINDOW_WORDS[dial.k] ?? dial.k) : !dial && inner >= 46 ? (state === "waiting" ? "WAITING" : IDLE_WORD.toUpperCase()) : "";
  const numY = cy - numH / 2 - (word ? wordSize * 0.55 : 0);
  const numX = cx - (numWd + pctOf(numH)) / 2;

  const note = noteItem(feed, false);
  const noteSize = clamp(12 * L.k, 11, 18);
  const noteText = note ? fitEst(note.text, L.head.w * 0.5, noteSize, 0.64, noteSize * 0.1) : "";
  const noteW = noteText ? estW(noteText, noteSize, 0.64, noteSize * 0.1) + 14 : 0;
  let nameSize = clamp(L.head.h * 0.6, 18, 60);
  while (nameSize > 16 && estW(feed.n, nameSize, 0.64, nameSize * 0.02) > L.head.w - noteW) nameSize *= 0.93;
  const nameY = L.head.y + L.head.h * 0.5 + nameSize * 0.32;
  const crit = !muted && lampLevel(feed) === "crit";
  const label = `${tileDescription(feed)}${offline ? ". Cached reading, link lost" : ""}. Tap to go back to all feeds`;

  return (
    <button type="button" aria-label={label} onClick={onClose} style={{ ...BARE_BUTTON, left: 0, top: 0, width, height }}>
      <svg width={width} height={height} viewBox={`0 0 ${r2(width)} ${r2(height)}`} aria-hidden="true" style={{ display: "block", fontFamily: SANS }}>
        {minor.length > 0 && <path d={minor.join("")} fill="none" stroke={spec.line} strokeWidth={1} />}
        <path d={major.join("")} fill="none" stroke={spec.dim} strokeWidth={1} />
        {dial ? (
          <>
            {crit && <Breath cx={cx} cy={cy} r={r} width={sw * 2.6} color={spec.crit} ambient={ambient} snap={snap} />}
            {rings.map((win, i) => {
              const ri = r - i * step;
              const wi = i === 0 ? sw : Math.max(2, sw * 0.5);
              const elapsed = isIdle(win) ? null : windowElapsed(win);
              return (
                <g key={`${win.k}-${i}`}>
                  <Ring cx={cx} cy={cy} r={ri} width={wi} pct={isIdle(win) ? null : win.p} color={ink.fill(win)} track={spec.line} snap={snap} />
                  {elapsed !== null &&
                    (i === 0 ? (
                      <Tick cx={cx} cy={cy} r0={ri + wi / 2 + 2} r1={r + out} deg={elapsed * 360} color={ink.pace} width={2.5} />
                    ) : (
                      <Tick cx={cx} cy={cy} r0={ri - step * 0.5} r1={ri - wi / 2 - 1} deg={elapsed * 360} color={ink.pace} width={2.5} />
                    ))}
                </g>
              );
            })}
          </>
        ) : (
          <DashedRing cx={cx} cy={cy} r={r} color={spec.line} />
        )}
        <Numerals s={value} x={numX} y={numY} h={numH} lw={lwOf(numH)} color={dial ? ink.text : ink.quiet} />
        {dial && <Numerals s="%" x={numX + numWd + numH * 0.14} y={numY} h={numH * 0.36} lw={lwOf(numH) * 0.67} color={ink.quiet} />}
        {word && (
          <text x={r2(cx)} y={r2(numY + numH + wordSize * 1.55)} textAnchor="middle" fill={ink.quiet} fontSize={r2(wordSize)} fontWeight={500} letterSpacing="0.16em">
            {word}
          </text>
        )}

        <text x={r2(L.head.x)} y={r2(nameY)} fill={state === "waiting" || offline ? ink.quiet : spec.text} fontSize={r2(nameSize)} fontWeight={300} letterSpacing="0.02em">
          {fitEst(feed.n, L.head.w - noteW, nameSize, 0.64, nameSize * 0.02)}
        </text>
        {noteText && note && (
          <text x={r2(L.head.x + L.head.w)} y={r2(nameY)} textAnchor="end" fill={note.tone === "dim" ? ink.quiet : ink[note.tone]} fontSize={r2(noteSize)} fontWeight={500} letterSpacing="0.1em">
            {noteText}
          </text>
        )}
        <rect x={r2(L.head.x)} y={r2(L.head.y + L.head.h - 1)} width={r2(L.head.w)} height={1} fill={spec.line} />
        {L.blocks.map((b, i) => (
          <Block key={`${wins[i].k}-${i}`} b={b} win={wins[i]} k={L.k} compact={L.compact} spec={spec} ink={ink} wa={wa} ca={ca} state={state} offline={offline} snap={snap} />
        ))}
      </svg>
    </button>
  );
}

export function MeridianFace({ feeds, spec, width, height, offline, ambient, motion }: FaceProps) {
  const { selected, open, close } = useFeedSelection(feeds);
  const rootRef = useTweenDelay<HTMLDivElement>(motion);
  const grid = useMemo(() => faceGrid(feeds.length, width, height), [feeds.length, width, height]);
  // Hairline rules that stop short of each other, as in a printed table.
  const inset = clamp(Math.min(width, height) * 0.04, 6, 14);
  const rules: Box[] = [];
  grid.cells.forEach((c, i) => {
    const next = grid.cells[i + 1];
    if (next && next.y === c.y) rules.push({ x: c.x + c.w, y: c.y + inset, w: 1, h: c.h - 2 * inset });
    if (c.x === 0 && c.y > 0) rules.push({ x: inset, y: c.y, w: width - 2 * inset, h: 1 });
  });
  return (
    <div ref={rootRef} style={{ position: "relative", width, height, overflow: "hidden", fontFamily: SANS, color: spec.text }}>
      {ambient === "live" && !motion.snap && <style>{KEYFRAMES}</style>}
      {selected ? (
        <MeridianSingleView feed={selected} spec={spec} width={width} height={height} offline={offline} ambient={ambient} snap={motion.snap} onClose={close} />
      ) : (
        <>
          {rules.map((b, i) => (
            <div key={i} aria-hidden="true" style={{ position: "absolute", left: Math.round(b.x), top: Math.round(b.y), width: b.w, height: b.h, background: spec.line }} />
          ))}
          {grid.cells.map((c, i) => (
            <Cell key={feeds[i].id} feed={feeds[i]} spec={spec} x={c.x} y={c.y} w={c.w} h={c.h} offline={offline} ambient={ambient} snap={motion.snap} onOpen={open} />
          ))}
        </>
      )}
    </div>
  );
}
