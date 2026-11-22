import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CYD_DIALS,
  CYD_DIGIT_SIZES,
  DIAL_END_DEG,
  DIAL_SEGMENTS,
  DIGIT_MASKS,
  MINUS_MASK,
  PHONE_INNER_RATIO,
  SUFFIX_NONE,
  SUFFIX_PCT,
  SUFFIX_PLUS,
  barCell,
  barTickX,
  barTrim,
  chordCheck,
  dialSegment,
  digitCells,
  digitLayout,
  digitMetrics,
  digitString,
  groupWidth,
  groupWidthExact,
  isOverflow,
  litCount,
  needleIndex,
  polar,
  renderSegmentsHeader,
  tickDeg,
  tftToSvgDeg,
} from "@/lib/segments";

const HEADER = path.resolve(import.meta.dirname, "../firmware/include/segments.h");

describe("segments.h", () => {
  it("is up to date with src/lib/segments.ts (run npm run gen:segments)", () => {
    const committed = readFileSync(HEADER, "utf8").replace(/\r\n/g, "\n");
    expect(committed).toBe(renderSegmentsHeader());
  });
});

describe("dial", () => {
  it("lights ceil(p × 30 / 100) segments, capped at 30", () => {
    expect([0, 1, 3, 4, 50, 93, 100, 101, 999].map((p) => litCount(p))).toEqual([
      0, 1, 1, 2, 15, 28, 30, 30, 30,
    ]);
    expect(litCount(-5)).toBe(0);
    expect(litCount(Number.NaN)).toBe(0);
    expect(needleIndex(0)).toBe(-1);
    expect(needleIndex(93)).toBe(27);
  });

  it("matches the firmware's integer form for every payload value", () => {
    for (let p = -3; p <= 1000; p++) {
      const c = p <= 0 ? 0 : Math.min(30, Math.floor((p * 30 + 99) / 100));
      expect(litCount(p)).toBe(c);
    }
  });

  it("spans 45° to 315° with 6° lit and 3° gaps", () => {
    expect(dialSegment(0)).toEqual({ start: 45, end: 51 });
    expect(dialSegment(1).start).toBe(54);
    expect(dialSegment(DIAL_SEGMENTS - 1)).toEqual({ start: 306, end: 312 });
    expect(DIAL_END_DEG).toBe(315);
    expect(tickDeg(0)).toBe(45);
    expect(tickDeg(70)).toBe(234);
    expect(tickDeg(150)).toBe(315);
  });

  it("converts TFT angles (0 = 6 o'clock, clockwise) for SVG", () => {
    expect(tftToSvgDeg(0)).toBe(90);
    expect(tftToSvgDeg(90)).toBe(180);
    expect(tftToSvgDeg(180)).toBe(270);
    const bottom = polar(0, 0, 10, 0);
    expect(bottom.x).toBeCloseTo(0);
    expect(bottom.y).toBeCloseTo(10);
    // The spec's portrait arc ends: outer r 78 at 45° lands at about (65, 205).
    const end = polar(120, 150, 78, 45);
    expect(Math.round(end.x)).toBe(65);
    expect(Math.round(end.y)).toBe(205);
  });
});

describe("bar", () => {
  it("uses floor((W − 19) / 20) px cells and trims to 20 cells + 19 gaps", () => {
    expect(barCell(159)).toBe(7);
    expect(barTrim(159)).toBe(159);
    expect(barCell(120)).toBe(5);
    expect(barTrim(120)).toBe(119);
    expect(barTrim(79)).toBe(79);
    expect(barTrim(139)).toBe(139);
  });

  it("places ticks inside the bar and matches the firmware's rounding", () => {
    for (const trim of [79, 119, 139, 159, 219]) {
      for (let p = -10; p <= 120; p++) {
        const x = barTickX(p, trim);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(trim - 2);
        const q = Math.min(100, Math.max(0, p));
        const c = Math.min(trim - 2, Math.max(0, Math.floor((trim * q * 2 + 100) / 200) - 1));
        expect(x).toBe(c);
      }
    }
  });
});

