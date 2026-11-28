/**
 * Flood on the CYD, integer for integer with firmware/include/cyd_face_flood.h.
 * The lead window fills the cell from the bottom. Name and percent are placed
 * on panel plates. Other windows are capsules along the bottom.
 */
import { cydFaceBox, cydFaceCell, cydFaceGrid, type CydRect } from "@/lib/cyd-face";
import { fitTft, rosterFeedIn, tftWidth, type TftFont } from "@/lib/roster-layout";
import type { DeviceFeed } from "@/lib/types";

export const FLOOD_GAP = 3;
export const FLOOD_NONE = 0;
export const FLOOD_WAITING = 1;
export const FLOOD_STALE = 2;
export const FLOOD_TRACKED = 3;

export type FloodWin = {
  k: string;
  pct: number;
  lv: number;
  resetMin: number;
  disp: string;
  idle: boolean;
};

export type FloodFeed = {
  name: string;
  state: number;
  nW: number;
  wa: number;
  ca: number;
  pd: string;
  dial: number;
  w: FloodWin[];
};

export type FloodCap = {
  x: number;
  y: number;
  w: number;
  h: number;
  fw: number;
  codeX: number;
  codeY: number;
  pctX: number;
  pctY: number;
  code: string;
  pct: string;
};

export type FloodCydPlan = {
  cell: CydRect;
  vessel: CydRect;
  liquid: CydRect;
  nameX: number;
  nameY: number;
  heroX: number;
  heroY: number;
  underX: number;
  underY: number;
  underW: number;
  noteX: number;
  noteY: number;
  tagX: number;
  tagY: number;
  waY: number;
  caY: number;
  nameFont: TftFont;
  heroFont: TftFont;
  noteFont: TftFont;
  tagFont: TftFont;
  nCap: number;
  name: string;
  hero: string;
  note: string;
  tag: string;
  cap: FloodCap[];
};

function copyN(src: string, n: number): string {
  if (n <= 1) return "";
  return (src || "").slice(0, n - 1);
}

function pctText(p: number): string {
  let v = Math.trunc(p);
  if (v < 0) v = 0;
  if (v > 999) return "999+";
  return `${v}%`;
}

function durShort(min: number): string {
  let m = Math.trunc(min);
  if (m < 0) m = 0;
  if (m < 100) return `${m}M`;
  if (m < 6000) return `${Math.trunc(m / 60)}H`;
  return `${Math.trunc(m / 1440)}D`;
}

function stateWord(state: number): string {
  return state === FLOOD_STALE ? "STALE" : state === FLOOD_TRACKED ? "TRACKED" : "";
}

function clampPct(pct: number): number {
  return pct < 0 ? 0 : pct > 100 ? 100 : pct;
}

function rowsH(n: number, labels: boolean): number {
  if (n <= 0) return 0;
  const h = labels ? 16 : 6;
  return n * h + (n - 1) * 2;
}

function pick(space: number, nOther: number, wide: boolean): { n: number; labels: boolean } {
  if (nOther <= 0 || space < 6) return { n: 0, labels: false };
  if (wide && space >= rowsH(nOther, true)) return { n: nOther, labels: true };
  if (space >= rowsH(nOther, false)) return { n: nOther, labels: false };
  if (wide && space >= 16) return { n: 1, labels: true };
  return { n: 1, labels: false };
}

function emptyCap(): FloodCap {
  return { x: 0, y: 0, w: 0, h: 0, fw: 0, codeX: -1, codeY: 0, pctX: 0, pctY: 0, code: "", pct: "" };
}

