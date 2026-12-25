import { windowStart } from "@/lib/insights";
import { toSnapshot, windowMs } from "@/lib/quotas";
import { createDefaultStore } from "@/lib/seed";
import { FEED_COLORS } from "@/lib/theme";
import type { FeedConfig, Store, UsageSample, WindowKey, WindowState } from "@/lib/types";

/** Made-up readings for the guide, run through the same code as real ones. */

export type ExampleCode = "5H" | "W" | "M";
export type ExampleLimit = {
  code: ExampleCode;
  /** Percent used. */
  used: number;
  /** Percent of the period that has passed. */
  gone: number;
  /** Recent readings, oldest first. They drive the short forecast. */
  samples?: UsageSample[];
  /** Known limit whose clock is not running. */
  idle?: boolean;
};

const SOURCE = "claude" as const;
const EXAMPLE: FeedConfig = {
  id: "example",
  label: "Example plan",
  short: "EXAMPLE",
  unit: "%",
  color: FEED_COLORS.claude,
  limits: { hour: 100, day: 100, week: 100 },
  burnPerMinute: 0,
  source: SOURCE,
};

/** A reset time that puts `now` at `gone` percent of the period. Months differ in length, so they take a few rounds. */
export function resetFor(code: ExampleCode, gone: number, now: number): number {
  const share = Math.min(0.99, Math.max(0, gone / 100));
  const key: WindowKey = code === "5H" ? "hour" : "week";
  let length = code === "M" ? 30 * 86_400_000 : windowMs(key, code);
  let resetAt = now + length * (1 - share);
  for (let i = 0; code === "M" && i < 4; i += 1) {
    length = resetAt - (windowStart(key, code, resetAt) ?? resetAt - length);
    resetAt = now + length * (1 - share);
  }
  return resetAt;
}

function store(limits: ExampleLimit[], now: number, checkedAt: number): Store {
  const windows: Record<WindowKey, WindowState> = {
    hour: { used: 0, startedAt: now },
    day: { used: 0, startedAt: now },
    week: { used: 0, startedAt: now },
  };
  const samples: Partial<Record<WindowKey, UsageSample[]>> = {};
  const metered: WindowKey[] = [];
  const monthly = limits.some((l) => l.code === "M");
  for (const { code, used, gone, samples: recent, idle } of limits) {
    const key: WindowKey = code === "5H" ? "hour" : code === "W" && monthly ? "day" : "week";
    const resetAt = resetFor(code, gone, now);
    windows[key] = idle ? { used: 0, startedAt: now, code, idle: true } : { used, code, resetAt, startedAt: windowStart(key, code, resetAt) ?? now };
    if (recent) samples[key] = recent;
    metered.push(key);
  }
  return {
    ...createDefaultStore(now),
    title: "EXAMPLE",
    feeds: [EXAMPLE],
    state: { [EXAMPLE.id]: { windows, metered, samples } },
    collectors: { firstRunAt: checkedAt, lastRunAt: now, okAt: { [SOURCE]: checkedAt } },
  };
}

/** What the server would send for these limits: the feed as the dashboard gets it, and the CYD's payload. */
export function exampleReading(limits: ExampleLimit[], now: number, checkedAt = now) {
  const { feeds, device } = toSnapshot(store(limits, now, checkedAt), now);
  return { feed: feeds[0], device };
}

export type Pattern = "steady" | "fast" | "early" | "burst";

const MINUTE = 60_000;
/** Percent used after `minute` minutes of a 5-hour limit, and how many minutes have passed. */
const PATTERNS: Record<Pattern, { minutes: number; used: (minute: number) => number }> = {
  steady: { minutes: 180, used: (m) => m * 0.26 + 1.5 * Math.sin(m / 17) },
  fast: { minutes: 120, used: (m) => m * 0.6 + 2 * Math.sin(m / 13) },
  early: { minutes: 9, used: (m) => m * 0.7 },
  burst: { minutes: 170, used: (m) => (m < 140 ? m * 0.12 : 16.8 + (m - 140) * 1.1) },
};

/** A 5-hour limit used in one of four typical ways: every reading so far, and the limit it adds up to. */
export function patternReading(pattern: Pattern, now: number) {
  const { minutes, used } = PATTERNS[pattern];
  const start = now - minutes * MINUTE;
  const points = Array.from({ length: Math.ceil(minutes / 3) + 1 }, (_, i) => {
    const m = Math.min(minutes, i * 3);
    return { t: start + m * MINUTE, v: Math.max(0, used(m)) };
  });
  // The server keeps the last twelve readings, about half an hour.
  const samples = points.slice(-12).map(({ t, v }) => ({ t, used: v }));
  const limit: ExampleLimit = { code: "5H", used: points[points.length - 1].v, gone: (minutes / 300) * 100, samples };
  return { points, limit };
}
