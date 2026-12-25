"use client";

import { memo, type CSSProperties } from "react";
import type { FaceProps } from "@/components/faces/types";
import { useFeedFocus } from "@/components/phone/feed-focus";
import { dimText, levelColor } from "@/components/phone-tile";
import { contrastRatio } from "@/lib/contrast";
import { resetDuration } from "@/lib/display";
import {
  IDLE_NEEDLE_T,
  LABEL_OUT,
  PEG_T,
  arcPath,
  canChrome,
  clampPct,
  detailFrames,
  meterAngle,
  meterDial,
  numeralBox,
  polar,
  rackSlots,
  type Box,
} from "@/lib/faces/drawer-meters-layout";
import { etaParts } from "@/lib/faces/plain-words";
import type { ThemeSpec } from "@/lib/theme";
import {
  IDLE_WORD,
  WINDOW_WORDS,
  dialWindow,
  feedState,
  hasReset,
  isIdle,
  pctText,
  spokenDuration,
  stateText,
  statusItem,
  tileDescription,
  windowWord,
  etaTone,
  lampLevel,
} from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

const LCD = "var(--font-lcd), ui-monospace, Consolas, monospace";

type CanProps = {
  spec: ThemeSpec;
  box: Box;
  title: string;
  feed: DeviceFeed;
  windows: readonly DeviceWindow[];
  offline: boolean;
  snap: boolean;
  delay: number;
  sig: string;
  button: boolean;
  label: string;
  onSelect?: () => void;
};

function feedSig(feed: DeviceFeed): string {
  return [
    feed.id,
    feed.n,
    feed.lv,
    feed.p,
    feed.g,
    feed.st ?? "",
    feed.login ?? "",
    feed.eta ?? "",
    feed.pd ?? "",
    feed.wa ?? "",
    feed.ca ?? "",
    feed.w.map((w) => [w.k, w.p, w.lv, w.r ?? "", w.d ?? "", w.i ?? ""].join(",")).join(";"),
  ].join("|");
}

/** A role that clears `bg` by 3:1, preferring the earlier candidates. Graphics, not body text. */
function inkOn(spec: ThemeSpec, bg: string, prefer: string[]): string {
  for (const color of prefer) if (contrastRatio(color, bg) >= 3) return color;
  return prefer[prefer.length - 1] ?? spec.text;
}

function dimOn(spec: ThemeSpec, bg: string): string {
  const dim = dimText(spec);
  if (contrastRatio(dim, bg) >= 4.5) return dim;
  return spec.text;
}

function needlePaint(spec: ThemeSpec, lv: AlertLevel, role: "a" | "b", quiet: boolean, idle: boolean): string {
  if (quiet || idle) return inkOn(spec, spec.text, [spec.dim, spec.line, spec.bg]);
  if (lv === "warn" || lv === "crit") return levelColor(spec, lv);
  if (role === "b") return inkOn(spec, spec.text, [spec.accent, spec.bg, spec.line]);
  return inkOn(spec, spec.text, [spec.bg, spec.line, spec.panel]);
}

/** Amber on a pale dial all but vanishes: such a mark gets a dark edge, as on the CYD. */
const faintOn = (spec: ThemeSpec, color: string) => (color === spec.warn || color === spec.crit) && contrastRatio(color, spec.text) < 3;

function captionPaint(spec: ThemeSpec, lv: AlertLevel, quiet: boolean, dim: boolean): string {
  if (quiet || dim) return dimOn(spec, spec.panel);
  if (lv === "warn" || lv === "crit") return levelColor(spec, lv);
  return contrastRatio(spec.glow, spec.panel) >= 3 ? spec.glow : spec.text;
}

/** Numeral sits on an ink (`bg`) window, so ok uses `glow` rather than the needle's ink. */
function numeralPaint(spec: ThemeSpec, lv: AlertLevel, quiet: boolean): string {
  if (quiet) return dimOn(spec, spec.bg);
  if (lv === "warn" || lv === "crit") return levelColor(spec, lv);
  return contrastRatio(spec.glow, spec.bg) >= 3 ? spec.glow : spec.text;
}

/** `aside` closes the line on the right: when the window resets, or `OUT …` when it runs out first. `needle` keys the line to its pointer. */
type Caption = { text: string; lv: AlertLevel; dim: boolean; title?: string; aside?: { text: string; tone: "warn" | "crit" | "dim"; title?: string }; needle?: 0 | 1 };

