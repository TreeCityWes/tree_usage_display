/**
 * Canopy: every plan is a tree in one landscape. Leaves are the allowance left,
 * the sun on its arc is the time to reset, and the number says it plainly. The
 * full grammar is at the top of src/lib/faces/canopy-layout.ts.
 *
 * Cost: a tree is grown once per feed (canopy-trees.ts) and drawn as about 80
 * SVG paths. Between readings nothing is repainted; when a reading moves, the
 * leaf bands that fell run one CSS transition. The only running animation is a
 * single falling leaf over a warn or crit tree, on the compositor.
 */

"use client";

import { memo, useId, useMemo } from "react";
import { BARE_BUTTON, groundInk, sameCellProps, tweenOf, useFeedSelection, useTweenDelay } from "@/components/faces/meridian-tessera-shared";
import type { FaceProps } from "@/components/faces/types";
import { levelColor } from "@/components/phone-tile";
import {
  blend,
  canopyPlan,
  canopySingle,
  DIGIT_H,
  digitsEm,
  fitName,
  fitNumber,
  headNote,
  leafTones,
  numberEm,
  numberText,
  PERCENT_SCALE,
  PERCENT_W,
  ridgePath,
  rosterLineCount,
  rosterLines,
  SINGLE_LINES,
  singleLines,
  sunPoint,
  sunPosition,
  treeWindow,
  type CanopyCell,
  type CanopyLine,
  type CanopyRow,
} from "@/lib/faces/canopy-layout";
import { bandUp, growTree, hashId, LEAF_BANDS, type Tree } from "@/lib/faces/canopy-trees";
import { clamp, orderedWindows, r2 } from "@/lib/faces/meridian-layout";
import type { Ambient } from "@/lib/phone-chrome";
import type { ThemeSpec } from "@/lib/theme";
import { feedState, isIdle, tileDescription } from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

const SANS = "var(--font-body), 'Atkinson Hyperlegible Next', 'Segoe UI', Roboto, sans-serif";
const DELAY = "var(--face-tween-delay, 0ms)";
const FALL = "canopy-fall";
const KEYFRAMES = `@keyframes ${FALL}{0%{transform:translate3d(0,0,0) rotate(0deg);opacity:0}6%{opacity:1}30%{transform:translate3d(14px,calc(var(--fall)*.3),0) rotate(70deg)}55%{transform:translate3d(-6px,calc(var(--fall)*.58),0) rotate(150deg)}72%{transform:translate3d(9px,var(--fall),0) rotate(200deg);opacity:1}84%,100%{transform:translate3d(9px,var(--fall),0) rotate(200deg);opacity:0}}`;

const forest = new Map<string, Tree>();

/** Trees are grown once and kept; the forest is dropped if it ever gets large (many rotations and sizes). */
function treeFor(seed: string, aspect: number, count: number, light: number): Tree {
  const key = `${seed}|${aspect}|${count}|${light}`;
  let tree = forest.get(key);
  if (!tree) {
    if (forest.size > 80) forest.clear();
    tree = growTree(seed, aspect, count, light);
    forest.set(key, tree);
  }
  return tree;
}

/** Colour of a window's leaves, number and marks. */
type Season = { leaf: string; ink: string; level: AlertLevel; muted: boolean };

function seasonOf(spec: ThemeSpec, win: DeviceWindow | null, muted: boolean): Season {
  if (muted || !win || isIdle(win)) return { leaf: blend(spec.dim, spec.bg, 0.22), ink: groundInk(spec), level: "ok", muted: true };
  const leaf = levelColor(spec, win.lv);
  return { leaf, ink: win.lv === "ok" ? spec.text : groundInk(spec, leaf), level: win.lv, muted: false };
}

type TreeProps = { seed: string; cx: number; ground: number; w: number; h: number; p: number; light: number; leaf: string; spec: ThemeSpec; snap: boolean };