describe("numerals", () => {
  it("encodes 0–9 on segments a..g", () => {
    expect(DIGIT_MASKS[8]).toBe(0x7f);
    expect(DIGIT_MASKS[1]).toBe(0b0000110);
  });

  it("keeps every segment inside the cell with no overlaps, at every CYD and phone size", () => {
    // Phone sizes: the §2 grid's two-digit heights and their 0.75 × three-digit forms.
    const phone = [36, 42, 44, 48, 54, 56, 64, 72, 78, 96, 104];
    for (const h of new Set([...CYD_DIGIT_SIZES, ...phone])) {
      const m = digitMetrics(h);
      const area = new Set<string>();
      m.segments.forEach((r) => {
        expect(r.w).toBeGreaterThan(0);
        expect(r.h).toBeGreaterThan(0);
        expect(r.x + r.w).toBeLessThanOrEqual(m.cell);
        expect(r.y + r.h).toBeLessThanOrEqual(h);
        for (let x = r.x; x < r.x + r.w; x++) {
          for (let y = r.y; y < r.y + r.h; y++) {
            const key = `${x},${y}`;
            expect(area.has(key)).toBe(false);
            area.add(key);
          }
        }
      });
      [...m.pctDots, ...m.plus].forEach((r) => {
        expect(r.x + r.w).toBeLessThanOrEqual(m.pctW);
        expect(r.y + r.h).toBeLessThanOrEqual(m.pctH);
      });
    }
  });

  it("reserves two cells and grows to three for 100–999", () => {
    expect([0, 7, 93, 100, 999, 1500].map(digitCells)).toEqual([2, 2, 2, 3, 3, 3]);
    expect(groupWidth(48, 1)).toBe(groupWidth(48, 2));
    // Integer widths stay within a pixel or two of the spec's continuous widths.
    for (const h of CYD_DIGIT_SIZES) {
      for (const n of [2, 3]) {
        expect(Math.abs(groupWidth(h, n) - groupWidthExact(h, n))).toBeLessThanOrEqual(2);
      }
    }
  });

  it("keeps the slash and the plus inside the suffix cell", () => {
    for (const h of [...CYD_DIGIT_SIZES, 56, 72, 96, 104]) {
      const m = digitMetrics(h);
      const s = m.pctSlash;
      // The stroke reaches w / 2 from its centre line (round caps included), and
      // pixel centres sit on integers, so the cell spans −0.5 … size − 0.5.
      const reach = s.w / 2;
      for (const [x, y] of [[s.x0, s.y0], [s.x1, s.y1]]) {
        expect(x - reach).toBeGreaterThanOrEqual(-0.5);
        expect(x + reach).toBeLessThanOrEqual(m.pctW - 0.5);
        expect(y - reach).toBeGreaterThanOrEqual(-0.5);
        expect(y + reach).toBeLessThanOrEqual(m.pctH - 0.5);
      }
      // Bottom-left to top-right.
      expect(s.y0).toBeGreaterThan(s.y1);
      expect(s.x1).toBeGreaterThan(s.x0);
      const [bar, post] = m.plus;
      expect(bar.w).toBe(post.h);
      expect(bar.h).toBe(post.w);
      // Centred to the nearest pixel.
      expect(Math.abs(post.x + post.w / 2 - bar.w / 2)).toBeLessThanOrEqual(0.5);
    }
  });

  it("guards missing and non-finite readings", () => {
    for (const v of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(digitString(v)).toBe("--");
      expect(digitCells(v)).toBe(2);
      expect(isOverflow(v)).toBe(false);
    }
    expect(digitString(1500)).toBe("999");
    expect(isOverflow(999.4)).toBe(false);
    expect(isOverflow(999.5)).toBe(true);
    expect(digitString(-3)).toBe("0");
  });

  it("lays out readings right-aligned with the right suffix", () => {
    const masks = (v: number | null, min?: number) => digitLayout(v, 48, min).cells.map((c) => c.mask);
    expect(masks(7)).toEqual([0, DIGIT_MASKS[7]]);
    expect(masks(42)).toEqual([DIGIT_MASKS[4], DIGIT_MASKS[2]]);
    expect(masks(100)).toEqual([DIGIT_MASKS[1], DIGIT_MASKS[0], DIGIT_MASKS[0]]);
    expect(masks(1500)).toEqual([DIGIT_MASKS[9], DIGIT_MASKS[9], DIGIT_MASKS[9]]);
    expect(masks(null)).toEqual([MINUS_MASK, MINUS_MASK]);
    expect(masks(Number.NaN, 3)).toEqual([0, MINUS_MASK, MINUS_MASK]);
    expect(masks(7, 3)).toEqual([0, 0, DIGIT_MASKS[7]]);
    expect(digitLayout(42, 48).suffix).toBe(SUFFIX_PCT);
    expect(digitLayout(1500, 48).suffix).toBe(SUFFIX_PLUS);
    expect(digitLayout(null, 48).suffix).toBe(SUFFIX_NONE);
    for (const h of CYD_DIGIT_SIZES) {
      const m = digitMetrics(h);
      for (const v of [7, 100]) {
        const l = digitLayout(v, h);
        expect(l.w).toBe(l.suffixX + m.pctW);
        expect(l.w).toBe(groupWidth(h, l.cells.length));
        expect(l.suffixY + m.pctH).toBe(h);
        l.cells.forEach((c, i) => expect(c.x).toBe(i * (m.cell + m.gap)));
      }
    }
  });

  it("keeps the landscape roster group within 60 px", () => {
    expect(groupWidth(30, 2)).toBeLessThanOrEqual(60);
    expect(groupWidth(24, 3)).toBeLessThanOrEqual(60);
  });
});

