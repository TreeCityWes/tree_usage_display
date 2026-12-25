"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { CYD_FACE_PREVIEWS } from "@/components/cyd-faces";
import { cydFaceEtaInk, cydFaceLevelInk, cydFaceTextInk, panelSize } from "@/lib/cyd-face";
import {
  contentBottom,
  DETAIL_BLOCK,
  DETAIL_ROW,
  detailGeom,
  detailName,
  detailView,
  footerLeft,
  footerView,
  HELP_LINE_H,
  HELP_TAP,
  helpBox,
  linkHelp,
  linkTitle,
  linkWord,
  panelClock,
  screenFeeds,
  wrapTft,
  type LinkCause,
} from "@/lib/cyd-screen";
import { cydFace } from "@/lib/faces";
import {
  CONTENT_TOP,
  CYD_EDGE,
  fitTft,
  FONT_H,
  IDLE_WORD,
  rosterLayout,
  tftWidth,
  type RosterPage as RosterPageGeom,
  type RosterRowGeom,
  type TftFont,
} from "@/lib/roster-layout";
import {
  BAR_CELLS,
  BAR_GAP,
  barCell,
  barTickX,
  barTrim,
  CYD_DIALS,
  DIAL_SEGMENTS,
  dialSegment,
  digitLayout,
  digitMetrics,
  digitCells,
  litCount,
  polar,
  SUFFIX_PCT,
  SUFFIX_PLUS,
  TICK_BAR_OVERHANG,
  TICK_DIAL_IN,
  TICK_DIAL_OUT,
  TICK_WIDTH,
  tickDeg,
} from "@/lib/segments";
import { themeFromWire, unlitColor, type ThemeSpec } from "@/lib/theme";
import type { DeviceFeed, DevicePayload } from "@/lib/types";

/**
 * Twin of the firmware 0.7 renderer, portrait 240x320 and landscape 320x240: the roster page (layout A or a CYD
 * face), one page per feed, and the page that explains a lost link. It draws in panel pixels as SVG, so it is
 * crisp at any scale. The roster comes from `@/lib/roster-layout` and everything else from `@/lib/cyd-screen`,
 * whose rules share golden tables with the firmware's host tests.
 *
 * What it leaves out is motion: the panel eases a changed bar over half a second, the twin shows where it lands.
 */

/** Roster pages before the detail screens: one, unless there is at most a single feed. */
export function rosterPageCount(payload: DevicePayload | null): number {
  return screenFeeds(payload).length > 1 ? 1 : 0;
}

/** Screens BOOT cycles through: the roster page (2+ feeds) and one detail per feed; 1 when empty. */
export function deviceScreenCount(payload: DevicePayload | null): number {
  return Math.max(1, rosterPageCount(payload) + screenFeeds(payload).length);
}

/** An Arial size and baseline whose capitals fill TFT_eSPI's FONT2 (10 px) and FONT4 (18 px) capitals. */
const GLYPH: Record<TftFont, { size: number; base: number }> = { 2: { size: 14, base: 13 }, 4: { size: 25, base: 19 } };

/** drawString: the font's cell from `y` down, stretched to the panel's own text width so every edge lands. */
function TftText({
  x,
  y,
  font = 2,
  ink,
  text,
  align = "left",
  opacity,
}: {
  x: number;
  y: number;
  font?: TftFont;
  ink: string;
  text: string;
  align?: "left" | "right" | "center";
  opacity?: number;
}) {
  if (!text) return null;
  const w = tftWidth(text, font);
  const left = align === "right" ? x - w : align === "center" ? x - Math.trunc(w / 2) : x;
  return (
    <text
      x={left}
      y={y + GLYPH[font].base}
      fill={ink}
      fillOpacity={opacity}
      fontSize={GLYPH[font].size}
      fontFamily="Arial, Helvetica, sans-serif"
      textLength={w}
      lengthAdjust="spacingAndGlyphs"
    >
      {text}
    </text>
  );
}

