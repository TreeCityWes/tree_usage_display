"use client";

import { memo, useEffect, useMemo, useRef, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { BARE_BUTTON, groundInk, sameCellProps, useFeedSelection } from "@/components/faces/meridian-tessera-shared";
import type { FaceProps } from "@/components/faces/types";
import { useSettledFeeds } from "@/components/faces/use-settled-feeds";
import { alphaBlend } from "@/lib/contrast";
import {
  arcadeBoard,
  arcadeCard,
  arcadeSingle,
  arcadeStatus,
  arcadeTime,
  barCells,
  energyLeft,
  HEADER,
  hiScore,
  litCells,
  nextReset,
} from "@/lib/faces/arcade-layout";
import { fitLetters, LETTER_H, letterPath, letterWidth, scorePath, scoreWidth, SCORE_H, sprite, SPRITE_H, SPRITE_KEYS, SPRITE_W, spriteFor } from "@/lib/faces/arcade-pixels";
import { etaBare, headlineWindow, isMuted, otherWindows, severity, windowName } from "@/lib/faces/plain-words";
import type { ThemeSpec } from "@/lib/theme";
import { etaTone, hasReset, isIdle, pctText, tileDescription, type Box } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

/** One beat of the cabinet's clock. Two repaints a second instead of a running animation. */
const BEAT_MS = 500;
const beatCss = (flash: string) =>
  `.arcade-hop{transform:none}` +
  `[data-beat="2"] .arcade-hop-slow,[data-beat="1"] .arcade-hop-fast,[data-beat="3"] .arcade-hop-fast{transform:translateY(-1px)}` +
  `[data-beat="1"] .arcade-blink,[data-beat="3"] .arcade-blink{fill:${flash}}`;

type Inks = { text: string; dim: string; line: string; panel: string; accent: string; ok: string; warn: string; crit: string; fill: Record<"ok" | "warn" | "crit" | "dim", string>; unlit: string; sprites: readonly (readonly [string, string])[] };

function inksOf(spec: ThemeSpec): Inks {
  const accent = groundInk(spec, spec.accent);
  return {
    text: spec.text,
    dim: groundInk(spec),
    line: spec.line,
    panel: spec.panel,
    accent,
    ok: groundInk(spec, spec.glow),
    warn: groundInk(spec, spec.warn),
    crit: groundInk(spec, spec.crit),
    fill: { ok: spec.glow, warn: spec.warn, crit: spec.crit, dim: spec.dim },
    unlit: alphaBlend(110, spec.line, spec.panel),
    // Body and trim. The cast shares three costumes, so neighbours rarely match.
    sprites: [
      [spec.glow, spec.accent],
      [spec.accent, spec.text],
      [spec.text, spec.accent],
    ],
  };
}

/** Device pixels per CSS px, live: a pixel of the face is a whole number of them. */
function useDpr(): number {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener("resize", onChange);
      return () => window.removeEventListener("resize", onChange);
    },
    () => window.devicePixelRatio || 1,
    () => 1,
  );
}

function Letters({ x, y, children, fill, scale = 1, className }: { x: number; y: number; children: string; fill: string; scale?: number; className?: string }) {
  if (!children) return null;
  return <path d={letterPath(children)} fill={fill} className={className} transform={`translate(${x} ${y})${scale === 1 ? "" : ` scale(${scale})`}`} />;
}

/** Letters ending at `x`. */
function LettersEnd({ x, y, children, fill }: { x: number; y: number; children: string; fill: string }) {
  return (
    <Letters x={x - letterWidth(children)} y={y} fill={fill}>
      {children}
    </Letters>
  );
}

