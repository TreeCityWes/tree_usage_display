/**
 * Transit: the plans as a city metro map. Each is a line, its train at current
 * usage, with interchanges at the warn and crit marks and the reset time at the
 * terminus. What each mark means, and how lines are kept off labels, is written
 * out at the top of src/lib/faces/transit-layout.ts.
 *
 * Multi view: lines drawn together in bundles, one strip per plan to tap.
 * Single view: one line per window, stations named, with an even-pace pointer.
 */

"use client";

import { memo, useMemo } from "react";
import { BARE_BUTTON, groundInk, sameCellProps, SANS, tweenOf, useFeedSelection, useTweenDelay } from "@/components/faces/meridian-tessera-shared";
import { BACK_HINT_W, BackHint, isMuted, NoteLine, PercentPlate, pulseStyle, spokenFeed, useStableFeeds } from "@/components/faces/orrery-transit-shared";
import type { FaceProps } from "@/components/faces/types";
import { levelColor } from "@/components/phone-tile";
import { clamp, orderedWindows, r2 } from "@/lib/faces/meridian-layout";
import { between, DEFAULT_CA, DEFAULT_WA, endWords, etaWords, feedNotes, fitLine, inkOver, lineInk, packNotes, paceWords, sharedSize, shrinkTo, textW, windowClock, windowNoun, type Note } from "@/lib/faces/reading";
import { routeAt, trainHalf, transitLayout, transitSingle, type Marks, type Route, type TransitLayout } from "@/lib/faces/transit-layout";
import type { Ambient } from "@/lib/phone-chrome";
import type { ThemeSpec } from "@/lib/theme";
import { dialWindow, feedState, isIdle, type Box } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

const PULSE = "transit-pulse";
const KEYFRAMES = `@keyframes ${PULSE}{from{opacity:.15}to{opacity:.6}}`;

/** Four line inks from the palette: warn and crit stay out, they mean something. */
export function lineInks(spec: ThemeSpec): string[] {
  return [spec.glow, spec.accent, spec.text, between(spec.glow, spec.accent)].map((c) => lineInk(spec, c));
}

const marksOf = (feed: DeviceFeed): Marks => ({ wa: clamp(feed.wa ?? DEFAULT_WA, 0, 100), ca: clamp(feed.ca ?? DEFAULT_CA, 0, 100) });

/** The route bullet, centred on 0,0: shape, number, and filled or outlined. */
function Bullet({ index, r, ink, spec }: { index: number; r: number; ink: string; spec: ThemeSpec }) {
  const filled = index < 4;
  const sw = filled ? 0 : Math.max(2, r * 0.18);
  const k = r - sw / 2;
  const paint = { fill: filled ? ink : spec.bg, stroke: filled ? "none" : ink, strokeWidth: r2(sw), strokeLinejoin: "round" as const };
  const q = k * 0.88;
  const d = k * 1.18;
  const hx = k * 1.06;
  const shape = [
    <circle key="c" r={r2(k)} {...paint} />,
    <rect key="s" x={r2(-q)} y={r2(-q)} width={r2(2 * q)} height={r2(2 * q)} {...paint} />,
    <path key="d" d={`M0 ${r2(-d)}L${r2(d)} 0L0 ${r2(d)}L${r2(-d)} 0Z`} {...paint} />,
    <path key="h" d={`M${r2(-hx)} 0L${r2(-hx / 2)} ${r2(-k * 0.95)}H${r2(hx / 2)}L${r2(hx)} 0L${r2(hx / 2)} ${r2(k * 0.95)}H${r2(-hx / 2)}Z`} {...paint} />,
  ][index % 4];
  const size = Math.max(11, r * 1.15);
  return (
    <>
      {shape}
      <text y={r2(size * 0.36)} textAnchor="middle" fill={filled ? inkOver(spec, ink) : spec.text} fontSize={r2(size)} fontWeight={700}>
        {index + 1}
      </text>
    </>
  );
}

