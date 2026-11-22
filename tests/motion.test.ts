import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { bracketColor, motionEntries, motionInk, PhoneTile, sameTileProps, glyphInk } from "@/components/phone-tile";
import { MotionStore, type MotionEntry } from "@/components/use-motion";
import {
  addSkewSample,
  beatsNeedle,
  clockSkew,
  crossedUp,
  MAX_BACKOFF_MS,
  nextPollAt,
  selfTestDigits,
  demoTweenStart,
  easeOutCubic,
  FLASH_MS,
  levelIndex,
  needleBeatPlan,
  nextDemoPoll,
  restingTrack,
  retarget,
  sampleSignature,
  sampleTrack,
  selfTestTrack,
  SELF_TEST_HOLD_MS,
  trackEnd,
  TWEEN_MS,
  tweenCommitAt,
  type Track,
} from "@/lib/motion";
import { CRIT_BEAT_MS } from "@/lib/phone-chrome";
import { THEME_PRESETS, unlitColor, type ThemeSpec } from "@/lib/theme";
import { tileLayout } from "@/lib/tile-layout";
import type { DeviceFeed } from "@/lib/types";

const spec = (THEME_PRESETS as unknown as ThemeSpec[])[0];
const LIVE = { snap: false, startAt: null };

/** A tween from `from` to `to` that started at t = 0 (wa 70, ca 90). */
function tween(from: number, to: number, wa = 70, ca = 90): Track {
  return retarget(restingTrack("k", from, wa, ca), "k", to, wa, ca, 0, LIVE);
}

describe("the timing rule", () => {
  it("eases out cubic over 450 ms", () => {
    expect(TWEEN_MS).toBe(450);
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 6);
    expect(easeOutCubic(-1)).toBe(0);
    expect(easeOutCubic(2)).toBe(1);
  });

  it("follows shown from the start value to the target, then commits", () => {
    const t = tween(58, 74);
    expect(sampleTrack(t, 0).shown).toBe(58);
    expect(sampleTrack(t, 225).shown).toBeCloseTo(58 + 16 * 0.875, 6);
    expect(sampleTrack(t, 449).shown).toBeLessThan(74);
    expect(sampleTrack(t, 450).shown).toBe(74);
  });

  it("counts the digits on whole numbers and skips missed integers", () => {
    const t = tween(3, 93);
    const values = [0, 16, 32, 48].map((ms) => sampleTrack(t, ms).value);
    expect(values.every(Number.isInteger)).toBe(true);
    expect(values[1] - values[0]).toBeGreaterThan(1);
  });

  it("snaps on a new key, under snap, and keeps a running track for an unchanged target", () => {
    const running = tween(10, 60);
    expect(retarget(running, "other", 80, 70, 90, 100, LIVE)).toEqual(restingTrack("other", 80, 70, 90));
    expect(retarget(running, "k", 80, 70, 90, 100, { snap: true, startAt: null })).toEqual(restingTrack("k", 80, 70, 90));
    expect(retarget(running, "k", 60, 70, 90, 100, LIVE)).toBe(running);
    expect(retarget(undefined, "k", 60, 70, 90, 100, LIVE)).toEqual(restingTrack("k", 60, 70, 90));
  });

  it("tweens an interrupting poll on from the value shown at that moment", () => {
    const first = tween(10, 60);
    const mid = sampleTrack(first, 200).shown;
    const second = retarget(first, "k", 20, 70, 90, 200, LIVE);
    expect(second.from).toBeCloseTo(mid, 9);
    expect(second.start).toBe(200);
    expect(sampleTrack(second, 200).shown).toBeCloseTo(mid, 9);
  });

  it("holds the old value until a demo tween's start, and starts at once if that has passed", () => {
    const late = retarget(restingTrack("k", 58, 70, 90), "k", 74, 70, 90, 1000, { snap: false, startAt: 1800 });
    expect(late.start).toBe(1800);
    expect(sampleTrack(late, 1500)).toMatchObject({ shown: 58, value: 58, ink: null, idle: false });
    const past = retarget(restingTrack("k", 58, 70, 90), "k", 74, 70, 90, 2000, { snap: false, startAt: 1800 });
    expect(past.start).toBe(2000);
  });
});

