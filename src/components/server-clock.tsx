"use client";

import { useEffect, useState } from "react";
import { advanceClock, clockFace, type ClockFormat } from "@/lib/clock";

/** Only the clock rerenders each second; provider polling stays independent. */
export function ServerClock({ time, color, short = false, format }: {
  time?: string;
  color: string;
  short?: boolean;
  /** The payload's `ck`. */
  format?: ClockFormat;
}) {
  const [reading, setReading] = useState<{ source?: string; text: string }>({ text: "--:--:--" });
  useEffect(() => {
    const receivedAt = performance.now();
    const tick = () => setReading({ source: time, text: advanceClock(time, performance.now() - receivedAt) });
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1000);
    // A suspended/background tab catches up from elapsed time instead of counting ticks.
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [time]);
  const text = reading.source === time ? reading.text : advanceClock(time, 0);
  const face = clockFace(text, format, short);
  return (
    <span style={{ color, fontVariantNumeric: "tabular-nums" }}>
      {face.text}
      {face.suffix && <span style={{ fontSize: "0.55em", marginLeft: "0.3em" }}>{face.suffix}</span>}
    </span>
  );
}
