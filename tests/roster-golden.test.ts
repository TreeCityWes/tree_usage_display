/**
 * The CYD/phone lockstep check for roster layout A. It prints the golden table
 * from src/lib/roster-layout.ts and compares it line for line with
 * firmware/tests/golden/roster_a.txt. firmware/tests/cyd_roster_test.cpp prints
 * the same table from cyd_roster.h and compares it with the same file. If either
 * side changes a rule, string or pixel, one of the two tests fails.
 *
 * The fixtures are repeated in the C++ test (kMix, kShort, kLive) and echoed at
 * the top of the table, so a fixture that differs between the two fails too.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { rosterFeedIn, rosterLayout, type RosterGeom } from "@/lib/roster-layout";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

const GOLDEN = path.resolve(import.meta.dirname, "../firmware/tests/golden/roster_a.txt");

type W = [k: string, p: number, r: number, idle?: boolean, d?: string];
type Fx = { id: string; name: string; st?: 1; g?: 1; pd?: string; w: W[] };

const MIX: Fx[] = [
  { id: "MIX0", name: "OPENCODE", w: [["5H", 0, 299], ["W", 15, 1080], ["M", 64, 22022]] },
  { id: "MIX1", name: "CLAUDE", w: [["5H", 0, 300, true], ["W", 47, 5100]] },
  { id: "MIX2", name: "ANTIGRAVITY 3P", w: [["5H", 100, 12], ["W", 1200, 9000]] },
  { id: "MIX3", name: "GROK API", pd: "$8.85", w: [["BAL", 89, -1, false, "$8.85"]] },
  { id: "MIX4", name: "OPENAI PLATFORM ORG BILLING", pd: "$2.10", w: [["M", 30, -1]] },
  { id: "MIX5", name: "KIMI CODE", st: 1, w: [["W", 93, 600]] },
  { id: "MIX6", name: "CURSOR", g: 1, w: [["M", 55, 20000]] },
  { id: "MIX7", name: "Z.AI ✓", w: [] },
];
const SHORT: Fx[] = [
  { id: "SHORT0", name: "FABLE", w: [["W", 25, 5100]] },
  { id: "SHORT1", name: "Z.AI", w: [["5H", 70, 130], ["W", 20, 7000], ["M", 5, 30000]] },
  { id: "SHORT2", name: "KIMI", w: [["W", 99, 1439]] },
  { id: "SHORT3", name: "AMP", w: [["D", 100, 59]] },
  { id: "SHORT4", name: "CLAUDE", w: [["5H", 12, 45], ["W", 40, 4000]] },
  { id: "SHORT5", name: "CODEX", w: [["W", 46, 2374]] },
  { id: "SHORT6", name: "GROK", pd: "$123.45", w: [["BAL", 10, -1]] },
  { id: "SHORT7", name: "CURSOR", w: [["M", 3, 44639]] },
];
const LIVE: Fx[] = [
  { id: "LIVE0", name: "OPENCODE", w: [["5H", 0, 299], ["W", 15, 1080], ["M", 64, 22022]] },
  { id: "LIVE1", name: "CLAUDE", w: [["5H", 0, 300, true], ["W", 47, 5100]] },
  { id: "LIVE2", name: "SUPERGROK", w: [["W", 47, 3550]] },
  { id: "LIVE3", name: "CODEX", w: [["W", 46, 2374]] },
  { id: "LIVE4", name: "FABLE", w: [["W", 25, 5100]] },
  { id: "LIVE5", name: "GROK API", pd: "$8.85", w: [["BAL", 89, -1, false, "$8.85"]] },
];
// Run-outs: a named window, today, a weekday, a date, and rows without one.
const ETAS = ["W FULL ~SAT 11PM", "FULL ~8:52PM", "FULL ~SUN 4AM", "", "FULL ~JAN 12", ""];
// The RESET word's page rules (Day 9): a 19-letter name it would cut, and a name too wide for FONT4 either way.
const LONG: Fx[] = [
  { id: "LONG0", name: "OPENAI PLATFORM ORG", w: [["W", 10, 5100]] },
  { id: "LONG1", name: "ANTIGRAVITY 3P", w: [["W", 40, 5100]] },
];

/** A fixture as the server would send it: `r` -1 means "no reset" (the firmware's `| -1L`), sent here as NaN. */
function deviceFeed(fx: Fx, eta = ""): DeviceFeed {
  const w = fx.w.map(([k, p, r, idle, d]): DeviceWindow => ({
    k,
    u: p,
    l: 100,
    p,
    lv: p >= 90 ? "crit" : p >= 70 ? "warn" : "ok",
    r: r < 0 ? Number.NaN : r,
    ...(idle ? { i: 1 as const } : {}),
    ...(d ? { d } : {}),
  }));
  return {
    id: fx.id,
    n: fx.name,
    u: fx.pd ? "usd" : "%",
    p: 0,
    lv: "ok",
    g: fx.g ?? 0,
    ...(fx.st ? { st: fx.st } : {}),
    ...(fx.pd ? { pd: fx.pd } : {}),
    ...(eta ? { eta } : {}),
    w,
  };
}