const TreeView = memo(function TreeView({ seed, cx, ground, w, h, p, light, leaf, spec, snap }: TreeProps) {
  const scale = h / 100;
  const tree = treeFor(seed, Math.round((w / h) * 10) / 10, h < 140 ? 270 : h < 210 ? 360 : h < 330 ? 520 : 680, light);
  const tones = leafTones(spec, leaf);
  const dark = blend(spec.dim, spec.bg, 0.3);
  const falling = snap ? "none" : `opacity 700ms ease-in ${DELAY}, transform 1300ms cubic-bezier(.4,0,.7,1) ${DELAY}`;
  const sprouting = snap ? "none" : `opacity 700ms ease-out ${DELAY}`;
  const turning = snap ? "none" : `fill 900ms steps(6, end) ${DELAY}`;
  // The season's colour is set on the group, so a change of season is one transition in a few steps, not one per band per frame.
  const tone = (t: number) => (
    <g fill={tones[t]} style={{ transition: turning }}>
      {tree.leaves[t].map((d, band) => {
        if (!d) return null;
        const up = bandUp(band, p);
        return <path key={band} d={d} style={{ opacity: up ? 1 : 0, transform: up ? "none" : `translate(${band % 2 ? 3 : -3}px, 26px)`, transition: up ? sprouting : falling }} />;
      })}
    </g>
  );
  const litter = (t: 0 | 1) => (
    <g fill={tones[t]} style={{ transition: turning }}>
      {tree.litter.map((d, band) => {
        if (!d || (band % 3 ? 0 : 1) !== t) return null;
        const up = bandUp(band, p);
        return <path key={band} d={d} style={{ opacity: up ? 0 : 1, transition: snap ? "none" : `opacity 500ms linear calc(${DELAY} + ${up ? 0 : 900}ms)` }} />;
      })}
    </g>
  );
  return (
    <g transform={`translate(${r2(cx)} ${r2(ground)}) scale(${r2(scale)})`}>
      {tone(0)}
      <path d={tree.wood} fill={dark} />
      {tone(1)}
      {tone(2)}
      {litter(0)}
      {litter(1)}
    </g>
  );
});

/** A feed with no reading yet: two seed leaves. */
function Seedling({ cx, ground, h, color }: { cx: number; ground: number; h: number; color: string }) {
  const s = clamp(h * 0.16, 14, 40);
  return (
    <g transform={`translate(${r2(cx)} ${r2(ground)}) scale(${r2(s / 10)})`} fill={color}>
      <path d="M-.35 0Q-.1-3 .1-6L.5-6Q.4-3 .35 0Z" />
      <path d="M.3-5.6Q1-9.4 5-10 4.4-6 .3-5.6Z" />
      <path d="M.2-4.6Q-1-7.6-4.6-7.4-3.4-4.2 .2-4.6Z" />
    </g>
  );
}

function SunArc({ cell, share, spec, muted, snap }: { cell: CanopyCell; share: number; spec: ThemeSpec; muted: boolean; snap: boolean }) {
  const { arc, ground } = cell;
  const at = sunPoint(arc, ground, share);
  const from = sunPoint(arc, ground, 0);
  const to = sunPoint(arc, ground, 1);
  const d = (a: { x: number; y: number }, b: { x: number; y: number }) => `M${r2(a.x)} ${r2(a.y)}A${r2(arc.rx)} ${r2(arc.ry)} 0 0 1 ${r2(b.x)} ${r2(b.y)}`;
  const ahead = muted ? blend(spec.line, spec.dim, 0.3) : blend(spec.accent, spec.bg, 0.5);
  const sun = muted ? blend(spec.dim, spec.bg, 0.25) : spec.accent;
  return (
    <g>
      <path d={d(from, at)} fill="none" stroke={blend(spec.line, spec.dim, 0.4)} strokeWidth={1.5} strokeLinecap="round" strokeDasharray="0.1 6" />
      <path d={d(at, to)} fill="none" stroke={ahead} strokeWidth={1.5} />
      <g style={{ transform: `translate(${r2(at.x)}px, ${r2(at.y)}px)`, transition: tweenOf(snap, "transform") }}>
        {!muted && <circle r={r2(arc.sun * 1.9)} fill={sun} opacity={0.16} />}
        <circle r={r2(arc.sun)} fill={sun} />
      </g>
    </g>
  );
}

/** Triangle for warn, diamond for crit: the level without its colour. */
function LevelMark({ x, y, size, level, color }: { x: number; y: number; size: number; level: AlertLevel; color: string }) {
  if (level === "ok") return null;
  const s = size / 2;
  const d = level === "warn" ? `M0 ${-s * 0.95}L${s * 1.05} ${s * 0.85}H${-s * 1.05}Z` : `M0 ${-s * 1.1}L${s * 1.1} 0L0 ${s * 1.1}L${-s * 1.1} 0Z`;
  return <path d={d} transform={`translate(${r2(x)} ${r2(y)})`} fill={color} stroke={color} strokeWidth={size * 0.1} strokeLinejoin="round" />;
}

