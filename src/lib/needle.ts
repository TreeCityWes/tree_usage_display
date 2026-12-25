/**
 * The sign-in instrument: dial geometry and the needle's movement. A needle is
 * a damped spring, so it overshoots a little and settles, as a real one does.
 */

export type Needle = { at: number; speed: number };

/** Natural frequency (rad/s) and damping: a full sweep takes about a third of a second. */
const OMEGA = 13;
const ZETA = 0.62;
const STEP = 1 / 240;
/** The stops at either end of the scale. */
const LOW = -0.015;
const HIGH = 1.02;

/** Moves the needle toward `target` for `seconds`. Fixed steps, so it behaves the same at any frame rate. */
export function stepNeedle(needle: Needle, target: number, seconds: number): Needle {
  let { at, speed } = needle;
  // A tab that was in the background comes back with a huge gap: catch up at most a quarter second.
  for (let left = Math.min(seconds, 0.25); left > 1e-9; left -= STEP) {
    const dt = Math.min(STEP, left);
    speed += (OMEGA * OMEGA * (target - at) - 2 * ZETA * OMEGA * speed) * dt;
    at += speed * dt;
    if (at < LOW || at > HIGH) {
      at = at < LOW ? LOW : HIGH;
      speed *= -0.25;
    }
  }
  return { at, speed };
}

export function atRest({ at, speed }: Needle, target: number): boolean {
  return Math.abs(at - target) < 0.0015 && Math.abs(speed) < 0.01;
}

/** How many of `count` segments are lit at a reading of 0 to 1. */
export function litSegments(at: number, count: number): number {
  return Math.max(0, Math.min(count, Math.round(at * count)));
}

/** A point on a dial. Degrees clockwise from straight up, rounded so server and browser markup agree. */
export function dialPoint(cx: number, cy: number, r: number, degrees: number): [number, number] {
  const a = (degrees * Math.PI) / 180;
  const round = (n: number) => Math.round(n * 100) / 100;
  return [round(cx + r * Math.sin(a)), round(cy - r * Math.cos(a))];
}

/** One block of a segmented arc, from inner radius `r0` to outer `r1`. */
export function arcBlock(cx: number, cy: number, r0: number, r1: number, from: number, to: number): string {
  const [a, b, c, d] = [
    dialPoint(cx, cy, r1, from),
    dialPoint(cx, cy, r1, to),
    dialPoint(cx, cy, r0, to),
    dialPoint(cx, cy, r0, from),
  ];
  return `M${a.join(" ")}A${r1} ${r1} 0 0 1 ${b.join(" ")}L${c.join(" ")}A${r0} ${r0} 0 0 0 ${d.join(" ")}Z`;
}

/** "0:27" for a countdown. */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
