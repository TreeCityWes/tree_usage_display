/**
 * The shared glyphs (spec §1) as SVG, drawn from `segments.ts` so the phone
 * and the CYD light the same segments for the same reading. Coordinates are
 * CSS px in the parent SVG's user space. Nothing uses crispEdges: at the phone's 2.75
 * DPR it snaps each rect on its own, so equal 1 px gaps come out as 2 or 3
 * device pixels, while antialiased edges keep them even.
 */

import {
  BAR_CELLS,
  barCell,
  barCellX,
  barTickX,
  barTrim,
  DIAL_SEGMENTS,
  dialSegment,
  digitLayout,
  digitMetrics,
  litCount,
  polar,
  SUFFIX_PCT,
  SUFFIX_PLUS,
  TICK_BAR_OVERHANG,
  TICK_DIAL_IN,
  TICK_DIAL_OUT,
  TICK_WIDTH,
  tickDeg,
} from "@/lib/segments";

/** Colours a glyph needs, already resolved for the feed's state. */
export type GlyphInk = {
  /** Lit marks and digits. */
  level: string;
  /** The needle (last lit mark). */
  needle: string;
  /** Unlit marks. */
  unlit: string;
  /** The % / + suffix. */
  suffix: string;
  /** Threshold ticks. */
  warnTick: string;
  critTick: string;
  /** Ghost segments behind the digits, or null for none. */
  ghost: string | null;
};

/** An annular sector between TFT angles a0 and a1 (a1 > a0, under 180°), around (cx, cy). */
export function sectorPath(cx: number, cy: number, ir: number, r: number, a0: number, a1: number): string {
  const o0 = polar(cx, cy, r, a0);
  const o1 = polar(cx, cy, r, a1);
  const i1 = polar(cx, cy, ir, a1);
  const i0 = polar(cx, cy, ir, a0);
  const f = (n: number) => n.toFixed(2);
  return `M${f(o0.x)} ${f(o0.y)}A${f(r)} ${f(r)} 0 0 1 ${f(o1.x)} ${f(o1.y)}L${f(i1.x)} ${f(i1.y)}A${f(ir)} ${f(ir)} 0 0 0 ${f(i0.x)} ${f(i0.y)}Z`;
}

/**
 * The 30 sector paths for a ring, around the origin. A ring's paths only
 * depend on its radii, so they are built once and reused by every render and
 * every tween frame (the dial is placed with a transform).
 */
const ringCache = new Map<string, string[]>();
export function ringPaths(r: number, ir: number): string[] {
  const key = `${r.toFixed(2)}|${ir.toFixed(2)}`;
  let paths = ringCache.get(key);
  if (!paths) {
    paths = Array.from({ length: DIAL_SEGMENTS }, (_, i) => {
      const { start, end } = dialSegment(i);
      return sectorPath(0, 0, ir, r, start, end);
    });
    // A handful of sizes are live at once; a resize can mint new ones, so keep the cache small.
    if (ringCache.size >= 32) ringCache.clear();
    ringCache.set(key, paths);
  }
  return paths;
}

export function Dial({
  cx,
  cy,
  r,
  ir,
  pct,
  wa,
  ca,
  ink,
  waiting,
}: {
  cx: number;
  cy: number;
  r: number;
  ir: number;
  /** The shown value (a tween sample or the reading). */
  pct: number;
  wa: number;
  ca: number;
  ink: GlyphInk;
  waiting: boolean;
}) {
  const lit = waiting ? 0 : litCount(pct);
  const paths = ringPaths(r, ir);
  const tick = (p: number, color: string, key: string) => {
    const deg = tickDeg(p);
    const a = polar(0, 0, r + TICK_DIAL_IN, deg);
    const b = polar(0, 0, r + TICK_DIAL_OUT, deg);
    return <line key={key} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={color} strokeWidth={TICK_WIDTH} />;
  };
  return (
    <g transform={`translate(${cx} ${cy})`}>
      {paths.map((d, i) => (
        <path key={i} d={d} fill={i >= lit ? ink.unlit : i === lit - 1 ? ink.needle : ink.level} />
      ))}
      {tick(wa, ink.warnTick, "wa")}
      {tick(ca, ink.critTick, "ca")}
    </g>
  );
}

export function Bar({
  x,
  y,
  w,
  h,
  pct,
  wa,
  ca,
  ink,
  waiting,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  pct: number;
  wa: number;
  ca: number;
  ink: GlyphInk;
  waiting: boolean;
}) {
  const cell = barCell(w);
  const trim = barTrim(w);
  const lit = waiting ? 0 : litCount(pct, BAR_CELLS);
  const tick = (p: number, color: string, key: string) => (
    <rect
      key={key}
      x={x + barTickX(p, trim)}
      y={y - TICK_BAR_OVERHANG}
      width={TICK_WIDTH}
      height={h + 2 * TICK_BAR_OVERHANG}
      fill={color}
    />
  );
  return (
    <g>
      {Array.from({ length: BAR_CELLS }, (_, i) => (
        <rect
          key={i}
          x={x + barCellX(i, cell)}
          y={y}
          width={cell}
          height={h}
          fill={i >= lit ? ink.unlit : i === lit - 1 ? ink.needle : ink.level}
        />
      ))}
      {tick(wa, ink.warnTick, "wa")}
      {tick(ca, ink.critTick, "ca")}
    </g>
  );
}

/**
 * A seven-segment reading centred on (cx, cy): right-aligned in at least two
 * cells, `--` for no reading, `999+` above 999. `minCells` holds a tween at
 * the larger size of its two ends.
 */
export function Digits({
  cx,
  cy,
  h,
  value,
  minCells,
  ink,
}: {
  cx: number;
  cy: number;
  h: number;
  value: number | null;
  minCells?: number;
  ink: GlyphInk;
}) {
  const m = digitMetrics(h);
  const layout = digitLayout(value, h, minCells);
  const x0 = Math.round(cx - layout.w / 2);
  const y0 = Math.round(cy - h / 2);
  const s = m.pctSlash;
  return (
    <g>
      {layout.cells.map((c, ci) =>
        m.segments.map((seg, si) => {
          const on = (c.mask >> si) & 1;
          if (!on && !ink.ghost) return null;
          return (
            <rect
              key={`${ci}-${si}`}
              x={x0 + c.x + seg.x}
              y={y0 + seg.y}
              width={seg.w}
              height={seg.h}
              fill={on ? ink.level : (ink.ghost ?? undefined)}
            />
          );
        }),
      )}
      {layout.suffix === SUFFIX_PCT && (
        <g>
          {m.pctDots.map((d, i) => (
            <rect key={i} x={x0 + layout.suffixX + d.x} y={y0 + layout.suffixY + d.y} width={d.w} height={d.h} fill={ink.suffix} />
          ))}
          <line
            x1={x0 + layout.suffixX + s.x0 + 0.5}
            y1={y0 + layout.suffixY + s.y0 + 0.5}
            x2={x0 + layout.suffixX + s.x1 + 0.5}
            y2={y0 + layout.suffixY + s.y1 + 0.5}
            stroke={ink.suffix}
            strokeWidth={s.w}
          />
        </g>
      )}
      {layout.suffix === SUFFIX_PLUS &&
        m.plus.map((p, i) => (
          <rect key={i} x={x0 + layout.suffixX + p.x} y={y0 + layout.suffixY + p.y} width={p.w} height={p.h} fill={ink.suffix} />
        ))}
    </g>
  );
}