/** A card with nipped corners; `thick` doubles the frame so an alarm reads without its colour. */
function Panel({ w, h, fill, frame, thick }: { w: number; h: number; fill: string; frame: string; thick: boolean }) {
  const edge = `M2 0h${w - 4}v1h-${w - 4}zM2 ${h - 1}h${w - 4}v1h-${w - 4}zM0 2h1v${h - 4}h-1zM${w - 1} 2h1v${h - 4}h-1zM1 1h1v1h-1zM${w - 2} 1h1v1h-1zM1 ${h - 2}h1v1h-1zM${w - 2} ${h - 2}h1v1h-1z`;
  const inner = `M2 1h${w - 4}v1h-${w - 4}zM2 ${h - 2}h${w - 4}v1h-${w - 4}zM1 2h1v${h - 4}h-1zM${w - 2} 2h1v${h - 4}h-1z`;
  return (
    <>
      <path d={`M2 0h${w - 4}v1h1v1h1v${h - 4}h-1v1h-1v1h-${w - 4}v-1h-1v-1h-1v-${h - 4}h1v-1h1z`} fill={fill} />
      <path d={thick ? edge + inner : edge} fill={frame} />
    </>
  );
}

/** The energy bar: a frame, unlit cells, and lit cells that go out one by one. */
function Energy({ box, left, fill, frame, unlit, snap }: { box: Box; left: number | null; fill: string; frame: string; unlit: string; snap: boolean }) {
  const cells = barCells(box.w);
  // The frame hugs its cells: the odd pixels stay outside it.
  const w = cells * 4 + 3;
  const lit = left === null ? 0 : litCells(left, cells);
  const h = box.h - 4;
  const row = Array.from({ length: cells }, (_, i) => `M${i * 4} 0h3v${h}h-3z`).join("");
  return (
    <g transform={`translate(${box.x} ${box.y})`}>
      <path d={`M1 0h${w - 2}v1h-${w - 2}zM1 ${box.h - 1}h${w - 2}v1h-${w - 2}zM0 1h1v${box.h - 2}h-1zM${w - 1} 1h1v${box.h - 2}h-1z`} fill={frame} />
      <g transform="translate(2 2)">
        <path d={row} fill={unlit} />
        <path
          d={row}
          fill={fill}
          style={{
            // In steps of a cell: 4 of the row's 4n-1 pixels each.
            clipPath: `inset(0 ${((cells - lit) * 4 * 100) / (cells * 4 - 1)}% 0 0)`,
            transition: snap ? "none" : `clip-path 800ms steps(${Math.min(cells, 16)})`,
          }}
        />
      </g>
    </g>
  );
}

function Player({ id, x, y, scale, ink, muted, ko, hop }: { id: string; x: number; y: number; scale: number; ink: Inks; muted: boolean; ko: boolean; hop: "slow" | "fast" | null }) {
  const key = spriteFor(id);
  const art = sprite(key);
  const [body, trim] = ink.sprites[Math.max(0, SPRITE_KEYS.indexOf(key)) % ink.sprites.length];
  const grey = muted || ko;
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <g className={hop ? `arcade-hop arcade-hop-${hop}` : undefined}>
        <path d={art.body} fill={grey ? ink.fill.dim : body} />
        <path d={art.trim} fill={grey ? ink.line : trim} />
        {ko && !muted && <path d={art.eyes} fill={ink.fill.crit} />}
      </g>
    </g>
  );
}

type Reading = { muted: boolean; tone: "ok" | "warn" | "crit" | "dim"; words: string[]; left: number | null };

function readingOf(feed: DeviceFeed, w: DeviceWindow | undefined, offline: boolean): Reading {
  const { words, tone } = arcadeStatus(feed, w, offline);
  return { muted: isMuted(feed, offline), tone, words, left: w ? energyLeft(w) : null };
}

const hopOf = (r: Reading): "slow" | "fast" | null => (r.muted || r.left === 0 ? null : r.tone === "ok" ? "slow" : "fast");
const firstFitting = (words: readonly string[], w: number) => words.find((s) => letterWidth(s) <= w) ?? fitLetters(words[words.length - 1], w);
const frameInk = (ink: Inks, tone: Reading["tone"]) => (tone === "warn" ? ink.fill.warn : tone === "crit" ? ink.fill.crit : ink.line);

/** The time to reset, or the money left on a balance; empty when there is neither. */
function clockText(w: DeviceWindow | undefined, brief = true): string {
  if (!w || isIdle(w)) return "";
  if (w.k === "BAL") return w.d ?? "";
  return hasReset(w) ? `⧖${arcadeTime(w.r, brief)}` : "";
}

