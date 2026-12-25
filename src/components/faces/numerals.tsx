"use client";

import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { BARE_BUTTON, groundInk, sameCellProps, useFeedSelection } from "@/components/faces/meridian-tessera-shared";
import type { FaceProps } from "@/components/faces/types";
import { useSettledFeeds } from "@/components/faces/use-settled-feeds";
import { ARCHIVO, DWELL_MS, fitFigure, newlyCritical, nextOnStage, numeralsPlan, stageOrder } from "@/lib/faces/numerals-layout";
import {
  etaSentence,
  headlineWindow,
  isMuted,
  otherWindows,
  plainDuration,
  severity,
  severityWords,
  wholePct,
  windowName,
  windowSentence,
  type Severity,
  etaBare,
  outWords,
} from "@/lib/faces/plain-words";
import type { ThemeSpec } from "@/lib/theme";
import { etaTone, feedState, hasReset, isIdle, pctText, tileDescription, type Box } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

const FONT = "var(--font-numerals), 'Archivo', 'Roboto', 'Helvetica Neue', Arial, sans-serif";
const ENTER = "numerals-enter";
const KEYFRAMES = `@keyframes ${ENTER}{from{opacity:0;transform:translateY(6%)}to{opacity:1;transform:none}}`;
const BAR_TWEEN = "transform 700ms cubic-bezier(0.2, 0.7, 0.2, 1)";
const ONE_LINE: CSSProperties = { overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" };

type Inks = { text: string; dim: string; line: string; ground: string; ok: string; warn: string; crit: string };

function inksOf(spec: ThemeSpec): Inks {
  return {
    text: spec.text,
    dim: groundInk(spec),
    line: spec.line,
    ground: spec.bg,
    ok: groundInk(spec, spec.glow),
    warn: groundInk(spec, spec.warn),
    crit: groundInk(spec, spec.crit),
  };
}

/** What the figure prints: the percent, or a word when there is none. */
function figureText(w: DeviceWindow | undefined): string {
  return !w ? "--" : isIdle(w) ? "idle" : pctText(w.p);
}

const levelInk = (ink: Inks, level: Severity, ok: string) => (level === "ok" ? ok : level === "warn" ? ink.warn : ink.crit);

/** The percent (or a word when there is none), fitted to `box`. */
function BigFigure({ w, box, color, wide, sign }: { w: DeviceWindow | undefined; box: Box; color: string; wide: boolean; sign: boolean }) {
  const text = figureText(w);
  const digits = text.replace("%", "");
  const withSign = sign && text.endsWith("%");
  const fig = fitFigure(digits.length, box.w, box.h, withSign);
  const top = box.y + (wide ? (box.h - fig.h) / 2 : box.h - fig.h) - ARCHIVO.capTop * fig.fontSize;
  return (
    <span
      style={{
        position: "absolute",
        left: box.x - fig.fontSize * 0.03,
        top,
        display: "flex",
        alignItems: "flex-start",
        fontSize: fig.fontSize,
        fontStretch: `${fig.stretch}%`,
        fontWeight: 800,
        lineHeight: 1,
        whiteSpace: "nowrap",
        color,
      }}
    >
      <span>{digits}</span>
      {withSign && <span style={{ fontSize: fig.sign, marginLeft: "0.02em", marginTop: ARCHIVO.capTop * (fig.fontSize - fig.sign) }}>%</span>}
    </span>
  );
}

/** A percent whose form carries its level: plain, outlined when close, reversed when nearly out. */
function Value({ w, ink, muted, size }: { w: DeviceWindow | undefined; ink: Inks; muted: boolean; size: number }) {
  if (!w || isIdle(w)) return <span style={{ fontSize: size, fontWeight: 600, lineHeight: 1.2, color: ink.dim }}>{w ? "idle" : "--"}</span>;
  const level = muted ? "ok" : severity(w);
  const solid = level === "crit" || level === "full";
  return (
    <span
      style={{
        fontSize: size,
        fontWeight: 800,
        lineHeight: 1.2,
        whiteSpace: "nowrap",
        padding: level === "ok" ? 0 : "0 4px",
        borderRadius: 3,
        boxShadow: level === "warn" ? `inset 0 0 0 1.5px ${ink.warn}` : undefined,
        background: solid ? ink.crit : undefined,
        color: muted ? ink.dim : solid ? ink.ground : level === "warn" ? ink.warn : ink.text,
      }}
    >
      {pctText(w.p)}
    </span>
  );
}

function Bar({ w, ink, muted, snap }: { w: DeviceWindow | undefined; ink: Inks; muted: boolean; snap: boolean }) {
  const share = w && !isIdle(w) ? Math.min(100, wholePct(w.p)) / 100 : 0;
  return (
    <span aria-hidden="true" style={{ display: "block", height: 3, background: ink.line, overflow: "hidden" }}>
      <span
        style={{
          display: "block",
          height: "100%",
          background: muted || !w ? ink.dim : levelInk(ink, severity(w), ink.ok),
          transform: `scaleX(${share})`,
          transformOrigin: "left",
          transition: snap ? "none" : BAR_TWEEN,
        }}
      />
    </span>
  );
}

type ItemProps = { box: Box; title: string; aside: string; asideInk?: string; w: DeviceWindow | undefined; ink: Inks; muted: boolean; current: boolean; snap: boolean };

/** One strip cell: name over percent over a thin bar. */
function StripItem({ box, title, aside, asideInk, w, ink, muted, current, snap }: ItemProps) {
  const size = box.w >= 88 ? 18 : 16;
  return (
    <span style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "0 5px 3px", boxSizing: "border-box", borderTop: `3px solid ${current ? ink.text : ink.line}` }}>
      <span style={{ ...ONE_LINE, paddingTop: 3, fontSize: 12, fontWeight: 600, fontStretch: box.w >= 88 ? "88%" : "72%", lineHeight: 1.15, color: current && !muted ? ink.text : ink.dim }}>{title}</span>
      <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <Value w={w} ink={ink} muted={muted} size={size} />
        {aside && box.w >= 120 && <span style={{ ...ONE_LINE, fontSize: 13, fontWeight: 500, color: asideInk ?? ink.dim }}>{aside}</span>}
      </span>
      <Bar w={w} ink={ink} muted={muted} snap={snap} />
    </span>
  );
}

