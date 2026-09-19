import { describe, expect, it } from "vitest";
import { normalizeCursorCookie, parseCursorSummary, parseCursorUsage } from "@/lib/collectors/cursor";
import { sanitizeError } from "@/lib/collectors/http";
import { parseCodexUsage } from "@/lib/collectors/codex";
import { parseFableLimits } from "@/lib/collectors/claude";
import { parseOpencodeUsage } from "@/lib/collectors/opencode";
import { parseGrokBilling, pickGrokToken, grpcDataFrame, parseGrokCreditsConfig } from "@/lib/collectors/grok-sub";
import { parseKimiCodeUsages } from "@/lib/collectors/kimi";
import { applyCollectorWindows } from "@/lib/quotas";
import { DEFAULT_TITLE, migrateStore } from "@/lib/seed";
import type { Store } from "@/lib/types";

describe("parseKimiCodeUsages", () => {
  it("maps weekly usage and the 5-hour window", () => {
    const windows = parseKimiCodeUsages({
      usage: { limit: "100", used: "26", remaining: "74", resetTime: "2026-08-11T15:53:05.519605Z" },
      limits: [
        {
          window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
          detail: { limit: "100", used: "27", remaining: "73", resetTime: "2026-08-08T14:53:05.519605Z" },
        },
      ],
    });
    expect(windows.hour?.used).toBe(27);
    expect(windows.week?.used).toBe(26);
    expect(windows.day).toBeUndefined();
    expect(windows.hour?.resetAt).toBe(Date.parse("2026-08-08T14:53:05.519605Z"));
  });

  it("derives percent from remaining when used is omitted", () => {
    const windows = parseKimiCodeUsages({
      usage: { limit: "100", remaining: "67", resetTime: "2026-03-08T09:20:45.248979Z" },
      limits: [],
    });
    expect(windows.week?.used).toBe(33);
  });
});

describe("parseCodexUsage", () => {
  const win = (used: number, seconds: number, resetAt: number) => ({
    used_percent: used,
    limit_window_seconds: seconds,
    reset_after_seconds: 1,
    reset_at: resetAt,
  });

  it("identifies windows by length, not by primary/secondary position", () => {
    // A Pro plan reports only a weekly primary window and no secondary one.
    const pro = parseCodexUsage({
      plan_type: "pro",
      rate_limit: { primary_window: win(53, 604800, 1788747937), secondary_window: null },
      additional_rate_limits: [
        {
          limit_name: "Spark",
          rate_limit: { primary_window: win(90, 18000, 1), secondary_window: win(90, 604800, 1) },
        },
      ],
    });
    expect(pro.week).toEqual({ used: 53, resetAt: 1788747937000 });
    expect(pro.hour).toBeUndefined(); // per-model limits are ignored
    expect(pro.day).toBeUndefined();

    const plus = parseCodexUsage({
      rate_limit: {
        primary_window: win(12, 18000, 1788536756),
        secondary_window: win(40, 604800, 1789123556),
      },
    });
    expect(plus.hour).toEqual({ used: 12, resetAt: 1788536756000, code: "5H" });
    expect(plus.week).toEqual({ used: 40, resetAt: 1789123556000 });
  });

  it("falls back to reset_after_seconds and clamps percent", () => {
    const windows = parseCodexUsage(
      {
        rate_limit: {
          primary_window: { used_percent: 130, limit_window_seconds: 18000, reset_after_seconds: 60 },
        },
      },
      1000,
    );
    expect(windows.hour).toEqual({ used: 100, resetAt: 61000, code: "5H" });
    expect(parseCodexUsage({ rate_limit: {} })).toEqual({});
    expect(parseCodexUsage(null)).toEqual({});
  });
});

