/**
 * Orrery: an engraved astronomical instrument. Every plan is a planet on one
 * shared dial, so pace can be seen without reading a number: ink behind its
 * planet is under pace, ink past it is over. What each mark means is written
 * out at the top of src/lib/faces/orrery-layout.ts.
 *
 * Multi view: the dial, and a key that pairs each plan's mark with its percent.
 * Single view (tap a plan in the key, or its ring): one ring per window.
 */

"use client";

import { memo, useMemo, type MouseEvent } from "react";
import { BARE_BUTTON, groundInk, sameCellProps, tweenOf, useFeedSelection, useTweenDelay } from "@/components/faces/meridian-tessera-shared";
import { BACK_HINT_W, BackHint, isMuted, NoteLine, PercentPlate, pulseStyle, spokenFeed, useStableFeeds, windowInk } from "@/components/faces/orrery-transit-shared";
import type { FaceProps } from "@/components/faces/types";
import { arcPath, clamp, orderedWindows, polar, r2 } from "@/lib/faces/meridian-layout";
import { orreryLayout, orrerySingle, ringAt, type OrreryDial, type OrreryKey } from "@/lib/faces/orrery-layout";
import { DEFAULT_CA, DEFAULT_WA, endWords, etaWords, feedNotes, fitLine, inkOver, packNotes, paceWords, sharedSize, shrinkTo, textW, windowClock, windowNoun, type Note } from "@/lib/faces/reading";
import type { Ambient } from "@/lib/phone-chrome";
import type { ThemeSpec } from "@/lib/theme";
import { dialWindow, etaTone, feedState, isIdle } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, "Noto Serif", Georgia, "Times New Roman", serif';
const BREATHE = "orrery-breathe";
const KEYFRAMES = `@keyframes ${BREATHE}{from{opacity:.08}to{opacity:.3}}`;

/**
 * The eight planet marks, unit radius: told apart by engraving, not colour.
 * `ground` is what shows through the open ones.
 */
function Mark({ kind, r, ink, ground }: { kind: number; r: number; ink: string; ground: string }) {
  const sw = Math.max(1.4, r * 0.24);
  const open = <circle r={r2(r - sw / 2)} fill={ground} stroke={ink} strokeWidth={r2(sw)} />;
  const k = r2(r);
  switch (kind % 8) {
    case 0:
      return <circle r={k} fill={ink} />;
    case 1:
      return open;
    case 2: // half lit
      return (
        <>
          {open}
          <path d={`M0 ${-k}A${k} ${k} 0 0 1 0 ${k}Z`} fill={ink} />
        </>
      );
    case 3: // ringed
      return (
        <>
          <circle r={r2(r * 0.62)} fill={ink} />
          <path d={`M${r2(-r * 1.25)} ${r2(r * 0.42)}L${r2(r * 1.25)} ${r2(-r * 0.42)}`} stroke={ink} strokeWidth={r2(sw)} strokeLinecap="round" />
        </>
      );
    case 4: // centred dot
      return (
        <>
          {open}
          <circle r={r2(r * 0.32)} fill={ink} />
        </>
      );
    case 5: // four-point star
      return <path d={`M0 ${r2(-r * 1.2)}L${r2(r * 0.36)} ${r2(-r * 0.36)}L${r2(r * 1.2)} 0L${r2(r * 0.36)} ${r2(r * 0.36)}L0 ${r2(r * 1.2)}L${r2(-r * 0.36)} ${r2(r * 0.36)}L${r2(-r * 1.2)} 0L${r2(-r * 0.36)} ${r2(-r * 0.36)}Z`} fill={ink} />;
    case 6: // crossed
      return (
        <>
          {open}
          <path d={`M0 ${-k}V${k}M${-k} 0H${k}`} stroke={ink} strokeWidth={r2(sw * 0.8)} />
        </>
      );
    default: // crescent
      return <path d={`M${r2(r * 0.45)} ${r2(-r * 0.89)}A${k} ${k} 0 1 0 ${r2(r * 0.45)} ${r2(r * 0.89)}A${r2(r * 0.95)} ${r2(r * 0.95)} 0 0 1 ${r2(r * 0.45)} ${r2(-r * 0.89)}Z`} fill={ink} />;
  }
}