/** The run-out beside a strip percent, if there is one: the whole time, or its short form. "" when it does not fit `w`. */
function stripOut(feed: DeviceFeed, w: number, offline: boolean, brief: boolean): string | null {
  if (!feed.eta || isMuted(feed, offline)) return null;
  const win = headlineWindow(feed);
  const forms = etaBare(feed.eta);
  const text = (brief ? forms.at(-1) : forms[0]) ?? "";
  return text.length * 8.6 <= w - 10 - 6 - (win ? pctText(win.p).length * 11 + 8 : 0) ? text : "";
}

const PlanItem = memo(function PlanItem({
  x, y, w, h, feed, brief, ink, offline, current, snap, onOpen,
}: { brief: boolean; x: number; y: number; w: number; h: number; feed: DeviceFeed; ink: Inks; offline: boolean; current: boolean; snap: boolean; onOpen: (id: string) => void }) {
  const win = headlineWindow(feed);
  const muted = isMuted(feed, offline);
  // A plan that runs out early says when, where the others print their reset.
  const early = stripOut(feed, w, offline, brief);
  const aside = early !== null ? early : !muted && win && hasReset(win) && win.k !== "BAL" ? plainDuration(win.r, true) : "";
  return (
    <button type="button" aria-label={tileDescription(feed)} aria-current={current || undefined} onClick={() => onOpen(feed.id)} style={{ ...BARE_BUTTON, left: x, top: y, width: w, height: h }}>
      <StripItem box={{ x, y, w, h }} title={feed.n} aside={aside} asideInk={early !== null ? levelInk(ink, etaTone(feed), ink.text) : undefined} w={win} ink={ink} muted={muted} current={current} snap={snap} />
    </button>
  );
}, sameCellProps);

/** A plan's name beside its figure: a long one drops a size and takes a second line. */
function PlanName({ children, size, color }: { children: string; size: number; color: string }) {
  const long = children.length > 11;
  return (
    <span style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: long ? 2 : 1, overflow: "hidden", flexShrink: 0, overflowWrap: "anywhere", fontSize: long ? size * 0.76 : size, fontWeight: 800, lineHeight: 1.12, color }}>{children}</span>
  );
}