describe("tween sizing (§1)", () => {
  it("holds 999→3 at three-digit size until commit", () => {
    const t = tween(999, 3);
    expect(sampleTrack(t, 100).minCells).toBe(3);
    expect(sampleTrack(t, 449).minCells).toBe(3);
    expect(sampleTrack(t, 450).minCells).toBe(2);
  });

  it("resizes 100→99 once, at commit", () => {
    const t = tween(100, 99);
    expect(sampleTrack(t, 10).minCells).toBe(3);
    expect(sampleTrack(t, 450).minCells).toBe(2);
  });

  it("runs the 999→3→100 sequence back to rest with no segment left lit", () => {
    let t = tween(999, 3, 50, 100);
    expect(sampleTrack(t, 450)).toMatchObject({ shown: 3, value: 3, idle: true });
    t = retarget(t, "k", 100, 50, 100, 1000, LIVE);
    expect(t.flash).toBe(true); // 3 → 100 crosses both ticks
    expect(sampleTrack(t, trackEnd(t))).toMatchObject({ shown: 100, value: 100, minCells: 3, ink: null, idle: true });
  });
});

describe("threshold flash (§4)", () => {
  it("knows an up-crossing from the rounded value", () => {
    expect(levelIndex(69.4, 70, 90)).toBe(0);
    expect(levelIndex(69.5, 70, 90)).toBe(1);
    expect(levelIndex(90, 70, 90)).toBe(2);
    expect(crossedUp(58, 74, 70, 90)).toBe(true);
    expect(crossedUp(84, 93, 70, 90)).toBe(true);
    expect(crossedUp(74, 84, 70, 90)).toBe(false);
    expect(crossedUp(93, 3, 70, 90)).toBe(false); // a reset tweens only
    expect(crossedUp(84, 74, 70, 90)).toBe(false); // a down-crossing tweens only
  });

  it("flashes text, off, text, level in four 60 ms phases at the end of the tween (450 → 690 ms)", () => {
    const t = tween(58, 74);
    expect(FLASH_MS).toBe(240);
    expect(sampleTrack(t, 449).brackets).toBeNull();
    const at = (ms: number) => sampleTrack(t, ms);
    expect([at(450), at(509)].map((s) => [s.ink, s.brackets])).toEqual([["text", "text"], ["text", "text"]]);
    expect([at(510).ink, at(510).brackets]).toEqual(["off", "off"]);
    expect([at(570).ink, at(570).brackets]).toEqual(["text", "text"]);
    expect([at(630).ink, at(630).brackets]).toEqual([null, "level"]);
    expect(at(689).idle).toBe(false);
    expect(at(690)).toMatchObject({ ink: null, brackets: null, idle: true, shown: 74 });
  });

  it("does not flash a reset or a fall", () => {
    const reset = tween(93, 3);
    expect(reset.flash).toBe(false);
    expect(trackEnd(reset)).toBe(TWEEN_MS);
    expect(sampleTrack(reset, 450).idle).toBe(true);
  });

  it("is cancelled by a snap (link lost, quiet, reduced motion)", () => {
    const t = tween(58, 74);
    expect(sampleTrack(t, 500).ink).toBe("text");
    const snapped = retarget(t, "k", 74, 70, 90, 500, { snap: true, startAt: null });
    expect(sampleTrack(snapped, 500)).toMatchObject({ ink: null, brackets: null, idle: true });
  });
});

describe("self-test (§4)", () => {
  it("lights every segment in text for 450 ms, then falls to the value over 450 ms", () => {
    const t = selfTestTrack("k", 58, 70, 90, 0);
    expect(SELF_TEST_HOLD_MS).toBe(450);
    expect(sampleTrack(t, 0)).toMatchObject({ shown: 100, value: 88, ink: "text", hold: true, minCells: 2 });
    expect(sampleTrack(t, 449).hold).toBe(true);
    const falling = sampleTrack(t, 500);
    expect(falling.hold).toBe(false);
    expect(falling.ink).toBeNull();
    expect(falling.shown).toBeLessThan(100);
    // The fall counts in the value's own cells: a 58% dial never shows 100 and shrinks.
    expect(falling.value).toBeLessThanOrEqual(99);
    expect(falling.minCells).toBe(2);
    expect(sampleTrack(t, 900)).toMatchObject({ shown: 58, value: 58, idle: true });
  });

  it("lights 888 for a three-digit value, and still holds a dial already at 100%", () => {
    expect(sampleTrack(selfTestTrack("k", 250, 70, 90, 0), 10)).toMatchObject({ value: 888, minCells: 3 });
    expect(sampleTrack(selfTestTrack("k", 100, 70, 90, 0), 10)).toMatchObject({ ink: "text", hold: true, idle: false });
    expect(sampleTrack(selfTestTrack("k", 100, 70, 90, 0), 900).idle).toBe(true);
  });
});

