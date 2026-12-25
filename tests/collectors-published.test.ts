import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTORABLE_SOURCES, PROVIDER_NOTES, SOURCE_PROVIDER } from "@/components/settings/providers";
import { providerIcon } from "@/components/ui/icon";
import { parseCopilotUsage } from "@/lib/collectors/copilot";
import { parseDeepSeekBalance } from "@/lib/collectors/deepseek";
import { parseElevenLabsSubscription } from "@/lib/collectors/elevenlabs";
import { CollectorError, sanitizeError, withAdvice } from "@/lib/collectors/http";
import { parseOllamaBalance } from "@/lib/collectors/ollama";
import { parseOpenRouterCredits } from "@/lib/collectors/openrouter";
import type { AdapterResult } from "@/lib/collectors/types";
import { applyCollectorWindows, toDevicePayload, toSnapshot, windowMs } from "@/lib/quotas";
import { SECRET_FIELDS } from "@/lib/secrets";
import { createDefaultStore, DEFAULT_FEEDS, migrateStore } from "@/lib/seed";
import type { FeedSource, Store } from "@/lib/types";

/*
 * The feeds built on published vendor APIs. Every fixture is the example or the
 * schema in the vendor's documentation (URLs in each collector); none was
 * captured from a real account.
 */

const NEW: FeedSource[] = ["ollama", "elevenlabs", "copilot", "openrouter", "deepseek"];
const KEYS: Record<string, string> = {
  ollama: "OLLAMA_API_KEY",
  elevenlabs: "ELEVENLABS_API_KEY",
  copilot: "COPILOT_USAGE_TOKEN",
  openrouter: "OPENROUTER_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
};

const OPENROUTER = { data: { total_credits: 100.5, total_usage: 25.75 } };
const DEEPSEEK_CNY = {
  is_available: true,
  balance_infos: [{ currency: "CNY", total_balance: "110.00", granted_balance: "10.00", topped_up_balance: "100.00" }],
};
const usdWallet = (total: string) => ({ currency: "USD", total_balance: total, granted_balance: "0.00", topped_up_balance: total });
const ELEVENLABS = {
  tier: "starter",
  status: "active",
  character_count: 1000,
  character_limit: 10000,
  can_extend_character_limit: true,
  max_character_limit_extension: 10000,
  max_credit_limit_extension: 10000,
  next_character_count_reset_unix: 1738356858,
  billing_period: "monthly_period",
  character_refresh_period: "monthly_period",
  currency: "usd",
  current_overage: { amount: "0", currency: "usd" },
};
const creditItem = {
  product: "Copilot AI Credits",
  sku: "AI Credit",
  model: "GPT-5",
  unitType: "ai-credits",
  pricePerUnit: 0.01,
  grossQuantity: 100,
  grossAmount: 1.0,
  discountQuantity: 0,
  discountAmount: 0.0,
  netQuantity: 100,
  netAmount: 1.0,
};
const COPILOT = { timePeriod: { year: 2026 }, user: "monalisa", usageItems: [creditItem] };
const PREMIUM = {
  timePeriod: { year: 2025 },
  user: "monalisa",
  usageItems: [
    { ...creditItem, product: "Copilot", sku: "Copilot Premium Request", unitType: "requests", pricePerUnit: 0.04, grossAmount: 4.0, netAmount: 0 },
  ],
};
const OLLAMA = {
  included: { balance_usd: 72.5, allowance_usd: 100, period: { from: "2026-09-15T09:30:00Z", until: "2026-10-15T09:30:00Z" } },
  purchased: { balance_usd: 25 },
};
const OLLAMA_LEGACY = {
  included: {
    session: { remaining_percent: 75, resets_at: "2026-10-01T07:00:00Z" },
    weekly: { remaining_percent: 40, resets_at: "2026-10-05T00:00:00Z" },
  },
  purchased: { balance_usd: 25 },
};

const JUNK: unknown[] = [null, undefined, "", 4, [], {}, { data: null }, { error: "nope" }];