/** The words that finish the figure. */
function Words({ feed, win, box, size, nameSize, showName, sign, ink, offline }: {
  feed: DeviceFeed; win: DeviceWindow | undefined; box: Box; size: number; nameSize: number; showName: boolean; sign: boolean; ink: Inks; offline: boolean;
}) {
  const muted = isMuted(feed, offline);
  const level = win ? severity(win) : "ok";
  const out = muted ? null : outWords(feed);
  const note = out ? out.text : feedState(feed) === "tracked" ? "Tracked only" : muted || !win ? "" : severityWords(feed, win);
  const chip = out ? out.tone : level;
  const eta = muted ? "" : etaSentence(feed.eta);
  const pct = sign && win && !isIdle(win) && pctText(win.p).endsWith("%") ? "% " : "";
  return (
    <span style={{ position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, display: "flex", flexDirection: "column", justifyContent: showName ? "center" : "flex-start", gap: size * 0.4, overflow: "hidden" }}>
      {showName && <PlanName size={nameSize} color={muted ? ink.dim : ink.text}>{feed.n}</PlanName>}
      <span style={{ fontSize: size, fontWeight: 500, lineHeight: 1.25, color: muted ? ink.dim : ink.text }}>
        {pct && <span style={{ fontSize: size * 1.7, fontWeight: 800, lineHeight: 1 }}>{pct}</span>}
        {windowSentence(feed, win, { offline })}
      </span>
      {note && (
        <span style={{ fontSize: size, fontWeight: 800, lineHeight: 1.2 }}>
          <span
            style={{
              padding: chip === "ok" ? 0 : "1px 8px",
              borderRadius: 3,
              color: muted ? ink.dim : chip === "warn" ? ink.warn : ink.ground,
              background: !muted && (chip === "crit" || chip === "full") ? ink.crit : undefined,
              boxShadow: !muted && chip === "warn" ? `inset 0 0 0 2px ${ink.warn}` : undefined,
            }}
          >
            {note}
          </span>
        </span>
      )}
      {eta && <span style={{ fontSize: Math.max(14, size * 0.74), lineHeight: 1.3, color: ink.dim }}>{eta}</span>}
    </span>
  );
}

/** Every window of the held plan, in the room the words had. */
function WindowTable({ feed, box, size, showName, nameSize, ink, offline }: { feed: DeviceFeed; box: Box; size: number; showName: boolean; nameSize: number; ink: Inks; offline: boolean }) {
  const muted = isMuted(feed, offline);
  const rows = [headlineWindow(feed), ...otherWindows(feed)].filter((w): w is DeviceWindow => w !== undefined);
  const eta = muted ? "" : etaSentence(feed.eta);
  const state = offline ? "Link lost, last readings" : feedState(feed) === "stale" ? "Old readings" : feedState(feed) === "tracked" ? "Tracked only" : "";
  return (
    <span style={{ position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, display: "flex", flexDirection: "column", justifyContent: "space-between", overflow: "hidden" }}>
      {showName && <PlanName size={nameSize * 0.8} color={muted ? ink.dim : ink.text}>{feed.n}</PlanName>}
      <span style={{ display: "block" }}>
        {rows.length === 0 && <span style={{ fontSize: size * 0.8, color: ink.dim }}>Waiting for the first reading</span>}
        {rows.map((w, i) => (
          <span key={`${w.k}-${i}`} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", borderTop: `1px solid ${ink.line}`, fontSize: Math.max(14, size * 0.74), lineHeight: 1.2 }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ ...ONE_LINE, display: "block", fontWeight: 600, color: muted ? ink.dim : ink.text }}>{windowName(w.k)}</span>
              <span style={{ ...ONE_LINE, display: "block", fontSize: 13, color: ink.dim }}>
                {[w.d && `${w.d} ${w.k === "BAL" ? "left" : "spent"}`, hasReset(w) && w.k !== "BAL" && `resets in ${plainDuration(w.r)}`, isIdle(w) && "nothing used yet"].filter(Boolean).join(", ") || " "}
              </span>
            </span>
            <Value w={w} ink={ink} muted={muted} size={Math.max(18, size)} />
          </span>
        ))}
      </span>
      <span style={{ display: "flex", alignItems: "baseline", gap: 12, fontSize: 14, lineHeight: 1.3, color: ink.dim }}>
        <span style={{ flex: 1, minWidth: 0 }}>{state || (eta && <span style={{ color: levelInk(ink, etaTone(feed), ink.text) }}>{eta}</span>)}</span>
        <span style={{ flexShrink: 0, color: ink.text, textDecoration: "underline", textUnderlineOffset: 3 }}>All plans</span>
      </span>
    </span>
  );
}

/**
 * Which plan is on stage. It moves on by itself (see DWELL_MS), jumps to a plan
 * the moment it turns critical, and stands still while a plan is held.
 */
function useStage(feeds: readonly DeviceFeed[], held: DeviceFeed | null): DeviceFeed | null {
  const order = useMemo(() => stageOrder(feeds), [feeds]);
  const [at, setAt] = useState<string | null>(null);
  const criticalKey = feeds.filter((f) => f.lv === "crit" && feedState(f) === null).map((f) => f.id).sort().join("\n");
  const [seen, setSeen] = useState(criticalKey);
  if (seen !== criticalKey) {
    const jump = newlyCritical(feeds, new Set(seen.split("\n")));
    setSeen(criticalKey);
    if (jump) setAt(jump);
  }
  const current = order.find((f) => f.id === at) ?? order[0] ?? null;
  const ids = useRef<string[]>([]);
  useEffect(() => {
    ids.current = order.map((f) => f.id);
  }, [order]);
  const currentId = current?.id ?? null;
  const dwell = current && feedState(current) === null ? DWELL_MS[current.lv] : DWELL_MS.ok;
  const moves = held === null && order.length > 1;
  useEffect(() => {
    if (!moves) return;
    const id = window.setTimeout(() => setAt(nextOnStage(ids.current, currentId)), dwell);
    return () => window.clearTimeout(id);
  }, [moves, currentId, dwell]);
  return held ?? current;
}

