import { cydFaceBox, cydFaceCell, cydFaceGrid, panelSize, type CydFacePreviewProps } from "@/lib/cyd-face";
import {
  FLOOD_GAP,
  FLOOD_WAITING,
  floodCydPlan,
  floodFromDevice,
  type FloodCydPlan,
  type FloodFeed,
} from "@/lib/cyd-faces/flood-layout";
import { FONT_H, tftWidth, type TftFont } from "@/lib/roster-layout";
import { unlitColor, type ThemeSpec } from "@/lib/theme";

/** Glyph size and baseline that sit Arial inside TFT_eSPI's FONT2 (16 px) and FONT4 (26 px) cells. */
const FONT_PX: Record<TftFont, number> = { 2: 12, 4: 19 };
const BASELINE: Record<TftFont, number> = { 2: 13, 4: 20 };

function levelInk(spec: ThemeSpec, lv: number, muted: boolean): string {
  if (muted) return spec.dim;
  return lv >= 2 ? spec.crit : lv === 1 ? spec.warn : spec.glow;
}

/**
 * drawString with a background: the panel paints a plate of textWidth x the font's cell at (x, y), then the
 * glyphs. The text is stretched to the TFT width, so plates, the underline and right-aligned text land where
 * the panel puts them.
 */
function Plate({ x, y, font, color, bg, text }: { x: number; y: number; font: TftFont; color: string; bg: string; text: string }) {
  if (!text) return null;
  const w = tftWidth(text, font);
  return (
    <>
      <rect x={x} y={y} width={w} height={FONT_H[font]} fill={bg} />
      <text x={x} y={y + BASELINE[font]} fill={color} fontSize={FONT_PX[font]} textLength={w} lengthAdjust="spacingAndGlyphs">
        {text}
      </text>
    </>
  );
}

function FloodCell({ plan, feed, spec, offline }: { plan: FloodCydPlan; feed: FloodFeed; spec: ThemeSpec; offline: boolean }) {
  const nW = feed.nW < 0 ? 0 : feed.nW > 3 ? 3 : feed.nW;
  const waiting = feed.state === FLOOD_WAITING || nW === 0;
  const muted = offline || feed.state === 2 || feed.state === 3;
  let dial = feed.dial;
  if (waiting || dial < 0 || dial >= nW) dial = -1;
  const text = offline ? spec.dim : spec.text;
  const level = dial >= 0 ? levelInk(spec, feed.w[dial]?.lv ?? 0, muted) : spec.dim;
  const unlit = unlitColor(spec);
  const quiet = waiting || dial < 0 || muted;
  let shown = 0;
  const bars = [];
  const labels = [];
  for (let i = 0; i < nW && shown < plan.nCap; i += 1) {
    if (i === dial) continue;
    const cap = plan.cap[shown];
    const w = feed.w[i];
    shown += 1;
    if (!cap || cap.w <= 0 || cap.h <= 0) continue;
    const col = w?.idle ? spec.dim : levelInk(spec, w?.lv ?? 0, muted);
    const codeCol = muted || offline ? spec.dim : spec.accent;
    const pctCol = w?.idle || muted ? spec.dim : levelInk(spec, w?.lv ?? 0, false);
    bars.push(
      <g key={`bar-${i}`}>
        <rect x={cap.x} y={cap.y} width={cap.w} height={cap.h} fill={spec.line} />
        {cap.w > 2 && cap.h > 2 && <rect x={cap.x + 1} y={cap.y + 1} width={cap.w - 2} height={cap.h - 2} fill={unlit} />}
        {cap.fw > 0 && cap.w > 2 && cap.h > 2 && <rect x={cap.x + 1} y={cap.y + 1} width={cap.fw} height={cap.h - 2} fill={col} />}
      </g>,
    );
    if (cap.codeX >= 0) {
      labels.push(
        <g key={`lab-${i}`}>
          <Plate x={cap.codeX} y={cap.codeY} font={2} color={codeCol} bg={spec.panel} text={cap.code} />
          <Plate x={cap.pctX} y={cap.pctY} font={2} color={pctCol} bg={spec.panel} text={cap.pct} />
        </g>,
      );
    }
  }
  return (
    <g>
      <rect x={plan.cell.x} y={plan.cell.y} width={plan.cell.w} height={plan.cell.h} fill={spec.line} />
      {plan.vessel.w > 0 && plan.vessel.h > 0 && (
        <rect x={plan.vessel.x} y={plan.vessel.y} width={plan.vessel.w} height={plan.vessel.h} fill={spec.panel} />
      )}
      {plan.liquid.h > 0 && <rect x={plan.liquid.x} y={plan.liquid.y} width={plan.liquid.w} height={plan.liquid.h} fill={level} />}
      {plan.waY >= 0 && <rect x={plan.vessel.x} y={plan.waY} width={plan.vessel.w} height={1} fill={muted ? spec.dim : spec.warn} />}
      {plan.caY >= 0 && <rect x={plan.vessel.x} y={plan.caY} width={plan.vessel.w} height={1} fill={muted ? spec.dim : spec.crit} />}
      {bars}
      <Plate x={plan.nameX} y={plan.nameY} font={plan.nameFont} color={text} bg={spec.panel} text={plan.name} />
      {plan.tagX >= 0 && <Plate x={plan.tagX} y={plan.tagY} font={plan.tagFont} color={spec.dim} bg={spec.panel} text={plan.tag} />}
      <Plate x={plan.heroX} y={plan.heroY} font={plan.heroFont} color={quiet ? spec.dim : text} bg={spec.panel} text={plan.hero} />
      {plan.noteX >= 0 && <Plate x={plan.noteX} y={plan.noteY} font={plan.noteFont} color={spec.dim} bg={spec.panel} text={plan.note} />}
      {labels}
      {plan.underW > 0 && <rect x={plan.underX} y={plan.underY} width={plan.underW} height={2} fill={level} />}
    </g>
  );
}

/** Flood roster on the LCD preview: the firmware's draw list (floodCydPaint) as SVG, in panel pixels. */
export function FloodCydFace({ feeds, spec, landscape, offline }: CydFacePreviewProps) {
  const n = Math.min(8, feeds.length);
  if (n <= 0) return null;
  const { w, h } = panelSize(landscape);
  const box = cydFaceBox(landscape);
  const grid = cydFaceGrid(box, n, FLOOD_GAP);
  return (
    <svg
      aria-hidden
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      fontFamily="Arial, sans-serif"
    >
      {feeds.slice(0, n).map((feed, i) => {
        const view = floodFromDevice(feed);
        const plan = floodCydPlan(cydFaceCell(box, grid, i), view);
        return <FloodCell key={`${feed.id}-${i}`} plan={plan} feed={view} spec={spec} offline={offline} />;
      })}
    </svg>
  );
}
