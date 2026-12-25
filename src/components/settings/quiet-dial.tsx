"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Icon } from "@/components/ui";
import { DAY_MIN, forward, spanWords, timeLabel, within } from "@/lib/day-clock";

const SIZE = 240;
const C = SIZE / 2;
const R = 84;
const STEP = 15;

/** Midnight at the top, noon at the bottom, clockwise. */
const at = (min: number, r: number) => {
  const a = (min / DAY_MIN) * 2 * Math.PI;
  return [C + r * Math.sin(a), C - r * Math.cos(a)] as const;
};
const pt = (min: number, r: number) => at(min, r).map((n) => n.toFixed(2)).join(" ");
const arc = (from: number, to: number) => `M${pt(from, R)}A${R} ${R} 0 ${forward(from, to) > DAY_MIN / 2 ? 1 : 0} 1 ${pt(to, R)}`;

type End = "start" | "end";
export type QuietDialProps = {
  start: number;
  end: number;
  /** Minutes since midnight on the server's clock. */
  now: number | null;
  h12: boolean;
  /** Called while an end moves, and with `done` once it is let go. */
  onChange: (start: number, end: number, done: boolean) => void;
};

/** A 24-hour dial, so a night that crosses midnight is one unbroken arc. Either end can be dragged or moved with the arrow keys. */
export function QuietDial({ start, end, now, h12, onChange }: QuietDialProps) {
  const svg = useRef<SVGSVGElement>(null);
  const [held, setHeld] = useState<End | null>(null);
  const moved = useRef(false);

  const move = (which: End, min: number, done: boolean) => {
    const next = ((min % DAY_MIN) + DAY_MIN) % DAY_MIN;
    const [a, b] = which === "start" ? [next, end] : [start, next];
    // The two ends may not meet: that would be no quiet hours at all.
    if (a !== b) onChange(a, b, done);
    else if (done) onChange(start, end, true);
  };
  const minuteAt = (event: PointerEvent) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return 0;
    const angle = Math.atan2(event.clientX - box.left - box.width / 2, box.top + box.height / 2 - event.clientY);
    return Math.round(((angle / (2 * Math.PI)) * DAY_MIN) / STEP) * STEP;
  };
  const onKey = (which: End, value: number) => (event: KeyboardEvent) => {
    const by = { ArrowRight: STEP, ArrowUp: STEP, ArrowLeft: -STEP, ArrowDown: -STEP, PageUp: 60, PageDown: -60 }[event.key];
    if (!by) return;
    event.preventDefault();
    moved.current = true;
    // On a quarter hour, unless it already sits between two.
    move(which, by > 0 ? Math.floor(value / STEP) * STEP + by : Math.ceil(value / STEP) * STEP + by, false);
  };
  const settle = () => {
    if (!moved.current) return;
    moved.current = false;
    onChange(start, end, true);
  };

  const length = forward(start, end);
  const inside = now !== null && within(now, start, end);
  const knob = (which: End, value: number) => {
    const [x, y] = at(value, R);
    return (
      <g
        role="slider"
        tabIndex={0}
        aria-label={which === "start" ? "Quiet hours start" : "Quiet hours end"}
        aria-valuemin={0}
        aria-valuemax={DAY_MIN - 1}
        aria-valuenow={value}
        aria-valuetext={timeLabel(value, h12)}
        onKeyDown={onKey(which, value)}
        onKeyUp={settle}
        onBlur={settle}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setHeld(which);
        }}
        onPointerMove={(event) => held === which && move(which, minuteAt(event), false)}
        onPointerUp={(event) => {
          if (held === which) move(which, minuteAt(event), true);
          setHeld(null);
        }}
        onPointerCancel={() => {
          setHeld(null);
          onChange(start, end, true);
        }}
        className="group cursor-grab touch-none outline-none active:cursor-grabbing"
      >
        <circle cx={x} cy={y} r={24} className="fill-transparent" />
        <circle cx={x} cy={y} r={15} className="fill-none stroke-focus opacity-0 group-focus-visible:opacity-100" strokeWidth={2} />
        <circle cx={x} cy={y} r={11} className="fill-text stroke-panel" strokeWidth={2} />
        {/* A moon where it goes dim, a sun where it wakes. */}
        <Icon name={which === "start" ? "moon" : "sun"} size={15} x={x - 7.5} y={y - 7.5} strokeWidth={2} className="text-panel" />
      </g>
    );
  };

  const until = now === null ? null : inside ? forward(now, end) : forward(now, start);
  return (
    <div className="relative mx-auto w-full max-w-[17.5rem] select-none">
      <svg ref={svg} viewBox={`0 0 ${SIZE} ${SIZE}`} className="block w-full overflow-visible" role="group" aria-label="Quiet hours on a 24-hour dial">
        <circle cx={C} cy={C} r={R} className="fill-none stroke-line" strokeWidth={16} />
        <path d={arc(start, end)} className="fill-none stroke-accent" strokeWidth={16} />
        {Array.from({ length: 24 }, (_, h) => (
          <path key={h} d={`M${pt(h * 60, R - 13)}L${pt(h * 60, R - (h % 6 ? 16 : 19))}`} className="stroke-dim" strokeWidth={h % 6 ? 1 : 1.5} />
        ))}
        {[0, 360, 720, 1080].map((min) => {
          const [x, y] = at(min, R + 25);
          return (
            <text key={min} x={x} y={y} textAnchor="middle" dominantBaseline="central" className="t-num fill-(--ui-ink-dim) text-[13px]">
              {h12 ? timeLabel(min, true).replace(" ", "") : timeLabel(min).slice(0, 2)}
            </text>
          );
        })}
        {now !== null && <path d={`M${pt(now, R - 24)}L${pt(now, R + 10)}`} className="stroke-text" strokeWidth={2.5} strokeLinecap="round" />}
        {knob("start", start)}
        {knob("end", end)}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <p className="font-heading text-xl leading-tight font-semibold text-text">{spanWords(length)}</p>
        <p className="mt-0.5 max-w-24 text-xs leading-snug text-dim">
          {until === null ? "dimmed" : inside ? `Dim now, ${spanWords(until)} left` : `Dims in ${spanWords(until)}`}
        </p>
      </div>
    </div>
  );
}
