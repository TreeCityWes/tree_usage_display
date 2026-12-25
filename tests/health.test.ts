import { describe, expect, it } from "vitest";
import {
  classifyHttp,
  describeHealth,
  lasted,
  needsAttention,
  networkCode,
  overallHealth,
  parseRetryAfter,
  problemsFirst,
  PROVIDER_ACCESS,
  sameCause,
} from "@/lib/collectors/health";
import { CollectorError, fetchJson, redactValues, sanitizeError, toCollectorError } from "@/lib/collectors/http";
import { nextHealthLog } from "@/lib/collectors/run";
import { failureDelay } from "@/lib/collectors/schedule";
import { zaiRefusal } from "@/lib/collectors/zai";
import type { CollectorProviderStatus, HealthCode } from "@/lib/types";

const MIN = 60_000;
const NOW = 1_800_000_000_000;

function provider(id: CollectorProviderStatus["id"], code: HealthCode, extra: Partial<CollectorProviderStatus> = {}): CollectorProviderStatus {
  return { id, label: id, state: code === "ok" ? "ok" : "error", detail: "", code, title: id, fix: [], checkedAt: NOW, ...extra };
}

describe("classifyHttp", () => {
  it.each<[number, unknown, HealthCode]>([
    // OpenCode Go with a revoked key.
    [401, { type: "error", error: { type: "AuthError", message: "Unauthorized" } }, "key-rejected"],
    // Anthropic.
    [401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, "key-rejected"],
    [403, { type: "error", error: { type: "permission_error", message: "x" } }, "no-permission"],
    [429, { type: "error", error: { type: "rate_limit_error", message: "x" } }, "rate-limited"],
    [529, { type: "error", error: { type: "overloaded_error", message: "x" } }, "provider-down"],
    // OpenAI.
    [401, { error: { message: "Incorrect API key provided", type: "invalid_request_error", code: "invalid_api_key" } }, "key-rejected"],
    [403, { error: { message: "Missing scopes", type: "invalid_request_error", code: null } }, "no-permission"],
    [429, { error: { type: "insufficient_quota", code: "insufficient_quota" } }, "no-plan"],
    // Moonshot.
    [401, { error: { message: "Invalid Authentication", type: "invalid_authentication_error" } }, "key-rejected"],
    [400, { error: { type: "invalid_authentication_error" } }, "key-rejected"],
    // ElevenLabs.
    [400, { detail: { type: "authentication_error", code: "invalid_api_key", message: "x" } }, "key-rejected"],
    [402, null, "no-plan"],
    [404, null, "format-changed"],
    [502, "<html>", "provider-down"],
  ])("%i %j is %s", (status, body, code) => {
    expect(classifyHttp(status, body)).toBe(code);
  });

  it("does not read the provider's prose", () => {
    expect(classifyHttp(400, { error: { type: "invalid_request_error", message: "authentication went well" } })).toBe("format-changed");
  });
});

describe("network failures", () => {
  it("finds Node's code behind fetch's own error", () => {
    const failed = new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo"), { code: "ENOTFOUND" }) });
    expect(networkCode(failed)).toBe("ENOTFOUND");
    expect(toCollectorError(failed)).toMatchObject({ code: "network", message: "fetch failed (ENOTFOUND)" });
    const both = new TypeError("fetch failed", { cause: new AggregateError([Object.assign(new Error("x"), { code: "ECONNREFUSED" })]) });
    expect(networkCode(both)).toBe("ECONNREFUSED");
  });

  it("counts an abort as the network and a bug as unknown", () => {
    expect(toCollectorError(new DOMException("aborted", "AbortError"), 8000)).toMatchObject({ code: "network", message: "Timed out after 8000ms" });
    expect(toCollectorError(new TypeError("x is not a function")).code).toBe("unknown");
  });

  it("never repeats a key that cannot be sent", async () => {
    // A key pasted from a wrapped terminal line.
    const key = `sk-or-v1-${"0123456789abcdef".repeat(3)}\ntail-of-key`;
    const err = await fetchJson("http://127.0.0.1:1", { headers: { authorization: `Bearer ${key}` } }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "key-rejected", message: expect.stringContaining("line break") });
    expect((err as Error).message).not.toMatch(/tail|0123/);
  });
});

