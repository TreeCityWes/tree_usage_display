import { atRest, litSegments, stepNeedle, type Needle } from "@/lib/needle";

/** Segments on every scale of the instrument, so one reading drives them all. */
export const SEGMENTS = 50;

const stillPreferred = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Moves the sign-in instrument. It writes to the DOM itself (the needle's angle
 * as `--n`, `data-on` on lit segments), so the form around it never re-renders
 * for a frame, and it asks for frames only while the needle is moving.
 */
export class NeedleDriver {
  private needle: Needle = { at: 0, speed: 0 };
  private level = 0;
  /** A reading held for a moment before the needle returns to `level`. */
  private visit: { to: number; until: number } | null = null;
  private root: HTMLElement | null = null;
  private segments: Element[][] = [];
  private lit = 0;
  private frame = 0;
  private last = 0;
  private testing = 0;

  /** Ref callback for the instrument's root element. */
  attach = (root: HTMLElement | null) => {
    if (!root) return;
    this.root = root;
    this.segments = Array.from({ length: SEGMENTS }, () => []);
    root.querySelectorAll("[data-seg]").forEach((el) => this.segments[Number(el.getAttribute("data-seg"))]?.push(el));
    this.lit = 0;
    this.draw();
    this.wake();
    return () => {
      cancelAnimationFrame(this.frame);
      window.clearTimeout(this.testing);
      this.frame = 0;
      this.root = null;
    };
  };

  /** Where the needle rests, 0 to 1. */
  setLevel(level: number) {
    this.level = level;
    this.wake();
  }

  /** The start-up check: the needle runs to the end of the scale and back, and every lamp lights. */
  selfTest() {
    if (stillPreferred()) return;
    this.reach(1, 430);
    const root = this.root;
    root?.setAttribute("data-test", "");
    window.clearTimeout(this.testing);
    this.testing = window.setTimeout(() => root?.removeAttribute("data-test"), 620);
  }

  /** Go to a reading for a moment, then back. */
  reach(to: number, ms: number) {
    if (stillPreferred()) return;
    this.visit = { to, until: performance.now() + ms };
    this.wake();
  }

  /** A small twitch, for a key press. */
  tap() {
    if (stillPreferred() || this.needle.speed > 1) return;
    this.needle.speed += 0.75;
    this.wake();
  }

  private wake() {
    if (this.frame || !this.root) return;
    if (stillPreferred()) {
      this.needle = { at: this.level, speed: 0 };
      this.draw();
      return;
    }
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.frame = 0;
    if (this.visit && now >= this.visit.until) this.visit = null;
    const target = this.visit?.to ?? this.level;
    this.needle = stepNeedle(this.needle, target, Math.max(0, now - this.last) / 1000);
    this.last = now;
    if (!this.visit && atRest(this.needle, target)) this.needle = { at: target, speed: 0 };
    else this.frame = requestAnimationFrame(this.tick);
    this.draw();
  };

  private draw() {
    this.root?.style.setProperty("--n", this.needle.at.toFixed(4));
    const lit = litSegments(this.needle.at, SEGMENTS);
    for (let i = Math.min(lit, this.lit); i < Math.max(lit, this.lit); i += 1) {
      for (const el of this.segments[i]) el.toggleAttribute("data-on", i < lit);
    }
    this.lit = lit;
  }
}