describe("chord test", () => {
  it("matches the spec's checked values for the CYD dials", () => {
    const [portrait, landscape] = CYD_DIALS;
    const p2 = chordCheck({ innerR: portrait.ir, cy: portrait.cy, digitCy: portrait.digitCy, h: 48, cells: 2 });
    const p3 = chordCheck({ innerR: portrait.ir, cy: portrait.cy, digitCy: portrait.digitCy, h: 36, cells: 3 });
    const l2 = chordCheck({ innerR: landscape.ir, cy: landscape.cy, digitCy: landscape.digitCy, h: 40, cells: 2 });
    const l3 = chordCheck({ innerR: landscape.ir, cy: landscape.cy, digitCy: landscape.digitCy, h: 32, cells: 3 });
    // The spec's §1 table, to one decimal.
    const chords = [101, 108.5, 79.4, 85.2];
    const needs = [77.6, 82.5, 66, 74.2];
    [p2, p3, l2, l3].forEach((c, i) => {
      expect(Math.abs(c.chord - chords[i])).toBeLessThan(0.1);
      expect(Math.abs(c.need - needs[i])).toBeLessThan(0.1);
    });
    [p2, p3, l2, l3].forEach((c) => expect(c.ok).toBe(true));
  });

  it("passes for every CYD dial with integer group widths too", () => {
    for (const d of CYD_DIALS) {
      for (const [h, cells] of [[d.h2, 2], [d.h3, 3]] as const) {
        const { chord } = chordCheck({ innerR: d.ir, cy: d.cy, digitCy: d.digitCy, h, cells });
        expect(chord).toBeGreaterThanOrEqual(groupWidth(h, cells) + 8);
      }
    }
  });

  it("passes for the phone grid's fixed dials with digits centred on the dial", () => {
    // [outer diameter, inner diameter or undefined (0.83 × outer), two-digit size]
    const dials: [number, number | undefined, number][] = [
      [250, undefined, 96],
      [240, undefined, 72],
      [200, undefined, 64],
      [180, undefined, 56],
      [150, undefined, 44],
      [148, undefined, 44],
      [112, 92, 36],
      [116, 96, 36],
    ];
    for (const [outer, inner, h2] of dials) {
      const innerR = (inner ?? outer * PHONE_INNER_RATIO) / 2;
      const h3 = Math.max(36, 0.75 * h2);
      for (const [h, cells] of [[h2, 2], [h3, 3]] as const) {
        const check = chordCheck({ innerR, cy: 0, digitCy: 0, h, cells });
        expect(check.ok, `dial ${outer} h${h} ${cells} digits: ${check.chord} < ${check.need}`).toBe(true);
      }
    }
  });
});