type CardProps = {
  box: Box;
  /** Rows kept for other windows, the same along a row of cards so its players line up. */
  extra: number;
  feed: DeviceFeed;
  ink: Inks;
  unit: number;
  offline: boolean;
  snap: boolean;
  onOpen: (id: string) => void;
};

function Card({ box, extra, feed, ink, unit, offline, snap, onOpen }: CardProps) {
  const win = headlineWindow(feed);
  const others = otherWindows(feed);
  const r = readingOf(feed, win, offline);
  const g = arcadeCard(box.w, box.h, extra);
  // The bar is this limit's; the frame and the words are the plan's.
  const own = win ? severity(win) : "ok";
  const paint = r.muted || r.tone === "dim" ? "dim" : own === "full" ? "crit" : own;
  const strong = r.muted ? ink.dim : ink.text;
  // The run-out takes the status line, else a line of its own under the player, else the reset's place.
  const early = !r.muted && feed.eta ? etaBare(feed.eta).map((t) => t.toUpperCase()) : null;
  const said = letterWidth(r.words[0]) <= g.status.w;
  const note = early && !said && g.note ? ([r.words[0], ...early].find((t) => letterWidth(t) <= g.note!.w) ?? "") : "";
  const clock = r.muted || (early && (said || note)) ? "" : early ? (early.find((t) => letterWidth(feed.n) + 5 + letterWidth(t) <= g.name.w) ?? early.at(-1)!) : clockText(win);
  const clockW = clock ? letterWidth(clock) + 5 : 0;
  const name = fitLetters(feed.n, g.name.w - clockW);
  const full = r.left === null ? "--" : `${r.left}%`;
  // "100%" is four characters wide; where that would push LEFT off the card the sign goes.
  const beside = g.stacked ? g.score.x + scoreWidth(full) * g.score.scale : g.left.x + letterWidth("LEFT") + (scoreWidth(full) * g.score.scale - g.score.w);
  const scoreText = beside > box.w - 5 ? full.replace("%", "") : full;
  return (
    <button
      type="button"
      aria-label={tileDescription(feed)}
      onClick={() => onOpen(feed.id)}
      style={{ ...BARE_BUTTON, left: box.x * unit, top: box.y * unit, width: box.w * unit, height: box.h * unit }}
    >
      <Screen w={box.w} h={box.h} unit={unit}>
        <Panel w={box.w} h={box.h} fill={ink.panel} frame={r.muted ? ink.line : frameInk(ink, r.tone)} thick={!r.muted && r.tone === "crit"} />
        <Letters x={g.name.x} y={g.name.y} fill={strong}>
          {name}
        </Letters>
        {clock && (
          <LettersEnd x={g.name.x + g.name.w} y={g.name.y} fill={early ? ink[etaTone(feed)] : ink.dim}>
            {clock}
          </LettersEnd>
        )}
        {g.sprite && <Player id={feed.id} x={g.sprite.x} y={g.sprite.y} scale={g.sprite.scale} ink={ink} muted={r.muted} ko={r.left === 0} hop={hopOf(r)} />}
        <path d={scorePath(scoreText)} fill={strong} transform={`translate(${g.score.x} ${g.score.y}) scale(${g.score.scale})`} />
        {r.left !== null && (
          <Letters x={g.stacked ? g.left.x : g.score.x + scoreWidth(scoreText) * g.score.scale + 3} y={g.left.y} fill={ink.dim}>
            LEFT
          </Letters>
        )}
        <Letters x={g.status.x} y={g.status.y} fill={ink[r.tone]} className={r.tone === "crit" ? "arcade-blink" : undefined}>
          {firstFitting(r.words, g.status.w)}
        </Letters>
        {note && g.note && (
          <Letters x={g.note.x} y={g.note.y} fill={ink[etaTone(feed)]}>
            {note}
          </Letters>
        )}
        <Energy box={g.bar} left={r.left} fill={ink.fill[paint]} frame={strong} unlit={ink.unlit} snap={snap} />
        {g.extras.map((slot, i) => (others[i] ? <Extra key={`${others[i].k}-${i}`} box={others.length === 1 ? { ...slot, w: g.bar.w } : slot} w={others[i]} ink={ink} muted={r.muted} snap={snap} /> : null))}
      </Screen>
    </button>
  );
}

