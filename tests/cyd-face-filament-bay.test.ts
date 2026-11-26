import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FilamentBayCydFace } from "@/components/cyd-faces/filament-bay";
import { filamentBayLayout } from "@/lib/cyd-faces/filament-bay-layout";
import { digitLayout } from "@/lib/segments";
import { findThemePreset, THEME_ROLES, unlitColor } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";

const names = ["ANTIGRAVITY 3P", "OPENCODE GO", "CLAUDE", "CODEX", "GROK API", "KIMI", "CURSOR", "FABLE"];
const values = [85, 0, 100, 150, 66, 1200, 47, 92];
const feeds: DeviceFeed[] = names.map((n, i) => ({
  id: String(i), n, u: "%", p: values[i], lv: "crit", g: 0, wa: 70, ca: 90,
  w: [{ k: "W", u: values[i], l: 100, p: values[i], lv: "crit", r: 150 }],
}));

it("matches the firmware golden in both orientations at every feed count", () => {
  const rows: string[] = [];
  for (const landscape of [false, true]) {
    for (let n = 1; n <= 8; n++) {
      for (const [i, f] of feeds.slice(0, n).entries()) {
        const g = filamentBayLayout(landscape, n, i);
        const d = digitLayout(f.w[0].p, g.digitH);
        rows.push([
          Number(landscape), n, i, g.cell.x, g.cell.y, g.cell.w, g.cell.h, g.x, g.nameY,
          g.digitY, g.digitH, g.frameW, g.barY, g.lampW, g.lamps, g.captionY, g.rows,
          f.w[0].p, d.cells.length, d.suffixX, d.cells[0].mask, d.cells[1].mask, d.cells[2]?.mask ?? 0, f.n,
        ].join(" "));
      }
    }
  }
  const golden = readFileSync(new URL("../firmware/tests/golden/face_filament_bay.txt", import.meta.url), "utf8");
  expect(rows.join("\n") + "\n").toBe(golden.replace(/\r\n/g, "\n"));
});

const mixed: DeviceFeed[] = feeds.map((f, i) => {
  if (i === 0) return { ...f, w: [] };
  if (i === 1) return { ...f, st: 1 };
  if (i === 2) return { ...f, g: 1 };
  if (i === 3) return { ...f, w: [{ ...f.w[0], p: 0, i: 1 }] };
  if (i === 4) return { ...f, pd: "$8.85", w: [{ ...f.w[0], k: "BAL", d: "$8.85" }] };
  return { ...f, w: [{ ...f.w[0], p: 20 }, { ...f.w[0], k: "5H" }, { ...f.w[0], k: "M", p: 5 }] };
});

for (const landscape of [false, true]) {
  for (let n = 0; n <= 8; n++) {
    it(`renders ${n} feeds in ${landscape ? "landscape" : "portrait"} using theme colours`, () => {
      for (const theme of ["phosphor", "meridian-bone"]) {
        const spec = findThemePreset(theme)!;
        for (const offline of [false, true]) {
          const markup = renderToStaticMarkup(createElement(FilamentBayCydFace, {
            feeds: mixed.slice(0, n), spec, landscape, offline,
          }));
          expect(markup).toContain("<svg");
          expect(markup).not.toMatch(/NaN|undefined|Infinity/);
          const allowed = new Set([...THEME_ROLES.map((role) => spec[role]), unlitColor(spec)]);
          for (const [color] of markup.matchAll(/#[a-f0-9]{6}/gi)) expect(allowed.has(color)).toBe(true);
          if (n > 0) expect(markup).toContain("WAITING");
          if (n > 3) expect(markup).toContain("idle");
          if (n > 5) expect(markup).toContain("1200%");
          if (offline) {
            for (const color of [spec.glow, spec.accent, spec.warn, spec.crit]) expect(markup).not.toContain(color);
          }
        }
      }
    });
  }
}