/** The graduated bezel: a hundred divisions, tens longer, quarters numbered, and the reset index at the top. */
function BezelImpl({ dial, spec }: { dial: OrreryDial; spec: ThemeSpec }) {
  const { cx, cy, R, band } = dial;
  const ri = R - band;
  const minor: string[] = [];
  const major: string[] = [];
  const step = R < 90 ? 5 : R < 130 ? 2 : 1;
  for (let i = 0; i < 100; i += step) {
    if (i % 25 === 0) continue;
    const big = i % 10 === 0;
    // Leave room for the engraved numbers at the quarters.
    if (!big && Math.min(i % 25, 25 - (i % 25)) * 0.0628 * R < 11) continue;
    const [x0, y0] = polar(cx, cy, ri, i * 3.6);
    const [x1, y1] = polar(cx, cy, ri + band * (big ? 0.72 : 0.38), i * 3.6);
    (big ? major : minor).push(`M${x0} ${y0}L${x1} ${y1}`);
  }
  const size = clamp(band * 0.8, 11, 16);
  const ink = groundInk(spec);
  const mid = R - band / 2;
  const tip = band * 0.62;
  return (
    <g>
      <circle cx={r2(cx)} cy={r2(cy)} r={r2(R - 0.5)} fill="none" stroke={spec.dim} strokeWidth={1} />
      <circle cx={r2(cx)} cy={r2(cy)} r={r2(ri)} fill="none" stroke={spec.dim} strokeWidth={1} />
      <path d={minor.join("")} stroke={spec.dim} strokeWidth={0.75} opacity={0.75} />
      <path d={major.join("")} stroke={spec.dim} strokeWidth={1.25} />
      {[
        ["25", mid, 0],
        ["50", 0, mid],
        ["75", -mid, 0],
      ].map(([text, dx, dy]) => (
        <text key={text} x={r2(cx + Number(dx))} y={r2(cy + Number(dy) + size * 0.34)} textAnchor="middle" fill={ink} fontSize={r2(size)} style={{ fontVariantNumeric: "lining-nums" }}>
          {text}
        </text>
      ))}
      <path d={`M${r2(cx - tip * 0.62)} ${r2(cy - R + 1)}H${r2(cx + tip * 0.62)}L${r2(cx)} ${r2(cy - R + 1 + tip * 1.3)}Z`} fill={spec.accent} />
    </g>
  );
}
const Bezel = memo(BezelImpl);

type RingProps = {
  dial: OrreryDial;
  index: number;
  win: DeviceWindow | null;
  wa: number;
  ca: number;
  muted: boolean;
  spec: ThemeSpec;
  ambient: Ambient;
  snap: boolean;
  /** The planet: one of the marks, or a window code lettered on a disc. */
  mark: number | string;
};

