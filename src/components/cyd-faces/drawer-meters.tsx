import type { ReactElement } from "react";
import {
  cydFaceBox,
  cydFaceCell,
  cydFaceGrid,
  cydFaceTextInk,
  panelSize,
  type CydFacePreviewProps,
  type CydRect,
} from "@/lib/cyd-face";
import {
  DM_A0,
  DM_A1,
  DM_CAP_H,
  DM_FINE_R,
  DM_GAP,
  DM_IT_ETA,
  DM_IT_LEAD,
  DM_IT_WIN,
  DM_PARK_DEG,
  DM_SCALE_R,
  DM_WIN_SEG,
  STATE_STALE,
  dmCardLayout,
  dmDeg,
  dmDegI,
  dmFeedIn,
  dmEta,
  dmHasDial,
  dmItemText,
  dmLamp,
  dmMuted,
  dmNameText,
  dmPack,
  dmTagged,
  dmPoint,
  dmSeparateLabel,
  dmWantLines,
  dmWinText,
  dmWinValue,
  type DmCard,
  type DmFeed,
} from "@/lib/cyd-faces/drawer-meters-layout";
import { durFull, fitTft, tftWidth, type TftFont } from "@/lib/roster-layout";
import { digitLayout, digitMetrics, SUFFIX_PLUS } from "@/lib/segments";
import { unlitColor, type ThemeSpec } from "@/lib/theme";

type Datum = "TL" | "MC" | "BC";

/** Two decimals: anti-aliased line ends land between pixels; keep the markup short. */
const q = (v: number): number => Math.round(v * 100) / 100;

/** The panel's primitives as SVG, in draw order (fillRect, drawSmoothArc, drawWideLine, drawString). */
class Painter {
  readonly els: ReactElement[] = [];

  rect(x: number, y: number, w: number, h: number, fill: string) {
    if (w <= 0 || h <= 0) return;
    this.els.push(<rect key={this.els.length} x={x} y={y} width={w} height={h} fill={fill} />);
  }

  /** drawSmoothArc: the ring between ir and r from a0 to a1 (TFT degrees, clockwise from 6 o'clock). */
  arc(cx: number, cy: number, r: number, ir: number, a0: number, a1: number, fill: string) {
    const o0 = dmPoint(cx, cy, r, a0);
    const o1 = dmPoint(cx, cy, r, a1);
    const i1 = dmPoint(cx, cy, ir, a1);
    const i0 = dmPoint(cx, cy, ir, a0);
    const large = a1 - a0 > 180 ? 1 : 0;
    const d =
      `M${q(o0.x)} ${q(o0.y)}A${r} ${r} 0 ${large} 1 ${q(o1.x)} ${q(o1.y)}` +
      `L${q(i1.x)} ${q(i1.y)}A${ir} ${ir} 0 ${large} 0 ${q(i0.x)} ${q(i0.y)}Z`;
    this.els.push(<path key={this.els.length} d={d} fill={fill} />);
  }

  /** drawWideLine: round ends. */
  line(x0: number, y0: number, x1: number, y1: number, w: number, stroke: string) {
    this.els.push(
      <line
        key={this.els.length}
        x1={q(x0)}
        y1={q(y0)}
        x2={q(x1)}
        y2={q(y1)}
        stroke={stroke}
        strokeWidth={w}
        strokeLinecap="round"
      />,
    );
  }

  /** drawString in FONT2 (16 px line) / FONT4 (26 px line), stretched to the TFT width. */
  text(s: string, x: number, y: number, font: TftFont, fill: string, datum: Datum) {
    if (!s) return;
    const lineH = font === 4 ? 26 : 16;
    const ascent = font === 4 ? 20 : 13;
    const top = datum === "TL" ? y : datum === "MC" ? y - lineH / 2 : y - lineH;
    this.els.push(
      <text
        key={this.els.length}
        x={x}
        y={top + ascent}
        fill={fill}
        fontFamily="Arial,sans-serif"
        fontSize={font === 4 ? 19 : 12}
        textAnchor={datum === "TL" ? "start" : "middle"}
        textLength={tftWidth(s, font)}
        lengthAdjust="spacingAndGlyphs"
      >
        {s}
      </text>,
    );
  }
}