describe("colour follows the value shown (§4)", () => {
  it("changes level as the needle passes each tick, not when the poll lands", () => {
    const t = tween(58, 93);
    const levels = Array.from({ length: 46 }, (_, i) => sampleTrack(t, i * 10).level);
    expect(levels[0]).toBe(0);
    expect(levels).toContain(1); // the needle spends some frames between 70 and 90
    expect(levels.at(-1)).toBe(2);
    // Never steps back down on the way up.
    expect(levels.every((l, i) => i === 0 || l >= levels[i - 1])).toBe(true);
  });

  it("keeps the old reading's colour while a demo tween waits, and falls through the levels on a reset", () => {
    const late = retarget(restingTrack("k", 58, 70, 90), "k", 93, 70, 90, 1000, { snap: false, startAt: 1800 });
    expect(sampleTrack(late, 1500).level).toBe(0);
    const reset = tween(93, 3);
    expect(sampleTrack(reset, 0).level).toBe(2);
    expect(sampleTrack(reset, 450).level).toBe(0);
  });

  it("gives frames that differ only in colour different signatures", () => {
    const a = sampleTrack(tween(58, 93), 0);
    expect(sampleSignature(a, "dial")).not.toBe(sampleSignature({ ...a, level: 1 }, "dial"));
  });
});

describe("the flash after an interrupt", () => {
  it("still flashes a crossing the needle passed before an interrupting poll", () => {
    // 58 → 74 is interrupted at 400 ms (the needle already past 70) by 80: the crossing has not been shown.
    const first = tween(58, 74);
    expect(levelIndex(sampleTrack(first, 400).shown, 70, 90)).toBe(1);
    const second = retarget(first, "k", 80, 70, 90, 400, LIVE);
    expect(second.flash).toBe(true);
    expect(second.base).toBe(0);
  });

  it("does not flash again once the crossing has committed", () => {
    const first = tween(58, 74);
    const second = retarget(first, "k", 80, 70, 90, 2000, LIVE);
    expect(second.flash).toBe(false);
    expect(second.base).toBe(1);
  });

  it("never flashes a muted (stale or tracked) feed", () => {
    const t = retarget(restingTrack("k", 58, 70, 90), "k", 93, 70, 90, 0, { ...LIVE, muted: true });
    expect(t.flash).toBe(false);
    expect(sampleTrack(t, 450)).toMatchObject({ ink: null, brackets: null, idle: true });
  });
});

describe("self-test numerals", () => {
  it("counts from 88 to the reading in the reading's cells, and never shows 100 for a two-digit value", () => {
    expect(selfTestDigits(58)).toBe(88);
    expect(selfTestDigits(99.4)).toBe(88);
    expect(selfTestDigits(100)).toBe(888);
    const t = selfTestTrack("k", 99, 70, 90, 0);
    const fall = Array.from({ length: 46 }, (_, i) => sampleTrack(t, SELF_TEST_HOLD_MS + i * 10));
    expect(fall.every((s) => s.value >= 88 && s.value <= 99 && s.minCells === 2)).toBe(true);
    expect(fall.at(-1)?.value).toBe(99);
  });

  it("counts 888 down to a three-digit reading, in the target's colour, and marks the frames as a test", () => {
    const t = selfTestTrack("k", 250, 70, 90, 0);
    expect(sampleTrack(t, 10)).toMatchObject({ value: 888, minCells: 3, level: 2, test: true });
    const mid = sampleTrack(t, SELF_TEST_HOLD_MS + 100);
    expect(mid.value).toBeLessThan(888);
    expect(mid.value).toBeGreaterThan(250);
    expect(mid).toMatchObject({ level: 2, test: true, hold: false });
    // A 58% dial's fall from full scale stays ok-coloured: the test must not paint alert colours.
    expect(sampleTrack(selfTestTrack("k", 58, 70, 90, 0), SELF_TEST_HOLD_MS + 10).level).toBe(0);
    expect(sampleTrack(t, 2000)).toMatchObject({ test: false, idle: true });
  });

  it("keeps holding when a poll interrupts the hold, then falls to the new reading without a flash", () => {
    const t = selfTestTrack("k", 58, 70, 90, 0);
    const next = retarget(t, "k", 74, 70, 90, 200, LIVE);
    expect(next).toMatchObject({ hold: true, start: SELF_TEST_HOLD_MS, to: 74, flash: false });
    expect(sampleTrack(next, 300)).toMatchObject({ hold: true, ink: "text" });
    expect(sampleTrack(next, SELF_TEST_HOLD_MS + TWEEN_MS)).toMatchObject({ shown: 74, idle: true });
  });

  it("runs the fall out on its own clock when a poll interrupts it, in the new reading's colour", () => {
    // A 58% tile is mid-fall (shown about 95, which would draw crit) when a demo poll brings 74 with a start 1 s away.
    const t = selfTestTrack("k", 58, 70, 90, 0);
    const at = SELF_TEST_HOLD_MS + 20;
    expect(levelIndex(sampleTrack(t, at).shown, 70, 90)).toBe(2);
    const next = retarget(t, "k", 74, 70, 90, at, { snap: false, startAt: at + 1000 });
    // Still the self-test: no wait at the fall's value, no alert colour or halo from it, and no flash.
    expect(next).toMatchObject({ hold: true, start: SELF_TEST_HOLD_MS, to: 74, flash: false });
    expect(sampleTrack(next, at)).toMatchObject({ test: true, level: 1, idle: false });
    expect(sampleTrack(next, at + 100).shown).toBeLessThan(sampleTrack(next, at).shown);
    expect(sampleTrack(next, SELF_TEST_HOLD_MS + TWEEN_MS)).toMatchObject({ shown: 74, value: 74, test: false, idle: true });
    // Once the test has ended, a new reading is an ordinary tween (58 → 74 flashes).
    const after = retarget(t, "k", 74, 70, 90, SELF_TEST_HOLD_MS + TWEEN_MS, LIVE);
    expect(after).toMatchObject({ hold: false, from: 58, flash: true });
  });
});

