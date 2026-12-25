/**
 * Geometry for the Tessera face: which gauge a feed wears, where a tile puts
 * its header, gauge and rows, and how the single view splits into plates.
 * Pure functions, checked by tests/face-tessera.test.ts.
 */

import { clamp } from "@/lib/faces/meridian-layout";
import type { Box } from "@/lib/tile-layout";
import type { DeviceFeed } from "@/lib/types";

export type TesseraGauge = "ring" | "arc" | "dial" | "bar" | "thermo" | "number";

export const TESSERA_GAUGES: readonly TesseraGauge[] = ["ring", "arc", "dial", "bar", "thermo", "number"];

const BY_ID: Readonly<Record<string, TesseraGauge>> = {
  claude: "ring",
  "claude-fable": "arc",
  codex: "bar",
  antigravity: "thermo",
  "antigravity-3p": "thermo",
  "grok-sub": "dial",
  cursor: "arc",
  openai: "number",
  anthropic: "number",
  grok: "number",
  "kimi-api": "number",
  kimi: "arc",
  zai: "dial",
  opencode: "thermo",
  ollama: "ring",
  elevenlabs: "bar",
  copilot: "number",
  openrouter: "number",
  deepseek: "number",
};

/** The gauge a feed wears: fixed per known feed so it never changes place to place; others take a balance number or a turn in the cycle. */
export function gaugeFor(feed: DeviceFeed, index: number): TesseraGauge {
  const known = BY_ID[feed.id];
  if (known) return known;
  if (feed.w.some((w) => w.k === "BAL")) return "number";
  return TESSERA_GAUGES[Math.abs(Math.floor(index) || 0) % TESSERA_GAUGES.length];
}

export type TesseraTile = {
  /** The gauge actually drawn: thermometers fall back to a bar when their tubes would not fit. */
  kind: TesseraGauge;
  /** One thermometer tube per window, instead of one gauge for the worst. */
  multi: boolean;
  /** Gauge on the left, rows on the right (wide tiles); otherwise rows under the gauge. */
  split: boolean;
  pad: number;
  name: { x: number; y: number; w: number; size: number };
  /** Room for the window code (or state word) at the top right. */
  code: boolean;
  gauge: Box;
  /** The rows' area; row `i` has its baseline at `y + i * pitch + size * 0.84`. `max` rows fit. */
  rows: Box & { size: number; pitch: number; max: number };
};

/** One Tessera tile, `w`×`h`, for a feed with `windows` windows wearing `gauge`. */
export function tesseraTile(w: number, h: number, windows: number, gauge: TesseraGauge): TesseraTile {
  const n = clamp(Math.floor(windows) || 0, 0, 3);
  const pad = clamp(Math.round(Math.min(w, h) * 0.085), 5, 16);
  const x0 = pad + 2;
  const innerW = Math.max(0, w - x0 - pad);
  const nameSize = clamp(Math.round(h * 0.085), 11, 16);
  const hdr = pad + nameSize + clamp(Math.round(h * 0.04), 4, 10);
  const size = clamp(Math.round(h * 0.075), 11, 13);
  const pitch = size + 5;
  const bodyH = Math.max(0, h - hdr - pad);
  let kind = gauge;
  if (kind === "thermo" && n > 1 && (innerW / n < 44 || bodyH < 78)) kind = "bar";
  const multi = kind === "thermo" && n > 1;
  const code = w >= 110 && !multi;
  const name = { x: x0, y: pad + nameSize * 0.84, w: innerW - (code ? 34 : 0), size: nameSize };
  const split = kind !== "bar" && w >= 220 && w / h >= 1.3 && bodyH >= 40;
  if (split) {
    const gw = Math.round(innerW * (multi ? 0.54 : 0.46));
    const rx = x0 + gw + clamp(w * 0.04, 8, 18);
    return {
      kind,
      multi,
      split,
      pad,
      name,
      code,
      gauge: { x: x0, y: hdr, w: gw, h: bodyH },
      rows: { x: rx, y: hdr, w: Math.max(0, w - pad - rx), h: bodyH, size, pitch, max: Math.max(1, Math.floor((bodyH + 5) / pitch)) },
    };
  }
  const maxFoot = h < 130 ? 1 : h < 210 ? 2 : 3;
  let count = Math.min(maxFoot, (multi ? 0 : Math.max(0, n - 1)) + 1);
  while (count > 0 && bodyH - count * pitch - 4 < 30) count -= 1;
  const rowsH = count ? count * pitch - 5 : 0;
  return {
    kind,
    multi,
    split,
    pad,
    name,
    code,
    gauge: { x: x0, y: hdr, w: innerW, h: Math.max(0, bodyH - rowsH - (count ? 6 : 0)) },
    rows: { x: x0, y: h - pad - rowsH, w: innerW, h: rowsH, size, pitch, max: count },
  };
}

export type TesseraSingle = { landscape: boolean; gap: number; head: Box; plates: Box[] };

/** The single view: a header plate and one plate per window, side by side in landscape, stacked in portrait. */
export function tesseraSingle(w: number, h: number, windows: number): TesseraSingle {
  const n = clamp(Math.floor(windows) || 0, 1, 3);
  const landscape = w > h;
  const gap = clamp(Math.round(Math.min(w, h) * 0.025), 4, 10);
  const head: Box = { x: 0, y: 0, w, h: clamp(Math.round(h * (landscape ? 0.17 : 0.08)), 34, 64) };
  const top = head.h + gap;
  const availH = Math.max(0, h - top);
  const plates: Box[] = [];
  for (let i = 0; i < n; i += 1) {
    if (landscape) {
      const pw = (w - gap * (n - 1)) / n;
      plates.push({ x: i * (pw + gap), y: top, w: pw, h: availH });
    } else {
      const ph = (availH - gap * (n - 1)) / n;
      plates.push({ x: 0, y: top + i * (ph + gap), w, h: ph });
    }
  }
  return { landscape, gap, head, plates };
}