/** An 11 px caption's width, near enough to decide what fits. */
const captionW = (text: string) => text.length * 6.7;
const NEEDLE_KEY_W = 20;

function windowLabel(code: string, wide: boolean): string {
  if (!wide || !WINDOW_WORDS[code]) return code;
  return windowWord(code, 96, 11);
}

function captionsFor(feed: DeviceFeed, windows: readonly DeviceWindow[], lines: number, width: number): Caption[] {
  const wide = width > 134;
  const state = feedState(feed);
  const word = stateText(feed);
  if (windows.length === 0) {
    const empty: Caption[] = [
      { text: state ?? "waiting", lv: "ok", dim: true },
      { text: "NO WINDOW", lv: "ok", dim: true },
    ];
    return empty.slice(0, Math.max(1, lines));
  }
  const full = etaParts(feed.eta);
  /** The window the forecast is about: the lead one unless the text names another. */
  const fills = !state && feed.eta ? (windows.find((w) => w.k === full?.window) ?? (full?.window ? undefined : windows[0])) : undefined;
  const placed = new Set<DeviceWindow>();
  const primary: Caption[] = windows.map((w, i) => {
    const text = `${windowLabel(w.k, wide)} ${isIdle(w) ? IDLE_WORD : pctText(w.p)}`;
    const line: Caption = { text, lv: isIdle(w) ? "ok" : w.lv, dim: isIdle(w), ...(i < 2 && windows.length > 1 && wide ? { needle: i as 0 | 1 } : {}) };
    const room = width - captionW(text) - NEEDLE_KEY_W - 8;
    const eta = w === fills ? feed.eta!.replace(/^\w+ (?=OUT)/, "") : state ? "" : (w.o ?? "");
    const left = !isIdle(w) && hasReset(w) && w.k !== "BAL" ? resetDuration(w.r) : "";
    const fit = (eta ? [eta, eta.replace("OUT ", "")] : left ? [`RESET ${left}`, left] : []).find((t) => captionW(t) <= room);
    if (!fit || lines < 2) return line;
    placed.add(w);
    return { ...line, aside: { text: fit, tone: !eta ? "dim" : w === fills ? etaTone(feed) : w.lv === "crit" ? "crit" : "warn", ...(left && !eta ? { title: spokenDuration(w.r!) } : {}) } };
  });
  const extra: Caption[] = [];
  if (fills && !placed.has(fills)) extra.push({ text: feed.eta!, lv: etaTone(feed), dim: false });
  for (const w of windows) {
    if (isIdle(w)) continue;
    if (hasReset(w) && w.k !== "BAL" && (!placed.has(w) || w === fills)) extra.push({ text: `${windows.length > 1 ? `${w.k} ` : ""}RESET ${resetDuration(w.r)}`, lv: "ok", dim: true, title: spokenDuration(w.r) });
    if (w.d) extra.push({ text: w.d, lv: "ok", dim: true });
  }
  if (feed.eta && !fills && !state) extra.push({ text: feed.eta, lv: etaTone(feed), dim: false });
  if (feed.pd && !windows.some((w) => w.d)) extra.push({ text: feed.pd, lv: "ok", dim: true });
  const worst = primary.reduce<AlertLevel>((lv, line) => (line.lv === "crit" || lv === "crit" ? "crit" : line.lv === "warn" || lv === "warn" ? "warn" : "ok"), "ok");
  if (lines <= 1) {
    const text = [word, primary.map((line) => line.text).join("  ")].filter(Boolean).join("  ");
    return [{ text, lv: state ? "ok" : worst, dim: Boolean(state) || primary.every((line) => line.dim) }];
  }
  // No line for the third limit: it takes the reset's place on the first, which every other screen shows too.
  const third = primary[lines];
  const first = primary[0];
  if (!state && third && first.aside?.tone === "dim" && captionW(first.text) + captionW(third.text) + NEEDLE_KEY_W + 8 <= width) {
    primary[0] = { ...first, aside: { text: third.text, tone: third.lv === "ok" ? "dim" : third.lv } };
  }
  const out: Caption[] = [...primary, ...extra];
  if (state && out.length + 1 > lines && out.length > 0) out[0] = { ...out[0], text: `${word}  ${out[0].text}`, dim: true, aside: undefined, needle: undefined };
  else if (state) out.unshift({ text: word, lv: "ok", dim: true });
  return out.slice(0, lines);
}