describe("the aura's commit time", () => {
  it("is the end of the tiles' tweens: the demo start or the poll's landing, whichever is later, + 450 ms", () => {
    expect(tweenCommitAt({ snap: false, tweenAt: null, landed: 5000 })).toBe(5000 + TWEEN_MS);
    // A demo poll that lands 150 ms after the boundary waits for boundary + 1 s.
    expect(tweenCommitAt({ snap: false, tweenAt: 5850, landed: 5000 })).toBe(5850 + TWEEN_MS);
    // One that lands after its start (a cold load mid-step, a slow fetch) tweens from when it landed.
    expect(tweenCommitAt({ snap: false, tweenAt: 3000, landed: 5000 })).toBe(5000 + TWEEN_MS);
    expect(tweenCommitAt({ snap: true, tweenAt: 5850, landed: 5000 })).toBe(0);
  });

  it("waits out the cold-load lamp test from the landing, whatever the demo clock says", () => {
    const end = 5000 + SELF_TEST_HOLD_MS + TWEEN_MS;
    expect(tweenCommitAt({ snap: false, tweenAt: null, landed: 5000, lampTest: true })).toBe(end);
    // A demo cold load mid-step: the start is long past, but the test still runs its hold and fall.
    expect(tweenCommitAt({ snap: false, tweenAt: 1000, landed: 5000, lampTest: true })).toBe(end);
    expect(tweenCommitAt({ snap: false, tweenAt: 6400, landed: 5000, lampTest: true })).toBe(end);
    expect(tweenCommitAt({ snap: true, tweenAt: null, landed: 5000, lampTest: true })).toBe(0);
  });
});

describe("the 100%+ needle beat", () => {
  it("beats for a settled reading that rounds to 100 or more", () => {
    expect(beatsNeedle({ value: 100, idle: true })).toBe(true);
    expect(beatsNeedle({ value: 99, idle: true })).toBe(false);
    expect(beatsNeedle({ value: 100, idle: false })).toBe(false);
    // 99.6% draws "100", so its needle beats.
    expect(beatsNeedle(sampleTrack(restingTrack("k", 99.6, 70, 90), 0))).toBe(true);
    expect(beatsNeedle(sampleTrack(restingTrack("k", 99.4, 70, 90), 0))).toBe(false);
  });

  it("runs only for a fresh tile with live ambient light", () => {
    const on = needleBeatPlan({ beating: true, muted: false, ambient: "live" });
    expect(on).toMatchObject({ kind: "loop", period: CRIT_BEAT_MS });
    if (on.kind === "loop") {
      expect(on.frames[0]).toEqual({ offset: 0, opacity: 1 });
      // Between the peaks (160 ms) the crit copy is gone and the text needle shows.
      expect(on.frames.find((f) => Math.abs(f.offset - 160 / 1400) < 0.02)?.opacity ?? 0).toBe(0);
    }
    expect(needleBeatPlan({ beating: false, muted: false, ambient: "live" }).kind).toBe("off");
    expect(needleBeatPlan({ beating: true, muted: true, ambient: "live" }).kind).toBe("off");
    expect(needleBeatPlan({ beating: true, muted: false, ambient: "static" }).kind).toBe("off");
    expect(needleBeatPlan({ beating: true, muted: false, ambient: "off" }).kind).toBe("off");
  });
});