describe("cursor collector", () => {
  it("derives the user id from either cookie encoding", () => {
    expect(normalizeCursorCookie("user_ABC%3A%3Ajwt").userId).toBe("user_ABC");
    expect(normalizeCursorCookie("user_ABC::jwt").userId).toBe("user_ABC");
    expect(normalizeCursorCookie("justajwt").userId).toBeNull();
  });

  it("maps monthly fast-request usage into the week slot with the next monthly reset", () => {
    const windows = parseCursorUsage({
      "gpt-4": { numRequests: 125, maxRequestUsage: 500 },
      startOfMonth: "2026-08-15T00:00:00.000Z",
    });
    expect(windows?.week?.used).toBe(25);
    expect(windows?.week?.resetAt).toBe(Date.parse("2026-09-15T00:00:00.000Z"));
  });

  it("clamps the monthly reset instead of overflowing past short months", () => {
    // Jan 31 + 1 month must land on the last day of February, not Mar 3.
    const jan31 = parseCursorUsage({
      "gpt-4": { numRequests: 1, maxRequestUsage: 500 },
      startOfMonth: "2026-01-31T12:00:00.000Z",
    });
    expect(jan31?.week?.resetAt).toBe(Date.parse("2026-02-28T12:00:00.000Z"));

    // December rolls over into January of the next year.
    const dec = parseCursorUsage({
      "gpt-4": { numRequests: 1, maxRequestUsage: 500 },
      startOfMonth: "2026-12-15T00:00:00.000Z",
    });
    expect(dec?.week?.resetAt).toBe(Date.parse("2027-01-15T00:00:00.000Z"));
  });

  it("returns null when the payload has no request cap", () => {
    expect(parseCursorUsage({ "gpt-4": { numRequests: 12 } })).toBeNull();
    expect(parseCursorUsage(null)).toBeNull();
  });

  it("reads the modern plan meter from usage-summary", () => {
    const summary = parseCursorSummary({
      billingCycleEnd: "2026-09-23T06:20:32.000Z",
      membershipType: "pro_plus",
      individualUsage: { plan: { enabled: true, totalPercentUsed: 17.78 } },
    });
    expect(summary?.pct).toBeCloseTo(17.78);
    expect(summary?.cycleEnd).toBe(Date.parse("2026-09-23T06:20:32.000Z"));
    expect(summary?.plan).toBe("pro plus");
    expect(parseCursorSummary({ individualUsage: { plan: { enabled: false, totalPercentUsed: 5 } } })).toBeNull();
    expect(parseCursorSummary(null)).toBeNull();
  });
});

describe("parseFableLimits", () => {
  const fableWeekly = {
    kind: "weekly_scoped",
    group: "weekly",
    percent: 3,
    resets_at: "2026-09-16T19:00:00.189312+00:00",
    scope: { model: { id: null, display_name: "Fable" }, surface: null },
    is_active: true,
  };

  it("maps the Fable weekly_scoped limit into the week window", () => {
    const windows = parseFableLimits({
      limits: [
        { kind: "session", group: "session", percent: 0, resets_at: "2026-09-11T02:10:00Z", scope: null },
        { kind: "weekly_all", group: "weekly", percent: 40, resets_at: "2026-09-16T19:00:00Z", scope: null },
        fableWeekly,
      ],
    });
    expect(windows.week).toEqual({ used: 3, resetAt: Date.parse("2026-09-16T19:00:00.189312+00:00") });
    expect(windows.hour).toBeUndefined();
  });

  it("maps a session_scoped Fable limit into the 5-hour window and ignores other models", () => {
    const windows = parseFableLimits({
      limits: [
        {
          kind: "session_scoped",
          group: "session",
          percent: 22,
          resets_at: "2026-09-10T20:00:00Z",
          scope: { model: { id: null, display_name: "Fable" } },
        },
        {
          kind: "weekly_scoped",
          group: "weekly",
          percent: 80,
          resets_at: "2026-09-16T19:00:00Z",
          scope: { model: { id: null, display_name: "Opus" } },
        },
      ],
    });
    expect(windows.hour).toEqual({ used: 22, resetAt: Date.parse("2026-09-10T20:00:00Z"), code: "5H" });
    // Opus is not Fable — its scoped limit must not leak onto the Fable feed.
    expect(windows.week).toBeUndefined();
  });

  it("returns nothing when the payload carries no Fable limits", () => {
    expect(parseFableLimits({ limits: [{ kind: "weekly_all", percent: 5, scope: null }] })).toEqual({});
    expect(parseFableLimits(null)).toEqual({});
    expect(parseFableLimits({})).toEqual({});
  });
});

