import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CYD_FACE_PREVIEWS } from "@/components/cyd-faces";
import { cydFaceBox, cydFaceHit, type CydRect } from "@/lib/cyd-face";
import { canopyCell, drawCanopy } from "@/lib/cyd-faces/canopy";
import { boardRow, boardTexts, drawDepartures, flapsMs } from "@/lib/cyd-faces/departures";
import { drawFlood } from "@/lib/cyd-faces/flood";
import * as glyphs from "@/lib/cyd-faces/glyphs";
import { CydScene, inkColor, kitFeed, type KitFeed } from "@/lib/cyd-faces/kit";
import { drawNumerals, numeralsPlan, numeralsStage } from "@/lib/cyd-faces/numerals";
import { dialWindow } from "@/lib/roster-layout";
import { screenAtTap } from "@/lib/cyd-screen";
import { COLORWAYS, THEME_PRESETS, THEME_ROLES, unlitColor, type ThemeSpec } from "@/lib/theme";
import type { DeviceFeed, DevicePayload } from "@/lib/types";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string): string[] => readFileSync(path.join(root, file), "utf8").replace(/\r/g, "").split("\n");

// The firmware tests read the same scenes and print the same tables.
type SceneSpec = { name: string; link: boolean; day: boolean; dump: boolean; feeds: KitFeed[] };
const feedsById = new Map<string, KitFeed>();
const scenes: SceneSpec[] = [];
const turns: [string, string, number][] = [];
for (const line of read("firmware/tests/golden/face_scenes.txt")) {
  const p = line.slice(line.indexOf(" ") + 1).split("|");
  if (line.startsWith("feed ")) {
    const w = p[7]
      ? p[7].split(" ").map((s) => {
          const v = s.split(",");
          return { k: v[0], pct: Number(v[1]), lv: Number(v[2]), resetMin: Number(v[3]), idle: v[4] === "1", disp: v[5] };
        })
      : [];
    const [eta, ol = "0", em = "-1"] = p[6].split(",");
    feedsById.set(p[0], { name: p[1], state: Number(p[2]), wa: Number(p[3]), ca: Number(p[4]), pd: p[5], eta, ol: Number(ol), em: Number(em), dial: dialWindow(w), w });
  } else if (line.startsWith("scene ")) {
    const dump = p[0].startsWith("*");
    scenes.push({ name: p[0].slice(dump ? 1 : 0), link: p[1] !== "0", day: p[1] === "L", dump, feeds: p[2].split(" ").map((id) => feedsById.get(id)!) });
  } else if (line.startsWith("turn ")) turns.push([p[0], p[1], Number(p[2])]);
}
const scene = (name: string): SceneSpec => scenes.find((s) => s.name === name)!;

function summary(d: CydScene): string {
  let h = 2166136261;
  for (const p of d.prims) for (const v of p) h = Math.imul(h ^ v, 16777619);
  return `${d.prims.length} ${(h >>> 0).toString(16).padStart(8, "0")}`;
}

const DRAW: Record<string, (d: CydScene, box: CydRect, feeds: readonly KitFeed[]) => void> = {
  canopy: drawCanopy,
  departures: (d, box, feeds) => drawDepartures(d, box, feeds),
  numerals: drawNumerals,
  flood: drawFlood,
};

function table(face: string): string[] {
  const out: string[] = [];
  for (const land of [false, true]) {
    for (const s of scenes) {
      const d = new CydScene(s.link, s.day);
      DRAW[face](d, cydFaceBox(land), s.feeds);
      out.push(`${s.name} ${land ? "land" : "port"}: ${summary(d)}`);
      if (s.dump) out.push(...d.prims.map((p) => p.join(" ")));
    }
  }
  if (face !== "departures") return out;
  for (const [from, to, ms] of turns) {
    for (const land of [false, true]) {
      const a = scene(from);
      const b = scene(to);
      const box = cydFaceBox(land);
      const d = new CydScene(b.link, b.day);
      drawDepartures(d, box, b.feeds, { was: boardTexts(box, a.feeds, a.link), ms });
      out.push(`turn ${from} ${to} ${ms} ${land ? "land" : "port"}: ${summary(d)}`);
    }
  }
  return out;
}