/** One orbit: the ring, its threshold hairlines, the ink, and the planet over everything. */
function OrbitImpl({ dial, index, win, wa, ca, muted, spec, ambient, snap, mark }: RingProps) {
  const { cx, cy, planet, ink, swell, hub, pitch } = dial;
  const r = dial.rings[index];
  const live = win !== null && !isIdle(win);
  if (!live) {
    return <circle cx={r2(cx)} cy={r2(cy)} r={r2(r)} fill="none" stroke={spec.dim} strokeWidth={1.25} strokeDasharray="2 6" opacity={0.8} />;
  }
  const p = clamp(win.p, 0, 100);
  const color = windowInk(spec, win, muted);
  const clock = windowClock(win);
  const at = clock ? clock.share * 100 : null;
  const over = at === null ? 0 : Math.max(0, p - at);
  const turn = tweenOf(snap, "transform");
  const origin = `${r2(cx)}px ${r2(cy)}px`;
  const cross = (v: number, half: number) => {
    const [x0, y0] = polar(cx, cy, r - half, v * 3.6);
    const [x1, y1] = polar(cx, cy, r + half, v * 3.6);
    return `M${x0} ${y0}L${x1} ${y1}`;
  };
  const half = Math.min(pitch * 0.34, 9);
  const pair = 90 / (Math.PI * r); // the crit pair stands 5 px apart, in points of the circle
  const lettered = typeof mark === "string";
  const body = lettered ? Math.max(planet, textW(mark, 12) / 2 + 4) : planet;
  const deg = (at ?? 0) * 3.6;
  const markInk = muted ? spec.dim : spec.text;
  return (
    <g>
      <circle cx={r2(cx)} cy={r2(cy)} r={r2(r)} fill="none" stroke={spec.line} strokeWidth={1} />
      {at !== null && (
        <g style={{ transform: `rotate(${r2(deg)}deg)`, transformOrigin: origin, transition: turn }}>
          <path d={`M${r2(cx)} ${r2(cy - Math.min(hub, r) * 0.5)}V${r2(cy - r)}`} stroke={spec.line} strokeWidth={1} />
        </g>
      )}
      <path d={cross(clamp(wa, 0, 100), half) + cross(clamp(ca, 0, 100) - pair, half) + cross(clamp(ca, 0, 100) + pair, half)} stroke={spec.dim} strokeWidth={1} />
      {!muted && win.lv === "crit" && ambient !== "off" && (
        <circle cx={r2(cx)} cy={r2(cy)} r={r2(r)} fill="none" stroke={spec.crit} strokeWidth={r2(Math.min(pitch * 0.62, swell + 9))} opacity={0.16} style={pulseStyle(BREATHE, { ambient, snap })} />
      )}
      {at !== null && at - p > 0.5 && <path d={arcPath(cx, cy, r, p * 3.6, Math.min(at * 3.6, p * 3.6 + 359.5))} fill="none" stroke={muted ? spec.dim : spec.accent} strokeWidth={2} strokeLinecap="round" strokeDasharray="0.1 5" />}
      <circle
        cx={r2(cx)}
        cy={r2(cy)}
        r={r2(r)}
        fill="none"
        stroke={color}
        strokeWidth={r2(ink)}
        pathLength={100}
        strokeDasharray="100 100"
        strokeDashoffset={r2(100 - p)}
        transform={`rotate(-90 ${r2(cx)} ${r2(cy)})`}
        style={{ transition: tweenOf(snap, "stroke-dashoffset", "stroke") }}
      />
      {at !== null && (
        <circle
          cx={r2(cx)}
          cy={r2(cy)}
          r={r2(r)}
          fill="none"
          stroke={color}
          strokeWidth={r2(swell)}
          pathLength={100}
          style={{
            strokeDasharray: `${r2(over)} 200`,
            opacity: over > 0.5 ? 1 : 0,
            transform: `rotate(${r2(deg - 90)}deg)`,
            transformOrigin: origin,
            transition: tweenOf(snap, "stroke-dasharray", "transform", "stroke"),
          }}
        />
      )}
      {at === null && p > 0 && (
        <g style={{ transform: `rotate(${r2(p * 3.6)}deg)`, transformOrigin: origin, transition: turn }}>
          <path d={`M${r2(cx)} ${r2(cy - r - half)}V${r2(cy - r + half)}`} stroke={color} strokeWidth={r2(Math.max(2.5, ink))} />
        </g>
      )}
      {at !== null && (
        <g style={{ transform: `translate(${r2(cx)}px, ${r2(cy)}px) rotate(${r2(deg)}deg) translate(0px, ${r2(-r)}px) rotate(${r2(-deg)}deg)`, transition: turn }}>
          <circle r={r2(body + 2)} fill={spec.bg} />
          {lettered ? (
            <>
              <circle r={r2(body)} fill={markInk} />
              <text y={4.2} textAnchor="middle" fill={inkOver(spec, markInk)} fontSize={12} fontWeight={700}>
                {mark}
              </text>
            </>
          ) : (
            <Mark kind={mark} r={body} ink={markInk} ground={spec.bg} />
          )}
        </g>
      )}
    </g>
  );
}
const Orbit = memo(OrbitImpl);

/** The sun the arms turn on: a small rayed boss, sized to what the rings leave. */
function SunImpl({ dial, spec }: { dial: OrreryDial; spec: ThemeSpec }) {
  const r = clamp(dial.hub * 0.5, 4, dial.R * 0.13);
  const rays: string[] = [];
  for (let i = 0; i < 16; i += 1) {
    const [x0, y0] = polar(dial.cx, dial.cy, r * 0.62, i * 22.5);
    const [x1, y1] = polar(dial.cx, dial.cy, r * (i % 2 ? 0.84 : 1.12), i * 22.5);
    rays.push(`M${x0} ${y0}L${x1} ${y1}`);
  }
  return (
    <g>
      <path d={rays.join("")} stroke={spec.dim} strokeWidth={1.2} strokeLinecap="round" />
      <circle cx={r2(dial.cx)} cy={r2(dial.cy)} r={r2(r * 0.45)} fill={spec.dim} />
    </g>
  );
}
const Sun = memo(SunImpl);

