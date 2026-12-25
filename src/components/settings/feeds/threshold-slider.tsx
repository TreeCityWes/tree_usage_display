"use client";

import { useId } from "react";
import { Icon, InfoTip, Input } from "@/components/ui";
import { cn } from "@/lib/utils";
import type { ConfigFeed } from "../types";
import { useConfig } from "../use-config";

/** The knob is 14px wide and stops at the ends, so its centre is not quite at the percentage. */
const at = (pct: number) => `calc(${pct}% + ${(7 - pct * 0.14).toFixed(2)}px)`;

const RANGE = cn(
  "ui-range pointer-events-none absolute inset-0 h-full",
  "[&::-webkit-slider-runnable-track]:border-transparent [&::-webkit-slider-runnable-track]:[background:none]",
  "[&::-moz-range-track]:border-transparent [&::-moz-range-track]:[background:none] [&::-moz-range-progress]:[background:none]",
  "[&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:cursor-grab [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:cursor-grab",
);

const whole = (raw: string | undefined, fallback: number) => {
  const n = Math.round(Number(raw));
  return raw !== undefined && raw.trim() !== "" && Number.isFinite(n) && n >= 1 && n <= 100 ? n : fallback;
};

/**
 * Where a feed turns to warning and to critical: two knobs on one scale, with
 * the current reading marked, and the same numbers to type. Both write the
 * drafts that useConfig checks as a pair and saves.
 */
export function ThresholdSlider({ feed, reading }: { feed: ConfigFeed; reading: number | null }) {
  const { thresholdDrafts, setThresholdDrafts, thresholdErrors, commitThreshold } = useConfig();
  const id = useId();
  const warnKey = `${feed.id}:warnAt`;
  const critKey = `${feed.id}:critAt`;
  const warn = whole(thresholdDrafts[warnKey], feed.warnAt);
  const crit = whole(thresholdDrafts[critKey], feed.critAt);
  const error = thresholdErrors[feed.id];

  const slide = (key: "warnAt" | "critAt", raw: number) => {
    // A knob stops one short of the other, so the pair stays valid.
    const next = key === "warnAt" ? { warn: Math.min(Math.max(raw, 1), Math.max(crit - 1, 1)), crit } : { warn, crit: Math.max(Math.min(raw, 100), Math.min(warn + 1, 100)) };
    setThresholdDrafts((prev) => ({ ...prev, [warnKey]: String(next.warn), [critKey]: String(next.crit) }));
  };
  const range = (key: "warnAt" | "critAt", label: string, value: number) => (
    <input
      type="range"
      min={0}
      max={100}
      value={value}
      aria-label={`${feed.label}: ${label}`}
      aria-valuetext={`${value} percent`}
      className={RANGE}
      // At the right end the lower knob must stay reachable.
      style={{ zIndex: key === "warnAt" && warn > 90 ? 2 : 1 }}
      onChange={(event) => slide(key, Number(event.target.value))}
      onPointerUp={() => commitThreshold(feed, key)}
      onKeyUp={() => commitThreshold(feed, key)}
      onBlur={() => commitThreshold(feed, key)}
    />
  );
  const number = (key: "warnAt" | "critAt", label: string, icon: "warn" | "crit", shown: number) => (
    <Input
      label={
        <span className="inline-flex items-center gap-1.5">
          <Icon name={icon} size={16} className={icon === "warn" ? "text-warn" : "text-crit"} />
          {label}
        </span>
      }
      mono
      suffix="%"
      inputMode="numeric"
      autoComplete="off"
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? `${id}-error` : undefined}
      value={thresholdDrafts[`${feed.id}:${key}`] ?? String(shown)}
      onValueChange={(value) => setThresholdDrafts((prev) => ({ ...prev, [`${feed.id}:${key}`]: value }))}
      onKeyDown={(event) => {
        if (event.key === "Enter") commitThreshold(feed, key);
      }}
      onBlur={() => commitThreshold(feed, key)}
    />
  );

  return (
    <fieldset className="min-w-0">
      <legend className="flex items-center gap-1.5 text-sm font-medium text-text">
        Change colour at
        <InfoTip label="About warning and critical">
          Past the first mark the feed shows as a warning, past the second as critical. Critical can also send a message: see Alerts.
        </InfoTip>
      </legend>
      <div className="relative mt-1 h-10">
        <div aria-hidden="true" className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 overflow-hidden rounded-[2px]">
          <span className="absolute inset-y-0 left-0 bg-ok/60" style={{ width: at(warn) }} />
          <span className="absolute inset-y-0 bg-warn" style={{ left: at(warn), right: `calc(100% - ${at(crit)})` }} />
          <span className="absolute inset-y-0 right-0 bg-crit" style={{ left: at(crit) }} />
        </div>
        {range("warnAt", "warning from", warn)}
        {range("critAt", "critical from", crit)}
      </div>
      {reading !== null && (
        <div aria-hidden="true" className="relative -mt-1.5 h-6 text-xs text-dim">
          <span className="absolute top-0 h-1.5 w-0.5 -translate-x-1/2 bg-text" style={{ left: at(Math.min(100, Math.max(0, reading))) }} />
          <span
            className="t-num absolute top-1.5 whitespace-nowrap"
            style={reading > 80 ? { right: `calc(100% - ${at(Math.min(100, reading))})` } : { left: at(Math.max(0, reading)) }}
          >
            Now {Math.round(reading)}%
          </span>
        </div>
      )}
      <div className="mt-2 grid max-w-sm grid-cols-2 gap-3">
        {number("warnAt", "Warning", "warn", feed.warnAt)}
        {number("critAt", "Critical", "crit", feed.critAt)}
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-2 flex gap-1.5 text-[0.8125rem] text-crit">
          <Icon name="crit" size={16} className="mt-px" />
          <span>Not saved. {error}</span>
        </p>
      )}
    </fieldset>
  );
}
