"use client";

import { useLayoutEffect, useRef } from "react";
import { phaseAt, type LightPlan } from "@/lib/phone-chrome";

/** How often a running loop is put back on the wall-clock phase (the timeline and Date.now() can drift apart). */
const RESYNC_MS = 60_000;

/** The part of an element `startLight` touches (a fake one in tests). */
export type LightTarget = {
  style: { opacity: string };
  animate?: (
    frames: Keyframe[],
    options: KeyframeAnimationOptions,
  ) => { currentTime: CSSNumberish | null; cancel(): void; ready?: Promise<unknown> };
};

/** The opacity a plan holds when it cannot run: a static plan's value, a loop's midpoint, or 0. */
export function heldOpacity(plan: LightPlan): number {
  if (plan.kind === "static") return plan.opacity;
  if (plan.kind === "off") return 0;
  const values = plan.frames.map((f) => f.opacity);
  return Math.round(((Math.min(...values) + Math.max(...values)) / 2) * 1000) / 1000;
}

/**
 * Applies a plan to an element: a held opacity, or one looping WAAPI
 * animation seeked to the wall-clock phase. Returns `sync` (seek again) and
 * `stop`. Without WAAPI a loop holds its midpoint, as reduced motion does.
 */
export function startLight(el: LightTarget, plan: LightPlan, now: () => number = Date.now): { sync(): void; stop(): void } {
  const none = { sync() {}, stop() {} };
  if (plan.kind !== "loop" || typeof el.animate !== "function") {
    el.style.opacity = String(heldOpacity(plan));
    return none;
  }
  el.style.opacity = "0";
  const anim = el.animate(
    plan.frames.map((f) => ({ offset: f.offset, opacity: f.opacity })),
    { duration: plan.period, iterations: Infinity, easing: "linear" },
  );
  const sync = () => {
    anim.currentTime = phaseAt(now(), plan.period);
  };
  sync();
  // A new animation is play-pending for about a frame; seek again once it really starts, so it is not a frame late.
  let live = true;
  anim.ready?.then(
    () => {
      if (live) sync();
    },
    () => undefined,
  );
  return {
    sync,
    stop: () => {
      live = false;
      anim.cancel();
    },
  };
}

/**
 * Drives an element's opacity from a `LightPlan` with the Web Animations API.
 * A loop starts on the wall-clock phase (`Date.now() % period`), so the aura,
 * every halo and (later) the CYD and its LED all beat together, and a
 * re-render never restarts it: the animation is only rebuilt when the plan
 * itself changes. Render the element with `heldOpacity(plan)` (0 for a loop)
 * so a static render is already right; everything else is set here, before paint.
 */
export function useLight<T extends Element>(plan: LightPlan) {
  const ref = useRef<T | null>(null);
  const key = JSON.stringify(plan);

  useLayoutEffect(() => {
    const el = ref.current as (T & ElementCSSInlineStyle) | null;
    if (!el?.style) return;
    const light = startLight(el as unknown as LightTarget, plan);
    if (plan.kind !== "loop") return light.stop;
    const id = window.setInterval(light.sync, RESYNC_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") light.sync();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      light.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the plan's content
  }, [key]);

  return ref;
}