function fixtureLine(fx: Fx): string {
  const f = rosterFeedIn(deviceFeed(fx));
  let line = `feed ${fx.id} "${f.name}" st=${f.stale ? 1 : 0} g=${f.ghost ? 1 : 0} pd="${f.pd}"`;
  for (const w of f.w) line += ` | ${w.k} p=${w.pct} r=${w.resetMin} i=${w.idle ? 1 : 0} d="${w.disp}"`;
  return line;
}

function pageLines(landscape: boolean, label: string, fx: Fx[], etas: string[] = []): string[] {
  const geom: RosterGeom = rosterLayout(fx.map((f, i) => deviceFeed(f, etas[i])), landscape);
  const p = geom.page;
  const out = [
    `page ${p.land ? "landscape" : "portrait"} ${label} n=${fx.length} font=${p.font} mode=${p.mode} transparent=${p.transparent ? 1 : 0} inner=${p.innerMin} barH=${p.barH} nameX=${p.nameX} slots=${p.slotX0}-${p.slotX1}`,
  ];
  geom.rows.forEach((r, i) => {
    out.push(
      `row ${i} ${fx[i].id} y=${r.row.y} h=${r.row.h} sep=${r.sepY} top=${r.top} name=${r.nameY},"${r.name}" status=${r.statusX},${r.statusY},${r.statusW},${r.statusKind},"${r.status}"`,
    );
    r.slots.forEach((s, k) => {
      out.push(
        `  slot ${k}/${r.slots.length} x=${s.x0}-${s.x1} ty=${r.top + s.textDy} code=${s.codeX},${s.codeW},"${s.code}" bar=${s.barX},${r.top + s.barDy},${s.barW},${s.barH} cells=${s.cells}x${s.cell}=${s.drawn} lit=${s.lit} pct=${s.pctRight},${s.pctW},"${s.pct}"`,
      );
    });
  });
  return out;
}

/** The whole table, in the C++ test's order (emitGolden). */
export function goldenLines(): string[] {
  const out = [...MIX, ...SHORT, ...LIVE, ...LONG].map((fx) => fixtureLine(fx));
  for (const landscape of [false, true]) {
    for (let n = 2; n <= 8; n += 1) {
      out.push(...pageLines(landscape, `mix-${n}`, MIX.slice(0, n)));
      out.push(...pageLines(landscape, `rot-${n}`, Array.from({ length: n }, (_, i) => MIX[(i + 4) % 8])));
      out.push(...pageLines(landscape, `short-${n}`, SHORT.slice(0, n)));
    }
    out.push(...pageLines(landscape, "live-6", LIVE));
    out.push(...pageLines(landscape, "eta-6", LIVE, ETAS));
    out.push(...pageLines(landscape, "eta-2", LIVE.slice(0, 2), ["5H FULL ~10:40PM", "5H FULL ~WED 12AM"]));
    out.push(...pageLines(landscape, "long-6", [LONG[0], ...SHORT.slice(0, 5)]));
    out.push(...pageLines(landscape, "wide-2", [LONG[1], SHORT[0]]));
  }
  return out;
}

/** The golden file's significant lines: no blank lines, no `#` comments, CRLF or LF. */
function goldenFile(): string[] {
  return readFileSync(GOLDEN, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.length > 0 && !l.startsWith("#"));
}

describe("roster layout A: phone preview == CYD (golden table)", () => {
  it("prints firmware/tests/golden/roster_a.txt line for line", () => {
    const want = goldenFile();
    const got = goldenLines();
    const first = want.findIndex((line, i) => got[i] !== line);
    const at = first >= 0 ? first : want.length === got.length ? -1 : Math.min(want.length, got.length);
    // Name the first differing entry, so a failure reads as one line instead of a 600-line diff.
    expect(at >= 0 ? `entry ${at + 1}: ${got[at] ?? "(end of output)"}` : "match").toBe(
      at >= 0 ? `entry ${at + 1}: ${want[at] ?? "(end of file)"}` : "match",
    );
  });

  it("covers 2-8 feeds in both orientations, the idle window, BAL, spend, state words and a waiting feed", () => {
    const lines = goldenFile();
    for (const o of ["portrait", "landscape"]) {
      for (let n = 2; n <= 8; n += 1) expect(lines.some((l) => l.startsWith(`page ${o} mix-${n} `))).toBe(true);
    }
    const text = lines.join("\n");
    for (const mode of ["beside", "stack", "stack-tight", "beside-col"]) expect(text).toContain(`mode=${mode} `);
    for (const kind of ["state", "bal", "reset", "spend", "none"]) expect(text).toContain(`,${kind},"`);
    expect(text).toContain('"idle"');
    expect(text).toContain('"--"');
    expect(text).toContain("font=4");
  });
});
