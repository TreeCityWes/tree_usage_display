import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CanopyFace, CanopySingleView } from "@/components/faces/canopy";
import type { FaceProps } from "@/components/faces/types";
import { contrastRatio } from "@/lib/contrast";
import { canopyCell, canopyPlan, canopyRows, canopySingle, headNote, leafTones, numberEm, numberText, DIGIT_H, rosterLines, singleLines, sunPoint, sunPosition, type CanopyCell } from "@/lib/faces/canopy-layout";
import { bandUp, growTree, LEAF_BANDS, LEAF_TONES, speciesFor, TREE_SPECIES } from "@/lib/faces/canopy-trees";
import { faceColorways } from "@/lib/theme";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

const win = (k: string, p: number, lv: AlertLevel = "ok", r?: number, d?: string): DeviceWindow => ({ k, u: p, l: 100, p, lv, ...(r === undefined ? {} : { r }), ...(d ? { d } : {}) });
const idleWin = (k: string): DeviceWindow => ({ k, u: 0, l: 100, p: 0, lv: "ok", i: 1 });
const feed = (id: string, w: DeviceWindow[], extra: Partial<DeviceFeed> = {}): DeviceFeed => {
  const worst = w.filter((x) => x.i !== 1).sort((a, b) => b.p - a.p)[0];
  return { id, n: id.toUpperCase(), u: "pct", p: worst?.p ?? 0, lv: worst?.lv ?? "ok", g: 0, wa: 70, ca: 90, w, ...extra };
};

const FEEDS: DeviceFeed[] = [
  feed("claude", [win("5H", 62, "ok", 134), win("W", 41, "ok", 4000)]),
  feed("codex", [win("W", 94, "crit", 1500), win("5H", 18, "ok", 80)], { eta: "FULL ~9:10AM" }),
  feed("openai", [win("BAL", 48, "ok", undefined, "$24.10")], { u: "usd", pd: "$24.10" }),
  feed("a-plan-with-a-very-long-name-indeed", [win("5H", 140, "crit", 30), win("W", 1250, "crit", 400), win("M", 0)], { eta: "FULL NOW" }),
  feed("zai", []),
  feed("grok-sub", [idleWin("5H"), idleWin("W")]),
  feed("cursor", [win("M", 81, "warn", 20000)], { g: 1 }),
  feed("kimi", [win("W", 100, "crit", 0)], { st: 1, age: 200 }),
];
const SIZES: [number, number][] = [
  [820, 311],
  [612, 283],
  [366, 765],
  [320, 200],
  [1400, 900],
];
const SPECS = faceColorways("canopy");
const SNAP = { snap: true, selfTest: false, startAt: null };

const render = (feeds: DeviceFeed[], width: number, height: number, extra: Partial<FaceProps> = {}) =>
  renderToStaticMarkup(createElement(CanopyFace, { feeds, spec: SPECS[0], width, height, offline: false, ambient: "static", motion: SNAP, fontEpoch: 0, ...extra }));
const single = (f: DeviceFeed, width: number, height: number, extra: Partial<Parameters<typeof CanopySingleView>[0]> = {}) =>
  renderToStaticMarkup(createElement(CanopySingleView, { feed: f, spec: SPECS[0], width, height, offline: false, ambient: "static", snap: true, ...extra }));

function expectCellFits(c: CanopyCell, tag: string) {
  const { w, h } = c.box;
  expect(c.ground, tag).toBeLessThan(h);
  expect(c.tree.h, tag).toBeGreaterThan(14);
  // The sun and the crown stay under the top edge and inside the sides.
  expect(c.ground - c.arc.ry - c.arc.sun, tag).toBeGreaterThanOrEqual(-0.01);
  expect(c.arc.cx - c.arc.rx - c.arc.sun, tag).toBeGreaterThanOrEqual(-0.01);
  expect(c.arc.cx + c.arc.rx + c.arc.sun, tag).toBeLessThanOrEqual(w + 0.01);
  expect(c.tree.h, tag).toBeLessThanOrEqual(c.arc.ry + 0.01);
  // The number is the largest text, and the last line ends inside the cell.
  expect(c.number.size, tag).toBeGreaterThan(c.title.size);
  expect(c.number.y, tag).toBeLessThanOrEqual(h);
  expect(c.number.y - c.number.size * DIGIT_H, tag).toBeGreaterThanOrEqual(-0.01);
  expect(c.text.y + c.text.pitch * (c.text.lines - 1), tag).toBeLessThanOrEqual(h + 0.01);
  if (c.anchor === "start") {
    expect(c.number.x + c.number.w, tag).toBeLessThanOrEqual(w + 0.01);
    expect(c.text.x + c.text.w, tag).toBeLessThanOrEqual(w + 0.01);
  }
  if (c.mode === "beside") expect(c.text.x, tag).toBeGreaterThanOrEqual(c.number.x + numberEm("88") * c.number.size);
}

