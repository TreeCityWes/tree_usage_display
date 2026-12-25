import { describe, expect, it } from "vitest";
import {
  ALIGNS,
  buildQuery,
  defaultOptions,
  LAYOUTS,
  overlayPalette,
  paletteParam,
  parseOptions,
  pickFeeds,
  stageZoom,
  type OverlayOptions,
} from "../src/components/overlay/options";
import { callouts, countdown, readFeed } from "../src/components/overlay/reading";
import { SAMPLE_FEEDS, samplePayload, trial } from "../src/components/overlay/sample";
import { cssToken, retryDelay } from "../src/components/overlay/use-overlay-feed";
import { contrastRatio } from "../src/lib/contrast";
import { COLORWAYS, THEME_PRESETS } from "../src/lib/theme";
import type { DeviceFeed, DevicePayload } from "../src/lib/types";
import { applySecurityHeaders } from "../src/proxy";

const parse = (query: string) => parseOptions(Object.fromEntries(new URLSearchParams(query)));
const live = { offline: false };

describe("overlay options", () => {
  it("defaults to a softly backed bar on a 1080p canvas", () => {
    expect(parse("")).toEqual(defaultOptions("bar"));
    expect(defaultOptions().bg).toBe("soft");
  });

  it("round-trips every option through the address", () => {
    const options: OverlayOptions = {
      layout: "meter",
      theme: "meridian-bone",
      feeds: ["codex", "claude-fable", "my feed"],
      scale: 1.25,
      align: "top-right",
      bg: "solid",
      names: false,
      rotate: 12,
      safe: "1440",
      alerts: false,
      motion: "full",
    };
    expect(parse(buildQuery(options))).toEqual(options);
    for (const layout of LAYOUTS) expect(parse(buildQuery(defaultOptions(layout)))).toEqual(defaultOptions(layout));
    expect(buildQuery(defaultOptions("corner"))).toBe("layout=corner");
    expect(parse(buildQuery({ ...defaultOptions("corner"), rotate: 0 })).rotate).toBe(0);
  });

  it("falls back instead of failing on nonsense", () => {
    const o = parse("layout=nope&theme=%3Cscript%3E&scale=abc&align=left&bg=red&safe=99&rotate=x&motion=x&feeds=,,");
    expect(o).toEqual(defaultOptions("bar"));
    expect(parse("layout=corner&rotate=1").rotate).toBe(3);
    expect(parse("scale=99").scale).toBe(3);
    expect(parse("layout=rail&align=top").align).toBe(ALIGNS.rail[0]);
    expect(parseOptions({ layout: ["ticker", "bar"] }).layout).toBe("ticker");
  });

  it("carries a whole palette in the address", () => {
    const param = paletteParam(THEME_PRESETS[1]);
    expect(parse(`theme=${param}`).theme).toBe(param);
    expect(overlayPalette(param, undefined)).toEqual(overlayPalette(THEME_PRESETS[1].key, undefined));
    expect(parse("theme=040a12-0a1a28").theme).toBe("");
  });

  it("keeps text and level colours readable on their own backing in every palette", () => {
    for (const { key } of [...THEME_PRESETS, ...COLORWAYS]) {
      const p = overlayPalette(key, undefined);
      for (const ink of [p.text, p.quiet]) for (const on of [p.key, p.well, p.plate]) expect(contrastRatio(ink, on), key).toBeGreaterThanOrEqual(4.5);
      for (const ink of [p.ok, p.warn, p.crit]) expect(contrastRatio(ink, p.well), key).toBeGreaterThanOrEqual(4.5);
      // Callouts are written in the background colour on the level colour.
      for (const fill of [p.ok, p.warn, p.crit]) expect(contrastRatio(p.key, fill), key).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("shrinks a rail that would not fit the picture, and nothing else", () => {
    const rail = defaultOptions("rail");
    expect(stageZoom(rail, [2, 1, 2])).toBe(1);
    expect(stageZoom(rail, Array(8).fill(3))).toBeLessThan(0.7);
    expect(stageZoom({ ...rail, safe: "off" }, Array(8).fill(3))).toBe(1);
    expect(stageZoom({ ...defaultOptions("bar"), safe: "1440" }, Array(8).fill(3))).toBeCloseTo(4 / 3);
  });
});

describe("which feeds an overlay shows", () => {
  const api: DeviceFeed = { ...SAMPLE_FEEDS[0], id: "openai", pg: "A" };
  const ghost: DeviceFeed = { ...SAMPLE_FEEDS[0], id: "ghost", g: 1 };
  const roster = [...SAMPLE_FEEDS, api, ghost];
  const ids = (feeds: DeviceFeed[]) => feeds.map((f) => f.id);

  it("leaves API and tracked feeds out unless they are asked for", () => {
    expect(ids(pickFeeds(roster, []))).toEqual(ids(SAMPLE_FEEDS));
    expect(ids(pickFeeds(roster, ["openai", "gone", "claude"]))).toEqual(["openai", "claude"]);
  });

  it("shows the demo story, whose feeds are its own", () => {
    expect(ids(pickFeeds([api], ["claude"], true))).toEqual(["openai"]);
    expect(pickFeeds([api], ["claude"])).toEqual([]);
  });
});

describe("readings", () => {
  const claude = SAMPLE_FEEDS[1];

  it("leads with the fullest window and its reset", () => {
    const r = readFeed(claude, live);
    expect(r.main?.k).toBe("5H");
    expect([r.note, r.codedNote]).toEqual(["Resets in 2h 40m", "5H resets in 2h 40m"]);
    expect([countdown(5), countdown(1500)]).toEqual(["5m", "1d 1h"]);
  });

  it("marks old numbers and says when they were read", () => {
    expect(readFeed({ ...claude, st: 1, age: 200 }, live)).toMatchObject({ muted: true, note: "Last read 3h ago" });
    expect(readFeed(claude, { offline: true, readAt: "21:04:10" })).toMatchObject({ muted: true, note: "Last read 21:04" });
  });

  it("never carries a dollar amount", () => {
    const usd: DeviceFeed = { ...claude, u: "usd", pd: "$9.60", w: [{ k: "BAL", u: 90, l: 100, p: 90, lv: "crit", d: "$9.60" }] };
    const r = readFeed(usd, live);
    expect([r.name, r.note, r.codedNote, r.eta].join(" ")).not.toContain("$");
  });
});

describe("callouts", () => {
  const base: DevicePayload = samplePayload(null);
  const run = (kind: "warn" | "crit" | "reset") => callouts(trial(base, "claude", kind, false), trial(base, "claude", kind, true));

  it("reports a crossing and a reset, once", () => {
    expect(run("warn")).toEqual([{ feedId: "claude", kind: "warn", text: "5-hour passed 70%" }]);
    expect(run("crit")).toEqual([{ feedId: "claude", kind: "crit", text: "5-hour passed 90%" }]);
    expect(run("reset")).toEqual([{ feedId: "claude", kind: "reset", text: "5-hour limit reset" }]);
    const after = trial(base, "claude", "crit", true);
    expect(callouts(after, after)).toEqual([]);
  });

  it("stays quiet on the first payload, for stale numbers and when demo mode flips", () => {
    const [before, after] = [trial(base, "claude", "crit", false), trial(base, "claude", "crit", true)];
    expect(callouts(null, after)).toEqual([]);
    expect(callouts(before, { ...after, demo: 1 })).toEqual([]);
    expect(callouts(before, { ...after, f: after.f.map((f) => ({ ...f, st: 1 as const })) })).toEqual([]);
  });

  it("does not call a corrected or falling reading a reset", () => {
    const [before, after] = [trial(base, "claude", "reset", false), trial(base, "claude", "reset", true)];
    const sameReset = { ...after, f: after.f.map((f) => ({ ...f, w: f.w.map((w) => ({ ...w, r: 29 })) })) };
    expect(callouts(before, sameReset)).toEqual([]);
  });

  it("treats a session that ended as a reset", () => {
    const before = trial(base, "claude", "reset", false);
    const idle = { ...before, f: before.f.map((f) => (f.id === "claude" ? { ...f, w: [{ k: "5H", u: 0, l: 100, p: 0, lv: "ok" as const, i: 1 as const }, f.w[1]] } : f)) };
    expect(callouts(before, idle)).toMatchObject([{ kind: "reset" }]);
  });

  it("says nothing of a threshold when only the forecast turned", () => {
    const at = (lv: "ok" | "crit") => {
      const item = { ...base.f[0], w: [{ k: "5H", u: 40, l: 100, p: 40, r: 60, lv }] };
      return { ...base, f: [item] };
    };
    expect(callouts(at("ok"), at("crit"))).toEqual([]);
  });
});

describe("reading the numbers from OBS", () => {
  it("takes the token out of a CSS value and refuses what cannot be a header", () => {
    expect(cssToken(' "s3cret" ')).toBe("s3cret");
    expect(cssToken("'a\\\"b'")).toBe('a"b');
    expect(cssToken("plain")).toBe("plain");
    expect(cssToken('"PASTE YOUR DEVICE_TOKEN HERE"')).toBe("");
    expect(cssToken("")).toBe("");
  });

  it("retries quickly at first and never gives up", () => {
    expect([1, 2, 3].map(retryDelay)).toEqual([1500, 3000, 6000]);
    expect(retryDelay(50)).toBe(15_000);
  });

  it("depends on a CSP that lets OBS add its Custom CSS", () => {
    const csp = applySecurityHeaders(new Response("")).headers.get("content-security-policy");
    expect(csp).toMatch(/style-src [^;]*'unsafe-inline'/);
  });
});