describe("parseRetryAfter", () => {
  it("reads seconds and dates, and ignores the rest", () => {
    expect(parseRetryAfter("120", NOW)).toBe(120_000);
    expect(parseRetryAfter(new Date(NOW + 90_000).toUTCString(), NOW)).toBe(90_000);
    for (const bad of [null, undefined, "", "soon", "0", "-5", new Date(NOW - MIN).toUTCString()]) {
      expect(parseRetryAfter(bad, NOW)).toBeUndefined();
    }
  });
});

describe("zaiRefusal", () => {
  it("maps Z.ai's own error numbers, sent with HTTP 200", () => {
    expect([401, 1002, 1112, 1302, 503, 500, null].map(zaiRefusal)).toEqual([
      "key-rejected", "key-rejected", "no-permission", "rate-limited", "provider-down", "no-plan", "no-plan",
    ]);
  });
});

describe("failureDelay", () => {
  it("doubles up to half an hour, slower for a refused key than for the network", () => {
    const row = (code: HealthCode) => [1, 2, 3, 4, 5, 6, 60].map((n) => failureDelay(code, n) / MIN);
    expect(row("network")).toEqual([1, 2, 4, 8, 16, 30, 30]);
    expect(row("key-rejected")).toEqual([10, 20, 30, 30, 30, 30, 30]);
  });

  it("honours Retry-After when it is longer, within reason", () => {
    expect(failureDelay("rate-limited", 1, 45 * MIN)).toBe(45 * MIN);
    expect(failureDelay("rate-limited", 1, 1000)).toBe(5 * MIN);
    expect(failureDelay("rate-limited", 1, 1e12)).toBe(360 * MIN);
  });
});

describe("nextHealthLog", () => {
  const log = { firstRunAt: 0, lastRunAt: NOW - 3 * MIN, okAt: { "grok-sub": NOW - 20 * 1440 * MIN, codex: NOW - 3 * MIN } };

  it("dates an old store's problem from its last good reading, and a fresh one from now", () => {
    expect(nextHealthLog(undefined, log, "grok-sub", "login-expired", NOW)["grok-sub"]?.since).toBe(log.okAt["grok-sub"]);
    expect(nextHealthLog(undefined, log, "codex", "network", NOW).codex?.since).toBe(NOW);
    expect(nextHealthLog(undefined, undefined, "codex", "network", NOW).codex?.since).toBe(NOW);
  });

  it("keeps the start while the cause changes, and forgets it once the provider works or is switched off", () => {
    const first = nextHealthLog({}, { ...log, health: {} }, "opencode", "key-rejected", NOW);
    const blip = nextHealthLog(first, log, "opencode", "network", NOW + MIN);
    expect(blip.opencode).toEqual({ code: "network", since: NOW });
    expect(nextHealthLog(blip, log, "opencode", "ok", NOW + 2 * MIN)).toEqual({});
    expect(nextHealthLog(blip, log, "opencode", "off", NOW + 2 * MIN)).toEqual({});
  });
});