function BigNumber({ cell, win, season, quiet }: { cell: CanopyCell; win: DeviceWindow | null; season: Season; quiet: string }) {
  const { text, sign } = numberText(win);
  const size = fitNumber(text, cell.number.w, sign ? cell.number.size : cell.number.size * 0.66, sign);
  const wide = sign ? numberEm(text) * size : 0;
  const x = cell.anchor === "middle" ? cell.number.x - wide / 2 : cell.number.x;
  const y = cell.number.y;
  if (!sign) {
    return (
      <text x={r2(cell.number.x)} y={r2(y)} textAnchor={cell.anchor} fontSize={r2(size)} fontWeight={600} fill={quiet}>
        {text}
      </text>
    );
  }
  const px = x + (digitsEm(text) + 0.04) * size;
  const small = size * PERCENT_SCALE;
  return (
    <>
      <text x={r2(x)} y={r2(y)} fontSize={r2(size)} fontWeight={700} fill={season.ink}>
        {text}
      </text>
      <text x={r2(px)} y={r2(y)} fontSize={r2(small)} fontWeight={600} fill={season.muted ? quiet : season.ink}>
        %
      </text>
      <LevelMark x={px + (PERCENT_W * small) / 2} y={y - size * DIGIT_H + small * 0.36} size={small * 0.62} level={season.level} color={season.ink} />
    </>
  );
}

function lineInk(spec: ThemeSpec, line: CanopyLine["level"], muted: boolean): string {
  if (muted || line === "quiet") return groundInk(spec);
  if (line === "note") return groundInk(spec, spec.warn);
  return groundInk(spec, line === "ok" ? spec.glow : levelColor(spec, line));
}

/** The tree, its arc and its number: the part the roster and the single view share. */
function Scene({ cell, seed, win, waiting, muted, spec, snap }: { cell: CanopyCell; seed: string; win: DeviceWindow | null; waiting: boolean; muted: boolean; spec: ThemeSpec; snap: boolean }) {
  const season = seasonOf(spec, win, muted);
  const share = sunPosition(win);
  const light = share === null ? -0.5 : Math.round((share * 2 - 1) * 2) / 2;
  const quiet = groundInk(spec);
  // The tree only repaints when a band of leaves changes, not on every percent.
  const step = 100 / LEAF_BANDS;
  const p = win && !isIdle(win) ? Math.floor(clamp(win.p, 0, 100) / step) * step : 0;
  return (
    <>
      {share !== null && <SunArc cell={cell} share={share} spec={spec} muted={muted} snap={snap} />}
      {waiting ? (
        <Seedling cx={cell.tree.cx} ground={cell.ground} h={cell.tree.h} color={season.leaf} />
      ) : (
        <TreeView seed={seed} cx={cell.tree.cx} ground={cell.ground} w={cell.tree.w} h={cell.tree.h} p={p} light={light} leaf={season.leaf} spec={spec} snap={snap} />
      )}
      <BigNumber cell={cell} win={win} season={season} quiet={quiet} />
    </>
  );
}

/** One leaf coming down over a tree that is running out. */
function FallingLeaf({ cell, seed, win, spec }: { cell: CanopyCell; seed: string; win: DeviceWindow; spec: ThemeSpec }) {
  const h = hashId(seed);
  const size = clamp(cell.tree.h * 0.045, 6, 12);
  const top = cell.ground - cell.tree.h * (0.62 + (h % 20) / 100);
  const left = cell.tree.cx + ((((h >> 5) % 100) / 100 - 0.5) * cell.tree.h) / 4;
  const period = win.lv === "crit" ? 7 : 11;
  return (
    <svg
      aria-hidden="true"
      width={r2(size)}
      height={r2(size)}
      viewBox="0 0 10 10"
      style={{ position: "absolute", left: r2(left), top: r2(top), pointerEvents: "none", animation: `${FALL} ${period}s linear ${-((h >> 9) % period)}s infinite`, ["--fall" as string]: `${r2(cell.ground - top - size * 0.7)}px` }}
    >
      <path d="M0 5Q4 0 10 5Q4 10 0 5Z" fill={levelColor(spec, win.lv)} />
    </svg>
  );
}

type CellProps = {
  feed: DeviceFeed;
  cell: CanopyCell;
  spec: ThemeSpec;
  offline: boolean;
  ambient: Ambient;
  snap: boolean;
  onOpen: (id: string) => void;
};

