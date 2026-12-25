/**
 * Tessera: a mosaic of flat plates, each feed wearing the gauge that suits it
 * (ring, arc, dial, segmented bar, thermometer tubes or a plain number). Square
 * ends, hard notches at the warn and crit marks, one alert edge down the left
 * of a plate that needs attention.
 * design-council/day10-styles/fable/tessera.html is the mock this ports.
 *
 * Multi view: one plate per feed; the gauge shows the worst window, the other
 * windows ride as strips, and a line of small print carries the ETA, reset,
 * pace and dollars. Single view: one plate per window, each wearing the feed's
 * gauge at full size.
 */

"use client";

import { etaParts, shortNote } from "@/lib/faces/plain-words";
import { memo, useMemo, type ReactNode } from "react";
import { BARE_BUTTON, Numerals, plateInk, SANS, sameCellProps, tweenOf, useFeedSelection, useTweenDelay } from "@/components/faces/meridian-tessera-shared";
import type { FaceProps } from "@/components/faces/types";
import { levelColor } from "@/components/phone-tile";
import { resetDuration } from "@/lib/display";
import { paceWords } from "@/lib/faces/reading";
import { arcPath, clamp, estW, faceGrid, fitEst, numText, numW, orderedWindows, polar, r2, windowElapsed } from "@/lib/faces/meridian-layout";
import { gaugeFor, tesseraSingle, tesseraTile, type TesseraGauge } from "@/lib/faces/tessera-layout";
import type { Ambient } from "@/lib/phone-chrome";
import type { ThemeSpec } from "@/lib/theme";
import { etaTone, feedState, hasReset, IDLE_WORD, isIdle, lampLevel, pctText, tileDescription, WINDOW_WORDS, type Box, stateText } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

const DEFAULT_WA = 70;
const DEFAULT_CA = 90;
const PULSE = "tessera-pulse";
const KEYFRAMES = `@keyframes ${PULSE}{from{opacity:.45}to{opacity:1}}`;

type Paint = {
  text: string;
  quiet: string;
  label: string;
  warnInk: string;
  critInk: string;
  fill: (w: DeviceWindow) => string;
  track: string;
  warn: string;
  crit: string;
  pace: string;
  panel: string;
};

function paintFor(spec: ThemeSpec, muted: boolean, offline: boolean): Paint {
  const quiet = plateInk(spec, spec.dim);
  return {
    text: muted ? quiet : spec.text,
    quiet,
    label: muted ? quiet : plateInk(spec, spec.accent),
    warnInk: offline ? quiet : plateInk(spec, spec.warn),
    critInk: offline ? quiet : plateInk(spec, spec.crit),
    fill: (w) => (muted ? spec.dim : w.lv === "ok" ? spec.glow : levelColor(spec, w.lv)),
    track: spec.line,
    warn: muted ? spec.dim : spec.warn,
    crit: muted ? spec.dim : spec.crit,
    pace: muted ? spec.dim : spec.accent,
    panel: spec.panel,
  };
}

const lwOf = (h: number) => clamp(h / 8.5, 1.5, 7);

type ValueProps = { win: DeviceWindow | null; x: number; cy: number; maxW: number; maxH: number; C: Paint; align: "l" | "c"; pct?: boolean };