describe("demo clock (§4)", () => {
  const origin = 1_000_000;

  it("schedules each poll 150 ms after the next 8 s boundary, server time", () => {
    expect(nextDemoPoll(origin, origin)).toBe(origin + 150);
    expect(nextDemoPoll(origin + 149, origin)).toBe(origin + 150);
    expect(nextDemoPoll(origin + 150, origin)).toBe(origin + 8150);
    expect(nextDemoPoll(origin + 3 * 8000 + 7000, origin)).toBe(origin + 4 * 8000 + 150);
  });

  it("starts a demo tween 1 s after the boundary the server answered for, counting a 500 ms early poll as the next step", () => {
    expect(demoTweenStart(origin + 3 * 8000 + 250, origin)).toBe(origin + 3 * 8000 + 1000);
    expect(demoTweenStart(origin + 3 * 8000 - 300, origin)).toBe(origin + 3 * 8000 + 1000);
    expect(demoTweenStart(origin + 3 * 8000 - 600, origin)).toBe(origin + 2 * 8000 + 1000);
  });

  it("estimates the server clock offset at the request midpoint", () => {
    expect(clockSkew(10_500, 1000, 2000)).toBe(9000);
  });

  it("trusts the tightest of the last five round trips", () => {
    let est = addSkewSample([], { rtt: 300, skew: 10 });
    expect(est.skew).toBe(10); // the first sample counts, however slow
    est = addSkewSample(est.samples, { rtt: 100, skew: 20 });
    expect(est.skew).toBe(20);
    est = addSkewSample(est.samples, { rtt: 900, skew: 99 });
    expect(est.skew).toBe(20);
    for (let i = 0; i < 4; i += 1) est = addSkewSample(est.samples, { rtt: 400 + i, skew: 30 + i });
    // The 100 ms sample has aged out; the tightest left is the 400 ms one.
    expect(est.samples).toHaveLength(5);
    expect(est.skew).toBe(30);
  });
});

describe("the poll schedule", () => {
  const origin = 1_000_000;
  const base = { now: origin, skew: 0, origin: null, lastSlot: null, lastAttempt: origin - 500, interval: 2000, failures: 0 };

  it("polls one interval after the last attempt outside the demo", () => {
    expect(nextPollAt(base)).toEqual({ at: origin + 1500, slot: null });
    expect(nextPollAt({ ...base, lastAttempt: origin - 5000 }).at).toBe(origin);
  });

  it("backs off from now while the link is down, doubling up to 15 s", () => {
    expect(nextPollAt({ ...base, failures: 1 }).at).toBe(origin + 2000);
    expect(nextPollAt({ ...base, failures: 3 }).at).toBe(origin + 8000);
    expect(nextPollAt({ ...base, failures: 20 }).at).toBe(origin + MAX_BACKOFF_MS);
  });

  it("puts demo polls on the server's grid, in local time", () => {
    const demo = { ...base, origin };
    expect(nextPollAt(demo)).toEqual({ at: origin + 150, slot: origin + 150 });
    // The server is 500 ms ahead: its next slot is a step later, and lands 500 ms earlier here.
    expect(nextPollAt({ ...demo, skew: 500 })).toEqual({ at: origin + 8150 - 500, slot: origin + 8150 });
  });

  it("never polls a demo slot twice, even when the timer fires early or the skew wobbles", () => {
    const demo = { ...base, origin, now: origin + 140, lastSlot: origin + 150 };
    expect(nextPollAt(demo).slot).toBe(origin + 8150);
  });

  it("keeps a backed-off demo on its grid", () => {
    const next = nextPollAt({ ...base, origin, interval: 8000, failures: 3 });
    expect(next.slot).toBe(origin + 16_150);
  });
});