const markRoom = (key: OrreryKey) => 2 * key.mark + 8;
const keyNameRoom = (key: OrreryKey) => (key.mode === "row" ? key.cells[0].w * 0.56 - 8 : key.cells[0].w) - markRoom(key);

type KeyCellProps = {
  feed: DeviceFeed;
  index: number;
  layout: OrreryKey;
  spec: ThemeSpec;
  offline: boolean;
  /** The size the key's names share. */
  namePx: number;
  /** Hairline above: not on a column's first cell. */
  rule: boolean;
  onOpen: (id: string) => void;
};

function KeyCellImpl({ feed, index, layout, namePx, spec, offline, rule, onOpen }: KeyCellProps) {
  const { mode, mark, noteSize, digits } = layout;
  const cell = layout.cells[index];
  const { w, h } = cell;
  const muted = isMuted(feed, offline);
  const waiting = feedState(feed) === "waiting";
  const dial = dialWindow(feed) ?? orderedWindows(feed)[0] ?? null;
  const row = mode === "row";
  const corner = mode === "corner";
  const textX = markRoom(layout);
  const plateRoom = row ? w * 0.44 : corner ? w * 0.46 : w;
  const nameRoom = keyNameRoom(layout);
  const nameSize = shrinkTo(feed.n, nameRoom, namePx, Math.max(12, layout.nameSize * 0.72), 1.04);
  const noteRoom = row ? nameRoom : corner ? w - plateRoom - 8 : w - 2;
  const notes = packNotes(feedNotes(feed, true), noteRoom, noteSize, layout.lines);
  const noteStep = noteSize * 1.35;
  const blockH = row ? layout.nameSize * 1.1 + notes.length * noteStep : 0;
  const nameY = row ? (h - blockH) / 2 + layout.nameSize * 0.86 : 6 + layout.nameSize * 0.9;
  const noteY = row ? nameY + noteStep * 0.98 + 1 : corner ? (nameY + h - (notes.length - 1) * noteStep + noteSize * 0.8) / 2 : h - 7 - (notes.length - 1) * noteStep;
  const plateY = row ? h / 2 : corner ? (nameY + h) / 2 + 1 : (nameY + noteY - noteSize + layout.nameSize * 0.25) / 2;
  const nameInk = waiting || offline ? groundInk(spec) : spec.text;
  return (
    <button type="button" aria-label={spokenFeed(feed, muted || !dial ? "" : paceWords(dial), offline)} onClick={() => onOpen(feed.id)} style={{ ...BARE_BUTTON, left: cell.x, top: cell.y, width: w, height: h }}>
      <svg width={w} height={h} viewBox={`0 0 ${r2(w)} ${r2(h)}`} aria-hidden="true" style={{ display: "block", fontFamily: SERIF }}>
        {rule && <path d={`M0 0.5H${r2(w)}`} stroke={spec.line} strokeWidth={1} />}
        <g transform={`translate(${r2(mark + 1)} ${r2(nameY - layout.nameSize * 0.33)})`}>
          <Mark kind={index} r={mark * 0.86} ink={muted ? spec.dim : spec.text} ground={spec.bg} />
        </g>
        <text x={r2(textX)} y={r2(nameY)} fill={nameInk} fontSize={r2(nameSize)} letterSpacing="0.02em">
          {fitLine(feed.n, nameRoom, nameSize, 1.04)}
        </text>
        {notes.map((line, i) => (
          <NoteLine key={i} notes={line} x={row ? textX : 1} y={noteY + i * noteStep} size={noteSize} spec={spec} offline={offline} fontFamily={SERIF} />
        ))}
        <PercentPlate win={dial} spec={spec} muted={muted} x={mode === "stack" ? 1 : w - 1} align={mode === "stack" ? "l" : "r"} cy={plateY} digits={digits} maxW={plateRoom} fontFamily={SERIF} />
      </svg>
    </button>
  );
}
const KeyCell = memo(KeyCellImpl, sameCellProps);

type SingleProps = { feed: DeviceFeed; index: number; spec: ThemeSpec; width: number; height: number; offline: boolean; ambient: Ambient; snap: boolean; onClose?: () => void };

