/**
 * Flood on the CYD: every plan is a tank, and the level in it is what has been used. Function for function with
 * firmware/include/cyd_face_flood.h, which explains the grammar; both draw firmware/tests/golden/face_flood.txt.
 */
import { cydFaceCell, cydFaceGrid, type CydRect } from "@/lib/cyd-face";
import {
  clampPct, CydScene, glyphAdv, idiv, INK, isBal, kitEta, kitEtaInk, kitFigure, kitFit, kitGlyph, kitInkW, kitLead, kitLevelInk, kitMuted,
  kitNext, kitPct, kitStateWord, kitText, kitWidth, L, M, S, XN, type KitFeed,
} from "@/lib/cyd-faces/kit";
import { etaFit } from "@/lib/roster-layout";

const GAP = 3;
const PITCH = 14;

export type FloodCydCell = { cell: CydRect; tank: CydRect; big: boolean; numH: number; numY: number; rows: number };

export function floodCell(box: CydRect, n: number, i: number): FloodCydCell {
  const c = cydFaceCell(box, cydFaceGrid(box, n, GAP), i);
  const big = c.w >= 150 && c.h >= 120;
  const head = big ? 25 : 17;
  const rows = Math.min(3, idiv(c.h - head - 32, PITCH));
  const tank = { x: c.x + 3, y: c.y + head, w: c.w - 6, h: c.h - head - 3 - (rows ? rows * PITCH + 1 : 0) };
  const numH = tank.h < 56 ? L.cap : Math.min(96, idiv(tank.h * 6, 10));
  return { cell: c, tank, big, numH, numY: tank.y + idiv(tank.h - numH, 2), rows };
}

/** The first row the liquid covers. */
export function floodSurface(tank: CydRect, pct: number): number {
  const p = clampPct(pct);
  return tank.y + tank.h - (p ? Math.max(2, idiv(tank.h * p, 100)) : 0);
}

type Filler = Pick<CydScene, "fill">;

/** CydGrown: every rectangle grown by `g` on all sides, inside `clip`. */
const grown = (d: CydScene, g: number, clip: CydRect): Filler => ({
  fill(x, y, w, h, ink) {
    const x0 = Math.max(x - g, clip.x);
    const x1 = Math.min(x + w + g, clip.x + clip.w);
    const y0 = Math.max(y - g, clip.y);
    const y1 = Math.min(y + h + g, clip.y + clip.h);
    if (x1 > x0 && y1 > y0) d.fill(x0, y0, x1 - x0, y1 - y0, ink);
  },
});

function number(d: Filler, c: FloodCydCell, pct: number, lv: number, ink: number): void {
  const digits = String(kitPct(pct));
  const gap = 3;
  const room = c.tank.w - 12 - 14 - digits.length * gap;
  let x = c.tank.x + 5;
  if (c.numH === L.cap) {
    for (const ch of digits) {
      kitGlyph(d, L, ch, x, c.numY, c.tank, ink);
      x += glyphAdv(L, ch);
    }
    x += 1;
  } else {
    const nat = [...digits].reduce((sum, ch) => sum + kitInkW(XN, ch), 0);
    const all = Math.min(room, idiv(nat * c.numH, XN.cap));
    for (const ch of digits) {
      const w = idiv(kitInkW(XN, ch) * all, nat);
      kitFigure(d, XN, ch, x, c.numY, w, c.numH, ink);
      x += w + gap;
    }
  }
  kitGlyph(d, S, "%", x, c.numY, c.tank, ink);
  for (let i = 0, y = c.numY + c.numH - 11; lv && i < 11; i += 1, y += 1) {
    const half = lv >= 2 ? (i <= 5 ? i : 10 - i) : idiv(i, 2);
    d.fill(x + 5 - half, y, 2 * half + 1, 1, ink);
  }
}

