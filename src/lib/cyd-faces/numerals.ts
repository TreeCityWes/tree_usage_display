/**
 * Numerals on the CYD, a mirror of firmware/include/cyd_face_numerals.h (which documents the grammar). Both print
 * firmware/tests/golden/face_numerals.txt; change both together.
 */
import type { CydRect } from "@/lib/cyd-face";
import {
  clampPct, CydScene, idiv, INK, isBal, kitEta, kitEtaInk, kitFigure, kitFit, kitInkW, kitLead, kitLevelInk, kitLevelMark, kitMuted, kitNext, kitOut, kitPct,
  kitStateWord, kitText, kitWidth, L, M, S, XN, XW, type KitFeed, type KitWin,
} from "@/lib/cyd-faces/kit";
import { etaKey } from "@/lib/roster-layout";

export type NumeralsCydPlan = {
  land: boolean;
  cols: number;
  rows: number;
  strip: CydRect;
  cellW: number;
  cellH: number;
  block: CydRect;
  nameX: number;
  nameY: number;
  nameW: number;
  wordX: number;
  wordY: number;
  wordW: number;
  nextX: number;
  nextY: number;
};

export function numeralsPlan(box: CydRect, items: number): NumeralsCydPlan {
  const land = box.w > box.h;
  // Portrait has no room for four names abreast: four plans take two short rows, seven and eight three of them.
  const rows = !land && items > 6 ? 3 : items > (land ? 4 : 3) ? 2 : items > 0 ? 1 : 0;
  const cols = rows === 3 ? 3 : rows === 2 ? idiv(items + 1, 2) : Math.max(1, items);
  const cellH = rows === 3 || (land && rows === 2) ? 28 : items === 4 && !land ? 30 : land ? 40 : 42;
  const stripH = rows * cellH;
  const h = box.h - stripH - 4;
  const common = { land, cols, rows, cellH, cellW: idiv(box.w, cols), strip: { x: box.x, y: box.y + box.h - stripH, w: box.w, h: stripH } };
  if (land) {
    const x = box.x + 210;
    const w = box.w - 210;
    return {
      ...common, block: { x: box.x, y: box.y, w: 202, h }, nameX: x, wordX: x, nextX: x, nameW: w, wordW: w,
      nameY: box.y + 2, nextY: box.y + h - 27, wordY: box.y + 26,
    };
  }
  return {
    ...common, nameX: box.x + 2, wordX: box.x + 2, nameW: box.w - 4, nameY: box.y,
    block: { x: box.x, y: box.y + 22, w: box.w, h: h - 22 - 33 },
    wordY: box.y + h - 28, wordW: box.w - 4, nextX: box.x + box.w - 2, nextY: box.y + h - 28,
  };
}

/** cydNumeralsUrgency: the phone's byUrgency as one integer. */
export function numeralsUrgency(f: KitFeed): number {
  const w = kitLead(f);
  if (!f.w.length) return 0;
  const p = w ? Math.min(998, kitPct(w.pct)) : 0;
  if (f.state === 3) return 1000 + p;
  if (f.state === 2) return 2000 + p;
  if (!w) return 3000;
  if (w.pct >= 100) return 70000 + p;
  if (f.ol >= 2 && kitEta(f)) return 50000 + 10 * (1440 - (f.em < 0 || f.em > 1440 ? 1440 : f.em)) + idiv(p, 100);
  return 10000 * (w.lv + 1) + (kitEta(f) ? 2000 : 0) + p;
}
export function numeralsStage(feeds: readonly KitFeed[]): number {
  let best = 0;
  feeds.forEach((f, i) => {
    if (numeralsUrgency(f) > numeralsUrgency(feeds[best])) best = i;
  });
  return best;
}

const LIMIT: Readonly<Record<string, string>> = {
  H: "HOUR LIMIT", "5H": "5 HOUR LIMIT", D: "DAY LIMIT", W: "WEEK LIMIT", M: "MONTH LIMIT", BAL: "BALANCE",
};
const limit = (k: string): string => LIMIT[k] ?? k;

