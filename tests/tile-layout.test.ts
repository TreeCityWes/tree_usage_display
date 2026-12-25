import { describe, expect, it } from "vitest";
import { barCell, barTrim, chordCheck, digitLayout, polar, tickDeg, TICK_BAR_OVERHANG, TICK_DIAL_OUT } from "@/lib/segments";
import {
  digitHeight,
  dialWindow,
  fallbackVariant,
  feedState,
  fitText,
  gridEntry,
  MAX_ROWS_W,
  maxRowsW,
  MIN_DIGITS,
  MIN_TEXT,
  pctText,
  rowLabelText,
  rowWindows,
  spokenDuration,
  statusItem,
  textWidth,
  textGrowth,
  threeDigitH,
  tileDescription,
  tileLayout,
  windowWord,
  type Box,
  type TileGeom,
} from "@/lib/tile-layout";
import type { DeviceFeed } from "@/lib/types";

/** The spec's fixture: three windows, 999%, an 18-character name, USD and BAL, thresholds at 50 and 100. */
function fixture(id: string, overrides: Partial<DeviceFeed> = {}): DeviceFeed {
  return {
    id,
    n: "ANTIGRAVITY GEMINI", // 18 characters
    u: "usd",
    p: 999,
    lv: "crit",
    g: 0,
    wa: 50,
    ca: 100,
    pd: "$12.40",
    eta: "FULL ~12:40PM",
    w: [
      { k: "5H", u: 999, l: 100, p: 999, lv: "crit", r: 50, d: "$12.40" },
      { k: "W", u: 41, l: 100, p: 41, lv: "ok", r: 6000 },
      { k: "BAL", u: 20, l: 100, p: 80, lv: "warn", r: 0, d: "$8.10" },
    ],
    ...overrides,
  };
}

/** The densest row: a BAL window at 999+ next to the dial's 999+. */
function dense(id: string): DeviceFeed {
  return fixture(id, {
    w: [
      { k: "5H", u: 999, l: 100, p: 1200, lv: "crit", r: 50 },
      { k: "BAL", u: 999, l: 100, p: 1200, lv: "crit", r: 0, d: "$0.00" },
      { k: "W", u: 41, l: 100, p: 41, lv: "ok", r: 6000 },
    ],
  });
}

/** Alternating spec fixtures and dense-row fixtures. */
const roster = (n: number) => Array.from({ length: n }, (_, i) => (i % 2 ? dense(`f${i}`) : fixture(`f${i}`)));

/** A mixed roster: fresh, stale, tracked, one-window and waiting feeds side by side (one shared plan for all). */
const mixed = (n: number) =>
  Array.from({ length: n }, (_, i) => {
    const id = `m${i}`;
    switch (i % 5) {
      case 1:
        return fixture(id, { st: 1 });
      case 2:
        return dense(id);
      case 3:
        return fixture(id, { g: 1, w: [{ k: "W", u: 41, l: 100, p: 41, lv: "ok", r: 6000 }] });
      case 4:
        return fixture(id, { w: [] });
      default:
        return fixture(id);
    }
  });

/** The nominal Pixel 5 content box at a given inset (header 36, footer 22), and its viewport. */
function content(landscape: boolean, inset: number) {
  const vw = landscape ? 851 : 393;
  const vh = landscape ? 393 : 851;
  return { w: vw - 2 * inset, h: vh - 2 * inset - 36 - 22, viewport: { w: vw, h: vh } };
}

const EPS = 0.01;
const inside = (outer: Box, inner: Box) =>
  inner.x >= outer.x - EPS &&
  inner.y >= outer.y - EPS &&
  inner.x + inner.w <= outer.x + outer.w + EPS &&
  inner.y + inner.h <= outer.y + outer.h + EPS;
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;

function siblings(g: TileGeom): [string, Box][] {
  return [
    ["name", g.name],
    ["dial", g.dial.box],
    ["status", g.status],
    ...g.rows.map((row, i) => [`row${i}`, row.box] as [string, Box]),
  ];
}

