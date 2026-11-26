"use client";

import { useState } from "react";
import type { FaceProps } from "./types";
import { MeterBoard, type GaugeProps } from "./quota-tape-board";

function Trace({ value, color }: { value: number; color: string }) {
  const [history, record] = useState([value]);
  if (history.at(-1) !== value) record([...history.slice(-15), value]);
  return <svg aria-hidden="true" width="46" height="18" viewBox="0 0 46 18">
    <polyline fill="none" stroke={color} points={history.map((p,i) => `${44-(history.length-1-i)*2.8},${16-Math.max(0,Math.min(100,p))*.14}`).join(" ")} />
    <circle cx="44" cy={16-Math.max(0,Math.min(100,value))*.14} r="1.5" fill={color} />
  </svg>;
}

function Tape({ percent, color, spec, feed, tall, ease }: GaugeProps) {
  return <span aria-hidden="true" style={{ position: "relative", display: "block", height: tall ? 15 : 6, background: spec.line }}>
    <span style={{ display: "block", width: `${percent}%`, height: "100%", background: color, transition: ease ? `width ${ease}` : "none" }} />
    <span style={{ position: "absolute", inset: 0, background: `repeating-linear-gradient(90deg, transparent 0 calc(5% - 1px), ${spec.panel} calc(5% - 1px) 5%)` }} />
    {[feed.wa ?? 70, feed.ca ?? 90].map((p,i) => <i key={i} style={{ position: "absolute", left: `${p}%`, top: -2, height: 3, borderLeft: `1px solid ${color}` }} />)}
  </span>;
}
export function QuotaTapeFace(props: FaceProps) {
  return <MeterBoard {...props} Gauge={Tape} Trace={Trace} />;
}
