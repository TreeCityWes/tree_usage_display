"use client";

import { useCallback, type CSSProperties, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/icon";
import { arcBlock, dialPoint } from "@/lib/needle";
import { cn } from "@/lib/utils";
import styles from "./auth.module.css";
import { SEGMENTS, type NeedleDriver } from "./needle-driver";

/**
 * One gauge, framed three ways: the whole dial with the form in its hub, or a
 * window onto the scale above (portrait) or beside (landscape) a cover that
 * holds the form. The needle's pivot is behind the form in all of them.
 */
type Face = {
  view: [width: number, height: number];
  cx: number;
  cy: number;
  /** The disc or cover edge the needle comes out from behind. */
  hub: number;
  needle: number;
  band: [inner: number, outer: number];
  numerals: number;
  /** Degrees clockwise from straight up. */
  from: number;
  to: number;
};

const FACES = {
  dial: { view: [800, 800], cx: 400, cy: 400, hub: 262, needle: 338, band: [312, 344], numerals: 370, from: -135, to: 135 },
  tall: { view: [390, 330], cx: 195, cy: 520, hub: 270, needle: 426, band: [398, 430], numerals: 453, from: -19.5, to: 19.5 },
  top: { view: [390, 250], cx: 195, cy: 440, hub: 270, needle: 354, band: [330, 360], numerals: 381, from: -26.5, to: 26.5 },
  side: { view: [260, 390], cx: 447, cy: 195, hub: 270, needle: 356, band: [330, 362], numerals: 386, from: -113, to: -67 },
} satisfies Record<string, Face>;

const NUMERALS = [0, 20, 40, 60, 80, 100];

function Scale({ face, className }: { face: Face; className: string }) {
  const { view, cx, cy, hub, needle, band, numerals, from, to } = face;
  const span = to - from;
  const step = span / SEGMENTS;
  const tip = cy - needle;
  const base = cy - hub + 6;
  return (
    <svg
      viewBox={`0 0 ${view[0]} ${view[1]}`}
      preserveAspectRatio={className === styles.side ? "xMaxYMid slice" : "xMidYMax slice"}
      className={className}
      style={{ "--from": from, "--span": span } as CSSProperties}
    >
      {className === styles.dial && (
        <>
          <circle cx={cx} cy={cy} r={398} className={styles.rim} />
          <circle cx={cx} cy={cy} r={390} className={styles.face} />
        </>
      )}
      {Array.from({ length: SEGMENTS }, (_, i) => {
        const at = (i + 0.5) / SEGMENTS;
        return (
          <path
            key={i}
            data-seg={i}
            data-zone={at > 0.9 ? "crit" : at > 0.7 ? "warn" : undefined}
            className={styles.segment}
            d={arcBlock(cx, cy, band[0], band[1], from + step * (i + 0.14), from + step * (i + 0.86))}
          />
        );
      })}
      <path
        className={styles.ticks}
        d={Array.from({ length: 11 }, (_, i) => {
          const a = from + (span * i) / 10;
          return `M${dialPoint(cx, cy, band[1] + 3, a).join(" ")}L${dialPoint(cx, cy, band[1] + (i % 2 ? 11 : 8), a).join(" ")}`;
        }).join("")}
      />
      <g className={styles.numerals}>
        {NUMERALS.map((n) => {
          const [x, y] = dialPoint(cx, cy, numerals, from + (span * n) / 100);
          return (
            <text key={n} x={x} y={y} textAnchor="middle" dominantBaseline="central">
              {n}
            </text>
          );
        })}
      </g>
      <path className={styles.needle} style={{ transformOrigin: `${cx}px ${cy}px` }} d={`M${cx - 3.5} ${base}L${cx - 1.25} ${tip}H${cx + 1.25}L${cx + 3.5} ${base}Z`} />
      <circle cx={cx} cy={cy} r={hub} className={styles.hub} />
      <circle cx={cx} cy={cy} r={hub - 7} className={styles.hubLine} />
    </svg>
  );
}

export type Lamps = { caps?: boolean; wait?: boolean; link?: boolean };
const LAMPS: { key: keyof Lamps; icon: IconName; label: string }[] = [
  { key: "caps", icon: "lift", label: "Caps Lock" },
  { key: "wait", icon: "stale", label: "Wait" },
  { key: "link", icon: "unlink", label: "No server" },
];

/** The warning lights, for the eye only: the form says the same in words. */
function Telltales({ lamps, className }: { lamps: Lamps; className: string }) {
  return (
    <ul aria-hidden="true" className={className}>
      {LAMPS.map(({ key, icon, label }) => (
        <li key={key} data-on={lamps[key] || undefined} className={styles.lamp}>
          <Icon name={icon} size={20} />
          <span className="t-label">{label}</span>
        </li>
      ))}
    </ul>
  );
}

export type InstrumentProps = {
  driver: NeedleDriver;
  /** "dial" puts a short form in the hub where there is room; "panel" always keeps window and cover apart. */
  variant?: "dial" | "panel";
  /** Lit or not; an unlit instrument is one still waiting for the server. */
  power?: boolean;
  /** Colours the top of the scale as limits. Off where a high reading is a good one. */
  zones?: boolean;
  /** Every lit segment in the warning colour, for a countdown. */
  alarm?: boolean;
  lamps?: Lamps;
  /** On its way out over the page it opened. */
  leaving?: boolean;
  children?: ReactNode;
};

export function Instrument({ driver, variant = "dial", power = true, zones = true, alarm, lamps = {}, leaving, children }: InstrumentProps) {
  const attach = useCallback((root: HTMLElement | null) => driver.attach(root), [driver]);
  return (
    <div
      ref={attach}
      className={styles.screen}
      data-variant={variant}
      data-power={power ? "on" : "off"}
      data-zones={zones || undefined}
      data-alarm={alarm || undefined}
      data-leaving={leaving || undefined}
      inert={leaving}
    >
      <div aria-hidden="true" className={styles.window}>
        {variant === "dial" && <Scale face={FACES.dial} className={styles.dial} />}
        {variant === "dial" && <Scale face={FACES.tall} className={styles.tall} />}
        <Scale face={FACES.top} className={styles.top} />
        <Scale face={FACES.side} className={styles.side} />
        <p className={cn(styles.plate, "font-heading text-sm font-semibold text-dim")}>Usage monitor</p>
        {variant === "dial" && <Telltales lamps={lamps} className={styles.lamps} />}
      </div>
      <main className={styles.cover}>
        <div className={styles.body}>{children}</div>
        {variant === "dial" && <Telltales lamps={lamps} className={cn(styles.lamps, styles.foot)} />}
      </main>
    </div>
  );
}
