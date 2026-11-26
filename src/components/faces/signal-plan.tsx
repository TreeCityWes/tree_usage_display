"use client";

import type { FaceProps } from "./types";
import { MeterBoard, type GaugeProps } from "./quota-tape-board";

function Rail({ percent, color, spec, feed, tall, ease }: GaugeProps) {
  return <span aria-hidden="true" style={{ position: "relative", display: "block", height: tall ? 14 : 7 }}>
    <i style={{ position: "absolute", left: -6, right: 0, top: "50%", borderTop: `1px solid ${spec.line}` }} />
    {[0,25,50,75,100,feed.wa ?? 70,feed.ca ?? 90].map((p,i) => <i key={i} style={{ position: "absolute", left: `${p}%`, bottom: 0,
      height: i > 4 ? "100%" : "65%", borderLeft: `1px solid ${i > 4 ? color : spec.line}` }} />)}
    <i style={{ position: "absolute", top: "40%", left: 0, width: `${percent}%`, height: 3, background: color, transition: ease ? `width ${ease}` : "none" }} />
    {percent > 0 && <i style={{ position: "absolute", top: "40%", left: `${percent}%`, transform: "translate(-50%, -1px)", width: 5, height: 5, background: color, transition: ease ? `left ${ease}` : "none" }} />}
  </span>;
}
export function SignalPlanFace(props: FaceProps) {
  return <MeterBoard {...props} plan Gauge={Rail} />;
}