/** One plan: a ring per window, worst outermost, its percent in the middle and the words for every window beside it. */
export function OrrerySingleView({ feed, index, spec, width, height, offline, ambient, snap, onClose }: SingleProps) {
  const wins = orderedWindows(feed);
  const L = orrerySingle(width, height, wins.length);
  const { dial, head } = L;
  const muted = isMuted(feed, offline);
  const state = feedState(feed);
  const worst = wins[0] ?? null;
  const wa = feed.wa ?? DEFAULT_WA;
  const ca = feed.ca ?? DEFAULT_CA;
  const quiet = groundInk(spec);
  const backW = onClose ? BACK_HINT_W + 10 : 0;
  const mark = clamp(L.nameSize * 0.42, 8, 14);
  const nameX = head.x + 2 * mark + 10;
  const nameRoom = head.w - 2 * mark - 10 - backW;
  const nameSize = shrinkTo(feed.n, nameRoom, L.nameSize, 15, 1.04);
  const nameY = head.y + L.nameSize * 0.92;
  const headNotes: Note[] = state ? feedNotes(feed, false).slice(0, 1) : [...(feed.eta ? [{ text: etaWords(feed.eta), tone: etaTone(feed) } as Note] : []), { text: `Warns at ${wa}%, critical at ${ca}%`, tone: "quiet" }];
  const headLine = packNotes(headNotes, head.w, 13, 1);
  const body = (
    <svg width={width} height={height} viewBox={`0 0 ${r2(width)} ${r2(height)}`} aria-hidden="true" style={{ display: "block", fontFamily: SERIF }}>
      <Bezel dial={dial} spec={spec} />
      {wins.length === 0 ? (
        <Orbit dial={dial} index={0} win={null} wa={wa} ca={ca} muted spec={spec} ambient="off" snap={snap} mark="" />
      ) : (
        wins.map((win, i) => <Orbit key={`${win.k}-${i}`} dial={dial} index={i} win={win} wa={wa} ca={ca} muted={muted} spec={spec} ambient={ambient} snap={snap} mark={win.k} />)
      )}
      <circle cx={r2(dial.cx)} cy={r2(dial.cy)} r={r2(dial.hub * 0.86)} fill={spec.bg} stroke={spec.line} strokeWidth={1} />
      <PercentPlate win={worst} spec={spec} muted={muted} x={dial.cx} align="c" cy={dial.cy - (worst ? dial.hub * 0.1 : 0)} digits={dial.hub * 0.56} maxW={dial.hub * 1.45} fontFamily={SERIF} />
      {worst && (
        <text x={r2(dial.cx)} y={r2(dial.cy + dial.hub * 0.6)} textAnchor="middle" fill={quiet} fontSize={r2(clamp(dial.hub * 0.2, 11, 17))}>
          {windowNoun(worst.k)}
        </text>
      )}

      <g transform={`translate(${r2(head.x + mark + 1)} ${r2(nameY - L.nameSize * 0.32)})`}>
        <Mark kind={index} r={mark} ink={muted ? spec.dim : spec.text} ground={spec.bg} />
      </g>
      <text x={r2(nameX)} y={r2(nameY)} fill={state === "waiting" || offline ? quiet : spec.text} fontSize={r2(nameSize)} letterSpacing="0.02em">
        {fitLine(feed.n, nameRoom, nameSize, 1.04)}
      </text>
      {onClose && <BackHint x={head.x + head.w - BACK_HINT_W} y={head.y + 16} spec={spec} fontFamily={SERIF} />}
      {headLine[0] && <NoteLine notes={headLine[0]} x={head.x} y={nameY + 20} size={13} spec={spec} offline={offline} fontFamily={SERIF} />}

      {L.blocks.map((b, i) => {
        const win = wins[i];
        const plateRoom = b.w * 0.4;
        const room = b.w - plateRoom - 12;
        const end = endWords(win);
        const pace = state ? "" : paceWords(win);
        const lines: Note[] = [];
        if (isIdle(win)) lines.push({ text: "No session running", tone: "quiet" });
        if (end) lines.push({ text: win.k === "BAL" ? `${end.value} left` : end.value === "now" ? "Resets now" : `Resets in ${end.value}`, tone: "quiet" });
        if (pace) lines.push({ text: pace.charAt(0).toUpperCase() + pace.slice(1), tone: "quiet" });
        if (win.d && win.k !== "BAL") lines.push({ text: `${win.d} spent`, tone: "quiet" });
        const size = clamp(b.h * 0.2, 14, 21);
        const step = L.noteSize * 1.35;
        const packed = packNotes(lines, room, L.noteSize, Math.max(1, Math.floor((b.h - 10 - size * 1.15) / step)));
        const top = b.y + (b.h - size * 1.1 - packed.length * step) / 2 + size * 0.86;
        return (
          <g key={`${win.k}-${i}`}>
            <path d={`M${r2(b.x)} ${r2(b.y + 0.5)}H${r2(b.x + b.w)}`} stroke={spec.line} strokeWidth={1} />
            <text x={r2(b.x)} y={r2(top)} fill={muted ? quiet : spec.text} fontSize={r2(size)}>
              {windowNoun(win.k)}
              <tspan fill={quiet} fontSize={r2(L.noteSize)}>{`  ${win.k}`}</tspan>
            </text>
            {packed.map((line, j) => (
              <NoteLine key={j} notes={line} x={b.x} y={top + step * (j + 1)} size={L.noteSize} spec={spec} offline={offline} fontFamily={SERIF} />
            ))}
            <PercentPlate win={win} spec={spec} muted={muted} x={b.x + b.w} align="r" cy={b.y + b.h / 2} digits={L.digits} maxW={plateRoom} fontFamily={SERIF} />
          </g>
        );
      })}
    </svg>
  );
  const label = spokenFeed(feed, muted || !worst ? "" : paceWords(worst), offline);
  if (!onClose) {
    return (
      <div role="img" aria-label={label} style={{ position: "absolute", left: 0, top: 0, width, height }}>
        {body}
      </div>
    );
  }
  return (
    <button type="button" aria-label={`${label}. Tap to go back to all plans`} onClick={onClose} style={{ ...BARE_BUTTON, left: 0, top: 0, width, height }}>
      {body}
    </button>
  );
}