/** Checks every layout must pass, on or off the table. */
function checkTiles(tiles: TileGeom[], feeds: DeviceFeed[], where: string, landscape?: boolean) {
  expect(tiles, where).toHaveLength(feeds.length);
  for (const g of tiles) {
    const at = `${where}, tile ${g.index}`;
    expect(g.dial.r, at).toBeGreaterThan(0);
    expect(g.dial.ir, at).toBeGreaterThan(0);
    expect(g.digits.h2, at).toBeGreaterThanOrEqual(MIN_DIGITS);
    expect(g.digits.h3, at).toBeGreaterThanOrEqual(MIN_DIGITS);
    // Every box stays inside its tile.
    for (const [label, box] of siblings(g)) expect(inside(g.tile, box), `${label} outside, ${at}`).toBe(true);
    // No sibling boxes overlap.
    const sib = siblings(g);
    for (let a = 0; a < sib.length; a += 1) {
      for (let b = a + 1; b < sib.length; b += 1) {
        expect(overlap(sib[a][1], sib[b][1]), `${sib[a][0]} overlaps ${sib[b][0]}, ${at}`).toBe(false);
      }
    }
    // Inside the dial block: digits and window word, which never overlap.
    expect(inside(g.dial.box, g.digits.box), at).toBe(true);
    expect(inside(g.dial.box, g.word), at).toBe(true);
    expect(overlap(g.digits.box, g.word), at).toBe(false);
    // Text is at least 11 px.
    for (const size of [g.nameSize, g.wordSize, g.statusSize, g.rowLabelSize, g.rowResetSize]) {
      expect(size, at).toBeGreaterThanOrEqual(MIN_TEXT);
    }
    // The chord test, for both digit counts.
    for (const [hh, cells] of [
      [g.digits.h2, 2],
      [g.digits.h3, 3],
    ]) {
      const chord = chordCheck({ innerR: g.dial.ir, cy: g.dial.cy, digitCy: g.digits.cy, h: hh, cells });
      expect(chord.ok, `chord ${chord.chord.toFixed(1)} < ${chord.need.toFixed(1)} (h${hh}), ${at}`).toBe(true);
    }
    // Threshold ticks at 0, 50 (top) and 100 (bottom end): both corners of each 2 px tick's outer end stay in the dial box.
    for (const pct of [0, 50, 100]) {
      const end = polar(g.dial.cx, g.dial.cy, g.dial.r + TICK_DIAL_OUT, tickDeg(pct));
      const ux = (end.x - g.dial.cx) / (g.dial.r + TICK_DIAL_OUT);
      const uy = (end.y - g.dial.cy) / (g.dial.r + TICK_DIAL_OUT);
      for (const side of [-1, 1]) {
        const corner = { x: end.x - uy * side, y: end.y + ux * side, w: 0, h: 0 };
        expect(inside(g.dial.box, corner), `tick ${pct}%, ${at}`).toBe(true);
      }
    }
    // The window word sits in the open bottom gap: below the ring's inner edge at the gap's edges.
    const corner = { x: g.word.w / 2, y: g.word.y - g.dial.cy };
    expect(Math.atan2(corner.x, corner.y), at).toBeLessThan(Math.PI / 4);
    expect(g.word.y, at).toBeGreaterThanOrEqual(g.dial.cy + Math.SQRT1_2 * g.dial.ir - EPS);
    expect(g.word.w, at).toBeLessThanOrEqual(1.2 * g.dial.r - 4 + EPS);
    // Rows: the expected number, each with its parts inside it and apart, a bar of whole cells, and a label that fits.
    const feed = feeds[g.index];
    const others = rowWindows(feed, 8);
    if (g.mode === "table" && landscape !== undefined) {
      expect(g.rows.length, at).toBe(Math.min(others.length, gridEntry(feeds.length, landscape).maxRows));
    }
    g.rows.forEach((row, i) => {
      // The bar's ink includes its threshold ticks, 2 px past both edges.
      const barInk: Box = { x: row.bar.x, y: row.bar.y - TICK_BAR_OVERHANG, w: row.bar.w, h: row.bar.h + 2 * TICK_BAR_OVERHANG };
      expect(inside(row.box, barInk), `row ${i} tick ink, ${at}`).toBe(true);
      expect(overlap(barInk, row.label), `row ${i} ticks reach the label, ${at}`).toBe(false);
      if (row.reset) expect(overlap(barInk, row.reset), `row ${i} ticks reach the reset, ${at}`).toBe(false);
      const parts: Box[] = [row.label, row.bar, ...(row.reset ? [row.reset] : [])];
      for (const part of parts) expect(inside(row.box, part), `row ${i} part, ${at}`).toBe(true);
      for (let a = 0; a < parts.length; a += 1) {
        for (let b = a + 1; b < parts.length; b += 1) expect(overlap(parts[a], parts[b]), `row ${i} parts, ${at}`).toBe(false);
      }
      expect(barTrim(row.bar.w), `row ${i} bar trim, ${at}`).toBeCloseTo(row.bar.w, 6);
      expect(barCell(row.bar.w), `row ${i} bar cells, ${at}`).toBeGreaterThanOrEqual(2);
      const text = rowLabelText(others[i], row.label.w, g.rowLabelSize, g.shortCodes);
      expect(text.fits, `row ${i} label "${text.code} ${text.value}" in ${row.label.w.toFixed(1)}, ${at}`).toBe(true);
      // A wide tile's rows sit beside the dial and are never wider than 220 CSS px (more for one plan alone).
      if (g.variant === "wide") {
        expect(row.box.w, at).toBeLessThanOrEqual(maxRowsW(feeds.length, g.tile.w) + EPS);
        expect(row.box.x, at).toBeGreaterThanOrEqual(g.dial.box.x + g.dial.box.w - EPS);
      }
    });
    // A stale (or tracked or waiting) feed keeps its rows' state-word line.
    if (feedState(feed)) for (const row of g.rows) expect(row.reset, at).toBeDefined();
  }
  // Tiles never overlap each other.
  for (let a = 0; a < tiles.length; a += 1) {
    for (let b = a + 1; b < tiles.length; b += 1) expect(overlap(tiles[a].tile, tiles[b].tile), where).toBe(false);
  }
}

