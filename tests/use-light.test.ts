import { describe, expect, it, vi } from "vitest";
import { heldOpacity, startLight, type LightTarget } from "@/components/use-light";
import { auraPlan, haloPlan } from "@/lib/phone-chrome";
import type { DeviceFeed } from "@/lib/types";

function fake(withAnimate = true) {
  const anim = { currentTime: null as CSSNumberish | null, cancel: vi.fn() };
  const animate = vi.fn(() => anim);
  const el: LightTarget = { style: { opacity: "" }, ...(withAnimate ? { animate } : {}) };
  return { el, anim, animate };
}

const crit: DeviceFeed = { id: "c", n: "C", u: "pct", p: 95, lv: "crit", g: 0, w: [{ k: "W", u: 95, l: 100, p: 95, lv: "crit", r: 60 }] };

describe("startLight", () => {
  it("loops on the wall-clock phase and re-seeks on sync", () => {
    const { el, anim, animate } = fake();
    let now = 1_400_000 + 250;
    const light = startLight(el, auraPlan("crit", "live", false), () => now);
    expect(animate).toHaveBeenCalledTimes(1);
    const [frames, options] = animate.mock.calls[0] as unknown as [Keyframe[], KeyframeAnimationOptions];
    expect(options).toMatchObject({ duration: 1400, iterations: Infinity, easing: "linear" });
    expect(frames[0]).toMatchObject({ offset: 0, opacity: 0.35 });
    expect(anim.currentTime).toBe(250);
    expect(el.style.opacity).toBe("0");
    // A hidden tab comes back later: sync puts it on the clock again.
    now += 3 * 1400 + 30;
    light.sync();
    expect(anim.currentTime).toBe(280);
    light.stop();
    expect(anim.cancel).toHaveBeenCalledTimes(1);
  });

  it("holds static and off plans without animating", () => {
    const { el, animate } = fake();
    startLight(el, auraPlan("warn", "static", false));
    expect(el.style.opacity).toBe("0.16");
    startLight(el, { kind: "off" });
    expect(el.style.opacity).toBe("0");
    expect(animate).not.toHaveBeenCalled();
  });

  it("holds a loop's midpoint where WAAPI is missing, as reduced motion does", () => {
    const { el } = fake(false);
    startLight(el, haloPlan(crit, "live"));
    expect(el.style.opacity).toBe("0.175");
    expect(heldOpacity(auraPlan("ok", "live", false))).toBeCloseTo(0.085, 3);
  });
});