describe("documented replies", () => {
  it("OpenRouter: what is left is bought minus spent, grants kept apart", () => {
    expect(parseOpenRouterCredits(OPENROUTER)).toEqual({ remaining: 74.75, grants: null });
    expect(
      parseOpenRouterCredits({ data: { total_credits: 100.5, total_usage: 25.75, grant_credits: 250, grant_usage: 102.43 } }),
    ).toEqual({ remaining: 74.75, grants: expect.closeTo(147.57) });
    expect(parseOpenRouterCredits({ data: { total_credits: 0, total_usage: 0 } })?.remaining).toBe(0);
    expect(parseOpenRouterCredits({ data: { total_credits: 5, total_usage: 6 } })?.remaining).toBe(-1);
    expect(parseOpenRouterCredits({ data: { total_credits: 5 } })).toBeNull();
  });

  it("DeepSeek: reads each currency from its string amount", () => {
    expect(parseDeepSeekBalance(DEEPSEEK_CNY)).toEqual({ usd: null, cny: 110, available: true });
    expect(parseDeepSeekBalance({ is_available: false, balance_infos: [usdWallet("0.00")] })).toEqual({
      usd: 0,
      cny: null,
      available: false,
    });
    expect(parseDeepSeekBalance({ is_available: true, balance_infos: [] })).toBeNull();
    expect(parseDeepSeekBalance({ is_available: true, balance_infos: [{ currency: "USD" }] })).toBeNull();
  });

  it("ElevenLabs: percent of the plan's credits, reset in seconds", () => {
    expect(parseElevenLabsSubscription(ELEVENLABS)).toEqual({
      windows: { week: { used: 10, resetAt: 1738356858000, code: "M" } },
      detail: "1,000 of 10,000 credits used (starter)",
    });
  });

  it("ElevenLabs: labels the real refill period, in codes the firmware can hold", () => {
    const code = (character_refresh_period: unknown) =>
      parseElevenLabsSubscription({ ...ELEVENLABS, character_refresh_period })?.windows.week?.code;
    expect(["monthly_period", "3_month_period", "6_month_period", "annual_period", null, undefined].map(code)).toEqual([
      "M", "3M", "6M", "1Y", "M", "M",
    ]);
    expect(windowMs("week", "3M")).toBeGreaterThan(windowMs("week", "M"));
    expect(windowMs("week", "1Y")).toBeGreaterThan(windowMs("week", "6M"));
  });

  it("ElevenLabs: a zero limit is not measured, overage passes 100, missing fields are tolerated", () => {
    expect(parseElevenLabsSubscription({ ...ELEVENLABS, character_limit: 0 })?.windows).toEqual({});
    const over = parseElevenLabsSubscription({ ...ELEVENLABS, character_count: 12500, max_credit_limit_extension: "unlimited" });
    expect(over?.windows.week?.used).toBe(125);
    expect(over?.detail).toContain("extra use is billed");
    const bare = parseElevenLabsSubscription({ character_count: 1, character_limit: 4, next_character_count_reset_unix: null });
    expect(bare?.windows.week).toEqual({ used: 25, resetAt: undefined, code: "M" });
    expect(parseElevenLabsSubscription({ ...ELEVENLABS, status: "past_due" })?.detail).toContain("payment is past due");
    expect(parseElevenLabsSubscription({ character_count: 1 })).toBeNull();
  });

  it("Copilot: adds up every model's gross and billed amounts", () => {
    expect(parseCopilotUsage(COPILOT)).toEqual({ gross: 1, net: 1, items: 1 });
    const covered = { ...creditItem, model: "Claude", grossAmount: 2.5, discountAmount: 2.5, netAmount: 0 };
    expect(parseCopilotUsage({ ...COPILOT, usageItems: [creditItem, covered] })).toEqual({ gross: 3.5, net: 1, items: 2 });
    expect(parseCopilotUsage({ ...COPILOT, usageItems: [] })).toEqual({ gross: 0, net: 0, items: 0 });
    expect(parseCopilotUsage({ ...COPILOT, usageItems: [{ product: "Copilot AI Credits" }] })).toBeNull();
  });

  it("Ollama: monthly credits, and the session and weekly limits of older plans", () => {
    expect(parseOllamaBalance(OLLAMA)).toEqual({
      windows: { week: { used: 27.5, resetAt: Date.parse("2026-10-15T09:30:00Z"), code: "M" } },
      purchased: 25,
    });
    expect(parseOllamaBalance(OLLAMA_LEGACY)?.windows).toEqual({
      hour: { used: 25, resetAt: Date.parse("2026-10-01T07:00:00Z"), code: "5H" },
      week: { used: 60, resetAt: Date.parse("2026-10-05T00:00:00Z"), code: "W" },
    });
    expect(parseOllamaBalance({ included: { balance_usd: 0, allowance_usd: 0 }, purchased: { balance_usd: 25 } })).toEqual({
      windows: {},
      purchased: 25,
    });
    expect(parseOllamaBalance({ included: { session: { remaining_percent: 100 }, weekly: {} } })).toEqual({
      windows: { hour: { used: 0, resetAt: undefined, code: "5H" } },
      purchased: 0,
    });
  });

  it("returns null, never a made-up zero, for anything else", () => {
    for (const parse of [parseOpenRouterCredits, parseDeepSeekBalance, parseElevenLabsSubscription, parseCopilotUsage, parseOllamaBalance]) {
      for (const junk of JUNK) expect(parse(junk)).toBeNull();
    }
  });
});