const CASES = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) =>
  [true, false].flatMap((landscape) => [12, 22].map((inset) => ({ n, landscape, inset }))),
);

describe("tileLayout", () => {
  it.each(CASES)("$n feeds, landscape=$landscape, inset $inset: the table's sizes, boxes fit, chord passes", ({ n, landscape, inset }) => {
    const { w, h, viewport } = content(landscape, inset);
    const feeds = roster(n);
    const tiles = tileLayout(n, w, h, feeds, { viewport });
    const where = `${n} ${landscape ? "landscape" : "portrait"} inset ${inset}`;
    checkTiles(tiles, feeds, where, landscape);
    // The same box with mixed states keeps the table too.
    const mix = mixed(n);
    const mixTiles = tileLayout(n, w, h, mix, { viewport });
    checkTiles(mixTiles, mix, `${where} mixed`, landscape);
    for (const g of mixTiles) expect(g.mode, `${where} mixed`).toBe("table");
    // Resets survive wherever the table lists them, at both insets (a dial that must shrink keeps them too).
    const entry = gridEntry(n, landscape);
    for (const g of tiles) expect(g.resets, where).toBe(entry.resets);
    // The name row has at least its full size at the nominal inset, grown at most as far as this count allows.
    const nameSize = entry.variant === "compact" ? 13 : 14;
    if (inset === 12) for (const g of tiles) {
      expect(g.nameSize, where).toBeGreaterThanOrEqual(nameSize);
      expect(g.nameSize, where).toBeLessThanOrEqual(nameSize * textGrowth(n, landscape) + EPS);
    }
    for (const g of tiles) {
      expect(g.mode, where).toBe("table");
      expect(inside({ x: 0, y: 0, w, h }, g.tile), where).toBe(true);
      // The table's sizes hold at both insets: both digit sizes are at least the listed ones, and the dial is the
      // listed one. The one exception is landscape 4 on the 22 px inset, whose 196 px dial box cannot fit a
      // 191.75 px tile: that dial gives up the least it must (1% steps) and keeps its digits.
      if (typeof entry.dial === "number") {
        const room = g.tile.w - 4 - 2 * TICK_DIAL_OUT;
        if (room >= entry.dial) expect(2 * g.dial.r, where).toBeCloseTo(entry.dial, 6);
        else expect(2 * g.dial.r, where).toBeGreaterThanOrEqual(0.99 * room);
        if (inset === 12) expect(room, where).toBeGreaterThanOrEqual(entry.dial);
      }
      expect(g.digits.h2, where).toBeGreaterThanOrEqual(entry.digits);
      expect(g.digits.h3, where).toBeGreaterThanOrEqual(threeDigitH(entry.digits));
      expect(g.digits.h3, where).toBeGreaterThanOrEqual(36);
      expect(g.variant, where).toBe(g.span ? "wide" : entry.variant);
    }
  });

  it("uses the table's sizes on the nominal screen", () => {
    const sizes = (n: number, landscape: boolean) => {
      const { w, h, viewport } = content(landscape, 12);
      const g = tileLayout(n, w, h, roster(n), { viewport })[0];
      return { dial: Math.round(2 * g.dial.r), digits: g.digits.h2, digits3: g.digits.h3, variant: g.variant };
    };
    expect(sizes(1, true)).toEqual({ dial: 259, digits: 104, digits3: 78, variant: "wide" });
    expect(sizes(2, true)).toEqual({ dial: 250, digits: 96, digits3: 72, variant: "wide" });
    expect(sizes(3, true)).toEqual({ dial: 200, digits: 64, digits3: 48, variant: "tall" });
    expect(sizes(4, true)).toEqual({ dial: 180, digits: 56, digits3: 42, variant: "tall" });
    expect(sizes(5, true)).toEqual({ dial: 112, digits: 36, digits3: 36, variant: "wide" });
    expect(sizes(8, true)).toEqual({ dial: 112, digits: 36, digits3: 36, variant: "wide" });
    // min(80vw, 45vh) on the 393×851 viewport.
    expect(sizes(1, false)).toEqual({ dial: 314, digits: 96, digits3: 72, variant: "tall" });
    expect(sizes(2, false)).toEqual({ dial: 240, digits: 72, digits3: 54, variant: "tall" });
    expect(sizes(3, false)).toEqual({ dial: 180, digits: 56, digits3: 42, variant: "wide" });
    expect(sizes(4, false)).toEqual({ dial: 150, digits: 44, digits3: 36, variant: "wide" });
    expect(sizes(6, false)).toEqual({ dial: 148, digits: 44, digits3: 36, variant: "tall" });
    expect(sizes(8, false)).toEqual({ dial: 116, digits: 36, digits3: 36, variant: "compact" });
  });

  it("lets the words of a small roster grow into the empty room, without touching the dial or a label", () => {
    for (const landscape of [true, false]) {
      for (const n of [1, 2, 3]) {
        const { w, h, viewport } = content(landscape, 12);
        const feeds = roster(n);
        const tiles = tileLayout(n, w, h, feeds, { viewport });
        const where = `${n} ${landscape ? "landscape" : "portrait"}`;
        checkTiles(tiles, feeds, where, landscape);
        expect(tiles[0].rowLabelSize, where).toBeGreaterThanOrEqual(12 * 1.2);
        // One size for all, so no plan looks more important than its neighbours.
        expect(new Set(tiles.map((t) => t.nameSize)).size, where).toBe(1);
        // A row that had room for the whole word still has it.
        const row = tiles[0].rows[0];
        expect(rowLabelText({ k: "W", u: 48, l: 100, p: 48, lv: "ok" }, row.label.w, tiles[0].rowLabelSize, false).code, where).toBe("WEEK");
      }
    }
  });

  it("uses the height of a tablet's squarer screen for larger dials, and leaves nothing out of its tile", () => {
    // About 1024x768 at the display's own scale, in both orientations.
    for (const [w, h, landscape] of [[696, 480, true], [496, 640, false]] as const) {
      for (const n of [4, 5, 6, 8]) {
        const feeds = roster(n);
        const tiles = tileLayout(n, w, h, feeds);
        const where = `${w}x${h} ${n}`;
        checkTiles(tiles, feeds, where, landscape);
        for (const g of tiles) expect(inside({ x: 0, y: 0, w, h }, g.tile), where).toBe(true);
        // The dial takes most of the tile's shorter side rather than sitting small in it.
        const { tile, dial } = tiles[0];
        expect(2 * dial.r, where).toBeGreaterThanOrEqual(0.6 * Math.min(tile.w, tile.h));
      }
    }
    expect(2 * tileLayout(8, 696, 480, roster(8))[0].dial.r).toBeGreaterThanOrEqual(112 * 1.2);
  });

  it("gives every tile in a layout the same dial, including the spanned one", () => {
    for (const landscape of [true, false]) {
      for (const n of [5, 7]) {
        const { w, h } = content(landscape, 12);
        const tiles = tileLayout(n, w, h, roster(n));
        const last = tiles[n - 1];
        expect(last.span).toBe(true);
        expect(tiles.filter((t) => t.span)).toHaveLength(1);
        expect(new Set(tiles.map((t) => t.dial.r.toFixed(3))).size).toBe(1);
        expect(new Set(tiles.map((t) => t.digits.h2)).size).toBe(1);
        // The spanned tile is two columns wide and centres its dial and rows as one group.
        expect(last.tile.w).toBeGreaterThan(tiles[0].tile.w * 2);
        const groupL = last.dial.box.x;
        const groupR = Math.max(last.dial.box.x + last.dial.box.w, ...last.rows.map((r) => r.box.x + r.box.w));
        expect(Math.abs(groupL - last.tile.x - (last.tile.x + last.tile.w - groupR))).toBeLessThan(0.5);
      }
    }
  });

  it("drops the reset lines first, then the name row, and brings the resets back when the smaller name makes room", () => {
    const four = (h: number) => tileLayout(4, 827, h, roster(4))[0];
    // Landscape 4 (tall, one row with a reset): the stack is 237 px at full size.
    expect(four(245)).toMatchObject({ mode: "table", resets: true });
    expect(four(245).nameSize).toBeGreaterThanOrEqual(14);
    expect(four(235)).toMatchObject({ mode: "table", resets: false, nameSize: 14 });
    expect(four(225)).toMatchObject({ mode: "table", resets: false, nameSize: 13 });
    for (const g of [four(245), four(235), four(225)]) expect(2 * g.dial.r).toBeCloseTo(180, 6);
    // Landscape 5–6 on the 22 px inset: the dial column needs the smaller name, and then the resets fit beside it.
    const six = tileLayout(6, 807, 291, roster(6));
    expect(six[0]).toMatchObject({ mode: "table", resets: true, nameSize: 13 });
    expect(six[0].rows[0].reset).toBeDefined();
    // Landscape 4 on the 22 px inset: only the dial is too wide, so it shrinks and nothing else is given up.
    const narrow = content(true, 22);
    const tight = tileLayout(4, narrow.w, narrow.h, roster(4), { viewport: narrow.viewport })[0];
    expect(tight).toMatchObject({ mode: "table", resets: true, nameSize: 14 });
    expect(tight.rows[0].reset).toBeDefined();
    expect(tight.scale).toBeGreaterThanOrEqual(0.97 - 1e-9);
    expect(tight.scale).toBeLessThan(1);
    // 7–8 landscape lists no resets, but a state word keeps its line.
    const { w, h } = content(true, 12);
    expect(tileLayout(8, w, h, roster(8))[0].rows[0].reset).toBeUndefined();
    const stale = tileLayout(8, w, h, Array.from({ length: 8 }, (_, i) => fixture(`f${i}`, { st: 1 })));
    expect(stale[0].rows[0].reset).toBeDefined();
  });

  it("grows on a larger screen, keeping the table's proportions and the 220 px row cap", () => {
    const big = tileLayout(4, 1654, 622, roster(4));
    expect(big[0].scale).toBeCloseTo(2);
    expect(big[0].nameSize).toBeGreaterThanOrEqual(28);
    const five = tileLayout(5, 1654, 622, roster(5));
    checkTiles(five, roster(5), "five at 2x");
    expect(five[0]).toMatchObject({ mode: "table" });
    expect(five[0].digits).toMatchObject({ h2: 72, h3: 72 });
    for (const g of five) for (const row of g.rows) expect(row.box.w).toBeLessThanOrEqual(MAX_ROWS_W);
    // One feed on a near-square desktop box: the digits grow with the dial.
    const one = tileLayout(1, 900, 800, roster(1))[0];
    checkTiles([one], roster(1), "one at 900x800");
    expect(one.digits.h2 / (2 * one.dial.r)).toBeGreaterThan(0.3);
    const tall = tileLayout(1, 800, 1700, roster(1), { viewport: { w: 800, h: 1800 } })[0];
    expect(2 * tall.dial.r).toBeCloseTo(640, 6);
    expect(tall.digits.h2).toBeGreaterThan(150);
  });

  it("never leaves the screen empty: off-table fits, then a scrolling grid", () => {
    const empty = tileLayout(0, 800, 300, []);
    expect(empty).toEqual([]);
    expect(tileLayout(3, 0, 300, [fixture("a")])).toEqual([]);
    const fit = tileLayout(8, 500, 300, roster(8));
    checkTiles(fit, roster(8), "8 in 500x300");
    expect(fit[0].mode).toBe("fit");
    for (const g of fit) expect(inside({ x: 0, y: 0, w: 500, h: 300 }, g.tile)).toBe(true);
    const strip = tileLayout(8, 600, 130, roster(8));
    checkTiles(strip, roster(8), "8 in 600x130");
    const waiting = [fixture("w", { w: [] })];
    const short = tileLayout(1, 800, 48, waiting);
    checkTiles(short, waiting, "1 waiting in 800x48");
    expect(short[0].mode).toBe("scroll");
    const tiny = tileLayout(1, 300, 59, roster(1));
    checkTiles(tiny, roster(1), "1 in 300x59");
    const sliver = tileLayout(8, 40, 900, roster(8));
    checkTiles(sliver, roster(8), "8 in 40x900");
  });

  it("lays out every count across a sweep of box sizes", () => {
    for (let w = 60; w <= 1900; w += 137) {
      for (let h = 40; h <= 1000; h += 89) {
        for (const n of [1, 3, 5, 8]) {
          const feeds = roster(n);
          const tiles = tileLayout(n, w, h, feeds);
          checkTiles(tiles, feeds, `${n} in ${w}x${h}`);
          // Only the scrolling grid may run past the box.
          for (const g of tiles) {
            if (g.mode !== "scroll") expect(inside({ x: 0, y: 0, w, h }, g.tile), `${n} in ${w}x${h}, tile ${g.index}`).toBe(true);
          }
        }
      }
    }
  });

  it("follows the spec's variant rule off the table", () => {
    expect(fallbackVariant(300, 200)).toBe("wide");
    expect(fallbackVariant(180, 186)).toBe("compact");
    expect(fallbackVariant(250, 260)).toBe("tall");
  });

  it("keeps the larger digit size through a 999→3→100 tween, so clearing that box erases the old digits", () => {
    const { w, h, viewport } = content(false, 12);
    const g = tileLayout(1, w, h, [fixture("a")], { viewport })[0];
    const during = digitHeight(g, 999, 3);
    expect(during).toBe(g.digits.h3);
    expect(digitHeight(g, 3)).toBe(g.digits.h2);
    expect(digitHeight(g, 3, 100)).toBe(g.digits.h3);
    // The tween group (three cells at the larger size) covers both ends; the commit group fits inside the digit box.
    const tween = digitLayout(3, during, 3);
    const old = digitLayout(999, during, 3);
    expect(tween.w).toBe(old.w);
    for (const value of [999, 3, 100]) {
      const at = digitLayout(value, digitHeight(g, value));
      expect(at.w).toBeLessThanOrEqual(g.digits.box.w + EPS);
      expect(at.h).toBeLessThanOrEqual(g.digits.box.h + EPS);
    }
  });
});