/** Another window in one line: its code, a small bar, and the percent left. */
function Extra({ box, w, ink, muted, snap }: { box: Box; w: DeviceWindow; ink: Inks; muted: boolean; snap: boolean }) {
  const left = energyLeft(w);
  const code = fitLetters(w.k, 17);
  const value = `${left}%`;
  const level = severity(w);
  const tone = muted ? "dim" : level === "full" ? "crit" : level;
  const bar: Box = { x: box.x + letterWidth(code) + 3, y: box.y, w: box.w - letterWidth(code) - letterWidth(value) - 6, h: LETTER_H };
  return (
    <>
      <Letters x={box.x} y={box.y} fill={ink.dim}>
        {code}
      </Letters>
      {bar.w >= 11 && <Energy box={bar} left={left} fill={ink.fill[tone]} frame={ink.line} unlit={ink.unlit} snap={snap} />}
      <LettersEnd x={box.x + box.w} y={box.y} fill={tone === "ok" ? ink.text : ink[tone]}>
        {value}
      </LettersEnd>
    </>
  );
}

const PlayerCard = memo(Card, (a, b) => {
  const p = a.box;
  const q = b.box;
  return p.x === q.x && p.y === q.y && p.w === q.w && p.h === q.h && sameCellProps({ ...a, box: null }, { ...b, box: null });
});

/** An SVG of whole pixels, `unit` CSS px each, with every edge on the grid. */
function Screen({ w, h, unit, children }: { w: number; h: number; unit: number; children: ReactNode }) {
  return (
    <svg aria-hidden="true" width={w * unit} height={h * unit} viewBox={`0 0 ${w} ${h}`} shapeRendering="crispEdges" style={{ display: "block" }}>
      {children}
    </svg>
  );
}

function Marquee({ feeds, w, unit, ink, offline }: { feeds: readonly DeviceFeed[]; w: number; unit: number; ink: Inks; offline: boolean }) {
  const best = hiScore(feeds, offline);
  const reset = nextReset(feeds, offline);
  // A board only a few letters wide says HI, so the name still fits.
  const label = letterWidth(`HI-SCORE  ${best?.n.slice(0, 9) ?? ""} 100%`) <= w ? "HI-SCORE" : "HI";
  const next = reset === null ? "" : `NEXT RESET ${arcadeTime(reset)}`;
  const x = letterWidth(label) + 7;
  const options = best ? [`${best.n} ${pctText(best.p)} USED`, `${best.n} ${pctText(best.p)}`] : ["---"];
  const both = options.find((s) => x + letterWidth(s) + 14 + letterWidth(next) <= w);
  // On a narrow board the name gives way, never the percent.
  const tail = best ? ` ${pctText(best.p)}` : "";
  const score = both ?? options.find((s) => letterWidth(s) <= w - x) ?? `${fitLetters(best?.n ?? "", w - x - letterWidth(tail) - 1)}${tail}`;
  return (
    <Screen w={w} h={HEADER} unit={unit}>
      <Letters x={1} y={2} fill={ink.accent}>
        {label}
      </Letters>
      <Letters x={x} y={2} fill={ink.text}>
        {score}
      </Letters>
      {both && next && (
        <LettersEnd x={w - 1} y={2} fill={ink.dim}>
          {next}
        </LettersEnd>
      )}
    </Screen>
  );
}

