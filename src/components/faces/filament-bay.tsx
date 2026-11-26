"use client";

import { memo, useEffect, useState, type CSSProperties } from "react";
import type { FaceProps } from "@/components/faces/types";
import { dimText, levelColor } from "@/components/phone-tile";
import { contrastRatio } from "@/lib/contrast";
import { resetDuration } from "@/lib/display";
import {
  IDLE_TUBES,
  barCountFor,
  barGap,
  barSlots,
  detailFrames,
  digitSegs,
  filamentCan,
  litBars,
  percentTubes,
  placeDigits,
  rackSlots,
  segPoints,
  type Box,
} from "@/lib/faces/filament-bay-layout";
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
  statusItem,
  tileDescription,
  windowWord,
} from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

const LCD = "var(--font-lcd), ui-monospace, Consolas, monospace";

function feedSig(feed: DeviceFeed): string {
  return [
    feed.id,
    feed.n,
    feed.lv,
    feed.p,
    feed.g,
    feed.st ?? "",
    feed.eta ?? "",
    feed.pd ?? "",
    feed.wa ?? "",
    feed.ca ?? "",
    feed.w.map((w) => [w.k, w.p, w.lv, w.r ?? "", w.d ?? "", w.i ?? ""].join(",")).join(";"),
  ].join("|");
}

function inkOn(spec: ThemeSpec, bg: string, prefer: string[]): string {
  for (const color of prefer) if (contrastRatio(color, bg) >= 3) return color;
  return prefer[prefer.length - 1] ?? spec.text;
}

function dimOn(spec: ThemeSpec, bg: string): string {
  const dim = dimText(spec);
  if (contrastRatio(dim, bg) >= 4.5) return dim;
  return spec.text;
}

/** Lit filament. Window A is `glow`; window B is `accent`, unless that window is warn or crit. */
function filamentOn(spec: ThemeSpec, lv: AlertLevel, role: "a" | "b", quiet: boolean): string {
  if (quiet) return inkOn(spec, spec.bg, [dimText(spec), spec.text, spec.dim]);
  if (lv === "warn" || lv === "crit") return levelColor(spec, lv);
  if (role === "b") return inkOn(spec, spec.bg, [spec.accent, spec.glow, spec.text]);
  return inkOn(spec, spec.bg, [spec.glow, spec.text, spec.accent]);
}

function captionPaint(spec: ThemeSpec, lv: AlertLevel, quiet: boolean, dim: boolean): string {
  if (quiet || dim) return dimOn(spec, spec.panel);
  if (lv === "warn" || lv === "crit") return levelColor(spec, lv);
  return contrastRatio(spec.glow, spec.panel) >= 3 ? spec.glow : spec.text;
}

function windowLabel(code: string, wide: boolean): string {
  if (!wide || !WINDOW_WORDS[code]) return code;
  return windowWord(code, 96, 11);
}

type Caption = { text: string; lv: AlertLevel; dim: boolean; title?: string };

function captionsFor(feed: DeviceFeed, windows: readonly DeviceWindow[], lines: number, wide: boolean): Caption[] {
  const state = feedState(feed);
  if (windows.length === 0) {
    const empty: Caption[] = [
      { text: state ?? "waiting", lv: "ok", dim: true },
      { text: "NO WINDOW", lv: "ok", dim: true },
    ];
    return empty.slice(0, Math.max(1, lines));
  }
  const primary: Caption[] = windows.map((w) =>
    isIdle(w)
      ? { text: `${windowLabel(w.k, wide)} ${IDLE_WORD}`, lv: "ok", dim: true }
      : { text: `${windowLabel(w.k, wide)} ${pctText(w.p)}`, lv: w.lv, dim: false },
  );
  const extra: Caption[] = [];
  for (const w of windows) {
    if (isIdle(w)) continue;
    if (hasReset(w)) extra.push({ text: `RESET ${resetDuration(w.r)}`, lv: "ok", dim: true, title: spokenDuration(w.r) });
    if (w.d) extra.push({ text: w.d, lv: "ok", dim: true });
  }
  if (feed.eta) extra.push({ text: feed.eta, lv: "ok", dim: true });
  if (feed.pd && !windows.some((w) => w.d)) extra.push({ text: feed.pd, lv: "ok", dim: true });
  const worst = primary.reduce<AlertLevel>((lv, line) => (line.lv === "crit" || lv === "crit" ? "crit" : line.lv === "warn" || lv === "warn" ? "warn" : "ok"), "ok");
  if (lines <= 1) {
    return [{ text: [state, primary.map((line) => line.text).join("  ")].filter(Boolean).join("  "), lv: state ? "ok" : worst, dim: Boolean(state) || primary.every((line) => line.dim) }];
  }
  const out = [...primary, ...extra];
  if (state && out.length + 1 > lines && out.length > 0) out[0] = { ...out[0], text: `${state}  ${out[0].text}`, dim: true };
  else if (state) out.unshift({ text: state, lv: "ok", dim: true });
  return out.slice(0, lines);
}

