"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { areaPath, chartRuns, linePath, nearestPoint, niceTicks, timeTicks, type ChartPoint } from "@/lib/ui-chart";
import { cn } from "@/lib/utils";

export type SparklineProps = {
  /** Evenly spaced readings; null leaves a gap. */
  values: readonly (number | null)[];
  /** What it shows, with the takeaway: "Claude, last 24 hours, up to 62%". Omit it when text beside it says so. */
  label?: string;
  /** Top of the scale. Defaults to the largest value; pass 100 for percentages. */
  max?: number;
  /** Any CSS colour; the accent by default. Run a feed colour through `useUiTheme().ink(color, 3)`. */
  color?: string;
  /** Pixels, or "100%" of a container that has a height. */
  height?: number | "100%";
  className?: string;
};

/** A word-sized trend line that fills its container's width. */
export function Sparkline({ values, label, max, color = "var(--ui-ink-accent)", height = 32, className }: SparklineProps) {
  const points = values.map((v, t) => ({ t, v }));
  const top = max ?? Math.max(1e-9, ...values.map((v) => v ?? 0));
  const last = Math.max(1, values.length - 1);
  const runs = chartRuns(points, (t) => (t / last) * 100, (v) => 100 - (Math.min(Math.max(v, 0), top) / top) * 100);
  const end = runs.at(-1)?.at(-1);
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      className={cn("block w-full overflow-visible px-0.5 py-[3px]", className)}
      style={{ height, color }}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {runs.map((run, i) => (
        <g key={i}>
          <path d={areaPath(run, 100)} fill="currentColor" fillOpacity={0.12} stroke="none" />
          <path d={linePath(run)} strokeWidth={1.75} vectorEffect="non-scaling-stroke" />
        </g>
      ))}
      {end && <path d={linePath([end])} strokeWidth={6} vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

export type AreaChartProps = {
  /** Names the chart: "Claude 5-hour window, percent used". */
  label: string;
  /** Readings in time order; `v: null` marks a gap. */
  points: readonly ChartPoint[];
  /** Dashed continuation, such as the burn-rate forecast. Start it at the last reading. */
  forecast?: readonly ChartPoint[];
  /** Horizontal rules, such as the warn and critical levels. */
  thresholds?: readonly { value: number; label: string; tone: "warn" | "crit" }[];
  /** Top of the scale; rounded up from the data by default. */
  max?: number;
  color?: string;
  height?: number;
  formatValue?: (v: number) => string;
  /** Axis and readout time. Defaults suit the span shown. */
  formatTime?: (t: number) => string;
  className?: string;
};

const PAD = { top: 10, right: 10, bottom: 26, left: 44 };

const DAY = 86_400_000;
/** Axis text is as short as the span allows; the readout adds the time of day. */
function defaultTime(span: number, readout: boolean) {
  const clock = { hour: "numeric", minute: "2-digit" } as const;
  const date = span > 7 * DAY ? ({ month: "short", day: "numeric" } as const) : ({ weekday: "short" } as const);
  const format = span <= 1.5 * DAY ? clock : readout ? { ...date, ...clock } : date;
  return (t: number) => new Date(t).toLocaleString(undefined, format);
}

/** One series over time. Hover, tap, or focus it and use the arrow keys to read values. */
export function AreaChart({ label, points, forecast = [], thresholds = [], max, color = "var(--ui-ink-accent)", height = 220, formatValue = (v) => String(Math.round(v)), formatTime, className }: AreaChartProps) {
  const box = useRef<HTMLDivElement>(null);
  const clip = useId();
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<{ i: number; keyboard: boolean } | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const all = useMemo(() => [...points, ...forecast], [points, forecast]);
  const values = all.flatMap((p) => (p.v === null ? [] : [p.v]));
  const t0 = all[0]?.t ?? 0;
  const t1 = all.at(-1)?.t ?? 1;
  const span = Math.max(1, t1 - t0);
  const axisTime = formatTime ?? defaultTime(span, false);
  const time = formatTime ?? defaultTime(span, true);
  const ticks = niceTicks(max ?? Math.max(0, ...values, ...thresholds.map((t) => t.value)), height < 140 ? 2 : 4);
  const top = max ?? ticks[ticks.length - 1];
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = height - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + ((t - t0) / span) * plotW;
  const y = (v: number) => PAD.top + plotH - (Math.min(Math.max(v, 0), top) / top) * plotH;
  const runs = chartRuns(points, x, y);
  const dashed = chartRuns(forecast, x, y);
  const columns = Math.max(1, Math.min(6, Math.floor(plotW / 84)));

  const at = active && active.i < all.length ? all[active.i] : undefined;
  const isForecast = active !== null && active.i >= points.length;
  const readings = points.filter((p) => p.v !== null);
  const latest = readings.at(-1);
  const peak = readings.reduce<number>((m, p) => Math.max(m, p.v ?? 0), 0);
  const summary = latest ? `${label}. Latest ${formatValue(latest.v ?? 0)}, highest ${formatValue(peak)}.` : `${label}. No readings yet.`;

  const point = (event: PointerEvent<SVGSVGElement>) => {
    const px = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const i = nearestPoint(all, t0 + ((px - PAD.left) / Math.max(1, plotW)) * span);
    setActive(i < 0 ? null : { i, keyboard: false });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const dir = { ArrowLeft: -1, ArrowRight: 1, Home: -1, End: 1 }[event.key];
    if (event.key === "Escape") setActive(null);
    if (!dir) return;
    event.preventDefault();
    let i = event.key === "Home" ? 0 : event.key === "End" ? all.length - 1 : active ? active.i + dir : nearestPoint(all, latest?.t ?? t0);
    const seek = event.key === "Home" ? 1 : event.key === "End" ? -1 : dir;
    while (all[i] && all[i].v === null) i += seek;
    if (all[i]) setActive({ i, keyboard: true });
  };

  return (
    <div ref={box} className={cn("relative min-w-0 rounded-sm", className)} style={{ height }} role="group" aria-roledescription="chart" aria-label={summary} tabIndex={0} onKeyDown={onKeyDown} onBlur={() => setActive(null)}>
      {width > 0 && (
        <svg width={width} height={height} aria-hidden="true" className="block touch-pan-y" style={{ color }} onPointerMove={point} onPointerDown={point} onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}>
          <defs>
            <clipPath id={clip}>
              <rect x={PAD.left - 3} y={0} width={plotW + 6} height={PAD.top + plotH + 2} />
            </clipPath>
          </defs>
          <rect width={width} height={height} fill="transparent" />
          {ticks.filter((v) => v <= top).map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} className={v === 0 ? "stroke-edge" : "stroke-line"} />
              <text x={PAD.left - 8} y={y(v)} dy="0.35em" textAnchor="end" className="t-num fill-(--ui-ink-dim) text-xs">
                {formatValue(v)}
              </text>
            </g>
          ))}
          {timeTicks(t0, t1, columns).map((t) => (
            <g key={t}>
              <line x1={x(t)} x2={x(t)} y1={PAD.top + plotH} y2={PAD.top + plotH + 4} className="stroke-edge" />
              <text x={Math.min(Math.max(x(t), PAD.left), width - 26)} y={height - 5} textAnchor="middle" className="t-num fill-(--ui-ink-dim) text-xs">
                {axisTime(t)}
              </text>
            </g>
          ))}
          <g clipPath={`url(#${clip})`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            {runs.map((run, i) => (
              <g key={i}>
                <path d={areaPath(run, PAD.top + plotH)} fill="currentColor" fillOpacity={0.12} stroke="none" />
                <path d={linePath(run)} strokeWidth={run.length === 1 ? 5 : 2} />
              </g>
            ))}
            {dashed.map((run, i) => (
              <path key={i} d={linePath(run)} strokeDasharray="2 6" />
            ))}
          </g>
          {thresholds.filter((t) => t.value <= top).map((t) => (
            <g key={t.label}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t.value)} y2={y(t.value)} strokeDasharray="6 4" className={t.tone === "crit" ? "stroke-crit" : "stroke-warn"} />
              <text x={PAD.left + 6} y={y(t.value) - 5} className={cn("font-sans text-xs font-semibold", t.tone === "crit" ? "fill-(--ui-ink-crit)" : "fill-(--ui-ink-warn)")} stroke="var(--ui-panel)" strokeWidth={3} paintOrder="stroke">
                {t.label}
              </text>
            </g>
          ))}
          {at && at.v !== null && (
            <g>
              <line x1={x(at.t)} x2={x(at.t)} y1={PAD.top} y2={PAD.top + plotH} className="stroke-focus" />
              <circle cx={x(at.t)} cy={y(at.v)} r={5} fill="currentColor" stroke="var(--ui-panel)" strokeWidth={2} />
            </g>
          )}
        </svg>
      )}
      {at && at.v !== null && (
        <div
          className="pointer-events-none absolute top-0 rounded-sm border border-edge bg-raised px-2.5 py-1.5 whitespace-nowrap shadow-float"
          style={x(at.t) < width / 2 ? { left: x(at.t) + 10 } : { right: width - x(at.t) + 10 }}
        >
          <span className="t-num block text-base leading-tight text-text">{formatValue(at.v)}</span>
          <span className="block text-xs text-dim">
            {time(at.t)}
            {isForecast && ", forecast"}
          </span>
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {active?.keyboard && at && at.v !== null ? `${time(at.t)}: ${formatValue(at.v)}${isForecast ? ", forecast" : ""}` : ""}
      </span>
      {!latest && <p className="absolute inset-0 grid place-items-center text-sm text-dim">No readings yet.</p>}
    </div>
  );
}
