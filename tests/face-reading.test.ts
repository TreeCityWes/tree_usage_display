import { describe, expect, it } from "vitest";
import { endWords, etaWords, feedNotes, fitLine, packNotes, paceWords, plateGeom, plateHeight, sharedSize, shrinkTo, textW, timeLeft, windowClock, windowNoun, windowPace } from "@/lib/faces/reading";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

const win = (k: string, p: number, r?: number, extra: Partial<DeviceWindow> = {}): DeviceWindow => ({ k, u: p, l: 100, p, lv: "ok", ...(r === undefined ? {} : { r }), ...extra });
const feed = (w: DeviceWindow[], extra: Partial<DeviceFeed> = {}): DeviceFeed => ({ id: "f", n: "F", u: "%", p: 0, lv: "ok", g: 0, w, ...extra });

describe("window clock", () => {
  it("is exact when the code names the length", () => {
    expect(windowClock(win("5H", 10, 75))).toEqual({ share: 0.75, about: false });
    expect(windowClock(win("W", 10, 10080))).toEqual({ share: 0, about: false });
    expect(windowClock(win("H", 10, 0))).toEqual({ share: 1, about: false });
    expect(windowClock(win("7D", 10, 5040))).toEqual({ share: 0.5, about: false });
  });

  it("assumes 30 days for a month, and says so", () => {
    expect(windowClock(win("M", 10, 15 * 1440))).toEqual({ share: 0.5, about: true });
    // The first day of a 31-day month has more than 30 days left: the start, not a negative time.
    expect(windowClock(win("M", 10, 31 * 1440))).toEqual({ share: 0, about: true });
  });

  it("gives nothing it cannot derive", () => {
    expect(windowClock(win("BAL", 40, undefined, { d: "$5" }))).toBeNull();
    expect(windowClock(win("5H", 40))).toBeNull();
    expect(windowClock(win("5H", 40, 900))).toBeNull();
    expect(windowClock(win("M", 40, 60 * 1440))).toBeNull();
    expect(windowClock(win("SPRINT", 40, 900))).toBeNull();
    expect(windowClock(win("5H", 0, undefined, { i: 1 }))).toBeNull();
    expect(windowPace(win("5H", Number.NaN, 100))).toBeNull();
  });
});

describe("pace words", () => {
  it("names the side of an even spend", () => {
    expect(paceWords(win("5H", 62, 150))).toBe("12 over pace");
    expect(paceWords(win("5H", 40, 150))).toBe("10 under pace");
    expect(paceWords(win("5H", 51, 150))).toBe("on pace");
    expect(paceWords(win("5H", 1250, 150))).toBe("far over pace");
    expect(paceWords(win("BAL", 40))).toBe("");
  });

  it("is looser and marked when the length is assumed", () => {
    expect(paceWords(win("M", 70, 15 * 1440))).toBe("~20 over pace");
    expect(paceWords(win("M", 54, 15 * 1440))).toBe("about on pace");
  });
});

describe("words", () => {
  it("prints times, names and ends", () => {
    expect(timeLeft(134)).toBe("2h 14m");
    expect(timeLeft(0)).toBe("now");
    expect(windowNoun("5H")).toBe("5 hours");
    expect(windowNoun("1D")).toBe("1 day");
    expect(windowNoun("W")).toBe("Week");
    expect(windowNoun("X9")).toBe("X9");
    expect(endWords(win("BAL", 4, undefined, { d: "$9.60" }))).toEqual({ lead: "Left", value: "$9.60" });
    expect(endWords(win("BAL", 4))).toBeNull();
    expect(endWords(win("W", 4))).toBeNull();
    expect(endWords(win("W", 4, 60))).toEqual({ lead: "Resets", value: "1h 0m" });
    expect(etaWords("FULL ~3:40PM")).toBe("Full ~3:40PM");
    expect(etaWords("FULL NOW")).toBe("Full now");
  });

  it("orders a feed's notes: state, projection, reset, pace, money, the rest", () => {
    const texts = (f: DeviceFeed, withReset = true) => feedNotes(f, withReset).map((n) => n.text);
    expect(texts(feed([]))).toEqual(["No reading yet"]);
    expect(texts(feed([win("5H", 62, 150), win("W", 20, 900)], { eta: "FULL ~3PM" }))).toEqual(["Full ~3PM", "5H resets in 2h 30m", "12 over pace", "W 20%"]);
    expect(texts(feed([win("5H", 62, 150)]), false)).toEqual(["12 over pace"]);
    // A stale reading projects nothing and judges no pace.
    expect(texts(feed([win("5H", 62, 150)], { st: 1, eta: "FULL ~3PM" }))).toEqual(["Stale, not updating", "5H resets in 2h 30m"]);
    expect(texts(feed([win("5H", 0, undefined, { i: 1 })]))).toEqual(["No session running"]);
    expect(texts(feed([win("BAL", 40, undefined, { d: "$5.00" })], { pd: "$5.00" }))).toEqual(["$5.00 left"]);
  });
});

describe("fitting", () => {
  it("cuts text and packs notes inside the room given", () => {
    expect(fitLine("CLAUDE", 500, 14)).toBe("CLAUDE");
    const cut = fitLine("ANTIGRAVITY THIRD PARTY", 90, 14);
    expect(cut).toMatch(/…$/);
    expect(textW(cut, 14)).toBeLessThanOrEqual(90);
    expect(shrinkTo("CLAUDE", 10, 20, 12)).toBe(12);
    expect(sharedSize(["GROK", "ANTIGRAVITY THIRD PARTY"], 120, 20)).toBe(16);
    expect(sharedSize(["GROK"], 120, 20)).toBe(20);
    const q = (text: string) => ({ text, tone: "quiet" as const });
    expect(packNotes([q("aaaa"), q("bbbb"), q("cccc")], 60, 12, 2).map((l) => l.map((n) => n.text))).toEqual([["aaaa"], ["bbbb"]]);
    expect(packNotes([q("aaaa"), q("bbbb")], 200, 12, 2)).toHaveLength(1);
    expect(packNotes([q("a")], 200, 12, 0)).toEqual([]);
    expect(packNotes([q("Stale, not updating")], 60, 12, 2)[0][0].text).toBe("Stale");
  });

  it("sizes the percent plate to its room", () => {
    for (const room of [40, 90, 200]) {
      const h = plateHeight("100", 80, room);
      if (h > 10) expect(plateGeom("100", h, true).w).toBeLessThanOrEqual(room);
    }
    expect(plateHeight("7", 30, 500)).toBe(30);
  });
});