const levelInk = (spec: ThemeSpec, lv: number, muted: boolean): string =>
  muted ? spec.dim : lv >= 2 ? spec.crit : lv === 1 ? spec.warn : spec.glow;

/** dmWindow: the lead percent in seven segments, or the window's text, in the level colour. */
function drawWindow(p: Painter, c: DmCard, f: DmFeed, spec: ThemeSpec, unlit: string, offline: boolean) {
  if (c.win.w <= 0) return;
  p.rect(c.win.x, c.win.y, c.win.w, c.win.h, spec.bg);
  let col = f.login && !offline ? spec.warn : spec.dim;
  if (dmHasDial(f) && !f.login && f.state !== STATE_STALE) {
    const w = f.w[f.dial];
    col = levelInk(spec, w.lv, dmMuted(f, offline));
    if (c.winKind === DM_WIN_SEG) {
      const z = digitMetrics(c.segH);
      const L = digitLayout(w.pct, c.segH, 0);
      const plus = L.suffix === SUFFIX_PLUS;
      const cells = L.cells.length;
      const gw = cells * z.cell + (cells - 1) * z.gap + (plus ? z.pctGap + z.pctW : 0);
      const gx = c.win.x + Math.trunc((c.win.w - gw) / 2);
      const gy = c.win.y + 3;
      for (const cell of L.cells)
        z.segments.forEach((s, b) => p.rect(gx + cell.x + s.x, gy + s.y, s.w, s.h, (cell.mask >> b) & 1 ? col : unlit));
      if (plus) for (const s of z.plus) p.rect(gx + L.suffixX + s.x, gy + L.suffixY + s.y, s.w, s.h, col);
      return;
    }
  }
  const t = dmWinText(c, f);
  if (!t.text || t.font === 0) return;
  p.text(t.text, c.win.x + Math.trunc(c.win.w / 2), c.win.y + Math.trunc(c.win.h / 2), t.font, col, "MC");
}

