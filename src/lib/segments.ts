/**
 * The glyph system shared by the phone display and the CYD firmware (spec §1).
 *
 * This file is the single source of truth. `scripts/gen-segments.ts` renders
 * it into `firmware/include/segments.h`, and a vitest fails if that committed
 * header is stale, so the two screens cannot drift apart.
 *
 * It has no imports on purpose: the generator runs it under plain Node type
 * stripping, without the `@/` alias.
 *
 * Angles use the TFT_eSPI convention: 0° is 6 o'clock and angles run
 * clockwise. The phone converts them for SVG with `tftToSvgDeg`.
 */

// ---------------------------------------------------------------- dial

/** The dial is a 270° arc from 45° to 315°; the bottom 90° stays open. */
export const DIAL_START_DEG = 45;
export const DIAL_SWEEP_DEG = 270;
export const DIAL_END_DEG = DIAL_START_DEG + DIAL_SWEEP_DEG;
export const DIAL_SEGMENTS = 30;
/** 9° pitch: 6° lit and a 3° gap. */
export const DIAL_PITCH_DEG = DIAL_SWEEP_DEG / DIAL_SEGMENTS;
export const DIAL_LIT_DEG = 6;
/** Phone rings use inner = 0.83 × outer unless a table states a size. */
export const PHONE_INNER_RATIO = 0.83;

/** Threshold ticks: 2 px wide, from r+2 to r+8 (dial) or 2 px past the bar edges. */
export const TICK_WIDTH = 2;
export const TICK_DIAL_IN = 2;
export const TICK_DIAL_OUT = 8;
export const TICK_BAR_OVERHANG = 2;

/**
 * How many of `segments` marks a percentage lights: `ceil(p × n / 100)`,
 * capped at n. Anything at or below 0 (and NaN) lights nothing.
 * For integer p this equals the firmware's `(p * n + 99) / 100`.
 */
export function litCount(pct: number, segments = DIAL_SEGMENTS): number {
  if (!(pct > 0)) return 0;
  return Math.min(segments, Math.ceil((pct * segments) / 100));
}

/** Index of the needle (the last lit mark), or -1 when nothing is lit. */
export function needleIndex(pct: number, segments = DIAL_SEGMENTS): number {
  return litCount(pct, segments) - 1;
}

/** Start and end angle of dial segment i (TFT degrees). */
export function dialSegment(i: number): { start: number; end: number } {
  const start = DIAL_START_DEG + i * DIAL_PITCH_DEG;
  return { start, end: start + DIAL_LIT_DEG };
}

/** Where a threshold tick sits on the dial (TFT degrees), clamped to the arc. */
export function tickDeg(pct: number): number {
  const p = Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0));
  return DIAL_START_DEG + (DIAL_SWEEP_DEG * p) / 100;
}

/**
 * TFT degrees (0 = 6 o'clock, clockwise) to SVG/CSS degrees (0 = 3 o'clock,
 * clockwise, y down).
 */
export function tftToSvgDeg(deg: number): number {
  return (((deg + 90) % 360) + 360) % 360;
}

/** A point on a circle at a TFT angle, in screen coordinates (y down). */
export function polar(cx: number, cy: number, r: number, deg: number): { x: number; y: number } {
  const rad = (tftToSvgDeg(deg) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

// ---------------------------------------------------------------- bar

export const BAR_CELLS = 20;
export const BAR_GAP = 1;

/** Cell width for a bar `width` px wide: floor((W − 19) / 20), at least 1. */
export function barCell(width: number): number {
  return Math.max(1, Math.floor((width - (BAR_CELLS - 1) * BAR_GAP) / BAR_CELLS));
}

/** The bar's trimmed width: 20 cells plus 19 gaps. */
export function barTrim(width: number): number {
  return BAR_CELLS * barCell(width) + (BAR_CELLS - 1) * BAR_GAP;
}

/** Left edge of cell i, relative to the bar's x. */
export function barCellX(i: number, cell: number): number {
  return i * (cell + BAR_GAP);
}

/** Where a threshold tick sits on a bar of trimmed width `trim` (left edge of the 2 px tick). */
export function barTickX(pct: number, trim: number): number {
  const p = Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0));
  return Math.min(trim - TICK_WIDTH, Math.max(0, Math.round((trim * p) / 100) - TICK_WIDTH / 2));
}