function figure(d: CydScene, b: CydRect, s: string, sign: boolean, ink: number): void {
  const n = s.length;
  const h = b.h - 16;
  const gap = n > 2 ? 5 : 7;
  if (n < 1 || h < 8) return;
  const signW = sign ? 30 : 0;
  const extra = sign ? signW + 5 : 0;
  const room = b.w - 16 - extra - (n - 1) * gap;
  let nat = 0;
  let wide = 0;
  for (const ch of s) {
    nat += kitInkW(XN, ch);
    wide += kitInkW(XW, ch);
  }
  if (!nat) return;
  const useWide = sign && room * XW.cap >= idiv(wide * h * 9, 10);
  const f = useWide ? XW : XN;
  const sum = useWide ? wide : nat;
  const total = Math.min(room, idiv(idiv(sum * h, f.cap) * 115, 100));
  let x = b.x + idiv(b.w - total - (n - 1) * gap - extra, 2);
  const y = b.y + 8;
  for (const ch of s) {
    const w = idiv(kitInkW(f, ch) * total, sum);
    kitFigure(d, f, ch, x, y, w, h, ink);
    x += w + gap;
  }
  if (sign) kitFigure(d, XN, "%", x - gap + 5, y, signW, 34, ink);
}

function drawItem(d: CydScene, p: NumeralsCydPlan, i: number, name: string, w: KitWin | null, waiting: boolean, muted: boolean, onStage: boolean): void {
  const c = { x: p.strip.x + (i % p.cols) * p.cellW, y: p.strip.y + idiv(i, p.cols) * p.cellH, w: p.cellW, h: p.cellH };
  const x = c.x + 2;
  const iw = c.w - 4;
  const live = w !== null && !w.idle;
  const text = d.linkUp ? INK.text : INK.dim;
  const lv = live ? w.lv : 0;
  const num = !live || muted ? INK.dim : lv ? kitLevelInk(lv, false) : text;
  const level = live ? kitLevelInk(lv, muted) : INK.dim;
  if (onStage) d.fill(c.x, c.y, c.w - 1, c.h - 1, INK.panel);
  d.fill(c.x, c.y, c.w - 1, 2, onStage ? text : INK.line);
  kitText(d, S, kitFit(S, name, iw + 1), x, c.y + 4, text);
  const v = live ? String(kitPct(w.pct)) : waiting ? "--" : "IDLE";
  const fill = live ? clampPct(w.pct) : 0;
  const mark = muted ? 0 : lv;
  if (c.h >= 40) {
    const f = live ? M : S;
    const y = c.y + 17;
    const vw = kitWidth(f, v);
    const sw = kitWidth(S, "%");
    kitText(d, f, v, x, live ? y : y + 3, num);
    if (live && vw + 2 + sw <= iw) kitText(d, S, "%", x + vw + 2, y + 6, num);
    if (vw + 2 + sw + 11 <= iw) kitLevelMark(d, mark, x + vw + sw + 4, y + 7, 9, num);
    d.fill(x, c.y + 36, iw - 1, 3, INK.unlit);
    if (fill) d.fill(x, c.y + 36, Math.max(1, idiv((iw - 1) * fill, 100)), 3, level);
    return;
  }
  const shown = live ? `${v}%` : v;
  const vw = kitWidth(S, shown);
  const right = x + iw - 1;
  const y = c.y + 16;
  kitText(d, S, shown, right - vw, y, num);
  kitLevelMark(d, mark, right - vw - 11, y + 1, 9, num);
  const bw = right - vw - 14 - x;
  if (bw < 8) return;
  d.fill(x, y + 3, bw, 5, INK.unlit);
  if (fill) d.fill(x, y + 3, Math.max(1, idiv(bw * fill, 100)), 5, level);
}

/** What the stage says about its plan besides the number. */
export function numeralsSay(f: KitFeed, linkUp: boolean): string {
  const w = kitLead(f);
  if (!linkUp && w) return "LAST READING";
  if (f.state) return kitStateWord(f.state);
  if (!w) return "NOT STARTED";
  if (w.pct >= 100) return "USED UP";
  if (w.pct >= f.ca) return "NEARLY OUT";
  // Coloured by the forecast: it runs out before its reset, or only just lasts.
  if (w.lv && kitOut(f)) return "RUNNING OUT";
  return w.pct >= f.wa ? "GETTING CLOSE" : w.lv ? "TIGHT" : "";
}

