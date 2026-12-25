/**
 * Drawer Meters on the CYD: the geometry of firmware/include/cyd_face_drawer_meters.h, integer for integer, so
 * the LCD preview (src/components/cyd-faces/drawer-meters.tsx) places every can, dial, digit window and caption
 * where the panel does. tests/cyd-face-drawer-meters.test.ts prints the golden table
 * firmware/tests/golden/face_drawer_meters.txt from this file; change both sides together, then regenerate it
 * with the host test (`--write`).
 *
 * C integer division truncates toward zero (idiv); text widths are TFT_eSPI's own tables (tftWidth / fitTft).
 */
import { cydFaceClampPct, type CydRect } from "@/lib/cyd-face";
import { dialWindow, durFull, durShort, etaFit, etaShort, fitTft, rosterFeedIn, tftWidth, type TftFont } from "@/lib/roster-layout";
import { digitMetrics } from "@/lib/segments";
import type { DeviceFeed } from "@/lib/types";

const idiv = (a: number, b: number): number => Math.trunc(a / b);

// Scale: TFT angles (clockwise from 6 o'clock). 0 % sits upper-left, 100 % upper-right, 50 % straight up.
export const DM_A0 = 125;
export const DM_A1 = 235;
export const DM_SWEEP = 110;
export const DM_PARK_DEG = 121;
export const DM_GAP = 4;
export const DM_PAD = 3;
export const DM_CAP_H = 16;
export const DM_CAP_MAX = 4;
export const DM_R_MAX = 96;
export const DM_R_MIN = 20;
export const DM_LABEL_R = 25;
export const DM_SCALE_R = 70;
export const DM_FINE_R = 50;
export const DM_ITEM_GAP = 8;

export const DM_WIN_F2 = 1;
export const DM_WIN_F4 = 2;
export const DM_WIN_SEG = 3;

// cyd_layout.h CYD_STATE_*.
export const STATE_NONE = 0;
export const STATE_WAITING = 1;
export const STATE_STALE = 2;
export const STATE_TRACKED = 3;

/** One window as the face reads it (CydFaceWin). lv: 0 ok, 1 warn, 2 crit. */
export type DmWin = { k: string; pct: number; lv: number; resetMin: number; disp: string; idle: boolean };
/** One feed as the face reads it (CydFaceFeed). */
export type DmFeed = {
  login: boolean;
  runway?: DeviceFeed["rw"];
  name: string;
  state: number;
  nW: number;
  wa: number;
  ca: number;
  pd: string;
  eta: string;
  /** How the forecast goes: 0 it lasts, 1 only just or out later on, 2 out within a day. */
  ol: number;
  /** The lead window: the highest live percent, first on ties; -1 when waiting or every window is idle. */
  dial: number;
  w: DmWin[];
};

/** main.cpp's parse and faceFeeds(): an idle window is 0 %, ok and has no reset; wa / ca default to 70 / 90. */
export function dmFeedIn(feed: DeviceFeed): DmFeed {
  const f = rosterFeedIn(feed);
  const w: DmWin[] = f.w.map((x, k) => {
    const lvIn = feed.w[k]?.lv;
    return {
      k: x.k,
      pct: x.idle ? 0 : x.pct,
      lv: x.idle ? 0 : lvIn === "crit" ? 2 : lvIn === "warn" ? 1 : 0,
      resetMin: x.idle ? -1 : x.resetMin,
      disp: x.disp,
      idle: x.idle,
    };
  });
  const nW = w.length;
  const state = nW <= 0 ? STATE_WAITING : f.stale ? STATE_STALE : f.ghost ? STATE_TRACKED : STATE_NONE;
  const int = (v: number | undefined, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : d);
  return {
    name: f.name,
    login: feed.login === 1,
    runway: feed.rw,
    state,
    nW,
    wa: int(feed.wa, 70),
    ca: int(feed.ca, 90),
    pd: f.pd,
    eta: (feed.eta ?? "").slice(0, 17),
    ol: feed.ol === "crit" ? 2 : feed.ol === "warn" ? 1 : 0,
    dial: dialWindow(f.w.map((x, k) => ({ ...x, pct: w[k].pct }))),
    w,
  };
}

export const dmStateWord = (s: number): string =>
  s === STATE_WAITING ? "WAITING" : s === STATE_STALE ? "STALE" : s === STATE_TRACKED ? "TRACKED" : "";
export const dmHasDial = (f: DmFeed): boolean => f.dial >= 0 && f.dial < f.nW;
/** cydFaceMuted: stale or tracked, or the link is lost. */
export const dmMuted = (f: DmFeed, offline: boolean): boolean =>
  offline || f.state === STATE_STALE || f.state === STATE_TRACKED;