/** The gauge's number in drawn numerals: `--` while waiting, the word `idle` for an idle window. */
function Value({ win, x, cy, maxW, maxH, C, align, pct = false }: ValueProps) {
  if (win && isIdle(win)) {
    const size = clamp(Math.min(maxH * 0.7, maxW / 2.4), 11, 22);
    return (
      <text x={r2(x)} y={r2(cy + size * 0.34)} textAnchor={align === "c" ? "middle" : "start"} fill={C.quiet} fontSize={r2(size)} fontWeight={600}>
        {IDLE_WORD}
      </text>
    );
  }
  const s = win ? numText(win.p) : "--";
  const sign = pct && win !== null;
  const widthAt = (h: number) => numW(s, h, lwOf(h)) + (sign ? h * 0.16 + numW("%", h * 0.42, lwOf(h) * 0.5) : 0);
  let h = Math.max(10, maxH);
  for (let i = 0; i < 60 && h > 10 && widthAt(h) > maxW; i += 1) h = Math.max(10, h * 0.94);
  const x0 = align === "c" ? x - widthAt(h) / 2 : x;
  const y = cy - h / 2;
  return (
    <>
      <Numerals s={s} x={x0} y={y} h={h} lw={lwOf(h)} color={win ? C.text : C.quiet} cap="butt" />
      {sign && <Numerals s="%" x={x0 + numW(s, h, lwOf(h)) + h * 0.16} y={y + h * 0.58} h={h * 0.42} lw={lwOf(h) * 0.5} color={C.quiet} cap="butt" />}
    </>
  );
}

function Tick({ cx, cy, r0, r1, deg, color, width }: { cx: number; cy: number; r0: number; r1: number; deg: number; color: string; width: number }) {
  const [x1, y1] = polar(cx, cy, r0, deg);
  const [x2, y2] = polar(cx, cy, r1, deg);
  return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={width} />;
}

type GaugeProps = { kind: TesseraGauge; b: Box; win: DeviceWindow | null; wa: number; ca: number; C: Paint; snap: boolean };

/** A horizontal or vertical fill: a track and a rect scaled to the used share. */
function Fill({ x, y, w, h, win, C, snap, axis }: { x: number; y: number; w: number; h: number; win: DeviceWindow | null; C: Paint; snap: boolean; axis: "x" | "y" }) {
  if (!(w > 0) || !(h > 0)) return null;
  const share = win && !isIdle(win) ? clamp(win.p, 0, 100) / 100 : 0;
  return (
    <>
      <rect x={r2(x)} y={r2(y)} width={r2(w)} height={r2(h)} fill={C.track} />
      {win && !isIdle(win) && (
        <rect
          x={r2(x)}
          y={r2(y)}
          width={r2(w)}
          height={r2(h)}
          fill={C.fill(win)}
          style={{
            transform: axis === "x" ? `scaleX(${r2(share)})` : `scaleY(${r2(share)})`,
            transformBox: "fill-box",
            transformOrigin: axis === "x" ? "left center" : "center bottom",
            transition: tweenOf(snap, "transform", "fill"),
          }}
        />
      )}
    </>
  );
}

