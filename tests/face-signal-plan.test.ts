import { dimText } from "@/components/phone-tile";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SignalPlanFace } from "@/components/faces/signal-plan";
import { THEME_PRESETS, THEME_ROLES, faceColorways } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";

const live: DeviceFeed = { id: "api", n: "API", u: "usd", p: 123, lv: "crit", g: 0,
  w: [{ k: "M", p: 123, lv: "crit", u: 123, l: 100, d: "$12", r: 32 }] };
const roster: DeviceFeed[] = ([live, { ...live, w: [] }, { ...live, st: 1 }, { ...live, g: 1 },
  { ...live, w: [{ ...live.w[0], i: 1 }] }, live, live, live] satisfies DeviceFeed[]).map((f,i) => ({ ...f, id: String(i) }));
it.each([0,1,2,6,7,8])("renders %i feeds across sizes and palettes", count => {
  for (const [width,height] of [[827,311],[369,769],[320,200]]) {
    for (const spec of [...THEME_PRESETS,...faceColorways("signal-plan")]) {
      for (const offline of [false,true]) {
        const html = renderToStaticMarkup(createElement(SignalPlanFace, { feeds: roster.slice(0,count), width,height,spec,offline,
          motion: { snap: true, startAt: null, selfTest: false }, ambient: "off", fontEpoch: 0 }));
        expect(html.match(/<button/g) ?? []).toHaveLength(count);
        expect(html).not.toMatch(/NaN|undefined|Infinity/);
        if (count) expect(html).toContain("123%");
        if (count >= 6) for (const state of ["waiting","tracked","stale","idle"]) expect(html).toContain(state);
        const allowed = THEME_ROLES.map(role => spec[role].toLowerCase());
        allowed.push(dimText(spec).toLowerCase());
        for (const hex of new Set(html.match(/#[0-9a-f]{6}/gi))) expect(allowed).toContain(hex.toLowerCase());
        if (offline) expect(html).not.toContain("color:" + spec.crit + ";");
      }
    }
  }
});
it("snaps or tweens the gauge, labels each button and prints clean separators", () => {
  const draw = (snap: boolean) => renderToStaticMarkup(createElement(SignalPlanFace, { feeds: [live], width: 827, height: 311,
    spec: THEME_PRESETS[0], offline: false, motion: { snap, startAt: null, selfTest: false }, ambient: snap ? "off" : "live", fontEpoch: 0 }));
  expect(draw(true)).not.toMatch(/transition:(?!none)|animation/);
  expect(draw(true)).toMatch(/<button type="button" aria-label="[^"]+"/);
  expect(draw(true)).toContain("RESET 32M  \u00b7  $12");
  expect(draw(false)).toMatch(/transition:width 700ms/);
});
