"use client";

import { memo, useEffect, useState, type CSSProperties } from "react";
import type { FaceProps } from "@/components/faces/types";
import { dimText, levelColor } from "@/components/phone-tile";
import { resetDuration } from "@/lib/display";
import {
  clampPct,
  feedMuted,
  gaugeLabel,
  HALO_START,
  HALO_SWEEP,
  haloCells,
  haloInk,
  haloSingle,
  haloWindows,
  thresholds,
  type Box,
  type HaloCellPlan,
  type HaloRing,
} from "@/lib/faces/halo-layout";
import {
  feedState,
  fitText,
  hasReset,
  isIdle,
  statusItem,
  tileDescription,
  windowWord,
  WINDOW_WORDS,
} from "@/lib/tile-layout";
import type { ThemeSpec } from "@/lib/theme";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";
import type { MotionOptions } from "@/components/use-motion";
import type { Ambient } from "@/lib/phone-chrome";

export const HALO_RETURN_MS = 60_000;
const SANS = "var(--font-display), 'Segoe UI', Arial, sans-serif";
const MONO = "var(--font-lcd), ui-monospace, 'Cascadia Mono', monospace";

function rgba(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const a = Math.round(alpha * 1000) / 1000;
  return `rgba(${r},${g},${b},${a})`;
}