/** One window drawn as `kind` inside `b`. */
function Gauge({ kind, b, win, wa, ca, C, snap }: GaugeProps) {
  const live = win !== null && !isIdle(win);
  const p = live ? clamp(win.p, 0, 100) : 0;
  const elapsed = live ? windowElapsed(win) : null;
  const marks: [number, string][] = [
    [clamp(wa, 0, 100), C.warn],
    [clamp(ca, 0, 100), C.crit],
  ];
  const cx = b.x + b.w / 2;

  if (kind === "ring" || kind === "arc") {
    const full = kind === "ring";
    const R = Math.max(6, full ? Math.min(b.w, b.h) / 2 : Math.min(b.w / 2, b.h / 1.5));
    const sw = clamp(R * 0.2, 3, 16);
    const r = Math.max(2, R - sw / 2 - 4);
    const cy = full ? b.y + b.h / 2 : b.y + (b.h - 1.5 * R) / 2 + R;
    const start = full ? 0 : -120;
    const sweep = full ? 360 : 240;
    const d = full ? "" : arcPath(cx, cy, r, -120, 120);
    const shared = { fill: "none", strokeWidth: r2(sw) } as const;
    const dash = { pathLength: 100, strokeDasharray: "100 100", strokeDashoffset: r2(100 - p), style: { transition: tweenOf(snap, "stroke-dashoffset", "stroke") } } as const;
    const inner = Math.max(4, r - sw / 2);
    return (
      <g>
        {full ? <circle cx={r2(cx)} cy={r2(cy)} r={r2(r)} stroke={C.track} {...shared} /> : <path d={d} stroke={C.track} {...shared} />}
        {live && (full ? <circle cx={r2(cx)} cy={r2(cy)} r={r2(r)} stroke={C.fill(win)} transform={`rotate(-90 ${r2(cx)} ${r2(cy)})`} {...shared} {...dash} /> : <path d={d} stroke={C.fill(win)} {...shared} {...dash} />)}
        {marks.map(([at, color], i) => (
          <Tick key={i} cx={cx} cy={cy} r0={r + sw / 2 + 0.5} r1={r + sw / 2 + 4} deg={start + (at / 100) * sweep} color={color} width={2} />
        ))}
        {elapsed !== null && <Tick cx={cx} cy={cy} r0={r - sw / 2 - 2} r1={r + sw / 2 + 2} deg={start + elapsed * sweep} color={C.pace} width={2} />}
        <Value win={win} x={cx} cy={full ? cy : cy + r * 0.06} maxW={inner * 1.5} maxH={inner * 0.78} C={C} align="c" />
      </g>
    );
  }

  if (kind === "dial") {
    const vh = clamp(b.h * 0.28, 10, 46);
    const R = Math.max(6, Math.min(b.w / 2, b.h - vh - 14));
    const zs = clamp(R * 0.13, 3, 10);
    const r = Math.max(2, R - zs / 2 - 1);
    const cy = b.y + (b.h - (R + vh + 14)) / 2 + R;
    const at = (v: number) => -90 + clamp(v, 0, 100) * 1.8;
    const zone = (from: number, to: number, color: string) => (to > from ? <path d={arcPath(cx, cy, r, at(from), at(to))} fill="none" stroke={color} strokeWidth={r2(zs)} /> : null);
    return (
      <g>
        {zone(0, wa, C.track)}
        {zone(wa, ca, C.warn)}
        {zone(ca, 100, C.crit)}
        {elapsed !== null && <Tick cx={cx} cy={cy} r0={r - zs / 2 - 5} r1={r - zs / 2 - 1} deg={at(elapsed * 100)} color={C.pace} width={2} />}
        {live && (
          <line
            x1={r2(cx)}
            y1={r2(cy)}
            x2={r2(cx)}
            y2={r2(cy - r * 0.82)}
            stroke={C.fill(win)}
            strokeWidth={r2(clamp(R * 0.07, 2, 5))}
            style={{ transform: `rotate(${r2(at(p))}deg)`, transformOrigin: `${r2(cx)}px ${r2(cy)}px`, transition: tweenOf(snap, "transform", "stroke") }}
          />
        )}
        <rect x={r2(cx - 3)} y={r2(cy - 3)} width={6} height={6} fill={win ? C.text : C.quiet} />
        <Value win={win} x={cx} cy={cy + 14 + vh / 2} maxW={b.w} maxH={vh} C={C} align="c" pct />
      </g>
    );
  }

  if (kind === "thermo") {
    const tw = clamp(b.w * 0.16, 8, 26);
    const tx = b.x + 6;
    const y1 = b.y + b.h;
    return (
      <g>
        <Fill x={tx} y={b.y} w={tw} h={b.h} win={win} C={C} snap={snap} axis="y" />
        {marks.map(([at, color], i) => (
          <rect key={i} x={r2(tx + tw + 1)} y={r2(y1 - (b.h * at) / 100 - 1)} width={5} height={2} fill={color} />
        ))}
        {elapsed !== null && <rect x={r2(tx - 6)} y={r2(y1 - b.h * elapsed - 1)} width={5} height={2} fill={C.pace} />}
        <Value win={win} x={tx + tw + 8 + (b.w - tw - 14) / 2} cy={b.y + b.h / 2} maxW={b.w - tw - 22} maxH={clamp(b.h * 0.5, 10, 80)} C={C} align="c" pct />
      </g>
    );
  }

  // bar and number: the figure over a horizontal measure.
  const bar = kind === "bar";
  const mh = bar ? clamp(b.h * 0.22, 6, 40) : clamp(b.h * 0.02, 3, 6);
  const vh = Math.max(10, Math.min(clamp(b.h * (bar ? 0.5 : 0.62), 10, bar ? 140 : 200), b.h - mh - 14));
  const top = b.y + Math.max(0, (b.h - (vh + 8 + mh + 6)) / 2);
  const my = top + vh + 8;
  return (
    <g>
      <Value win={win} x={b.x} cy={top + vh / 2} maxW={b.w} maxH={vh} C={C} align="l" pct />
      <Fill x={b.x} y={my} w={b.w} h={mh} win={win} C={C} snap={snap} axis="x" />
      {bar && b.w >= 60 && Array.from({ length: 9 }, (_, i) => <rect key={i} x={r2(b.x + (b.w * (i + 1)) / 10 - 1)} y={r2(my)} width={2} height={r2(mh)} fill={C.panel} />)}
      {marks.map(([at, color], i) => (
        <rect key={i} x={r2(b.x + (b.w * at) / 100 - 1)} y={r2(my + mh + 1)} width={2} height={4} fill={color} />
      ))}
      {elapsed !== null && <rect x={r2(b.x + b.w * elapsed - 1)} y={r2(my - 5)} width={2} height={4} fill={C.pace} />}
    </g>
  );
}