describe("applyCollectorWindows", () => {
  it("zeros windows the adapter did not send so stale seed data cannot linger", () => {
    const store: Store = {
      title: "USAGE MONITOR",
      simulate: false,
      pollIntervalMs: 8000,
      feeds: [
        {
          id: "openai",
          label: "OpenAI API",
          short: "OPENAI",
          unit: "usd",
          color: "#ffd27a",
          limits: { hour: 5, day: 20, week: 80 },
          burnPerMinute: 0,
          source: "openai",
        },
      ],
      state: {
        openai: {
          windows: {
            hour: { used: 3, startedAt: 1 },
            day: { used: 9, startedAt: 1 },
            week: { used: 9, startedAt: 1 },
          },
        },
      },
      lastTickAt: 1,
    };
    const next = applyCollectorWindows(store, "openai", { day: { used: 0.4 }, week: { used: 1.2 } }, 2);
    expect(next.state.openai.windows.hour.used).toBe(0);
    expect(next.state.openai.windows.day.used).toBe(0.4);
    expect(next.state.openai.windows.week.used).toBe(1.2);
  });

  it("targets the feed by source, so a restored provider feed with a uniquified id still receives data", () => {
    const manual: Store["feeds"][number] = {
      id: "openai", // A manual feed squatting on the plain provider id.
      label: "Manual",
      short: "MANUAL",
      unit: "req",
      color: "#ffffff",
      limits: { hour: 100, day: 1000, week: 7000 },
      burnPerMinute: 0,
      source: "manual",
    };
    const provider: Store["feeds"][number] = {
      id: "openai-2", // Restored provider feed carrying the uniquified id.
      label: "OpenAI API",
      short: "OPENAI",
      unit: "usd",
      color: "#ffd27a",
      limits: { hour: 5, day: 20, week: 80 },
      burnPerMinute: 0,
      source: "openai",
    };
    const windows = {
      hour: { used: 7, startedAt: 1 },
      day: { used: 7, startedAt: 1 },
      week: { used: 7, startedAt: 1 },
    };
    const store: Store = {
      title: "USAGE MONITOR",
      simulate: false,
      pollIntervalMs: 8000,
      feeds: [manual, provider],
      state: { openai: { windows }, "openai-2": { windows } },
      lastTickAt: 1,
    };
    const next = applyCollectorWindows(store, "openai", { day: { used: 0.4 } }, 2);
    // The collector patch lands on the provider feed, never the manual one.
    expect(next.state["openai-2"].windows.day.used).toBe(0.4);
    expect(next.state.openai.windows.day.used).toBe(7);
  });

  it("keeps a negative BAL reading (balance above the budget) instead of flooring it", () => {
    const store: Store = {
      title: "USAGE MONITOR",
      simulate: false,
      pollIntervalMs: 8000,
      feeds: [
        {
          id: "grok",
          label: "Grok",
          short: "GROK",
          unit: "usd",
          color: "#ff6b8a",
          limits: { hour: 5, day: 20, week: 80 },
          burnPerMinute: 0,
          source: "grok",
        },
      ],
      state: {},
      lastTickAt: 1,
    };
    const next = applyCollectorWindows(
      store,
      "grok",
      { day: { used: -3 }, week: { used: -12.5, code: "BAL" } },
      2,
    );
    // Only BAL windows may go negative; plain windows still floor at zero.
    expect(next.state.grok.windows.week.used).toBe(-12.5);
    expect(next.state.grok.windows.week.code).toBe("BAL");
    expect(next.state.grok.windows.day.used).toBe(0);
  });

  it("leaves the store unchanged when no feed carries the source", () => {
    const store: Store = {
      title: "USAGE MONITOR",
      simulate: false,
      pollIntervalMs: 8000,
      feeds: [],
      state: {},
      lastTickAt: 1,
    };
    expect(applyCollectorWindows(store, "grok", { day: { used: 1 } }, 2)).toBe(store);
  });
});

