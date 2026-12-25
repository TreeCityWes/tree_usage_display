"use client";

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useUiTheme } from "@/components/display-theme";
import { clockWords } from "@/lib/insights";
import { areaPath, chartRuns, linePath, niceTicks, timeTicks, type ChartPoint } from "@/lib/ui-chart";
import { cn } from "@/lib/utils";
import { FeedName } from "./outlook";
import { DAY, HOUR, readingNear, type HistoryLine } from "./usage-stats";

export type ChartRow = {
  id: string;
  label: string;
  /** "weekly limit" */
  name: string;
  color: string;
  line: HistoryLine;
  /** The last reading in words: "48% now". */
  latest: string;
  warnAt: number;
  critAt: number;
  /** From now to the reset, or to where it runs out. */
  forecast: ChartPoint[];
  /** What the forecast ends in: "runs out Friday around 3 PM". */
  forecastEnd?: string;
};

const PAD = { left: 42, right: 14, top: 12, axis: 26, foot: 10 };

/** Axis text, as short as the span allows. */
function axisTime(span: number, narrow: boolean): (t: number) => string {
  if (span <= 11 * DAY) {
    // Midnight carries the day's name; ticks between carry the hour.
    return (t) => (new Date(t).getHours() === 0 ? new Date(t).toLocaleDateString("en-US", { weekday: "short" }) : clockWords(t));
  }
  const options = narrow ? ({ month: "numeric", day: "numeric" } as const) : ({ month: "short", day: "numeric" } as const);
  return (t) => new Date(t).toLocaleDateString("en-US", options);
}

function readoutTime(t: number, daily: boolean): string {
  const date = new Date(t).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  return daily ? `${date}, highest` : `${date}, ${clockWords(Math.floor(t / 60_000) * 60_000)}`;
}

/** The forecast's value at `t`, on the straight line between its points. */
function forecastAt(forecast: ChartPoint[], t: number): number | null {
  const [a, b] = forecast;
  if (!a || !b || a.v === null || b.v === null || t < a.t || t > b.t) return null;
  return a.v + ((b.v - a.v) * (t - a.t)) / Math.max(1, b.t - a.t);
}

/**
 * One panel per feed on a shared time axis. Feed colours are the user's own and
 * may be alike, and saw-tooth lines on top of each other cannot be told apart,
 * so each feed gets its own plot, levels and forecast.
 */