function TreeCellImpl({ feed, cell, spec, offline, ambient, snap, onOpen }: CellProps) {
  const state = feedState(feed);
  const muted = offline || state !== null;
  const win = treeWindow(feed);
  const { box, text } = cell;
  const { first, others } = rosterLines(feed, text.w, text.size);
  const quiet = groundInk(spec);
  const { title } = cell;
  const drops = !muted && win !== null && !isIdle(win) && win.lv !== "ok" && win.p < 100 && ambient === "live" && !snap;
  return (
    <button
      type="button"
      aria-label={offline ? `${tileDescription(feed)}. Cached reading, link lost` : tileDescription(feed)}
      onClick={() => onOpen(feed.id)}
      style={{ ...BARE_BUTTON, left: box.x, top: box.y, width: box.w, height: box.h }}
    >
      <svg width={box.w} height={box.h} viewBox={`0 0 ${r2(box.w)} ${r2(box.h)}`} aria-hidden="true" style={{ display: "block", fontFamily: SANS }}>
        <Scene cell={cell} seed={feed.id} win={win} waiting={state === "waiting"} muted={muted} spec={spec} snap={snap} />
        <text x={r2(title.x)} y={r2(title.y)} textAnchor={cell.anchor} fontSize={title.size} fontWeight={700} fill={muted ? quiet : spec.text}>
          {fitName(feed.n, title.w, title.size)}
        </text>
        <text x={r2(text.x)} y={r2(text.y)} textAnchor={cell.anchor} fontSize={text.size} fontWeight={first.level === "note" ? 600 : 500} fill={lineInk(spec, first.level, muted)}>
          {first.text}
        </text>
        {others.length > 0 && text.lines > 1 && (
          <text x={r2(text.x)} y={r2(text.y + text.pitch)} textAnchor={cell.anchor} fontSize={text.size} fontWeight={500} fill={quiet}>
            {others.map((o, i) => (
              <tspan key={o.code + i} dx={i ? text.size * 0.7 : undefined}>
                {o.code}
                <tspan dx={text.size * 0.3} fontWeight={700} fill={muted || o.level === "quiet" ? quiet : o.level === "ok" ? spec.text : lineInk(spec, o.level, false)}>
                  {o.value}
                </tspan>
              </tspan>
            ))}
          </text>
        )}
      </svg>
      {drops && win && <FallingLeaf cell={cell} seed={feed.id} win={win} spec={spec} />}
    </button>
  );
}

const TreeCell = memo(TreeCellImpl, sameCellProps);

/** Hills and the ground line, fading out before the edge of the screen. */
const Land = memo(function Land({ rows, width, height, spec }: { rows: CanopyRow[]; width: number; height: number; spec: ThemeSpec }) {
  const id = useId();
  const fade = (key: string, color: string) => (
    <linearGradient id={`${id}${key}`} gradientUnits="userSpaceOnUse" x1={0} x2={r2(width)} y1={0} y2={0}>
      <stop offset="0" stopColor={color} stopOpacity={0} />
      <stop offset="0.12" stopColor={color} />
      <stop offset="0.88" stopColor={color} />
      <stop offset="1" stopColor={color} stopOpacity={0} />
    </linearGradient>
  );
  return (
    <svg width={width} height={height} viewBox={`0 0 ${r2(width)} ${r2(height)}`} aria-hidden="true" style={{ position: "absolute", left: 0, top: 0, display: "block" }}>
      <defs>
        {fade("far", blend(spec.bg, spec.line, 0.32))}
        {fade("near", blend(spec.bg, spec.line, 0.6))}
        {fade("line", blend(spec.line, spec.dim, 0.55))}
      </defs>
      {rows.map((row, i) => (
        <g key={i} transform={`translate(0 ${r2(row.y + row.ground)})`}>
          <path d={ridgePath(width, clamp(row.ground * 0.34, 12, 110), 1.7 + i * 1.9)} fill={`url(#${id}far)`} />
          <path d={ridgePath(width, clamp(row.ground * 0.17, 8, 60), 4.4 + i * 2.7)} fill={`url(#${id}near)`} />
          <rect x={0} y={-0.75} width={r2(width)} height={1.5} fill={`url(#${id}line)`} />
        </g>
      ))}
    </svg>
  );
});

type SingleProps = { feed: DeviceFeed; spec: ThemeSpec; width: number; height: number; offline: boolean; ambient: Ambient; snap: boolean; onClose?: () => void };