describe("sanitizeError", () => {
  it("redacts every provider credential shape", () => {
    expect(sanitizeError("bad key sk-kimi-abc123 rejected")).toBe("bad key [redacted] rejected");
    expect(sanitizeError("xai-token-XYZ_9 unauthorized")).toBe("[redacted] unauthorized");
    expect(sanitizeError("cookie user_ABC%3A%3AeyJtoken.payload was stale")).toBe(
      "cookie [redacted] was stale",
    );
    expect(sanitizeError("cookie user_ABC::sometoken was stale")).toBe("cookie [redacted] was stale");
    expect(
      sanitizeError("jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln expired"),
    ).toBe("jwt [redacted] expired");
    expect(sanitizeError("Bearer sk-proj-abc failed")).toBe("[redacted] failed");
  });
});

function renamedStore(): Store {
  return {
    title: "USAGE MONITOR",
    simulate: false,
    pollIntervalMs: 8000,
    feeds: [
      {
        id: "kimi",
        label: "Kimi Allegretto",
        short: "MY KIMI PLAN",
        unit: "%",
        color: "#5fe0c8",
        limits: { hour: 100, day: 100, week: 100 },
        burnPerMinute: 0,
        source: "kimi",
      },
      {
        id: "openai",
        label: "Work Org",
        short: "WORK ORG",
        unit: "usd",
        color: "#7ad0ff",
        limits: { hour: 5, day: 20, week: 80 },
        burnPerMinute: 0,
        source: "openai",
        ghost: true,
      },
    ],
    state: {},
    lastTickAt: 1,
  };
}

describe("migrateStore", () => {
  it("converts a leftover Kimi USD feed to Code percent meters", () => {
    const store: Store = {
      title: "USAGE MONITOR",
      simulate: false,
      pollIntervalMs: 8000,
      feeds: [
        {
          id: "kimi",
          label: "Kimi",
          short: "KIMI",
          unit: "usd",
          color: "#ffb347",
          limits: { hour: 10, day: 25, week: 50 },
          burnPerMinute: 0,
          source: "kimi",
        },
      ],
      state: {
        kimi: {
          windows: {
            hour: { used: 10, startedAt: 1 },
            day: { used: 25, startedAt: 1 },
            week: { used: 50, startedAt: 1 },
          },
        },
      },
      lastTickAt: 1,
    };
    const next = migrateStore(store, 2);
    expect(next.feeds[0].unit).toBe("%");
    expect(next.feeds[0].limits).toEqual({ hour: 100, day: 100, week: 100 });
  });

  it("keeps user-renamed feeds instead of syncing them back to the seed defaults", () => {
    const store = renamedStore();
    const next = migrateStore(store, 2);
    const kimi = next.feeds.find((feed) => feed.id === "kimi");
    expect(kimi?.label).toBe("Kimi Allegretto");
    expect(kimi?.short).toBe("MY KIMI PLAN");
  });

  it("backfills a missing title without touching a title the user set", () => {
    const withoutTitle = { ...renamedStore(), title: "" } as Store;
    expect(migrateStore(withoutTitle, 2).title).toBe(DEFAULT_TITLE);
    expect(migrateStore({ ...renamedStore(), title: "WES RIG" }, 2).title).toBe("WES RIG");
  });

  it("assigns device pages on first sight and retires the OpenAI ghost default", () => {
    const next = migrateStore(renamedStore(), 2);
    const openai = next.feeds.find((feed) => feed.id === "openai");
    const kimi = next.feeds.find((feed) => feed.id === "kimi");
    // Pre-group stores carried a seeded ghost on OpenAI because it was the odd
    // dollar feed among plan meters; the same one-time migration that assigns
    // pages clears it — on the API page it is a first-class feed.
    expect(openai?.group).toBe("api");
    expect(openai?.ghost).toBe(false);
    expect(kimi?.group).toBe("sub");
  });

  it("keeps a ghost the user set once the page backfill has happened", () => {
    const base = renamedStore();
    const store: Store = { ...base, feeds: [{ ...base.feeds[1], group: "api" }] };
    expect(migrateStore(store, 2).feeds.find((feed) => feed.id === "openai")?.ghost).toBe(true);
  });

  it("defaults a manual feed to the SUBSCRIPTION page", () => {
    const base = renamedStore();
    const manual: Store["feeds"][number] = {
      id: "custom",
      label: "Custom",
      short: "CUSTOM",
      unit: "req",
      color: "#ffffff",
      limits: { hour: 10, day: 100, week: 500 },
      burnPerMinute: 0,
      source: "manual",
    };
    const next = migrateStore({ ...base, feeds: [...base.feeds, manual] }, 2);
    expect(next.feeds.find((feed) => feed.id === "custom")?.group).toBe("sub");
  });

  it("appends newly shipped default feeds with seeded state", () => {
    const next = migrateStore(renamedStore(), 2);
    for (const id of ["anthropic", "kimi-api", "claude", "claude-fable", "codex", "zai", "cursor", "grok"]) {
      expect(next.feeds.some((feed) => feed.id === id)).toBe(true);
      expect(next.state[id]?.windows.week).toEqual({ used: 0, startedAt: 2 });
    }
    expect(next.feeds.find((feed) => feed.id === "claude-fable")).toMatchObject({
      source: "claude-fable",
      unit: "%",
      group: "sub",
    });
    expect(next.feeds.find((feed) => feed.id === "anthropic")).toMatchObject({
      source: "anthropic",
      unit: "usd",
      group: "api",
    });
    expect(next.feeds.find((feed) => feed.id === "kimi-api")).toMatchObject({
      source: "kimi-api",
      unit: "usd",
      group: "api",
    });
  });
});