// ---------------------------------------------------------------- roster

function RosterRowMarks({ geom, page, spec, scrW, offline }: { geom: RosterRowGeom; page: RosterPageGeom; spec: ThemeSpec; scrW: number; offline: boolean }) {
  const { feed } = geom;
  // A stale or tracked feed's numbers are last known, not current, so they dim. Its name does not, and the
  // status word says STALE or TRACKED. A lost link dims everything.
  const muted = offline || feed.g === 1 || feed.st === 1;
  const unlit = unlitColor(spec);
  return (
    <g>
      {geom.sepY >= 0 && <rect x={CYD_EDGE} y={geom.sepY} width={scrW - 2 * CYD_EDGE} height={1} fill={spec.panel} />}
      <TftText x={page.nameX} y={geom.nameY} font={page.font} ink={cydFaceTextInk(spec, offline)} text={geom.name} />
      <TftText x={geom.statusX} y={geom.statusY} ink={geom.statusKind === "eta" && !muted ? cydFaceEtaInk(spec, geom.feed, offline) : spec.dim} text={geom.status} />
      {geom.slots.map((slot, j) => {
        const ink = cydFaceLevelInk(spec, slot.win?.lv ?? "ok", muted || slot.idle || slot.waiting);
        const y = geom.top + slot.textDy;
        return (
          <g key={slot.win?.k ?? `slot-${j}`}>
            <TftText x={slot.codeX} y={y} ink={muted ? spec.dim : spec.accent} text={slot.code} />
            {Array.from({ length: slot.cells }, (_, c) => (
              <rect
                key={c}
                x={slot.barX + c * (slot.cell + BAR_GAP)}
                y={geom.top + slot.barDy}
                width={slot.cell}
                height={slot.barH}
                fill={c >= slot.lit ? unlit : c === slot.lit - 1 && !muted ? spec.text : ink}
              />
            ))}
            <TftText x={slot.pctRight} y={y} ink={ink} text={slot.pct} align="right" />
          </g>
        );
      })}
    </g>
  );
}

/** One layout-A row on its own, for a positioned DOM box in panel pixels. */
export function RosterRow({ geom, page, spec, scrW }: { geom: RosterRowGeom; page: RosterPageGeom; spec: ThemeSpec; scrW: number }) {
  return (
    <svg aria-hidden="true" width={scrW} height={geom.top + geom.row.h} className="absolute top-0 left-0 overflow-visible">
      <RosterRowMarks geom={geom} page={page} spec={spec} scrW={scrW} offline={false} />
    </svg>
  );
}

// ---------------------------------------------------------------- detail page

