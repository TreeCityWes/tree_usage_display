import { describe, expect, it } from "vitest";
import {
  byUrgency,
  etaForms,
  etaSentence,
  headlineWindow,
  isMuted,
  otherWindows,
  plainDuration,
  severity,
  windowSentence,
  wholePct,
} from "@/lib/faces/plain-words";
import type { DeviceFeed, DeviceWindow } from "@/lib/types";

const win = (k: string, p: number, extra: Partial<DeviceWindow> = {}): DeviceWindow => ({
  k, u: p, l: 100, p, lv: p >= 90 ? "crit" : p >= 70 ? "warn" : "ok", r: 180, ...extra,
});
const idle = (k: string): DeviceWindow => ({ k, u: 0, l: 100, p: 0, lv: "ok", i: 1 });
const feed = (id: string, w: DeviceWindow[], extra: Partial<DeviceFeed> = {}): DeviceFeed => {
  const p = Math.max(0, ...w.filter((x) => x.i !== 1).map((x) => x.p));
  return { id, n: id.toUpperCase(), u: "%", p, lv: p >= 90 ? "crit" : p >= 70 ? "warn" : "ok", g: 0, w, ...extra };
};
/** Sentences keep a figure and its unit together with a no-break space. */
const say = (...a: Parameters<typeof windowSentence>) => windowSentence(...a).replace(/ /g, " ");

describe("plain readings", () => {
  it("leads with the fullest live window, then an idle one, then nothing", () => {
    const f = feed("a", [win("5H", 20), win("W", 80), idle("M")]);
    expect(headlineWindow(f)?.k).toBe("W");
    expect(otherWindows(f).map((w) => w.k)).toEqual(["5H", "M"]);
    expect(headlineWindow(feed("b", [idle("5H")]))?.k).toBe("5H");
    expect(headlineWindow(feed("c", []))).toBeUndefined();
  });

  it("says durations without false precision", () => {
    expect(plainDuration(0)).toBe("under a minute");
    expect(plainDuration(NaN)).toBe("under a minute");
    expect(plainDuration(41)).toBe("41 min");
    expect(plainDuration(161)).toBe("2 h 41 min");
    expect(plainDuration(120)).toBe("2 h");
    expect(plainDuration(5861)).toBe("4 d 1 h");
    expect(plainDuration(100, true)).toBe("100 min");
    expect(plainDuration(161, true)).toBe("3 h");
    expect(plainDuration(1421, true)).toBe("24 h");
    expect(plainDuration(2861, true)).toBe("2 d");
  });

  it("finishes the percent in plain words in every state", () => {
    const f = feed("a", [win("W", 62)]);
    expect(say(f, f.w[0])).toBe("used this week, resets in 3 h");
    expect(say(f, win("5H", 62))).toBe("used of the 5-hour limit, resets in 3 h");
    expect(say(f, win("X", 62, { r: undefined }))).toBe("used of the X limit");
    expect(say(f, win("BAL", 41, { d: "$8.85", r: 10 }))).toBe("of the balance used, $8.85 left");
    expect(say(f, win("M", 37, { d: "$18.50" }))).toBe("used this month, $18.50 spent, resets in 3 h");
    expect(say(f, win("W", 100))).toBe("used this week, back in 3 h");
    expect(say(f, f.w[0], { offline: true })).toBe("used this week when the link dropped");
    expect(say({ ...f, st: 1, age: 42 }, f.w[0])).toBe("used this week, read 42 min ago");
    expect(say({ ...f, st: 1 }, f.w[0])).toBe("used this week at the last reading");
    expect(say(f, idle("5H"), { brief: true })).toBe("Nothing used yet");
    expect(say(feed("b", []), undefined)).toBe("Waiting for the first reading");
  });

  it("turns the projection into a sentence and passes unknown text through", () => {
    expect(etaSentence("FULL ~3:40PM").replace(/ /g, " ")).toBe("At this pace, full around 3:40 pm");
    expect(etaSentence("FULL ~TUE 5PM").replace(/\u00a0/g, " ")).toBe("At this pace, full around Tue 5 pm");
    expect(etaSentence("FULL ~JAN 12").replace(/\u00a0/g, " ")).toBe("At this pace, full around Jan 12");
    expect(etaForms("FULL ~3:40PM")).toEqual(["Full at about 3:40PM", "Full ~3:40PM"]);
    expect(etaForms("FULL ~TUE 5PM")).toEqual(["Full about Tue 5PM", "Full ~Tue 5PM"]);
    expect(etaForms("FULL ~JAN 12")).toEqual(["Full about Jan 12", "Full ~Jan 12"]);
    expect(etaForms("FULL NOW")).toEqual(["Full now"]);
    expect(etaSentence("SOON")).toBe("SOON");
    expect(etaSentence(undefined)).toBe("");
  });

  it("grades severity by the printed percent", () => {
    expect(severity(win("W", 99.6))).toBe("full");
    expect(severity(win("W", 99.4))).toBe("crit");
    expect(severity(win("W", 75))).toBe("warn");
    expect(severity(idle("W"))).toBe("ok");
    expect(wholePct(NaN)).toBe(0);
    expect(wholePct(-4)).toBe(0);
  });

  it("orders by urgency: live by level, a projection first among equals, then idle, stale, tracked, waiting", () => {
    const list = [
      feed("waiting", []),
      feed("tracked", [win("W", 99)], { g: 1 }),
      feed("stale", [win("W", 98)], { st: 1 }),
      feed("idle", [idle("5H")]),
      feed("calm", [win("W", 60)]),
      feed("calm-eta", [win("W", 20)], { eta: "FULL ~3:40PM" }),
      feed("warn", [win("W", 75)]),
      feed("crit", [win("W", 95)]),
    ];
    expect(byUrgency(list).map((f) => f.id)).toEqual(["crit", "warn", "calm-eta", "calm", "idle", "stale", "tracked", "waiting"]);
    const twins = [feed("one", [win("W", 50)]), feed("two", [win("W", 50)])];
    expect(byUrgency(twins).map((f) => f.id)).toEqual(["one", "two"]);
    expect(isMuted(list[1], false)).toBe(true);
    expect(isMuted(list[4], false)).toBe(false);
    expect(isMuted(list[4], true)).toBe(true);
  });
});