describe("parseOpencodeUsage", () => {
  it("maps rolling/weekly/monthly onto the 5H/W/M window slots", () => {
    const windows = parseOpencodeUsage({
      usage: {
        rolling: { status: "ok", percent: 12, resetsAt: "2026-09-19T20:01:03.987Z" },
        weekly: { status: "ok", percent: 34, resetsAt: "2026-09-21T00:00:00.000Z" },
        monthly: { status: "ok", percent: 56, resetsAt: "2026-10-16T21:44:22.000Z" },
      },
    });
    expect(windows.hour).toEqual({
      used: 12,
      resetAt: Date.parse("2026-09-19T20:01:03.987Z"),
      code: "5H",
    });
    expect(windows.day).toMatchObject({ used: 34, code: "W" });
    expect(windows.week).toMatchObject({ used: 56, code: "M" });
  });

  it("skips windows missing a percent and returns {} for a shapeless payload", () => {
    const windows = parseOpencodeUsage({
      usage: { rolling: { status: "ok", percent: 7 }, weekly: { status: "pending" } },
    });
    expect(windows.hour).toMatchObject({ used: 7, code: "5H" });
    expect(windows.hour?.resetAt).toBeUndefined();
    expect(windows.day).toBeUndefined();
    expect(parseOpencodeUsage({})).toEqual({});
    expect(parseOpencodeUsage(null)).toEqual({});
  });
});