function polar(cx: number, cy: number, r: number, a: number): [number, number] {
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const [x0, y0] = polar(cx, cy, r, a0);
  const [x1, y1] = polar(cx, cy, r, a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const n = (v: number) => v.toFixed(2);
  return `M ${n(x0)} ${n(y0)} A ${n(r)} ${n(r)} 0 ${large} 1 ${n(x1)} ${n(y1)}`;
}

function tween(motion: MotionOptions, prop: string): CSSProperties {
  if (motion.snap) return { transition: "none" };
  const delay = motion.startAt ? Math.max(0, motion.startAt - Date.now()) : 0;
  return { transition: `${prop} 720ms cubic-bezier(0.22, 0.8, 0.3, 1) ${delay}ms` };
}

const buttonReset: CSSProperties = {
  margin: 0,
  padding: 0,
  border: "none",
  background: "transparent",
  font: "inherit",
  color: "inherit",
  textAlign: "left",
  cursor: "pointer",
  appearance: "none",
  WebkitAppearance: "none",
};

function MotionCss({ on }: { on: boolean }) {
  if (!on) return null;
  return (
    <style>
      {`@keyframes halo-breathe { 0%,100% { opacity: 0.38 } 50% { opacity: 0.82 } }
@keyframes halo-orbit { from { transform: rotate(0deg) } to { transform: rotate(360deg) } }
@keyframes halo-crit { 0%,100% { opacity: 0.22 } 50% { opacity: 0.62 } }`}
    </style>
  );
}

function sameWindow(a: DeviceWindow, b: DeviceWindow): boolean {
  return a.k === b.k && a.p === b.p && a.lv === b.lv && a.r === b.r && a.d === b.d && a.i === b.i;
}

function sameFeed(a: DeviceFeed, b: DeviceFeed): boolean {
  return (
    a.id === b.id &&
    a.n === b.n &&
    a.p === b.p &&
    a.lv === b.lv &&
    a.g === b.g &&
    a.st === b.st &&
    a.eta === b.eta &&
    a.pd === b.pd &&
    a.wa === b.wa &&
    a.ca === b.ca &&
    a.w.length === b.w.length &&
    a.w.every((w, i) => sameWindow(w, b.w[i]))
  );
}

function Rings({
  cx,
  cy,
  rings,
  pcts,
  colors,
  track,
  core,
  cut,
  wa,
  ca,
  warn,
  crit,
  showTicks,
  motion,
  breathe,
}: {
  cx: number;
  cy: number;
  rings: HaloRing[];
  pcts: number[];
  colors: string[];
  track: string;
  core: string;
  cut: string;
  wa: number;
  ca: number;
  warn: string;
  crit: string;
  showTicks: boolean;
  motion: MotionOptions;
  breathe: boolean;
}) {
  const dash = tween(motion, "stroke-dasharray");
  const outer = rings[0];
  return (
    <svg aria-hidden="true" width="100%" height="100%" style={{ position: "absolute", inset: 0, overflow: "visible" }}>
      {rings.map((ring, i) => {
        const length = ring.r * HALO_SWEEP;
        const lit = length * clampPct(pcts[i] ?? 0) / 100;
        const d = arcPath(cx, cy, ring.r, HALO_START, HALO_START + HALO_SWEEP);
        const seg = HALO_SWEEP / ring.segments;
        const gapPx = Math.max(1.2, ring.r * seg * 0.16);
        const color = colors[i] ?? track;
        return (
          <g key={i}>
            <path d={d} fill="none" stroke={track} strokeWidth={ring.thick} />
            {lit > 0 && (
              <path d={d} fill="none" stroke={color} strokeWidth={ring.thick} strokeDasharray={`${lit.toFixed(2)} ${length.toFixed(2)}`} style={dash} />
            )}
            {lit > 0 && (
              <path
                d={d}
                fill="none"
                stroke={core}
                strokeWidth={Math.max(1, ring.thick * 0.26)}
                strokeDasharray={`${lit.toFixed(2)} ${length.toFixed(2)}`}
                style={{ ...dash, opacity: breathe ? undefined : 0.62, animation: breathe ? "halo-breathe 2.4s ease-in-out infinite" : undefined }}
              />
            )}
            {Array.from({ length: ring.segments }, (_, s) => {
              const a = HALO_START + (s + 1) * seg - seg * 0.08;
              const [x0, y0] = polar(cx, cy, ring.r - ring.thick / 2 - 0.5, a);
              const [x1, y1] = polar(cx, cy, ring.r + ring.thick / 2 + 0.5, a);
              return <line key={s} x1={x0} y1={y0} x2={x1} y2={y1} stroke={cut} strokeWidth={gapPx} />;
            })}
          </g>
        );
      })}
      {showTicks && outer && (
        <Thresholds cx={cx} cy={cy} ring={outer} wa={wa} ca={ca} warn={warn} crit={crit} cut={cut} />
      )}
    </svg>
  );
}

function Thresholds({
  cx,
  cy,
  ring,
  wa,
  ca,
  warn,
  crit,
  cut,
}: {
  cx: number;
  cy: number;
  ring: HaloRing;
  wa: number;
  ca: number;
  warn: string;
  crit: string;
  cut: string;
}) {
  const marks = [
    { p: wa, fill: warn },
    { p: ca, fill: crit },
  ];
  return (
    <g>
      {marks.map((mark) => {
        const a = HALO_START + HALO_SWEEP * (clampPct(mark.p) / 100);
        const [x, y] = polar(cx, cy, ring.r + ring.thick / 2 + 3.2, a);
        return (
          <g key={mark.p}>
            <circle cx={x} cy={y} r={2.6} fill={cut} />
            <circle cx={x} cy={y} r={1.6} fill={mark.fill} />
          </g>
        );
      })}
    </g>
  );
}

function Comet({
  cx,
  cy,
  ring,
  color,
  ambient,
  snap,
}: {
  cx: number;
  cy: number;
  ring: HaloRing;
  color: string;
  ambient: Ambient;
  snap: boolean;
}) {
  if (ambient === "off") return null;
  const seg = HALO_SWEEP / ring.segments;
  const a0 = HALO_START + (ambient === "live" && !snap ? 0 : HALO_SWEEP / 2);
  const d = arcPath(cx, cy, ring.r, a0, a0 + seg * 0.82);
  const orbit = ambient === "live" && !snap;
  return (
    <g
      style={{
        transformOrigin: `${cx}px ${cy}px`,
        animation: orbit ? "halo-orbit 2.8s linear infinite" : undefined,
      }}
    >
      <path d={d} fill="none" stroke={color} strokeWidth={ring.thick} />
    </g>
  );
}

function CritPulse({ cx, cy, ring, color, ambient, snap }: { cx: number; cy: number; ring: HaloRing; color: string; ambient: Ambient; snap: boolean }) {
  if (ambient === "off") return null;
  const live = ambient === "live" && !snap;
  return (
    <circle
      cx={cx}
      cy={cy}
      r={ring.r + ring.thick / 2 + 3}
      fill="none"
      stroke={color}
      strokeWidth={2}
      style={{ opacity: live ? undefined : 0.4, animation: live ? "halo-crit 1.6s ease-in-out infinite" : undefined }}
    />
  );
}

function WindowLine({ w, ink, dim, size }: { w: DeviceWindow; ink: string; dim: string; size: number }) {
  const idle = isIdle(w);
  const word = WINDOW_WORDS[w.k] ? windowWord(w.k, 120, size) : w.k;
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontFamily: MONO, fontSize: size, lineHeight: 1.2 }}>
      <span style={{ color: ink }}>{idle ? `${w.k} idle` : word}</span>
      <span style={{ color: idle ? dim : ink }}>{idle ? "" : gaugeLabel(w.p, false, false)}</span>
    </div>
  );
}