/** One cell, the same arithmetic as floodCydPlan. */
export function floodCydPlan(cell: CydRect, f: FloodFeed): FloodCydPlan {
  const o: FloodCydPlan = {
    cell,
    vessel: { x: cell.x + 1, y: cell.y + 1, w: cell.w - 2, h: cell.h - 2 },
    liquid: { x: 0, y: 0, w: 0, h: 0 },
    nameX: 0,
    nameY: 0,
    heroX: 0,
    heroY: 0,
    underX: 0,
    underY: 0,
    underW: 0,
    noteX: -1,
    noteY: 0,
    tagX: -1,
    tagY: 0,
    waY: -1,
    caY: -1,
    nameFont: 2,
    heroFont: 2,
    noteFont: 2,
    tagFont: 2,
    nCap: 0,
    name: "",
    hero: "",
    note: "",
    tag: "",
    cap: [emptyCap(), emptyCap()],
  };
  if (o.vessel.w < 0) o.vessel.w = 0;
  if (o.vessel.h < 0) o.vessel.h = 0;

  const textX = cell.x + 2;
  const textY = cell.y + 2;
  const maxW = cell.w - 4;
  const avail = cell.h - 4;
  if (maxW < 8 || avail < 16 || o.vessel.w <= 0 || o.vessel.h <= 0) return o;

  const nW = f.nW < 0 ? 0 : f.nW > 3 ? 3 : f.nW;
  const waiting = f.state === FLOOD_WAITING || nW === 0;
  let dial = f.dial;
  if (waiting || dial < 0 || dial >= nW) dial = -1;

  const name = f.name || "";
  const pd = f.pd || "";
  const word = stateWord(f.state);

  if (word) {
    const tw = tftWidth(word, 2);
    const nw = tftWidth(name, 2);
    if (tw + 4 + nw <= maxW) {
      o.tagX = textX + maxW - tw;
      o.tagY = textY;
      o.tag = copyN(word, 12);
      o.name = fitTft(name, maxW - tw - 4, 2, 20);
    }
  }
  if (!o.name) o.name = fitTft(name, maxW, 2, 20);
  o.nameX = textX;
  o.nameY = textY;

  let hero = waiting ? "WAITING" : dial < 0 ? "idle" : pctText(f.w[dial]?.pct ?? 0);
  const underH = !waiting && dial >= 0 ? 2 : 0;
  let heroFont: TftFont = 4;
  let heroH = 26;
  if (16 + 26 + underH > avail || tftWidth(hero, 4) > maxW) {
    heroFont = 2;
    heroH = 16;
    if (tftWidth(hero, 2) > maxW) hero = fitTft(hero, maxW, 2, 12);
  }
  o.hero = copyN(hero, 12);
  o.heroFont = heroFont;
  o.heroX = textX;
  o.heroY = textY + 16;
  if (underH) {
    let uw = tftWidth(o.hero, heroFont);
    if (uw > maxW) uw = maxW;
    if (uw > 0) {
      o.underX = textX;
      o.underY = o.heroY + heroH;
      o.underW = uw;
    }
  }

  let note = "";
  if (o.tagX < 0 && word && tftWidth(word, 2) <= maxW) note = copyN(word, 16);
  else if (pd) note = fitTft(pd, maxW, 2, 16);
  else if (dial >= 0 && f.w[dial] && !f.w[dial].idle && f.w[dial].resetMin >= 0 && f.w[dial].k !== "BAL") {
    const rst = `RST ${durShort(f.w[dial].resetMin)}`;
    if (tftWidth(rst, 2) <= maxW) note = copyN(rst, 16);
  }

  const ids: number[] = [];
  if (!waiting) {
    for (let i = 0; i < nW && ids.length < 2; i += 1) {
      if (i === dial) continue;
      ids.push(i);
    }
  }
  const nOther = ids.length;
  const rest = avail - (16 + heroH + underH);
  const wide = maxW >= 68;
  const chosen = pick(rest, nOther, wide);
  let labels = chosen.labels;
  const nCap = chosen.n;
  let noteOn = false;
  if (note && rest >= 16) {
    const again = pick(rest - 16, nOther, wide);
    if (again.n === nCap && again.labels === labels) noteOn = true;
  }
  if (noteOn) {
    o.noteX = textX;
    o.noteY = o.heroY + heroH + underH;
    o.note = note;
  }

  if (labels && nCap > 0) {
    let narrow = false;
    for (let i = 0; i < nCap; i += 1) {
      const w = f.w[ids[i]];
      const code = copyN(w?.k ?? "", 6);
      const pct = w?.idle ? "idle" : pctText(w?.pct ?? 0);
      const barW = maxW - tftWidth(code, 2) - tftWidth(pct, 2) - 6;
      if (barW < 4) narrow = true;
    }
    if (narrow) labels = false;
  }

  o.nCap = nCap;
  if (nCap > 0) {
    const rh = labels ? 16 : 6;
    const block = rowsH(nCap, labels);
    const top = cell.y + cell.h - 2 - block;
    for (let i = 0; i < nCap; i += 1) {
      const w = f.w[ids[i]];
      const c = o.cap[i];
      const ry = top + i * (rh + 2);
      c.code = copyN(w?.k ?? "", 6);
      c.pct = w?.idle ? "idle" : pctText(w?.pct ?? 0);
      const clamped = w?.idle ? 0 : clampPct(w?.pct ?? 0);
      if (labels) {
        const codeW = tftWidth(c.code, 2);
        const pctW = tftWidth(c.pct, 2);
        const barX = textX + codeW + 3;
        const barR = textX + maxW - pctW - 3;
        let barW = barR - barX;
        if (barW < 1) barW = 1;
        c.x = barX;
        c.y = ry + 5;
        c.w = barW;
        c.h = 6;
        c.codeX = textX;
        c.codeY = ry;
        c.pctX = textX + maxW - pctW;
        c.pctY = ry;
      } else {
        c.x = textX;
        c.y = ry;
        c.w = maxW;
        c.h = 6;
        c.codeX = -1;
      }
      const innerW = c.w > 2 ? c.w - 2 : 0;
      let fw = Math.trunc((innerW * clamped) / 100);
      if (clamped >= 100) fw = innerW;
      else if (clamped > 0 && fw < 1 && innerW > 0) fw = 1;
      c.fw = fw;
    }
  }

  if (!waiting && dial >= 0 && f.w[dial]) {
    const clamped = clampPct(f.w[dial].pct);
    let lh = Math.trunc((o.vessel.h * clamped) / 100);
    if (clamped >= 100) lh = o.vessel.h;
    else if (clamped > 0 && lh < 2) lh = 2;
    if (lh > 0) {
      o.liquid = { x: o.vessel.x, y: o.vessel.y + o.vessel.h - lh, w: o.vessel.w, h: lh };
    }
    if (o.vessel.h >= 70) {
      const tickY = (pct: number) => {
        const p = pct < 0 ? 0 : pct > 100 ? 100 : Math.trunc(pct);
        let y = o.vessel.y + o.vessel.h - 1 - Math.trunc(((o.vessel.h - 1) * p) / 100);
        if (y < o.vessel.y) y = o.vessel.y;
        if (y > o.vessel.y + o.vessel.h - 1) y = o.vessel.y + o.vessel.h - 1;
        return y;
      };
      o.waY = tickY(f.wa);
      o.caY = tickY(f.ca);
      if (o.waY === o.caY && o.caY > o.vessel.y) o.caY -= 1;
    }
  }
  return o;
}