describe("canopy trees", () => {
  it("grows the same tree for the same feed, and different trees for different feeds", () => {
    const a = growTree("claude", 0.8, 240, 0.3);
    expect(growTree("claude", 0.8, 240, 0.3)).toEqual(a);
    expect(growTree("codex", 0.8, 240, 0.3).wood).not.toBe(a.wood);
    expect(growTree("claude#1", 0.8, 240, 0.3).wood).not.toBe(a.wood);
    expect(speciesFor("claude#1")).toBe(speciesFor("claude"));
  });

  it("draws finite wood, leaves and litter in every band, at any aspect", () => {
    const seeds = ["claude", "claude-fable", "codex", "grok-sub", "cursor", "openai", "antigravity", "opencode", "kimi", "zai", "x", "", "unknown-feed"];
    for (const id of seeds) {
      for (const aspect of [0, 0.35, 1, 3]) {
        const t = growTree(id, aspect, 160, 0);
        expect(TREE_SPECIES).toContain(t.species);
        expect(t.leaves).toHaveLength(LEAF_TONES);
        for (let b = 0; b < LEAF_BANDS; b += 1) {
          expect(t.leaves.some((tone) => tone[b].length > 0), `${id} band ${b}`).toBe(true);
          expect(t.litter[b].length).toBeGreaterThan(0);
        }
        expect(t.wood.length).toBeGreaterThan(100);
        expect(t.wood + t.leaves.flat().join("") + t.litter.join("")).not.toMatch(/NaN|Infinity|undefined/);
      }
    }
  });

  it("drops leaves in proportion to use: full at 0, bare at 100", () => {
    const up = (p: number) => Array.from({ length: LEAF_BANDS }, (_, b) => bandUp(b, p)).filter(Boolean).length;
    expect(up(0)).toBe(LEAF_BANDS);
    expect(up(50)).toBe(LEAF_BANDS / 2);
    expect(up(99)).toBe(1);
    expect(up(100)).toBe(0);
    expect(up(1250)).toBe(0);
    for (let p = 1; p <= 100; p += 1) expect(up(p)).toBeLessThanOrEqual(up(p - 1));
  });
});

describe("canopy layout", () => {
  it("puts one row on a wide screen and terraces on a tall one", () => {
    expect(canopyRows(8, 820, 311)).toEqual([8]);
    expect(canopyRows(3, 366, 765)).toEqual([1, 1, 1]);
    expect(canopyRows(8, 366, 765)).toEqual([2, 2, 2, 2]);
    expect(canopyRows(0, 820, 311)).toEqual([]);
    expect(canopyRows(Number.NaN, 820, 311)).toEqual([]);
    for (let n = 1; n <= 8; n += 1) for (const [w, h] of SIZES) expect(canopyRows(n, w, h).reduce((a, b) => a + b, 0)).toBe(n);
  });

  it("keeps every part inside its cell, and the cells apart", () => {
    for (const [w, h] of SIZES) {
      for (let n = 1; n <= 8; n += 1) {
        const { cells } = canopyPlan(n, w, h, 2);
        expect(cells).toHaveLength(n);
        cells.forEach((c, i) => {
          const tag = `${n} feeds ${w}x${h} cell ${i}`;
          expect(c.box.x, tag).toBeGreaterThanOrEqual(-0.01);
          expect(c.box.x + c.box.w, tag).toBeLessThanOrEqual(w + 0.01);
          expect(c.box.y + c.box.h, tag).toBeLessThanOrEqual(h + 0.01);
          expectCellFits(c, tag);
          const next = cells[i + 1];
          if (next) expect(next.box.x >= c.box.x + c.box.w - 0.01 || next.box.y >= c.box.y + c.box.h - 0.01, tag).toBe(true);
        });
      }
      for (let n = 1; n <= 3; n += 1) canopySingle(n, w, h, 3).cells.forEach((c, i) => expectCellFits(c, `single ${n} ${w}x${h} ${i}`));
    }
  });

  it("moves the sun from the left horizon to the right as the window passes", () => {
    const { arc, ground } = canopyCell({ x: 0, y: 0, w: 100, h: 300 }, 2, false);
    expect(sunPoint(arc, ground, 0).x).toBeCloseTo(arc.cx - arc.rx);
    expect(sunPoint(arc, ground, 0.5).y).toBeCloseTo(ground - arc.ry);
    expect(sunPoint(arc, ground, 1).x).toBeCloseTo(arc.cx + arc.rx);
    expect(sunPosition(win("5H", 10, "ok", 300))).toBeCloseTo(0);
    expect(sunPosition(win("5H", 10, "ok", 0))).toBeCloseTo(1);
    expect(sunPosition(win("M", 10, "ok", 15 * 1440))).toBeCloseTo(0.5);
    expect(sunPosition(win("BAL", 10))).toBeNull();
    expect(sunPosition(null)).toBeNull();
  });
});

