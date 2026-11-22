"use client";

import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import {
  restingTrack,
  retarget,
  sampleSignature,
  sampleTrack,
  selfTestTrack,
  trackEnd,
  type Sample,
  type Track,
} from "@/lib/motion";

/** One value a tile animates: the dial (30 marks) or a row's bar (20 cells). */
export type MotionEntry = {
  key: string;
  kind: "dial" | "bar";
  target: number;
  wa: number;
  ca: number;
  /** Stale or tracked: drawn in dim, so it neither flashes nor runs the self-test. */
  muted?: boolean;
};

export type MotionOptions = {
  /** Snap every value (reduced motion, quiet hours, link lost); also cancels a running flash. */
  snap: boolean;
  /** Cold load: the values in this store's first targets run the self-test instead of appearing. */
  selfTest: boolean;
  /** The earliest a tween may start, epoch ms (the demo boundary + 1 s), or null for now. */
  startAt: number | null;
};

export type MotionSnapshot = ReadonlyMap<string, Sample>;

/** Animation frames while something moves, and a timer while everything waits (a demo boundary, a self-test hold). */
export type Scheduler = {
  frame(cb: () => void): number;
  cancelFrame(id: number): void;
  after(ms: number, cb: () => void): number;
  cancelAfter(id: number): void;
};

const browserScheduler: Scheduler = {
  frame: (cb) => window.requestAnimationFrame(cb),
  cancelFrame: (id) => window.cancelAnimationFrame(id),
  after: (ms, cb) => window.setTimeout(cb, ms),
  cancelAfter: (id) => window.clearTimeout(id),
};

type Wake = { kind: "frame" | "timer"; id: number };

/**
 * The animated values of one tile. Targets go in through `retarget`; samples
 * come out through `getSnapshot`, which only changes when a frame would draw
 * differently (a mark lights, a digit or colour changes, a flash phase turns),
 * so a tile re-renders when its picture changes, not on every frame.
 *
 * The store owns at most one pending wake-up: an animation frame while some
 * value is visibly moving, a timer to the next start while every moving value
 * is still waiting (nothing changes on screen then), and none at rest.
 */
export class MotionStore {
  private tracks = new Map<string, Track>();
  private kinds = new Map<string, MotionEntry["kind"]>();
  private snapshot: MotionSnapshot = new Map();
  private signature = "";
  private listeners = new Set<() => void>();
  private wake: Wake | null = null;
  /** Whether a first set of targets has been taken: only those can run the self-test. */
  private primed = false;

  constructor(
    private readonly clock: () => number = Date.now,
    private readonly scheduler: Scheduler = browserScheduler,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): MotionSnapshot => this.snapshot;

  /** The pending wake-up, for tests. */
  pending(): Wake | null {
    return this.wake;
  }

  retarget(entries: readonly MotionEntry[], opts: MotionOptions): void {
    const now = this.clock();
    const next = new Map<string, Track>();
    const cold = opts.selfTest && !opts.snap && !this.primed;
    this.kinds.clear();
    for (const e of entries) {
      const prev = this.tracks.get(e.key);
      this.kinds.set(e.key, e.kind);
      if (!prev && cold && !e.muted) next.set(e.key, selfTestTrack(e.key, e.target, e.wa, e.ca, now));
      else if (!prev) next.set(e.key, restingTrack(e.key, e.target, e.wa, e.ca));
      else next.set(e.key, retarget(prev, e.key, e.target, e.wa, e.ca, now, { ...opts, muted: e.muted }));
    }
    if (entries.length > 0) this.primed = true;
    this.tracks = next;
    this.tick();
  }

  private onWake = (): void => {
    this.wake = null;
    this.tick();
  };

  /** Samples every track at the clock, publishes a new snapshot if a frame changed, and arranges the next wake-up. */
  private tick(): void {
    const now = this.clock();
    const samples = new Map<string, Sample>();
    const parts: string[] = [];
    let animating = false;
    let nextStart = Infinity;
    for (const [key, track] of this.tracks) {
      const s = sampleTrack(track, now);
      samples.set(key, s);
      parts.push(`${key}=${sampleSignature(s, this.kinds.get(key) ?? "dial")}`);
      if (now >= trackEnd(track)) continue;
      if (now >= track.start) animating = true;
      else nextStart = Math.min(nextStart, track.start);
    }
    const signature = parts.join(";");
    if (signature !== this.signature) {
      this.signature = signature;
      this.snapshot = samples;
      for (const listener of this.listeners) listener();
    }
    if (animating) {
      if (this.wake?.kind === "frame") return;
      this.stop();
      this.wake = { kind: "frame", id: this.scheduler.frame(this.onWake) };
    } else {
      this.stop();
      if (nextStart !== Infinity) this.wake = { kind: "timer", id: this.scheduler.after(Math.max(0, nextStart - now), this.onWake) };
    }
  }

  /** Cancels the pending wake-up (unmount); the next retarget arranges a new one. */
  stop(): void {
    if (this.wake?.kind === "frame") this.scheduler.cancelFrame(this.wake.id);
    else if (this.wake?.kind === "timer") this.scheduler.cancelAfter(this.wake.id);
    this.wake = null;
  }
}

/**
 * A tile's animated values. Before the store has sampled a key (the render
 * that first sees it), the target is returned at rest; the layout effect then
 * retargets and the store re-renders before paint.
 */
export function useMotion(entries: readonly MotionEntry[], opts: MotionOptions): (entry: MotionEntry) => Sample {
  const [store] = useState(() => new MotionStore());
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const key = entries.map((e) => `${e.key}:${e.kind}:${e.target}:${e.wa}:${e.ca}:${e.muted ? 1 : 0}`).join("|");

  useLayoutEffect(() => {
    store.retarget(entries, opts);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the entries' content and the options
  }, [store, key, opts.snap, opts.selfTest, opts.startAt]);

  useLayoutEffect(() => () => store.stop(), [store]);

  return (entry) => {
    const s = snapshot.get(entry.key);
    if (s) return s;
    const rest = restingTrack(entry.key, entry.target, entry.wa, entry.ca);
    return sampleTrack(rest, 0);
  };
}