/** cydFaceEta: the run-out, only for a live reading. */
export const dmEta = (f: DmFeed): string => (dmHasDial(f) && f.state === STATE_NONE ? f.eta : "");
/** cydFaceLamp: the worse of how full the lead window is and how it is going. */
export const dmLamp = (f: DmFeed): number => Math.max(dmHasDial(f) ? f.w[f.dial].lv : 0, f.ol || (dmEta(f) ? 1 : 0));
/** cydPctText: `47%`, `999+`. */
export const dmPctText = (p: number): string => (p > 999 ? "999+" : `${Math.max(0, p)}%`);

// ------------------------------------------------------------------ the can

/** A dial and its digit window, as dmFitDial places them. */
export type DmDial = { cx: number; cy: number; r: number; win: CydRect; side: number; winKind: number; segH: number };

export type DmCard = DmDial & {
  cell: CydRect;
  plate: CydRect;
  lamp: CydRect;
  nameX: number;
  nameY: number;
  nameW: number;
  big: number;
  lines: number;
  capX: number;
  capY: number;
  capW: number;
  label: number;
};

const rect = (x: number, y: number, w: number, h: number): CydRect => ({ x, y, w, h });

/** dmWinSize: a seven-segment window holds 999+; FONT2 / FONT4 windows hold `WAITING` in FONT2. */
export function dmWinSize(kind: number, segH: number): { w: number; h: number } {
  if (kind === DM_WIN_SEG) {
    const s = digitMetrics(segH);
    return { w: 3 * s.cell + 2 * s.gap + s.pctGap + s.pctW + 8, h: segH + 6 };
  }
  return { w: 52, h: kind === DM_WIN_F4 ? 28 : 18 };
}

/** dmFitDial: the dial and window in a card, window beside (side) or under the pivot; null when it does not fit. */
export function dmFitDial(p: CydRect, side: boolean): DmDial | null {
  let kind = DM_WIN_F2;
  let segH = 0;
  if (!side) {
    if (p.h >= 160 && p.w >= 120) {
      kind = DM_WIN_SEG;
      segH = 40;
    } else if (p.h >= 110 && p.w >= 100) {
      kind = DM_WIN_SEG;
      segH = 24;
    } else if (p.h >= 90) kind = DM_WIN_F4;
    const size = dmWinSize(kind, segH);
    const wh = size.h;
    const ww = Math.min(kind === DM_WIN_SEG ? size.w : 68, p.w - 6);
    const rH = p.h - 12 - wh;
    const rW = idiv((idiv(p.w, 2) - 3) * 100, 82);
    const r = Math.min(rH, rW, DM_R_MAX);
    if (r < 1 || ww < 1) return null;
    const total = r + 6 + wh;
    const top = p.y + idiv(p.h - total, 2);
    const cx = p.x + idiv(p.w, 2);
    const cy = top + r;
    return { cx, cy, r, win: rect(cx - idiv(ww, 2), cy + 6, ww, wh), side: 0, winKind: kind, segH };
  }
  if (p.h >= 60 && p.w >= 220) {
    kind = DM_WIN_SEG;
    segH = 40;
  } else if (p.h >= 40 && p.w >= 160) {
    kind = DM_WIN_SEG;
    segH = 24;
  } else if (p.h >= 34) kind = DM_WIN_F4;
  const { w: ww, h: wh } = dmWinSize(kind, segH);
  const aw = p.w - ww - 7;
  if (aw < 40 || wh > p.h - 4) return null;
  const rW = idiv((idiv(aw, 2) - 2) * 100, 82);
  const rH = p.h - 9;
  const r = Math.min(rW, rH, DM_R_MAX);
  if (r < 1) return null;
  const top = p.y + idiv(p.h - (r + 3), 2);
  const cx = p.x + 2 + idiv(aw, 2);
  return {
    cx,
    cy: top + r,
    r,
    win: rect(p.x + p.w - 3 - ww, p.y + idiv(p.h - wh, 2), ww, wh),
    side: 1,
    winKind: kind,
    segH,
  };
}

/** dmFitBest: the better arrangement (ties: under); a 1 px dial with no window, and r -1, when neither fits. */
export function dmFitBest(p: CydRect): { r: number; dial: DmDial } {
  const u = dmFitDial(p, false);
  const s = dmFitDial(p, true);
  if (u && (!s || s.r <= u.r)) return { r: u.r, dial: u };
  if (s) return { r: s.r, dial: s };
  const cx = p.x + idiv(p.w, 2);
  const cy = p.y + idiv(p.h, 2);
  return { r: -1, dial: { cx, cy, r: 1, win: rect(cx, cy, 0, 0), side: 0, winKind: DM_WIN_F2, segH: 0 } };
}