/** Thermometer tubes, one per window, each with its percent above and its code below. */
function Tubes({ b, wins, wa, ca, C, snap }: { b: Box; wins: DeviceWindow[]; wa: number; ca: number; C: Paint; snap: boolean }) {
  const cw = b.w / Math.max(1, wins.length);
  const fs = clamp(Math.round(b.h * 0.13), 11, 14);
  const ty = b.y + fs + 5;
  const th = Math.max(4, b.h - 2 * fs - 10);
  const tw = clamp(cw * 0.3, 8, 24);
  return (
    <g>
      {wins.map((win, i) => {
        const cx = b.x + cw * (i + 0.5);
        const idle = isIdle(win);
        const elapsed = idle ? null : windowElapsed(win);
        return (
          <g key={`${win.k}-${i}`}>
            <text x={r2(cx)} y={r2(b.y + fs * 0.84)} textAnchor="middle" fill={idle ? C.quiet : C.text} fontSize={fs} fontWeight={700} style={{ fontVariantNumeric: "tabular-nums" }}>
              {idle ? IDLE_WORD : pctText(win.p)}
            </text>
            <Fill x={cx - tw / 2} y={ty} w={tw} h={th} win={win} C={C} snap={snap} axis="y" />
            <rect x={r2(cx + tw / 2 + 1)} y={r2(ty + th - (th * clamp(wa, 0, 100)) / 100 - 1)} width={4} height={2} fill={C.warn} />
            <rect x={r2(cx + tw / 2 + 1)} y={r2(ty + th - (th * clamp(ca, 0, 100)) / 100 - 1)} width={4} height={2} fill={C.crit} />
            {elapsed !== null && <rect x={r2(cx - tw / 2 - 5)} y={r2(ty + th - th * elapsed - 1)} width={4} height={2} fill={C.pace} />}
            <text x={r2(cx)} y={r2(b.y + b.h - 1)} textAnchor="middle" fill={C.label} fontSize={11} fontWeight={600} letterSpacing="0.05em">
              {win.k}
            </text>
          </g>
        );
      })}
    </g>
  );
}

type Row = { kind: "strip"; win: DeviceWindow } | { kind: "note"; left: string; right: string; tone?: "warn" | "crit" };

const moneyText = (w: DeviceWindow) => (w.d ? `${w.d} ${w.k === "BAL" ? "LEFT" : "SPENT"}` : "");