function drawFeed(d: CydScene, c: FloodCydCell, f: KitFeed): void {
  const w = kitLead(f);
  const muted = kitMuted(f, d.linkUp);
  const text = d.linkUp ? INK.text : INK.dim;
  const code = muted ? INK.dim : INK.accent;
  const { cell: b, tank: t } = c;
  d.fill(b.x, b.y, b.w, b.h, INK.panel);
  const name = c.big && kitWidth(M, f.name) <= b.w - 8 ? M : S;
  kitText(d, name, kitFit(name, f.name, b.w - 8), b.x + 4, t.y - 3 - name.cap, text);

  d.fill(t.x, t.y, t.w, t.h, INK.bg);
  if (w) {
    const surface = floodSurface(t, w.pct);
    const foot = t.y + t.h;
    if (surface < foot) d.fill(t.x, surface, t.w, foot - surface, kitLevelInk(w.lv, muted));
    [f.wa, f.ca].forEach((at, k) => {
      const y = foot - 1 - idiv((t.h - 2) * clampPct(at), 100);
      d.fill(t.x + t.w - 7, y, 7, 2, y >= surface ? INK.bg : muted ? INK.dim : k ? INK.crit : INK.warn);
    });
    const lv = muted ? 0 : w.lv;
    if (surface < c.numY + c.numH + 2) number(grown(d, 2, t), c, w.pct, lv, INK.bg);
    number(d, c, w.pct, lv, muted ? INK.dim : text);
  } else {
    kitText(d, M, f.w.length ? "IDLE" : "--", t.x + 5, t.y + idiv(t.h - M.cap, 2), INK.dim);
  }

  const x = b.x + 4;
  const right = b.x + b.w - 4;
  let row = 0;
  const rowY = () => t.y + t.h + 3 + row * PITCH;
  const line = (a: string, q: string, qi: number) => {
    if (row >= c.rows || (!a && !q)) return;
    const aw = a ? kitWidth(S, a) + 5 : 0;
    kitText(d, S, a, x, rowY(), code);
    kitText(d, S, kitFit(S, q, right - x - aw), x + aw, rowY(), qi);
    row += 1;
  };
  const next = () => {
    const v = kitNext(f, w);
    if (!w || !v) return;
    const whole = v[0] === "$" ? `${v} ${isBal(w) ? "LEFT" : "SPENT"}` : `RESETS ${v}`;
    line(w.k, kitWidth(S, whole) <= right - x - kitWidth(S, w.k) - 5 ? whole : v, INK.dim);
  };
  const state = f.w.length ? kitStateWord(f.state) : "WAITING";
  const eta = w ? kitEta(f) : "";
  if (state) line("", state, INK.dim);
  else if (eta) line("", etaFit(eta, right - x, (q) => kitWidth(S, q)), kitEtaInk(f, d.linkUp));
  else if (w) next();

  const others = w ? f.w.length - 1 : 0;
  const left = c.rows - row;
  let px = x;
  for (const o of w ? f.w : []) {
    if (o === w || row >= c.rows) continue;
    const v = o.idle ? "IDLE" : `${kitPct(o.pct)}%`;
    const num = o.idle || muted ? INK.dim : o.lv ? kitLevelInk(o.lv, false) : text;
    const kw = kitWidth(S, o.k) + 4;
    const vw = kitWidth(S, v);
    const y = rowY();
    if (others > left) {
      if (px + kw + vw > right) continue;
      kitText(d, S, o.k, px, y, code);
      kitText(d, S, v, px + kw, y, num);
      px += kw + vw + 8;
      continue;
    }
    kitText(d, S, o.k, x, y, code);
    kitText(d, S, v, right - vw, y, num);
    const bx = x + 22;
    const bw = right - 34 - bx;
    if (bw >= 8) {
      d.fill(bx, y + 3, bw, 5, INK.unlit);
      const fill = o.idle ? 0 : clampPct(o.pct);
      if (fill) d.fill(bx, y + 3, Math.max(1, idiv(bw * fill, 100)), 5, kitLevelInk(o.lv, muted));
    }
    row += 1;
  }
  if (eta && px === x) next();
}

/** cydFaceFlood. */
export function drawFlood(d: CydScene, box: CydRect, feeds: readonly KitFeed[]): void {
  const n = Math.min(8, feeds.length);
  for (let i = 0; i < n; i += 1) drawFeed(d, floodCell(box, n, i), feeds[i]);
}
