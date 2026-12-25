/**
 * Drawer Meters on the CYD: the TypeScript layout (src/lib/cyd-faces/drawer-meters-layout.ts) prints the same
 * golden table as firmware/tests/cyd_face_drawer_meters_test.cpp prints from cyd_face_drawer_meters.h
 * (firmware/tests/golden/face_drawer_meters.txt), and the LCD preview twin renders cleanly in spec colours.
 *
 * FIXTURES repeat the C++ test's kRoster and are echoed at the top of the table, so a fixture that drifts
 * between the two sides fails too.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DrawerMetersCydFace } from "@/components/cyd-faces/drawer-meters";
import { cydFaceBox, cydFaceCell, cydFaceGrid } from "@/lib/cyd-face";
import {
  DM_GAP,
  DM_IT_WIN,
  dmCardLayout,
  dmEta,
  dmFeedIn,
  dmItemText,
  dmNameText,
  dmPack,
  dmWantLines,
  dmWinText,
  dmWinValue,
} from "@/lib/cyd-faces/drawer-meters-layout";
import { findThemePreset, THEME_PRESETS, unlitColor, type ThemeSpec } from "@/lib/theme";
import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

const GOLDEN = path.resolve(import.meta.dirname, "../firmware/tests/golden/face_drawer_meters.txt");

type W = [k: string, pct: number, reset: number, idle: boolean, disp: string];
type Fx = { id: string; name: string; stale: boolean; ghost: boolean; wa: number; ca: number; pd: string; eta: string; w: W[] };

const FIXTURES: Fx[] = [
  { id: "F0", name: "CLAUDE", stale: false, ghost: false, wa: 70, ca: 90, pd: "", eta: "", w: [["5H", 0, -1, true, ""], ["W", 47, 5100, false, ""]] },
  { id: "F1", name: "ANTIGRAVITY 3P", stale: false, ghost: false, wa: 70, ca: 90, pd: "", eta: "", w: [["5H", 100, 12, false, ""], ["W", 150, 9000, false, ""]] },
  {
    id: "F2", name: "OPENCODE GO", stale: false, ghost: false, wa: 50, ca: 80, pd: "", eta: "",
    w: [["5H", 0, 299, false, ""], ["W", 15, 1080, false, ""], ["M", 64, 22022, false, ""]],
  },
  { id: "F3", name: "GROK API", stale: false, ghost: false, wa: 70, ca: 90, pd: "$8.85", eta: "", w: [["BAL", 89, -1, false, "$8.85"]] },
  { id: "F4", name: "KIMI CODE", stale: true, ghost: false, wa: 70, ca: 90, pd: "", eta: "", w: [["W", 93, 600, false, ""]] },
  { id: "F5", name: "CURSOR", stale: false, ghost: true, wa: 70, ca: 90, pd: "", eta: "", w: [["M", 55, 20000, false, ""]] },
  { id: "F6", name: "Z.AI", stale: false, ghost: false, wa: 70, ca: 90, pd: "", eta: "", w: [] },
  {
    id: "F7", name: "CODEX", stale: false, ghost: false, wa: 70, ca: 90, pd: "", eta: "OUT ~3:40PM",
    w: [["W", 72, 2374, false, ""], ["5H", 30, 45, false, ""]],
  },
];

const levelOf = (pct: number): AlertLevel => (pct >= 90 ? "crit" : pct >= 70 ? "warn" : "ok");

/** The fixture as the server would send it. */
function toDevice(x: Fx): DeviceFeed {
  return {
    id: x.id,
    n: x.name,
    u: "%",
    p: 0,
    lv: "ok",
    g: x.ghost ? 1 : 0,
    ...(x.stale ? { st: 1 as const } : {}),
    ...(x.pd ? { pd: x.pd } : {}),
    ...(x.eta ? { eta: x.eta } : {}),
    wa: x.wa,
    ca: x.ca,
    w: x.w.map(([k, pct, reset, idle, disp]): DeviceWindow => ({
      k,
      u: 0,
      l: 100,
      p: idle ? 0 : pct,
      lv: idle ? "ok" : levelOf(pct),
      ...(reset >= 0 && !idle ? { r: reset } : {}),
      ...(disp ? { d: disp } : {}),
      ...(idle ? { i: 1 as const } : {}),
    })),
  };
}

