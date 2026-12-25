"use client";

import { memo, useMemo, type CSSProperties } from "react";
import { BARE_BUTTON, groundInk, sameCellProps, useFeedSelection } from "@/components/faces/meridian-tessera-shared";
import type { FaceProps } from "@/components/faces/types";
import { useSettledFeeds } from "@/components/faces/use-settled-feeds";
import { almanacBoxes, almanacCell, almanacSingle, FIGURE, levelFigures, MASTHEAD_H, type AlmanacCell, type AlmanacRule } from "@/lib/faces/almanac-layout";
import {
  byUrgency,
  etaSentence,
  headlineWindow,
  isMuted,
  otherWindows,
  plainDuration,
  severity,
  severityWords,
  windowName,
  windowSentence,
  outWords,
  type Severity,
} from "@/lib/faces/plain-words";
import type { ThemeSpec } from "@/lib/theme";
import { feedState, hasReset, isIdle, pctText, tileDescription } from "@/lib/tile-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

const SERIF = "var(--font-almanac), 'Old Standard TT', 'Iowan Old Style', Georgia, 'Times New Roman', serif";
const PRINT = "almanac-print";
/** A new figure comes up out of the paper, as an e-ink panel settles. Nothing moves otherwise. */
const KEYFRAMES = `@keyframes ${PRINT}{from{opacity:0}to{opacity:1}}`;
const ONE_LINE: CSSProperties = { overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" };

type Inks = { text: string; dim: string; line: string; paper: string; warn: string; crit: string };

/** Every ink reads on both the page ground and the header's paler panel (the page fades between them). */
function inksOf(spec: ThemeSpec): Inks {
  return {
    text: spec.text,
    dim: groundInk(spec),
    line: spec.line,
    paper: spec.bg,
    warn: groundInk(spec, spec.warn),
    crit: groundInk(spec, spec.crit),
  };
}

function severityInk(ink: Inks, level: Severity): string {
  return level === "ok" ? ink.text : level === "warn" ? ink.warn : ink.crit;
}

/** `62%` as printed; a word in italic when there is no figure to print. */
function Figure({ w, size, color, print }: { w: DeviceWindow | undefined; size: number; color: string; print: boolean }) {
  const idle = w !== undefined && isIdle(w);
  if (!w || idle) {
    return (
      <span style={{ fontSize: Math.min(size * 0.8, 88), lineHeight: `${size * (FIGURE.cap + 0.1)}px`, fontStyle: "italic", color }}>{idle ? "Idle" : "—"}</span>
    );
  }
  const text = pctText(w.p);
  const sign = text.endsWith("%");
  return (
    <span
      key={text}
      style={{
        display: "inline-flex",
        alignItems: "flex-start",
        height: size * (FIGURE.cap + 0.1),
        fontSize: size,
        lineHeight: 1,
        letterSpacing: "-0.02em",
        color,
        animation: print ? `${PRINT} 600ms ease-out` : undefined,
      }}
    >
      <span style={{ marginTop: `-${FIGURE.capTop}em`, marginLeft: "-0.03em" }}>{sign ? text.slice(0, -1) : text}</span>
      {sign && <span style={{ fontSize: `${FIGURE.percentScale}em`, marginTop: `-${FIGURE.capTop}em`, marginLeft: "-0.08em" }}>%</span>}
    </span>
  );
}

/** A name; reversed out of a solid block when its plan is nearly out, underscored when it is getting close. */
function Name({ children, level, size, ink, muted }: { children: string; level: Severity; size: number; ink: Inks; muted: boolean }) {
  const alarm = !muted && (level === "crit" || level === "full");
  const close = !muted && level === "warn";
  return (
    <span
      style={{
        ...ONE_LINE,
        display: "inline-block",
        maxWidth: "100%",
        boxSizing: "border-box",
        verticalAlign: "top",
        fontSize: size,
        lineHeight: 1.3,
        letterSpacing: "0.07em",
        color: alarm ? ink.paper : muted ? ink.dim : ink.text,
        background: alarm ? ink.crit : undefined,
        padding: alarm ? "0 6px" : undefined,
        borderBottom: close ? `2px solid ${ink.warn}` : undefined,
      }}
    >
      {children}
    </span>
  );
}

/** Another window as a table row: its name, the time to its reset where there is room, its percent. */
function TableRow({ w, cell, ink, muted }: { w: DeviceWindow; cell: AlmanacCell; ink: Inks; muted: boolean }) {
  const level = severity(w);
  const flagged = level !== "ok" && !muted;
  const reset = cell.box.w >= 150 && !cell.shared && hasReset(w) && !muted && w.k !== "BAL";
  return (
    <span style={{ display: "flex", flex: cell.shared ? 1 : undefined, minWidth: 0, alignItems: "center", gap: 8, height: cell.rowH, boxSizing: "border-box", borderTop: `1px solid ${ink.line}`, fontSize: cell.textSize, color: ink.dim }}>
      <span style={{ ...ONE_LINE, lineHeight: 1.2, flex: 1, minWidth: 0 }}>{windowName(w.k)}</span>
      {reset && <span style={{ whiteSpace: "nowrap" }}>{plainDuration(w.r ?? 0, true)}</span>}
      <span style={{ minWidth: cell.shared ? undefined : "2.6em", textAlign: "right", whiteSpace: "nowrap", color: muted || isIdle(w) ? ink.dim : severityInk(ink, level), textDecoration: flagged ? "underline" : undefined }}>
        {isIdle(w) ? <em>idle</em> : pctText(w.p)}
      </span>
    </span>
  );
}

type EntryProps = {
  cell: AlmanacCell;
  feed: DeviceFeed;
  /** The window set in the figure. */
  win: DeviceWindow | undefined;
  /** What heads the entry: the plan on the page, the window in the single view. */
  title: string;
  /** Other windows set as table rows. */
  table: DeviceWindow[];
  eta: string;
  ink: Inks;
  offline: boolean;
  print: boolean;
};

/** One entry: name, figure, sentence, and the other windows as a small table at the foot. */
function Entry({ cell, feed, win, title, table, eta, ink, offline, print }: EntryProps) {
  const muted = isMuted(feed, offline);
  const level = win ? severity(win) : "ok";
  const state = feedState(feed);
  const out = eta && !muted ? outWords(feed) : null;
  const note = state === "tracked" ? "Tracked only" : muted ? "" : cell.large || !out ? (win ? severityWords(feed, win) : "") : out.text;
  const alarm = !muted && level === "ok" && out ? out.tone : out?.tone === "crit" ? "crit" : level;
  const color = muted || !win || isIdle(win) ? ink.dim : severityInk(ink, level);
  return (
    <span style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <span style={{ display: "block", height: cell.nameH, flexShrink: 0, overflow: "hidden" }}>
        <Name level={alarm} size={cell.nameSize} ink={ink} muted={muted}>
          {title}
        </Name>
      </span>
      <span style={{ display: "block", height: cell.figureH, flexShrink: 0, marginTop: 6, whiteSpace: "nowrap" }}>
        <Figure w={win} size={cell.figure} color={color} print={print} />
      </span>
      <span
        style={{
          display: "-webkit-box",
          WebkitBoxOrient: "vertical",
          WebkitLineClamp: cell.lines,
          maxHeight: cell.textH,
          overflow: "hidden",
          fontSize: cell.textSize,
          lineHeight: 1.25,
          color: muted ? ink.dim : ink.text,
        }}
      >
        {windowSentence(feed, win, { offline, brief: !cell.large })}.
        {note && <em style={{ color: muted ? ink.dim : severityInk(ink, cell.large || !out ? level : out.tone) }}> {out ? note : note.replace(" ", "\u00a0")}.</em>}
        {cell.large && out && <em style={{ color: severityInk(ink, out.tone) }}> {eta}.</em>}
      </span>
      {cell.rows > 0 && (
        <span style={{ display: "flex", flexDirection: cell.shared ? "row" : "column", gap: cell.shared ? 14 : 0, marginTop: "auto", flexShrink: 0 }}>
          {table.slice(0, cell.shared ? 2 : cell.rows).map((w, i) => (
            <TableRow key={`${w.k}-${i}`} w={w} cell={cell} ink={ink} muted={muted} />
          ))}
        </span>
      )}
    </span>
  );
}

function sentenceChars(feed: DeviceFeed, w: DeviceWindow | undefined, offline: boolean, brief: boolean): number {
  const out = brief && !isMuted(feed, offline) ? outWords(feed) : null;
  const note = out ? out.text : w && !isMuted(feed, offline) ? severityWords(feed, w) : feedState(feed) === "tracked" ? "Tracked only" : "";
  return windowSentence(feed, w, { offline, brief }).length + 1 + (note ? note.length + 2 : 0);
}

const digitsOf = (w: DeviceWindow | undefined) => (w && !isIdle(w) ? pctText(w.p).replace("%", "").length : 2);

/** Sizes an entry for its own words; large cells get the long sentence and the pace. */
function planEntry(box: AlmanacCell["box"], feed: DeviceFeed, w: DeviceWindow | undefined, rows: number, offline: boolean): AlmanacCell {
  const brief = almanacCell(box, { digits: 2, rows: 0, chars: 1 }).large === false;
  const pace = !brief && !isMuted(feed, offline) ? etaSentence(feed.eta).length + 2 : 0;
  return almanacCell(box, { digits: digitsOf(w), rows, chars: sentenceChars(feed, w, offline, brief) + pace });
}

type PlanProps = { cell: AlmanacCell; feed: DeviceFeed; ink: Inks; offline: boolean; print: boolean; onOpen: (id: string) => void };

const AlmanacPlan = memo(
  function AlmanacPlan({ cell, feed, ink, offline, print, onOpen }: PlanProps) {
    const { x, y, w, h } = cell.box;
    // The fullest of the other windows come first, so a short table drops the one that matters least.
    const rest = otherWindows(feed);
    const table = cell.rows > 0 && !cell.shared && cell.rows < rest.length ? [...rest].sort((a, b) => b.p - a.p) : rest;
    return (
      <button type="button" aria-label={tileDescription(feed)} onClick={() => onOpen(feed.id)} style={{ ...BARE_BUTTON, left: x, top: y, width: w, height: h }}>
        <Entry cell={cell} feed={feed} win={headlineWindow(feed)} title={feed.n} table={table} eta={etaSentence(feed.eta)} ink={ink} offline={offline} print={print} />
      </button>
    );
  },
  (a, b) => JSON.stringify(a.cell) === JSON.stringify(b.cell) && sameCellProps({ ...a, cell: null }, { ...b, cell: null }),
);

function Rules({ rules, ink }: { rules: AlmanacRule[]; ink: Inks }) {
  return rules.map((r, i) => (
    <span key={i} aria-hidden="true" style={{ position: "absolute", left: r.x, top: r.y, width: r.w, height: r.h, background: r.ink === "text" ? ink.text : ink.line }} />
  ));
}

/** One plan as a full page: the same entry for every window it has. */
export function AlmanacSingleView({ feed, spec, width, height, offline, print, back }: {
  feed: DeviceFeed;
  spec: ThemeSpec;
  width: number;
  height: number;
  offline: boolean;
  print: boolean;
  /** Show the way back (there are other plans to go back to). */
  back: boolean;
}) {
  const ink = inksOf(spec);
  const head = headlineWindow(feed);
  const windows = [head, ...otherWindows(feed)];
  const { boxes, rules } = almanacSingle(windows.length, width, height);
  const sized = boxes.map((box, i) => planEntry(box, i === 0 ? feed : { ...feed, eta: undefined }, windows[i], 0, offline));
  // Two windows stand level; the first of three leads.
  const cells = sized.length > 2 ? [sized[0], ...levelFigures(sized.slice(1))] : levelFigures(sized);
  return (
    <span style={{ position: "absolute", inset: 0 }}>
      <span style={{ position: "absolute", left: 2, right: 2, top: 0, height: MASTHEAD_H, display: "flex", alignItems: "center", gap: 16, borderBottom: `3px double ${ink.text}` }}>
        <span style={{ ...ONE_LINE, flex: 1, minWidth: 0, fontSize: 26, lineHeight: 1.2, letterSpacing: "0.05em", color: isMuted(feed, offline) ? ink.dim : ink.text }}>{feed.n}</span>
        {back && <em style={{ flexShrink: 0, fontSize: 16, color: ink.dim }}>All plans</em>}
      </span>
      <Rules rules={rules} ink={ink} />
      {boxes.map((box, i) => {
        const w = windows[i];
        const eta = i === 0 ? etaSentence(feed.eta) : "";
        return (
          <span key={w ? `${w.k}-${i}` : "waiting"} style={{ position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h }}>
            <Entry
              cell={cells[i]}
              feed={feed}
              win={w}
              title={w ? windowName(w.k) : "No reading yet"}
              table={[]}
              eta={eta}
              ink={ink}
              offline={offline}
              print={print}
            />
          </span>
        );
      })}
    </span>
  );
}

/** See src/lib/faces/almanac-layout.ts for the grammar. Tap an entry for its page; tap again, or wait a minute, to return. */
export function AlmanacFace({ feeds: live, spec, width, height, offline, motion, fontEpoch }: FaceProps) {
  const feeds = useSettledFeeds(live, motion);
  const { selected, open, close } = useFeedSelection(feeds);
  const ink = useMemo(() => inksOf(spec), [spec]);
  const print = !motion.snap;
  if (!(width > 0) || !(height > 0)) return null;
  const root: CSSProperties = { position: "absolute", inset: 0, width, height, overflow: "hidden", fontFamily: SERIF, color: ink.text };
  const single = selected ?? (feeds.length === 1 ? feeds[0] : null);
  if (single) {
    const page = <AlmanacSingleView feed={single} spec={spec} width={width} height={height} offline={offline} print={print} back={selected !== null && feeds.length > 1} />;
    return (
      <div data-fonts={fontEpoch} style={root}>
        {print && <style>{KEYFRAMES}</style>}
        {feeds.length > 1 ? (
          <button type="button" aria-label={`${tileDescription(single)}. Show all plans.`} onClick={close} style={{ ...BARE_BUTTON, inset: 0, width, height }}>
            {page}
          </button>
        ) : (
          <div role="group" aria-label={tileDescription(single)}>
            {page}
          </div>
        )}
      </div>
    );
  }
  const { boxes, rules } = almanacBoxes(feeds.length, width, height);
  // From four plans up the most urgent leads the page; the rest keep their places.
  const lead = feeds.length >= 4 ? byUrgency(feeds)[0] : null;
  const order = lead ? [lead, ...feeds.filter((f) => f !== lead)] : feeds;
  const sized = order.map((feed, i) => planEntry(boxes[i], feed, headlineWindow(feed), otherWindows(feed).length, offline));
  const cells = lead ? [sized[0], ...levelFigures(sized.slice(1))] : levelFigures(sized);
  return (
    <div data-fonts={fontEpoch} style={root}>
      {print && <style>{KEYFRAMES}</style>}
      {feeds.length === 0 && <em style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontSize: 18, color: ink.dim }}>No plans to report</em>}
      <Rules rules={rules} ink={ink} />
      {order.map((feed, i) => (
        <AlmanacPlan key={feed.id} cell={cells[i]} feed={feed} ink={ink} offline={offline} print={print} onOpen={open} />
      ))}
    </div>
  );
}