/** The single view: the player at full size, and an energy panel for every window. */
export function ArcadeSingleView({ feed, spec, width, height, dpr, offline, snap, back }: {
  feed: DeviceFeed;
  spec: ThemeSpec;
  width: number;
  height: number;
  dpr: number;
  offline: boolean;
  snap: boolean;
  back: boolean;
}) {
  const ink = inksOf(spec);
  const head = headlineWindow(feed);
  const windows: (DeviceWindow | undefined)[] = [head, ...otherWindows(feed)];
  const g = arcadeSingle(windows.length, width, height, dpr);
  const r = readingOf(feed, head, offline);
  const p = g.player;
  const sw = g.spriteScale * SPRITE_W;
  const sh = g.spriteScale * SPRITE_H;
  const lines = [
    { text: fitLetters(feed.n, p.w - 8), fill: r.muted ? ink.dim : ink.text, blink: false },
    { text: firstFitting(r.words, p.w - 8), fill: ink[r.tone], blink: r.tone === "crit" },
  ].filter((l) => l.text);
  const linesH = lines.length * (LETTER_H + 4) - 4;
  // The name doubles where the card has the room.
  const big = letterWidth(lines[0].text) * 2 <= p.w - 8 && sh + 6 + linesH + LETTER_H <= p.h - 10 ? 2 : 1;
  const blockH = sh + 6 + linesH + (big - 1) * LETTER_H;
  const y0 = p.y + Math.max(5, Math.floor((p.h - blockH) / 2));
  const middle = (w: number) => p.x + Math.floor((p.w - w) / 2);
  return (
    <Screen w={g.w} h={g.h} unit={g.unit}>
      <Letters x={1} y={2} fill={ink.accent}>
        {back ? "< ALL PLAYERS" : "1 PLAYER GAME"}
      </Letters>
      <g transform={`translate(${p.x} ${p.y})`}>
        <Panel w={p.w} h={p.h} fill={ink.panel} frame={r.muted ? ink.line : frameInk(ink, r.tone)} thick={!r.muted && r.tone === "crit"} />
      </g>
      <Player id={feed.id} x={middle(sw)} y={y0} scale={g.spriteScale} ink={ink} muted={r.muted} ko={r.left === 0} hop={hopOf(r)} />
      {lines.map((l, i) => (
        <Letters key={i} x={middle(letterWidth(l.text) * (i === 0 ? big : 1))} y={y0 + sh + 6 + i * (LETTER_H + 4) + (i > 0 ? (big - 1) * LETTER_H : 0)} scale={i === 0 ? big : 1} fill={l.fill} className={l.blink ? "arcade-blink" : undefined}>
          {l.text}
        </Letters>
      ))}
      {g.rows.map((row, i) => (
        <WindowPanel key={windows[i] ? `${windows[i]?.k}-${i}` : "waiting"} box={row} w={windows[i]} ink={ink} muted={r.muted} snap={snap} />
      ))}
    </Screen>
  );
}

function WindowPanel({ box, w, ink, muted, snap }: { box: Box; w: DeviceWindow | undefined; ink: Inks; muted: boolean; snap: boolean }) {
  const level = w ? severity(w) : "ok";
  const tone = muted || !w ? "dim" : level === "full" ? "crit" : level;
  const left = w ? energyLeft(w) : null;
  const inner = box.w - 10;
  // The score doubles and triples where the panel is tall enough; the bar takes a share of what remains.
  const scale = Math.max(1, Math.min(4, Math.floor((box.h - 10 - LETTER_H - 4 - 4 - 9) / SCORE_H), Math.floor((inner * 0.55) / 28)));
  const barH = Math.max(7, Math.min(18, Math.floor((box.h - 10 - LETTER_H - scale * SCORE_H) * 0.5)));
  const used = w && !isIdle(w) ? `${pctText(w.p)} USED` : w ? "NOT STARTED" : "";
  const gap = Math.max(2, Math.floor((box.h - 10 - LETTER_H - scale * SCORE_H - barH) / 2));
  const scoreY = 5 + LETTER_H + gap;
  const label = w ? windowName(w.k) : "NO READING YET";
  const clock = clockText(w, false);
  const score = left === null ? "--" : `${left}%`;
  const strong = muted || !w ? ink.dim : ink.text;
  const scoreW = scoreWidth(score) * scale;
  const usedFits = 5 + scoreW + 3 + letterWidth("LEFT") + 6 + letterWidth(used) <= box.w - 5;
  const money = w?.d && w.k !== "BAL" ? `${w.d} SPENT` : "";
  return (
    <g transform={`translate(${box.x} ${box.y})`}>
      <Panel w={box.w} h={box.h} fill={ink.panel} frame={tone === "dim" ? ink.line : frameInk(ink, tone)} thick={tone === "crit"} />
      <Letters x={5} y={5} fill={strong}>
        {fitLetters(label, inner - (clock ? letterWidth(clock) + 6 : 0))}
      </Letters>
      {clock && (
        <LettersEnd x={5 + inner} y={5} fill={w?.k === "BAL" && !muted ? ink.text : ink.dim}>
          {clock}
        </LettersEnd>
      )}
      <path d={scorePath(score)} fill={strong} transform={`translate(5 ${scoreY}) scale(${scale})`} />
      {left !== null && (
        <Letters x={5 + scoreW + 3} y={scoreY + scale * SCORE_H - LETTER_H} fill={ink.dim}>
          LEFT
        </Letters>
      )}
      {used && usedFits && (
        <LettersEnd x={5 + inner} y={scoreY + scale * SCORE_H - LETTER_H} fill={tone === "ok" || tone === "dim" ? ink.dim : ink[tone]}>
          {used}
        </LettersEnd>
      )}
      {money && scale > 1 && usedFits && (
        <LettersEnd x={5 + inner} y={scoreY + scale * SCORE_H - LETTER_H * 2 - 4} fill={ink.dim}>
          {money}
        </LettersEnd>
      )}
      <Energy box={{ x: 5, y: box.h - 5 - barH, w: inner, h: barH }} left={left} fill={ink.fill[tone]} frame={strong} unlit={ink.unlit} snap={snap} />
    </g>
  );
}