describe("collecting", () => {
  let dir: string;
  type Reply = { status?: number; statusText?: string; body: unknown };
  let calls: { url: string; headers: Record<string, string> }[];

  function reply(route: (url: string) => Reply) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, headers: init?.headers as Record<string, string> });
        const { status = 200, statusText = "", body } = route(url);
        return { ok: status < 400, status, statusText, json: async () => body };
      }),
    );
  }

  const collector: Record<string, () => Promise<AdapterResult>> = {
    ollama: async () => (await import("@/lib/collectors/ollama")).collectOllama(),
    elevenlabs: async () => (await import("@/lib/collectors/elevenlabs")).collectElevenLabs(),
    copilot: async () => (await import("@/lib/collectors/copilot")).collectCopilot(Date.UTC(2026, 11, 24)),
    openrouter: async () => (await import("@/lib/collectors/openrouter")).collectOpenRouter(),
    deepseek: async () => (await import("@/lib/collectors/deepseek")).collectDeepSeek(),
  };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "collectors-published-"));
    vi.stubEnv("STORE_DIR", dir);
    for (const key of Object.values(KEYS)) vi.stubEnv(key, "");
    calls = [];
    vi.resetModules();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it("without a key: skipped, no request, not configured", async () => {
    reply(() => ({ body: {} }));
    const { configuredSources } = await import("@/lib/collectors/configured");
    const configured = await configuredSources();
    for (const source of NEW) {
      const result = await collector[source]();
      expect(result.status.state).toBe("skipped");
      expect(result.status.detail).toContain(KEYS[source]);
      expect(result.windows).toBeUndefined();
      expect(configured.has(source)).toBe(false);
    }
    expect(calls).toEqual([]);
  });

  it("each key turns on its own feed and no other", async () => {
    const { configuredSources } = await import("@/lib/collectors/configured");
    const before = await configuredSources();
    for (const source of NEW) {
      vi.stubEnv(KEYS[source], "test-key");
      const added = [...(await configuredSources())].filter((item) => !before.has(item));
      expect(added).toEqual([source]);
      vi.stubEnv(KEYS[source], "");
    }
  });

  it("OpenRouter and DeepSeek meter the balance against the budget line", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-v1-test");
    vi.stubEnv("DEEPSEEK_API_KEY", "sk-test");
    reply((url) => ({ body: url.includes("openrouter") ? OPENROUTER : { is_available: true, balance_infos: [usdWallet("4.50")] } }));
    expect(await collector.openrouter()).toEqual({
      feedId: "openrouter",
      windows: { week: { used: 20 - 74.75, balance: 74.75, code: "BAL" } },
      status: { state: "ok", detail: "$74.75 credits left" },
    });
    expect(await collector.deepseek()).toEqual({
      feedId: "deepseek",
      windows: { week: { used: 15.5, balance: 4.5, code: "BAL" } },
      status: { state: "ok", detail: "$4.50 left" },
    });
    expect(calls.map((c) => [c.url, c.headers.Authorization])).toEqual([
      ["https://openrouter.ai/api/v1/credits", "Bearer sk-or-v1-test"],
      ["https://api.deepseek.com/user/balance", "Bearer sk-test"],
    ]);
  });

  it("DeepSeek never draws yuan as dollars, nor an empty dollar wallet as broke", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "sk-test");
    for (const infos of [DEEPSEEK_CNY.balance_infos, [usdWallet("0.00"), ...DEEPSEEK_CNY.balance_infos]]) {
      reply(() => ({ body: { is_available: true, balance_infos: infos } }));
      const result = await collector.deepseek();
      expect(result.windows).toBeUndefined();
      expect(result.status).toMatchObject({ state: "error", detail: expect.stringContaining("¥110.00") });
    }
    reply(() => ({ body: { is_available: false, balance_infos: [usdWallet("0.00")] } }));
    expect(await collector.deepseek()).toMatchObject({
      windows: { week: { used: 20 } },
      status: { state: "ok", detail: expect.stringContaining("Too low") },
    });
  });

  it("ElevenLabs sends its own key header; a plan without credits stays unmetered", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "sk_test");
    reply(() => ({ body: ELEVENLABS }));
    expect(await collector.elevenlabs()).toMatchObject({ feedId: "elevenlabs", windows: { week: { used: 10, code: "M" } } });
    expect(calls[0]).toEqual({ url: "https://api.elevenlabs.io/v1/user/subscription", headers: { "xi-api-key": "sk_test" } });
    reply(() => ({ body: { ...ELEVENLABS, character_limit: 0 } }));
    const none = await collector.elevenlabs();
    expect(none.windows).toBeUndefined();
    expect(none.status.state).toBe("skipped");
  });

  it("Copilot looks up the username and asks for the current UTC month", async () => {
    vi.stubEnv("COPILOT_USAGE_TOKEN", "github_pat_test");
    reply((url) => ({ body: url.endsWith("/user") ? { login: "monalisa" } : COPILOT }));
    expect(await collector.copilot()).toEqual({
      feedId: "copilot",
      windows: { week: { used: 1, resetAt: Date.UTC(2027, 0, 1), code: "M" } },
      status: { state: "ok", detail: "$1.00 of AI credits used this month · $1.00 billed on top of the plan" },
    });
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.github.com/user",
      "https://api.github.com/users/monalisa/settings/billing/ai_credit/usage?year=2026&month=12",
    ]);
  });

  it("Copilot falls back to premium requests for an older yearly plan, and says when a month is empty", async () => {
    vi.stubEnv("COPILOT_USAGE_TOKEN", "github_pat_test");
    const empty = { ...COPILOT, usageItems: [] };
    const route = (premium: Reply) => (url: string) =>
      url.endsWith("/user") ? { body: { login: "monalisa" } } : url.includes("premium_request") ? premium : { body: empty };
    reply(route({ body: PREMIUM }));
    expect(await collector.copilot()).toMatchObject({
      windows: { week: { used: 4 } },
      status: { detail: "$4.00 of premium requests used this month" },
    });
    for (const premium of [{ body: { ...PREMIUM, usageItems: [] } }, { status: 404, body: { message: "Not Found" } }]) {
      reply(route(premium));
      expect(await collector.copilot()).toMatchObject({
        windows: { week: { used: 0 } },
        status: { state: "ok", detail: expect.stringContaining("Nothing used yet") },
      });
    }
  });

  it("Ollama reports the allowance, and skips a plan that includes none", async () => {
    vi.stubEnv("OLLAMA_API_KEY", "test-key");
    reply(() => ({ body: OLLAMA }));
    expect(await collector.ollama()).toMatchObject({
      feedId: "ollama",
      windows: { week: { used: 27.5, code: "M" } },
      status: { state: "ok", detail: "month 28% · $25.00 of bought credits left" },
    });
    reply(() => ({ body: OLLAMA_LEGACY }));
    expect((await collector.ollama()).status.detail).toBe("5h 25% · week 60% · $25.00 of bought credits left");
    reply(() => ({ body: { included: { balance_usd: 0, allowance_usd: 0 }, purchased: { balance_usd: 25 } } }));
    const none = await collector.ollama();
    expect(none.windows).toBeUndefined();
    expect(none.status).toMatchObject({ state: "skipped", detail: expect.stringContaining("$25.00") });
  });

  const errors: [string, FeedSource, number, unknown, RegExp][] = [
    ["OpenRouter 401", "openrouter", 401, { error: { code: 401, message: "Missing Authentication header" } }, /did not accept this key/],
    ["OpenRouter 403", "openrouter", 403, { error: { code: 403, message: "Only management keys can perform this operation" } }, /management key/],
    ["OpenRouter 500", "openrouter", 500, { error: { code: 500, message: "Internal Server Error" } }, /500 .*Internal Server Error/],
    ["DeepSeek 401", "deepseek", 401, null, /did not accept this key/],
    ["ElevenLabs 401", "elevenlabs", 401, { detail: { type: "authentication_error", code: "invalid_api_key", message: "…" } }, /refused this key/],
    ["ElevenLabs 422", "elevenlabs", 422, { detail: [{ loc: ["header"], msg: "bad", type: "value_error" }] }, /^422/],
    ["GitHub 401", "copilot", 401, { message: "Bad credentials", documentation_url: "https://docs.github.com/rest" }, /did not accept this token/],
    ["Ollama 401", "ollama", 401, { error: "unauthorized" }, /did not accept this key/],
    ["Ollama 403", "ollama", 403, { error: "suspended" }, /suspended/],
    ["Ollama 429", "ollama", 429, { error: "too many requests" }, /^429 .*too many requests/],
  ];
  it.each(errors)("%s becomes a readable error", async (_name, source, status, body, text) => {
    vi.stubEnv(KEYS[source], "test-key");
    reply(() => ({ status, statusText: "Refused", body }));
    await expect(collector[source]()).rejects.toMatchObject({ status, message: expect.stringMatching(text) });
  });

  it("Copilot explains a token without the Plan permission", async () => {
    vi.stubEnv("COPILOT_USAGE_TOKEN", "github_pat_test");
    for (const status of [403, 404]) {
      reply((url) => (url.endsWith("/user") ? { body: { login: "monalisa" } } : { status, body: { message: "Not Found" } }));
      await expect(collector.copilot()).rejects.toThrow(/Plan account permission/);
    }
  });

  it("a 200 with an unknown body is an error, not a zero", async () => {
    for (const source of NEW) {
      vi.stubEnv(KEYS[source], "test-key");
      reply((url) => ({ body: url.endsWith("/user") ? { login: "monalisa" } : { unexpected: true } }));
      const result = await collector[source]();
      expect(result.status.state).toBe("error");
      expect(result.windows).toBeUndefined();
    }
  });
});