/** The small print under (or beside) a tile's gauge. */
function tileRows(feed: DeviceFeed, wins: DeviceWindow[], state: string | null, multi: boolean, split: boolean, max: number): Row[] {
  const primary = wins[0] ?? null;
  const strips: Row[] = multi ? [] : wins.slice(1).map((win) => ({ kind: "strip", win }));
  const notes: string[] = [];
  if (state) notes.push(stateText(feed));
  else if (primary && !isIdle(primary)) {
    if (primary.k !== "BAL" && hasReset(primary)) notes.push(`${etaParts(feed.eta)?.window ? `${primary.k} ` : ""}RESETS ${resetDuration(primary.r)}`);
    const pace = paceWords(primary).toUpperCase();
    if (pace && split && !etaParts(feed.eta)?.window) notes.push(pace);
    const money = feed.pd ? `${feed.pd} ${primary.k === "BAL" ? "LEFT" : "SPENT"}` : moneyText(primary);
    if (money) notes.push(money);
  }
  if (notes.length === 0 && primary) notes.push(WINDOW_WORDS[primary.k] ?? primary.k);
  const eta: Row[] = !state && feed.eta ? [{ kind: "note", left: feed.eta, right: "", tone: etaTone(feed) }] : [];
  const rest: Row[] = split ? notes.map((left) => ({ kind: "note", left, right: "" })) : notes.length ? [{ kind: "note", left: notes[0], right: notes[1] ?? "" }] : [];
  return [...eta, ...strips, ...rest].slice(0, Math.max(0, max));
}

function Rows({ rows, area, size, pitch, C, snap }: { rows: Row[]; area: Box; size: number; pitch: number; C: Paint; snap: boolean }) {
  const y0 = area.y + Math.max(0, (area.h - (rows.length * pitch - 5)) / 2);
  return (
    <>
      {rows.map((row, i) => {
        const by = r2(y0 + i * pitch + size * 0.84);
        if (row.kind === "note") {
          // A note too long for its line drops its first word ("RESETS", "OUT") before it is cut.
          const whole = estW(row.left, size, 0.64, size * 0.04) <= area.w || !row.left.includes(" ");
          const left = fitEst(whole ? row.left : shortNote(row.left), area.w, size, 0.64, size * 0.04);
          const right = row.right && estW(left, size, 0.64, size * 0.04) + 10 + estW(row.right, size, 0.64, size * 0.04) <= area.w ? row.right : "";
          return (
            <g key={i}>
              <text x={r2(area.x)} y={by} fill={row.tone ? C[`${row.tone}Ink`] : C.quiet} fontSize={size} fontWeight={row.tone ? 700 : 500} letterSpacing="0.04em">
                {left}
              </text>
              {right && (
                <text x={r2(area.x + area.w)} y={by} textAnchor="end" fill={C.quiet} fontSize={size} fontWeight={500} letterSpacing="0.04em">
                  {right}
                </text>
              )}
            </g>
          );
        }
        const idle = isIdle(row.win);
        const shown = idle ? IDLE_WORD : pctText(row.win.p);
        const codeW = Math.max(24, estW(row.win.k, size, 0.7) + 8);
        const valW = estW(shown, size, 0.62) + 2;
        const bw = area.w - codeW - valW - 6;
        return (
          <g key={i}>
            <text x={r2(area.x)} y={by} fill={C.label} fontSize={size} fontWeight={700} letterSpacing="0.04em">
              {row.win.k}
            </text>
            {bw >= 20 && <Fill x={area.x + codeW} y={by - size * 0.36 - 2} w={bw} h={4} win={row.win} C={C} snap={snap} axis="x" />}
            <text x={r2(area.x + area.w)} y={by} textAnchor="end" fill={idle ? C.quiet : C.text} fontSize={size} fontWeight={600} style={{ fontVariantNumeric: "tabular-nums" }}>
              {shown}
            </text>
          </g>
        );
      })}
    </>
  );
}

