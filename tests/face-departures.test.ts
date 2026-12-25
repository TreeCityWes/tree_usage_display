import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeparturesFace, DeparturesSingleView } from "@/components/faces/departures";
import { plateInk } from "@/components/faces/meridian-tessera-shared";
import type { FaceProps } from "@/components/faces/types";
import { contrastRatio } from "@/lib/contrast";
import {
  asides,
  boardPlan,
  boardSingle,
  boardStatus,
  clockShare,
  DIGIT_DRUM,
  DRUM,
  etaPrinted,
  flipPath,
  MAX_FLIPS,
  pctCells,
  RESET_CELLS,
  resetText,
  routeCaption,
  runWidth,
  STATUS_CELLS,
  toCells,
  type BoardRow,
  type FlapRun,
} from "@/lib/faces/departures-layout";
import { faceColorways } from "@/lib/theme";
import type { Box } from "@/lib/tile-layout";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

const win = (k: string, p: number, lv: AlertLevel = "ok", r?: number, d?: string): DeviceWindow => ({ k, u: p, l: 100, p, lv, ...(r === undefined ? {} : { r }), ...(d ? { d } : {}) });
const idleWin = (k: string): DeviceWindow => ({ k, u: 0, l: 100, p: 0, lv: "ok", i: 1 });
const feed = (id: string, w: DeviceWindow[], extra: Partial<DeviceFeed> = {}): DeviceFeed => {
  const worst = w.filter((x) => x.i !== 1).sort((a, b) => b.p - a.p)[0];
  return { id, n: id.toUpperCase(), u: "pct", p: worst?.p ?? 0, lv: worst?.lv ?? "ok", g: 0, wa: 70, ca: 90, w, ...extra };
};

const LIVE = feed("claude", [win("5H", 62, "ok", 134), win("W", 41, "ok", 4000)]);
const WAITING = feed("zai", []);
const GHOST = feed("cursor", [win("M", 81, "warn", 20000)], { g: 1 });
const STALE = feed("kimi", [win("W", 100, "crit", 0)], { st: 1 });
const FEEDS: DeviceFeed[] = [
  LIVE,
  feed("codex", [win("W", 94, "crit", 1500), win("5H", 18, "ok", 80)], { eta: "FULL ~9:10AM" }),
  feed("openai", [win("BAL", 48, "ok", undefined, "$24.10")], { u: "usd", pd: "$24.10" }),
  feed("a-plan-with-a-very-long-name-indeed", [win("5H", 140, "crit", 30), win("W", 1250, "crit", 400), win("M", 0)], { eta: "FULL NOW" }),
  WAITING,
  feed("grok-sub", [idleWin("5H"), idleWin("W")]),
  GHOST,
  STALE,
];
const SIZES: [number, number][] = [
  [820, 311],
  [612, 283],
  [366, 765],
  [1400, 900],
];
const SPECS = faceColorways("departures");
const SNAP = { snap: true, selfTest: false, startAt: null };

const render = (feeds: DeviceFeed[], width: number, height: number, extra: Partial<FaceProps> = {}) =>
  renderToStaticMarkup(createElement(DeparturesFace, { feeds, spec: SPECS[0], width, height, offline: false, ambient: "static", motion: SNAP, fontEpoch: 0, ...extra }));
const single = (f: DeviceFeed, width: number, height: number, extra: Partial<Parameters<typeof DeparturesSingleView>[0]> = {}) =>
  renderToStaticMarkup(createElement(DeparturesSingleView, { feed: f, spec: SPECS[0], width, height, offline: false, snap: true, startAt: null, ...extra }));

const runBox = (r: FlapRun): Box => ({ x: r.x, y: r.y, w: runWidth(r), h: r.h });
const overlap = (a: Box, b: Box) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;

