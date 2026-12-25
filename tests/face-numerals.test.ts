import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NumeralsFace } from "@/components/faces/numerals";
import type { FaceProps } from "@/components/faces/types";
import { ARCHIVO, digitEm, DWELL_MS, fitFigure, newlyCritical, nextOnStage, numeralsPlan, stageOrder } from "@/lib/faces/numerals-layout";
import { faceColorways } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";
import { EVERY_STATE, expectApart, expectInside, expectReadable, faceProps, feed, SIZES, win } from "./face-kit";

const paint = (partial: Partial<FaceProps> & { feeds: readonly DeviceFeed[] }) =>
  renderToStaticMarkup(createElement(NumeralsFace, faceProps(partial))).replace(/ /g, " ");

describe("numerals layout", () => {
  it("fills the box in one direction and never spills in the other", () => {
    for (const [w, h] of [[540, 230], [358, 300], [360, 200], [900, 100]]) {
      for (const digits of [1, 2, 3, 4]) {
        for (const sign of [true, false]) {
          const f = fitFigure(digits, w, h, sign);
          expect(f.w).toBeLessThanOrEqual(w + 0.5);
          expect(f.h).toBeLessThanOrEqual(h + 0.5);
          expect(f.w > w * 0.94 || f.h > h * 0.94, `${w}x${h} ${digits}`).toBe(true);
          expect(f.stretch).toBeGreaterThanOrEqual(ARCHIVO.minStretch);
          expect(f.stretch).toBeLessThanOrEqual(ARCHIVO.maxStretch);
        }
      }
    }
    expect(digitEm(100)).toBeCloseTo(0.625, 2);
  });

  it("keeps the stage and the strip apart, and every plan tappable", () => {
    for (const [w, h] of SIZES) {
      for (let n = 0; n <= 8; n += 1) {
        for (const digits of [2, 3]) {
          const p = numeralsPlan(n, w, h, digits);
          const page = { x: 0, y: 0, w, h };
          expect(p.items).toHaveLength(n);
          p.items.forEach((b) => {
            expectInside(page, b);
            expect(Math.min(b.w, b.h)).toBeGreaterThanOrEqual(44);
          });
          const parts = [p.figure, p.words, ...(p.name ? [p.name] : []), ...p.items];
          parts.forEach((b) => expectInside(page, b, `${w}x${h} n=${n}`));
          expectApart(parts);
          expect(p.figure.h).toBeGreaterThan(h * 0.24);
        }
      }
    }
  });
});

describe("numerals stage", () => {
  it("walks the live plans, most urgent first, and leaves the rest in the strip", () => {
    expect(stageOrder(EVERY_STATE).map((f) => f.id)).toEqual(["opencode", "claude", "nightly", "openai", "grok-sub"]);
    // With nothing better, whatever there is.
    expect(stageOrder([EVERY_STATE[3], EVERY_STATE[7]]).map((f) => f.id)).toEqual(["kimi", "cursor"]);
  });

  it("advances, wraps, and starts over when the plan on stage left", () => {
    expect(nextOnStage(["a", "b", "c"], "a")).toBe("b");
    expect(nextOnStage(["a", "b", "c"], "c")).toBe("a");
    expect(nextOnStage(["a", "b"], "gone")).toBe("a");
    expect(nextOnStage([], "a")).toBeNull();
    expect(DWELL_MS.crit).toBeGreaterThan(DWELL_MS.warn);
    expect(DWELL_MS.warn).toBeGreaterThan(DWELL_MS.ok);
  });

  it("calls a plan up when it turns critical, once, and never a stale one", () => {
    const hot = [feed("a", [win("W", 20)]), feed("b", [win("W", 95)]), feed("c", [win("W", 99)], { st: 1 })];
    expect(newlyCritical(hot, new Set())).toBe("b");
    expect(newlyCritical(hot, new Set(["b"]))).toBeNull();
  });
});

describe("numerals face", () => {
  it("stages the most urgent plan and lists all of them", () => {
    for (const [width, height] of SIZES) {
      const html = paint({ feeds: EVERY_STATE, width, height });
      // The stage, and one button per plan.
      expect(html.match(/<button/g)).toHaveLength(9);
      expect(html).toContain(">120<");
      expect(html).toContain("back in 9 d 17 h");
      expect(html).toContain("Used up");
      expect(html).toContain('aria-current="true"');
      expect(html).toContain("idle");
      expect(html).not.toMatch(/NaN|undefined|Infinity/);
    }
  });

  it("gives a single plan the whole screen with its windows in the strip", () => {
    const html = paint({ feeds: [EVERY_STATE[1]] });
    expect(html).not.toContain("<button");
    for (const s of [">62<", "5 hours", "Week", "48%", "At this pace, full around 3:40 pm"]) expect(html).toContain(s);
    expect(paint({ feeds: [EVERY_STATE[3]] })).toContain("Nothing used yet");
    expect(paint({ feeds: [EVERY_STATE[7]] })).toContain("Waiting for the first reading");
    expect(paint({ feeds: [] })).toContain("No plans to show");
  });

  it("goes quiet when the link is lost, and stands still when values snap", () => {
    const spec = faceColorways("numerals")[1];
    const html = paint({ feeds: [feed("codex", [win("W", 94)])], spec, offline: true });
    expect(html).toContain(">94<");
    expect(html).not.toContain(spec.crit);
    expect(html).not.toContain("@keyframes");
    expect(paint({ feeds: EVERY_STATE, motion: { snap: false, selfTest: false, startAt: null } })).toContain("@keyframes");
    expect(faceColorways("numerals")).toHaveLength(2);
    faceColorways("numerals").forEach(expectReadable);
  });
});