function lampKind(quiet: boolean, dormant: boolean, lv: AlertLevel): "off" | "dim" | "warn" | "crit" {
  if (quiet || dormant) return "dim";
  if (lv === "crit") return "crit";
  if (lv === "warn") return "warn";
  return "off";
}

function lampVisual(kind: "off" | "dim" | "warn" | "crit", spec: ThemeSpec, ambient: FaceProps["ambient"], snap: boolean) {
  const color = kind === "crit" ? spec.crit : kind === "warn" ? spec.warn : kind === "dim" ? spec.dim : spec.bg;
  if (kind !== "crit" || snap || ambient !== "live") {
    return { color, opacity: kind === "crit" && ambient === "static" && !snap ? 0.5 : 1, animation: undefined as string | undefined };
  }
  return { color, opacity: 1, animation: "filament-bay-lamp 560ms linear infinite" };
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

function Digits({ chars, on, spec, maxW, maxH, glass, ornament, blank }: { chars: string[]; on: string; spec: ThemeSpec; maxW: number; maxH: number; glass: boolean; ornament: boolean; blank?: string }) {
  const placed = placeDigits(maxW, maxH, chars.length, glass, ornament);
  const readable = placed?.digits.every((digit, i) => digitSegs(digit.w, digit.h, chars[i] ?? " "));
  const graphic = chars.every((ch) => ch === "-" || ch === " ");
  const fallback = graphic ? (blank ?? IDLE_WORD) : chars.join("").trim() || IDLE_WORD;
  if (!placed || !readable) {
    return <strong style={{ fontSize: Math.max(11, Math.min(42, maxH * 0.7)), color: on, fontWeight: 650, letterSpacing: "0.08em" }}>{fallback || IDLE_WORD}</strong>;
  }
  const scan = glass && ornament ? Math.max(0, Math.floor(placed.groupH / 4) - 1) : 0;
  return (
    <svg width={placed.groupW} height={placed.groupH} viewBox={`0 0 ${placed.groupW} ${placed.groupH}`} aria-hidden style={{ display: "block" }}>
      {(glass || !ornament) && <rect width={placed.groupW} height={placed.groupH} fill={spec.bg} />}
      {glass && ornament && <rect width={placed.groupW} height={2} fill={spec.dim} />}
      {Array.from({ length: scan }, (_, i) => (
        <line key={i} x1={0} y1={4 + i * 4} x2={placed.groupW} y2={4 + i * 4} stroke={spec.panel} strokeWidth={1} />
      ))}
      {placed.digits.map((digit, i) => {
        const segs = digitSegs(digit.w, digit.h, chars[i] ?? " ");
        return (
          <g key={i}>
            {digit.r > 1 && <circle cx={digit.cx} cy={digit.cy} r={digit.r} fill={spec.bg} stroke={spec.dim} strokeWidth={1.5} />}
            {segs?.map((seg) => (
              <polygon key={seg.id} points={segPoints(seg)} transform={`translate(${digit.x} ${digit.y})`} fill={seg.lit ? on : chars[i] === " " || chars[i] === "-" ? spec.bg : spec.line} fillOpacity={seg.lit ? undefined : 0.4} />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

function LampBar({ width, height, pct, color, spec, quiet, ca, wa, glass, detail, snap, delay }: { width: number; height: number; pct: number; color: string; spec: ThemeSpec; quiet: boolean; ca: number; wa: number; glass: boolean; detail: boolean; snap: boolean; delay: number }) {
  const slots = barSlots(width, barCountFor(width, detail), barGap(glass));
  const lit = litBars(slots.length, pct);
  const zone = Math.floor(slots.length * (Math.max(0, Math.min(100, ca)) / 100));
  const tick = Math.max(1, Math.round(height / 5));
  const tween: CSSProperties = snap ? { transition: "none" } : { transition: "background-color 700ms ease-out", transitionDelay: `${delay}ms` };
  return (
    <span aria-hidden style={{ position: "relative", display: "block", width, height }}>
      {slots.map((slot, i) => (
        <span key={i} style={{ position: "absolute", left: slot.x, top: 0, width: slot.w, height, background: i < lit ? color : spec.line, ...tween }}>
          {i >= lit && i >= zone && !quiet && <span style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: tick, background: spec.crit }} />}
        </span>
      ))}
      {!quiet && slots.length > 1 && (
        <span style={{ position: "absolute", top: -1, width: 1, height: height + 2, left: `${Math.max(0, Math.min(100, wa))}%`, background: spec.warn }} />
      )}
    </span>
  );
}

type BayProps = {
  spec: ThemeSpec;
  box: Box;
  title: string;
  feed: DeviceFeed;
  /** Tubes and the long bar. Other windows of this bay are caption rows. */
  primary: DeviceWindow | undefined;
  rows: readonly DeviceWindow[];
  role: "a" | "b";
  offline: boolean;
  ambient: FaceProps["ambient"];
  snap: boolean;
  delay: number;
  sig: string;
  button: boolean;
  label: string;
  detail: boolean;
  onSelect?: () => void;
};

const Bay = memo(function Bay({ spec, box, title, feed, primary, rows, role, offline, ambient, snap, delay, button, label, detail, onSelect }: BayProps) {
  const glass = spec.key === "filament-bay-vfd";
  const state = feedState(feed);
  const quiet = offline || state !== null;
  const chrome = filamentCan(box.w, box.h);
  const windows = primary ? [primary, ...rows] : [...rows];
  const lineCount = Math.max(1, Math.floor(chrome.foot.h / 14));
  const lines = captionsFor(feed, windows, lineCount, box.w > 150 || detail);
  const sideWin = !detail ? rows.find((row) => !isIdle(row)) : undefined;
  const side = sideWin && chrome.foot.w >= 80 && chrome.foot.h >= 8 ? Math.min(120, Math.floor(chrome.foot.w * 0.42)) : 0;
  const dormant = !primary || isIdle(primary);
  const dial = dialWindow(feed);
  const lamp = lampVisual(lampKind(quiet, windows.length === 0 || windows.every(isIdle), dial?.lv ?? feed.lv), spec, ambient, snap);
  const chars = !primary ? [" ", " "] : isIdle(primary) ? [...IDLE_TUBES] : percentTubes(primary.p);
  const on = filamentOn(spec, primary?.lv ?? "ok", role, quiet || !primary || isIdle(primary));
  const ca = Number.isFinite(feed.ca) ? (feed.ca as number) : 90;
  const wa = Number.isFinite(feed.wa) ? (feed.wa as number) : 70;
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
        <span style={{ display: "block", width: "100%", height: "100%", background: lamp.color, opacity: lamp.opacity, animation: lamp.animation }} />
      </span>
      <span style={{ position: "absolute", left: chrome.digits.x, top: chrome.digits.y, width: chrome.digits.w, height: chrome.digits.h, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Digits chars={chars} on={on} spec={spec} maxW={chrome.digits.w} maxH={chrome.digits.h} glass={glass} ornament={chrome.ornament} blank={!primary ? (state ?? "waiting") : isIdle(primary) ? IDLE_WORD : undefined} />
      </span>
      {!dormant && primary && (
        <span style={{ position: "absolute", left: chrome.bar.x, top: chrome.bar.y, width: chrome.bar.w, height: chrome.bar.h }}>
          <LampBar width={chrome.bar.w} height={chrome.bar.h} pct={primary.p} color={on} spec={spec} quiet={quiet} ca={ca} wa={wa} glass={glass} detail={detail} snap={snap} delay={delay} />
        </span>
      )}
      <span style={{ position: "absolute", left: chrome.foot.x, top: chrome.foot.y, width: side > 0 ? Math.max(0, chrome.foot.w - side - 6) : chrome.foot.w, height: chrome.foot.h, overflow: "hidden" }}>
        {lines.map((line, i) => (
          <span key={`${line.text}${i}`} title={line.title} style={{ display: "block", fontSize: 11, lineHeight: "14px", color: captionPaint(spec, line.lv, quiet, line.dim), whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {line.text}
          </span>
        ))}
      </span>
      {side > 0 && sideWin && !isIdle(sideWin) && (
        <span aria-hidden style={{ position: "absolute", left: chrome.foot.x + chrome.foot.w - side, top: chrome.foot.y + Math.max(0, Math.round((Math.min(14, chrome.foot.h) - 8) / 2)), width: side, height: Math.min(8, chrome.foot.h) }}>
          <LampBar width={side} height={Math.min(8, chrome.foot.h)} pct={sideWin.p} color={filamentOn(spec, sideWin.lv, "b", quiet)} spec={spec} quiet={quiet} ca={ca} wa={wa} glass={glass} detail={false} snap={snap} delay={delay} />
        </span>
      )}
    </>
  );
  if (!button) return <div style={frame}>{body}</div>;
  return (
    <button type="button" className="filament-bay-can" aria-label={label} onClick={() => onSelect?.()} style={frame}>
      {body}
    </button>
  );
}, (a, b) => a.sig === b.sig && a.box.x === b.box.x && a.box.y === b.box.y && a.box.w === b.box.w && a.box.h === b.box.h && a.spec === b.spec && a.offline === b.offline && a.ambient === b.ambient && a.snap === b.snap && a.delay === b.delay && a.button === b.button && a.title === b.title && a.detail === b.detail && a.role === b.role && a.label === b.label);

function EmptyBay({ spec, box }: { spec: ThemeSpec; box: Box }) {
  return (
    <div aria-hidden style={{ position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, boxSizing: "border-box", background: spec.panel, border: `1px solid ${spec.line}`, overflow: "hidden" }}>
      <Screw x={3} y={3} s={3} spec={spec} />
      <Screw x={box.w - 6} y={box.h - 6} s={3} spec={spec} />
      <span style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: dimOn(spec, spec.panel), fontSize: 12, letterSpacing: "0.08em" }}>EMPTY</span>
    </div>
  );
}

function headerBits(feed: DeviceFeed, quiet: boolean): { text: string; warn: boolean }[] {
  const state = feedState(feed);
  const bits: { text: string; warn: boolean }[] = [];
  if (state) bits.push({ text: state, warn: false });
  if (feed.eta) bits.push({ text: feed.eta, warn: !quiet });
  if (feed.pd) bits.push({ text: feed.pd, warn: false });
  const status = statusItem(feed);
  if (status && !bits.some((bit) => bit.text.toLowerCase() === status.text.toLowerCase())) bits.push({ text: status.text, warn: status.tone === "warn" && !quiet });
  return bits;
}

/**
 * Seven-segment bays. Numitron is a bubble per digit; the VFD colorway is one
 * glass window. Digits use the corrected verticals-between-horizontals map.
 * `selectedId` is only for static previews; the live face keeps the tap itself.
 */
export function FilamentBayFace({ feeds, spec, width, height, offline, ambient, motion, fontEpoch, selectedId }: FaceProps & { selectedId?: string | null }) {
  void fontEpoch;
  const [picked, pick] = useState<string | null>(null);
  const controlled = selectedId !== undefined;
  const roster = feeds.map((feed) => feed.id).join("\0");
  const [seenRoster, setSeenRoster] = useState(roster);
  if (roster !== seenRoster) {
    setSeenRoster(roster);
    if (picked && !roster.split("\0").includes(picked)) pick(null);
  }
  const activeId = controlled ? selectedId : picked;
  const selected = activeId && roster.split("\0").includes(activeId) ? feeds.find((feed) => feed.id === activeId) : undefined;
  useEffect(() => {
    if (!picked) return;
    const timer = setTimeout(() => pick(null), 60_000);
    return () => clearTimeout(timer);
  }, [picked]);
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
      <style>{`@keyframes filament-bay-lamp{0%,49%{opacity:1}50%,100%{opacity:0}}.filament-bay-can{outline:none}.filament-bay-can:focus-visible{outline:2px solid ${spec.glow};outline-offset:-2px}`}</style>
      {feeds.length === 0 && (
        <div style={{ position: "absolute", inset: 8, background: spec.panel, border: `1px solid ${spec.line}`, color: dimOn(spec, spec.panel), display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, letterSpacing: "0.12em" }}>
          EMPTY
        </div>
      )}
      {!detail && rack.empties.map((box, i) => <EmptyBay key={`empty${i}`} spec={spec} box={box} />)}
      {!detail &&
        feeds.map((feed, i) => {
          // The tubes show the worst live window, as the classic dial does; the others are rows.
          const primary = dialWindow(feed) ?? feed.w[0];
          return (
          <Bay
            key={`${feed.id}:${i}`}
            spec={spec}
            box={rack.cells[i]}
            title={feed.n}
            feed={feed}
            primary={primary}
            rows={feed.w.filter((w) => w !== primary).slice(0, 2)}
            role="a"
            offline={offline}
            ambient={ambient}
            snap={motion.snap}
            delay={delay}
            sig={feedSig(feed)}
            button
            detail={false}
            label={tileDescription(feed)}
            onSelect={() => pick(feed.id)}
          />
          );
        })}
      {detail && selected && (
        <button type="button" className="filament-bay-can" aria-label={tileDescription(selected)} onClick={() => pick(null)} style={{ position: "absolute", inset: 0, minWidth: 44, minHeight: 44, padding: 0, margin: 0, border: "none", background: spec.bg, color: spec.text, fontFamily: LCD, textAlign: "left", cursor: "pointer" }}>
          <span style={{ position: "absolute", left: 8, top: 0, right: 8, height: detail.header.h, display: "flex", alignItems: "center", gap: 8, overflow: "hidden" }}>
            <strong style={{ fontSize: Math.max(14, Math.min(22, Math.round(detail.header.h * 0.55))), letterSpacing: "0.08em", fontWeight: 650, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{selected.n}</strong>
            {headerBits(selected, quietSelected).map((bit) => (
              <span key={bit.text} style={{ fontSize: 12, color: bit.warn ? spec.warn : dimOn(spec, spec.bg), whiteSpace: "nowrap" }}>{bit.text}</span>
            ))}
          </span>
          {(selected.w.length === 0 ? [undefined] : selected.w.slice(0, 3)).map((win, i) => {
            const frame = detail.frames[i];
            if (!frame) return null;
            return (
              <Bay
                key={win ? `${win.k}${i}` : "waiting"}
                spec={spec}
                box={frame}
                title={win ? windowLabel(win.k, frame.w > 140) : (feedState(selected) ?? "waiting")}
                feed={selected}
                primary={win}
                rows={[]}
                role={i === 0 ? "a" : "b"}
                offline={offline}
                ambient={ambient}
                snap={motion.snap}
                delay={delay}
                sig={`${feedSig(selected)}#${win?.k ?? "wait"}`}
                button={false}
                detail
                label=""
              />
            );
          })}
        </button>
      )}
    </div>
  );
}