describe("one-feed landscape dial", () => {
  it("keeps the nominal 259 dial on the 22 px inset, where the spec formula alone would give 239", () => {
    const c = content(true, 22);
    const [t] = tileLayout(1, c.w, c.h, [fixture("a")], { viewport: c.viewport });
    expect(t.mode).toBe("table");
    expect(t.dial.r * 2).toBeCloseTo(259, 5);
  });

  it("falls back to the formula on a row too short for the nominal dial", () => {
    const [t] = tileLayout(1, 827, 230, [fixture("a")], { viewport: { w: 851, h: 312 } });
    expect(t.mode).toBe("table");
    expect(t.dial.r * 2).toBeGreaterThanOrEqual(230 - 52 - 0.01);
  });
});

describe("tile content", () => {
  it("picks the worst window for the dial and the next-worst for rows", () => {
    const f = fixture("a");
    expect(dialWindow(f)?.k).toBe("5H");
    expect(rowWindows(f, 3).map((w) => w.k)).toEqual(["BAL", "W"]);
    expect(rowWindows(f, 1).map((w) => w.k)).toEqual(["BAL"]);
  });

  it("fills the status slot in priority order", () => {
    expect(statusItem(fixture("a", { w: [] }))).toEqual({ text: "WAITING", tone: "dim" });
    expect(statusItem(fixture("a", { st: 1 }))).toEqual({ text: "STALE", tone: "dim" });
    expect(statusItem(fixture("a", { g: 1 }))).toEqual({ text: "TRACKED", tone: "dim" });
    expect(statusItem(fixture("a"))).toEqual({ text: "FULL ~12:40PM", tone: "warn" });
    expect(statusItem(fixture("a", { eta: undefined }))).toEqual({ text: "RESET 50M", tone: "dim" });
    const bal = fixture("a", { eta: undefined, pd: "$8.10", w: [{ k: "BAL", u: 20, l: 100, p: 80, lv: "warn", r: 0 }] });
    expect(statusItem(bal)).toEqual({ text: "$8.10 LEFT", tone: "dim" });
    expect(feedState(fixture("a"))).toBeNull();
  });

  it("uses full window words where they fit", () => {
    expect(windowWord("5H", 200)).toBe("5 HOUR");
    expect(windowWord("5H", 20)).toBe("5H");
    expect(windowWord("XYZ", 200)).toBe("XYZ");
  });

  it("fits row labels, keeping the value whole", () => {
    const bal = { k: "BAL", u: 1, l: 1, p: 1200, lv: "crit" as const, r: 0 };
    expect(rowLabelText(bal, 59, 12, true)).toEqual({ code: "BAL", value: "999+", fits: true });
    expect(rowLabelText({ ...bal, k: "5H", p: 41 }, 200, 12, false)).toMatchObject({ code: "5 HOUR", value: "41%" });
    expect(rowLabelText({ ...bal, k: "5H", p: 41 }, 60, 12, false)).toMatchObject({ code: "5H", fits: true });
    expect(rowLabelText(bal, 40, 12, true).fits).toBe(false);
    expect(textWidth("999+", 12, 0)).toBeCloseTo(28.8);
  });

  it("describes a tile in words, with every window and its level", () => {
    const text = tileDescription(fixture("a"));
    expect(text).toBe(
      "ANTIGRAVITY GEMINI. 5 HOUR 999 percent, critical, resets in 50 minutes. FULL ~12:40PM. $12.40 spent. BALANCE 80 percent, warning, $8.10 left. WEEK 41 percent, ok, resets in 4 days 4 hours",
    );
    expect(spokenDuration(1)).toBe("1 minute");
    expect(spokenDuration(60)).toBe("1 hour");
    expect(spokenDuration(134)).toBe("2 hours 14 minutes");
    expect(spokenDuration(1440)).toBe("1 day");
    expect(spokenDuration(Number.NaN)).toBe("0 minutes");
    expect(tileDescription(dense("b"))).toContain("5 HOUR over 999 percent, critical");
    expect(tileDescription(fixture("c", { st: 1 }))).toMatch(/^ANTIGRAVITY GEMINI\. stale\. 5 HOUR/);
    expect(tileDescription(fixture("d", { w: [] }))).toBe("ANTIGRAVITY GEMINI: waiting for first reading");
  });

  it("prints row values and fits names", () => {
    expect(pctText(93.4)).toBe("93%");
    expect(pctText(1200)).toBe("999+");
    expect(pctText(Number.NaN)).toBe("0%");
    expect(fitText("ANTIGRAVITY GEMINI", 1000, 14)).toBe("ANTIGRAVITY GEMINI");
    const cut = fitText("ANTIGRAVITY GEMINI", 100, 14);
    expect(cut.endsWith("…")).toBe(true);
    expect(cut.length).toBeLessThan(18);
  });

  it("applies the phone three-digit rule", () => {
    expect(threeDigitH(96)).toBe(72);
    expect(threeDigitH(44)).toBe(36);
    expect(threeDigitH(36)).toBe(36);
    expect(threeDigitH(30)).toBe(30);
    expect(gridEntry(20, true)).toEqual(gridEntry(8, true));
  });
});