export function OrreryFace({ feeds: polled, spec, width, height, offline, ambient, motion }: FaceProps) {
  const feeds = useStableFeeds(polled);
  const { selected, open, close } = useFeedSelection(feeds);
  const rootRef = useTweenDelay<HTMLDivElement>(motion);
  const n = feeds.length;
  const L = useMemo(() => orreryLayout(width, height, n), [width, height, n]);
  const { dial, key } = L;
  // With one plan there is nothing to choose between, so its detail is the view.
  const only = n === 1 ? feeds[0] : null;
  const shown = only ?? selected;
  const onDial = (event: MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    // The display may be enlarged, so the pointer is measured in the dial's own pixels.
    const k = event.currentTarget.offsetWidth / box.width || 1;
    const i = ringAt(dial, (event.clientX - box.left) * k, (event.clientY - box.top) * k);
    if (i >= 0 && feeds[i]) open(feeds[i].id);
  };
  const rows = Math.ceil(n / key.cols);
  const namePx = sharedSize(feeds.map((f) => f.n), keyNameRoom(key), key.nameSize, 1.04);
  return (
    <div ref={rootRef} style={{ position: "relative", width, height, overflow: "hidden", fontFamily: SERIF, color: spec.text }}>
      {ambient === "live" && !motion.snap && <style>{KEYFRAMES}</style>}
      {shown ? (
        <OrrerySingleView feed={shown} index={feeds.indexOf(shown)} spec={spec} width={width} height={height} offline={offline} ambient={ambient} snap={motion.snap} onClose={only ? undefined : close} />
      ) : (
        n > 0 && (
          <>
            {/* The key's buttons open every plan; tapping a ring is a shortcut to the same thing. */}
            <div aria-hidden="true" onClick={onDial} style={{ position: "absolute", left: 0, top: 0, width: dial.cx + dial.R + 1, height: dial.cy + dial.R + 1 }}>
              <svg width={dial.cx + dial.R + 1} height={dial.cy + dial.R + 1} style={{ display: "block", fontFamily: SERIF }}>
                <Bezel dial={dial} spec={spec} />
                {feeds.map((feed, i) => (
                  <Orbit
                    key={feed.id}
                    dial={dial}
                    index={i}
                    win={dialWindow(feed) ?? null}
                    wa={feed.wa ?? DEFAULT_WA}
                    ca={feed.ca ?? DEFAULT_CA}
                    muted={isMuted(feed, offline)}
                    spec={spec}
                    ambient={ambient}
                    snap={motion.snap}
                    mark={i}
                  />
                ))}
                <Sun dial={dial} spec={spec} />
              </svg>
            </div>
            {feeds.map((feed, i) => (
              <KeyCell key={feed.id} feed={feed} index={i} layout={key} namePx={namePx} spec={spec} offline={offline} rule={i % rows !== 0} onOpen={open} />
            ))}
          </>
        )
      )}
    </div>
  );
}