describe("shared error handling", () => {
  it("withAdvice replaces only the listed statuses", () => {
    const advise = withAdvice({ 401: "Use another key." });
    expect(() => advise(new CollectorError("401 raw", 401))).toThrow("Use another key.");
    expect(() => advise(new CollectorError("500 raw", 500))).toThrow("500 raw");
    expect(() => advise(new CollectorError("Timed out after 8000ms"))).toThrow("Timed out");
  });

  it("redacts the new vendors' key formats", () => {
    const text = sanitizeError("a sk_0123abcd b github_pat_11AB_cd c ghp_abc123 d sk-or-v1-0123 e");
    expect(text).toBe("a [redacted] b [redacted] c [redacted] d [redacted] e");
  });
});

describe("new feeds in a store", () => {
  const isNew = (source: FeedSource | undefined) => source !== undefined && NEW.includes(source);

  function olderStore(): Store {
    const store = createDefaultStore(1);
    const feeds = store.feeds
      .filter((feed) => !isNew(feed.source))
      .reverse()
      .map((feed) => (feed.id === "claude" ? { ...feed, label: "Mine", warnAt: 50 } : feed));
    const state = Object.fromEntries(feeds.map((feed) => [feed.id, store.state[feed.id]]));
    return { ...store, feeds, state, customOrder: true };
  }

  it("are appended by migrateStore, leaving order, ids and settings alone", () => {
    const old = olderStore();
    const next = migrateStore(old, 2);
    expect(next.feeds.slice(0, old.feeds.length)).toEqual(old.feeds);
    expect(next.feeds.slice(old.feeds.length).map((feed) => feed.source)).toEqual(NEW);
    for (const id of NEW) expect(next.state[id].windows.week).toEqual({ used: 0, startedAt: 2 });
    expect(migrateStore(next, 3)).toBe(next);
  });

  it("never replace a manual feed that already has the id", () => {
    const old = olderStore();
    const manual = { ...old.feeds[0], id: "copilot", label: "My own", source: "manual" as const };
    const next = migrateStore({ ...old, feeds: [...old.feeds, manual] }, 2);
    expect(next.feeds.filter((feed) => feed.id === "copilot")).toEqual([manual]);
  });

  it("stay off the screens until configured, then join without moving anyone", () => {
    const now = Date.now();
    const base: FeedSource[] = ["claude", "codex", "grok"];
    let store = createDefaultStore(now);
    for (const id of ["claude", "codex"]) store = applyCollectorWindows(store, id, { hour: { used: 10, code: "5H" } }, now);
    store = applyCollectorWindows(store, "grok", { week: { used: 10, code: "BAL" } }, now);
    const ids = (sources: FeedSource[]) => toDevicePayload(store, now, new Set(sources)).f.map((feed) => feed.id);
    expect(ids(base)).toEqual(base);
    const all = ids([...base, ...NEW]);
    expect(all.filter((id) => (base as string[]).includes(id))).toEqual(base);
    expect(all).toHaveLength(8);
    expect(toSnapshot(store, now, new Set(base)).feeds.filter((f) => isNew(f.id as FeedSource)).every((f) => !f.configured)).toBe(true);
  });

  it("fit what the firmware can hold: eight feeds, short codes, 16 KB", () => {
    const now = Date.now();
    let store = createDefaultStore(now);
    for (const feed of DEFAULT_FEEDS) {
      const balance = feed.group === "api";
      const patch = { used: balance ? -99_999 : 1234, resetAt: now + 9e9, code: balance ? "BAL" : "3M" };
      store = applyCollectorWindows(store, feed.source!, { hour: patch, day: patch, week: patch }, now);
    }
    const payload = toDevicePayload(store, now, new Set(DEFAULT_FEEDS.map((feed) => feed.source!)));
    expect(payload.f).toHaveLength(8);
    expect(JSON.stringify(payload).length).toBeLessThan(16_384);
    const only = toDevicePayload(store, now, new Set(NEW));
    expect(only.f).toHaveLength(NEW.length);
    for (const feed of only.f) {
      expect(feed.id.length).toBeLessThan(32);
      expect(feed.n.length).toBeLessThan(19);
      for (const w of feed.w) {
        expect(w.k.length).toBeLessThan(4);
        expect(w.d?.length ?? 0).toBeLessThan(8);
      }
    }
  });
});

describe("every feed is fully registered", () => {
  it("the settings lists mirror DEFAULT_FEEDS", () => {
    const sources = DEFAULT_FEEDS.map((feed) => feed.source as string);
    expect([...RESTORABLE_SOURCES].sort()).toEqual([...sources].sort());
    const providers = new Set(SECRET_FIELDS.map((field) => field.provider));
    for (const source of sources) {
      expect(providers.has(SOURCE_PROVIDER[source])).toBe(true);
      expect(PROVIDER_NOTES[source]).toBeTruthy();
      expect(providerIcon(source)).not.toBe("tally");
    }
  });

  it("feeds have distinct ids, short names and colours", () => {
    for (const key of ["id", "short", "color", "source"] as const) {
      expect(new Set(DEFAULT_FEEDS.map((feed) => feed[key])).size).toBe(DEFAULT_FEEDS.length);
    }
  });
});