/** One lit dial segment: a ring sector with square ends. */
function sector(cx: number, cy: number, r: number, ir: number, from: number, to: number): string {
  const at = (radius: number, deg: number) => {
    const p = polar(cx, cy, radius, deg);
    return `${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
  };
  return `M${at(r, from)}A${r} ${r} 0 0 1 ${at(r, to)}L${at(ir, to)}A${ir} ${ir} 0 0 0 ${at(ir, from)}Z`;
}

/** drawDial and drawDetailDigits. `pct` null is waiting: an unlit ring and `--`. `ticks` null draws none. */
function Dial({ landscape, pct, ink, muted, spec, ticks }: { landscape: boolean; pct: number | null; ink: string; muted: boolean; spec: ThemeSpec; ticks: [number, number] | null }) {
  const d = CYD_DIALS[landscape ? 1 : 0];
  const lit = pct === null ? 0 : litCount(pct);
  const quiet = muted || pct === null;
  const unlit = unlitColor(spec);
  const h = digitCells(pct) >= 3 ? d.h3 : d.h2;
  const m = digitMetrics(h);
  const digits = digitLayout(pct, h);
  const x0 = d.digitCx - Math.trunc(digits.w / 2);
  const y0 = d.digitCy - Math.trunc(h / 2);
  const suffix = `translate(${x0 + digits.suffixX} ${y0 + digits.suffixY})`;
  return (
    <g>
      {Array.from({ length: DIAL_SEGMENTS }, (_, i) => {
        const s = dialSegment(i);
        return <path key={i} d={sector(d.cx, d.cy, d.r, d.ir, s.start, s.end)} fill={i >= lit ? unlit : i === lit - 1 && !quiet ? spec.text : ink} />;
      })}
      {ticks?.map((at, k) => {
        const a = polar(d.cx, d.cy, d.r + TICK_DIAL_IN, tickDeg(at));
        const b = polar(d.cx, d.cy, d.r + TICK_DIAL_OUT, tickDeg(at));
        return (
          <line key={k} x1={a.x.toFixed(2)} y1={a.y.toFixed(2)} x2={b.x.toFixed(2)} y2={b.y.toFixed(2)} strokeWidth={TICK_WIDTH} stroke={quiet ? spec.dim : k ? spec.crit : spec.warn} />
        );
      })}
      {digits.cells.map((cell, c) => (
        <g key={c} transform={`translate(${x0 + cell.x} ${y0})`}>
          {m.segments.map((r, k) => {
            const on = ((cell.mask >> k) & 1) === 1;
            return on || pct !== null ? <rect key={k} x={r.x} y={r.y} width={r.w} height={r.h} fill={on ? ink : unlit} /> : null;
          })}
        </g>
      ))}
      {digits.suffix === SUFFIX_PCT && (
        <g transform={suffix} fill={spec.dim}>
          {m.pctDots.map((r, k) => (
            <rect key={k} x={r.x} y={r.y} width={r.w} height={r.h} />
          ))}
          <line x1={m.pctSlash.x0 + 0.5} y1={m.pctSlash.y0 + 1} x2={m.pctSlash.x1 + 0.5} y2={m.pctSlash.y1} strokeWidth={m.pctSlash.w} stroke={spec.dim} />
        </g>
      )}
      {digits.suffix === SUFFIX_PLUS && (
        <g transform={suffix} fill={spec.dim}>
          {m.plus.map((r, k) => (
            <rect key={k} x={r.x} y={r.y} width={r.w} height={r.h} />
          ))}
        </g>
      )}
    </g>
  );
}

/** drawBar with ticks: 20 cells trimmed on the right, the needle over the ticks. */
function DetailBar({ x, y, w, h, pct, ink, muted, spec, ticks }: { x: number; y: number; w: number; h: number; pct: number | null; ink: string; muted: boolean; spec: ThemeSpec; ticks: [number, number] }) {
  const cell = barCell(w);
  const trim = barTrim(w);
  const lit = pct === null ? 0 : litCount(pct, BAR_CELLS);
  const quiet = muted || pct === null;
  const unlit = unlitColor(spec);
  const at = (c: number) => x + c * (cell + BAR_GAP);
  return (
    <g>
      {Array.from({ length: BAR_CELLS }, (_, c) => (
        <rect key={c} x={at(c)} y={y} width={cell} height={h} fill={c < lit ? ink : unlit} />
      ))}
      {ticks.map((t, k) => (
        <rect key={k} x={x + barTickX(t, trim)} y={y - TICK_BAR_OVERHANG} width={TICK_WIDTH} height={h + 2 * TICK_BAR_OVERHANG} fill={quiet ? spec.dim : k ? spec.crit : spec.warn} />
      ))}
      {lit > 0 && <rect x={at(lit - 1)} y={y} width={cell} height={h} fill={quiet ? spec.dim : spec.text} />}
    </g>
  );
}

/** drawDetailScreen: the feed's tightest window on the dial, its other windows below (portrait) or beside it. */
function DetailPage({ device, spec, landscape, offline }: { device: DeviceFeed; spec: ThemeSpec; landscape: boolean; offline: boolean }) {
  const v = detailView(device, landscape);
  const g = detailGeom(landscape);
  const muted = offline || (v.state !== "" && v.state !== "WAITING");
  const code = muted ? spec.dim : spec.accent;
  const ticks: [number, number] = [device.wa || 70, device.ca || 90];
  const name = detailName(v.feed.name, landscape);
  const dial = v.dial >= 0 ? v.feed.w[v.dial] : null;
  const dialInk = cydFaceLevelInk(spec, device.w[v.dial]?.lv ?? "ok", muted || !dial);
  const headX = g.cx - Math.trunc((tftWidth(v.word, 2) + 5 + tftWidth(IDLE_WORD, 2)) / 2);
  return (
    <g>
      <TftText x={CYD_EDGE} y={name.font === 4 ? g.nameY4 : g.nameY2} font={name.font} ink={cydFaceTextInk(spec, offline)} text={name.text} />
      <Dial landscape={landscape} pct={dial ? dial.pct : null} ink={dialInk} muted={muted} spec={spec} ticks={ticks} />
      {v.wordIdle ? (
        <>
          <TftText x={headX} y={g.wordCy - 8} ink={code} text={v.word} />
          <TftText x={headX + tftWidth(v.word, 2) + 5} y={g.wordCy - 8} ink={spec.dim} text={IDLE_WORD} />
        </>
      ) : (
        <TftText x={g.cx} y={g.wordCy - 8} ink={code} text={v.word} align="center" />
      )}
      <TftText x={g.cx} y={g.statusCy - 8} ink={v.statusTone === "eta" ? cydFaceEtaInk(spec, device, offline) : spec.dim} text={v.status} align="center" />
      {landscape ? (
        <TftText x={DETAIL_BLOCK.x} y={DETAIL_BLOCK.top} ink={spec.dim} text={v.usedLimit} />
      ) : (
        <TftText x={g.cx} y={DETAIL_ROW.top} ink={spec.dim} text={v.usedLimit} align="center" />
      )}
      {v.rows.map((row, j) => {
        const ink = cydFaceLevelInk(spec, device.w[row.win].lv, muted || row.idle);
        const bar = { pct: row.idle ? null : v.feed.w[row.win].pct, ink, muted, spec, ticks };
        if (landscape) {
          const top = DETAIL_BLOCK.top + j * DETAIL_BLOCK.pitch;
          return (
            <g key={row.win}>
              <TftText x={DETAIL_BLOCK.x} y={top} ink={code} text={row.code} />
              <TftText x={DETAIL_BLOCK.right} y={top} ink={ink} text={row.value} align="right" />
              <DetailBar x={DETAIL_BLOCK.x} y={top + DETAIL_BLOCK.barDy} w={DETAIL_BLOCK.right - DETAIL_BLOCK.x} h={DETAIL_BLOCK.barH} {...bar} />
              <TftText x={DETAIL_BLOCK.x} y={top + DETAIL_BLOCK.textDy} ink={spec.dim} text={row.right} />
            </g>
          );
        }
        const top = DETAIL_ROW.top + j * DETAIL_ROW.pitch;
        // Text wider than its 45 px pulls the bar's end in (cydDetailRowBarRight).
        const barRight = Math.min(DETAIL_ROW.barRight, DETAIL_ROW.textRight - tftWidth(row.right, 2) - 4);
        return (
          <g key={row.win}>
            <TftText x={CYD_EDGE} y={top} ink={code} text={row.code} />
            <TftText x={DETAIL_ROW.pctRight} y={top} ink={ink} text={row.value} align="right" />
            <DetailBar x={DETAIL_ROW.barX} y={top + (FONT_H[2] - DETAIL_ROW.barH) / 2} w={barRight - DETAIL_ROW.barX} h={DETAIL_ROW.barH} {...bar} />
            <TftText x={DETAIL_ROW.textRight} y={top} ink={spec.dim} text={row.right} align="right" />
          </g>
        );
      })}
    </g>
  );
}

// ---------------------------------------------------------------- a lost link, and no feeds

const noChange = () => () => {};
/** Where this page asks for its numbers: the twin's "server". */
const useHost = () => useSyncExternalStore(noChange, () => window.location.host, () => "the server");

/** drawLinkHelp: what is wrong and what to do about it, on an unlit dial. */
function LinkPage({ cause, spec, landscape }: { cause: LinkCause; spec: ThemeSpec; landscape: boolean }) {
  const where = useHost();
  const g = detailGeom(landscape);
  const box = helpBox(landscape);
  const align = box.centred ? "center" : "left";
  const alarm = cause === "starting" ? null : spec.warn;
  const lines = wrapTft(linkHelp(cause, "Wi-Fi", where, 0), box.w, box.lines);
  return (
    <g>
      <TftText x={CYD_EDGE} y={g.nameY4} font={4} ink={alarm ?? spec.text} text={linkTitle(cause)} />
      <Dial landscape={landscape} pct={null} ink={spec.dim} muted={false} spec={spec} ticks={null} />
      <TftText x={g.cx} y={g.statusCy - 8} ink={alarm ?? spec.dim} text={linkWord(cause)} align="center" />
      {lines.map((line, i) => (
        <TftText key={i} x={box.x} y={box.y + i * HELP_LINE_H} ink={spec.text} text={line} align={align} />
      ))}
      <TftText x={box.x} y={box.y + lines.length * HELP_LINE_H + 1} ink={spec.accent} text={HELP_TAP} align={align} />
    </g>
  );
}

function NoFeedsPage({ spec, w, h, offline }: { spec: ThemeSpec; w: number; h: number; offline: boolean }) {
  const mid = Math.trunc((CONTENT_TOP + contentBottom(h)) / 2);
  return (
    <g>
      <TftText x={w / 2} y={mid - 33} font={4} ink={cydFaceTextInk(spec, offline)} text="NO FEEDS" align="center" />
      <TftText x={w / 2} y={mid + 2} ink={spec.dim} text="Open /config on your server" align="center" />
      <TftText x={w / 2} y={mid + 22} ink={spec.dim} text="Add a feed or turn on demo mode" align="center" />
    </g>
  );
}

// ---------------------------------------------------------------- chrome

/** Only the clock redraws each second. It keeps running while the link is lost, as the panel's does. */
function PanelClock({ time, ck, x, ink }: { time?: string; ck?: DevicePayload["ck"]; x: number; ink: string }) {
  const [reading, setReading] = useState<{ time?: string; elapsed: number }>({ elapsed: 0 });
  useEffect(() => {
    const from = performance.now();
    const tick = () => setReading({ time, elapsed: performance.now() - from });
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [time]);
  return <TftText x={x} y={4} ink={ink} text={panelClock(time, ck, reading.time === time ? reading.elapsed : 0)} align="right" />;
}

/** 8 px L-arms at the content corners. */
function brackets(w: number, h: number): string {
  const [t, b] = [CONTENT_TOP + 0.5, contentBottom(h) - 0.5];
  return `M.5 ${t + 7.5}V${t}H8M${w - 8} ${t}H${w - 0.5}V${t + 7.5}M.5 ${b - 7.5}V${b}H8M${w - 8} ${b}H${w - 0.5}V${b - 7.5}`;
}

export function LcdScreen({
  payload,
  status,
  screenIndex = 0,
  autoCycle = false,
  explain = false,
  awake = false,
}: {
  payload: DevicePayload | null;
  status: "loading" | "live" | "error";
  /** Not drawn: the panel shows no sweep on a poll, its LED blinks. Accepted for callers that still pass it. */
  sweepKey?: number;
  /** Which device screen shows: the roster first, then a page per feed. */
  screenIndex?: number;
  /** Pages turn by themselves: the footer says AUTO. */
  autoCycle?: boolean;
  /** While the link is lost, show what to do about it instead of the last numbers (a tap on the footer). */
  explain?: boolean;
  /** Lit during quiet hours, as for 30 s after a tap. */
  awake?: boolean;
}) {
  const spec = themeFromWire(payload?.th);
  const feeds = screenFeeds(payload);
  const landscape = payload?.o === 1;
  const { w, h } = panelSize(landscape);
  const offline = status === "error";
  const cause: LinkCause = offline ? "server" : "starting";
  const helping = !payload || (offline && explain);
  const muted = offline || !payload;

  const total = deviceScreenCount(payload);
  const screen = ((screenIndex % total) + total) % total;
  const detail = helping ? null : (feeds[screen - rosterPageCount(payload)] ?? null);
  const FacePreview = helping || detail || !feeds.length ? undefined : CYD_FACE_PREVIEWS[cydFace(payload?.fc)];
  const roster = !helping && !detail && !FacePreview && feeds.length ? rosterLayout(feeds, landscape) : null;

  const left = helping ? "" : footerLeft(offline ? cause : null, payload?.demo === 1, autoCycle);
  const foot = footerView(payload, offline, panelClock(payload?.t, payload?.ck, 0, false));
  const mid = h - 12;
  const dark = payload?.dim === 1 && !awake;
  const page = helping ? linkTitle(cause).toLowerCase() : detail ? detail.n : feeds.length ? `${feeds.length} feeds` : "no feeds";

  return (
    <div
      role="img"
      aria-label={`Device screen: ${page}, ${status === "live" ? "link up" : offline ? "link lost" : "starting"}${dark ? ", dark for quiet hours" : ""}`}
      className="relative overflow-hidden"
      style={{ width: w, height: h, background: spec.bg }}
    >
      <svg aria-hidden="true" width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 block">
        <TftText x={CYD_EDGE} y={4} ink={muted ? spec.dim : spec.text} opacity={muted ? undefined : 0.75} text={fitTft(payload?.hdr || "USAGE MONITOR", w - 96 - CYD_EDGE, 2)} />
        <PanelClock time={payload?.t} ck={payload?.ck} x={w - CYD_EDGE} ink={muted ? spec.dim : spec.text} />
        <rect y={24} width={w} height={1} fill={spec.line} />
        <path d={brackets(w, h)} fill="none" stroke={spec.line} />

        {helping ? (
          <LinkPage cause={cause} spec={spec} landscape={landscape} />
        ) : detail ? (
          <DetailPage device={detail} spec={spec} landscape={landscape} offline={offline} />
        ) : roster ? (
          roster.rows.map((row) => <RosterRowMarks key={row.feed.id} geom={row} page={roster.page} spec={spec} scrW={w} offline={offline} />)
        ) : FacePreview ? null : (
          <NoFeedsPage spec={spec} w={w} h={h} offline={offline} />
        )}

        <rect y={h - 25} width={w} height={1} fill={spec.line} />
        {!helping && (
          <>
            <TftText x={CYD_EDGE} y={mid - 8} ink={offline ? spec.warn : spec.dim} text={left} />
            {Array.from({ length: foot.pips }, (_, i) => (
              <rect key={i} x={foot.pipX(i)} y={mid - 2} width={6} height={4} fill={i === screen ? spec.text : spec.line} />
            ))}
            <TftText x={w - CYD_EDGE} y={mid - 8} ink={spec[foot.ink]} text={foot.text} align="right" />
          </>
        )}
      </svg>
      {FacePreview && <FacePreview feeds={feeds} spec={spec} landscape={landscape} offline={offline} />}
      {/* The backlight: out in quiet hours. A trace is left so the preview reads as a dark panel, not a broken one. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-black transition-opacity duration-500"
        style={{ opacity: dark ? 0.86 : payload?.dim === 1 ? 0.4 : 0 }}
      />
    </div>
  );
}