// ---------------------------------------------------------------- numerals

/** Seven-segment proportions, as fractions of the digit height h. */
export const DIGIT_WIDTH = 0.5;
export const DIGIT_STROKE = 0.14;
export const DIGIT_GAP = 0.12;
/** The hairline between an upper and a lower vertical. */
export const DIGIT_SPLIT = 0.03;
export const PCT_GAP = 0.08;
export const PCT_WIDTH = 0.25;
/** The 999+ cross's stroke, as a fraction of h. */
export const PLUS_STROKE = 0.07;
export const PCT_HEIGHT = 0.5;
/** Two digit cells are always reserved, so 7% and 70% share a group width. */
export const MIN_DIGIT_CELLS = 2;

/** Segment order a..g; bit i of a mask lights segment i. */
export const SEGMENT_NAMES = ["a", "b", "c", "d", "e", "f", "g"] as const;
export const DIGIT_MASKS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f] as const;
/** The waiting `--` lights only g. */
export const MINUS_MASK = 0x40;

export type Rect = { x: number; y: number; w: number; h: number };
/**
 * A line between pixel centres (x0, y0) and (x1, y1), drawn `w` px wide. The
 * endpoints are inset by half the width, so the stroke stays inside its cell
 * even with round caps.
 */
export type Line = { x0: number; y0: number; x1: number; y1: number; w: number };

export type DigitMetrics = {
  /** Digit height in px. */
  h: number;
  /** Cell width, stroke, gap between cells and gap before the % cell, in px. */
  cell: number;
  stroke: number;
  gap: number;
  pctGap: number;
  /** % cell size, bottom-aligned with the digits. */
  pctW: number;
  pctH: number;
  /** Seven segments a..g, relative to the cell's top-left. They never overlap. */
  segments: Rect[];
  /** % glyph: two dots and a slash, relative to the % cell's top-left. */
  pctDots: [Rect, Rect];
  /** Bottom-left to top-right, between the dots. */
  pctSlash: Line;
  /** `+` (for 999+): two crossed strokes in a pctW square, centred in the % cell. */
  plus: [Rect, Rect];
};

/**
 * Integer pixel metrics for digits `h` px tall. Both screens draw from these
 * numbers, so a 48 px "93%" is the same pixels on the phone preview and the CYD.
 */