/** See src/lib/faces/numerals-layout.ts for the grammar. */
export function NumeralsFace({ feeds: live, spec, width, height, offline, motion, fontEpoch }: FaceProps) {
  const feeds = useSettledFeeds(live, motion);
  const { selected: held, open, close } = useFeedSelection(feeds);
  const stage = useStage(feeds, feeds.length > 1 ? held : null);
  const ink = useMemo(() => inksOf(spec), [spec]);
  if (!(width > 0) || !(height > 0)) return null;
  const root: CSSProperties = { position: "absolute", inset: 0, width, height, overflow: "hidden", fontFamily: FONT, fontVariantNumeric: "tabular-nums", color: ink.text };
  if (!stage) {
    return <div style={{ ...root, display: "grid", placeItems: "center", fontSize: 22, color: ink.dim }}>No plans to show</div>;
  }
  const solo = feeds.length === 1;
  const detail = held !== null && !solo;
  const win = headlineWindow(stage);
  const plan = numeralsPlan(solo ? (stage.w.length > 1 ? stage.w.length : 0) : feeds.length, width, height, figureText(win).replace("%", "").length);
  const muted = isMuted(stage, offline);
  const color = !win || isIdle(win) || muted ? ink.dim : levelInk(ink, severity(win), ink.text);
  // On a tall screen the digits take the whole width and the percent sign opens the sentence below.
  const words = { feed: stage, box: plan.words, size: plan.textSize, nameSize: plan.nameSize, showName: plan.wide, ink, offline };
  const scene = (
    <span key={`${stage.id}${detail ? "-held" : ""}`} style={{ position: "absolute", inset: 0, animation: motion.snap ? undefined : `${ENTER} 420ms cubic-bezier(0.2, 0.7, 0.2, 1)` }}>
      {plan.name && (
        <span style={{ position: "absolute", left: plan.name.x, width: plan.name.w, top: plan.name.y, display: "flex", alignItems: "baseline", gap: 12 }}>
          <span style={{ ...ONE_LINE, flex: 1, minWidth: 0, fontSize: Math.max(18, Math.min(plan.nameSize, (plan.name.w - (detail ? 70 : 0)) / (stage.n.length * 0.72))), fontWeight: 800, lineHeight: 1.2, color: muted ? ink.dim : ink.text }}>{stage.n}</span>
          {detail && win && <span style={{ fontSize: 16, color: ink.dim }}>{windowName(win.k)}</span>}
        </span>
      )}
      <BigFigure w={win} box={plan.figure} color={color} wide={plan.wide} sign={plan.wide} />
      {detail ? <WindowTable {...words} /> : <Words {...words} win={win} sign={!plan.wide} />}
    </span>
  );
  // One plan's time too long for its cell shortens them all, so the strip never mixes two forms.
  const brief = feeds.some((feed, i) => plan.items[i] && stripOut(feed, plan.items[i].w, offline, false) === "");
  const stageBox: CSSProperties = { ...BARE_BUTTON, left: 0, top: 0, width, height: plan.strip.y };
  return (
    <div data-fonts={fontEpoch} style={root}>
      {!motion.snap && <style>{KEYFRAMES}</style>}
      {solo ? (
        <div role="group" aria-label={tileDescription(stage)} style={{ ...stageBox, cursor: undefined }}>
          {scene}
        </div>
      ) : (
        <button
          type="button"
          aria-label={detail ? `${tileDescription(stage)}. Held. Show all plans in turn.` : `${tileDescription(stage)}. Hold this plan and show every window.`}
          onClick={() => (detail ? close() : open(stage.id))}
          style={stageBox}
        >
          {scene}
        </button>
      )}
      {solo
        ? plan.items.map((box, i) => {
            const w = [win, ...otherWindows(stage)][i];
            return (
              <span key={w ? `${w.k}-${i}` : i} style={{ position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h }}>
                <StripItem box={box} title={w ? windowName(w.k) : ""} aside={w && !muted && hasReset(w) && w.k !== "BAL" ? plainDuration(w.r, true) : ""} w={w} ink={ink} muted={muted} current={i === 0} snap={motion.snap} />
              </span>
            );
          })
        : feeds.map((feed, i) => {
            const box = plan.items[i];
            return <PlanItem key={feed.id} x={box.x} y={box.y} w={box.w} h={box.h} feed={feed} brief={brief} ink={ink} offline={offline} current={feed.id === stage.id} snap={motion.snap} onOpen={detail && feed.id === stage.id ? close : open} />;
          })}
    </div>
  );
}