/** A flat plate with a hairline border and, when the feed is in alert, a 4px edge down its left side. */
function Plate({ b, spec, edge, ambient, snap }: { b: Box; spec: ThemeSpec; edge: string | null; ambient: Ambient; snap: boolean }) {
  if (!(b.w > 1) || !(b.h > 1)) return null;
  const pulse = edge !== null && edge === spec.crit && ambient !== "off";
  return (
    <>
      <rect x={r2(b.x + 0.5)} y={r2(b.y + 0.5)} width={r2(b.w - 1)} height={r2(b.h - 1)} fill={spec.panel} stroke={spec.line} strokeWidth={1} />
      {edge && (
        <rect
          x={r2(b.x)}
          y={r2(b.y)}
          width={4}
          height={r2(b.h)}
          fill={edge}
          opacity={pulse ? 0.8 : undefined}
          style={pulse && ambient === "live" && !snap ? { animation: `${PULSE} 1.2s ease-in-out infinite alternate` } : undefined}
        />
      )}
    </>
  );
}

type TileProps = {
  feed: DeviceFeed;
  index: number;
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

function TileImpl({ feed, index, spec, x, y, w, h, offline, ambient, snap, onOpen }: TileProps) {
  const state = feedState(feed);
  const wins = orderedWindows(feed);
  const primary = wins[0] ?? null;
  const L = tesseraTile(w, h, wins.length, gaugeFor(feed, index));
  const muted = offline || state !== null;
  const wa = feed.wa ?? DEFAULT_WA;
  const ca = feed.ca ?? DEFAULT_CA;
  const C = paintFor(spec, muted, offline);
  const level = lampLevel(feed);
  const edge = !muted && level !== "ok" ? levelColor(spec, level) : null;
  const rows = tileRows(feed, wins, state, L.multi, L.split, L.rows.max);
  const corner = state ? stateText(feed) : primary ? primary.k : "";
  const cornerFits = L.code && estW(corner, 11, 0.66, 0.6) <= Math.max(34, w * 0.34);
  const nameW = L.name.w - (cornerFits ? Math.max(0, estW(corner, 11, 0.66, 0.6) - 28) : 0);
  // A long name goes down to 11px before it loses letters.
  let nameSize = L.name.size;
  while (nameSize > 11 && estW(feed.n, nameSize, 0.68, nameSize * 0.03) > nameW) nameSize -= 0.5;
  return (
    <button
      type="button"
      aria-label={offline ? `${tileDescription(feed)}. Cached reading, link lost` : tileDescription(feed)}
      onClick={() => onOpen(feed.id)}
      style={{ ...BARE_BUTTON, left: x, top: y, width: w, height: h }}
    >
      <svg width={w} height={h} viewBox={`0 0 ${r2(w)} ${r2(h)}`} aria-hidden="true" style={{ display: "block", fontFamily: SANS }}>
        <Plate b={{ x: 0, y: 0, w, h }} spec={spec} edge={edge} ambient={ambient} snap={snap} />
        <text x={r2(L.name.x)} y={r2(L.name.y)} fill={state === "waiting" || offline ? C.quiet : spec.text} fontSize={nameSize} fontWeight={700} letterSpacing="0.03em">
          {fitEst(feed.n, nameW, nameSize, 0.68, nameSize * 0.03)}
        </text>
        {cornerFits && corner && (
          <text x={r2(w - L.pad)} y={r2(L.name.y)} textAnchor="end" fill={state ? C.quiet : C.label} fontSize={11} fontWeight={700} letterSpacing="0.05em">
            {corner}
          </text>
        )}
        {L.multi ? <Tubes b={L.gauge} wins={wins} wa={wa} ca={ca} C={C} snap={snap} /> : <Gauge kind={L.kind} b={L.gauge} win={primary} wa={wa} ca={ca} C={C} snap={snap} />}
        <Rows rows={rows} area={L.rows} size={L.rows.size} pitch={L.rows.pitch} C={C} snap={snap} />
      </svg>
    </button>
  );
}

const Tile = memo(TileImpl, sameCellProps);

type SingleProps = { feed: DeviceFeed; index: number; spec: ThemeSpec; width: number; height: number; offline: boolean; ambient: Ambient; snap: boolean; onClose?: () => void };

/** The single-feed view: a header plate, then one plate per window wearing the feed's gauge. A tap anywhere goes back. */
export function TesseraSingleView({ feed, index, spec, width, height, offline, ambient, snap, onClose }: SingleProps) {
  const state = feedState(feed);
  const wins = orderedWindows(feed);
  const kind = gaugeFor(feed, index);
  const L = tesseraSingle(width, height, wins.length);
  const muted = offline || state !== null;
  const wa = feed.wa ?? DEFAULT_WA;
  const ca = feed.ca ?? DEFAULT_CA;
  const C = paintFor(spec, muted, offline);
  const level = lampLevel(feed);
  const edge = !muted && level !== "ok" ? levelColor(spec, level) : null;
  const hp = clamp(L.head.h * 0.3, 8, 18);
  const noteSize = clamp(Math.round(L.head.h * 0.26), 11, 15);
  const noteRaw = state ? stateText(feed) : (feed.eta ?? (feed.pd ? `${feed.pd} ${wins[0]?.k === "BAL" ? "LEFT" : "SPENT"}` : ""));
  const note = fitEst(noteRaw, L.head.w * 0.5, noteSize, 0.64, noteSize * 0.06);
  const noteW = note ? estW(note, noteSize, 0.64, noteSize * 0.06) + 12 : 0;
  const nameSize = clamp(L.head.h * 0.44, 14, 28);
  const headY = L.head.y + L.head.h / 2;
  const label = `${tileDescription(feed)}${offline ? ". Cached reading, link lost" : ""}. Tap to go back to all feeds`;

  const plates: ReactNode[] = L.plates.map((b, i) => {
    const win = wins[i] ?? null;
    const p = clamp(Math.min(b.w, b.h) * 0.07, 6, 18);
    const fs = clamp(Math.round(Math.min(b.w, b.h) * 0.075), 11, 16);
    const x0 = b.x + p + 2;
    const iw = Math.max(0, b.w - 2 * p - 2);
    const tall = b.h - 2 * p - 2 * fs - 16 >= 30;
    const gy = b.y + p + fs + 8;
    const gh = Math.max(0, b.h - p - (gy - b.y) - (tall ? fs + 8 : 0));
    // A plate much wider than tall keeps its gauge to a sensible width instead of stretching a bar across the phone.
    const gw = kind === "bar" || kind === "number" ? iw : Math.min(iw, Math.max(gh * 1.6, 90));
    const g: Box = { x: x0 + (iw - gw) / 2, y: gy, w: gw, h: gh };
    const idle = win !== null && isIdle(win);
    const left = !win ? (state === "waiting" ? "WAITING" : "") : state ? stateText(feed) : idle ? "" : win.o ? win.o : win.k !== "BAL" && hasReset(win) ? `RESETS ${resetDuration(win.r)}` : "";
    const paceNote = win && !idle && !state && !etaParts(feed.eta)?.window ? paceWords(win).toUpperCase() : "";
    // Dollars before pace when the line is short: the long form, then the money, then the bare figure, then the pace.
    const rights = win && !idle && !state ? [[moneyText(win), paceNote].filter(Boolean).join(" · "), moneyText(win), win.d ?? "", paceNote].filter(Boolean) : [];
    const leftFit = fitEst(left, iw, fs, 0.64, fs * 0.04);
    const rightFit = rights.find((text) => estW(leftFit, fs, 0.64, fs * 0.04) + 10 + estW(text, fs, 0.64, fs * 0.04) <= iw) ?? "";
    const by = b.y + b.h - p - fs * 0.16;
    return (
      <g key={i}>
        <Plate b={b} spec={spec} edge={win && !muted && !idle && win.lv !== "ok" ? levelColor(spec, win.lv) : null} ambient={ambient} snap={snap} />
        {win && (
          <>
            <text x={r2(x0)} y={r2(b.y + p + fs * 0.84)} fill={C.label} fontSize={fs} fontWeight={700} letterSpacing="0.08em">
              {fitEst(WINDOW_WORDS[win.k] ?? win.k, iw - 40, fs, 0.68, fs * 0.08)}
            </text>
            <text x={r2(b.x + b.w - p)} y={r2(b.y + p + fs * 0.84)} textAnchor="end" fill={C.quiet} fontSize={fs} fontWeight={700} letterSpacing="0.05em">
              {win.k}
            </text>
          </>
        )}
        <Gauge kind={kind} b={g} win={win} wa={wa} ca={ca} C={C} snap={snap} />
        {tall && leftFit && (
          <text x={r2(x0)} y={r2(by)} fill={C.quiet} fontSize={fs} fontWeight={500} letterSpacing="0.04em">
            {leftFit}
          </text>
        )}
        {tall && rightFit && (
          <text x={r2(b.x + b.w - p)} y={r2(by)} textAnchor="end" fill={C.quiet} fontSize={fs} fontWeight={500} letterSpacing="0.04em">
            {rightFit}
          </text>
        )}
      </g>
    );
  });

  return (
    <button type="button" aria-label={label} onClick={onClose} style={{ ...BARE_BUTTON, left: 0, top: 0, width, height }}>
      <svg width={width} height={height} viewBox={`0 0 ${r2(width)} ${r2(height)}`} aria-hidden="true" style={{ display: "block", fontFamily: SANS }}>
        <Plate b={L.head} spec={spec} edge={edge} ambient={ambient} snap={snap} />
        <text x={r2(L.head.x + hp + 2)} y={r2(headY + nameSize * 0.34)} fill={state === "waiting" || offline ? C.quiet : spec.text} fontSize={r2(nameSize)} fontWeight={700} letterSpacing="0.03em">
          {fitEst(feed.n, L.head.w - 2 * hp - 2 - noteW, nameSize, 0.68, nameSize * 0.03)}
        </text>
        {note && (
          <text x={r2(L.head.x + L.head.w - hp)} y={r2(headY + noteSize * 0.34)} textAnchor="end" fill={!state && feed.eta ? C[`${etaTone(feed)}Ink`] : C.quiet} fontSize={noteSize} fontWeight={700} letterSpacing="0.06em">
            {note}
          </text>
        )}
        {plates}
      </svg>
    </button>
  );
}

export function TesseraFace({ feeds, spec, width, height, offline, ambient, motion }: FaceProps) {
  const { selected, open, close } = useFeedSelection(feeds);
  const rootRef = useTweenDelay<HTMLDivElement>(motion);
  const gap = clamp(Math.round(Math.min(width, height) * 0.02), 4, 8);
  const grid = useMemo(() => faceGrid(feeds.length, width, height, gap), [feeds.length, width, height, gap]);
  const selectedIndex = selected ? feeds.indexOf(selected) : -1;
  return (
    <div ref={rootRef} style={{ position: "relative", width, height, overflow: "hidden", fontFamily: SANS, color: spec.text }}>
      {ambient === "live" && !motion.snap && <style>{KEYFRAMES}</style>}
      {selected ? (
        <TesseraSingleView feed={selected} index={selectedIndex} spec={spec} width={width} height={height} offline={offline} ambient={ambient} snap={motion.snap} onClose={close} />
      ) : feeds.length === 0 ? (
        <svg width={width} height={height} viewBox={`0 0 ${r2(width)} ${r2(height)}`} aria-hidden="true" style={{ display: "block", fontFamily: SANS }}>
          <Plate b={{ x: 0, y: 0, w: width, h: height }} spec={spec} edge={null} ambient={ambient} snap={motion.snap} />
          <text x={r2(width / 2)} y={r2(height / 2 + 5)} textAnchor="middle" fill={plateInk(spec, spec.dim)} fontSize={13} fontWeight={700} letterSpacing="0.1em">
            WAITING FOR FEEDS
          </text>
        </svg>
      ) : (
        grid.cells.map((c, i) => (
          <Tile key={feeds[i].id} feed={feeds[i]} index={i} spec={spec} x={c.x} y={c.y} w={c.w} h={c.h} offline={offline} ambient={ambient} snap={motion.snap} onOpen={open} />
        ))
      )}
    </div>
  );
}