/** dmDrawCard: the can, its name and lamp, the printed card, the window, the needles and the captions. */
function drawCard(p: Painter, c: DmCard, f: DmFeed, spec: ThemeSpec, unlit: string, offline: boolean) {
  const muted = dmMuted(f, offline);
  const txt = cydFaceTextInk(spec, offline);
  const plateCol = muted ? spec.dim : spec.text;
  const mark = spec.bg;
  const hasDial = dmHasDial(f);
  const b = c.cell;

  p.rect(b.x, b.y, b.w, b.h, spec.line);
  p.rect(b.x + 1, b.y + 1, b.w - 2, b.h - 2, spec.panel);
  if (c.big) {
    p.rect(b.x + 2, b.y + 2, 3, 3, spec.line);
    p.rect(b.x + b.w - 5, b.y + 2, 3, 3, spec.line);
    p.rect(b.x + 2, b.y + b.h - 5, 3, 3, spec.line);
    p.rect(b.x + b.w - 5, b.y + b.h - 5, 3, 3, spec.line);
  }
  const name = dmNameText(c, f.name);
  p.text(name.text, c.nameX, name.y, name.font, txt, "TL");
  let lampCol = spec.bg;
  if (muted || !hasDial) lampCol = spec.dim;
  else if (dmLamp(f)) lampCol = dmLamp(f) >= 2 ? spec.crit : spec.warn;
  p.rect(c.lamp.x, c.lamp.y, c.lamp.w, c.lamp.h, spec.line);
  p.rect(c.lamp.x + 1, c.lamp.y + 1, c.lamp.w - 2, c.lamp.h - 2, lampCol);

  p.rect(c.plate.x, c.plate.y, c.plate.w, c.plate.h, plateCol);
  const fine = c.r >= DM_FINE_R;
  const tick = (pct: number, len: number, wd: number) => {
    const r0 = c.r - 1;
    const a = dmPoint(c.cx, c.cy, r0, dmDeg(pct));
    const z = dmPoint(c.cx, c.cy, r0 - len, dmDeg(pct));
    p.line(a.x, a.y, z.x, z.y, wd, mark);
  };
  if (c.r >= 6) {
    p.arc(c.cx, c.cy, c.r, c.r - 2, DM_A0, DM_A1, mark);
    const bw = fine ? 4 : 3;
    const caEnd = f.ca > 0 && f.ca < 100 ? f.ca : 100;
    if (f.wa > 0 && f.wa < caEnd && dmDegI(f.wa) < dmDegI(caEnd))
      p.arc(c.cx, c.cy, c.r, c.r - bw, dmDegI(f.wa), dmDegI(caEnd), muted ? mark : spec.warn);
    if (f.ca > 0 && f.ca < 100 && dmDegI(f.ca) < DM_A1)
      p.arc(c.cx, c.cy, c.r, c.r - bw, dmDegI(f.ca), DM_A1, muted ? mark : spec.crit);
    if (fine) for (let i = 0; i <= 10; i++) tick(i * 10, i % 5 ? 4 : 7, i % 5 ? 1 : 2);
    else for (let i = 0; i <= 4; i++) tick(i * 25, c.r >= 30 ? 5 : 3, 1.5);
    if (c.r >= DM_SCALE_R) {
      const dx = Math.trunc(c.r * 60 / 100);
      p.text("0", c.cx - dx, c.cy - 4, 2, mark, "MC");
      p.text("100", c.cx + dx, c.cy - 4, 2, mark, "MC");
    }
    if (c.label && hasDial && !f.login && f.state !== STATE_STALE && dmSeparateLabel(c)) {
      const x = c.side ? c.win.x + Math.trunc(c.win.w / 2) : Math.trunc((c.plate.x + c.win.x) / 2);
      const y = c.side ? c.win.y - 8 : c.win.y + Math.trunc(c.win.h / 2);
      p.text(f.w[f.dial].k, x, y, 2, mark, "MC");
    }
  }

  drawWindow(p, c, f, spec, unlit, offline);

  if (c.r >= 6) {
    const needle = (deg: number, reach: number, wd: number, col: string, ring: boolean) => {
      const end = dmPoint(c.cx, c.cy, reach, deg);
      if (ring) p.line(c.cx, c.cy, end.x, end.y, wd + 2, mark);
      p.line(c.cx, c.cy, end.x, end.y, wd, col);
    };
    const thick = fine ? 3 : 2;
    const thin = 1.5;
    const reach = c.r - 3;
    const park = Math.trunc((c.r * 80) / 100);
    let second = -1;
    if (hasDial) for (let k = 0; k < f.nW && k < 3 && second < 0; k++) if (k !== f.dial) second = k;
    if (second >= 0) {
      const w = f.w[second];
      const thinReach = Math.max(4, c.r - 8);
      if (w.idle) needle(DM_PARK_DEG, park, thin, muted ? mark : spec.line, false);
      else if (muted || w.lv === 0) needle(dmDeg(w.pct), thinReach, thin, muted ? mark : spec.line, false);
      else needle(dmDeg(w.pct), thinReach, thin, levelInk(spec, w.lv, false), true);
    }
    if (!hasDial) needle(DM_PARK_DEG, park, thick, muted ? mark : spec.line, false);
    else {
      const w = f.w[f.dial];
      if (muted || w.lv === 0) needle(dmDeg(w.pct), reach, thick, mark, false);
      else needle(dmDeg(w.pct), reach, thick, levelInk(spec, w.lv, false), true);
    }
    const hub = fine ? 3 : 2;
    p.rect(c.cx - hub, c.cy - hub, 2 * hub + 1, 2 * hub + 1, mark);
  }

  if (c.lines === 0) return;
  const { caps } = dmPack(f, c.capW, c.lines, !c.label && !dmTagged(c, f));
  for (const it of caps) {
    const x = c.capX + it.x;
    const y = c.capY + it.line * DM_CAP_H;
    if (it.kind === DM_IT_WIN) {
      const w = f.w[it.win];
      p.text(w.k, x, y, 2, muted ? spec.dim : spec.accent, "TL");
      p.text(dmWinValue(w), x + tftWidth(w.k, 2) + 4, y, 2, w.idle ? spec.dim : levelInk(spec, w.lv, muted), "TL");
      continue;
    }
    let col = spec.dim;
    if (it.kind === DM_IT_LEAD) col = muted ? spec.dim : spec.accent;
    else if (it.kind === DM_IT_ETA) col = offline ? spec.dim : f.ol >= 2 ? spec.crit : spec.warn;
    p.text(dmItemText(f, it, c.capW), x, y, 2, col, "TL");
  }
}