function expectRowFits(r: BoardRow, tag: string) {
  const parts: [string, Box][] = [
    ["pct", runBox(r.pct)],
    ["name", runBox(r.name)],
    ["reset", runBox(r.reset)],
    ["status", runBox(r.status)],
    ["mark", { x: r.mark.x - r.mark.size / 2, y: r.mark.y - r.mark.size / 2, w: r.mark.size, h: r.mark.size }],
  ];
  if (r.window) parts.push(["window", runBox(r.window)]);
  if (r.route) parts.push(["route", r.route]);
  parts.forEach(([name, b], i) => {
    expect(b.x >= -0.01 && b.y >= -0.01 && b.x + b.w <= r.box.w + 0.5 && b.y + b.h <= r.box.h + 0.5, `${tag} ${name} ${JSON.stringify(b)} in ${r.box.w}x${r.box.h}`).toBe(true);
    for (const [other, o] of parts.slice(i + 1)) expect(overlap(b, o), `${tag} ${name}/${other}`).toBe(false);
  });
  // The percent is the largest thing on the row.
  for (const f of [r.name, r.reset, r.status]) expect(r.pct.h, tag).toBeGreaterThan(f.h);
}

describe("departures drums", () => {
  it("turns forward only, ends on the target, and never takes more than the maximum", () => {
    expect(flipPath("5", "5", DIGIT_DRUM)).toEqual([]);
    expect(flipPath("5", "7", DIGIT_DRUM)).toEqual(["6", "7"]);
    expect(flipPath("9", "1", DIGIT_DRUM)).toEqual(["-", " ", "0", "1"]);
    expect(flipPath("A", "Z")).toEqual(["W", "X", "Y", "Z"]);
    for (const from of DRUM) {
      for (const to of DRUM) {
        const path = flipPath(from, to);
        if (from === to) expect(path).toEqual([]);
        else {
          expect(path.at(-1)).toBe(to);
          expect(path.length).toBeLessThanOrEqual(MAX_FLIPS);
          expect(path).not.toContain(from);
        }
      }
    }
    expect(flipPath("A", "?")).toEqual(["?"]);
    expect(flipPath("?", "B").at(-1)).toBe("B");
  });

  it("fits text to the cells with characters the drum has", () => {
    expect(toCells("Claude", 8)).toBe("CLAUDE  ");
    expect(toCells("7", 3, "right")).toBe("  7");
    expect(toCells("Anthropic Admin", 8)).toBe("ANTHROP…");
    expect(toCells("café_1", 8)).toBe("CAF -1  ");
    expect(toCells("x", 0)).toBe("");
    for (const f of FEEDS) for (const c of toCells(f.n, 14)) expect(DRUM).toContain(c);
  });
});

describe("departures words", () => {
  it("gives each level and state its own word and shape", () => {
    const at = (p: number, lv: AlertLevel) => {
      const w = win("W", p, lv, 60);
      const s = boardStatus(feed("x", [w]), w, false);
      return [s.word, s.mark, s.tone];
    };
    expect(at(20, "ok")).toEqual(["ON TIME", "disc", "ok"]);
    expect(at(80, "warn")).toEqual(["BUSY", "triangle", "warn"]);
    expect(at(95, "crit")).toEqual(["LAST CALL", "diamond", "crit"]);
    expect(at(100, "crit")).toEqual(["CLOSED", "barred", "crit"]);
    expect(boardStatus(WAITING, null, false).word).toBe("WAITING");
    expect(boardStatus(STALE, STALE.w[0], false).word).toBe("STALE");
    expect(boardStatus(GHOST, GHOST.w[0], false).word).toBe("TRACKED");
    expect(boardStatus(FEEDS[5], FEEDS[5].w[0], false).word).toBe("IDLE");
    const lost = boardStatus(LIVE, LIVE.w[0], true);
    expect(lost).toEqual({ word: "NO LINK", mark: "ring", tone: "quiet" });
    for (const word of ["ON TIME", "BUSY", "LAST CALL", "CLOSED", "WAITING", "STALE", "TRACKED", "IDLE", "NO LINK"]) expect(word.length).toBeLessThanOrEqual(STATUS_CELLS);
  });

  it("prints the percent in three cells", () => {
    expect(pctCells(win("W", 0))).toBe("  0");
    expect(pctCells(win("W", 100))).toBe("100");
    expect(pctCells(win("W", 1250))).toBe("999");
    expect(pctCells(win("W", Number.NaN))).toBe("  0");
    expect(pctCells(idleWin("W"))).toBe(" --");
    expect(pctCells(null)).toBe(" --");
  });

  it("fits the reset, or the money left, in its cells", () => {
    expect(resetText(win("5H", 1, "ok", 134))).toBe("2H 14M");
    expect(resetText(win("BAL", 1, "ok", undefined, "$24.10"))).toBe("$24.10");
    expect(resetText(win("BAL", 1, "ok", undefined, "$1234.56"))).toBe("$1234");
    expect(resetText(win("BAL", 1))).toBe("");
    expect(resetText(null)).toBe("");
    for (const r of [0, 1, 59, 60, 1439, 1440, 20000, 43200]) expect(resetText(win("M", 1, "ok", r)).length).toBeLessThanOrEqual(RESET_CELLS);
  });

  it("prints only the asides and projections that fit", () => {
    expect(asides(FEEDS[3], 400, 13)).toHaveLength(2);
    expect(asides(FEEDS[3], 10, 13)).toHaveLength(0);
    expect(etaPrinted(FEEDS[1], 400, 13)).toBe("Full at about 9:10AM");
    expect(etaPrinted(FEEDS[1], 20, 13)).toBe("");
    expect(etaPrinted({ ...FEEDS[1], st: 1 }, 400, 13)).toBe("");
    expect(routeCaption(LIVE, LIVE.w[0], 400, 14)).toBe("38% left, 7 points ahead of pace");
    expect(routeCaption(LIVE, LIVE.w[0], 200, 14)).toBe("38% left, 7 ahead of pace");
    expect(routeCaption(LIVE, LIVE.w[0], 80, 14)).toBe("38% left");
    expect(clockShare(win("5H", 1, "ok", 150))).toBeCloseTo(0.5);
  });
});