/** dmCardLayout: one can. A caption line is kept only while the dial keeps 70 % of its captionless radius. keep: a feed on the page runs out, so one line stays. */
export function dmCardLayout(cell: CydRect, wantLines: number, keep = false): DmCard {
  const big = cell.w >= 150 && cell.h >= 120 ? 1 : 0;
  const hdrH = big ? 30 : 18;
  const lampS = big ? 12 : 8;
  const edge = big ? 8 : 4;
  const lamp = rect(cell.x + cell.w - edge - lampS, cell.y + idiv(hdrH - lampS, 2), lampS, lampS);
  const nameX = cell.x + edge;
  const nameY = cell.y + (big ? 3 : 2);
  const nameW = Math.max(0, lamp.x - 4 - nameX);
  const x0 = cell.x + DM_PAD;
  const w0 = cell.w - 2 * DM_PAD;
  const base = cell.h - hdrH - DM_PAD;
  let plate = rect(x0, cell.y + hdrH, w0, base);
  const first = dmFitBest(plate);
  let dial = first.dial;
  let lines = 0;
  for (let l = Math.min(wantLines, DM_CAP_MAX); l >= 1; l--) {
    const ph = base - l * DM_CAP_H - 1;
    if (ph < 22) continue;
    const p = rect(x0, cell.y + hdrH, w0, ph);
    const t = dmFitBest(p);
    if (t.r >= (l === 1 && keep ? DM_R_MIN : Math.max(DM_R_MIN, idiv(first.r * 70, 100)))) {
      dial = t.dial;
      plate = p;
      lines = l;
      break;
    }
  }
  return {
    ...dial,
    cell,
    plate,
    lamp,
    nameX,
    nameY,
    nameW,
    big,
    lines,
    capX: x0 + 1,
    capY: plate.y + plate.h + 1,
    capW: w0 - 2,
    label: dial.r >= DM_LABEL_R ? 1 : 0,
  };
}

// ------------------------------------------------------------------ captions

export const DM_IT_LEAD = 0;
export const DM_IT_STATE = 1;
export const DM_IT_WIN = 2;
export const DM_IT_RESET = 3;
export const DM_IT_DOLLAR = 4;
export const DM_IT_ETA = 5;

export type DmCap = { kind: number; win: number; line: number; x: number };

const m2 = (s: string): number => tftWidth(s, 2);

export function dmLeadReset(f: DmFeed): boolean {
  if (!dmHasDial(f)) return false;
  const w = f.w[f.dial];
  return !w.idle && w.resetMin >= 0 && w.k !== "BAL";
}
export function dmDollar(f: DmFeed): string {
  if (dmHasDial(f) && f.w[f.dial].disp) return f.w[f.dial].disp;
  return f.pd;
}
export const dmWinValue = (w: DmWin): string => (w.idle ? "idle" : dmPctText(w.pct));

/** A single-segment item's text fitted to maxW (the reset takes its longest form that fits). */
export function dmItemText(f: DmFeed, it: DmCap, maxW: number): string {
  let raw = "";
  if (it.kind === DM_IT_LEAD) raw = f.w[it.win].k;
  else if (it.kind === DM_IT_STATE) raw = dmStateWord(f.state);
  else if (it.kind === DM_IT_DOLLAR) raw = dmDollar(f);
  else if (it.kind === DM_IT_ETA) raw = it.win ? etaShort(f.eta) : etaFit(f.eta, maxW, m2);
  else if (it.kind === DM_IT_RESET) {
    const d = durFull(f.w[f.dial].resetMin);
    raw = `RESET ${d}`;
    if (m2(raw) > maxW) raw = d;
    if (m2(raw) > maxW) raw = durShort(f.w[f.dial].resetMin);
  }
  return fitTft(raw.slice(0, 31), maxW, 2, 32);
}
export const dmWinItemW = (w: DmWin): number => m2(w.k) + 4 + m2(dmWinValue(w));