export function HistoryChart({ rows, from, now, to }: { rows: ChartRow[]; from: number; now: number; to: number }) {
  const { ink } = useUiTheme();
  const box = useRef<HTMLDivElement>(null);
  const clip = useId();
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<{ t: number; keyboard: boolean } | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const single = rows.length === 1;
  const plotH = single ? 240 : rows.length <= 3 ? 116 : 84;
  const plotW = Math.max(1, width - PAD.left - PAD.right);
  const span = Math.max(1, to - from);
  const x = (t: number) => PAD.left + ((t - from) / span) * plotW;
  const peak = Math.max(0, ...rows.flatMap((r) => r.line.readings.map((p) => p[1])));
  const ticks = peak > 100 ? niceTicks(peak, single ? 4 : 2) : single ? [0, 25, 50, 75, 100] : [0, 50, 100];
  const top = ticks[ticks.length - 1];
  const y = (v: number) => PAD.top + plotH - (Math.min(Math.max(v, 0), top) / top) * plotH;
  const time = axisTime(span, width < 480);
  const daily = rows.some((r) => r.line.mode === "daily");
  const reach = daily ? DAY : Math.max(1.5 * HOUR, span / 60);

  const read = (row: ChartRow, t: number) => {
    if (t > now) {
      const v = forecastAt(row.forecast, t);
      return v === null ? null : { t, v, forecast: true };
    }
    const near = readingNear(row.line.readings, t, reach);
    return near && { t: near[0], v: near[1], forecast: false };
  };
  const readings = active ? rows.map((row) => read(row, active.t)) : [];
  // The crosshair stands on a real reading, not between two.
  const cross = readings.find((r) => r !== null)?.t ?? active?.t ?? 0;

  const point = (event: PointerEvent<SVGSVGElement>) => {
    const px = event.clientX - event.currentTarget.getBoundingClientRect().left;
    setActive({ t: Math.min(to, Math.max(from, from + ((px - PAD.left) / plotW) * span)), keyboard: false });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") return setActive(null);
    const step = Math.max(span / 80, daily ? DAY : 0) * (event.shiftKey ? 8 : 1);
    const at = active?.t ?? now;
    const next = { ArrowLeft: active ? at - step : at, ArrowRight: active ? at + step : at, Home: from, End: to }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive({ t: Math.min(to, Math.max(from, next)), keyboard: true });
  };

  const spoken = active?.keyboard
    ? rows.map((row, i) => {
        const r = readings[i];
        return `${row.label}: ${r ? `${Math.round(r.v)}%${r.forecast ? ", forecast" : ""}` : "no reading"}`;
      }).join("; ")
    : "";
  const columns = Math.max(2, Math.min(8, Math.floor(plotW / (span <= 2 * DAY ? 72 : 60))));

  return (
    <div
      ref={box}
      className="min-w-0 rounded-sm"
      role="group"
      aria-roledescription="chart"
      aria-label={`Percent used over time: ${rows.map((r) => `${r.label}, ${r.name}`).join("; ")}. Use the arrow keys to read values.`}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
    >
      {rows.map((row, i) => {
        const color = ink(row.color, 3);
        const last = i === rows.length - 1;
        const height = PAD.top + plotH + (last ? PAD.axis : PAD.foot);
        const r = readings[i];
        const end = row.forecast.at(-1);
        const endInView = end && end.v !== null && end.t <= to;
        return (
          <div key={row.id} className={cn(i > 0 && "mt-2")}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="flex min-w-0 items-baseline gap-2 text-sm">
                <FeedName color={row.color} className="font-medium">{row.label}</FeedName>
                <span className="shrink-0 text-dim">{row.name}{row.line.mode === "daily" ? ", highest each day" : ""}</span>
              </span>
              <span className="t-num text-sm text-text">{row.latest}{row.forecastEnd && `, ${row.forecastEnd}`}</span>
            </div>
            <div className="relative" style={{ height }}>
              {width > 0 && (
                <svg
                  width={width}
                  height={height}
                  aria-hidden="true"
                  className="block touch-pan-y"
                  onPointerMove={point}
                  onPointerDown={point}
                  onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
                >
                  <defs>
                    <clipPath id={`${clip}-${i}`}>
                      <rect x={PAD.left} y={0} width={plotW + 4} height={PAD.top + plotH + 2} />
                    </clipPath>
                  </defs>
                  <rect width={width} height={height} fill="transparent" />
                  {to > now && <rect x={x(now)} y={PAD.top} width={Math.max(0, x(to) - x(now))} height={plotH} className="fill-hover" />}
                  {ticks.map((v) => (
                    <g key={v}>
                      <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} className={v === 0 ? "stroke-edge" : "stroke-line"} />
                      <text x={PAD.left - 8} y={y(v)} dy="0.35em" textAnchor="end" className="t-num fill-(--ui-ink-dim) text-xs">{v}%</text>
                    </g>
                  ))}
                  {timeTicks(from, to, columns).map((t) => (
                    <g key={t}>
                      <line x1={x(t)} x2={x(t)} y1={PAD.top + plotH} y2={PAD.top + plotH + 4} className="stroke-edge" />
                      {last && x(t) < width - 24 && (
                        <text x={Math.max(x(t), PAD.left + 8)} y={height - 6} textAnchor="middle" className="t-num fill-(--ui-ink-dim) text-xs">{time(t)}</text>
                      )}
                    </g>
                  ))}
                  {([["warn", row.warnAt], ["crit", row.critAt]] as const).map(([tone, at]) => (
                    <line key={tone} x1={PAD.left} x2={width - PAD.right} y1={y(at)} y2={y(at)} strokeWidth={1.5} strokeDasharray="6 4" className={tone === "crit" ? "stroke-crit" : "stroke-warn"} />
                  ))}
                  <g clipPath={`url(#${clip}-${i})`} fill="none" stroke={color} strokeLinecap="round" strokeLinejoin="round">
                    {chartRuns(row.line.path, x, y).map((run, n) => (
                      <g key={n}>
                        <path d={areaPath(run, PAD.top + plotH)} fill={color} fillOpacity={0.12} stroke="none" />
                        <path d={linePath(run)} strokeWidth={run.length === 1 ? 5 : 2} />
                      </g>
                    ))}
                    {chartRuns(row.forecast, x, y).map((run, n) => (
                      <path key={n} d={linePath(run)} strokeWidth={2} strokeDasharray="1 6" />
                    ))}
                  </g>
                  {row.line.resets.filter((t) => t >= from && t <= to).map((t) => (
                    <path key={t} d={`M${x(t)} ${PAD.top + plotH - 9}l5.5 9h-11z`} className="fill-(--ui-ink-text)" stroke="var(--ui-panel)" strokeWidth={1} />
                  ))}
                  {endInView && <circle cx={x(end.t)} cy={y(end.v ?? 0)} r={4.5} fill="var(--ui-panel)" stroke={color} strokeWidth={2} />}
                  {single && ([["Warning", row.warnAt, "fill-(--ui-ink-warn)"], ["Critical", row.critAt, "fill-(--ui-ink-crit)"]] as const).map(([word, at, fill]) => (
                    <text key={word} x={PAD.left + 6} y={y(at) - 5} className={cn("text-xs font-semibold", fill)} stroke="var(--ui-panel)" strokeWidth={4} paintOrder="stroke">
                      {word} {at}%
                    </text>
                  ))}
                  {active && <line x1={x(cross)} x2={x(cross)} y1={PAD.top} y2={PAD.top + plotH} className="stroke-focus" />}
                  {r && <circle cx={x(r.t)} cy={y(r.v)} r={5} fill={color} stroke="var(--ui-panel)" strokeWidth={2} />}
                </svg>
              )}
              {active && (
                <div
                  className={cn("pointer-events-none absolute z-10 rounded-sm border border-edge bg-raised px-2.5 py-1 whitespace-nowrap shadow-float", !single && "flex items-baseline gap-2")}
                  style={{ top: PAD.top, ...(x(cross) < width / 2 ? { left: x(cross) + 12 } : { right: width - x(cross) + 12 }) }}
                >
                  <span className={cn("t-num block leading-tight text-text", single ? "text-xl" : "text-base")}>{r ? `${Math.round(r.v)}%` : "No reading"}</span>
                  <span className="block text-xs text-dim">
                    {readoutTime(r?.t ?? cross, row.line.mode === "daily" && !r?.forecast)}
                    {r?.forecast && ", forecast"}
                  </span>
                </div>
              )}
            </div>
          </div>
        );
      })}
      <span className="sr-only" aria-live="polite">{active?.keyboard ? `${readoutTime(cross, daily)}. ${spoken}` : ""}</span>
    </div>
  );
}

/** What the marks mean, once for all panels. */
export function ChartKey({ forecast, resets }: { forecast: boolean; resets: boolean }) {
  const line = (className: string, dash?: string) => (
    <svg width="22" height="10" aria-hidden="true" className={className}>
      <line x1="1" x2="21" y1="5" y2="5" stroke="currentColor" strokeWidth="2" strokeDasharray={dash} strokeLinecap="round" />
    </svg>
  );
  const items = [
    { word: "Recorded", mark: line("text-text") },
    ...(forecast ? [{ word: "Forecast", mark: line("text-text", "1 5") }] : []),
    ...(resets ? [{ word: "Reset", mark: <svg width="10" height="10" aria-hidden="true" className="text-text"><path d="M5 1l4 8h-8z" fill="currentColor" /></svg> }] : []),
    { word: "Warning level", mark: line("text-warn", "5 4") },
    { word: "Critical level", mark: line("text-crit", "5 4") },
  ];
  return (
    <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[0.8125rem] text-dim">
      {items.map(({ word, mark }) => (
        <li key={word} className="flex items-center gap-2">{mark}{word}</li>
      ))}
    </ul>
  );
}