describe("MotionStore", () => {
  /**
   * A fake browser: frames and timers are cancelled one id at a time, as rAF and
   * setTimeout are, so a leaked wake-up stays visible in `pending()`.
   */
  function harness() {
    let now = 0;
    let nextId = 1;
    const frames = new Map<number, () => void>();
    const timers = new Map<number, { at: number; cb: () => void }>();
    const store = new MotionStore(() => now, {
      frame: (cb) => {
        const id = nextId++;
        frames.set(id, cb);
        return id;
      },
      cancelFrame: (id) => {
        frames.delete(id);
      },
      after: (ms, cb) => {
        const id = nextId++;
        timers.set(id, { at: now + ms, cb });
        return id;
      },
      cancelAfter: (id) => {
        timers.delete(id);
      },
    });
    let notified = 0;
    let frameRuns = 0;
    store.subscribe(() => {
      notified += 1;
    });
    /** Runs frames (every `step` ms) and due timers in time order until `until`. */
    const run = (until: number, step = 16) => {
      for (;;) {
        const timer = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        const frameAt = frames.size ? now + step : Infinity;
        const at = Math.min(frameAt, timer ? timer[1].at : Infinity);
        if (at > until) {
          now = Math.max(now, until);
          return;
        }
        now = Math.max(now, at);
        if (timer && timer[1].at <= now) {
          timers.delete(timer[0]);
          timer[1].cb();
        } else {
          const batch = [...frames.values()];
          frames.clear();
          frameRuns += 1;
          for (const cb of batch) cb();
        }
      }
    };
    return {
      store,
      run,
      pending: () => frames.size + timers.size,
      frames: () => frames.size,
      timers: () => timers.size,
      frameRuns: () => frameRuns,
      notified: () => notified,
      set: (t: number) => (now = t),
      now: () => now,
    };
  }
  const LIVE_OPTS = { snap: false, selfTest: false, startAt: null };
  const dial = (target: number): MotionEntry => ({ key: "d", kind: "dial", target, wa: 70, ca: 90 });

  it("shows a new value at rest, and runs no frame loop while nothing moves", () => {
    const h = harness();
    h.store.retarget([dial(40)], LIVE_OPTS);
    expect(h.store.getSnapshot().get("d")).toMatchObject({ shown: 40, idle: true });
    expect(h.pending()).toBe(0);
  });

  it("re-renders about once per lit segment during a tween, and stops at rest", () => {
    const h = harness();
    h.store.retarget([dial(0)], LIVE_OPTS);
    const before = h.notified();
    h.store.retarget([dial(100)], LIVE_OPTS);
    h.run(2000);
    const renders = h.notified() - before;
    // 450 ms at 16 ms frames is 29 frames; the slow tail of the ease repeats frames, which publish nothing.
    expect(renders).toBeGreaterThan(5);
    expect(renders).toBeLessThanOrEqual(30 + 8); // tween frames plus the four flash phases and commit
    expect(h.pending()).toBe(0);
    expect(h.store.getSnapshot().get("d")).toMatchObject({ shown: 100, idle: true });
  });

  it("keeps exactly one wake-up pending through interrupting polls, and none after stop()", () => {
    const h = harness();
    h.store.retarget([dial(0)], LIVE_OPTS);
    h.store.retarget([dial(100)], LIVE_OPTS);
    expect(h.pending()).toBe(1);
    h.run(100);
    // Polls land mid-tween, between frames: each used to request a second frame chain.
    for (const target of [30, 60, 90]) {
      h.store.retarget([dial(target)], LIVE_OPTS);
      expect(h.pending()).toBe(1);
      expect(h.store.pending()?.kind).toBe("frame");
    }
    h.run(200);
    expect(h.pending()).toBe(1);
    h.store.stop();
    expect(h.pending()).toBe(0);
    expect(h.store.pending()).toBeNull();
  });

  it("sleeps on a timer, not frames, while a demo tween waits for its boundary", () => {
    const h = harness();
    h.store.retarget([dial(58)], LIVE_OPTS);
    h.store.retarget([dial(74)], { ...LIVE_OPTS, startAt: 800 });
    expect(h.store.pending()?.kind).toBe("timer");
    expect(h.frames()).toBe(0);
    // The retarget itself publishes once (no longer at rest); the wait publishes nothing and runs no frame.
    const before = h.notified();
    h.run(790);
    expect(h.notified() - before).toBe(0);
    expect(h.frameRuns()).toBe(0);
    expect(h.store.getSnapshot().get("d")?.shown).toBe(58);
    h.run(3000);
    expect(h.store.getSnapshot().get("d")).toMatchObject({ shown: 74, idle: true });
    expect(h.pending()).toBe(0);
  });

  it("self-tests the first targets it takes, and only those", () => {
    const h = harness();
    h.store.retarget([dial(58)], { ...LIVE_OPTS, selfTest: true });
    expect(h.store.getSnapshot().get("d")).toMatchObject({ hold: true, ink: "text" });
    // The same entries again (strict mode, a re-render) do not restart it.
    h.set(200);
    h.store.retarget([dial(58)], { ...LIVE_OPTS, selfTest: true });
    h.run(SELF_TEST_HOLD_MS + TWEEN_MS + 50);
    expect(h.store.getSnapshot().get("d")).toMatchObject({ shown: 58, idle: true });
    // A key that arrives later (a rotation, a new feed) appears at rest, even with selfTest still set.
    h.store.retarget([dial(58), { key: "r", kind: "bar", target: 40, wa: 70, ca: 90 }], { ...LIVE_OPTS, selfTest: true });
    expect(h.store.getSnapshot().get("r")).toMatchObject({ hold: false, test: false, idle: true });
    // Under snap there is no self-test.
    const quiet = harness();
    quiet.store.retarget([dial(58)], { snap: true, selfTest: true, startAt: null });
    expect(quiet.store.getSnapshot().get("d")).toMatchObject({ hold: false, idle: true });
    // An empty first roster (waiting tiles) does not use the self-test up.
    const empty = harness();
    empty.store.retarget([], { ...LIVE_OPTS, selfTest: true });
    empty.store.retarget([dial(58)], { ...LIVE_OPTS, selfTest: true });
    expect(empty.store.getSnapshot().get("d")).toMatchObject({ hold: true });
  });

  it("never self-tests or flashes a muted entry", () => {
    const h = harness();
    const muted = (target: number): MotionEntry => ({ ...dial(target), muted: true });
    h.store.retarget([muted(58)], { ...LIVE_OPTS, selfTest: true });
    expect(h.store.getSnapshot().get("d")).toMatchObject({ hold: false, idle: true });
    h.store.retarget([muted(93)], LIVE_OPTS);
    h.run(TWEEN_MS + 50);
    expect(h.store.getSnapshot().get("d")).toMatchObject({ shown: 93, ink: null, brackets: null, idle: true });
  });

  it("cancels a running flash on snap, and stop() ends the loop", () => {
    const h = harness();
    h.store.retarget([dial(58)], LIVE_OPTS);
    h.store.retarget([dial(74)], LIVE_OPTS);
    h.run(500);
    expect(h.store.getSnapshot().get("d")?.ink).toBe("text");
    h.store.retarget([dial(74)], { snap: true, selfTest: false, startAt: null });
    expect(h.store.getSnapshot().get("d")).toMatchObject({ ink: null, idle: true });
    expect(h.pending()).toBe(0);
    h.store.retarget([dial(10)], LIVE_OPTS);
    expect(h.pending()).toBe(1);
    h.store.stop();
    expect(h.pending()).toBe(0);
  });

  it("gives identical frames identical signatures", () => {
    const t = tween(58, 74);
    expect(sampleSignature(sampleTrack(t, 449.5), "dial")).toBe(sampleSignature(sampleTrack(t, 449.9), "dial"));
    expect(sampleSignature(sampleTrack(t, 0), "dial")).not.toBe(sampleSignature(sampleTrack(t, 450), "dial"));
  });
});

