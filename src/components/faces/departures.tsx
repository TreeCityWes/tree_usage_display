/**
 * Departures: a split-flap station board. The grammar is at the top of
 * src/lib/faces/departures-layout.ts.
 *
 * Cost: a resting flap is one element. When a character changes, a small
 * overlay of four half-flaps turns over it with two compositor transforms per
 * flip (Web Animations, no per-frame script and no React render), then goes
 * away. Only the changed cells ever move.
 */

"use client";

import { memo, useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import { BARE_BUTTON, groundInk, plateInk, sameCellProps, tweenOf, useFeedSelection, useTweenDelay } from "@/components/faces/meridian-tessera-shared";
import type { FaceProps } from "@/components/faces/types";
import { levelColor } from "@/components/phone-tile";
import { blend } from "@/lib/faces/canopy-layout";
import {
  asides,
  boardPlan,
  boardSingle,
  boardStatus,
  clockShare,
  DIGIT_DRUM,
  DRUM,
  etaPrinted,
  flipPath,
  pctCells,
  resetText,
  routeCaption,
  routeRunOut,
  runWidth,
  toCells,
  windowTitle,
  type BoardRow,
  type BoardStatus,
  type FlapRun,
  type Mark,
} from "@/lib/faces/departures-layout";
import { clamp, orderedWindows, r2 } from "@/lib/faces/meridian-layout";
import type { ThemeSpec } from "@/lib/theme";
import { etaTone, feedState, isIdle, tileDescription, type Box } from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

const SANS = "var(--font-body), 'Atkinson Hyperlegible Next', 'Helvetica Neue', Helvetica, Arial, sans-serif";

/** One flip, and the last one of a run, which lands a little slower. */
const FLIP_MS = 90;
const LAND_MS = 190;
/** Cells of a word start one after another, like the real drums. */
const STAGGER_MS = 24;

/** Advance of the letters wider than a flap, em (Atkinson Hyperlegible Next, bold). */
const WIDE: Readonly<Record<string, number>> = { M: 0.86, W: 0.89, O: 0.74, Q: 0.75, N: 0.72, G: 0.71, "…": 0.78, "0": 0.66 };

/** Horizontal squeeze that keeps a wide letter on its flap. */
function squeeze(ch: string, w: number, size: number): number {
  const em = WIDE[ch];
  return em ? Math.min(1, (w * 0.93) / (em * size)) : 1;
}

type Paint = { ink: string; top: string; bottom: string; gap: string; slit: string };

/** The two halves of a flap, lit from above, on any palette. */
function flapPaint(spec: ThemeSpec, ink: string): Paint {
  return { ink, top: blend(spec.panel, spec.text, 0.055), bottom: spec.panel, gap: blend(spec.bg, spec.panel, 0.1), slit: blend(spec.panel, spec.bg, 0.6) };
}

/** Turns one cell's overlay through `path`. Returns a stop function. */
function turn(layer: HTMLElement, cell: CSSProperties & { left: number }, from: string, path: string[], g: { w: number; h: number; size: number }, paint: Paint, delay: number): () => void {
  const half = g.h / 2;
  const box = document.createElement("span");
  Object.assign(box.style, { position: "absolute", left: `${cell.left}px`, top: "0", width: `${g.w}px`, height: `${g.h}px`, zIndex: "1" });
  const make = (upper: boolean, z: number) => {
    const el = document.createElement("span");
    const text = document.createElement("span");
    Object.assign(el.style, {
      position: "absolute",
      left: "0",
      top: upper ? "0" : `${half}px`,
      width: `${g.w}px`,
      height: `${half}px`,
      overflow: "hidden",
      background: upper ? paint.top : paint.bottom,
      transformOrigin: upper ? "50% 100%" : "50% 0%",
      backfaceVisibility: "hidden",
      zIndex: String(z),
    });
    Object.assign(text.style, { position: "absolute", left: "0", top: upper ? "0" : `${-half}px`, width: `${g.w}px`, height: `${g.h}px`, lineHeight: `${g.h}px`, textAlign: "center" });
    el.append(text);
    box.append(el);
    return { el, set: (ch: string) => {
      text.textContent = ch;
      const s = squeeze(ch, g.w, g.size);
      text.style.transform = s < 1 ? `scaleX(${s.toFixed(3)})` : "";
    } };
  };
  const backTop = make(true, 0);
  const backBottom = make(false, 0);
  const flapTop = make(true, 2);
  const flapBottom = make(false, 1);
  const turned = `perspective(${Math.round(g.h * 5)}px)`;
  let running: Animation[] = [];
  let stopped = false;
  const stop = () => {
    stopped = true;
    for (const a of running) a.cancel();
    box.remove();
  };
  const step = (cur: string, i: number, wait: number) => {
    const next = path[i];
    backTop.set(next);
    backBottom.set(cur);
    flapTop.set(cur);
    flapBottom.set(next);
    const ms = i === path.length - 1 ? LAND_MS : FLIP_MS;
    running = [
      flapTop.el.animate([{ transform: `${turned} rotateX(0deg)` }, { transform: `${turned} rotateX(-90deg)` }], { duration: ms / 2, delay: wait, easing: "ease-in", fill: "both" }),
      flapBottom.el.animate([{ transform: `${turned} rotateX(90deg)` }, { transform: `${turned} rotateX(0deg)` }], { duration: ms / 2, delay: wait + ms / 2, easing: "ease-out", fill: "both" }),
    ];
    running[1].onfinish = () => {
      if (stopped) return;
      if (i + 1 < path.length) step(next, i + 1, 0);
      else stop();
    };
  };
  layer.append(box);
  step(from, 0, delay);
  return stop;
}

type FlapsProps = {
  run: FlapRun;
  /** Exactly `run.n` characters. */
  text: string;
  ink: string;
  spec: ThemeSpec;
  snap: boolean;
  /** Epoch ms before which nothing may turn (the demo's shared start), or null. */
  startAt: number | null;
  drum?: string;
  /** Turn in from blank when first shown. */
  arrive?: boolean;
  /** Extra delay, so rows turn one after another. */
  lag?: number;
};

/** A run of split flaps. React writes the resting characters; the turning is an overlay it does not own. */
const Flaps = memo(function Flaps({ run, text, ink, spec, snap, startAt, drum = DRUM, arrive = false, lag = 0 }: FlapsProps) {
  const layer = useRef<HTMLSpanElement>(null);
  const shown = useRef<string | null>(null);
  const stops = useRef<Map<number, () => void>>(new Map());
  const paint = useMemo(() => flapPaint(spec, ink), [spec, ink]);
  const size = Math.min(run.h * 0.92, run.w * 1.32);

  useLayoutEffect(() => {
    const before = shown.current ?? (arrive ? " ".repeat(run.n) : text);
    shown.current = text;
    const el = layer.current;
    if (!el || before === text) return;
    const wait = startAt === null ? 0 : Math.max(0, startAt - Date.now());
    let order = 0;
    for (let i = 0; i < run.n; i += 1) {
      const a = before[i] ?? " ";
      const b = text[i] ?? " ";
      if (a === b) continue;
      stops.current.get(i)?.();
      stops.current.delete(i);
      if (snap || typeof el.animate !== "function") continue;
      const stop = turn(el, { left: i * (run.w + run.gap) }, a, flipPath(a, b, drum), { w: run.w, h: run.h, size }, paint, wait + lag + order * STAGGER_MS);
      stops.current.set(i, stop);
      order += 1;
    }
  }, [text, run, snap, startAt, drum, arrive, lag, paint, size]);

  // Resized, snapped (quiet hours, link lost) or unmounted: whatever is turning stops where it should end.
  useLayoutEffect(() => {
    const live = stops.current;
    return () => {
      for (const stop of live.values()) stop();
      live.clear();
      shown.current = null;
    };
  }, [run.w, run.h, run.n, snap]);

  const big = run.h >= 40;
  const notch = Math.max(1, run.w * 0.06);
  const cell: CSSProperties = {
    flex: "none",
    width: run.w,
    height: run.h,
    lineHeight: `${run.h}px`,
    textAlign: "center",
    overflow: "hidden",
    whiteSpace: "pre",
    borderRadius: Math.min(3, run.w * 0.09),
    background: `linear-gradient(${paint.top} 50%, ${paint.bottom} 50%)`,
  };
  return (
    <span style={{ position: "absolute", left: r2(run.x), top: r2(run.y), width: r2(runWidth(run)), height: r2(run.h), display: "flex", gap: run.gap, color: ink, fontFamily: SANS, fontWeight: 700, fontSize: r2(size) }}>
      {[...text].map((ch, i) => {
        const s = squeeze(ch, run.w, size);
        return (
          <span key={i} style={cell}>
            {s < 1 ? <span style={{ display: "block", transform: `scaleX(${s.toFixed(3)})` }}>{ch}</span> : ch}
          </span>
        );
      })}
      <span ref={layer} style={{ position: "absolute", left: 0, top: 0 }} />
      {/* The slit between the halves, and the axle ends, over still and turning flaps alike. */}
      <span
        style={{
          position: "absolute",
          left: 0,
          top: big ? run.h * 0.485 : Math.round(run.h / 2),
          width: "100%",
          height: big ? run.h * 0.03 : 1,
          background: big ? paint.gap : paint.slit,
          zIndex: 3,
        }}
      />
      {big && (
        <span
          style={{
            position: "absolute",
            left: -run.gap,
            right: 0,
            top: run.h * 0.41,
            height: run.h * 0.18,
            zIndex: 3,
            background: `repeating-linear-gradient(90deg, ${paint.gap} 0 ${r2(run.gap + notch)}px, transparent ${r2(run.gap + notch)}px ${r2(run.w + run.gap - notch)}px, ${paint.gap} ${r2(run.w + run.gap - notch)}px ${r2(run.w + run.gap)}px)`,
          }}
        />
      )}
    </span>
  );
});

/** The status shapes, centred on 0,0 in a 10 unit box. */
const MARKS: Record<Exclude<Mark, "ring">, string> = {
  disc: "M-4.4 0A4.4 4.4 0 1 0 4.4 0A4.4 4.4 0 1 0-4.4 0Z",
  triangle: "M0-4.8L5 4H-5Z",
  diamond: "M0-5L5 0L0 5L-5 0Z",
  barred: "M-4.6-4.6H4.6V4.6H-4.6ZM-2.9-1.1V1.1H2.9V-1.1Z",
};

function MarkShape({ mark, x, y, size, color }: { mark: Mark; x: number; y: number; size: number; color: string }) {
  const transform = `translate(${r2(x)} ${r2(y)}) scale(${r2(size / 10)})`;
  if (mark === "ring") return <circle r={3.7} transform={transform} fill="none" stroke={color} strokeWidth={1.5} />;
  return <path d={MARKS[mark]} transform={transform} fill={color} fillRule="evenodd" />;
}

type RouteProps = { box: Box; feed: DeviceFeed; win: DeviceWindow | null; ink: string; spec: ThemeSpec; muted: boolean; snap: boolean; early: boolean };

/** The allowance as a line with stops at 0, the warn and crit marks, and 100. */
function Route({ box, feed, win, ink, spec, muted, snap, early }: RouteProps) {
  const live = win !== null && !isIdle(win);
  const share = live ? clamp(win.p, 0, 100) / 100 : 0;
  const clock = live ? clockShare(win) : null;
  const wa = clamp(feed.wa ?? 70, 0, 100);
  const ca = clamp(feed.ca ?? 90, 0, 100);
  const s = clamp(box.h * 0.2, 8, 13);
  const y = box.y + box.h * 0.4;
  const x0 = box.x + s / 2;
  const len = Math.max(1, box.w - s);
  const quiet = groundInk(spec);
  const track = blend(spec.line, spec.dim, 0.35);
  const size = clamp(box.h * 0.24, 12, 15);
  const { out, rest } = win && early ? routeRunOut(feed, win, box.w, size) : { out: "", rest: "" };
  const text = out || !win ? rest : routeCaption(feed, win, box.w, size);
  return (
    <g>
      <line x1={r2(x0)} x2={r2(x0 + len)} y1={r2(y)} y2={r2(y)} stroke={track} strokeWidth={2} />
      <rect x={r2(x0)} y={r2(y - 2.5)} width={r2(len)} height={5} fill={ink} style={{ transform: `scaleX(${share.toFixed(3)})`, transformBox: "fill-box", transformOrigin: "left center", transition: tweenOf(snap, "transform", "fill") }} />
      {/* Stops sit on a gap in the line, so they read on the thick part too. */}
      {([["ring", 0, spec.dim], ["triangle", wa / 100, spec.warn], ["diamond", ca / 100, spec.crit], ["barred", 1, spec.crit]] as const).map(([mark, at, color]) => (
        <g key={mark}>
          <circle cx={r2(x0 + len * at)} cy={r2(y)} r={r2(s * 0.68)} fill={spec.bg} />
          <MarkShape mark={mark} x={x0 + len * at} y={y} size={s} color={muted ? quiet : groundInk(spec, color)} />
        </g>
      ))}
      {live && (
        <path
          d={`M0 ${r2(y - s * 0.78)}l${r2(-s * 0.5)} ${r2(-s * 0.9)}h${r2(s)}Z`}
          fill={muted ? quiet : spec.text}
          style={{ transform: `translateX(${r2(x0 + len * share)}px)`, transition: tweenOf(snap, "transform") }}
        />
      )}
      {clock !== null && <path d={`M${r2(x0 + len * clock)} ${r2(y + s * 0.85)}v${r2(s * 0.75)}`} stroke={muted ? quiet : groundInk(spec, spec.accent)} strokeWidth={2.5} strokeLinecap="round" />}
      {(out || text) && box.h >= 34 && (
        <text x={r2(box.x)} y={r2(y + s * 1.7 + size)} fontSize={r2(size)} fontWeight={500} fill={quiet}>
          {out && (
            <tspan fontWeight={600} fill={groundInk(spec, spec[etaTone(feed)])}>
              {out}
            </tspan>
          )}
          {text}
        </text>
      )}
    </g>
  );
}

function toneInk(spec: ThemeSpec, tone: AlertLevel | "quiet"): string {
  return tone === "quiet" ? plateInk(spec, spec.dim) : plateInk(spec, levelColor(spec, tone));
}

type RowBodyProps = {
  row: BoardRow;
  feed: DeviceFeed;
  win: DeviceWindow | null;
  title: string;
  spec: ThemeSpec;
  offline: boolean;
  snap: boolean;
  startAt: number | null;
  arrive: boolean;
  lag: number;
  /** The single view prints what the reset flaps count, not the other windows. */
  detail?: boolean;
};

/** Everything on one row: the flaps, the mark and the printed text. */
function RowBody({ row, feed, win, title, spec, offline, snap, startAt, arrive, lag, detail = false }: RowBodyProps) {
  const muted = offline || feedState(feed) !== null;
  const status: BoardStatus = boardStatus(feed, win, offline);
  const quiet = plateInk(spec, spec.dim);
  const text = muted ? quiet : spec.text;
  const tone = toneInk(spec, status.tone);
  const big = muted || !win || isIdle(win) ? quiet : status.word === "CLOSED" ? tone : win.lv === "ok" ? spec.text : toneInk(spec, win.lv);
  const side = row.aside && !detail ? asides(feed, row.aside.w, row.aside.size).map((a) => (muted ? { ...a, tone: "quiet" as const } : a)) : [];
  const counts = !detail || !resetText(win) ? "" : win?.k === "BAL" ? "left" : "to reset";
  const eta = row.eta && !offline ? etaPrinted(feed, row.eta.w, row.eta.size) : "";
  const ground = groundInk(spec);
  const flap = { spec, snap, startAt, lag };
  return (
    <>
      <Flaps run={row.pct} text={pctCells(win)} ink={big} drum={DIGIT_DRUM} arrive={arrive} {...flap} />
      <Flaps run={row.name} text={toCells(title, row.name.n)} ink={text} {...flap} />
      {row.window && <Flaps run={row.window} text={toCells(win?.k ?? "", row.window.n)} ink={text} {...flap} />}
      <Flaps run={row.reset} text={toCells(resetText(win), row.reset.n)} ink={text} {...flap} />
      <Flaps run={row.status} text={toCells(status.word, row.status.n)} ink={tone} {...flap} />
      <svg width={r2(row.box.w)} height={r2(row.box.h)} viewBox={`0 0 ${r2(row.box.w)} ${r2(row.box.h)}`} style={{ position: "absolute", left: 0, top: 0, display: "block", pointerEvents: "none", fontFamily: SANS }}>
        <text x={r2(row.sign.x)} y={r2(row.sign.y)} fontSize={r2(row.sign.size)} fontWeight={600} fill={ground}>
          %
        </text>
        <MarkShape mark={status.mark} x={row.mark.x} y={row.mark.y} size={row.mark.size} color={tone} />
        {row.aside && counts && row.aside.w >= 48 && (
          <text x={r2(row.aside.x)} y={r2(row.aside.y)} fontSize={row.aside.size} fontWeight={500} fill={ground}>
            {counts}
          </text>
        )}
        {row.aside && side.length > 0 && (
          <text x={r2(row.aside.x)} y={r2(row.aside.y)} fontSize={row.aside.size} fontWeight={500} fill={ground}>
            {side.map((a, i) => (
              <tspan key={a.code + i} dx={i ? row.aside!.size * 0.75 : undefined}>
                {a.code}
                <tspan dx={row.aside!.size * 0.3} fontWeight={700} fill={a.tone === "quiet" ? ground : a.tone === "ok" ? spec.text : groundInk(spec, levelColor(spec, a.tone))}>
                  {a.value}
                </tspan>
              </tspan>
            ))}
          </text>
        )}
        {row.eta && eta && (
          <text x={r2(row.oneLine && row.aside && side.length === 0 ? row.aside.x : row.eta.x)} y={r2(row.eta.y)} fontSize={row.eta.size} fontWeight={600} fill={groundInk(spec, spec[etaTone(feed)])}>
            {eta}
          </text>
        )}
        {row.route && <Route box={row.route} feed={feed} win={win} ink={big} spec={spec} muted={muted} snap={snap} early={!detail && !muted && Boolean(feed.eta) && !eta} />}
      </svg>
    </>
  );
}

type RowProps = { feed: DeviceFeed; row: BoardRow; index: number; spec: ThemeSpec; offline: boolean; snap: boolean; startAt: number | null; arrive: boolean; onOpen: (id: string) => void };

const Row = memo(function Row({ feed, row, index, spec, offline, snap, startAt, arrive, onOpen }: RowProps) {
  const { box } = row;
  return (
    <button
      type="button"
      aria-label={offline ? `${tileDescription(feed)}. Cached reading, link lost` : tileDescription(feed)}
      onClick={() => onOpen(feed.id)}
      style={{ ...BARE_BUTTON, left: box.x, top: box.y, width: box.w, height: box.h }}
    >
      <span aria-hidden="true" style={{ position: "absolute", inset: 0, borderBottom: `1px solid ${spec.line}` }}>
        <RowBody row={row} feed={feed} win={orderedWindows(feed)[0] ?? null} title={feed.n} spec={spec} offline={offline} snap={snap} startAt={startAt} arrive={arrive} lag={index * 40} />
      </span>
    </button>
  );
}, sameCellProps);

type SingleProps = { feed: DeviceFeed; spec: ThemeSpec; width: number; height: number; offline: boolean; snap: boolean; startAt: number | null; onClose?: () => void };

/** One feed: its name across the top and a service per window. A tap anywhere goes back. */
export function DeparturesSingleView({ feed, spec, width, height, offline, snap, startAt, onClose }: SingleProps) {
  const wins = orderedWindows(feed);
  const plan = useMemo(() => boardSingle(wins.length, width, height, feed.n.length, Boolean(onClose)), [wins.length, width, height, feed.n.length, onClose]);
  const muted = offline || feedState(feed) !== null;
  const { head } = plan;
  const ground = groundInk(spec);
  const note = head.note ? etaPrinted(feed, head.note.w, head.note.size) : "";
  const label = `${tileDescription(feed)}${offline ? ". Cached reading, link lost" : ""}`;
  const body = (
    <span aria-hidden="true" style={{ position: "absolute", inset: 0 }}>
      <Flaps run={head.name} text={toCells(feed.n, head.name.n)} ink={muted ? plateInk(spec, spec.dim) : spec.text} spec={spec} snap={snap} startAt={startAt} />
      <svg width={r2(width)} height={r2(head.h)} viewBox={`0 0 ${r2(width)} ${r2(head.h)}`} style={{ position: "absolute", left: 0, top: 0, display: "block", fontFamily: SANS }}>
        {onClose && (
          <path
            d={`M${r2(head.back * 0.6)} ${r2(head.h / 2 - 11)}l-9 9l9 9`}
            fill="none"
            stroke={ground}
            strokeWidth={2.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {head.note && note && !offline && (
          <text x={r2(head.note.x)} y={r2(head.note.y)} textAnchor="end" fontSize={head.note.size} fontWeight={600} fill={groundInk(spec, spec[etaTone(feed)])}>
            {note}
          </text>
        )}
      </svg>
      {plan.rows.map((row, i) => (
        <span key={i} style={{ position: "absolute", left: row.box.x, top: row.box.y, width: row.box.w, height: row.box.h, borderTop: `1px solid ${spec.line}` }}>
          <RowBody row={row} feed={feed} win={wins[i] ?? null} title={windowTitle(wins[i] ?? null)} spec={spec} offline={offline} snap={snap} startAt={startAt} arrive lag={i * 70} detail />
        </span>
      ))}
    </span>
  );
  if (!onClose) {
    return (
      <div role="img" aria-label={label} style={{ position: "absolute", inset: 0 }}>
        {body}
      </div>
    );
  }
  return (
    <button type="button" aria-label={`${label}. Tap to go back to all feeds`} onClick={onClose} style={{ ...BARE_BUTTON, left: 0, top: 0, width, height }}>
      {body}
    </button>
  );
}

export function DeparturesFace({ feeds, spec, width, height, offline, motion }: FaceProps) {
  const { selected, open, close } = useFeedSelection(feeds);
  const rootRef = useTweenDelay<HTMLDivElement>(motion);
  const longest = Math.max(0, ...feeds.map((f) => f.n.length));
  const plan = useMemo(() => boardPlan(feeds.length, width, height, longest), [feeds.length, width, height, longest]);
  const only = feeds.length === 1 ? feeds[0] : null;
  const shown = selected ?? only;
  return (
    <div ref={rootRef} style={{ position: "relative", width, height, overflow: "hidden", fontFamily: SANS, color: spec.text }}>
      {shown ? (
        <DeparturesSingleView key={shown.id} feed={shown} spec={spec} width={width} height={height} offline={offline} snap={motion.snap} startAt={motion.startAt} onClose={only ? undefined : close} />
      ) : (
        <>
          {plan.captions && (
            <svg width={r2(width)} height={22} viewBox={`0 0 ${r2(width)} 22`} aria-hidden="true" style={{ position: "absolute", left: 0, top: 0, display: "block", fontFamily: SANS }}>
              {plan.captions.items.map((c) => (
                <text key={c.text} x={r2(c.x)} y={plan.captions!.y} textAnchor={c.anchor} fontSize={12} fontWeight={500} fill={groundInk(spec)}>
                  {c.text}
                </text>
              ))}
            </svg>
          )}
          {plan.rows.map((row, i) => (
            <Row key={feeds[i].id} feed={feeds[i]} row={row} index={i} spec={spec} offline={offline} snap={motion.snap} startAt={motion.startAt} arrive={motion.selfTest} onOpen={open} />
          ))}
        </>
      )}
    </div>
  );
}