export function digitMetrics(h: number): DigitMetrics {
  const cell = Math.round(DIGIT_WIDTH * h);
  const stroke = Math.max(1, Math.round(DIGIT_STROKE * h));
  const gap = Math.round(DIGIT_GAP * h);
  const pctGap = Math.round(PCT_GAP * h);
  const pctW = Math.round(PCT_WIDTH * h);
  const pctH = Math.round(PCT_HEIGHT * h);
  const gy = Math.round((h - stroke) / 2);
  // The verticals all but meet beside g, or the 1 of "61" falls apart into two dashes and reads as a colon.
  const split = Math.max(1, Math.round(DIGIT_SPLIT * h));
  const upperEnd = Math.floor((h - split) / 2);
  const upper = upperEnd - stroke;
  const lowerTop = upperEnd + split;
  const lower = h - stroke - lowerTop;
  const right = cell - stroke;
  const segments: Rect[] = [
    { x: 0, y: 0, w: cell, h: stroke }, // a
    { x: right, y: stroke, w: stroke, h: upper }, // b
    { x: right, y: lowerTop, w: stroke, h: lower }, // c
    { x: 0, y: h - stroke, w: cell, h: stroke }, // d
    { x: 0, y: lowerTop, w: stroke, h: lower }, // e
    { x: 0, y: stroke, w: stroke, h: upper }, // f
    { x: stroke, y: gy, w: cell - 2 * stroke, h: stroke }, // g, between the verticals
  ];
  const dot = Math.max(1, Math.round(pctW * 0.4));
  // Inset the slash by half its width: a renderer puts ink w/2 either side of
  // the centre line (TFT_eSPI's drawWideLine rounds the caps too), and nothing
  // may spill past the group box the firmware erases and redraws.
  const slashW = Math.max(1, Math.round(0.05 * h));
  const slashIn = Math.floor(slashW / 2);
  // The + is square (pctW on a side) so it reads as a plus, not a dagger. Its
  // strokes are 0.07h, about the slash's weight: at the digits' 0.14h the arms
  // barely clear the crossing and the + reads as a dot.
  const plusStroke = Math.min(pctW, Math.max(1, Math.round(PLUS_STROKE * h)));
  const plusTop = Math.round((pctH - pctW) / 2);
  const plusMid = Math.round((pctW - plusStroke) / 2);
  return {
    h,
    cell,
    stroke,
    gap,
    pctGap,
    pctW,
    pctH,
    segments,
    pctDots: [
      { x: 0, y: 0, w: dot, h: dot },
      { x: pctW - dot, y: pctH - dot, w: dot, h: dot },
    ],
    pctSlash: {
      x0: slashIn,
      y0: pctH - 1 - slashIn,
      x1: pctW - 1 - slashIn,
      y1: slashIn,
      w: slashW,
    },
    plus: [
      { x: 0, y: plusTop + plusMid, w: pctW, h: plusStroke },
      { x: plusMid, y: plusTop, w: plusStroke, h: pctW },
    ],
  };
}

/** A whole-percent reading, or null when there is none to show (waiting, NaN, ±Infinity). */
function reading(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.max(0, Math.round(value));
}

/** True when a value shows as `999+`. Decided on the rounded value, like everything the screens draw. */
export function isOverflow(value: number | null | undefined): boolean {
  const v = reading(value);
  return v !== null && v > 999;
}

/** Digit cells a value needs: 2 reserved, 3 for 100–999 and for 999+. A missing reading needs 2. */
export function digitCells(value: number | null | undefined): number {
  const v = reading(value);
  if (v === null) return MIN_DIGIT_CELLS;
  return Math.max(MIN_DIGIT_CELLS, Math.min(3, String(v).length));
}

/** Characters to draw: "999" for 999+ (with the + flag), "--" for no reading. */
export function digitString(value: number | null | undefined): string {
  const v = reading(value);
  if (v === null) return "--";
  return v > 999 ? "999" : String(v);
}

/** Integer width of a digit group (cells + % cell) at height h. */
export function groupWidth(h: number, cells: number): number {
  const m = digitMetrics(h);
  const n = Math.min(3, Math.max(MIN_DIGIT_CELLS, cells));
  return n * m.cell + (n - 1) * m.gap + m.pctGap + m.pctW;
}

/** The spec's continuous group width: (0.5n + 0.12(n−1) + 0.33) × h. */
export function groupWidthExact(h: number, cells: number): number {
  const n = Math.max(MIN_DIGIT_CELLS, cells);
  return (n * DIGIT_WIDTH + (n - 1) * DIGIT_GAP + PCT_GAP + PCT_WIDTH) * h;
}

export const SUFFIX_NONE = 0;
export const SUFFIX_PCT = 1;
export const SUFFIX_PLUS = 2;

export type DigitLayout = {
  /** Cells left to right: x relative to the group's left edge, and the segment mask (0 = blank). */
  cells: { x: number; mask: number }[];
  /** What the suffix cell draws: % for a reading, + for 999+, nothing for `--`. */
  suffix: typeof SUFFIX_NONE | typeof SUFFIX_PCT | typeof SUFFIX_PLUS;
  /** Suffix cell top-left, relative to the group's top-left (bottom-aligned with the digits). */
  suffixX: number;
  suffixY: number;
  /** Group width, always including the suffix cell so `--` sits where digits will. */
  w: number;
  h: number;
};