describe("what needs attention", () => {
  it("gives passing trouble ten minutes, and a refused key none", () => {
    expect(needsAttention(provider("zai", "network", { since: NOW - MIN }), NOW)).toBe(false);
    expect(needsAttention(provider("zai", "network", { since: NOW - 11 * MIN }), NOW)).toBe(true);
    expect(needsAttention(provider("zai", "key-rejected", { since: NOW }), NOW)).toBe(true);
    expect(needsAttention(provider("zai", "unknown", { checkedAt: undefined }), NOW)).toBe(false);
  });

  it("puts what a person must fix first, the oldest of a kind leading", () => {
    const list = [
      provider("zai", "network", { since: 1 }),
      provider("codex", "ok"),
      provider("grok-sub", "login-expired", { since: 5 }),
      provider("claude", "login-expired", { since: 2 }),
      provider("opencode", "key-rejected", { since: 9 }),
      provider("cursor", "not-configured"),
    ];
    expect(problemsFirst(list).map((p) => p.id)).toEqual(["opencode", "claude", "grok-sub", "zai"]);
  });

  it("knows which feeds share a login", () => {
    expect(sameCause(provider("claude", "login-expired"), provider("claude-fable", "login-expired"))).toBe(true);
    expect(sameCause(provider("claude", "login-expired"), provider("codex", "login-expired"))).toBe(false);
    expect(sameCause(provider("claude", "ok"), provider("claude-fable", "no-plan"))).toBe(false);
  });

  it("sums up the server in one word", () => {
    const state = (providers: CollectorProviderStatus[], lastAt: number | null = NOW) => overallHealth({ lastAt, providers }, NOW);
    expect(state([], null)).toBe("starting");
    expect(state([provider("zai", "not-configured"), provider("codex", "off")])).toBe("not-configured");
    expect(state([provider("codex", "ok"), provider("zai", "network", { since: NOW })])).toBe("ok");
    expect(state([provider("codex", "ok"), provider("zai", "key-rejected")])).toBe("degraded");
    expect(state([provider("zai", "key-rejected"), provider("cursor", "off")])).toBe("down");
    expect(overallHealth({ lastAt: null, providers: [] }, NOW, true)).toBe("paused");
  });
});

describe("describeHealth", () => {
  it("gives the command for a CLI login and the console and Settings for a key", () => {
    const login = describeHealth("grok-sub", "SuperGrok", "login-expired");
    expect(login.title).toBe("The SuperGrok login has expired");
    expect(login.fix[0].command).toBe("grok login");
    const key = describeHealth("opencode", "OpenCode Go", "key-rejected");
    expect(key.fix.map((step) => step.href)).toEqual(["https://opencode.ai/auth", "/config#feeds"]);
  });

  it("does not send the user to Settings for a key set in the environment", () => {
    const { fix } = describeHealth("opencode", "OpenCode Go", "key-rejected", "OPENCODE_API_KEY");
    expect(fix[1].text).toContain("OPENCODE_API_KEY");
    expect(fix[1].href).toBeUndefined();
  });

  it("has words for a provider nobody described", () => {
    const { title, fix } = describeHealth("manual", "New thing", "key-rejected");
    expect(title).toBe("New thing did not accept the key");
    expect(fix.length).toBeGreaterThan(0);
  });

  it("links only to https pages and this app", () => {
    for (const access of Object.values(PROVIDER_ACCESS)) if (access.kind === "key") expect(access.url).toMatch(/^https:\/\//);
  });
});

describe("no credential in a message", () => {
  it("removes known shapes, including OpenCode's", () => {
    const text = sanitizeError("bad key oc_sk_live_abcdef123456 and sk-ant-admin01-abc and Bearer abc.def, xai-token-abcdefgh1");
    expect(text).not.toMatch(/abcdef|admin01|abc\.def|token-abc/);
  });

  it("removes given values in either encoding, and leaves short ones", () => {
    expect(redactValues("got user_1::jwt/x and user_1%3A%3Ajwt%2Fx", ["user_1::jwt/x"])).toBe("got [redacted] and [redacted]");
    expect(redactValues("the plan", ["the"])).toBe("the plan");
  });

  it("caps what a provider can put on a screen", () => {
    expect(new CollectorError("word ".repeat(500), 500).message.length).toBeLessThanOrEqual(300);
  });
});

describe("lasted", () => {
  it("rounds down to one unit", () => {
    expect([0, MIN, 59 * MIN, 60 * MIN, 47 * 60 * MIN, 48 * 60 * MIN, 20 * 1440 * MIN].map(lasted)).toEqual([
      "less than a minute", "1 minute", "59 minutes", "1 hour", "47 hours", "2 days", "20 days",
    ]);
  });
});
