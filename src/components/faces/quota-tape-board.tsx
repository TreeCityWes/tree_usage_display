"use client";

import { useEffect, useState, type ComponentType, type CSSProperties } from "react";
import { dimText, levelColor } from "@/components/phone-tile";
import { feedState, hasReset, isIdle, pctText, tileDescription } from "@/lib/tile-layout";
import { resetDuration } from "@/lib/display";
import type { DeviceFeed } from "@/lib/types";
import type { FaceProps } from "./types";

export type GaugeProps = { percent: number; color: string; spec: FaceProps["spec"]; feed: DeviceFeed; tall: boolean;
  /** Duration, easing and delay for a gauge transition, or null when values snap. */
  ease: string | null };

const clip: CSSProperties = { overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" };
export function MeterBoard({ feeds, width, height, spec, offline, motion, plan, Gauge, Trace }: FaceProps & {
  plan?: boolean; Gauge: ComponentType<GaugeProps>; Trace?: ComponentType<{ value: number; color: string }>;
}) {
  const [id, select] = useState<string | null>(null);
  const selected = feeds.find(feed => feed.id === id);
  if (id !== null && !selected) select(null);
  useEffect(() => {
    if (id === null) return;
    const timer = setTimeout(() => select(null), 60000);
    return () => clearTimeout(timer);
  }, [id]);
  // eslint-disable-next-line react-hooks/purity -- startAt is an epoch; the delay is max(0, startAt - now)
  const delay = motion.snap || motion.startAt == null ? 0 : Math.max(0, Math.round(motion.startAt - Date.now()));
  const ease = motion.snap ? null : `700ms cubic-bezier(0.2, 0.7, 0.2, 1) ${delay}ms`;
  const detail = Boolean(selected);
  const wide = width > height;
  const count = feeds.length;
  const cols = detail || count < 2 ? 1 : wide ? count === 2 ? 2 : count > 6 ? 4 : 3 : count === 2 ? 1 : 2;
  const rows = detail || count < 2 ? 1 : count === 2 ? wide ? 1 : 2 : wide ? 2 : count > 6 ? 4 : 3;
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
      const showMeta = detail || (!compact && height / rows > 46 + feed.w.length * 42);
      return <button type="button" key={feed.id} aria-label={tileDescription(feed)} onClick={() => select(detail ? null : feed.id)}
        style={{ boxSizing: "border-box", minWidth: 44, minHeight: 44, overflow: "hidden", padding, display: "flex",
          flexDirection: "column", textAlign: "left", fontFamily: "inherit", fontSize: 11, lineHeight: 1.15,
          backgroundColor: spec.panel, backgroundImage: plan ? `radial-gradient(${spec.line} 1px, transparent 1px)` : undefined,
          backgroundSize: "12px 12px", border: `1px solid ${spec.line}`, color: quiet ? muted : spec.text }}>
        <span style={{ display: "flex", width: "100%", alignItems: "center", gap: 5, borderBottom: `1px solid ${spec.line}` }}>
          <strong style={{ ...clip, flex: 1, fontSize: compact ? 12 : detail ? 27 : 18 }}>{feed.n}</strong>
          {Trace && !quiet && !compact && feed.w.some(w => !isIdle(w)) && <Trace value={feed.p} color={spec.accent} />}
        </span>
        {state && <span style={{ color: muted }}>{state}</span>}
        {feed.w.map(w => {
          const idle = isIdle(w);
          const color = quiet || idle ? muted : levelColor(spec, w.lv);
          return <span key={w.k} style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", justifyContent: "center",
            paddingLeft: plan ? 5 : 0, borderLeft: plan ? `1px solid ${spec.line}` : undefined }}>
            <span style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", width: "100%" }}>
              <span style={{ color: muted }}>{w.k}</span><b style={{ color, fontSize: compact ? 12 : detail ? Math.min(52, height / 11) : 21 }}>{idle ? "idle" : pctText(w.p)}</b>
            </span>
            <Gauge percent={idle ? 0 : Math.min(100, Math.max(0, w.p))} color={color} spec={spec} feed={feed} ease={ease}
              tall={(detail && height > 260) || (!compact && height / rows / Math.max(1, feed.w.length) > 110)} />
            {showMeta && <span style={{ color: muted }}>{[hasReset(w) && `RESET ${resetDuration(w.r)}`, w.d].filter(Boolean).join("  \u00b7  ")}</span>}
          </span>;
        })}
        {detail && feed.eta && <span style={{ color: muted }}>{feed.eta}</span>}
      </button>;
    })}
  </div>;
}