/** Worst live window, matching cydRaDialWindow. -1 when waiting or every window is idle. */
export function floodDial(f: FloodFeed): number {
  if (f.state === FLOOD_WAITING || f.nW <= 0) return -1;
  let best = -1;
  const n = Math.min(3, f.nW, f.w.length);
  for (let i = 0; i < n; i += 1) {
    if (f.w[i]?.idle) continue;
    if (best < 0 || f.w[i].pct > f.w[best].pct) best = i;
  }
  return best;
}

/** A device feed as the firmware's CydFaceFeed, for the preview. */
export function floodFromDevice(feed: DeviceFeed): FloodFeed {
  // rosterFeedIn is main.cpp's parse: the name folded to ASCII and cut at 19, pd 9, k 3, d 7, three windows.
  const f = rosterFeedIn(feed);
  const nW = f.w.length;
  // An idle window arrives forced to 0 %, ok and no reset (parseFeeds).
  const w: FloodWin[] = f.w.map((win, j) => ({
    k: win.k,
    pct: win.idle ? 0 : win.pct,
    lv: win.idle ? 0 : feed.w[j].lv === "crit" ? 2 : feed.w[j].lv === "warn" ? 1 : 0,
    resetMin: win.idle ? -1 : win.resetMin,
    disp: win.idle ? "" : win.disp,
    idle: win.idle,
  }));
  const state = nW === 0 ? FLOOD_WAITING : f.stale ? FLOOD_STALE : f.ghost ? FLOOD_TRACKED : FLOOD_NONE;
  const drafted: FloodFeed = {
    name: f.name,
    state,
    nW,
    wa: Number.isFinite(feed.wa) ? Math.trunc(feed.wa as number) : 70,
    ca: Number.isFinite(feed.ca) ? Math.trunc(feed.ca as number) : 90,
    pd: f.pd,
    dial: -1,
    w,
  };
  drafted.dial = floodDial(drafted);
  return drafted;
}

function win(
  k: string,
  pct: number,
  lv: number,
  resetMin: number,
  idle = false,
  disp = "",
): FloodWin {
  return {
    k,
    pct: idle ? 0 : pct,
    lv: idle ? 0 : lv,
    resetMin: idle ? -1 : resetMin,
    disp: idle ? "" : disp,
    idle,
  };
}

function feed(name: string, state: number, wa: number, ca: number, pd: string, wins: FloodWin[]): FloodFeed {
  const w = wins.slice(0, 3);
  const drafted: FloodFeed = { name, state, nW: w.length, wa, ca, pd, dial: -1, w };
  drafted.dial = floodDial(drafted);
  return drafted;
}