type TrackProps = { route: Route; win: DeviceWindow | null; ink: string; lw: number; striped: boolean; spec: ThemeSpec; snap: boolean };

/** A line: hollow for its whole run, solid as far as the train. */
function Track({ route, win, ink, lw, striped, spec, snap }: TrackProps) {
  const shared = { d: route.d, fill: "none", strokeLinejoin: "round" } as const;
  if (!win) return <path {...shared} stroke={ink} strokeWidth={r2(lw * 0.4)} strokeDasharray={`${r2(lw)} ${r2(lw * 0.8)}`} />;
  const { s } = routeAt(route, isIdle(win) ? 0 : win.p);
  const run = { strokeDasharray: `${r2(route.len)} ${r2(route.len + 1)}`, strokeDashoffset: r2(route.len - s), style: { transition: tweenOf(snap, "stroke-dashoffset") } };
  const last = route.pts[route.pts.length - 1];
  const bar = (x: number, y: number) => `M${r2(x)} ${r2(y - lw)}V${r2(y + lw)}`;
  return (
    <>
      <path {...shared} stroke={ink} strokeWidth={r2(lw)} />
      <path {...shared} stroke={spec.bg} strokeWidth={r2(lw - 3.2)} />
      <path {...shared} stroke={ink} strokeWidth={r2(lw)} {...run} />
      {striped && <path {...shared} stroke={spec.bg} strokeWidth={r2(Math.max(1.6, lw * 0.22))} {...run} />}
      <path d={bar(route.pts[0].x, route.pts[0].y) + bar(last.x, last.y)} stroke={ink} strokeWidth={r2(Math.max(3, lw * 0.5))} />
    </>
  );
}

/** Station dots at 25, 50 and 75, leaving out one an interchange already covers. */
function Stations({ route, marks, ink, lw, spec }: { route: Route; marks: Marks; ink: string; lw: number; spec: ThemeSpec }) {
  const run = route.pts[route.pts.length - 1].x - route.pts[0].x;
  return (
    <>
      {[25, 50, 75].map((p) => {
        if ([marks.wa, marks.ca].some((m) => (Math.abs(m - p) / 100) * run < lw * 1.5)) return null;
        const at = routeAt(route, p);
        // A dot on a bend reads as a kink, so only level track carries stations.
        if (Math.abs(routeAt(route, p - 1).y - routeAt(route, p + 1).y) > 0.01) return null;
        return <circle key={p} cx={r2(at.x)} cy={r2(at.y)} r={r2(lw * 0.36)} fill={spec.bg} stroke={ink} strokeWidth={1.25} />;
      })}
    </>
  );
}

/** The even-pace pointer, its tip at 0,0. */
const POINTER = "M-5.5 -9H5.5L0 0Z";

const interchangeR = (lw: number) => lw * 0.5 + 3;

function Interchange({ x, y, lw, crit, ink, spec }: { x: number; y: number; lw: number; crit: boolean; ink: string; spec: ThemeSpec }) {
  const r = interchangeR(lw);
  return (
    <>
      <circle cx={r2(x)} cy={r2(y)} r={r2(r)} fill={spec.bg} stroke={ink} strokeWidth={2.2} />
      {crit && <circle cx={r2(x)} cy={r2(y)} r={r2(Math.max(2, r * 0.42))} fill={ink} />}
    </>
  );
}