/** dmDrawRunway: the first projected limit appears only in an otherwise empty cell. */
function drawRunway(p: Painter, b: CydRect, spec: ThemeSpec, feeds: DmFeed[], offline: boolean) {
  const live = feeds.filter((f) => !dmMuted(f, offline) && !f.login && dmHasDial(f));
  const next = live.find((f) => f.runway?.k && f.runway.m >= 0);
  const rw = next?.runway;
  let title = rw ? `RUNWAY ${rw.k}` : "RUNWAY";
  if (rw && tftWidth(title, 2) > b.w - 6) title = `ETA ${rw.k}`;
  const value = !rw ? (offline || live.length === 0 ? "---" : "NONE DUE") : rw.m === 0 ? "OUT" : `~${durFull(rw.m)}`;
  const detail = next ? fitTft(next.name, b.w - 6, 2, 24) : offline ? "OFFLINE" : `${live.length} LIVE`;
  const col = !rw ? spec.dim : rw.m === 0 ? spec.crit : spec.warn;
  const cx = b.x + Math.trunc(b.w / 2);
  const cy = b.y + Math.trunc(b.h / 2);
  const font = b.h >= 70 && tftWidth(value, 4) <= b.w - 8 ? 4 : 2;
  const half = b.h >= 70 ? 14 : 11;
  p.rect(b.x, b.y, b.w, b.h, spec.line);
  p.rect(b.x + 1, b.y + 1, b.w - 2, b.h - 2, spec.panel);
  p.rect(b.x + 3, cy - half, b.w - 6, 2 * half, spec.bg);
  p.text(title, cx, b.y + 10, 2, offline ? spec.dim : spec.accent, "MC");
  p.text(value, cx, cy, font, col, "MC");
  p.text(detail, cx, b.y + b.h - 10, 2, cydFaceTextInk(spec, offline), "MC");
}

/**
 * Drawer Meters on the CYD preview: a rack of VU-meter cans, one per feed, drawn in panel pixels from the same
 * geometry as the firmware (firmware/include/cyd_face_drawer_meters.h, src/lib/cyd-faces/drawer-meters-layout.ts).
 */
export function DrawerMetersCydFace({ feeds, spec, landscape, offline }: CydFacePreviewProps) {
  const n = Math.min(8, feeds.length);
  if (n <= 0) return null;
  const box = cydFaceBox(landscape);
  const size = panelSize(landscape);
  const g = cydFaceGrid(box, n, DM_GAP);
  const unlit = unlitColor(spec);
  const p = new Painter();
  const roster = feeds.slice(0, n).map(dmFeedIn);
  const keep = roster.some((f) => dmEta(f) !== "");
  for (let i = 0; i < n; i++) {
    const f = roster[i];
    const cell = cydFaceCell(box, g, i);
    drawCard(p, dmCardLayout(cell, dmWantLines(f, cell), keep), f, spec, unlit, offline);
  }
  if (n < g.cols * g.rows) drawRunway(p, cydFaceCell(box, g, n), spec, roster, offline);
  return (
    <svg width={size.w} height={size.h} style={{ position: "absolute", inset: 0 }} aria-hidden="true">
      {p.els}
    </svg>
  );
}
