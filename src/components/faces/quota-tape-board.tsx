"use client";

import type { ComponentType, CSSProperties } from "react";
import { useFeedFocus } from "@/components/phone/feed-focus";
import { dimText, levelColor } from "@/components/phone-tile";
import { etaParts } from "@/lib/faces/plain-words";
import { dialWindow, etaTone, feedState, hasReset, isIdle, pctText, tileDescription } from "@/lib/tile-layout";
import { resetDuration } from "@/lib/display";
import { bankShape } from "@/lib/faces/bank-shape";
import type { DeviceFeed } from "@/lib/types";
import { clamp } from "@/lib/utils";
import type { FaceProps } from "./types";

export type GaugeProps = { percent: number; color: string; spec: FaceProps["spec"]; feed: DeviceFeed;
  /** Its height in px, which grows with the room the plan has per limit. */
  size: number;
  /** Duration, easing and delay for a gauge transition, or null when values snap. */
  ease: string | null };

const clip: CSSProperties = { overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" };
export function MeterBoard({ feeds, width, height, spec, offline, motion, plan, Gauge, Trace }: FaceProps & {
  plan?: boolean; Gauge: ComponentType<GaugeProps>; Trace?: ComponentType<{ value: number; color: string }>;
}) {
  const [id, select] = useFeedFocus(feeds);
  const selected = feeds.find(feed => feed.id === id);
  // eslint-disable-next-line react-hooks/purity -- startAt is an epoch; the delay is max(0, startAt - now)
  const delay = motion.snap || motion.startAt == null ? 0 : Math.max(0, Math.round(motion.startAt - Date.now()));
  const ease = motion.snap ? null : `700ms cubic-bezier(0.2, 0.7, 0.2, 1) ${delay}ms`;
  const detail = Boolean(selected);
  const wide = width > height;
  const count = feeds.length;
  const { cols, rows } = bankShape(detail ? 1 : count, wide);
  const compact = width / cols < 128 || height / rows < 115;
  const muted = dimText(spec);
  return <div style={{ width, height, boxSizing: "border-box", display: "grid", gap: compact ? 3 : 7,
    gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0,1fr))`,
    background: spec.bg, color: muted, fontFamily: "monospace" }}>
    {!count && <span>No feeds</span>}
    {(selected ? [selected] : feeds).map(feed => {
      const state = feedState(feed);
      const quiet = Boolean(state || offline);
      const padding = compact ? 4 : detail ? 16 : 10;
      // The limit that runs out early says when, in place of its reset.
      const code = feed.eta && etaParts(feed.eta)?.window;
      const early = quiet || detail || !feed.eta ? undefined : feed.w.find(w => w.k === (code || dialWindow(feed)?.k));
      // A plan with one limit has room for a larger number and bar than one with three.
      const room = (height / rows - (detail ? 60 : 44)) / Math.max(1, feed.w.length);
      const size = compact ? 6 : Math.round(clamp(room * 0.16, 6, 30));
      const figure = compact ? 12 : detail ? Math.min(52, height / 11) : Math.round(clamp(room * 0.36, 21, Math.min(60, width / cols / 3.4)));
      const small = room > 120 && !compact ? 14 : undefined;
      const showMeta = detail || (!compact && height / rows > 46 + feed.w.length * 42);
      return <button type="button" key={feed.id} aria-label={tileDescription(feed)} onClick={() => select(detail ? null : feed.id)}
        style={{ boxSizing: "border-box", minWidth: 44, minHeight: 44, overflow: "hidden", padding, display: "flex",
          flexDirection: "column", textAlign: "left", fontFamily: "inherit", fontSize: 11, lineHeight: 1.15,
          backgroundColor: spec.panel, backgroundImage: plan ? `radial-gradient(${spec.line} 1px, transparent 1px)` : undefined,
          backgroundSize: "12px 12px", border: `1px solid ${spec.line}`, color: quiet ? muted : spec.text }}>
        <span style={{ display: "flex", width: "100%", alignItems: "center", gap: 5, borderBottom: `1px solid ${spec.line}` }}>
          <strong style={{ ...clip, flex: 1, fontSize: compact ? 12 : detail ? 27 : 18 }}>{feed.n}</strong>
          {/* The trace gives way to a name that needs its room. */}
          {Trace && !quiet && !compact && (detail || feed.n.length * 11 + 51 <= width / cols - 9 - padding * 2) && feed.w.some(w => !isIdle(w)) && <Trace value={feed.p} color={spec.accent} />}
        </span>
        {state && <span style={{ color: muted }}>{state}</span>}
        {feed.w.map(w => {
          const idle = isIdle(w);
          const color = quiet || idle ? muted : levelColor(spec, w.lv);
          /** This limit runs out before its reset, first of the plan's or not. */
          const out = quiet ? undefined : w === early ? { text: feed.eta!.replace(/^\w+ (?=OUT)/, ""), color: levelColor(spec, etaTone(feed)) } : w.o ? { text: w.o, color } : undefined;
          return <span key={w.k} style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", justifyContent: "center",
            paddingLeft: plan ? 5 : 0, borderLeft: plan ? `1px solid ${spec.line}` : undefined }}>
            <span style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", width: "100%" }}>
              <span style={{ color: muted, fontSize: small, whiteSpace: "nowrap" }}>{w.k}{!showMeta && !compact && out && <span style={{ marginLeft: 8, color: out.color }}>{out.text}</span>}</span><b style={{ color, fontSize: figure }}>{idle ? "idle" : pctText(w.p)}</b>
            </span>
            <Gauge percent={idle ? 0 : Math.min(100, Math.max(0, w.p))} color={color} spec={spec} feed={feed} ease={ease} size={size} />
            {showMeta && out ? <span style={{ marginTop: small ? 6 : 3, fontSize: small, color: out.color, whiteSpace: "nowrap" }}>{out.text}</span> : showMeta && <span style={{ marginTop: small ? 6 : 3, fontSize: small, color: muted }}>{[hasReset(w) && `RESET ${resetDuration(w.r)}`, w.d].filter(Boolean).join("  \u00b7  ")}</span>}
          </span>;
        })}
        {detail && feed.eta && <span style={{ color: quiet ? muted : levelColor(spec, etaTone(feed)) }}>{feed.eta}</span>}
      </button>;
    })}
  </div>;
}
