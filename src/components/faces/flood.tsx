"use client";

import { memo, useEffect, useState, type CSSProperties } from "react";
import type { FaceProps } from "@/components/faces/types";
import type { Ambient } from "@/lib/phone-chrome";
import type { MotionOptions } from "@/components/use-motion";
import { dimText, levelColor } from "@/components/phone-tile";
import { resetDuration } from "@/lib/display";
import {
  clampPct,
  feedMuted,
  floodCells,
  floodInk,
  floodSingle,
  floodWindows,
  gaugeLabel,
  thresholds,
  type Box,
  type FloodCellPlan,
} from "@/lib/faces/flood-layout";
import {
  feedState,
  fitText,
  hasReset,
  isIdle,
  statusItem,
  tileDescription,
  WINDOW_WORDS,
} from "@/lib/tile-layout";
import type { ThemeSpec } from "@/lib/theme";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

export const FLOOD_RETURN_MS = 60_000;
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
  return <style>{`@keyframes flood-pulse { 0%,100% { opacity: 0.18 } 50% { opacity: 0.45 } }`}</style>;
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

/** Vertical stadium. Liquid from the bottom, a flat meniscus, a 2 px specular, warn and crit slits. */
function Vial({
  box,
  pct,
  liquid,
  spec,
  warn,
  crit,
  wa,
  ca,
  motion,
  pulse,
}: {
  box: Box;
  pct: number;
  liquid: string;
  spec: ThemeSpec;
  warn: string;
  crit: string;
  wa: number;
  ca: number;
  motion: MotionOptions;
  pulse: boolean;
}) {
  const shown = clampPct(pct);
  const mark = (p: number) => box.y + box.h - 3 - (box.h - 6) * (clampPct(p) / 100);
  return (
    <span aria-hidden="true" style={{ position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h }}>
      {pulse && (
        <span
          style={{
            position: "absolute",
            inset: -3,
            borderRadius: 999,
            background: liquid,
            animation: "flood-pulse 1.6s ease-in-out infinite",
          }}
        />
      )}
      <span
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: 999,
          background: spec.line,
          padding: 2,
          boxSizing: "border-box",
        }}
      >
        <span
          style={{
            position: "relative",
            display: "block",
            height: "100%",
            borderRadius: 999,
            background: spec.bg,
            overflow: "hidden",
          }}
        >
          <span style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: `${shown}%`, background: liquid, ...tween(motion, "height") }} />
          {shown > 0 && (
            <span style={{ position: "absolute", left: 3, right: 3, height: 2, bottom: `calc(${shown}% - 1px)`, background: rgba(spec.text, 0.88) }} />
          )}
          <span style={{ position: "absolute", left: 2, top: 4, bottom: 4, width: 2, background: rgba(spec.text, 0.4) }} />
        </span>
      </span>
      <span style={{ position: "absolute", left: box.w + 2, top: mark(wa) - box.y, width: 6, height: 2, background: warn }} />
      <span style={{ position: "absolute", left: box.w + 2, top: mark(ca) - box.y, width: 6, height: 2, background: crit }} />
    </span>
  );
}