/** One feed: a tree per window. A tap anywhere goes back; with a single feed on the roster this is the roster. */
export function CanopySingleView({ feed, spec, width, height, offline, ambient, snap, onClose }: SingleProps) {
  const state = feedState(feed);
  const muted = offline || state !== null;
  const wins = orderedWindows(feed);
  const L = canopySingle(wins.length, width, height, SINGLE_LINES);
  const quiet = groundInk(spec);
  const note = headNote(feed, offline, width * 0.46, L.head.note);
  const back = onClose ? L.head.size * 0.95 : 0;
  const label = `${tileDescription(feed)}${offline ? ". Cached reading, link lost" : ""}`;
  const picture = (
    <>
      <Land rows={L.rows} width={width} height={height} spec={spec} />
      <svg width={width} height={height} viewBox={`0 0 ${r2(width)} ${r2(height)}`} aria-hidden="true" style={{ position: "relative", display: "block", fontFamily: SANS }}>
        {onClose && (
          <path
            d={`M${r2(back * 0.52)} ${r2(L.head.y - L.head.size * 0.68)}l${r2(-back * 0.38)} ${r2(L.head.size * 0.34)}l${r2(back * 0.38)} ${r2(L.head.size * 0.34)}`}
            fill="none"
            stroke={quiet}
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        <text x={r2(back)} y={r2(L.head.y)} fontSize={r2(L.head.size)} fontWeight={700} fill={muted ? quiet : spec.text}>
          {fitName(feed.n, width * 0.54 - back - 8, L.head.size)}
        </text>
        <text x={r2(width)} y={r2(L.head.y)} textAnchor="end" fontSize={r2(L.head.note)} fontWeight={600} fill={lineInk(spec, note.level, offline)}>
          {note.text}
        </text>
        {L.cells.map((cell, i) => {
          const win = wins[i] ?? null;
          const words = singleLines(feed, win, cell.text.w, cell.text.size, cell.title.w);
          const { text, title } = cell;
          return (
            <g key={i} transform={`translate(${r2(cell.box.x)} ${r2(cell.box.y)})`}>
              <Scene cell={cell} seed={i ? `${feed.id}#${i + 1}` : feed.id} win={win} waiting={win === null} muted={muted} spec={spec} snap={snap} />
              <text x={r2(title.x)} y={r2(title.y)} textAnchor={cell.anchor} fontSize={title.size} fontWeight={700} fill={muted ? quiet : spec.text}>
                {words.title}
              </text>
              {words.lines.slice(0, text.lines).map((line, k) => (
                <text key={k} x={r2(text.x)} y={r2(text.y + text.pitch * k)} textAnchor={cell.anchor} fontSize={text.size} fontWeight={500} fill={lineInk(spec, line.level, muted)}>
                  {line.text}
                </text>
              ))}
            </g>
          );
        })}
      </svg>
      {!muted &&
        ambient === "live" &&
        !snap &&
        L.cells.map((cell, i) => {
          const win = wins[i];
          if (!win || isIdle(win) || win.lv === "ok" || win.p >= 100) return null;
          return (
            <span key={i} style={{ position: "absolute", left: cell.box.x, top: cell.box.y }}>
              <FallingLeaf cell={cell} seed={`${feed.id}${i}`} win={win} spec={spec} />
            </span>
          );
        })}
    </>
  );
  if (!onClose) {
    return (
      <div role="img" aria-label={label} style={{ position: "absolute", inset: 0 }}>
        {picture}
      </div>
    );
  }
  return (
    <button type="button" aria-label={`${label}. Tap to go back to all feeds`} onClick={onClose} style={{ ...BARE_BUTTON, left: 0, top: 0, width, height }}>
      {picture}
    </button>
  );
}

export function CanopyFace({ feeds, spec, width, height, offline, ambient, motion }: FaceProps) {
  const { selected, open, close } = useFeedSelection(feeds);
  const rootRef = useTweenDelay<HTMLDivElement>(motion);
  const lines = rosterLineCount(feeds);
  const plan = useMemo(() => canopyPlan(feeds.length, width, height, lines), [feeds.length, width, height, lines]);
  const only = feeds.length === 1 ? feeds[0] : null;
  const shown = selected ?? only;
  return (
    <div ref={rootRef} style={{ position: "relative", width, height, overflow: "hidden", fontFamily: SANS, color: spec.text }}>
      {ambient === "live" && !motion.snap && <style>{KEYFRAMES}</style>}
      {shown ? (
        <CanopySingleView feed={shown} spec={spec} width={width} height={height} offline={offline} ambient={ambient} snap={motion.snap} onClose={only ? undefined : close} />
      ) : (
        <>
          <Land rows={plan.rows} width={width} height={height} spec={spec} />
          {plan.cells.map((cell, i) => (
            <TreeCell key={feeds[i].id} feed={feeds[i]} cell={cell} spec={spec} offline={offline} ambient={ambient} snap={motion.snap} onOpen={open} />
          ))}
        </>
      )}
    </div>
  );
}