type CellProps = {
  plan: HaloCellPlan;
  feed: DeviceFeed;
  spec: ThemeSpec;
  offline: boolean;
  ambient: Ambient;
  motion: MotionOptions;
  onOpen: (id: string) => void;
};

const HaloCell = memo(function HaloCell({ plan, feed, spec, offline, ambient, motion, onOpen }: CellProps) {
  const muted = feedMuted(feed, offline);
  const waiting = feedState(feed) === "waiting";
  const windows = haloWindows(feed);
  const dim = dimText(spec);
  const text = muted || waiting ? dim : spec.text;
  const { wa, ca } = thresholds(feed);
  const rail = !muted && !waiting && feed.lv !== "ok" ? levelColor(spec, feed.lv) : null;
  const allIdle = !waiting && windows.length > 0 && windows.every(isIdle);
  const showComet = allIdle || waiting;
  const inks = windows.map((w, i) => haloInk(spec, w, i, muted));
  const pcts = windows.map((w) => (isIdle(w) ? 0 : w.p));
  const hero = windows[0];
  const heroInk = hero ? inks[0] : dim;
  const label = gaugeLabel(hero?.p ?? 0, allIdle || (hero ? isIdle(hero) : false), waiting);
  const heroPx = label.length > 4 ? Math.max(11, plan.heroSize * 0.62) : plan.heroSize;
  const breathe = ambient === "live" && !motion.snap && !muted && !waiting;
  const crit = !muted && !waiting && !allIdle && windows.some((w) => w.lv === "crit");
  const status = statusItem(feed);
  const name = fitText(feed.n, plan.box.w - 22, plan.nameSize);
  const cut = spec.panel;
  return (
    <button
      type="button"
      aria-label={tileDescription(feed)}
      onClick={() => onOpen(feed.id)}
      style={{
        ...buttonReset,
        position: "absolute",
        left: plan.box.x,
        top: plan.box.y,
        width: plan.box.w,
        height: plan.box.h,
        display: "block",
        overflow: "hidden",
        background: spec.panel,
        color: text,
        borderRadius: 8,
        outline: `1px solid ${spec.line}`,
        outlineOffset: -1,
        fontFamily: SANS,
      }}
    >
      {rail && <span aria-hidden="true" style={{ position: "absolute", left: 0, top: 10, bottom: 10, width: 3, background: rail }} />}
      <span
        style={{
          position: "absolute",
          left: 12,
          top: 6,
          right: 8,
          fontSize: plan.nameSize,
          fontWeight: 650,
          letterSpacing: "0.08em",
          whiteSpace: "nowrap",
          overflow: "hidden",
          color: text,
        }}
      >
        {name}
      </span>
      <span aria-hidden="true" style={{ position: "absolute", inset: 0 }}>
        {crit && plan.rings[0] && (
          <svg width="100%" height="100%" style={{ position: "absolute", inset: 0 }}>
            <CritPulse cx={plan.cx} cy={plan.cy} ring={plan.rings[0]} color={spec.crit} ambient={ambient} snap={motion.snap} />
          </svg>
        )}
        <Rings
          cx={plan.cx}
          cy={plan.cy}
          rings={plan.rings}
          pcts={showComet ? [] : pcts}
          colors={inks}
          track={rgba(spec.line, 0.95)}
          core={rgba(spec.text, 0.72)}
          cut={cut}
          wa={wa}
          ca={ca}
          warn={muted ? dim : spec.warn}
          crit={muted ? dim : spec.crit}
          showTicks={!waiting}
          motion={motion}
          breathe={breathe}
        />
        {showComet && plan.rings[0] && (
          <svg width="100%" height="100%" style={{ position: "absolute", inset: 0 }}>
            <Comet cx={plan.cx} cy={plan.cy} ring={plan.rings[0]} color={dim} ambient={ambient} snap={motion.snap} />
          </svg>
        )}
      </span>
      {plan.stacked ? (
        <span
          style={{
            position: "absolute",
            left: plan.cx,
            top: plan.cy,
            transform: "translate(-50%, -50%)",
            textAlign: "center",
            color: heroInk,
            fontWeight: 800,
            fontSize: heroPx,
            lineHeight: 1,
            letterSpacing: "-0.03em",
          }}
        >
          {label}
          {hero && !allIdle && !waiting && !isIdle(hero) && (
            <span style={{ display: "block", marginTop: 2, fontFamily: MONO, fontWeight: 600, fontSize: plan.labelSize, letterSpacing: "0.08em", color: dim }}>
              {hero.k}
            </span>
          )}
        </span>
      ) : (
        plan.readout && (
          <span style={{ position: "absolute", left: plan.readout.x, top: plan.readout.y, width: plan.readout.w, height: plan.readout.h, overflow: "hidden" }}>
            <span style={{ display: "block", color: heroInk, fontWeight: 800, fontSize: heroPx, lineHeight: 0.9, letterSpacing: "-0.03em" }}>{label}</span>
            {hero && !waiting && (
              <span style={{ display: "block", marginTop: 4 }}>
                <WindowLine w={hero} ink={heroInk} dim={dim} size={plan.labelSize} />
              </span>
            )}
            {windows.slice(1, 3).map((w, i) => (
              <span key={`${w.k}-${i}`} style={{ display: "block", marginTop: 3 }}>
                <WindowLine w={w} ink={inks[i + 1] ?? dim} dim={dim} size={plan.labelSize} />
              </span>
            ))}
            {status && (
              <span style={{ display: "block", marginTop: 4, fontFamily: MONO, fontSize: plan.labelSize, color: !muted && status.tone === "warn" ? spec.warn : dim }}>
                {status.text}
              </span>
            )}
          </span>
        )
      )}
      {plan.stacked && plan.caption && (windows.length > 1 || status) && (
        <span style={{ position: "absolute", left: plan.caption.x, top: plan.caption.y, width: plan.caption.w, height: plan.caption.h, overflow: "hidden" }}>
          {windows.slice(1, 3).map((w, i) => (
            <WindowLine key={`${w.k}-${i}`} w={w} ink={inks[i + 1] ?? dim} dim={dim} size={plan.labelSize} />
          ))}
          {status && windows.length <= 2 && (
            <span style={{ display: "block", fontFamily: MONO, fontSize: plan.labelSize, color: !muted && status.tone === "warn" ? spec.warn : dim, whiteSpace: "nowrap", overflow: "hidden" }}>
              {status.text}
            </span>
          )}
        </span>
      )}
      {plan.stacked && status && !plan.caption && (
        <span
          style={{
            position: "absolute",
            left: 8,
            right: 8,
            bottom: 4,
            textAlign: "center",
            fontFamily: MONO,
            fontSize: plan.labelSize,
            color: !muted && status.tone === "warn" ? spec.warn : dim,
            whiteSpace: "nowrap",
            overflow: "hidden",
          }}
        >
          {status.text}
        </span>
      )}
    </button>
  );
}, (a, b) => {
  const box = (p: Box, q: Box) => p.x === q.x && p.y === q.y && p.w === q.w && p.h === q.h;
  return (
    box(a.plan.box, b.plan.box) &&
    a.plan.stacked === b.plan.stacked &&
    a.plan.cx === b.plan.cx &&
    a.plan.cy === b.plan.cy &&
    a.offline === b.offline &&
    a.ambient === b.ambient &&
    a.motion.snap === b.motion.snap &&
    a.motion.startAt === b.motion.startAt &&
    a.spec === b.spec &&
    sameFeed(a.feed, b.feed)
  );
});