/** Horizontal capsule. The same liquid lying down, with the threshold slits on top of the fill. */
function Capsule({
  box,
  pct,
  liquid,
  spec,
  warn,
  crit,
  wa,
  ca,
  motion,
}: {
  box: Box;
  pct: number;
  liquid: string;
  spec: ThemeSpec;
  warn: string;
  crit: string;
  wa: number;
  ca: number;
  motion: MotionOptions;
}) {
  const shown = clampPct(pct);
  return (
    <span
      aria-hidden="true"
      style={{
        position: "absolute",
        left: box.x,
        top: box.y,
        width: box.w,
        height: box.h,
        borderRadius: 999,
        background: spec.line,
        padding: 1,
        boxSizing: "border-box",
      }}
    >
      <span style={{ position: "relative", display: "block", height: "100%", borderRadius: 999, background: spec.bg, overflow: "hidden" }}>
        <span style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${shown}%`, background: liquid, ...tween(motion, "width") }} />
        {shown > 2 && (
          <span style={{ position: "absolute", left: 2, top: 1, height: 2, width: `max(0px, calc(${shown}% - 4px))`, background: rgba(spec.text, 0.55) }} />
        )}
        <span style={{ position: "absolute", top: 0, bottom: 0, left: `${wa}%`, width: 2, background: spec.panel }} />
        <span style={{ position: "absolute", top: 0, bottom: 0, left: `calc(${wa}% + 2px)`, width: 2, background: warn }} />
        <span style={{ position: "absolute", top: 0, bottom: 0, left: `calc(${ca}% - 2px)`, width: 2, background: spec.panel }} />
        <span style={{ position: "absolute", top: 0, bottom: 0, left: `${ca}%`, width: 2, background: crit }} />
      </span>
    </span>
  );
}

type CellProps = {
  plan: FloodCellPlan;
  feed: DeviceFeed;
  spec: ThemeSpec;
  offline: boolean;
  ambient: Ambient;
  motion: MotionOptions;
  onOpen: (id: string) => void;
};

const FloodCell = memo(function FloodCell({ plan, feed, spec, offline, ambient, motion, onOpen }: CellProps) {
  const muted = feedMuted(feed, offline);
  const waiting = feedState(feed) === "waiting";
  const windows = floodWindows(feed);
  const dim = dimText(spec);
  const text = muted || waiting ? dim : spec.text;
  const { wa, ca } = thresholds(feed);
  const rail = !muted && !waiting && feed.lv !== "ok" ? levelColor(spec, feed.lv) : null;
  const allIdle = !waiting && windows.length > 0 && windows.every(isIdle);
  const hero = windows[0];
  const heroInk = hero ? floodInk(spec, hero, 0, muted) : dim;
  const label = gaugeLabel(hero?.p ?? 0, allIdle || Boolean(hero && isIdle(hero)), waiting);
  const heroPx = Math.max(16, Math.min(plan.heroSize, plan.hero.h - 6));
  const status = statusItem(feed);
  const warn = muted ? dim : spec.warn;
  const crit = muted ? dim : spec.crit;
  const pulse = Boolean(rail && rail === spec.crit && ambient === "live" && !motion.snap);
  const shown = windows.slice(0, plan.capsules.length);
  const underline = Math.min(plan.hero.w, Math.max(16, label.length * heroPx * 0.5));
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
        borderRadius: 4,
        outline: `1px solid ${spec.line}`,
        outlineOffset: -1,
        fontFamily: SANS,
      }}
    >
      {rail && (
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            left: 0,
            top: 8,
            bottom: 8,
            width: 3,
            background: rail,
            opacity: ambient === "static" ? 0.7 : 1,
          }}
        />
      )}
      <span
        style={{
          position: "absolute",
          left: 10,
          top: 5,
          right: 6,
          fontSize: plan.nameSize,
          fontWeight: 650,
          letterSpacing: "0.08em",
          whiteSpace: "nowrap",
          overflow: "hidden",
          color: text,
        }}
      >
        {fitText(feed.n, Math.max(24, plan.box.w - (status ? 72 : 18)), plan.nameSize)}
      </span>
      {status && plan.box.w >= 140 && (
        <span
          style={{
            position: "absolute",
            right: 8,
            top: 5,
            fontFamily: MONO,
            fontSize: plan.labelSize,
            color: !muted && status.tone === "warn" ? spec.warn : dim,
          }}
        >
          {status.text}
        </span>
      )}
      {plan.vial && (
        <Vial
          box={plan.vial}
          pct={waiting || allIdle || (hero ? isIdle(hero) : true) ? 0 : hero?.p ?? 0}
          liquid={heroInk}
          spec={spec}
          warn={warn}
          crit={crit}
          wa={wa}
          ca={ca}
          motion={motion}
          pulse={pulse}
        />
      )}
      <span style={{ position: "absolute", left: plan.hero.x, top: plan.hero.y, width: plan.hero.w, height: plan.hero.h, overflow: "hidden" }}>
        <span style={{ display: "block", fontWeight: 800, fontSize: heroPx, lineHeight: 0.86, letterSpacing: "-0.03em", color: text }}>{label}</span>
        {!waiting && !allIdle && hero && !isIdle(hero) && (
          <span style={{ display: "block", marginTop: 3, width: underline, height: 2, background: heroInk }} />
        )}
        {status && plan.hero.h > heroPx + 16 && (
          <span style={{ display: "block", marginTop: 3, fontFamily: MONO, fontSize: plan.labelSize, color: !muted && status.tone === "warn" ? spec.warn : dim }}>
            {status.text}
          </span>
        )}
      </span>
      {shown.map((w, i) => {
        const slot = plan.capsules[i];
        const idle = isIdle(w);
        const ink = floodInk(spec, w, i, muted);
        const word = idle ? `${w.k} idle` : (WINDOW_WORDS[w.k] ?? w.k);
        return (
          <span key={`${w.k}-${i}`}>
            <span
              style={{
                position: "absolute",
                left: slot.label.x,
                top: slot.label.y,
                width: slot.label.w,
                height: slot.label.h,
                display: "flex",
                justifyContent: "space-between",
                gap: 6,
                overflow: "hidden",
                fontFamily: MONO,
                fontSize: plan.labelSize,
                lineHeight: 1.1,
                color: ink,
              }}
            >
              <span style={{ overflow: "hidden", whiteSpace: "nowrap" }}>{word}</span>
              <span>{idle ? "" : gaugeLabel(w.p, false, false)}</span>
            </span>
            <Capsule box={slot.bar} pct={idle ? 0 : w.p} liquid={ink} spec={spec} warn={warn} crit={crit} wa={wa} ca={ca} motion={motion} />
          </span>
        );
      })}
      {shown.length === 0 && plan.capsules[0] && (
        <Capsule box={plan.capsules[0].bar} pct={0} liquid={dim} spec={spec} warn={warn} crit={crit} wa={wa} ca={ca} motion={motion} />
      )}
    </button>
  );
}, (a, b) => {
  const box = (p: Box, q: Box) => p.x === q.x && p.y === q.y && p.w === q.w && p.h === q.h;
  return (
    box(a.plan.box, b.plan.box) &&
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

/** Single-feed view: a vial per window, and every percent, reset, dollar and the feed ETA. */
export function FloodSingleView({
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
  const windows = floodWindows(feed);
  const plan = floodSingle(width, height, Math.max(1, windows.length));
  const muted = feedMuted(feed, offline);
  const waiting = feedState(feed) === "waiting";
  const dim = dimText(spec);
  const warn = muted ? dim : spec.warn;
  const crit = muted ? dim : spec.crit;
  const word = levelWord(feed, muted, waiting, spec, dim);
  const allIdle = !waiting && windows.length > 0 && windows.every(isIdle);
  const pulse = !muted && !waiting && !allIdle && windows.some((w) => w.lv === "crit") && ambient === "live" && !motion.snap;
  const slots = windows.length ? windows : [undefined];
  return (
    <span style={{ position: "absolute", inset: 0, fontFamily: SANS, color: spec.text }}>
      {plan.vials.map((vial, i) => {
        const w = slots[i];
        const idle = !w || isIdle(w);
        const ink = w ? floodInk(spec, w, i, muted) : dim;
        return (
          <span key={w ? `${w.k}-${i}` : "empty"}>
            <Vial
              box={vial}
              pct={waiting || idle ? 0 : w?.p ?? 0}
              liquid={ink}
              spec={spec}
              warn={warn}
              crit={crit}
              wa={thresholds(feed).wa}
              ca={thresholds(feed).ca}
              motion={motion}
              pulse={pulse && i === 0}
            />
            {plan.card.y - (vial.y + vial.h) >= 14 && (
              <span
                style={{
                  position: "absolute",
                  left: vial.x,
                  top: vial.y + vial.h + 1,
                  width: vial.w,
                  fontFamily: MONO,
                  fontSize: 11,
                  textAlign: "center",
                  color: ink,
                }}
              >
                {w ? w.k : "WAIT"}
              </span>
            )}
          </span>
        );
      })}
      <span
        style={{
          position: "absolute",
          left: plan.card.x,
          top: plan.card.y,
          width: plan.card.w,
          height: plan.card.h,
          overflow: "hidden",
        }}
      >
        <span style={{ position: "absolute", left: 4, top: 2, right: 4, fontSize: Math.max(16, Math.min(22, plan.titleH * 0.42)), fontWeight: 700, letterSpacing: "0.05em" }}>
          {feed.n}
        </span>
        <span style={{ position: "absolute", left: 4, top: 26, right: feed.eta ? 120 : 4, fontFamily: MONO, fontSize: 11, letterSpacing: "0.12em", color: word.color, overflow: "hidden", whiteSpace: "nowrap" }}>
          {word.text}
          {feed.pd && !windows.some((w) => w.d === feed.pd) && <span style={{ color: dim }}> {feed.pd}</span>}
        </span>
        {feed.eta && (
          <span style={{ position: "absolute", right: 4, top: 26, fontFamily: MONO, fontSize: 11, color: muted ? dim : spec.warn }}>{feed.eta}</span>
        )}
      </span>
      {slots.slice(0, plan.rows.length).map((w, i) => {
        const row = plan.rows[i];
        if (!row) return null;
        const idle = !w || isIdle(w);
        const ink = w ? floodInk(spec, w, i, muted) : dim;
        const heroPx = Math.max(18, Math.min(i === 0 ? 56 : 32, row.h * 0.4));
        const label = w ? gaugeLabel(w.p, idle, false) : "WAITING";
        const capW = Math.max(20, row.w);
        const capH = Math.max(8, Math.min(14, row.h * 0.22));
        // Sit the liquid under the figure. A tall portrait row must not park the capsule on the floor.
        const capY = Math.max(0, Math.min(row.h - capH - 2, 16 + heroPx + (w?.d ? 18 : 6)));
        return (
          <span key={w ? `${w.k}-${i}` : "empty"} style={{ position: "absolute", left: row.x, top: row.y, width: row.w, height: row.h, overflow: "hidden" }}>
            <span style={{ display: "flex", justifyContent: "space-between", gap: 8, fontFamily: MONO, fontSize: 12, color: ink }}>
              <span>{w ? (WINDOW_WORDS[w.k] ?? w.k) : "WAITING"}</span>
              {w && hasReset(w) && <span style={{ color: dim }}>RESET {resetDuration(w.r)}</span>}
              {w && idle && !waiting && <span style={{ color: dim }}>idle</span>}
            </span>
            <span style={{ display: "block", marginTop: 2, fontWeight: 800, fontSize: heroPx, lineHeight: 0.9, color: muted || waiting || idle ? dim : spec.text }}>{label}</span>
            {!waiting && w && !idle && <span style={{ display: "block", marginTop: 3, width: Math.min(row.w, label.length * heroPx * 0.48), height: 2, background: ink }} />}
            {w?.d && <span style={{ display: "block", marginTop: 3, fontFamily: MONO, fontSize: 11, color: dim }}>{w.d}</span>}
            <Capsule
              box={{ x: 0, y: capY, w: capW, h: capH }}
              pct={waiting || idle ? 0 : w?.p ?? 0}
              liquid={ink}
              spec={spec}
              warn={warn}
              crit={crit}
              wa={thresholds(feed).wa}
              ca={thresholds(feed).ca}
              motion={motion}
            />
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
 * The percent is the poster. A vial fills from the bottom; capsules carry the
 * same liquid on the roster. Tap a cell for every window; tap again, or wait
 * 60 s, to return. Fills are flat, so a 320×240 port can draw the same shapes.
 */
export function FloodFace(props: FaceProps) {
  const { feeds, spec, width, height, offline, ambient, motion, fontEpoch } = props;
  const [selected, setSelected] = useState<string | null>(null);
  // The roster dropped this feed: forget it during render so the multi view returns without an effect.
  if (selected && !feeds.some((item) => item.id === selected)) setSelected(null);
  const feed = feeds.find((item) => item.id === selected) ?? null;
  const feedId = feed?.id ?? null;
  useEffect(() => {
    if (!feedId) return;
    const id = window.setTimeout(() => setSelected(null), FLOOD_RETURN_MS);
    return () => window.clearTimeout(id);
  }, [feedId]);
  const plans = floodCells(width, height, feeds.map((item) => item.w.length));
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
        <FloodSingleView feed={feed} spec={spec} width={width} height={height} offline={offline} ambient={ambient} motion={motion} />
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
        <FloodCell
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