/** The train, riding the track by `offset-path` so it turns with every bend. */
function Train({ route, win, muted, lw, spec, ambient, snap }: { route: Route; win: DeviceWindow; muted: boolean; lw: number; spec: ThemeSpec; ambient: Ambient; snap: boolean }) {
  const h = lw + 6;
  const w = 2 * trainHalf(lw);
  const { s } = routeAt(route, win.p);
  const fill = muted ? spec.dim : win.lv === "ok" ? spec.text : levelColor(spec, win.lv);
  const pane = { y: r2(-h * 0.2), width: r2(w * 0.2), height: r2(h * 0.4), rx: 1, fill: spec.bg };
  return (
    <g style={{ offsetPath: `path("${route.d}")`, offsetDistance: `${r2(s)}px`, offsetRotate: "auto", transition: tweenOf(snap, "offset-distance") }}>
      {!muted && win.lv === "crit" && ambient !== "off" && (
        <rect x={r2(-w / 2 - 6)} y={r2(-h / 2 - 6)} width={r2(w + 12)} height={r2(h + 12)} rx={r2(h * 0.6)} fill={spec.crit} opacity={0.3} style={pulseStyle(PULSE, { ambient, snap })} />
      )}
      <rect x={r2(-w / 2 - 2)} y={r2(-h / 2 - 2)} width={r2(w + 4)} height={r2(h + 4)} rx={r2(h * 0.38)} fill={spec.bg} />
      <rect x={r2(-w / 2)} y={r2(-h / 2)} width={r2(w)} height={r2(h)} rx={r2(h * 0.3)} fill={fill} />
      <rect x={r2(-w * 0.34)} {...pane} />
      <rect x={r2(-w * 0.1)} {...pane} />
      <rect x={r2(w * 0.14)} {...pane} />
    </g>
  );
}

/** The two shaded zones past warn and past crit. */
function Zones({ band, marks, spec }: { band: Box; marks: Marks; spec: ThemeSpec }) {
  const at = (p: number) => band.x + (band.w * p) / 100;
  if (marks.ca <= marks.wa) return null;
  return (
    <>
      <rect x={r2(at(marks.wa))} y={r2(band.y)} width={r2(at(marks.ca) - at(marks.wa))} height={r2(band.h)} fill={spec.panel} />
      <rect x={r2(at(marks.ca))} y={r2(band.y)} width={r2(at(100) - at(marks.ca))} height={r2(band.h)} fill={between(spec.line, spec.panel)} />
    </>
  );
}

/** When the window ends, beside the terminus. */
function EndLabel({ win, x, y, spec, muted }: { win: DeviceWindow; x: number; y: number; spec: ThemeSpec; muted: boolean }) {
  const end = endWords(win);
  if (!end) return null;
  const quiet = groundInk(spec);
  return (
    <>
      <text x={r2(x)} y={r2(y - 3)} fill={quiet} fontSize={11}>
        {end.lead}
      </text>
      <text x={r2(x)} y={r2(y + 11)} fill={muted ? quiet : spec.text} fontSize={13} fontWeight={600} style={{ fontVariantNumeric: "tabular-nums" }}>
        {fitLine(end.value, 60, 13)}
      </text>
    </>
  );
}

const winOf = (feed: DeviceFeed) => dialWindow(feed) ?? orderedWindows(feed)[0] ?? null;

type MapProps = { feeds: readonly DeviceFeed[]; layout: TransitLayout; spec: ThemeSpec; width: number; height: number; offline: boolean; ambient: Ambient; snap: boolean };