function lampKind(quiet: boolean, dormant: boolean, lv: AlertLevel): "off" | "dim" | "warn" | "crit" {
  if (quiet || dormant) return "dim";
  if (lv === "crit") return "crit";
  if (lv === "warn") return "warn";
  return "off";
}

/** Steady: a plan can be red for a day, and a lamp that blinks that long looks like the dimmer one half the time. */
function lampColor(kind: "off" | "dim" | "warn" | "crit", spec: ThemeSpec): string {
  return kind === "crit" ? spec.crit : kind === "warn" ? spec.warn : kind === "dim" ? spec.dim : spec.bg;
}

function Screw({ x, y, s, spec }: { x: number; y: number; s: number; spec: ThemeSpec }) {
  if (s < 2) return null;
  const mid = Math.floor(s / 2);
  return (
    <span aria-hidden style={{ position: "absolute", left: x, top: y, width: s, height: s, background: spec.line }}>
      <span style={{ position: "absolute", left: mid, top: 0, width: 1, height: s, background: spec.bg }} />
      <span style={{ position: "absolute", left: 0, top: mid, width: s, height: 1, background: spec.bg }} />
    </span>
  );
}

function FacePlate({ spec, plate, feed, windows, quiet, snap, delay }: { spec: ThemeSpec; plate: Box; feed: DeviceFeed; windows: readonly DeviceWindow[]; quiet: boolean; snap: boolean; delay: number }) {
  const dial = meterDial(plate.w, plate.h);
  const ink = inkOn(spec, spec.text, [spec.bg, spec.line, spec.panel]);
  const wa = Number.isFinite(feed.wa) ? (feed.wa as number) : 70;
  const ca = Number.isFinite(feed.ca) ? (feed.ca as number) : 90;
  const ticks = dial.fine ? 21 : 5;
  const step = 100 / (ticks - 1);
  const live = windows.filter((w) => !isIdle(w));
  const dormant = live.length === 0;
  const first = windows[0];
  const hero = first && !isIdle(first) ? first : dialWindow(feed);
  const numeral = hero && !dial.readout ? numeralBox(plate.w, plate.h, dial.cx, dial.cy) : null;
  const shown = hero ? pctText(hero.p).replace("%", "") : "";
  const thick = Math.max(2.75, dial.r / 32);
  const thin = Math.max(1.75, dial.r / 48);
  const reach = dial.r - (dial.r > 40 ? 10 : 6);
  const tail = Math.min(6, reach * 0.16);
  const deg = (t: number) => (meterAngle(t) * 180) / Math.PI;
  const needles = dormant
    ? [{ key: "park", t: IDLE_NEEDLE_T, color: inkOn(spec, spec.text, [spec.dim, spec.line, spec.bg]), girth: thick }]
    : windows.slice(0, 2).map((w, i) => ({
        key: `${w.k}${i}`,
        t: isIdle(w) ? IDLE_NEEDLE_T : clampPct(w.p) / 100,
        color: needlePaint(spec, w.lv, i === 0 ? "a" : "b", quiet, isIdle(w)),
        girth: i === 0 ? thick : thin,
      }));
  const faceWord = dormant ? (feed.w.length === 0 ? (feedState(feed) ?? "waiting") : IDLE_WORD) : null;
  const tween: CSSProperties = snap
    ? { transition: "none" }
    : { transition: "transform 700ms ease-out", transitionDelay: `${delay}ms` };
  return (
    <svg width={plate.w} height={plate.h} viewBox={`0 0 ${plate.w} ${plate.h}`} aria-hidden style={{ display: "block" }}>
      <rect x={0.5} y={0.5} width={Math.max(0, plate.w - 1)} height={Math.max(0, plate.h - 1)} fill={spec.text} stroke={spec.line} />
      <path d={arcPath(dial.cx, dial.cy, dial.r, 0, 1)} fill="none" stroke={ink} strokeWidth={1.5} />
      {dial.mirror && <path d={arcPath(dial.cx, dial.cy, dial.r * 0.62, 0.08, 0.92)} fill="none" stroke={spec.line} strokeWidth={1} />}
      {ca < 100 && (
        <path d={arcPath(dial.cx, dial.cy, Math.min(dial.r + 3, dial.cy - 1, dial.cx - 1, plate.w - dial.cx - 1), ca / 100, 1)} fill="none" stroke={quiet ? ink : spec.crit} strokeWidth={2} />
      )}
      {Array.from({ length: ticks }, (_, i) => {
        const t = i / (ticks - 1);
        const pct = t * 100;
        const major = !dial.fine || i % 5 === 0;
        const inner = polar(dial.cx, dial.cy, dial.r - (major ? 8 : 4), t);
        const outer = polar(dial.cx, dial.cy, dial.r - 1, t);
        let stroke = ink;
        if (!quiet && pct >= ca) stroke = spec.crit;
        else if (!quiet && Math.abs(pct - wa) <= step / 2) stroke = spec.warn;
        const at = { x1: inner.x, y1: inner.y, x2: outer.x, y2: outer.y };
        return (
          <g key={i}>
            {faintOn(spec, stroke) && <line {...at} stroke={ink} strokeWidth={(major ? 1.6 : 1) + 1.6} />}
            <line {...at} stroke={stroke} strokeWidth={major ? 1.6 : 1} />
          </g>
        );
      })}
      {dial.labels && !faceWord &&
        [0, 50, 100].map((mark) => {
          const p = polar(dial.cx, dial.cy, dial.r + LABEL_OUT, mark / 100);
          if (p.x < 8 || p.x > plate.w - 8 || p.y < 6 || p.y > plate.h - 8) return null;
          return (
            <text key={mark} x={p.x} y={p.y} fill={ink} fontSize={11} fontFamily={LCD} textAnchor={mark === 50 ? "middle" : mark ? "start" : "end"} dominantBaseline="central">
              {mark}
            </text>
          );
        })}
      {(() => {
        if (dial.labels) {
          const pin = polar(dial.cx, dial.cy, reach - 2, PEG_T);
          return <circle cx={pin.x} cy={pin.y} r={1.75} fill={spec.line} />;
        }
        const a = polar(dial.cx, dial.cy, dial.r - 2, PEG_T);
        const b = polar(dial.cx, dial.cy, dial.r + 4, PEG_T);
        return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={spec.line} strokeWidth={2} />;
      })()}
      {faceWord && (
        <text x={dial.cx} y={Math.max(14, dial.cy - Math.min(dial.r * 0.42, 36))} fill={ink} fontSize={12} fontFamily={LCD} textAnchor="middle" dominantBaseline="central">
          {faceWord}
        </text>
      )}
      {needles.map((needle) => (
        <g
          key={needle.key}
          strokeLinecap="butt"
          style={{ transform: `rotate(${deg(needle.t)}deg)`, transformOrigin: `${dial.cx}px ${dial.cy}px`, transformBox: "view-box", ...tween }}
        >
          {faintOn(spec, needle.color) && <line x1={dial.cx - tail - 1} y1={dial.cy} x2={dial.cx + reach + 1} y2={dial.cy} stroke={ink} strokeWidth={needle.girth + 2} />}
          <line x1={dial.cx - tail} y1={dial.cy} x2={dial.cx + reach} y2={dial.cy} stroke={needle.color} strokeWidth={needle.girth} />
        </g>
      ))}
      <circle cx={dial.cx} cy={dial.cy} r={Math.max(3, Math.min(5, dial.r / 12))} fill={spec.line} />
      <circle cx={dial.cx} cy={dial.cy} r={Math.max(1.5, Math.min(2.2, dial.r / 24))} fill={spec.bg} />
      {numeral && shown && (
        <>
          <rect x={numeral.x} y={numeral.y} width={numeral.w} height={numeral.h} fill={spec.bg} />
          <text x={numeral.x + numeral.w / 2} y={numeral.y + numeral.h / 2} fill={hero ? numeralPaint(spec, hero.lv, quiet) : spec.glow} fontSize={Math.min(numeral.h * 0.8, (numeral.w - 8) / (shown.length * 0.6))} fontFamily={LCD} textAnchor="middle" dominantBaseline="central">
            {shown}
          </text>
        </>
      )}
      {dial.readout && hero && (
        <>
          <rect x={dial.readout.x} y={dial.readout.y} width={dial.readout.w} height={dial.readout.h} fill={spec.bg} />
          <text x={dial.readout.x + dial.readout.w / 2} y={dial.readout.y + dial.readout.h / 2 + 1} fill={numeralPaint(spec, hero.lv, quiet)} fontSize={Math.min(dial.readout.h * 0.8, (dial.readout.w - 10) / (pctText(hero.p).length * 0.56))} fontFamily={LCD} textAnchor="middle" dominantBaseline="central">
            {pctText(hero.p)}
          </text>
          <text x={dial.readout.x + dial.readout.w / 2} y={dial.readout.y + dial.readout.h + 13} fill={ink} fontSize={12} letterSpacing="0.06em" fontFamily={LCD} textAnchor="middle" dominantBaseline="central">
            {windowLabel(hero.k, true)}
          </text>
        </>
      )}
    </svg>
  );
}