/** Fixed roster shared with firmware/tests/cyd_face_flood_test.cpp. */
export function floodFixture(): FloodFeed[] {
  return [
    feed("CLAUDE", FLOOD_NONE, 80, 95, "", [win("5H", 73, 0, 134), win("W", 40, 0, 5100), win("M", 12, 0, 20000)]),
    feed("ANTIGRAVITY 3P", FLOOD_NONE, 70, 90, "$9.60", [win("BAL", 150, 2, -1, false, "$9.60")]),
    feed("OPENCODE GO", FLOOD_STALE, 70, 90, "", [win("H", 55, 1, 45), win("D", 10, 0, 800)]),
    feed("CURSOR", FLOOD_WAITING, 70, 90, "", []),
    feed("GEMINI", FLOOD_TRACKED, 70, 90, "", [win("W", 100, 1, 8000)]),
    feed("KIRO", FLOOD_NONE, 70, 90, "", [win("5H", 0, 0, -1, true), win("W", 0, 0, -1, true)]),
    feed("OPENAI", FLOOD_NONE, 70, 90, "", [win("H", 0, 0, 15)]),
    feed("GROK", FLOOD_NONE, 70, 90, "", [win("M", 20, 0, 10000), win("5H", 0, 0, -1, true), win("W", 88, 2, 2000)]),
  ];
}

function rect(r: CydRect): string {
  return `${r.x},${r.y} ${r.w}x${r.h}`;
}

function planLines(key: string, i: number, p: FloodCydPlan): string {
  const liq = p.liquid.h > 0 ? `liq ${rect(p.liquid)}` : "liq none";
  let s = `${key} ${i} cell ${rect(p.cell)} ves ${rect(p.vessel)} ${liq}\n`;
  s += `${key} ${i} name ${p.nameX},${p.nameY} ${p.nameFont} "${p.name}"\n`;
  s += `${key} ${i} hero ${p.heroX},${p.heroY} ${p.heroFont} "${p.hero}"\n`;
  s += p.underW > 0 ? `${key} ${i} under ${p.underX},${p.underY} ${p.underW}\n` : `${key} ${i} under none\n`;
  s += p.noteX < 0 ? `${key} ${i} note none\n` : `${key} ${i} note ${p.noteX},${p.noteY} ${p.noteFont} "${p.note}"\n`;
  s += p.tagX < 0 ? `${key} ${i} tag none\n` : `${key} ${i} tag ${p.tagX},${p.tagY} ${p.tagFont} "${p.tag}"\n`;
  s += `${key} ${i} tick ${p.waY} ${p.caY}\n`;
  s += `${key} ${i} caps ${p.nCap}\n`;
  for (let j = 0; j < p.nCap; j += 1) {
    const c = p.cap[j];
    const body = `${key} ${i} cap${j} ${c.x},${c.y} ${c.w}x${c.h} fw ${c.fw}`;
    s +=
      c.codeX < 0
        ? `${body} code none pct none\n`
        : `${body} code ${c.codeX},${c.codeY} "${c.code}" pct ${c.pctX},${c.pctY} "${c.pct}"\n`;
  }
  return s;
}

function feedLine(i: number, f: FloodFeed): string {
  let s = `feed ${i} "${f.name}" st=${f.state} nW=${f.nW} dial=${f.dial} wa=${f.wa} ca=${f.ca} pd="${f.pd}"`;
  for (let k = 0; k < f.nW; k += 1) {
    const w = f.w[k];
    s += ` | ${w.k} p=${w.pct} lv=${w.lv} r=${w.resetMin} i=${w.idle ? 1 : 0} d="${w.disp}"`;
  }
  return `${s}\n`;
}

/** Golden table: both orientations, n = 1..8, over floodFixture. LF, trailing newline. */
export function floodCydGolden(): string {
  const feeds = floodFixture();
  let s = "# flood cyd golden\n";
  for (let i = 0; i < feeds.length; i += 1) s += feedLine(i, feeds[i]);
  for (const land of [false, true]) {
    const box = cydFaceBox(land);
    for (let n = 1; n <= 8; n += 1) {
      const g = cydFaceGrid(box, n, FLOOD_GAP);
      const key = `${land ? "L" : "P"}${n}`;
      for (let i = 0; i < n; i += 1) s += planLines(key, i, floodCydPlan(cydFaceCell(box, g, i), feeds[i]));
    }
  }
  return s;
}