/** See src/lib/faces/arcade-layout.ts for the grammar. Tap a player for its page; tap again, or wait a minute, to return. */
export function ArcadeFace({ feeds: live, spec, width, height, offline, ambient, motion }: FaceProps) {
  const feeds = useSettledFeeds(live, motion);
  const { selected, open, close } = useFeedSelection(feeds);
  const ink = useMemo(() => inksOf(spec), [spec]);
  const dpr = useDpr();
  const root = useRef<HTMLDivElement>(null);
  const beating = ambient === "live" && !motion.snap;
  // The beat is an attribute on the root, so it never renders React.
  useEffect(() => {
    const el = root.current;
    if (!el || !beating) return;
    let n = 0;
    const id = window.setInterval(() => {
      n = (n + 1) % 4;
      el.dataset.beat = String(n);
    }, BEAT_MS);
    return () => {
      window.clearInterval(id);
      delete el.dataset.beat;
    };
  }, [beating]);
  if (!(width > 0) || !(height > 0)) return null;
  const frame: CSSProperties = { position: "absolute", inset: 0, width, height, overflow: "hidden" };
  const single = selected ?? (feeds.length === 1 ? feeds[0] : null);
  const board = arcadeBoard(feeds.length, width, height, dpr);
  const extraAt = (y: number) => Math.max(0, ...feeds.map((f, i) => (board.cards[i].y === y ? otherWindows(f).length : 0)));
  const view = single && <ArcadeSingleView feed={single} spec={spec} width={width} height={height} dpr={dpr} offline={offline} snap={motion.snap} back={feeds.length > 1} />;
  return (
    <div ref={root} style={frame}>
      {beating && <style>{beatCss(ink.text)}</style>}
      {single ? (
        feeds.length > 1 ? (
          <button type="button" aria-label={`${tileDescription(single)}. Show all players.`} onClick={close} style={{ ...BARE_BUTTON, inset: 0, width, height }}>
            {view}
          </button>
        ) : (
          <div role="group" aria-label={tileDescription(single)}>
            {view}
          </div>
        )
      ) : (
        <>
          <Marquee feeds={feeds} w={board.w} unit={board.unit} ink={ink} offline={offline} />
          {feeds.map((feed, i) => (
            <PlayerCard key={feed.id} box={board.cards[i]} extra={extraAt(board.cards[i].y)} feed={feed} ink={ink} unit={board.unit} offline={offline} snap={motion.snap} onOpen={open} />
          ))}
        </>
      )}
    </div>
  );
}