describe("departures layout", () => {
  it("keeps every row's parts inside it and apart, 1 to 8 feeds", () => {
    for (const [w, h] of SIZES) {
      for (let n = 1; n <= 8; n += 1) {
        for (const longest of [6, 14, 30]) {
          const plan = boardPlan(n, w, h, longest);
          expect(plan.rows).toHaveLength(n);
          plan.rows.forEach((r, i) => {
            expect(r.box.x + r.box.w).toBeLessThanOrEqual(w + 0.01);
            expect(r.box.y + r.box.h).toBeLessThanOrEqual(h + 0.01);
            expectRowFits(r, `${n} feeds ${w}x${h} name ${longest} row ${i}`);
          });
        }
      }
    }
    expect(boardPlan(0, 820, 311).rows).toEqual([]);
    expect(boardPlan(3, 0, 0).rows).toEqual([]);
  });

  it("uses the captioned list for three or four feeds on a wide screen", () => {
    expect(boardPlan(3, 820, 311).mode).toBe("list");
    expect(boardPlan(4, 820, 311).captions?.items.map((c) => c.text)).toEqual(["Used", "Plan", "Window", "Resets in", "Status"]);
    expect(boardPlan(5, 820, 311).mode).toBe("block");
    expect(boardPlan(3, 366, 765).mode).toBe("block");
  });

  it("gives every window of the single view a route line and room", () => {
    for (const [w, h] of SIZES) {
      for (let n = 1; n <= 3; n += 1) {
        const L = boardSingle(n, w, h, 11);
        expect(L.rows).toHaveLength(n);
        expect(L.head.name.x + runWidth(L.head.name)).toBeLessThanOrEqual(w);
        L.rows.forEach((r, i) => {
          expect(r.box.y).toBeGreaterThanOrEqual(L.head.h - 0.01);
          expect(r.box.y + r.box.h).toBeLessThanOrEqual(h + 0.01);
          expectRowFits(r, `single ${n} ${w}x${h} row ${i}`);
          expect(r.route, `single ${n} ${w}x${h}`).not.toBeNull();
        });
      }
    }
  });
});

describe("departures face", () => {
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
    expect(render([LIVE], 820, 311)).not.toContain("Tap to go back");
    expect(single(LIVE, 820, 311, { onClose: () => {} })).toContain("Tap to go back to all feeds");
    expect(render([], 820, 311)).not.toMatch(/NaN|undefined/);
  });

  it("keeps the flap characters at 4.5:1 or better on their plates", () => {
    for (const spec of SPECS) for (const c of [spec.text, spec.dim, spec.glow, spec.warn, spec.crit]) expect(contrastRatio(plateInk(spec, c), spec.panel), `${c} in ${spec.key}`).toBeGreaterThanOrEqual(4.5);
  });
});
