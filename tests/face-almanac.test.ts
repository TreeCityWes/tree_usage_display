import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AlmanacFace, AlmanacSingleView } from "@/components/faces/almanac";
import type { FaceProps } from "@/components/faces/types";
import { almanacBoxes, almanacCell, almanacRows, almanacSingle, FIGURE, figureEm, levelFigures, MASTHEAD_H } from "@/lib/faces/almanac-layout";
import { faceColorways } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";
import { EVERY_STATE, expectApart, expectInside, expectReadable, faceProps, feed, SIZES, win } from "./face-kit";

const paint = (partial: Partial<FaceProps> & { feeds: readonly DeviceFeed[] }) =>
  renderToStaticMarkup(createElement(AlmanacFace, faceProps(partial))).replace(/ /g, " ");

describe("almanac layout", () => {
  it("keeps every entry on the page, apart, and big enough to tap", () => {
    for (const [w, h] of SIZES) {
      for (let n = 1; n <= 8; n += 1) {
        const { boxes, rules } = almanacBoxes(n, w, h);
        expect(boxes).toHaveLength(n);
        boxes.forEach((b) => {
          expectInside({ x: 0, y: 0, w, h }, b, `${w}x${h} n=${n}`);
          expect(Math.min(b.w, b.h)).toBeGreaterThanOrEqual(44);
        });
        expectApart(boxes);
        rules.forEach((r) => expectInside({ x: 0, y: 0, w, h }, r));
      }
    }
    expect(almanacBoxes(0, 800, 300).boxes).toEqual([]);
  });

  it("gives the lead the largest entry from four plans up", () => {
    for (const [w, h] of SIZES) {
      for (let n = 4; n <= 8; n += 1) {
        const [lead, ...rest] = almanacBoxes(n, w, h).boxes;
        for (const b of rest) expect(lead.w * lead.h).toBeGreaterThan(b.w * b.h);
      }
    }
    expect(almanacRows(7, true)).toEqual([4, 3]);
    expect(almanacRows(3, false)).toEqual([1, 1, 1]);
  });

  it("fits type inside its entry at every size, for one to three digits", () => {
    for (const [w, h] of SIZES) {
      for (let n = 1; n <= 8; n += 1) {
        for (const box of almanacBoxes(n, w, h).boxes) {
          for (const digits of [1, 2, 3]) {
            const c = almanacCell(box, { digits, rows: 2, chars: 62 });
            expect(c.nameH + 6 + c.figureH + c.textH + c.rows * c.rowH, `${w}x${h} n=${n}`).toBeLessThanOrEqual(box.h + 1);
            expect(c.figure * figureEm(digits)).toBeLessThanOrEqual(box.w + 0.5);
            expect(c.figure * FIGURE.cap).toBeGreaterThanOrEqual(20);
            expect(c.textSize).toBeGreaterThanOrEqual(13);
          }
        }
      }
    }
  });

  it("sets entries of equal standing in one figure size", () => {
    const cells = almanacBoxes(3, 820, 308).boxes.map((b, i) => almanacCell(b, { digits: i + 1, rows: i, chars: 40 }));
    expect(new Set(levelFigures(cells).map((c) => c.figure)).size).toBe(1);
  });

  it("lays out one entry per window under the masthead", () => {
    for (const [w, h] of SIZES) {
      for (const n of [1, 2, 3]) {
        const { boxes } = almanacSingle(n, w, h);
        expect(boxes).toHaveLength(n);
        boxes.forEach((b) => expectInside({ x: 0, y: MASTHEAD_H, w, h: h - MASTHEAD_H }, b));
        expectApart(boxes);
      }
    }
  });
});

describe("almanac face", () => {
  it("prints every state in words, without gauges", () => {
    for (const [width, height] of SIZES) {
      const html = paint({ feeds: EVERY_STATE, width, height });
      expect(html.match(/<button/g)).toHaveLength(8);
      expect(html).not.toMatch(/NaN|undefined|Infinity|<svg/);
      for (const s of ["used this month, back in", "Used up.", "$8.85 left", "Nothing used yet", "Tracked only.", "read 42 min ago", "Waiting for the first reading", "Idle"]) expect(html).toContain(s);
    }
  });

  it("leads with the most urgent plan and keeps the others in the server's order", () => {
    const html = paint({ feeds: EVERY_STATE.slice(1, 5).concat(feed("codex", [win("W", 94)])) });
    const at = (n: string) => html.indexOf(`>${n}</span>`);
    expect(at("CODEX")).toBeGreaterThan(-1);
    expect(at("CODEX")).toBeLessThan(at("CLAUDE"));
    expect(at("CLAUDE")).toBeLessThan(at("OPENAI"));
  });

  it("drops the alarm inks and says so when the link is lost", () => {
    const spec = faceColorways("almanac")[0];
    const html = paint({ feeds: [feed("codex", [win("W", 94)])], spec, offline: true });
    expect(html).toContain("94");
    expect(html).toContain("when the link dropped");
    expect(html).not.toContain(spec.crit);
    expect(html).not.toContain("Nearly out");
  });

  it("shows one plan as its page, with a way back only when there is somewhere to go", () => {
    expect(paint({ feeds: [EVERY_STATE[0]] })).not.toContain("<button");
    const view = (back: boolean) =>
      renderToStaticMarkup(createElement(AlmanacSingleView, { feed: EVERY_STATE[0], spec: faceColorways("almanac")[1], width: 820, height: 308, offline: false, print: false, back }));
    for (const s of ["Month", "5 hours", "Week", "All plans"]) expect(view(true)).toContain(s);
    expect(view(false)).not.toContain("All plans");
  });

  it("animates only when values may move, and has readable inks", () => {
    const feeds = EVERY_STATE.slice(0, 2);
    expect(paint({ feeds })).not.toContain("@keyframes");
    expect(paint({ feeds, motion: { snap: false, selfTest: false, startAt: null } })).toContain("@keyframes");
    expect(faceColorways("almanac")).toHaveLength(3);
    faceColorways("almanac").forEach(expectReadable);
  });
});