function drawStage(d: CydScene, p: NumeralsCydPlan, f: KitFeed): void {
  const w = kitLead(f);
  const muted = kitMuted(f, d.linkUp);
  const text = d.linkUp ? INK.text : INK.dim;
  const level = w ? kitLevelInk(w.lv, muted) : INK.dim;
  const b = p.block;
  if (w) {
    const lv = muted ? 0 : w.lv;
    let fig: number = muted ? INK.dim : text;
    if (lv >= 2) {
      d.fill(b.x, b.y, b.w, b.h, level);
      fig = INK.bg;
    } else if (lv === 1) {
      d.fill(b.x, b.y, b.w, 4, level);
      d.fill(b.x, b.y + b.h - 4, b.w, 4, level);
      d.fill(b.x, b.y + 4, 4, b.h - 8, level);
      d.fill(b.x + b.w - 4, b.y + 4, 4, b.h - 8, level);
      fig = level;
    }
    figure(d, b, String(kitPct(w.pct)), true, fig);
  } else {
    const h = idiv(b.h, 2);
    figure(d, { x: b.x, y: b.y + idiv(b.h - h, 2), w: b.w, h }, f.w.length ? "IDLE" : "--", false, INK.dim);
  }

  const nf = kitWidth(M, f.name) <= p.nameW ? M : S;
  kitText(d, nf, kitFit(nf, f.name, p.nameW), p.nameX, p.nameY + (17 - nf.cap), text);

  const say = numeralsSay(f, d.linkUp);
  const sayInk = w && !muted && w.lv ? level : INK.dim;
  // The run-out before the reset: a plan that stops first is not helped by one that comes later.
  const left = w && w.pct < 100 ? kitOut(f) : "";
  const next = left || kitNext(f, w);
  const out = etaKey(f.eta) ? `${etaKey(f.eta)} OUT` : "OUT";
  const what = left ? `${out} IN` : next[0] !== "$" ? "RESETS IN" : isBal(w) ? "LEFT" : "SPENT";
  const etaInk = kitEtaInk(f, d.linkUp);
  const nextInk = left ? etaInk : muted ? INK.dim : text;
  const whatInk = left ? etaInk : INK.dim;
  if (p.land) {
    let y = p.wordY;
    const line = (t: string, ink: number) => {
      if (!t || y + 11 > p.nextY - 16) return;
      kitText(d, S, kitFit(S, t, p.wordW), p.wordX, y, ink);
      y += 15;
    };
    if (w) line(limit(w.k), muted ? INK.dim : INK.accent);
    line(say, sayInk);
    if (w) line(kitEta(f), etaInk);
    if (!next) return;
    kitText(d, S, what, p.nextX, p.nextY - 15, whatInk);
    const big = kitWidth(L, next) <= p.wordW ? L : M;
    kitText(d, big, next, p.nextX, p.nextY + 27 - big.cap, nextInk);
    return;
  }
  let right = p.nextX;
  if (next) {
    const big = kitWidth(L, next) <= 110 ? L : M;
    right -= kitWidth(big, next);
    kitText(d, big, next, right, p.nextY + 27 - big.cap, nextInk);
    const two = next[0] !== "$";
    const head = left ? out : "RESETS";
    const lw = kitWidth(S, two ? head : what);
    right -= lw + 6;
    if (two) kitText(d, S, head, right + lw - kitWidth(S, head), p.nextY, whatInk);
    const foot = two ? "IN" : what;
    kitText(d, S, foot, right + lw - kitWidth(S, foot), p.nextY + 16, whatInk);
    right -= 8;
  }
  const top = w ? limit(w.k) : say;
  const eta = w ? kitEta(f) : "";
  const low = !w ? "" : eta || say;
  kitText(d, S, kitFit(S, top, right - p.wordX), p.wordX, p.wordY, w && !muted ? INK.accent : INK.dim);
  kitText(d, S, kitFit(S, low, right - p.wordX), p.wordX, p.wordY + 16, eta ? etaInk : sayInk);
}

/** cydFaceNumerals. */
export function drawNumerals(d: CydScene, box: CydRect, feeds: readonly KitFeed[]): void {
  const shown = feeds.slice(0, 8);
  if (!shown.length) return;
  const only = shown.length === 1 ? shown[0] : null;
  const stage = numeralsStage(shown);
  const p = numeralsPlan(box, only ? only.w.length : shown.length);
  drawStage(d, p, shown[stage]);
  if (only) only.w.forEach((w, i) => drawItem(d, p, i, limit(w.k), w, false, kitMuted(only, d.linkUp), i === only.dial));
  else shown.forEach((f, i) => drawItem(d, p, i, f.name, kitLead(f), !f.w.length, kitMuted(f, d.linkUp), i === stage));
}