function feed(overrides: Partial<DeviceFeed> = {}): DeviceFeed {
  return {
    id: "a",
    n: "CLAUDE API",
    u: "usd",
    p: 74,
    lv: "warn",
    g: 0,
    wa: 70,
    ca: 90,
    w: [
      { k: "D", u: 74, l: 100, p: 74, lv: "warn", r: 40 },
      { k: "W", u: 29, l: 400, p: 29, lv: "ok", r: 5000 },
    ],
    ...overrides,
  };
}

describe("PhoneTile motion", () => {
  it("keys the dial and the rows apart, with thresholds and state, and animates nothing while waiting", () => {
    const keys = motionEntries(feed(), 2).map((e) => e.key);
    expect(keys).toEqual(["dial|D|a|70|90|", "row|W|a|70|90|"]);
    expect(motionEntries(feed({ st: 1 }), 2)[0].key).toBe("dial|D|a|70|90|stale");
    expect(motionEntries(feed({ ca: 95 }), 2)[0].key).toBe("dial|D|a|70|95|");
    expect(motionEntries(feed({ w: [] }), 2)).toEqual([]);
  });

  it("inks the self-test and flash phases", () => {
    const ink = glyphInk(spec, "warn", null);
    expect(motionInk(ink, { ink: "text" }, spec)).toMatchObject({ level: spec.text, needle: spec.text });
    // OFF shows the quiet unlit colour (line blended toward bg), the same as an unlit cell.
    expect(motionInk(ink, { ink: "off" }, spec)).toMatchObject({ level: unlitColor(spec), needle: unlitColor(spec) });
    expect(motionInk(ink, { ink: null }, spec)).toBe(ink);
    expect(bracketColor({ brackets: null }, spec, spec.warn)).toBe(spec.line);
    expect(bracketColor({ brackets: "text" }, spec, spec.warn)).toBe(spec.text);
    expect(bracketColor({ brackets: "off" }, spec, spec.warn)).toBe("transparent");
    expect(bracketColor({ brackets: "level" }, spec, spec.warn)).toBe(spec.warn);
  });

  it("re-renders a tile only when a feed's content changes", () => {
    const geom = tileLayout(1, 819, 277, [feed()], { viewport: { w: 851, h: 393 } })[0];
    const a = { geom, feed: feed(), spec };
    expect(sameTileProps(a, { ...a, feed: feed() })).toBe(true);
    expect(sameTileProps(a, { ...a, feed: feed({ p: 75 }) })).toBe(false);
    expect(sameTileProps(a, { ...a, fontEpoch: 1 })).toBe(false);
    // Omitted motion draws at rest (snap); live motion is a change.
    expect(sameTileProps(a, { ...a, motion: { snap: true, selfTest: false, startAt: null } })).toBe(true);
    expect(sameTileProps(a, { ...a, motion: { snap: false, selfTest: false, startAt: null } })).toBe(false);
  });

  it("skips a tile whose reading did not change when a demo poll moves the tween start", () => {
    const geom = tileLayout(1, 819, 277, [feed()], { viewport: { w: 851, h: 393 } })[0];
    const at = (startAt: number) => ({ snap: false, selfTest: false, startAt });
    const a = { geom, feed: feed(), spec, motion: at(1000) };
    expect(sameTileProps(a, { ...a, feed: feed(), motion: at(9000) })).toBe(true);
    expect(sameTileProps(a, { ...a, feed: feed({ p: 80 }), motion: at(9000) })).toBe(false);
    expect(sameTileProps(a, { ...a, motion: { ...at(1000), selfTest: true } })).toBe(false);
  });

  it("marks stale and tracked entries muted", () => {
    expect(motionEntries(feed(), 2).every((e) => !e.muted)).toBe(true);
    expect(motionEntries(feed({ st: 1 }), 2).every((e) => e.muted)).toBe(true);
  });

  it("draws the 100%+ needle beat only with live ambient light", () => {
    const full = feed({
      p: 100,
      lv: "crit",
      w: [
        { k: "D", u: 100, l: 100, p: 100, lv: "crit", r: 40 },
        { k: "W", u: 29, l: 400, p: 29, lv: "ok", r: 5000 },
      ],
    });
    const geom = tileLayout(1, 819, 277, [full], { viewport: { w: 851, h: 393 } })[0];
    const render = (ambient: "live" | "static" | "off", offline = false) =>
      renderToStaticMarkup(createElement(PhoneTile, { geom, feed: full, spec, ambient, offline }));
    // The beat copy is a crit needle in one overlay layer at opacity 0, whose opacity the client animates.
    const beat = new RegExp(`style="opacity:0;will-change:opacity"><svg[^>]*><path[^>]*fill="${spec.crit}"`);
    expect(render("live")).toMatch(beat);
    // One overlay per tile, holding the dial's needle (the 29% row does not beat).
    const overlays = render("live").match(new RegExp(`inset-0" style="opacity:0;will-change:opacity"><svg[^>]*>(.*?)</svg>`, "g")) ?? [];
    expect(overlays).toHaveLength(1);
    expect(overlays[0]?.match(/<path /g)).toHaveLength(1);
    expect(render("static")).not.toMatch(beat); // reduced motion: solid text
    expect(render("off")).not.toMatch(beat); // quiet
    expect(render("live", true)).not.toMatch(beat); // link lost
  });
});
