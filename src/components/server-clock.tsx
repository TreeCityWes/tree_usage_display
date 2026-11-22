"use client";

import { useEffect, useState } from "react";
import { advanceClock } from "@/lib/clock";

/** Only the clock rerenders each second; provider polling stays independent. */
export function ServerClock({ time, color, short = false }: { time?: string; color: string; short?: boolean }) {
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
  return <span style={{ color, fontVariantNumeric: "tabular-nums" }}>{short ? text.slice(0, 5) : text}</span>;
}