function levelWord(feed: DeviceFeed, muted: boolean, waiting: boolean, spec: ThemeSpec, dim: string): { text: string; color: string } {
  if (waiting) return { text: "WAITING", color: dim };
  const state = feedState(feed);
  if (muted && state) return { text: state.toUpperCase(), color: dim };
  if (feed.w.length > 0 && feed.w.every(isIdle)) return { text: "IDLE", color: dim };
  if (muted) return { text: "HELD", color: dim };
  if (feed.lv === "crit") return { text: "CRITICAL", color: spec.crit };
  if (feed.lv === "warn") return { text: "WARNING", color: spec.warn };
  return { text: "NOMINAL", color: spec.glow };
}

/** The single-feed view. The face wraps it in the tap-to-return button. */
export function HaloSingleView({
  feed,
  spec,
  width,
  height,
  offline,
  ambient,
  motion,
}: {
  feed: DeviceFeed;
  spec: ThemeSpec;
  width: number;
  height: number;
  offline: boolean;
  ambient: Ambient;
  motion: MotionOptions;
}) {
  const plan = haloSingle(width, height, Math.max(1, feed.w.length));
  const muted = feedMuted(feed, offline);
  const waiting = feedState(feed) === "waiting";
  const windows = haloWindows(feed);
  const dim = dimText(spec);
  const allIdle = !waiting && windows.length > 0 && windows.every(isIdle);
  const showComet = allIdle || waiting;
  const inks = windows.map((w, i) => haloInk(spec, w, i, muted));
  const { wa, ca } = thresholds(feed);
  const word = levelWord(feed, muted, waiting, spec, dim);
  const breathe = ambient === "live" && !motion.snap && !muted && !waiting;
  const crit = !muted && !waiting && !allIdle && windows.some((w) => w.lv === "crit");
  const drawn = windows.length ? windows : [];
  return (
    <span style={{ position: "absolute", inset: 0, fontFamily: SANS, color: spec.text }}>
      <span aria-hidden="true" style={{ position: "absolute", inset: 0 }}>
        {width > height &&
          plan.rings[0] &&
          Array.from({ length: 4 }, (_, i) => {
            const top = plan.cy + plan.rings[0].r + plan.rings[0].thick / 2 + 8 + i * 7;
            if (top > height - 10) return null;
            return (
              <span
                key={i}
                style={{
                  position: "absolute",
                  left: 16,
                  width: Math.max(24, plan.card.x - 36),
                  top,
                  height: 1,
                  background: rgba(spec.glow, Math.max(0.06, 0.22 - i * 0.04)),
                }}
              />
            );
          })}
        {crit && plan.rings[0] && (
          <svg width="100%" height="100%" style={{ position: "absolute", inset: 0 }}>
            <CritPulse cx={plan.cx} cy={plan.cy} ring={plan.rings[0]} color={spec.crit} ambient={ambient} snap={motion.snap} />
          </svg>
        )}
        <Rings
          cx={plan.cx}
          cy={plan.cy}
          rings={plan.rings}
          pcts={showComet ? [] : drawn.map((w) => (isIdle(w) ? 0 : w.p))}
          colors={inks}
          track={rgba(spec.line, 0.95)}
          core={rgba(spec.text, 0.72)}
          cut={spec.bg}
          wa={wa}
          ca={ca}
          warn={muted ? dim : spec.warn}
          crit={muted ? dim : spec.crit}
          showTicks={!waiting}
          motion={motion}
          breathe={breathe}
        />
        {showComet && plan.rings[0] && (
          <svg width="100%" height="100%" style={{ position: "absolute", inset: 0 }}>
            <Comet cx={plan.cx} cy={plan.cy} ring={plan.rings[0]} color={dim} ambient={ambient} snap={motion.snap} />
          </svg>
        )}
      </span>
      <span
        style={{
          position: "absolute",
          left: plan.cx,
          top: plan.cy,
          transform: "translate(-50%, -54%)",
          textAlign: "center",
          color: drawn[0] ? inks[0] : dim,
          fontWeight: 800,
          fontSize: (() => {
            const hole = (plan.rings[plan.rings.length - 1]?.r ?? 24) - (plan.rings[plan.rings.length - 1]?.thick ?? 4) / 2;
            const letters = Math.max(2, gaugeLabel(drawn[0]?.p ?? 0, allIdle || (drawn[0] ? isIdle(drawn[0]) : false), waiting).length);
            return Math.max(12, Math.min(64, (hole * 1.7) / (letters * 0.56)));
          })(),
          lineHeight: 1,
        }}
      >
        {gaugeLabel(drawn[0]?.p ?? 0, allIdle || (drawn[0] ? isIdle(drawn[0]) : false), waiting)}
        {drawn[0] && !waiting && !allIdle && !isIdle(drawn[0]) && (
          <span style={{ display: "block", marginTop: 4, fontFamily: MONO, fontWeight: 600, fontSize: 12, letterSpacing: "0.08em", color: dim }}>
            {drawn[0].d ?? drawn[0].k}
          </span>
        )}
      </span>
      <span
        style={{
          position: "absolute",
          left: plan.card.x,
          top: plan.card.y,
          width: plan.card.w,
          height: plan.card.h,
          background: spec.panel,
          outline: `1px solid ${spec.line}`,
          outlineOffset: -1,
          borderRadius: 10,
          overflow: "hidden",
        }}
      >
        <span style={{ position: "absolute", left: 12, top: 10, right: 12, fontSize: Math.max(16, Math.min(22, plan.titleH * 0.4)), fontWeight: 700, letterSpacing: "0.06em" }}>
          {feed.n}
        </span>
        <span style={{ position: "absolute", left: 12, top: 34, right: feed.eta ? 132 : 12, fontFamily: MONO, fontSize: 11, letterSpacing: "0.12em", color: word.color, overflow: "hidden", whiteSpace: "nowrap" }}>
          {word.text}
          {feed.pd && !drawn.some((w) => w.d === feed.pd) && <span style={{ color: dim }}> {feed.pd}</span>}
        </span>
        {feed.eta && (
          <span style={{ position: "absolute", right: 12, top: 34, fontFamily: MONO, fontSize: 11, color: muted ? dim : spec.warn }}>{feed.eta}</span>
        )}
      </span>
      {(drawn.length ? drawn : [undefined]).slice(0, plan.rows.length).map((w, i) => {
        const row = plan.rows[i];
        if (!row) return null;
        const ink = w ? inks[i] ?? dim : dim;
        const idle = !w || isIdle(w);
        const heroPx = Math.max(16, Math.min(42, row.h * 0.42));
        return (
          <span key={w ? `${w.k}-${i}` : "empty"} style={{ position: "absolute", left: row.x, top: row.y, width: row.w, height: row.h, overflow: "hidden" }}>
            <span style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
              <span style={{ fontFamily: MONO, fontSize: 12, letterSpacing: "0.08em", color: ink }}>
                {w ? (WINDOW_WORDS[w.k] ?? w.k) : "WAITING"}
              </span>
              {w && hasReset(w) && (
                <span style={{ fontFamily: MONO, fontSize: 11, color: dim }}>RESET {resetDuration(w.r)}</span>
              )}
              {w && idle && !waiting && <span style={{ fontFamily: MONO, fontSize: 11, color: dim }}>idle</span>}
            </span>
            <span style={{ display: "block", marginTop: 2, fontWeight: 800, fontSize: heroPx, lineHeight: 0.95, color: muted || waiting || idle ? dim : spec.text }}>
              {w ? gaugeLabel(w.p, idle, false) : "WAITING"}
            </span>
            {w?.d && <span style={{ display: "block", marginTop: 2, fontFamily: MONO, fontSize: 11, color: dim }}>{w.d}</span>}
          </span>
        );
      })}
    </span>
  );
}