const MeterCan = memo(function MeterCan({ spec, box, title, feed, windows, offline, snap, delay, button, label, onSelect }: CanProps) {
  const state = feedState(feed);
  const quiet = offline || state !== null;
  const chrome = canChrome(box.w, box.h, box.h > 160 ? 4 : windows.length > 1 ? 2 : 2);
  const lines = captionsFor(feed, windows, chrome.lines, chrome.captions.w);
  const dormant = windows.length === 0 || windows.every(isIdle);
  const lamp = lampColor(lampKind(quiet, dormant, lampLevel(feed)), spec);
  const frame: CSSProperties = {
    position: "absolute",
    left: box.x,
    top: box.y,
    width: box.w,
    height: box.h,
    minWidth: box.w >= 44 ? 44 : undefined,
    minHeight: box.h >= 44 ? 44 : undefined,
    boxSizing: "border-box",
    overflow: "hidden",
    background: spec.panel,
    color: spec.text,
    fontFamily: LCD,
    padding: 0,
    margin: 0,
    border: "none",
    textAlign: "left",
    cursor: button ? "pointer" : "default",
  };
  const body = (
    <>
      <span aria-hidden style={{ position: "absolute", inset: 0, boxSizing: "border-box", border: `1px solid ${spec.line}`, pointerEvents: "none" }} />
      {chrome.screw > 0 && (
        <>
          <Screw x={2} y={2} s={chrome.screw} spec={spec} />
          <Screw x={box.w - chrome.screw - 2} y={2} s={chrome.screw} spec={spec} />
          <Screw x={2} y={box.h - chrome.screw - 2} s={chrome.screw} spec={spec} />
          <Screw x={box.w - chrome.screw - 2} y={box.h - chrome.screw - 2} s={chrome.screw} spec={spec} />
        </>
      )}
      <span style={{ position: "absolute", left: chrome.name.x, top: chrome.name.y, width: chrome.name.w, height: chrome.name.h, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis", fontSize: chrome.nameSize, letterSpacing: "0.06em", lineHeight: 1.1 }}>
        {title}
      </span>
      <span aria-hidden style={{ position: "absolute", left: chrome.lamp.x, top: chrome.lamp.y, width: chrome.lamp.w, height: chrome.lamp.h, boxSizing: "border-box", border: `1px solid ${spec.line}`, background: spec.bg }}>
        <span style={{ display: "block", width: "100%", height: "100%", background: lamp }} />
      </span>
      <span aria-hidden style={{ position: "absolute", left: chrome.plate.x, top: chrome.plate.y, width: chrome.plate.w, height: chrome.plate.h, overflow: "hidden", opacity: quiet ? 0.5 : 1 }}>
        <FacePlate spec={spec} plate={{ ...chrome.plate, x: 0, y: 0 }} feed={feed} windows={windows} quiet={quiet} snap={snap} delay={delay} />
      </span>
      <span style={{ position: "absolute", left: chrome.captions.x, top: chrome.captions.y, width: chrome.captions.w, height: chrome.captions.h, overflow: "hidden" }}>
        {lines.map((line, i) => (
          <span key={`${line.text}${i}`} title={line.title} style={{ display: "block", fontSize: chrome.captionSize, lineHeight: "14px", color: captionPaint(spec, line.lv, quiet, line.dim), whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {line.needle !== undefined && <span aria-hidden style={{ display: "inline-block", width: 14, height: line.needle === 0 ? 4 : 1.5, marginRight: 6, verticalAlign: "middle", background: "currentColor" }} />}
            {line.text}
            {line.aside && <span title={line.aside.title} style={{ float: "right", color: line.aside.tone === "dim" ? dimOn(spec, spec.panel) : captionPaint(spec, line.aside.tone, quiet, false) }}>{line.aside.text}</span>}
          </span>
        ))}
      </span>
    </>
  );
  if (!button) return <div style={frame}>{body}</div>;
  return (
    <button type="button" className="drawer-meters-can" aria-label={label} onClick={() => onSelect?.()} style={frame}>
      {body}
    </button>
  );
}, (a, b) => a.sig === b.sig && a.box.x === b.box.x && a.box.y === b.box.y && a.box.w === b.box.w && a.box.h === b.box.h && a.spec === b.spec && a.offline === b.offline && a.snap === b.snap && a.delay === b.delay && a.button === b.button && a.title === b.title && a.label === b.label);

/**
 * The spare bay. The CYD puts Runway here, the first limit to run out, so the phone does too. Without a
 * forecast from the server it says so only when no meter beside it shows a full time of its own.
 */
function SpareBay({ spec, box, feeds, offline }: { spec: ThemeSpec; box: Box; feeds?: readonly DeviceFeed[]; offline: boolean }) {
  const next = feeds?.find((f) => f.rw && f.rw.m >= 0 && feedState(f) === null);
  const rw = next?.rw;
  const shown = feeds !== undefined && (rw !== undefined || !feeds.some((f) => f.eta));
  const dim = dimOn(spec, spec.panel);
  // With no live reading there is no all-clear to give.
  const blind = offline || !feeds?.some((f) => feedState(f) === null);
  const value = !rw ? (blind ? "---" : "NONE DUE") : rw.m === 0 ? "OUT" : `~${resetDuration(rw.m)}`;
  const ink = !rw || offline ? dimOn(spec, spec.bg) : levelColor(spec, rw.m === 0 || next?.ol === "crit" ? "crit" : "warn");
  const well = { w: Math.min(box.w - 24, 168), h: Math.max(26, Math.min(48, box.h * 0.3)) };
  const size = Math.min(well.h * 0.62, (well.w - 12) / Math.max(1, value.length * 0.6));
  return (
    <div
      aria-hidden={!shown}
      aria-label={shown ? (rw ? `Runs out first: ${next?.n}, ${rw.m === 0 ? "out now" : `in about ${spokenDuration(rw.m)}`}` : blind ? "No live reading to forecast from" : "No limit is on course to run out") : undefined}
      role={shown ? "img" : undefined}
      style={{ position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, boxSizing: "border-box", background: spec.panel, border: `1px solid ${spec.line}`, overflow: "hidden" }}
    >
      <Screw x={3} y={3} s={3} spec={spec} />
      <Screw x={box.w - 6} y={box.h - 6} s={3} spec={spec} />
      {shown && (
        <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 6, whiteSpace: "nowrap" }}>
          <span style={{ color: dim, fontSize: 12, letterSpacing: "0.1em" }}>{rw ? `RUNWAY ${windowLabel(rw.k, box.w > 150)}` : "RUNWAY"}</span>
          <span style={{ width: well.w, height: well.h, display: "flex", alignItems: "center", justifyContent: "center", background: spec.bg, border: `1px solid ${spec.line}`, boxSizing: "border-box", color: ink, fontSize: size }}>{value}</span>
          {next && <span style={{ maxWidth: box.w - 16, overflow: "hidden", textOverflow: "ellipsis", color: spec.text, fontSize: 12, letterSpacing: "0.06em" }}>{next.n}</span>}
        </div>
      )}
    </div>
  );
}

function headerBits(feed: DeviceFeed, quiet: boolean): { text: string; tone: "warn" | "crit" | "dim" }[] {
  const state = feedState(feed);
  const bits: { text: string; tone: "warn" | "crit" | "dim" }[] = [];
  if (state) bits.push({ text: state, tone: "dim" });
  if (feed.eta) bits.push({ text: feed.eta, tone: quiet ? "dim" : etaTone(feed) });
  if (feed.pd) bits.push({ text: feed.pd, tone: "dim" });
  const status = statusItem(feed);
  if (status && !bits.some((bit) => bit.text.toLowerCase() === status.text.toLowerCase())) bits.push({ text: status.text, tone: quiet ? "dim" : status.tone });
  for (const w of feed.w) {
    if (isIdle(w) || !w.d || bits.some((bit) => bit.text === w.d)) continue;
    bits.push({ text: w.d, tone: "dim" });
  }
  return bits;
}

/** A can's windows in the rack: the worst live one first (it owns the numeral), then payload order. */
function worstFirst(feed: DeviceFeed): DeviceWindow[] {
  const worst = dialWindow(feed);
  return (worst ? [worst, ...feed.w.filter((w) => w !== worst)] : feed.w).slice(0, 3);
}

/**
 * Junk-drawer VU rack. The printed card is the `text` role and the ink is `bg`,
 * so the same drawing reads on a cream card and on a light theme's dark card.
 * `selectedId` is only for static previews; the live face keeps the tap itself.
 */
export function DrawerMetersFace({ feeds, spec, width, height, offline, motion, fontEpoch, selectedId }: FaceProps & { selectedId?: string | null }) {
  void fontEpoch;
  const [picked, pick] = useFeedFocus(feeds);
  const activeId = selectedId !== undefined ? selectedId : picked;
  const selected = activeId ? feeds.find((feed) => feed.id === activeId) : undefined;
  // Remaining wait until the demo's shared clock. Read here so the first paint already holds.
  // eslint-disable-next-line react-hooks/purity -- startAt is an epoch; the delay is max(0, startAt - now)
  const delay = motion.snap || motion.startAt == null ? 0 : Math.max(0, motion.startAt - Date.now());
  const root: CSSProperties = { position: "relative", width, height, overflow: "hidden", background: spec.bg, color: spec.text, fontFamily: LCD, userSelect: "none" };
  if (!(width > 0) || !(height > 0)) return <div style={root} />;
  const rack = rackSlots(feeds.length, width, height);
  const detail = selected ? detailFrames(Math.max(1, Math.min(3, selected.w.length)), width, height) : null;
  const quietSelected = selected ? offline || feedState(selected) !== null : false;
  return (
    <div style={root}>
      <style>{`.drawer-meters-can{outline:none}.drawer-meters-can:focus-visible{outline:2px solid ${spec.glow};outline-offset:-2px}`}</style>
      {feeds.length === 0 && (
        <div style={{ position: "absolute", inset: 8, background: spec.panel, border: `1px solid ${spec.line}`, color: dimOn(spec, spec.panel), display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, letterSpacing: "0.12em" }}>
          EMPTY
        </div>
      )}
      {!detail &&
        rack.empties.map((box, i) => <SpareBay key={`empty${i}`} spec={spec} box={box} feeds={i === 0 ? feeds : undefined} offline={offline} />)}
      {!detail &&
        feeds.map((feed, i) => (
          <MeterCan
            key={`${feed.id}:${i}`}
            spec={spec}
            box={rack.cells[i]}
            title={feed.n}
            feed={feed}
            windows={worstFirst(feed)}
            offline={offline}
            snap={motion.snap}
            delay={delay}
            sig={feedSig(feed)}
            button
            label={tileDescription(feed)}
            onSelect={() => pick(feed.id)}
          />
        ))}
      {detail && selected && (
        <button type="button" className="drawer-meters-can" aria-label={tileDescription(selected)} onClick={() => pick(null)} style={{ position: "absolute", inset: 0, minWidth: 44, minHeight: 44, padding: 0, margin: 0, border: "none", background: spec.bg, color: spec.text, fontFamily: LCD, textAlign: "left", cursor: "pointer" }}>
          <span style={{ position: "absolute", left: 8, top: 0, right: 8, height: detail.header.h, display: "flex", alignItems: "center", gap: 8, overflow: "hidden" }}>
            <strong style={{ fontSize: Math.max(14, Math.min(22, Math.round(detail.header.h * 0.55))), letterSpacing: "0.08em", fontWeight: 650, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{selected.n}</strong>
            {headerBits(selected, quietSelected).map((bit) => (
              <span key={bit.text} style={{ fontSize: 12, color: bit.tone === "dim" ? dimOn(spec, spec.bg) : spec[bit.tone], whiteSpace: "nowrap" }}>{bit.text}</span>
            ))}
          </span>
          {(selected.w.length === 0 ? [undefined] : selected.w.slice(0, 3)).map((win, i) => {
            const frame = detail.frames[i];
            if (!frame) return null;
            return (
              <MeterCan
                key={win ? `${win.k}${i}` : "waiting"}
                spec={spec}
                box={frame}
                title={win ? windowLabel(win.k, frame.w > 140) : (feedState(selected) ?? "waiting")}
                feed={selected}
                windows={win ? [win] : []}
                offline={offline}
                snap={motion.snap}
                delay={delay}
                sig={`${feedSig(selected)}#${win?.k ?? "wait"}`}
                button={false}
                label=""
              />
            );
          })}
        </button>
      )}
    </div>
  );
}
