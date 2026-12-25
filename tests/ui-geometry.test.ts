import { describe, expect, it } from "vitest";
import { areaPath, chartRuns, linePath, nearestPoint, niceTicks, timeTicks } from "@/lib/ui-chart";
import { placeFloating } from "@/lib/ui-place";

const view = { width: 390, height: 844 };
const panel = { width: 200, height: 100 };

describe("placeFloating", () => {
  it("sits on the asked side, centred", () => {
    expect(placeFloating({ left: 180, top: 400, width: 20, height: 20 }, panel, view, { side: "top" })).toEqual({ left: 90, top: 292, side: "top" });
  });
  it("flips when there is no room, and stays on screen", () => {
    const at = placeFloating({ left: 380, top: 10, width: 10, height: 20 }, panel, view, { side: "top" });
    expect(at).toEqual({ left: 182, top: 38, side: "bottom" });
  });
  it("pins to the top left when the panel is larger than the screen", () => {
    expect(placeFloating({ left: 10, top: 10, width: 10, height: 10 }, { width: 900, height: 900 }, view)).toMatchObject({ left: 8, top: 8 });
  });
});

describe("chart geometry", () => {
  const id = (v: number) => v;
  it("breaks the line at gaps", () => {
    const runs = chartRuns([{ t: 0, v: 1 }, { t: 1, v: 2 }, { t: 2, v: null }, { t: 3, v: 4 }], id, id);
    expect(runs.map((r) => r.length)).toEqual([2, 1]);
    expect(linePath(runs[0])).toBe("M0 1L1 2");
    expect(linePath(runs[1])).toBe("M3 4h0.01");
    expect(areaPath(runs[0], 10)).toBe("M0 1L1 2L1 10L0 10Z");
    expect(areaPath(runs[1], 10)).toBe("");
  });
  it("picks round ticks that cover the data", () => {
    expect(niceTicks(100)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(7)).toEqual([0, 2, 4, 6, 8]);
    expect(niceTicks(0.3)).toEqual([0, 0.1, 0.2, 0.3]);
    expect(niceTicks(0)).toEqual([0, 1]);
  });
  it("puts time ticks on round local times", () => {
    const t0 = new Date(2026, 0, 5, 9, 7).getTime();
    const hours = timeTicks(t0, t0 + 6 * 3_600_000, 6).map((t) => new Date(t));
    expect(hours.map((d) => d.getHours())).toEqual([10, 11, 12, 13, 14, 15]);
    expect(hours.every((d) => d.getMinutes() === 0)).toBe(true);
    const days = timeTicks(t0, t0 + 7 * 86_400_000, 7).map((t) => new Date(t));
    expect(days).toHaveLength(7);
    expect(days.every((d) => d.getHours() === 0)).toBe(true);
    expect(timeTicks(5, 5, 4)).toEqual([]);
  });
  it("finds the nearest real reading", () => {
    const pts = [{ t: 0, v: 1 }, { t: 10, v: null }, { t: 20, v: 3 }];
    expect(nearestPoint(pts, 11)).toBe(2);
    expect(nearestPoint([], 1)).toBe(-1);
  });
});
