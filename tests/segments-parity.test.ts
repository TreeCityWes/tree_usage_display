/**
 * Compiles the generated firmware/include/segments.h with a host C++ compiler
 * ($SEGMENTS_CXX, else zig c++, g++, clang++ or c++) and checks its helpers
 * against the TypeScript originals. It builds as gnu++11, the dialect the ESP32
 * Arduino core uses. Skips when no compiler is installed; the header-up-to-date
 * test in segments.test.ts always runs.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  BAR_CELLS,
  CYD_DIALS,
  CYD_DIGIT_SIZES,
  barCell,
  barTickX,
  barTrim,
  dialSegment,
  digitLayout,
  litCount,
  tickDeg,
} from "@/lib/segments";

const INCLUDE = path.resolve(import.meta.dirname, "../firmware/include");

function compiler(): string[] | null {
  const custom = process.env.SEGMENTS_CXX;
  const candidates = custom ? [custom.split(" ")] : [["zig", "c++"], ["g++"], ["clang++"], ["c++"]];
  for (const cmd of candidates) {
    const probe = spawnSync(cmd[0], [...cmd.slice(1), "--version"], { encoding: "utf8" });
    if (!probe.error && probe.status === 0) return cmd;
  }
  return null;
}

const CXX = compiler();
const INT_PCTS = [-5, 0, 1, 3, 4, 33, 34, 50, 93, 99, 100, 101, 1005, 2_000_000_000];
const FLOAT_PCTS = [-1, 0, 0.01, 0.5, 3.3, 3.4, 10, 33.2, 50.01, 66.7, 93.4, 99.9, 100, 150];
const TRIMS = [79, 119, 139, 159, 219];
const TICK_PCTS = [-10, 0, 1, 49, 50, 70, 90, 99, 100, 120];
const VALUES: (number | null)[] = [null, -5, 0, 7, 42, 99, 100, 999, 1000, 1500];
const WIDTHS = [5, 19, 39, 79, 80, 120, 139, 159, 160, 220];
const DIAL_INDEXES = [0, 1, 14, 29];

const dir = mkdtempSync(path.join(tmpdir(), "segments-parity-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function harness(): string {
  const lines: string[] = [];
  for (const p of INT_PCTS) lines.push(`  printf("L %d %d\\n", ${p}, segLitCount(${p}));`);
  FLOAT_PCTS.forEach((p, i) => lines.push(`  printf("F ${i} %d\\n", segLitCountF(${p.toFixed(2)}f));`));
  for (const trim of TRIMS) {
    for (const p of TICK_PCTS) lines.push(`  printf("T %d %d %d\\n", ${p}, ${trim}, segBarTickX(${p}, ${trim}));`);
  }
  for (const h of CYD_DIGIT_SIZES) {
    for (const minCells of [2, 3]) {
      VALUES.forEach((v, i) => {
        lines.push(`  dump(${h}, ${i}, ${v ?? 0}, ${v === null}, ${minCells});`);
      });
    }
  }
  for (const w of WIDTHS) lines.push(`  printf("B %d %d %d\\n", ${w}, segBarCell(${w}), segBarTrim(${w}));`);
  for (const p of TICK_PCTS) lines.push(`  printf("A %d %.2f\\n", ${p}, (double)segTickDeg(${p}));`);
  for (const i of DIAL_INDEXES) lines.push(`  printf("S %d %d\\n", ${i}, segDialStartDeg(${i}));`);
  lines.push(`  printf("C %d %d\\n", SEG_BAR_CELLS, SEG_DIGIT_SIZE_COUNT);`);
  CYD_DIALS.forEach((_, i) =>
    lines.push(
      `  printf("R %d %d %d %d %d\\n", ${i}, SEG_DIALS[${i}].r, SEG_DIALS[${i}].ir, SEG_DIALS[${i}].h2, SEG_DIALS[${i}].h3);`,
    ),
  );
  return `#include <stdio.h>
#include "segments.h"
static void dump(int h, int idx, int value, bool waiting, int minCells) {
  SegDigitLayout o;
  segDigitLayout(segDigitSize(h), value, waiting, minCells, &o);
  printf("D %d %d %d %d", h, idx, minCells, o.cells);
  for (int i = 0; i < o.cells; i++) printf(" %d:%d", o.cellX[i], o.mask[i]);
  printf(" s%d %d %d %d\\n", o.suffix, o.suffixX, o.suffixY, o.w);
}
int main() {
  printf("N %d\\n", segDigitSize(25) == nullptr ? 1 : 0);
${lines.join("\n")}
  return 0;
}
`;
}

function expected(): string[] {
  const out = ["N 1"];
  for (const p of INT_PCTS) out.push(`L ${p} ${litCount(p)}`);
  FLOAT_PCTS.forEach((p, i) => out.push(`F ${i} ${litCount(p)}`));
  for (const trim of TRIMS) for (const p of TICK_PCTS) out.push(`T ${p} ${trim} ${barTickX(p, trim)}`);
  for (const h of CYD_DIGIT_SIZES) {
    for (const minCells of [2, 3]) {
      VALUES.forEach((v, i) => {
        const l = digitLayout(v, h, minCells);
        const cells = l.cells.map((c) => `${c.x}:${c.mask}`).join(" ");
        out.push(`D ${h} ${i} ${minCells} ${l.cells.length} ${cells} s${l.suffix} ${l.suffixX} ${l.suffixY} ${l.w}`);
      });
    }
  }
  for (const w of WIDTHS) out.push(`B ${w} ${barCell(w)} ${barTrim(w)}`);
  for (const p of TICK_PCTS) out.push(`A ${p} ${tickDeg(p).toFixed(2)}`);
  for (const i of DIAL_INDEXES) out.push(`S ${i} ${dialSegment(i).start}`);
  out.push(`C ${BAR_CELLS} ${CYD_DIGIT_SIZES.length}`);
  CYD_DIALS.forEach((d, i) => out.push(`R ${i} ${d.r} ${d.ir} ${d.h2} ${d.h3}`));
  return out;
}

describe.skipIf(!CXX)("segments.h compiled on the host", () => {
  it("matches the TypeScript helpers", { timeout: 180_000 }, () => {
    const src = path.join(dir, "harness.cpp");
    const exe = path.join(dir, process.platform === "win32" ? "harness.exe" : "harness");
    writeFileSync(src, harness());
    const cmd = CXX!;
    const build = spawnSync(cmd[0], [...cmd.slice(1), "-std=gnu++11", "-Wall", "-Wextra", "-Werror", `-I${INCLUDE}`, src, "-o", exe], {
      encoding: "utf8",
    });
    expect(build.status, build.stderr).toBe(0);
    const run = spawnSync(exe, [], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
    const got = run.stdout.replace(/\r\n/g, "\n").trim().split("\n");
    expect(got).toEqual(expected());
  });
});