/** All the track, under the labels: zones, lines, corridors, stations, then trains over everything. */
function CityMapImpl({ feeds, layout, spec, width, height, offline, ambient, snap }: MapProps) {
  const inks = lineInks(spec);
  const { lines, lw, groups, x0, x1 } = layout;
  const quiet = groundInk(spec);
  const xAt = (p: number) => x0 + ((x1 - x0) * p) / 100;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${r2(width)} ${r2(height)}`} aria-hidden="true" style={{ position: "absolute", left: 0, top: 0, display: "block", fontFamily: SANS }}>
      {groups.map((g) => {
        const own = feeds.slice(g.first, g.first + g.count).map(marksOf);
        const agree = own.every((m) => m.wa === own[0].wa && m.ca === own[0].ca);
        const names: [number, string][] = agree ? [[25, "25%"], [50, "50%"], [own[0].wa, `Warn ${own[0].wa}%`]] : [[25, "25%"], [50, "50%"], [75, "75%"]];
        let edge = -Infinity;
        return (
          <g key={g.first}>
            {agree && <Zones band={g.band} marks={own[0]} spec={spec} />}
            {g.scaleY !== null &&
              names.map(([p, full], j) => {
                // Room for the mark's figure as well as its name, or the name alone.
                const roomy = !(agree && j === 2) || xAt(p) + interchangeR(lw) - textW(full, 11) >= edge + 4;
                const text = roomy ? full : "Warn";
                const half = textW(text, 11) / 2;
                // The lines may part just past the warn mark, so its label ends there instead of straddling it.
                const x = agree && j === 2 ? xAt(p) + interchangeR(lw) - half : xAt(p);
                if (x - half < edge + 4) return null;
                edge = x + half;
                return (
                  <text key={text} x={r2(x)} y={r2(g.scaleY!)} textAnchor="middle" fill={quiet} fontSize={11}>
                    {text}
                  </text>
                );
              })}
          </g>
        );
      })}
      {feeds.map((feed, i) => (
        <Track key={feed.id} route={lines[i].route} win={winOf(feed)} ink={isMuted(feed, offline) ? spec.dim : inks[i % 4]} lw={lw} striped={i >= 4} spec={spec} snap={snap} />
      ))}
      {feeds.map((feed, i) => {
        const next = feeds[i + 1];
        if (!next || lines[i + 1].group !== lines[i].group || feed.w.length === 0 || next.w.length === 0) return null;
        const [a, b] = [marksOf(feed), marksOf(next)];
        const ink = isMuted(feed, offline) && isMuted(next, offline) ? spec.dim : spec.text;
        const shared = (["wa", "ca"] as const).filter((k) => a[k] === b[k]);
        const d = shared.map((k) => `M${r2(xAt(a[k]))} ${r2(routeAt(lines[i].route, a[k]).y)}V${r2(routeAt(lines[i + 1].route, a[k]).y)}`).join("");
        return (
          d && (
            <g key={feed.id}>
              <path d={d} stroke={ink} strokeWidth={6.5} />
              <path d={d} stroke={spec.bg} strokeWidth={2.6} />
            </g>
          )
        );
      })}
      {feeds.map((feed, i) => {
        if (feed.w.length === 0) return null;
        const m = marksOf(feed);
        const muted = isMuted(feed, offline);
        return (
          <g key={feed.id}>
            <Stations route={lines[i].route} marks={m} ink={muted ? spec.dim : inks[i % 4]} lw={lw} spec={spec} />
            {(["wa", "ca"] as const).map((k) => (
              <Interchange key={k} {...routeAt(lines[i].route, m[k])} lw={lw} crit={k === "ca"} ink={muted ? spec.dim : spec.text} spec={spec} />
            ))}
          </g>
        );
      })}
      {feeds.map((feed, i) => {
        const win = dialWindow(feed);
        return win ? <Train key={feed.id} route={lines[i].route} win={win} muted={isMuted(feed, offline)} lw={lw} spec={spec} ambient={ambient} snap={snap} /> : null;
      })}
    </svg>
  );
}
const CityMap = memo(CityMapImpl);

const bulletRoom = (bullet: number) => bullet * 2.36 + 9;

type StripProps = { feed: DeviceFeed; index: number; layout: TransitLayout; namePx: number; spec: ThemeSpec; offline: boolean; onOpen: (id: string) => void };

/** A plan's labels, and the strip that opens it. */
function StripImpl({ feed, index, layout, namePx, spec, offline, onOpen }: StripProps) {
  const { hit, label, plate, end } = layout.lines[index];
  const { bullet, noteSize } = layout;
  const muted = isMuted(feed, offline);
  const win = winOf(feed);
  const ink = muted ? spec.dim : lineInks(spec)[index % 4];
  const ly = label.y - hit.y;
  const textX = bulletRoom(bullet);
  const room = label.w - textX;
  const nameSize = shrinkTo(feed.n, room, namePx, Math.max(12, layout.nameSize * 0.72), 1.08);
  const notes = packNotes(feedNotes(feed, false), room, noteSize, layout.noteLines);
  const step = noteSize * 1.35;
  const blockH = layout.nameSize + notes.length * step;
  const nameY = ly + (label.h - blockH) / 2 + layout.nameSize * 0.86;
  return (
    <button type="button" aria-label={spokenFeed(feed, muted || !win ? "" : paceWords(win), offline)} onClick={() => onOpen(feed.id)} style={{ ...BARE_BUTTON, left: hit.x, top: hit.y, width: hit.w, height: hit.h }}>
      <svg width={hit.w} height={hit.h} viewBox={`0 0 ${r2(hit.w)} ${r2(hit.h)}`} aria-hidden="true" style={{ display: "block", fontFamily: SANS }}>
        <g transform={`translate(${r2(bullet * 1.18 + 1)} ${r2(nameY - layout.nameSize * 0.35)})`}>
          <Bullet index={index} r={bullet} ink={ink} spec={spec} />
        </g>
        <text x={r2(textX)} y={r2(nameY)} fill={feedState(feed) === "waiting" || offline ? groundInk(spec) : spec.text} fontSize={r2(nameSize)} fontWeight={700}>
          {fitLine(feed.n, room, nameSize, 1.08)}
        </text>
        {notes.map((line, i) => (
          <NoteLine key={i} notes={line} x={textX} y={nameY + step * (i + 1)} size={noteSize} spec={spec} offline={offline} fontFamily={SANS} />
        ))}
        {win && <EndLabel win={win} x={end.x} y={end.y - hit.y} spec={spec} muted={muted} />}
        <PercentPlate win={win} spec={spec} muted={muted} x={plate.x + plate.w} align="r" cy={plate.y - hit.y + plate.h / 2} digits={layout.digits} maxW={plate.w} fontFamily={SANS} />
      </svg>
    </button>
  );
}
const Strip = memo(StripImpl, sameCellProps);

type SingleProps = { feed: DeviceFeed; index: number; spec: ThemeSpec; width: number; height: number; offline: boolean; ambient: Ambient; snap: boolean; onClose?: () => void };

/** One plan's strip map: a line per window, worst first, with its stations named. */
export function TransitSingleView({ feed, index, spec, width, height, offline, ambient, snap, onClose }: SingleProps) {
  const wins = orderedWindows(feed);
  const L = transitSingle(width, height, wins.length);
  const { head, lw, noteSize } = L;
  const muted = isMuted(feed, offline);
  const state = feedState(feed);
  const quiet = groundInk(spec);
  const ink = muted ? spec.dim : lineInks(spec)[index % 4];
  const marks = marksOf(feed);
  const bullet = L.nameSize * 0.6;
  const nameX = bullet * 2.36 + 11;
  const backW = onClose ? BACK_HINT_W + 12 : 0;
  const nameRoom = head.w - nameX - backW;
  const nameSize = shrinkTo(feed.n, nameRoom, L.nameSize, 15, 1.08);
  const nameY = head.y + L.nameSize * 0.9;
  const headNotes: Note[] = state ? feedNotes(feed, false).slice(0, 1) : [...(feed.eta ? [{ text: etaWords(feed.eta), tone: "warn" } as Note] : []), { text: `Warns at ${marks.wa}%, critical at ${marks.ca}%`, tone: "quiet" }];
  const headLine = packNotes(headNotes, head.w - nameX, 13, 1);
  const body = (
    <svg width={width} height={height} viewBox={`0 0 ${r2(width)} ${r2(height)}`} aria-hidden="true" style={{ display: "block", fontFamily: SANS }}>
      <g transform={`translate(${r2(bullet * 1.18 + 1)} ${r2(nameY - L.nameSize * 0.35)})`}>
        <Bullet index={index} r={bullet} ink={ink} spec={spec} />
      </g>
      <text x={r2(nameX)} y={r2(nameY)} fill={state === "waiting" || offline ? quiet : spec.text} fontSize={r2(nameSize)} fontWeight={700}>
        {fitLine(feed.n, nameRoom, nameSize, 1.08)}
      </text>
      {onClose && <BackHint x={width - BACK_HINT_W} y={head.y + 14} spec={spec} fontFamily={SANS} />}
      {headLine[0] && <NoteLine notes={headLine[0]} x={nameX} y={nameY + 18} size={13} spec={spec} offline={offline} fontFamily={SANS} />}
      {L.rows.map((row, i) => {
        const win = wins[i] ?? null;
        const { route, label, plate, end, box } = row;
        const x0 = route.pts[0].x;
        const run = route.pts[route.pts.length - 1].x - x0;
        const y = end.y;
        const idle = win !== null && isIdle(win);
        const clock = win && !idle ? windowClock(win) : null;
        const pace = win && !state ? paceWords(win) : "";
        const lines: Note[] = [];
        // The pace line carries the pointer drawn above the track, so one explains the other.
        const paced = pace !== "" && clock !== null;
        if (idle) lines.push({ text: "No session running", tone: "quiet" });
        if (paced) lines.push({ text: pace.charAt(0).toUpperCase() + pace.slice(1), tone: "quiet" });
        if (win?.d && win.k !== "BAL") lines.push({ text: `${win.d} spent`, tone: "quiet" });
        const size = clamp(label.h * 0.24, 15, 23);
        const step = noteSize * 1.35;
        const packed = lines.flatMap((line) => packNotes([line], label.w - (paced ? 16 : 0), noteSize, 1)).slice(0, 2);
        const top = label.y + (label.h - size - packed.length * step) / 2 + size * 0.86;
        const under = y + lw / 2 + 17;
        // Numbers under the track: the marks first, then the quarters that still have room.
        const taken: [number, number][] = [];
        const names = [marks.wa, marks.ca, 50, 25, 75, 100].filter((p, j, all) => {
          if (all.indexOf(p) !== j) return false;
          const half = textW(`${p}%`, 12) / 2 + 3;
          const x = x0 + (run * p) / 100;
          if (taken.some(([a, b]) => x - half < b && x + half > a)) return false;
          taken.push([x - half, x + half]);
          return true;
        });
        const words: [number, string][] = [[marks.wa, "Warn"], [marks.ca, "Critical"]];
        return (
          <g key={i}>
            {i > 0 && <path d={`M0 ${r2(box.y + 0.5)}H${r2(width)}`} stroke={spec.line} strokeWidth={1} />}
            {win && (
              <text x={0} y={r2(top)} fill={muted ? quiet : spec.text} fontSize={r2(size)} fontWeight={600}>
                {windowNoun(win.k)}
              </text>
            )}
            {packed.map((line, j) => (
              <NoteLine key={j} notes={line} x={paced && j === 0 ? 16 : 0} y={top + step * (j + 1)} size={noteSize} spec={spec} offline={offline} fontFamily={SANS} />
            ))}
            {paced && <path d={POINTER} transform={`translate(5.5 ${r2(top + step - noteSize * 0.02)})`} fill={muted ? spec.dim : spec.accent} />}
            <Track route={route} win={win} ink={ink} lw={lw} striped={index >= 4} spec={spec} snap={snap} />
            {win && (
              <>
                <Stations route={route} marks={marks} ink={ink} lw={lw} spec={spec} />
                <Interchange {...routeAt(route, marks.wa)} lw={lw} crit={false} ink={muted ? spec.dim : spec.text} spec={spec} />
                <Interchange {...routeAt(route, marks.ca)} lw={lw} crit ink={muted ? spec.dim : spec.text} spec={spec} />
                {names.map((p) => (
                  <text key={p} x={r2(x0 + (run * p) / 100)} y={r2(under)} textAnchor="middle" fill={quiet} fontSize={12} style={{ fontVariantNumeric: "tabular-nums" }}>
                    {p}%
                  </text>
                ))}
                {(marks.ca - marks.wa) / 100 * run > (textW("Warn", 12) + textW("Critical", 12)) / 2 + 4 &&
                  words.map(([p, text]) => (
                    <text key={text} x={r2(x0 + (run * p) / 100)} y={r2(y - lw / 2 - 18)} textAnchor="middle" fill={quiet} fontSize={12}>
                      {text}
                    </text>
                  ))}
                {clock && (
                  <g style={{ transform: `translate(${r2(x0 + run * clock.share)}px, ${r2(routeAt(route, clock.share * 100).y - lw / 2 - 5)}px)`, transition: tweenOf(snap, "transform") }}>
                    <path d={POINTER} fill={muted ? spec.dim : spec.accent} stroke={spec.bg} strokeWidth={1.5} paintOrder="stroke" />
                  </g>
                )}
                {!idle && <Train route={route} win={win} muted={muted} lw={lw} spec={spec} ambient={ambient} snap={snap} />}
                <EndLabel win={win} x={end.x} y={end.y} spec={spec} muted={muted} />
              </>
            )}
            <PercentPlate win={win} spec={spec} muted={muted} x={plate.x + plate.w} align="r" cy={plate.y + plate.h / 2} digits={L.digits} maxW={plate.w} fontFamily={SANS} />
          </g>
        );
      })}
    </svg>
  );
  const spoken = spokenFeed(feed, muted || !wins[0] ? "" : paceWords(wins[0]), offline);
  if (!onClose) {
    return (
      <div role="img" aria-label={spoken} style={{ position: "absolute", left: 0, top: 0, width, height }}>
        {body}
      </div>
    );
  }
  return (
    <button type="button" aria-label={`${spoken}. Tap to go back to all plans`} onClick={onClose} style={{ ...BARE_BUTTON, left: 0, top: 0, width, height }}>
      {body}
    </button>
  );
}

export function TransitFace({ feeds: polled, spec, width, height, offline, ambient, motion }: FaceProps) {
  const feeds = useStableFeeds(polled);
  const { selected, open, close } = useFeedSelection(feeds);
  const rootRef = useTweenDelay<HTMLDivElement>(motion);
  const markKey = feeds.map((f) => `${marksOf(f).wa}:${marksOf(f).ca}`).join();
  const layout = useMemo(() => {
    const marks = markKey ? markKey.split(",").map((m) => ({ wa: Number(m.split(":")[0]), ca: Number(m.split(":")[1]) })) : [];
    return marks.length ? transitLayout(width, height, marks) : null;
  }, [width, height, markKey]);
  const namePx = layout ? sharedSize(feeds.map((f) => f.n), layout.lines[0].label.w - bulletRoom(layout.bullet), layout.nameSize, 1.08) : 0;
  // With one plan there is nothing to choose between, so its strip map is the view.
  const only = feeds.length === 1 ? feeds[0] : null;
  const shown = only ?? selected;
  return (
    <div ref={rootRef} style={{ position: "relative", width, height, overflow: "hidden", fontFamily: SANS, color: spec.text }}>
      {ambient === "live" && !motion.snap && <style>{KEYFRAMES}</style>}
      {shown ? (
        <TransitSingleView feed={shown} index={feeds.indexOf(shown)} spec={spec} width={width} height={height} offline={offline} ambient={ambient} snap={motion.snap} onClose={only ? undefined : close} />
      ) : (
        layout && (
          <>
            <CityMap feeds={feeds} layout={layout} spec={spec} width={width} height={height} offline={offline} ambient={ambient} snap={motion.snap} />
            {feeds.map((feed, i) => (
              <Strip key={feed.id} feed={feed} index={i} layout={layout} namePx={namePx} spec={spec} offline={offline} onOpen={open} />
            ))}
          </>
        )
      )}
    </div>
  );
}