describe.each(["canopy", "departures", "numerals", "flood"])("%s on the CYD", (face) => {
  it("draws the rectangles the firmware draws", () => {
    const golden = read(`firmware/tests/golden/face_${face}.txt`).filter((l) => l && !l.startsWith("#"));
    expect(table(face)).toEqual(golden);
  });

  const device: DeviceFeed[] = [
    { id: "a", n: "Claude", u: "%", p: 93, lv: "crit", g: 0, wa: 70, ca: 90, eta: "OUT ~3:40PM", w: [{ k: "5H", u: 93, l: 100, p: 93, lv: "crit", r: 60 }] },
    { id: "b", n: "OPENAI API", u: "usd", p: 71, lv: "warn", g: 0, wa: 70, ca: 90, pd: "$184.08", w: [{ k: "BAL", u: 71, l: 100, p: 71, lv: "warn", r: Number.NaN, d: "$184.08" }] },
    { id: "c", n: "KIMI", u: "%", p: 0, lv: "ok", g: 0, wa: 70, ca: 90, w: [] },
    { id: "d", n: "GROK", u: "%", p: 12, lv: "ok", g: 1, wa: 70, ca: 90, w: [{ k: "W", u: 12, l: 100, p: 12, lv: "ok", r: 900 }] },
  ] as DeviceFeed[];
  const specs: ThemeSpec[] = [...THEME_PRESETS.slice(0, 1), ...COLORWAYS];
  const Preview = CYD_FACE_PREVIEWS[face]!;
  const fills = (spec: ThemeSpec, offline: boolean) =>
    new Set([...renderToStaticMarkup(createElement(Preview, { feeds: device, spec, landscape: false, offline })).matchAll(/fill="([^"]+)"/g)].map((m) => m[1].toLowerCase()));

  it("takes every colour from the palette, and none of the level colours with the link lost", () => {
    for (const spec of specs) {
      const roles = [...THEME_ROLES.map((r) => spec[r]), unlitColor(spec), inkColor(spec, (7 << 8) | (2 << 4) | 1)];
      for (const lv of [3, 5, 7, 8]) roles.push(inkColor(spec, (11 << 8) | (lv << 4)), inkColor(spec, (7 << 8) | (lv << 4)));
      const allowed = new Set(roles.map((c) => c.toLowerCase()));
      for (const c of fills(spec, false)) expect(allowed.has(c), `${face} ${spec.key} ${c}`).toBe(true);
    }
    const lost = fills(THEME_PRESETS[0], true);
    for (const role of ["glow", "warn", "crit", "accent", "text"] as const) expect(lost.has(THEME_PRESETS[0][role].toLowerCase())).toBe(false);
  });

  it("draws none to eight plans, and no more than eight", () => {
    for (let n = 0; n <= 10; n += 1) {
      const feeds = Array.from({ length: n }, (_, i) => device[i % 4]);
      expect(() => renderToStaticMarkup(createElement(Preview, { feeds, spec: THEME_PRESETS[0], landscape: true, offline: false }))).not.toThrow();
    }
  });
});

describe("the feed as the firmware holds it", () => {
  it("cuts and folds a payload's feed as the parser does", () => {
    const f = kitFeed({
      id: "x", n: "A VERY LONG PLAN NAME INDEED", u: "%", p: 5, lv: "ok", g: 0, st: 1, wa: 70, ca: 90, pd: "$12345.678", eta: "OUT ~11:59PM TOMORROW",
      w: [{ k: "5H", u: 0, l: 0, p: 40, lv: "crit", r: 30, i: 1 }, { k: "W", u: 0, l: 0, p: 5, lv: "ok", r: 30 }],
    } as DeviceFeed);
    expect(f).toMatchObject({ name: "A VERY LONG PLAN NA", state: 2, pd: "$12345.67", eta: "OUT ~11:59PM TOMO", dial: 1 });
    expect(f.w[0]).toMatchObject({ pct: 0, lv: 0, resetMin: -1, idle: true });
  });
});

describe("a tap on these faces", () => {
  it("opens the plan under it, and Numerals' stage opens the plan it shows", () => {
    for (const land of [false, true]) {
      const box = cydFaceBox(land);
      for (let n = 2; n <= 8; n += 1) {
        const p = numeralsPlan(box, n);
        expect(cydFaceHit("numerals", box, n, 100, 80, n - 1)).toBe(n - 1);
        for (let i = 0; i < n; i += 1) {
          const cells: Record<string, CydRect> = {
            canopy: canopyCell(box, n, i).cell,
            departures: boardRow(box, n, i).row,
            numerals: { x: p.strip.x + (i % p.cols) * p.cellW, y: p.strip.y + Math.trunc(i / p.cols) * p.cellH, w: p.cellW, h: p.cellH },
          };
          for (const [face, c] of Object.entries(cells))
            expect(cydFaceHit(face, box, n, c.x + (c.w >> 1), c.y + (c.h >> 1), 0), `${face} n=${n} i=${i}`).toBe(i);
        }
      }
    }
    const feed = (id: string, p: number) => ({ id, n: id, u: "%", p, lv: "ok", g: 0, wa: 70, ca: 90, w: [{ k: "W", u: p, l: 100, p, lv: "ok", r: 60 }] });
    const roster = [feed("a", 10), feed("b", 60), feed("c", 30)] as DeviceFeed[];
    const payload = { f: roster, fc: "numerals", o: 0 } as unknown as DevicePayload;
    expect(numeralsStage(roster.map(kitFeed))).toBe(1);
    expect(screenAtTap(payload, 0, 120, 120)).toBe(2);
  });
});

describe("departures in motion", () => {
  it("ends on the new board", () => {
    const box = cydFaceBox(false);
    const [a, b] = [scene("eight"), scene("rot")];
    const still = new CydScene(true, false);
    const done = new CydScene(true, false);
    drawDepartures(still, box, b.feeds);
    drawDepartures(done, box, b.feeds, { was: boardTexts(box, a.feeds, true), ms: flapsMs(8) });
    expect(done.prims).toEqual(still.prims);
  });
});

describe("baked glyphs", () => {
  it("are the firmware's, glyph by glyph", () => {
    const header = read("firmware/include/cyd_glyphs.h").join("\n");
    for (const f of ["S", "M", "L", "XN", "XW"] as const) {
      const web = glyphs[`${f}_GLYPHS`];
      const rects = [...header.match(new RegExp(`CYD_GLYPH_${f}_R\\[[^=]*= *\\{([\\s\\S]*?)\\};`))![1].matchAll(/\{(\d+), *(\d+), *(\d+), *(\d+)\}/g)].map((m) => m.slice(1).map(Number));
      const table = [...header.match(new RegExp(`CydGlyph CYD_GLYPH_${f}_G\\[[^=]*= *\\{([\\s\\S]*?)\\};`))![1].matchAll(/\{(?:'(\\?.)'|(\d+)), *(\d+), *(\d+), *(\d+)\}/g)];
      expect(table.length).toBe(Object.keys(web).length);
      for (const m of table) {
        const ch = m[2] ? String.fromCharCode(Number(m[2])) : m[1].slice(-1);
        const [adv, first, n] = m.slice(3).map(Number);
        const hex = [adv, ...rects.slice(first, first + n).flat()].map((v) => v.toString(16).padStart(2, "0")).join("");
        expect(web[ch as keyof typeof web], `${f} ${ch}`).toBe(hex);
      }
    }
  });
});