/**
 * Where every cell of a reading goes, for both screens. Digits right-align in
 * at least two cells (7 → blank, 7), `minCells` lets a tween hold the larger
 * size of its start and target, and a missing reading draws `--` with no suffix.
 * The firmware twin is `segDigitLayout` in segments.h.
 */
export function digitLayout(
  value: number | null | undefined,
  h: number,
  minCells: number = MIN_DIGIT_CELLS,
): DigitLayout {
  const m = digitMetrics(h);
  const v = reading(value);
  const text = digitString(value);
  const n = Math.min(3, Math.max(MIN_DIGIT_CELLS, minCells, text.length));
  const masks = new Array<number>(n).fill(0);
  if (v === null) {
    masks[n - 1] = MINUS_MASK;
    masks[n - 2] = MINUS_MASK;
  } else {
    [...text].forEach((ch, i) => {
      masks[n - text.length + i] = DIGIT_MASKS[Number(ch)];
    });
  }
  return {
    cells: masks.map((mask, i) => ({ x: i * (m.cell + m.gap), mask })),
    suffix: v === null ? SUFFIX_NONE : v > 999 ? SUFFIX_PLUS : SUFFIX_PCT,
    suffixX: n * m.cell + (n - 1) * m.gap + m.pctGap,
    suffixY: h - m.pctH,
    w: groupWidth(h, n),
    h,
  };
}

// ---------------------------------------------------------------- chord test

/**
 * The chord test (spec §1): digits centred at `digitCy` must clear the inner
 * ring with 4 px either side. Returns the chord and what it has to hold.
 */
export function chordCheck(opts: {
  innerR: number;
  cy: number;
  digitCy: number;
  h: number;
  cells: number;
}): { chord: number; need: number; ok: boolean } {
  const dy = Math.abs(opts.digitCy - opts.cy) + opts.h / 2 + 2;
  const chord = dy >= opts.innerR ? 0 : 2 * Math.sqrt(opts.innerR ** 2 - dy ** 2);
  const need = groupWidthExact(opts.h, opts.cells) + 8;
  return { chord, need, ok: chord >= need };
}

/** Digit heights the CYD firmware draws (spec §3 tables). */
export const CYD_DIGIT_SIZES = [24, 30, 32, 34, 36, 40, 48] as const;

/** CYD dials, from the §3 detail-page tables. */
export const CYD_DIALS = [
  { name: "portrait", cx: 120, cy: 150, r: 78, ir: 62, digitCx: 120, digitCy: 140, h2: 48, h3: 36 },
  { name: "landscape", cx: 84, cy: 128, r: 66, ir: 51, digitCx: 84, digitCy: 118, h2: 40, h3: 32 },
] as const;

// ---------------------------------------------------------------- header