describe("parseGrokBilling", () => {
  it("reads a direct consumer percent, reset, and product split when present", () => {
    const b = parseGrokBilling({
      creditUsagePercent: 22,
      periodEnd: "2026-09-22T00:00:00Z",
      periodType: "USAGE_PERIOD_TYPE_WEEKLY",
      productUsage: [
        { product: "GrokChat", usagePercent: 5 },
        { product: "Api", usagePercent: 12 },
      ],
    });
    expect(b?.usedPct).toBe(22);
    expect(b?.resetAt).toBe(Date.parse("2026-09-22T00:00:00Z"));
    expect(b?.code).toBe("W");
    expect(b?.products[0]).toEqual({ name: "Api", pct: 12 }); // sorted desc
  });

  it("derives the percent from unified-billing dollars against the monthly limit", () => {
    const b = parseGrokBilling({
      config: {
        monthlyLimit: { val: 40 },
        used: { val: 10 },
        billingPeriodEnd: "2026-10-01T00:00:00+00:00",
      },
    });
    expect(b?.usedPct).toBe(25); // 10 / 40
    expect(b?.code).toBe("M");
    expect(b?.resetAt).toBe(Date.parse("2026-10-01T00:00:00+00:00"));
  });

  it("returns usedPct null when the account has no metered dollar limit (bundled plan)", () => {
    const b = parseGrokBilling({
      config: {
        currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY", end: "2026-09-22T17:09:59Z" },
        monthlyLimit: { val: 0 },
        used: { val: 0 },
        isUnifiedBillingUser: true,
      },
    });
    expect(b).not.toBeNull();
    expect(b?.usedPct).toBeNull();
    expect(b?.code).toBe("W");
  });

  it("returns null for an unrecognizable payload", () => {
    expect(parseGrokBilling({ nothing: true })).toBeNull();
    expect(parseGrokBilling(null)).toBeNull();
  });
});

describe("pickGrokToken", () => {
  it("finds the token under whichever field name the CLI wrote", () => {
    expect(pickGrokToken({ key: "tok_a" })).toBe("tok_a");
    expect(pickGrokToken({ access_token: "tok_b" })).toBe("tok_b");
    expect(pickGrokToken({ tokens: { access_token: "tok_c" } })).toBe("tok_c");
    expect(pickGrokToken({ oauth: { access_token: "  tok_d  " } })).toBe("tok_d");
    // The current CLI nests the token under a per-account "<issuer>::<id>" wrapper.
    expect(pickGrokToken({ "https://auth.x.ai::abc-123": { key: "tok_e", auth_mode: "oidc" } })).toBe("tok_e");
    expect(pickGrokToken({ note: "no token here" })).toBeNull();
    expect(pickGrokToken(null)).toBeNull();
  });
});

describe("parseGrokCreditsConfig (gRPC-web protobuf)", () => {
  const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map((b) => parseInt(b, 16)));

  it("extracts the weekly reset (path [1,5,1]) and defaults an omitted 0% to 0", () => {
    // Real captured GetGrokCreditsConfig response (data frame + trailer).
    const resp = hex(
      "00000000480a4612001a00220c08e7f7a5d50610c8e5abbc032a0c08e7eccad50610c8e5abbc03" +
        "421e0802120c08e7f7a5d50610c8e5abbc031a0c08e7eccad50610c8e5abbc0358016200680180" +
        "0000000f677270632d7374617475733a300d0a",
    );
    const frame = grpcDataFrame(resp)!;
    expect(frame).not.toBeNull();
    const cfg = parseGrokCreditsConfig(frame);
    expect(cfg?.usedPct).toBe(0); // proto3 omits a 0.0 percent
    expect(cfg?.resetAt).toBe(1790096999 * 1000); // period end, exactly 7 days after start
  });

  it("reads a non-zero credit_usage_percent float at [1,1]", () => {
    // Build a config: wrapper field1 { field1 = float32(42.5), field5 = Timestamp(seconds) }
    const f32 = new Uint8Array(4);
    new DataView(f32.buffer).setFloat32(0, 42.5, true);
    const enc = (n: number) => {
      const out: number[] = [];
      while (n > 0x7f) {
        out.push((n & 0x7f) | 0x80);
        n = Math.floor(n / 128);
      }
      out.push(n);
      return out;
    };
    const secs = enc(1790000000);
    const ts = [0x08, ...secs]; // Timestamp{ field1 = seconds }
    const cfg = [0x0d, ...f32, 0x2a, ts.length, ...ts]; // field1 fixed32, field5 len-delim ts
    const msg = Uint8Array.from([0x0a, cfg.length, ...cfg]); // wrapper field1
    const out = parseGrokCreditsConfig(msg);
    expect(out?.usedPct).toBeCloseTo(42.5);
    expect(out?.resetAt).toBe(1790000000 * 1000);
  });
});