describe("canopy words", () => {
  it("always prints the plain number", () => {
    expect(numberText(win("W", 0))).toEqual({ text: "0", sign: true });
    expect(numberText(win("W", 100))).toEqual({ text: "100", sign: true });
    expect(numberText(idleWin("W"))).toEqual({ text: "idle", sign: false });
    expect(numberText(null)).toEqual({ text: "--", sign: false });
  });

  it("says what is left, when it resets, and the money for a balance", () => {
    const texts = (w: DeviceWindow) => singleLines(FEEDS[0], w, 400, 14).lines.map((l) => l.text);
    expect(texts(win("5H", 62, "ok", 134)).slice(0, 2)).toEqual(["38% left", "Resets in 2h 14m"]);
    expect(texts(win("W", 100, "crit", 60))[0]).toBe("Nothing left");
    expect(texts(win("W", 140, "crit", 60))[0]).toBe("40% over the limit");
    expect(texts(win("BAL", 48, "ok", undefined, "$24.10"))).toEqual(["$24.10 left"]);
    expect(singleLines(FEEDS[4], null, 400, 14).title).toBe("No reading yet");
  });

  it("names the state of a feed that is not live", () => {
    expect(rosterLines(FEEDS[4], 200, 12).first.text).toBe("Waiting");
    expect(rosterLines(FEEDS[6], 200, 12).first.text).toBe("Tracked only");
    expect(rosterLines(FEEDS[7], 200, 12).first.text).toBe("Stale, 3h old");
    expect(headNote(FEEDS[0], true, 400, 14).text).toBe("Last reading, link lost");
    expect(headNote(FEEDS[5], false, 400, 14).text).toBe("Idle");
  });
});

describe("canopy face", () => {
  it("renders every state at every size and colorway without bad numbers", () => {
    expect(SPECS.length).toBeGreaterThanOrEqual(3);
    for (const [w, h] of SIZES) {
      for (const spec of SPECS) {
        for (const offline of [false, true]) {
          const html = render(FEEDS, w, h, { spec, offline });
          expect(html).not.toMatch(/NaN|undefined|Infinity/);
          expect(html.match(/<button/g)).toHaveLength(FEEDS.length);
        }
        for (const f of FEEDS) expect(single(f, w, h, { spec })).not.toMatch(/NaN|undefined|Infinity/);
      }
    }
  });

  it("opens straight into the single view for one feed, and offers a way back from a tap", () => {
    expect(render([FEEDS[0]], 820, 311)).not.toContain("Tap to go back");
    expect(single(FEEDS[0], 820, 311, { onClose: () => {} })).toContain("Tap to go back to all feeds");
    expect(render([], 820, 311)).not.toMatch(/NaN|undefined/);
  });

  it("says in the label that a cached reading is cached", () => {
    expect(render(FEEDS, 820, 311, { offline: true })).toContain("link lost");
    expect(render(FEEDS, 820, 311)).not.toContain("link lost");
  });

  it("animates nothing when snapped", () => {
    const html = render(FEEDS, 820, 311);
    expect(html).not.toMatch(/transition:[^;"]*\d+ms/);
    expect(html).not.toMatch(/animation:/);
  });

  it("keeps all its text at 4.5:1 or better on the sky", () => {
    for (const spec of SPECS) {
      for (const html of [render(FEEDS, 820, 311, { spec }), ...FEEDS.map((f) => single(f, 820, 311, { spec }))]) {
        const inks = [...html.matchAll(/<t(?:ext|span)[^>]*fill="(#[0-9a-fA-F]{6})"/g)].map((m) => m[1]);
        expect(inks.length).toBeGreaterThan(0);
        for (const ink of new Set(inks)) expect(contrastRatio(ink, spec.bg), `${ink} in ${spec.key}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("derives three distinct leaf tones from the season's colour", () => {
    for (const spec of SPECS) for (const c of [spec.glow, spec.warn, spec.crit]) expect(new Set(leafTones(spec, c)).size).toBe(3);
  });
});