function goldenTable(): string[] {
  const out: string[] = [];
  for (const x of FIXTURES) {
    let line = `fixture ${x.id} "${x.name}" st=${x.stale ? 1 : 0} g=${x.ghost ? 1 : 0} wa=${x.wa} ca=${x.ca} pd="${x.pd}" eta="${x.eta}"`;
    for (const [k, pct, reset, idle, disp] of x.w) line += ` | ${k} p=${pct} r=${reset} i=${idle ? 1 : 0} d="${disp}"`;
    out.push(line);
  }
  const feeds = FIXTURES.map((x) => dmFeedIn(toDevice(x)));
  for (const landscape of [false, true]) {
    const box = cydFaceBox(landscape);
    for (let n = 1; n <= 8; n++) {
      const g = cydFaceGrid(box, n, DM_GAP);
      out.push(
        `page ${landscape ? "landscape" : "portrait"} n=${n} box=${box.x},${box.y},${box.w},${box.h} grid=${g.cols}x${g.rows} cell=${g.cellW}x${g.cellH}`,
      );
      const keep = feeds.slice(0, n).some((f) => dmEta(f) !== "");
      for (let i = 0; i < n; i++) {
        const f = feeds[i];
        const cell = cydFaceCell(box, g, i);
        const want = dmWantLines(f, cell);
        const c = dmCardLayout(cell, want, keep);
        const nm = dmNameText(c, f.name);
        const wt = dmWinText(c, f);
        out.push(
          `card ${i} ${FIXTURES[i].id} cell=${cell.x},${cell.y},${cell.w},${cell.h} big=${c.big} ` +
            `plate=${c.plate.x},${c.plate.y},${c.plate.w},${c.plate.h} lamp=${c.lamp.x},${c.lamp.y},${c.lamp.w} ` +
            `name=${c.nameX},${nm.y},${c.nameW},f${nm.font},"${nm.text}"`,
        );
        out.push(
          `  dial=${c.cx},${c.cy},${c.r} side=${c.side} label=${c.label} win=${c.win.x},${c.win.y},${c.win.w},${c.win.h} ` +
            `kind=${c.winKind} seg=${c.segH} f${wt.font},"${wt.text}" want=${want} lines=${c.lines} cap=${c.capX},${c.capY},${c.capW}`,
        );
        if (c.lines) {
          dmPack(f, c.capW, c.lines, !c.label).caps.forEach((cap, k) => {
            const [a, b] =
              cap.kind === DM_IT_WIN ? [f.w[cap.win].k, dmWinValue(f.w[cap.win])] : [dmItemText(f, cap, c.capW), ""];
            out.push(`  cap ${k} kind=${cap.kind} win=${cap.win} line=${cap.line} x=${cap.x} "${a}" "${b}"`);
          });
        }
      }
      for (let i = n; i < g.cols * g.rows; i++) {
        const e = cydFaceCell(box, g, i);
        out.push(`empty ${i} cell=${e.x},${e.y},${e.w},${e.h}`);
      }
    }
  }
  return out;
}

/** Significant lines: no blanks, no `#` comments, CRLF or LF. */
const sigLines = (s: string): string[] =>
  s
    .split("\n")
    .map((l) => l.replace(/\r$/, ""))
    .filter((l) => l !== "" && !l.startsWith("#"));

describe("drawer meters CYD golden table", () => {
  it("matches the firmware's table line for line", () => {
    const want = sigLines(readFileSync(GOLDEN, "utf8"));
    const got = goldenTable();
    expect(want.length).toBeGreaterThan(100);
    for (let i = 0; i < Math.max(want.length, got.length); i++) {
      expect(got[i] ?? "(end of output)", `golden entry ${i + 1}`).toBe(want[i] ?? "(end of file)");
    }
  });

  it("parses a feed the way main.cpp does", () => {
    const f = dmFeedIn(toDevice(FIXTURES[0]));
    expect(f.dial).toBe(1);
    expect(f.w[0]).toMatchObject({ idle: true, pct: 0, lv: 0, resetMin: -1 });
    expect(dmFeedIn(toDevice(FIXTURES[6]))).toMatchObject({ state: 1, nW: 0, dial: -1 });
    expect(dmFeedIn({ ...toDevice(FIXTURES[7]), wa: undefined, ca: undefined })).toMatchObject({ wa: 70, ca: 90 });
  });
});

const bone = findThemePreset("meridian-bone");
const SPECS: [string, ThemeSpec][] = [
  ["phosphor", THEME_PRESETS[0]],
  ...(bone ? ([["meridian-bone", bone]] as [string, ThemeSpec][]) : []),
];

function render(n: number, landscape: boolean, spec: ThemeSpec, offline: boolean): string {
  const feeds = FIXTURES.slice(0, n).map(toDevice);
  return renderToStaticMarkup(createElement(DrawerMetersCydFace, { feeds, spec, landscape, offline }));
}

describe("drawer meters CYD preview", () => {
  it("keeps the projected window distinct from the dial and suppresses offline forecasts", () => {
    const feeds = FIXTURES.slice(0, 5).map(toDevice);
    feeds[2].rw = { k: "5H", m: 82 };
    feeds[4].login = 1;
    const draw = (offline = false) => renderToStaticMarkup(createElement(DrawerMetersCydFace, {
      feeds, spec: SPECS[0][1], landscape: true, offline,
    }));
    expect(draw()).toContain(">RUNWAY 5H<");
    expect(draw()).toContain(">~1H 22M<");
    expect(draw()).toContain(">SIGN IN<");
    expect(draw(true)).not.toContain(">~1H 22M<");
    feeds[2].rw.m = 0;
    expect(draw()).toContain(">OUT<");
    feeds[2].st = 1;
    expect(draw()).toContain(">NONE DUE<");
    expect(draw(true)).toContain(">---<");
  });

  it("has both test inks", () => {
    expect(SPECS.map(([k]) => k)).toEqual(["phosphor", "meridian-bone"]);
  });

  for (const [key, spec] of SPECS)
    for (const landscape of [false, true])
      it(`renders n = 0..8, ${key} ${landscape ? "landscape" : "portrait"}, in spec colours only`, () => {
        const allowed = new Set<string>([...Object.values(spec), unlitColor(spec)].map((v) => String(v).toLowerCase()));
        for (let n = 0; n <= 8; n++)
          for (const offline of [false, true]) {
            const html = render(n, landscape, spec, offline);
            if (n === 0) {
              expect(html).toBe("");
              continue;
            }
            expect(html).toMatch(/^<svg/);
            expect(html).not.toMatch(/NaN|undefined|Infinity/);
            const colours = [...html.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map((m) => m[1].toLowerCase());
            expect(colours.length).toBeGreaterThan(10);
            for (const c of colours) expect(allowed.has(c), `${c} at n=${n}`).toBe(true);
            if (offline) {
              expect(html).not.toContain(`"${spec.crit}"`);
              expect(html).not.toContain(`"${spec.warn}"`);
              expect(html).not.toContain(`"${spec.glow}"`);
            }
            if (n >= 7) expect(html).toContain(">WAITING<");
            expect(html.includes(">RUNWAY<")).toBe([3, 5, 7].includes(n));
          }
      });
});