/** dmPack: the caption items on at most maxLines lines of capW px, in order. lead: the lead code first. */
export function dmPack(f: DmFeed, capW: number, maxLines: number, lead: boolean): { caps: DmCap[]; used: number } {
  const cand: DmCap[] = [];
  const c = (kind: number, win = 0): DmCap => ({ kind, win, line: 0, x: 0 });
  if (lead && dmHasDial(f)) cand.push(c(DM_IT_LEAD, f.dial));
  if (f.state === STATE_STALE || f.state === STATE_TRACKED) cand.push(c(DM_IT_STATE));
  // The run-out comes first and takes the reset's place.
  const runs = dmEta(f) !== "";
  if (runs) {
    let brief = false;
    if (maxLines === 1) {
      // One line: the run-out loses its word before the first other window or the lead code goes.
      const k = f.dial ? 0 : 1;
      const full = m2(f.eta);
      const less = m2(etaShort(f.eta));
      let room = capW - (cand.length ? m2(f.w[f.dial].k) + DM_ITEM_GAP : 0);
      if (less > room) {
        cand.length = 0;
        room = capW;
      }
      const rest = room - (k < f.nW ? DM_ITEM_GAP + dmWinItemW(f.w[k]) : 0);
      brief = (full > rest && less <= rest) || (full > room && less <= room);
    }
    cand.push(c(DM_IT_ETA, brief ? 1 : 0));
  }
  for (let k = 0; k < f.nW && k < 3; k++) if (k !== f.dial) cand.push(c(DM_IT_WIN, k));
  if (!runs && dmLeadReset(f)) cand.push(c(DM_IT_RESET));
  if (dmDollar(f)) cand.push(c(DM_IT_DOLLAR));
  const caps: DmCap[] = [];
  let line = 0;
  let x = 0;
  let used = 0;
  for (const it of cand) {
    let w: number;
    if (it.kind === DM_IT_WIN) w = dmWinItemW(f.w[it.win]);
    else {
      const t = dmItemText(f, it, capW);
      if (!t) continue;
      w = m2(t);
    }
    let px = x ? x + DM_ITEM_GAP : 0;
    if (x && px + w > capW) {
      line++;
      px = 0;
    }
    if (line >= maxLines) break;
    if (w > capW) continue;
    caps.push({ ...it, line, x: px });
    x = px + w;
    used = line + 1;
  }
  return { caps, used };
}

/** dmWantLines: the caption lines a feed could fill on a can of this cell (the lead code not counted). */
export const dmWantLines = (f: DmFeed, cell: CydRect): number =>
  dmPack(f, cell.w - 2 * DM_PAD - 2, DM_CAP_MAX, false).used;

/** dmNameText: FONT4 on a big can when the whole name fits, else FONT2 cut with `.`; y is the text's top. */
export function dmNameText(c: DmCard, name: string): { text: string; font: TftFont; y: number } {
  let font: TftFont = 2;
  let y = c.nameY;
  if (c.big && tftWidth(name, 4) <= c.nameW) font = 4;
  else if (c.big) y = c.cell.y + 7;
  return { text: fitTft(name, c.nameW, font, 24), font, y };
}

export const dmSeparateLabel = (c: DmCard) =>
  c.side ? c.win.y - c.plate.y >= 16 : c.win.x - c.plate.x >= 30;

/** dmWinText: the digit window's text and font; font 0 when the window draws seven segments. */
export function dmWinText(c: DmCard, f: DmFeed): { text: string; font: 0 | TftFont } {
  if (c.win.w <= 0) return { text: "", font: 2 };
  let s: string;
  if (f.login || f.state === STATE_STALE) {
    s = f.login ? "SIGN IN" : "STALE";
  } else if (dmHasDial(f)) {
    if (c.winKind === DM_WIN_SEG) return { text: "", font: 0 };
    const p = f.w[f.dial].pct;
    s = p > 999 ? "999+" : `${p < 0 ? 0 : p}`;
    const tagged = `${f.w[f.dial].k} ${s}`;
    if (c.label && !dmSeparateLabel(c) && m2(tagged) <= c.win.w - 2) s = tagged;
    if (p <= 999 && m2(s + "%") <= c.win.w - 2) s += "%";
  } else {
    s = f.state === STATE_WAITING ? "WAITING" : "idle";
  }
  const font: TftFont = c.winKind !== DM_WIN_F2 && tftWidth(s, 4) <= c.win.w - 4 ? 4 : 2;
  return { text: fitTft(s, c.win.w - 2, font, 12), font };
}

// ------------------------------------------------------------------ angles

/** dmDeg: a percent's TFT angle (float), clamped to the scale. */
export const dmDeg = (pct: number): number => DM_A0 + (DM_SWEEP * cydFaceClampPct(pct)) / 100;
/** dmDegI: the same, rounded to a whole degree for the bands. */
export const dmDegI = (pct: number): number => DM_A0 + idiv(DM_SWEEP * cydFaceClampPct(pct) + 50, 100);
/** A point at a TFT angle and radius. */
export function dmPoint(cx: number, cy: number, r: number, deg: number): { x: number; y: number } {
  const t = (deg * Math.PI) / 180;
  return { x: cx - Math.sin(t) * r, y: cy + Math.cos(t) * r };
}
