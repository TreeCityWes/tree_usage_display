import type { ReactNode } from "react";
import { DAY_MIN, timeLabel } from "@/lib/day-clock";

export type DaySpan = {
  key: string;
  /** Minutes since midnight; a span whose end is not after its start runs across midnight. */
  start: number;
  end: number;
  title: string;
  /** Fills the block. */
  fill: ReactNode;
  current?: boolean;
  onClick?: () => void;
};

/** One day from midnight to midnight as a bar, with the time it is now. A span across midnight shows at both ends. */
export function DayBar({ spans, now, h12 = false }: { spans: readonly DaySpan[]; now: number | null; h12?: boolean }) {
  const percent = (min: number) => `${(min / DAY_MIN) * 100}%`;
  const blocks = spans.flatMap((span) =>
    span.end > span.start
      ? [{ span, from: span.start, to: span.end, first: true }]
      : [
          { span, from: span.start, to: DAY_MIN, first: true },
          { span, from: 0, to: span.end, first: false },
        ].filter((b) => b.to > b.from),
  );
  return (
    <div className="pt-6">
      <div className="relative h-16">
        <div className="absolute inset-0 overflow-hidden rounded-sm border border-edge bg-well">
          {blocks.map(({ span, from, to, first }) => (
            <button
              key={`${span.key}-${from}`}
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              title={span.title}
              onClick={span.onClick}
              data-second={first ? undefined : ""}
              className="absolute inset-y-0 cursor-pointer overflow-hidden border-l border-bg first:border-l-0"
              style={{ left: percent(from), width: percent(to - from) }}
            >
              {span.fill}
              {span.current && <span className="absolute inset-x-0 bottom-0 h-1 bg-primary" />}
            </button>
          ))}
        </div>
        {now !== null && (
          <div className="pointer-events-none absolute -top-1.5 -bottom-1.5 w-0.5 -translate-x-1/2 rounded-full bg-text ring-2 ring-panel" style={{ left: percent(now) }}>
            <span
              className="t-num absolute bottom-full text-xs whitespace-nowrap text-text"
              style={{ left: "50%", transform: `translateX(-${Math.min(100, Math.max(0, (now / DAY_MIN) * 100))}%)` }}
            >
              now {timeLabel(now, h12)}
            </span>
          </div>
        )}
      </div>
      <div aria-hidden="true" className="t-num mt-1.5 flex justify-between text-2xs text-dim">
        {[0, 360, 720, 1080, 1440].map((min) => (
          <span key={min}>{min === 1440 && h12 ? "12 AM" : timeLabel(min, h12)}</span>
        ))}
      </div>
    </div>
  );
}
