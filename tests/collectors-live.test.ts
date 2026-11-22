import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(import("node:os"), async (importOriginal) => ({
  ...(await importOriginal()),
  homedir: vi.fn(),
}));

// Every credential the collectors under test resolve, stubbed empty so a
// developer's real .env can never leak into an assertion.
const KEY_ENVS = [
  "ANTHROPIC_ADMIN_KEY",
  "MOONSHOT_API_KEY",
  "KIMI_API_KEY",
  "KIMI_CODING_API_KEY",
  "MOONSHOT_PLATFORM_KEY",
  "XAI_MANAGEMENT_KEY",
  "XAI_TEAM_ID",
  "GLM_API_KEY",
  "ZAI_API_KEY",
  "CLAUDE_USAGE",
  "CODEX_USAGE",
  "ANTIGRAVITY_USAGE",
];

type FetchCall = { url: string; init: RequestInit | undefined };

/** An unsigned JWT with the claims the Codex collector reads (exp, account id). */
function fakeJwt(claims: Record<string, unknown>) {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  return `${b64({ alg: "none" })}.${b64(claims)}.sig`;
}

/** Writes a Codex auth.json into a fresh CODEX_HOME and points the collector at it. */
async function seedCodexHome(dir: string, auth: Record<string, unknown>) {
  await writeFile(path.join(dir, "auth.json"), JSON.stringify(auth));
  vi.stubEnv("CODEX_HOME", dir);
}

/** Writes a synthetic Claude login under the test's isolated home directory. */
async function seedClaudeHome(dir: string, oauth: Record<string, unknown>) {
  await mkdir(path.join(dir, ".claude"), { recursive: true });
  await writeFile(
    path.join(dir, ".claude", ".credentials.json"),
    JSON.stringify({ claudeAiOauth: oauth }),
    "utf8",
  );
}

function stubFetch(payload: unknown): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return { ok: true, status: 200, statusText: "OK", json: async () => payload };
    }),
  );
  return calls;
}

