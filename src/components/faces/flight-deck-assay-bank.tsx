"use client";

import type { ComponentType } from "react";
import { useFeedFocus } from "@/components/phone/feed-focus";
import { dimText, levelColor } from "@/components/phone-tile";
import type { FaceProps } from "./types";
import { dialWindow, etaTone, feedState, fitText, hasReset, isIdle, pctText, tileDescription } from "@/lib/tile-layout";
import { resetDuration } from "@/lib/display";
import { readableOn } from "@/lib/contrast";
import { bankShape } from "@/lib/faces/bank-shape";

export type InstrumentProps = {
  spec: FaceProps["spec"];
  value: number;
  empty: boolean;
  ink: string;
  warn: number;
  crit: number;
  muted: boolean;
  /** Duration, easing and delay for a gauge transition, or null when values snap. */
  ease: string | null;
};

export function InstrumentBank({ feeds, width, height, spec, offline, motion, Gauge, flight }: FaceProps & {
  Gauge: ComponentType<InstrumentProps>;
  flight?: boolean;
}) {
  const [id, select] = useFeedFocus(feeds);
  const selected = feeds.find(f => f.id === id);
  // eslint-disable-next-line react-hooks/purity -- startAt is an epoch; the delay is max(0, startAt - now)
  const delay = motion.snap || motion.startAt == null ? 0 : Math.max(0, Math.round(motion.startAt - Date.now()));
  const ease = motion.snap ? null : `700ms cubic-bezier(0.2, 0.7, 0.2, 1) ${delay}ms`;
  const wide = width > height;
  const count = selected ? 1 : feeds.length;
  const { cols, rows } = bankShape(count, wide);
  const tight = width / cols < 115;
  const dim = dimText(spec);
  return <div style={{ width, height, display: "grid", gap: 4, background: spec.bg,
    gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0,1fr))` }}>
    {(selected ? [selected] : feeds).map(feed => {
      const state = feedState(feed);
      const muted = offline || !!state;
      const windows = selected && feed.w.length ? feed.w : [dialWindow(feed)];
      return <button type="button" key={feed.id} aria-label={tileDescription(feed)} onClick={() => select(selected ? null : feed.id)}
        style={{ minWidth: 44, minHeight: 44, overflow: "hidden", display: "flex", flexDirection: "column",
          padding: tight ? 3 : 7, background: spec.panel, color: muted ? dim : spec.text,
          border: `1px solid ${spec.line}`, borderRadius: flight ? 7 : 2, lineHeight: 1.15,
          fontFamily: flight ? "Arial, sans-serif" : "monospace", textAlign: "center" }}>
        <strong style={{ alignSelf: "stretch", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis",
          fontSize: tight ? 11 : 14, letterSpacing: ".07em", borderBottom: `1px solid ${spec.line}` }}>{feed.n}</strong>
        <span style={{ display: "flex", flexDirection: selected && !wide ? "column" : "row", flex: 1, minHeight: 0, gap: 4 }}>
          {windows.map(win => {
            const idle = win ? isIdle(win) : feed.w.length > 0;
            const lv = win?.lv ?? feed.lv;
            const ink = muted || idle ? dim : lv === "ok" ? spec.accent : levelColor(spec, lv);
            return <span key={win?.k ?? "empty"} style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", alignItems: "center" }}>
              {selected && win && <b style={{ fontSize: 14 }}>{win.k}</b>}
              <Gauge spec={spec} ease={ease} muted={muted || idle} empty={!win || idle} ink={ink} value={idle ? 0 : Math.min(100, Math.max(0, win?.p ?? 0))} warn={feed.wa ?? 70} crit={feed.ca ?? 90}/>
              <b style={{ fontSize: selected ? 28 : tight ? 16 : 22, color: idle ? dim : undefined, fontVariantNumeric: "tabular-nums" }}>
                {state === "waiting" ? "—" : idle ? "idle" : pctText(win?.p ?? 0)}{!muted && !idle && lv !== "ok" && (lv === "crit" ? " !!" : " !")}
              </b>
              {selected && win && <span style={{ fontSize: 12, color: dim }}>{[win.d, hasReset(win) && `Reset ${resetDuration(win.r)}`].filter(Boolean).join(" · ")}</span>}
            </span>;
          })}
        </span>
        <span style={{ fontSize: 11, width: "100%", color: dim, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
          {[offline && "offline", state, selected ? feed.eta : feed.pd || feed.w.map(w => w.k + " " + (isIdle(w) ? "idle" : pctText(w.p))).join("  ")].filter(Boolean).join(" · ")}
        </span>
        {!selected && !muted && feed.eta && <span style={{ fontSize: 11, fontWeight: 700, width: "100%", color: readableOn(spec[etaTone(feed)], spec.panel, spec.text), overflow: "hidden", whiteSpace: "nowrap" }}>{fitText(feed.eta, (width / cols - 20) * 1.1, 11)}</span>}
      </button>;
    })}
  </div>;
}

