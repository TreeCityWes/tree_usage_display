import { dimText } from "@/components/phone-tile";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AssayBankFace } from "@/components/faces/assay-bank";
import { faceColorways, THEME_PRESETS, type ThemeSpec, THEME_ROLES } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";

const reading: DeviceFeed = { id: "meter", n: "METER", p: 121, lv: "crit", g: 0, u: "%",
  w: [{ k: "W", u: 121, l: 100, p: 121, lv: "crit" }] };
function render(feeds: DeviceFeed[], width = 827, height = 311, offline = false, spec: ThemeSpec = THEME_PRESETS[0]) {
  return renderToStaticMarkup(createElement(AssayBankFace, { feeds, spec, width, height, offline, ambient: "off",
    motion: { snap: true, selfTest: false, startAt: null }, fontEpoch: 0 }));
}
for (const [width, height] of [[827,311],[369,769],[320,200]]) {
  it.each([0,1,2,6,7,8])(`fits %i feeds at ${width}x${height}`, count => {
    const html = render(Array.from({ length: count }, (_, i) => ({ ...reading, id: String(i) })), width, height);
    expect(html.match(/<button/g) ?? []).toHaveLength(count);
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
  });
}
it("labels exceptional states and retains the over-limit reading", () => {
  for (const [feed, word] of [
    [{ ...reading, w: [] }, "waiting"], [{ ...reading, st: 1 }, "stale"], [{ ...reading, g: 1 }, "tracked"],
    [{ ...reading, w: [{ ...reading.w[0], i: 1 }] }, "idle"], [reading, "121%"]
  ] as const) {
    const html = render([feed as DeviceFeed]);
    expect(html).toContain(word);
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
  }
  expect(render([reading], 320, 200, true)).not.toContain(THEME_PRESETS[0].crit);
});
it("paints instruments with palette roles", () => {
  for (const spec of [...THEME_PRESETS, ...faceColorways("assay-bank")]) {
    const colors = render([reading], 827, 311, false, spec).match(/#[\da-f]{6}/gi) ?? [];
    expect(colors.length).toBeGreaterThan(0);
    for (const color of colors) expect([...THEME_ROLES.map(role => spec[role]), dimText(spec)]).toContain(color);
  }
});
it("snaps or tweens the gauge and labels each button", () => {
  const still = render([reading]);
  expect(still).not.toMatch(/transition:(?!none)|animation/);
  expect(still).toMatch(/<button type="button" aria-label="[^"]+"/);
  const moving = renderToStaticMarkup(createElement(AssayBankFace, { feeds: [reading], spec: THEME_PRESETS[0], width: 827, height: 311,
    offline: false, ambient: "live", motion: { snap: false, selfTest: false, startAt: null }, fontEpoch: 0 }));
  expect(moving).toMatch(/transition:transform 700ms/);
});
it("leaves the empty part of the tube unlit on every palette", () => {
  const low: DeviceFeed = { ...reading, p: 3, lv: "ok", w: [{ ...reading.w[0], u: 3, p: 3, lv: "ok" }] };
  for (const spec of [...THEME_PRESETS, ...faceColorways("assay-bank")]) {
    const html = render([low], 827, 311, false, spec);
    expect(html).toContain(`<rect x="31" y="9" width="14" height="76" rx="3" fill="${spec.bg}"`);
    expect(html).toContain("scaleY(0.03)");
  }
});
