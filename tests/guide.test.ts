import { describe, expect, it } from "vitest";
import { exampleReading, patternReading, resetFor } from "@/components/guide/example";
import { GUIDE_PROVIDERS } from "@/components/guide/providers";
import { findInGuide, type GuideEntry } from "@/components/guide/search";
import { aboutTerm, GLOSSARY } from "@/lib/glossary";
import { feedOutlook, windowStart } from "@/lib/insights";
import { DEFAULT_CRIT_AT, DEFAULT_WARN_AT, ETA_MIN_SPAN_MS, formatEta, STALE_FEED_MS } from "@/lib/quotas";
import { DEFAULT_FEEDS } from "@/lib/seed";
import { THEME_ROLES } from "@/lib/theme";

const NOW = Date.parse("2026-12-16T15:00:00Z");
const DAY = 86_400_000;

describe("the glossary repeats the code's numbers", () => {
  it("states the thresholds, the stale time and the size of a palette", () => {
    expect(GLOSSARY.marks.text).toContain(`${DEFAULT_WARN_AT}% and ${DEFAULT_CRIT_AT}%`);
    expect(STALE_FEED_MS).toBe(10 * 60_000);
    expect(GLOSSARY.stale.text).toContain("ten minutes");
    expect(THEME_ROLES).toHaveLength(9);
    expect(GLOSSARY.palette.text).toContain("nine");
  });

  it("names the forecast the way a screen prints it", () => {
    expect(formatEta(new Date(2026, 0, 1, 15, 40).getTime())).toBe(GLOSSARY.full.term);
  });

  it("gives info buttons a readable name", () => {
    expect(aboutTerm("stale")).toBe("About stale");
    expect(aboutTerm("cyd")).toBe("About CYD");
  });
});

describe("the live example", () => {
  it.each(["5H", "W", "M"] as const)("puts now at the chosen share of a %s limit", (code) => {
    for (const gone of [0, 10, 40, 75, 99]) {
      const resetAt = resetFor(code, gone, NOW);
      const start = windowStart(code === "5H" ? "hour" : "week", code, resetAt)!;
      // Months differ in length, so near a month's edge this is a close fit, not an exact one.
      expect(Math.abs((NOW - start) / (resetAt - start) - gone / 100)).toBeLessThan(0.02);
    }
  });

  it("shows level and verdict as two different things", () => {
    const low = exampleReading([{ code: "W", used: 55, gone: 40 }], NOW).feed;
    expect(low.level).toBe("ok");
    expect(feedOutlook(low, NOW).binding?.state).toBe("runs-out");
    const high = exampleReading([{ code: "W", used: 80, gone: 95 }], NOW).feed;
    expect(high.level).toBe("warn");
    expect(feedOutlook(high, NOW).binding?.state).toBe("lasts");
  });

  it("reaches the ends of both sliders", () => {
    const state = (used: number, gone: number) => feedOutlook(exampleReading([{ code: "W", used, gone }], NOW).feed, NOW).binding?.state;
    expect(state(0, 0)).toBe("too-early");
    expect(state(100, 0)).toBe("used-up");
    expect(state(0, 99)).toBe("lasts");
    expect(state(100, 99)).toBe("used-up");
  });

  it("lets the tighter of two limits decide", () => {
    const binding = (short: number, long: number) =>
      feedOutlook(exampleReading([{ code: "5H", used: short, gone: 60 }, { code: "W", used: long, gone: 50 }], NOW).feed, NOW).binding?.code;
    expect(binding(20, 94)).toBe("W");
    expect(binding(100, 30)).toBe("5H");
  });

  it("sends the CYD the same reading", () => {
    const { device } = exampleReading([{ code: "W", used: 92, gone: 50 }], NOW);
    expect(device.f).toHaveLength(1);
    expect(device.f[0]).toMatchObject({ p: 92, lv: "crit" });
  });

  it("draws an idle limit as idle", () => {
    const { feed } = exampleReading([{ code: "5H", used: 0, gone: 0, idle: true }], NOW);
    expect(feedOutlook(feed, NOW).binding?.state).toBe("idle");
  });
});

describe("the pace examples show what they claim", () => {
  const outlook = (pattern: Parameters<typeof patternReading>[0]) => feedOutlook(exampleReading([patternReading(pattern, NOW).limit], NOW).feed, NOW).binding;

  it("steady lasts and fast runs out", () => {
    expect(outlook("steady")?.state).toBe("lasts");
    expect(outlook("fast")?.state).toBe("runs-out");
    expect(outlook("fast")?.level).toBe("crit");
  });

  it("a burst is judged by the last half hour, with low confidence", () => {
    expect(outlook("burst")).toMatchObject({ state: "runs-out", basis: "recent", confidence: "low" });
  });

  it("a new period has no forecast", () => {
    expect(outlook("early")).toMatchObject({ state: "too-early", projected: null });
    const { limit } = patternReading("early", NOW);
    expect(limit.samples!.at(-1)!.t - limit.samples![0].t).toBeLessThan(ETA_MIN_SPAN_MS);
  });

  it("keeps readings in order and within the limit", () => {
    for (const pattern of ["steady", "fast", "burst", "early"] as const) {
      const { points } = patternReading(pattern, NOW);
      expect(points.every((p, i) => p.v >= 0 && p.v <= 100 && (i === 0 || p.t > points[i - 1].t))).toBe(true);
      expect(points.at(-1)!.t).toBe(NOW);
      expect(NOW - points[0].t).toBeLessThan(DAY);
    }
  });
});

describe("provider accuracy", () => {
  it("describes every built-in feed", () => {
    for (const feed of DEFAULT_FEEDS) expect(GUIDE_PROVIDERS).toHaveProperty(feed.source!);
    expect(Object.keys(GUIDE_PROVIDERS)).toHaveLength(DEFAULT_FEEDS.length);
  });

  it("only marks published sources as untested, and API feeds are all published", () => {
    for (const p of Object.values(GUIDE_PROVIDERS)) if (p.untested) expect(p.access).toBe("published");
    for (const feed of DEFAULT_FEEDS) {
      if (feed.group === "api") expect(GUIDE_PROVIDERS[feed.source as keyof typeof GUIDE_PROVIDERS].access).toBe("published");
    }
  });
});

describe("search", () => {
  const entries: GuideEntry[] = [
    { id: "a", title: "A feed says stale", kind: "Problem", also: "old dim" },
    { id: "b", title: "Stale", kind: "Word", also: "an old number" },
    { id: "c", title: "Accuracy", kind: "Section", also: "provider’s page" },
  ];
  const ids = (query: string) => findInGuide(entries, query).map((e) => e.id);

  it("puts an exact title first and needs every word", () => {
    expect(ids("stale")).toEqual(["b", "a"]);
    expect(ids("stale feed")).toEqual(["a"]);
    expect(ids("old number")).toEqual(["b"]);
  });

  it("ignores case and apostrophes, and answers nothing to nothing", () => {
    expect(ids("PROVIDER'S")).toEqual(["c"]);
    expect(ids("  ")).toEqual([]);
    expect(ids("zebra")).toEqual([]);
  });
});
