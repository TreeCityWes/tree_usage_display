import type { AlertLevel, DeviceFeed, DeviceWindow } from "@/lib/types";

/**
 * The default demo: a 64 s scripted story on four published-API feeds, built for
 * filming. Every number is synthetic (percent of a made-up budget) and the
 * payload carries demo=1, so screens show the DEMO label. The story is a pure
 * function of server time and the demo origin, so the phone and the CYD can
 * both poll on the same 8 s boundary and cross thresholds together.
 */

export const SHOWREEL_STEP_MS = 8_000;
export const SHOWREEL_STEPS = 8;
export const SHOWREEL_PERIOD_MS = SHOWREEL_STEP_MS * SHOWREEL_STEPS;
/**
 * A poll up to this early still counts as the next step. Screens poll 150 ms
 * after each boundary, so a screen clock running up to ~0.6 s ahead of the
 * server still lands on the right step instead of a step late.
 */
export const SHOWREEL_EARLY_MS = 500;
export const SHOWREEL_WARN_AT = 70;
export const SHOWREEL_CRIT_AT = 90;

/** Climbing feed's dial window, one value per 8 s step (spec §6). */
const CLIMB = [58, 74, 84, 93, 93, 3, 8, 14] as const;
/**
 * Minutes until the climbing window resets: a fast-forward countdown to the
 * reset at step 5. Always longer than the ETA below, so the projection is one
 * the real burn-rate code could make (it never projects past a reset).
 */
const CLIMB_RESET_MIN = [50, 40, 30, 20, 10, 1440, 1439, 1438] as const;
/** Steps that show a burn-rate projection (the crit approach and hold). */
const ETA_STEPS = new Set([3, 4]);
/** The projection: full 6 minutes after the step-3 boundary, the same text on both steps. */
const ETA_ANCHOR_STEP = 3;
export const ETA_AHEAD_MS = 6 * 60_000;

type Window = { k: string; budget: number; resetMin: number; bal?: boolean };
type Cast = { id: string; n: string; base: number; windows: Window[] };

/** Order is the on-screen order: the climbing feed first (top-left). */
const CLIMBER: Cast = {
  id: "anthropic",
  n: "CLAUDE API",
  base: 0,
  windows: [
    { k: "D", budget: 100, resetMin: 0 },
    { k: "W", budget: 400, resetMin: 3 * 1440 + 200 },
    { k: "M", budget: 1000, resetMin: 18 * 1440 },
  ],
};
const BACKGROUND: Cast[] = [
  {
    id: "openai",
    n: "OPENAI API",
    base: 41,
    windows: [
      { k: "D", budget: 100, resetMin: 9 * 60 + 20 },
      { k: "W", budget: 400, resetMin: 4 * 1440 },
    ],
  },
  {
    id: "grok",
    n: "GROK API",
    base: 23,
    windows: [{ k: "W", budget: 400, resetMin: 2 * 1440 + 300 }],
  },
  {
    id: "kimi-api",
    n: "KIMI API",
    base: 12,
    windows: [{ k: "BAL", budget: 100, resetMin: 0, bal: true }],
  },
];

export function showreelLevel(p: number): AlertLevel {
  if (p >= SHOWREEL_CRIT_AT) return "crit";
  if (p >= SHOWREEL_WARN_AT) return "warn";
  return "ok";
}

/** Global step index since the origin (k), and the step within the story (0..7). */
export function showreelStep(now: number, origin: number): { global: number; step: number } {
  const elapsed = now - origin + SHOWREEL_EARLY_MS;
  const global = Number.isFinite(elapsed) ? Math.max(0, Math.floor(elapsed / SHOWREEL_STEP_MS)) : 0;
  return { global, step: global % SHOWREEL_STEPS };
}

/**
 * Background feed j moves by 2 points at steps j+1, j+4, j+7..., so step 0
 * shows the bases (41/23/12) and exactly one background value changes at every
 * later boundary. It alternates base+2 / base.
 */
export function backgroundPercent(base: number, j: number, global: number): number {
  const first = j + 1;
  if (global < first) return base;
  const moves = Math.floor((global - first) / 3) + 1;
  return moves % 2 === 1 ? base + 2 : base;
}

function fmtUsd(v: number) {
  const abs = Math.max(0, v);
  return abs >= 100 ? `$${Math.round(abs)}` : `$${abs.toFixed(2)}`;
}

function windowAt(w: Window, p: number, resetMin: number): DeviceWindow {
  // BAL is a balance: p% of the budget spent, the rest left. Budgets are
  // multiples of 100, so used is a whole number and used / limit is exactly p.
  const used = (w.budget * p) / 100;
  return {
    k: w.k,
    u: used,
    l: w.budget,
    p,
    lv: showreelLevel(p),
    r: resetMin,
    d: fmtUsd(w.bal ? w.budget - used : used),
  };
}

function feedOf(
  cast: Cast,
  windows: DeviceWindow[],
  eta?: string,
): DeviceFeed {
  // The dial window is the worst one; it is always windows[0] by construction.
  const worst = windows.reduce((a, b) => (b.p > a.p ? b : a), windows[0]);
  return {
    id: cast.id,
    n: cast.n,
    u: "usd",
    p: worst.p,
    lv: worst.lv,
    g: 0,
    pg: "A",
    wa: SHOWREEL_WARN_AT,
    ca: SHOWREEL_CRIT_AT,
    ...(worst.d ? { pd: worst.d } : {}),
    ...(eta ? { eta } : {}),
    w: windows,
  };
}

/**
 * The showreel feeds at server time `now`. `formatEta` is injected so the
 * projection uses the server's local clock like real feeds do.
 */
export function showreelFeeds(
  now: number,
  origin: number,
  formatEta: (at: number) => string,
  drawerMeters = false,
): DeviceFeed[] {
  const { global, step } = showreelStep(now, origin);
  const cycleStart = origin + (global - step) * SHOWREEL_STEP_MS;
  const p = CLIMB[step];
  // Secondary windows trail the dial window so it is always the worst, and
  // they drop with it at the reset so the reset tween actually plays.
  const trail = Math.floor(0.4 * p);
  const climber = feedOf(
    CLIMBER,
    CLIMBER.windows.map((w, i) =>
      windowAt(w, i === 0 ? p : trail, i === 0 ? CLIMB_RESET_MIN[step] : w.resetMin),
    ),
    ETA_STEPS.has(step)
      ? formatEta(cycleStart + ETA_ANCHOR_STEP * SHOWREEL_STEP_MS + ETA_AHEAD_MS)
      : undefined,
  );
  const rest = BACKGROUND.map((cast, j) => {
    const lead = backgroundPercent(cast.base, j, global);
    return feedOf(
      cast,
      cast.windows.map((w, i) => windowAt(w, i === 0 ? lead : Math.floor(lead * 0.6), w.resetMin)),
    );
  });
  if (drawerMeters) {
    // A steady center needle for checking label clearance, plus an open bay for Runway.
    const reference: Cast = {
      id: "demo-lab", n: "LAB API", base: 50, windows: [{ k: "D", budget: 100, resetMin: 720 }],
    };
    rest.push(feedOf(reference, reference.windows.map((w) => windowAt(w, reference.base, w.resetMin))));
    if (climber.eta) climber.rw = { k: climber.w[0].k, m: ETA_AHEAD_MS / 60_000 };
  }
  return [climber, ...rest];
}