function frame(spec: ThemeSpec, width: number, height: number): CSSProperties {
  return {
    position: "absolute",
    inset: 0,
    width,
    height,
    overflow: "hidden",
    background: spec.bg,
    color: spec.text,
    fontFamily: SANS,
  };
}

/**
 * Neon activity rings. The hottest window owns the outside ring. Tap a cell
 * for every window; tap again, or wait 60 s, to return.
 */
export function HaloFace(props: FaceProps) {
  const { feeds, spec, width, height, offline, ambient, motion, fontEpoch } = props;
  const [selected, setSelected] = useState<string | null>(null);
  // The roster dropped this feed: forget it during render so the multi view returns without an effect.
  if (selected && !feeds.some((item) => item.id === selected)) setSelected(null);
  const feed = feeds.find((item) => item.id === selected) ?? null;
  const feedId = feed?.id ?? null;
  useEffect(() => {
    if (!feedId) return;
    const id = window.setTimeout(() => setSelected(null), HALO_RETURN_MS);
    return () => window.clearTimeout(id);
  }, [feedId]);
  const plans = haloCells(width, height, feeds.map((item) => item.w.length));
  const liveMotion = ambient === "live" && !motion.snap;
  if (!(width > 0) || !(height > 0)) return null;
  if (feed) {
    return (
      <button
        type="button"
        data-fonts={fontEpoch}
        aria-label={`${tileDescription(feed)}. Show all feeds.`}
        onClick={() => setSelected(null)}
        style={{ ...buttonReset, ...frame(spec, width, height), display: "block" }}
      >
        <MotionCss on={liveMotion} />
        <HaloSingleView feed={feed} spec={spec} width={width} height={height} offline={offline} ambient={ambient} motion={motion} />
      </button>
    );
  }
  return (
    <div data-fonts={fontEpoch} style={frame(spec, width, height)}>
      <MotionCss on={liveMotion} />
      {feeds.length === 0 && (
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: MONO, fontSize: 12, letterSpacing: "0.14em", color: dimText(spec) }}>
          NO FEEDS
        </div>
      )}
      {plans.map((plan, i) => (
        <HaloCell
          key={feeds[i].id}
          plan={plan}
          feed={feeds[i]}
          spec={spec}
          offline={offline}
          ambient={ambient}
          motion={motion}
          onOpen={setSelected}
        />
      ))}
    </div>
  );
}
