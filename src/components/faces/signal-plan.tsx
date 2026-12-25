"use client";

import type { FaceProps } from "./types";
import { MeterBoard, type GaugeProps } from "./quota-tape-board";

function Rail({ percent, color, spec, feed, size, ease }: GaugeProps) {
  // The line and its marker thicken with the rail; both stay odd, so they centre on it.
  const bar = Math.max(3, 2 * Math.round(size / 10) + 1);
  const knob = bar + 2 + 2 * Math.round(size / 16);
  return <span aria-hidden="true" style={{ position: "relative", display: "block", height: size + 1 }}>
    <i style={{ position: "absolute", left: -6, right: 0, top: "50%", borderTop: `1px solid ${spec.line}` }} />
    {[0,25,50,75,100,feed.wa ?? 70,feed.ca ?? 90].map((p,i) => <i key={i} style={{ position: "absolute", left: `${p}%`, bottom: 0,
      height: i > 4 ? "100%" : "65%", borderLeft: `1px solid ${i > 4 ? color : spec.line}` }} />)}
    <i style={{ position: "absolute", top: "50%", marginTop: -(bar - 1) / 2, left: 0, width: `${percent}%`, height: bar, background: color, transition: ease ? `width ${ease}` : "none" }} />
    {percent > 0 && <i style={{ position: "absolute", top: "50%", marginTop: -(knob - 1) / 2, left: `${percent}%`, transform: "translateX(-50%)", width: knob, height: knob, background: color, transition: ease ? `left ${ease}` : "none" }} />}
  </span>;
}
export function SignalPlanFace(props: FaceProps) {
  return <MeterBoard {...props} plan Gauge={Rail} />;
}
