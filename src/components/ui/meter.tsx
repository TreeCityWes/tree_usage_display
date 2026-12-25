import { clamp, cn } from "@/lib/utils";

export type MeterLevel = "ok" | "warn" | "crit";

/** The same rule as the server's `alertLevel`: at or past a threshold counts. */
export function meterLevel(pct: number, warnAt = 70, critAt = 90): MeterLevel {
  return pct >= critAt ? "crit" : pct >= warnAt ? "warn" : "ok";
}

export type MeterProps = {
  /** Names what is measured: "Claude, 5-hour window". */
  label: string;
  /** Percent used. Past 100 fills the bar; `valueText` can carry the real number. */
  value: number;
  /** Tick marks and level thresholds, percent. */
  warnAt?: number;
  critAt?: number;
  /** The level to fill it in, when more than the value decides (a forecast). The ticks still show the thresholds. */
  level?: MeterLevel;
  /** Spoken value; "62 percent used" by default. */
  valueText?: string;
  /** Old reading, or nothing running: drawn dim, without a level colour. */
  muted?: boolean;
  size?: "sm" | "md" | "lg";
  /** A second mark on the scale, percent: a projection, or how far through the window we are. */
  marker?: number;
  className?: string;
};

const LEVEL_FILL: Record<MeterLevel, string> = { ok: "bg-ok", warn: "bg-warn", crit: "bg-crit" };
const LEVEL_TEXT: Record<MeterLevel, string> = { ok: "", warn: ", high", crit: ", critical" };

/** A bar with a tick at each threshold, so the level reads from position as well as colour. */
export function Meter({ label, value, warnAt = 70, critAt = 90, level: given, valueText, muted, size = "md", marker, className }: MeterProps) {
  const pct = clamp(Number.isFinite(value) ? value : 0, 0, 100);
  const level = given ?? meterLevel(value, warnAt, critAt);
  const height = { sm: "h-1.5", md: "h-2.5", lg: "h-4" }[size];
  const tick = (at: number, colour: string) => (
    <span key={colour} aria-hidden="true" className={cn("absolute -bottom-1.5 h-1.5 w-0.5 -translate-x-1/2", colour)} style={{ left: `${clamp(at, 0, 100)}%` }} />
  );
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-valuetext={valueText ?? `${Math.round(value)} percent used${muted ? "" : LEVEL_TEXT[level]}`}
      className={cn("relative mb-1.5", className)}
    >
      <div className={cn("overflow-hidden rounded-[2px] bg-line", height)}>
        <div
          className={cn("h-full w-full origin-left transition-transform duration-500 ease-out motion-reduce:transition-none", muted ? "bg-dim" : LEVEL_FILL[level])}
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>
      {tick(warnAt, "bg-warn")}
      {tick(critAt, "bg-crit")}
      {marker !== undefined && Number.isFinite(marker) && (
        <span aria-hidden="true" className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 bg-text ring-1 ring-panel" style={{ left: `${clamp(marker, 0, 100)}%` }} />
      )}
    </div>
  );
}