describe("live collectors", () => {
  let storeDir: string;

  beforeEach(async () => {
    storeDir = await mkdtemp(path.join(tmpdir(), "collectors-live-"));
    vi.mocked(homedir).mockReturnValue(storeDir);
    vi.stubEnv("STORE_DIR", storeDir);
    for (const name of KEY_ENVS) vi.stubEnv(name, "");
    vi.resetModules();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await rm(storeDir, { recursive: true, force: true });
  });

  it("configuredSources counts CLAUDE_USAGE truthy spellings the same as writeSecrets", async () => {
    for (const name of ["OPENAI_ADMIN_KEY", "ZAI_API_KEY", "CURSOR_COOKIE"]) vi.stubEnv(name, "");
    const { configuredSources } = await import("@/lib/collectors/configured");

    vi.stubEnv("CLAUDE_USAGE", "maybe");
    expect((await configuredSources()).has("claude")).toBe(false);
    expect((await configuredSources()).has("claude-fable")).toBe(false);

    for (const truthy of ["1", "true", "YES", "on"]) {
      vi.stubEnv("CLAUDE_USAGE", truthy);
      expect((await configuredSources()).has("claude")).toBe(true);
      // The Fable feed rides the same opt-in and login as the Claude feed.
      expect((await configuredSources()).has("claude-fable")).toBe(true);
    }
  });

  it("configuredSources counts CODEX_USAGE truthy spellings the same as writeSecrets", async () => {
    for (const name of ["OPENAI_ADMIN_KEY", "ZAI_API_KEY", "CURSOR_COOKIE", "CLAUDE_USAGE"]) vi.stubEnv(name, "");
    const { configuredSources } = await import("@/lib/collectors/configured");
    vi.stubEnv("CODEX_USAGE", "maybe");
    expect((await configuredSources()).has("codex")).toBe(false);
    vi.stubEnv("CODEX_USAGE", "true");
    expect((await configuredSources()).has("codex")).toBe(true);
    vi.stubEnv("CODEX_USAGE", "1");
    expect((await configuredSources()).has("codex")).toBe(true);
  });

  it("configuredSources treats GLM_API_KEY as a Z.ai credential", async () => {
    for (const name of ["OPENAI_ADMIN_KEY", "ZAI_API_KEY", "CURSOR_COOKIE", "CLAUDE_USAGE", "CODEX_USAGE"]) {
      vi.stubEnv(name, "");
    }
    const { configuredSources } = await import("@/lib/collectors/configured");
    expect((await configuredSources()).has("zai")).toBe(false);
    vi.stubEnv("GLM_API_KEY", "glm-test-key");
    expect((await configuredSources()).has("zai")).toBe(true);
  });

  it("collectCodex reads the local login and maps the plan windows", async () => {
    vi.stubEnv("CODEX_USAGE", "1");
    const exp = Math.floor(Date.now() / 1000) + 3600;
    await seedCodexHome(storeDir, {
      auth_mode: "chatgpt",
      tokens: { access_token: fakeJwt({ exp }), account_id: "acct-123", refresh_token: "r" },
    });
    const calls = stubFetch({
      plan_type: "pro",
      rate_limit: {
        primary_window: { used_percent: 53, limit_window_seconds: 604800, reset_after_seconds: 10, reset_at: 1788747937 },
        secondary_window: null,
      },
    });

    const { collectCodex } = await import("@/lib/collectors/codex");
    const result = await collectCodex();

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://chatgpt.com/backend-api/wham/usage");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toMatch(/^Bearer /);
    expect(headers["ChatGPT-Account-Id"]).toBe("acct-123");
    expect(result.feedId).toBe("codex");
    expect(result.status.state).toBe("ok");
    expect(result.status.detail).toContain("pro");
    expect(result.windows?.week).toEqual({ used: 53, resetAt: 1788747937000 });
    expect(result.windows?.hour).toBeUndefined();
  });

  it("collectCodex never refreshes: an expired token is reported, not renewed", async () => {
    vi.stubEnv("CODEX_USAGE", "1");
    await seedCodexHome(storeDir, {
      auth_mode: "chatgpt",
      tokens: { access_token: fakeJwt({ exp: 1 }), account_id: "acct-123", refresh_token: "r" },
    });
    const calls = stubFetch({});
    const { collectCodex } = await import("@/lib/collectors/codex");
    const result = await collectCodex();
    expect(calls).toHaveLength(0);
    expect(result.status.state).toBe("error");
    expect(result.status.detail).toContain("codex");
  });

  it("collectCodex skips API-key logins and machines with no login", async () => {
    vi.stubEnv("CODEX_USAGE", "1");
    vi.stubEnv("CODEX_HOME", path.join(storeDir, "nowhere"));
    const calls = stubFetch({});
    const { collectCodex } = await import("@/lib/collectors/codex");
    expect((await collectCodex()).status.state).toBe("skipped");

    await seedCodexHome(storeDir, {
      auth_mode: "apikey",
      tokens: { access_token: fakeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 }) },
    });
    expect((await collectCodex()).status).toMatchObject({ state: "skipped" });
    expect(calls).toHaveLength(0);
  });

  it("collectClaude and collectClaudeFable share one fetch and map their own windows", async () => {
    vi.stubEnv("CLAUDE_USAGE", "1");
    await seedClaudeHome(storeDir, { accessToken: "tok", expiresAt: Date.now() + 3600_000 });
    const calls = stubFetch({
      five_hour: { utilization: 12, resets_at: "2026-09-11T02:10:00Z" },
      seven_day: { utilization: 40, resets_at: "2026-09-16T19:00:00Z" },
      limits: [
        { kind: "session", group: "session", percent: 0, resets_at: "2026-09-11T02:10:00Z", scope: null },
        { kind: "weekly_all", group: "weekly", percent: 40, resets_at: "2026-09-16T19:00:00Z", scope: null },
        {
          kind: "weekly_scoped",
          group: "weekly",
          percent: 1,
          resets_at: "2026-09-16T19:00:00.189312+00:00",
          scope: { model: { id: null, display_name: "Fable" }, surface: null },
          is_active: true,
        },
      ],
    });

    const { collectClaude, collectClaudeFable } = await import("@/lib/collectors/claude");
    const claude = await collectClaude();
    const fable = await collectClaudeFable();

    // Both collectors ride a single GET of the shared usage payload.
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.anthropic.com/api/oauth/usage");
    const headers = calls[0].init?.headers as Record<string, string>;
    // Comparing booleans keeps the header out of failure output.
    expect(headers.Authorization === "Bearer tok").toBe(true);

    expect(claude.feedId).toBe("claude");
    expect(claude.windows?.hour).toMatchObject({ used: 12, code: "5H" });
    expect(claude.windows?.week).toMatchObject({ used: 40 });

    expect(fable.feedId).toBe("claude-fable");
    expect(fable.windows?.week).toEqual({ used: 1, resetAt: Date.parse("2026-09-16T19:00:00.189312+00:00") });
    expect(fable.windows?.hour).toBeUndefined();
  });

  it("collectClaude never refreshes or rewrites the CLI login: an expired token is reported", async () => {
    vi.stubEnv("CLAUDE_USAGE", "1");
    await seedClaudeHome(storeDir, {
      accessToken: "old-tok",
      refreshToken: "r",
      expiresAt: Date.now() - 1000,
    });
    const file = path.join(storeDir, ".claude", ".credentials.json");
    const before = await readFile(file, "utf8");
    const calls = stubFetch({});

    const { collectClaude } = await import("@/lib/collectors/claude");
    // A CollectorError, which the runner turns into the feed's error status.
    await expect(collectClaude()).rejects.toThrow(/Run `claude` once/);
    // No token endpoint, no usage call, and the Claude CLI's file is untouched.
    expect(calls).toHaveLength(0);
    expect(await readFile(file, "utf8")).toBe(before);
  });

  it("collectClaudeFable reports an error when the plan carries no Fable limits", async () => {
    vi.stubEnv("CLAUDE_USAGE", "1");
    await seedClaudeHome(storeDir, { accessToken: "tok", expiresAt: Date.now() + 3600_000 });
    stubFetch({ five_hour: { utilization: 3 }, seven_day: { utilization: 9 }, limits: [] });

    const { collectClaudeFable } = await import("@/lib/collectors/claude");
    const result = await collectClaudeFable();
    expect(result.status.state).toBe("error");
    expect(result.status.detail).toContain("Fable");
    expect(result.feedId).toBeUndefined();
  });

  it("collectClaude keeps an idle 5H (no session running) instead of dropping it", async () => {
    vi.stubEnv("CLAUDE_USAGE", "1");
    await seedClaudeHome(storeDir, { accessToken: "tok", expiresAt: Date.now() + 3600_000 });
    stubFetch({ five_hour: null, seven_day: { utilization: 41.6, resets_at: "2026-09-16T19:00:00Z" } });

    const { collectClaude } = await import("@/lib/collectors/claude");
    const result = await collectClaude();
    expect(result.status).toEqual({ state: "ok", detail: "5h idle · week 42%" });
    expect(result.windows?.hour).toEqual({ used: 0, code: "5H", idle: true });
    expect(result.windows?.week).toMatchObject({ used: 41.6 });
  });

  it("collectClaude errors when the payload has neither meter", async () => {
    vi.stubEnv("CLAUDE_USAGE", "1");
    await seedClaudeHome(storeDir, { accessToken: "tok", expiresAt: Date.now() + 3600_000 });
    stubFetch({ five_hour: null, seven_day: null });

    const { collectClaude } = await import("@/lib/collectors/claude");
    const result = await collectClaude();
    expect(result.status.state).toBe("error");
    expect(result.windows).toBeUndefined();
  });

  it("collectClaudeFable skips without the CLAUDE_USAGE opt-in or a login", async () => {
    await seedClaudeHome(storeDir, { accessToken: "tok", expiresAt: Date.now() + 3600_000 });
    const calls = stubFetch({});
    const { collectClaudeFable } = await import("@/lib/collectors/claude");
    expect((await collectClaudeFable()).status.state).toBe("skipped");
    expect(calls).toHaveLength(0);

    vi.stubEnv("CLAUDE_USAGE", "1");
    vi.mocked(homedir).mockReturnValue(path.join(storeDir, "nowhere"));
    expect((await collectClaudeFable()).status.state).toBe("skipped");
    expect(calls).toHaveLength(0);
  });

  it("parseAnthropicCostBuckets sums cents strings into dollars per bucket", async () => {
    const { parseAnthropicCostBuckets } = await import("@/lib/collectors/anthropic");
    const buckets = parseAnthropicCostBuckets({
      data: [
        { starting_at: "2026-08-01T00:00:00Z", results: [{ amount: "123.45" }, { amount: "100" }] },
        { starting_at: "not a date", results: [{ amount: "999" }] },
        { starting_at: "2026-08-30T00:00:00Z", results: [] },
      ],
    });
    expect(buckets).toHaveLength(2);
    expect(buckets[0].start).toBe(Date.parse("2026-08-01T00:00:00Z"));
    // amounts are cents-as-strings: (123.45 + 100) / 100 dollars.
    expect(buckets[0].dollars).toBeCloseTo(2.2345, 10);
    expect(buckets[1].dollars).toBe(0);
  });

  it("collectAnthropic reports today's and the month's org dollars", async () => {
    vi.stubEnv("ANTHROPIC_ADMIN_KEY", "sk-ant-admin-test");
    const now = new Date();
    const monthStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
    const dayStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const calls = stubFetch({
      data: [
        { starting_at: new Date(monthStartMs).toISOString(), results: [{ amount: "250" }] },
        { starting_at: new Date(dayStartMs).toISOString(), results: [{ amount: "500" }] },
      ],
      has_more: false,
    });

    const { collectAnthropic } = await import("@/lib/collectors/anthropic");
    const result = await collectAnthropic();

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("https://api.anthropic.com/v1/organizations/cost_report");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("sk-ant-admin-test");
    expect(headers["anthropic-version"]).toBe("2023-06-01");

    expect(result.feedId).toBe("anthropic");
    expect(result.status.state).toBe("ok");
    // $2.50 at month start + $5.00 today; the day window only sees today's
    // bucket, unless the month happened to begin today.
    expect(result.windows?.week).toMatchObject({ used: 7.5, code: "M" });
    expect(result.windows?.day).toMatchObject({
      used: dayStartMs === monthStartMs ? 7.5 : 5,
      code: "D",
    });
  });

  it("collectAnthropic skips without an admin key", async () => {
    const { collectAnthropic } = await import("@/lib/collectors/anthropic");
    const result = await collectAnthropic();
    expect(result.status.state).toBe("skipped");
    expect(result.feedId).toBeUndefined();
  });

  it("collectKimi only accepts an sk-kimi- Code key", async () => {
    const { collectKimi } = await import("@/lib/collectors/kimi");
    expect((await collectKimi()).status.state).toBe("skipped");

    // An Open Platform key in the Code slot belongs to the Kimi API card.
    vi.stubEnv("MOONSHOT_API_KEY", "legacy-open-platform-key");
    const wrongKey = await collectKimi();
    expect(wrongKey.status.state).toBe("skipped");
    expect(wrongKey.status.detail).toContain("Kimi API card");
  });

  it("collectKimiApi reads the Open Platform balance as a signed BAL window", async () => {
    vi.stubEnv("MOONSHOT_PLATFORM_KEY", "moonshot-platform-key");
    const calls = stubFetch({ data: { available_balance: 61.5 } });

    const { collectKimiApi } = await import("@/lib/collectors/kimi");
    const result = await collectKimiApi();

    expect(calls[0].url).toBe("https://api.moonshot.ai/v1/users/me/balance");
    expect(result.feedId).toBe("kimi-api");
    // Default kimi-api budget is $50/week; $61.50 in the account goes negative
    // so the true balance survives to the display instead of pinning at the cap.
    expect(result.windows?.week).toMatchObject({ used: 50 - 61.5, code: "BAL" });
    expect(result.status.detail).toContain("$61.50");
  });

  it("collectKimiApi falls back to a legacy non-code MOONSHOT_API_KEY but never an sk-kimi- one", async () => {
    vi.stubEnv("MOONSHOT_API_KEY", "sk-kimi-code-key");
    const { collectKimiApi } = await import("@/lib/collectors/kimi");
    expect((await collectKimiApi()).status.state).toBe("skipped");

    vi.stubEnv("MOONSHOT_API_KEY", "legacy-open-platform-key");
    stubFetch({ data: { available_balance: 10 } });
    const result = await collectKimiApi();
    expect(result.feedId).toBe("kimi-api");
    expect(result.windows?.week?.used).toBe(40);
  });

  it("collectGrok converts xAI's inverted ledger into prepaid dollars remaining", async () => {
    vi.stubEnv("XAI_MANAGEMENT_KEY", "xai-token-test");
    vi.stubEnv("XAI_TEAM_ID", "team-1");
    const calls = stubFetch({ total: { val: -1250 } });

    const { collectGrok } = await import("@/lib/collectors/grok");
    const result = await collectGrok();

    expect(calls[0].url).toContain("/billing/teams/team-1/prepaid/balance");
    // xAI records credit as a negative ledger balance: -1250 cents means
    // $12.50 remains, or $67.50 drained from the default $80 reference.
    expect(result.windows?.week).toMatchObject({ used: 67.5, code: "BAL" });
    expect(result.status.state).toBe("ok");
    expect(result.status.detail).toContain("$12.50 prepaid left");
  });

  it("collectGrok keeps a positive xAI ledger total as an overdraft", async () => {
    vi.stubEnv("XAI_MANAGEMENT_KEY", "xai-token-test");
    vi.stubEnv("XAI_TEAM_ID", "team-1");
    stubFetch({ total: { val: 1250 } });

    const { collectGrok } = await import("@/lib/collectors/grok");
    const result = await collectGrok();

    expect(result.windows?.week).toMatchObject({ used: 92.5, code: "BAL" });
    expect(result.status.state).toBe("ok");
    expect(result.status.detail).toContain("overdrawn");
  });
});