/** Renders `firmware/include/segments.h`. Deterministic: same input, same bytes. */
export function renderSegmentsHeader(): string {
  const rect = (r: Rect) => `{${r.x}, ${r.y}, ${r.w}, ${r.h}}`;
  const hex = (n: number) => `0x${n.toString(16).padStart(2, "0")}`;
  const sizes = CYD_DIGIT_SIZES.map((h) => {
    const m = digitMetrics(h);
    const s = m.pctSlash;
    return [
      `  { // h${h}`,
      `    ${h}, ${m.cell}, ${m.stroke}, ${m.gap}, ${m.pctGap}, ${m.pctW}, ${m.pctH},`,
      `    {${m.segments.map(rect).join(", ")}},`,
      `    {${m.pctDots.map(rect).join(", ")}},`,
      `    {${s.x0}, ${s.y0}, ${s.x1}, ${s.y1}, ${s.w}},`,
      `    {${m.plus.map(rect).join(", ")}},`,
      `    ${groupWidth(h, 2)}, ${groupWidth(h, 3)},`,
      `  },`,
    ].join("\n");
  });
  const dials = CYD_DIALS.map(
    (d) =>
      `  {${d.cx}, ${d.cy}, ${d.r}, ${d.ir}, ${d.digitCx}, ${d.digitCy}, ${d.h2}, ${d.h3}}, // ${d.name}`,
  );
  return `// GENERATED by scripts/gen-segments.ts from src/lib/segments.ts. Do not edit.
// Run \`npm run gen:segments\` (Node 22.6+) after changing segments.ts; a vitest
// fails if this file is stale, and another compiles and runs these helpers
// against the TypeScript originals.
#pragma once
#include <math.h>
#include <stdint.h>

// Dial: TFT_eSPI angles (0 = 6 o'clock, clockwise). 270 degree arc, bottom open.
#define SEG_DIAL_START_DEG ${DIAL_START_DEG}
#define SEG_DIAL_SWEEP_DEG ${DIAL_SWEEP_DEG}
#define SEG_DIAL_COUNT ${DIAL_SEGMENTS}
#define SEG_DIAL_PITCH_DEG ${DIAL_PITCH_DEG}
#define SEG_DIAL_LIT_DEG ${DIAL_LIT_DEG}

// Threshold ticks. Thresholds are whole percents on the wire.
#define SEG_TICK_W ${TICK_WIDTH}
#define SEG_TICK_DIAL_IN ${TICK_DIAL_IN}
#define SEG_TICK_DIAL_OUT ${TICK_DIAL_OUT}
#define SEG_TICK_BAR_OVERHANG ${TICK_BAR_OVERHANG}

// Bar: 20 cells, 1 px gaps, trimmed on the right.
#define SEG_BAR_CELLS ${BAR_CELLS}
#define SEG_BAR_GAP ${BAR_GAP}

// ceil(p * n / 100), capped at n. Capped before multiplying, so huge values cannot overflow.
static inline int segLitCount(int pct, int n = SEG_DIAL_COUNT) {
  if (pct <= 0) return 0;
  if (pct >= 100) return n;
  return (pct * n + 99) / 100;
}
// The same for a tween sample between two readings (litCount in segments.ts).
static inline int segLitCountF(float pct, int n = SEG_DIAL_COUNT) {
  if (!(pct > 0.0f)) return 0;
  if (pct >= 100.0f) return n;
  int lit = (int)ceilf(pct * n / 100.0f);
  return lit > n ? n : lit;
}
static inline int segDialStartDeg(int i) { return SEG_DIAL_START_DEG + i * SEG_DIAL_PITCH_DEG; }
static inline float segTickDeg(int pct) {
  if (pct < 0) pct = 0;
  if (pct > 100) pct = 100;
  return SEG_DIAL_START_DEG + SEG_DIAL_SWEEP_DEG * pct / 100.0f;
}
static inline int segBarCell(int width) {
  int cell = (width - (SEG_BAR_CELLS - 1) * SEG_BAR_GAP) / SEG_BAR_CELLS;
  return cell < 1 ? 1 : cell;
}
static inline int segBarTrim(int width) { return SEG_BAR_CELLS * segBarCell(width) + (SEG_BAR_CELLS - 1) * SEG_BAR_GAP; }
static inline int segBarTickX(int pct, int trim) {
  if (pct < 0) pct = 0;
  if (pct > 100) pct = 100;
  int x = (trim * pct * 2 + 100) / 200 - SEG_TICK_W / 2;  // round(trim * p / 100) - 1
  if (x < 0) x = 0;
  if (x > trim - SEG_TICK_W) x = trim - SEG_TICK_W;
  return x;
}

// Seven segments, bit i = segment a..g. The waiting \`--\` is two cells of SEG_MINUS_MASK.
static const uint8_t SEG_DIGIT_MASK[10] = {${DIGIT_MASKS.map(hex).join(", ")}};
#define SEG_MINUS_MASK ${hex(MINUS_MASK)}

struct SegRect { int16_t x, y, w, h; };
// A line between pixel centres, drawn w px wide (TFT_eSPI drawWideLine). The
// endpoints are already inset by w / 2, so the stroke stays inside its cell.
struct SegLine { int16_t x0, y0, x1, y1, w; };

// Integer digit metrics per size. Segments are relative to the cell's top-left.
// The suffix cell (pctW x pctH) is bottom-aligned, pctGap after the last digit:
// it draws % (two dots and the slash) for a reading, + for 999+, nothing for --.
struct SegDigitSize {
  uint8_t h, cell, stroke, gap, pctGap, pctW, pctH;
  SegRect seg[7];
  SegRect pctDot[2];
  SegLine pctSlash;
  SegRect plus[2];
  uint16_t group2, group3;
};

static const SegDigitSize SEG_DIGIT_SIZES[] = {
${sizes.join("\n")}
};
#define SEG_DIGIT_SIZE_COUNT ${CYD_DIGIT_SIZES.length}

// nullptr for a height that is not in the table, so a typo fails loudly.
static inline const SegDigitSize* segDigitSize(int h) {
  for (int i = 0; i < SEG_DIGIT_SIZE_COUNT; i++) {
    if (SEG_DIGIT_SIZES[i].h == h) return &SEG_DIGIT_SIZES[i];
  }
  return nullptr;
}

#define SEG_SUFFIX_NONE ${SUFFIX_NONE}
#define SEG_SUFFIX_PCT ${SUFFIX_PCT}
#define SEG_SUFFIX_PLUS ${SUFFIX_PLUS}

// Where each cell of a reading goes (digitLayout in segments.ts). Digits
// right-align in at least two cells; minCells holds a tween at the larger size.
// value is the whole percent on screen: round a tween sample with lroundf first.
// s must not be null: check segDigitSize's result where the size is chosen.
struct SegDigitLayout {
  uint8_t cells;
  uint8_t mask[3];
  int16_t cellX[3];
  uint8_t suffix;
  int16_t suffixX, suffixY, w;
};
static inline void segDigitLayout(const SegDigitSize* s, int value, bool waiting, int minCells,
                                  SegDigitLayout* out) {
  int v = value < 0 ? 0 : value;
  bool over = !waiting && v > 999;
  if (over) v = 999;
  int len = waiting ? 2 : (v >= 100 ? 3 : (v >= 10 ? 2 : 1));
  int n = minCells > len ? minCells : len;
  if (n < 2) n = 2;
  if (n > 3) n = 3;
  out->cells = (uint8_t)n;
  for (int i = 0; i < 3; i++) {
    out->mask[i] = 0;
    out->cellX[i] = (int16_t)(i * (s->cell + s->gap));
  }
  if (waiting) {
    out->mask[n - 1] = SEG_MINUS_MASK;
    out->mask[n - 2] = SEG_MINUS_MASK;
  } else {
    for (int i = n - 1, rest = v, k = 0; k < len; i--, k++, rest /= 10) {
      out->mask[i] = SEG_DIGIT_MASK[rest % 10];
    }
  }
  out->suffix = waiting ? SEG_SUFFIX_NONE : (over ? SEG_SUFFIX_PLUS : SEG_SUFFIX_PCT);
  out->suffixX = (int16_t)(n * s->cell + (n - 1) * s->gap + s->pctGap);
  out->suffixY = (int16_t)(s->h - s->pctH);
  out->w = (int16_t)(out->suffixX + s->pctW);
}

// Detail-page dials: centre, outer and inner radius, digit centre, 2- and 3-digit heights.
struct SegDial { int16_t cx, cy, r, ir, digitCx, digitCy; uint8_t h2, h3; };
static const SegDial SEG_DIALS[] = {
${dials.join("\n")}
};
#define SEG_DIAL_PORTRAIT 0
#define SEG_DIAL_LANDSCAPE 1
`;
}
